import { ApiError } from './api';

export const chatBodyLimit = 32 * 1024 * 1024;
export type ChatFile = { id: string; name: string; mimeType: string; data: string; webSource?: boolean };

const imageTypes = new Map([
  ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['png', 'image/png'], ['webp', 'image/webp'],
]);
const rasterTypes = new Map([['gif', 'image/gif'], ['bmp', 'image/bmp'], ['avif', 'image/avif']]);
const officeExtensions = ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'rtf'] as const;
export type ChatOfficeFormat = typeof officeExtensions[number];
const textExtensions = ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'xml', 'html', 'htm', 'yaml', 'yml', 'log',
  'js', 'jsx', 'ts', 'tsx', 'py', 'java', 'c', 'cpp', 'h', 'cs', 'css', 'go', 'rs', 'php', 'rb', 'sql', 'sh'];
const supportedExtensions = ['pdf', ...imageTypes.keys(), ...rasterTypes.keys(), ...officeExtensions, ...textExtensions];
export const chatFileAccept = supportedExtensions.map(value => '.' + value).join(',');

const getExtension = (name: string) => name.includes('.') ? name.split('.').at(-1)!.toLowerCase() : '';

export function chatTransferFiles(transfer: DataTransfer): File[] {
  const files = Array.from(transfer.files);
  if (!files.length) {
    for (const item of transfer.items) {
      const file = item.kind === 'file' ? item.getAsFile() : null;
      if (file) files.push(file);
    }
  }
  return files.map(file => {
    if (getExtension(file.name)) return file;
    const type = file.type.split(';', 1)[0]?.toLowerCase();
    const extension = type === 'application/pdf' ? 'pdf'
      : [...imageTypes, ...rasterTypes].find(([, mime]) => mime === type)?.[0];
    return extension ? new File([file], (file.name || 'attachment') + '.' + extension, {
      type: file.type, lastModified: file.lastModified,
    }) : file;
  });
}

export function chatBodyTooLarge() {
  return new ApiError(413, 'CHAT_REQUEST_TOO_LARGE', '');
}

export function validateChatFile(file: File) {
  if (!supportedExtensions.includes(getExtension(file.name))) {
    throw new ApiError(415, 'CHAT_FILE_UNSUPPORTED', file.name);
  }
  if (!file.size) throw new ApiError(400, 'CHAT_FILE_UNREADABLE', file.name);
  if (file.size > chatBodyLimit) throw chatBodyTooLarge();
}

function readData(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function rasterize(file: File, mimeType: string) {
  const image = await createImageBitmap(file.slice(0, file.size, mimeType));
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 4096 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('Could not encode the image'));
    }, 'image/png'));
  } finally { image.close(); }
}

async function readText(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

async function readOffice(file: File, fileType: ChatOfficeFormat, signal: AbortSignal): Promise<string> {
  const worker = new Worker(new URL('./chat-office.worker.ts', import.meta.url), { type: 'module' });
  let onAbort: () => void = () => undefined;
  try {
    return await new Promise<string>((resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      worker.onmessage = ({ data }: MessageEvent<string | null>) => {
        if (typeof data === 'string') resolve(data);
        else reject(new Error('Document extraction failed'));
      };
      worker.onerror = reject;
      worker.postMessage({ file, fileType });
    });
  } finally {
    signal.removeEventListener('abort', onAbort);
    worker.terminate();
  }
}

export async function prepareChatFiles(files: File[], signal: AbortSignal): Promise<ChatFile[]> {
  const prepared: ChatFile[] = [];
  let dataSize = 0;
  for (const file of files) {
    signal.throwIfAborted();
    validateChatFile(file);
    const name = file.name;
    const extension = getExtension(name);
    const rasterMime = rasterTypes.get(extension);
    const officeFormat = officeExtensions.find(format => format === extension);
    const mimeType = imageTypes.get(extension) ?? (rasterMime ? 'image/png'
      : extension === 'pdf' ? 'application/pdf' : 'text/plain');
    let data: string;
    try {
      if (mimeType === 'text/plain') {
        data = officeFormat ? await readOffice(file, officeFormat, signal) : await readText(file);
        if (!data.trim() || data.includes('\0')) throw new Error('File contains no readable text');
      } else {
        const blob = rasterMime ? await rasterize(file, rasterMime) : file;
        if (4 * Math.ceil(blob.size / 3) + dataSize > chatBodyLimit) throw chatBodyTooLarge();
        data = await readData(blob);
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, 'CHAT_FILE_UNREADABLE', name);
    }
    signal.throwIfAborted();
    dataSize += data.length;
    if (dataSize > chatBodyLimit) throw chatBodyTooLarge();
    prepared.push({ id: crypto.randomUUID(), name, mimeType, data });
  }
  return prepared;
}
