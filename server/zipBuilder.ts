import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Buffer;
}

function collectFilesRecursive(baseRoot: string, dirPath: string, prefix: string, out: ZipEntry[]) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (
      entry.name === 'node_modules' ||
      entry.name === '.git' ||
      entry.name === 'aistudio' ||
      entry.name === 'dist' ||
      entry.name === '.wa_sessions' ||
      entry.name.startsWith('.env')
    ) {
      continue;
    }
    const full = path.resolve(dirPath, entry.name);
    if (!full.startsWith(baseRoot + path.sep)) continue;
    const relName = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      collectFilesRecursive(baseRoot, full, relName, out);
    } else if (entry.isFile()) {
      out.push({ name: relName, data: fs.readFileSync(full) });
    }
  }
}

export interface VirtualZipFile {
  relPath: string;
  content: string | Buffer;
}

export function createProjectZipBuffer(
  rootDir: string,
  rootFolderName: string,
  allowedFiles: string[],
  allowedDirs: string[],
  virtualFiles: VirtualZipFile[] = [],
): Buffer {
  const entries: ZipEntry[] = [];
  const overriddenPaths = new Set(virtualFiles.map((f) => f.relPath));

  const prefixPath = (rel: string) => (rootFolderName ? `${rootFolderName}/${rel}` : rel);

  for (const vf of virtualFiles) {
    entries.push({
      name: prefixPath(vf.relPath),
      data: typeof vf.content === 'string' ? Buffer.from(vf.content, 'utf8') : vf.content,
    });
  }

  for (const relFile of allowedFiles) {
    if (overriddenPaths.has(relFile)) continue;
    const abs = path.resolve(rootDir, relFile);
    if (abs.startsWith(rootDir + path.sep) && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      entries.push({
        name: prefixPath(relFile),
        data: fs.readFileSync(abs),
      });
    }
  }

  for (const relDir of allowedDirs) {
    const abs = path.resolve(rootDir, relDir);
    if (abs.startsWith(rootDir + path.sep) && fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
      collectFilesRecursive(rootDir, abs, prefixPath(relDir), entries);
    }
  }

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed, { level: 9 });
    const checksum = crc32(uncompressed);

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0, 12); // mod date
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressed);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}
