const CHUNK_BYTES = 64 * 1024;

export interface AndroidExports {
  beginExport(): Promise<{ id: string }>;
  appendExport(options: { id: string; offset: number; data: string }): Promise<void>;
  save(options: { id: string; name: string; mime: string; length: number }): Promise<{ saved: boolean }>;
  discardExport(options: { id: string }): Promise<void>;
}

function readChunk(chunk: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      resolve(dataUrl.slice(dataUrl.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(chunk);
  });
}

export async function saveOnAndroid(files: AndroidExports, file: Blob, name: string): Promise<boolean> {
  const { id } = await files.beginExport();
  try {
    for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
      const data = await readChunk(file.slice(offset, offset + CHUNK_BYTES));
      await files.appendExport({ id, offset, data });
    }
    // The Android save picker persists these arguments if the app goes into the background.
    return (await files.save({ id, name, mime: file.type, length: file.size })).saved;
  } finally {
    await files.discardExport({ id }).catch(() => {});
  }
}
