export function zipFixture(name = 'hello.txt', content = Buffer.from('Hello LAN')): Buffer {
  return zipEntries([{ name, content }]);
}

export function zipEntries(entries: ReadonlyArray<{ name: string; content: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const { name, content } of entries) {
    const filename = Buffer.from(name);
    let crc = 0xffffffff;
    for (const byte of content) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) {
        crc = (crc >>> 1) ^ ((crc & 1) === 1 ? 0xedb88320 : 0);
      }
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(filename.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(content.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(filename.length, 28);
    central.writeUInt32LE(offset, 42);
    localParts.push(local, filename, content);
    centralParts.push(central, filename);
    offset += local.length + filename.length + content.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

export const accessKey = 'test-key-for-lan-file-service-123456';
export const apiPrefix = '/api/v1';

export async function readZipEntries(bytes: Buffer): Promise<Array<{ name: string; content: Buffer }>> {
  const { default: yauzl } = await import('yauzl');
  return new Promise((resolve, reject): void => {
    yauzl.fromBuffer(bytes, { lazyEntries: true }, (error, archive): void => {
      if (error || !archive) {
        reject(error ?? new Error('Unable to open ZIP'));
        return;
      }
      const entries: Array<{ name: string; content: Buffer }> = [];
      archive.on('error', reject);
      archive.on('entry', (entry: import('yauzl').Entry): void => {
        archive.openReadStream(entry, (streamError, stream): void => {
          if (streamError || !stream) {
            archive.close();
            reject(streamError ?? new Error('Unable to read ZIP entry'));
            return;
          }
          const chunks: Buffer[] = [];
          stream.on('error', reject);
          stream.on('data', (chunk: Buffer): void => { chunks.push(chunk); });
          stream.on('end', (): void => {
            entries.push({ name: entry.fileName, content: Buffer.concat(chunks) });
            archive.readEntry();
          });
        });
      });
      archive.on('end', (): void => { resolve(entries); });
      archive.readEntry();
    });
  });
}
