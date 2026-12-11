import type { ChatFile } from './chat-files';

async function withStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => T): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('ksapi-chat', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('files'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const transaction = db.transaction('files', mode);
    const result = action(transaction.objectStore('files'));
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    return result;
  } finally { db.close(); }
}

export async function readChatFiles(conversation: string, ids: string[]): Promise<ChatFile[]> {
  const requests = await withStore('readonly', store => ids.map(id => store.get([conversation, id])));
  return requests.flatMap(request => request.result ? [request.result as ChatFile] : []);
}

export async function saveChatFiles(conversation: string, files: ChatFile[]): Promise<void> {
  await withStore('readwrite', store => {
    for (const file of files) store.put(file, [conversation, file.id]);
  });
}

export async function deleteChatFiles(conversation: string, ids: string[]): Promise<void> {
  await withStore('readwrite', store => {
    for (const id of ids) store.delete([conversation, id]);
  });
}
