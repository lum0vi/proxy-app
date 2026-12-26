import { OfficeParser } from 'officeparser/slim';
import type { ChatOfficeFormat } from './chat-files';

self.onmessage = async ({ data }: MessageEvent<{ file: File; fileType: ChatOfficeFormat }>) => {
  try {
    const document = await OfficeParser.parseOffice(await data.file.arrayBuffer(), {
      fileType: data.fileType,
      decompressionLimits: { maxUncompressedBytes: 128 * 1024 * 1024, maxXmlElements: 500_000, maxTableCells: 250_000 },
    });
    if (document.warnings?.some(warning => warning.code === 'TABLE_CELL_LIMIT_EXCEEDED')) {
      self.postMessage(null);
      return;
    }
    const { value } = await document.to('text', { includeImages: false, textConfig: { preserveLayout: false } });
    self.postMessage(value);
  } catch {
    self.postMessage(null);
  }
};
