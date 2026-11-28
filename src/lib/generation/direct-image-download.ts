export type DirectDownloadTicket = { url: string; id: string; token: string };

type Bytes = Uint8Array<ArrayBuffer>;
type DownloadFile = { name: string; mime: string; size: number; parts: Bytes[] };
const types: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const MAX_IMAGE_BYTES = 50 * 1024 * 1024;

class FrameReader {
  private buffer: Uint8Array = new Uint8Array();
  private offset = 0;
  constructor(private reader: ReadableStreamDefaultReader<Uint8Array>) {}
  async read(size: number): Promise<Bytes | null> {
    const output = new Uint8Array(size);
    let copied = 0;
    while (copied < size) {
      if (this.offset >= this.buffer.length) {
        const next = await this.reader.read();
        if (next.done) {
          if (copied !== 0) throw new Error("下载中断");
          return null;
        }
        this.buffer = next.value;
        this.offset = 0;
        continue;
      }
      const length = Math.min(size - copied, this.buffer.length - this.offset);
      output.set(this.buffer.subarray(this.offset, this.offset + length), copied);
      copied += length;
      this.offset += length;
    }
    return output;
  }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let current = value;
  for (let i = 0; i < 8; i++) current = (current & 1 ? 0xedb88320 : 0) ^ (current >>> 1);
  return current >>> 0;
});

function fileCrc(parts: Bytes[]) {
  let crc = 0xffffffff;
  for (const bytes of parts) {
    for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Image files are already compressed. ZIP method 0 collects them without re-encoding.
function zipFiles(files: DownloadFile[]) {
  const bodies: BlobPart[] = [];
  const directory: Bytes[] = [];
  let offset = 0;
  let directorySize = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const checksum = fileCrc(file.parts);
    const local = new Uint8Array(30 + name.length);
    const entry = new DataView(local.buffer);
    entry.setUint32(0, 0x04034b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(12, 0x21, true);
    entry.setUint32(14, checksum, true);
    entry.setUint32(18, file.size, true);
    entry.setUint32(22, file.size, true);
    entry.setUint16(26, name.length, true);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length);
    const record = new DataView(central.buffer);
    record.setUint32(0, 0x02014b50, true);
    record.setUint16(4, 20, true);
    record.setUint16(6, 20, true);
    record.setUint16(14, 0x21, true);
    record.setUint32(16, checksum, true);
    record.setUint32(20, file.size, true);
    record.setUint32(24, file.size, true);
    record.setUint16(28, name.length, true);
    record.setUint32(42, offset, true);
    central.set(name, 46);
    bodies.push(local, ...file.parts);
    directory.push(central);
    offset += local.length + file.size;
    directorySize += central.length;
  }
  const end = new Uint8Array(22);
  const summary = new DataView(end.buffer);
  summary.setUint32(0, 0x06054b50, true);
  summary.setUint16(8, files.length, true);
  summary.setUint16(10, files.length, true);
  summary.setUint32(12, directorySize, true);
  summary.setUint32(16, offset, true);
  return new Blob([...bodies, ...directory, end], { type: "application/zip" });
}

export async function downloadDirectImages(ticket: DirectDownloadTicket, signal: AbortSignal) {
  const response = await fetch(ticket.url, {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: ticket.id, token: ticket.token }),
    signal,
  });
  if (!response.ok || !response.body) throw new Error("无法开始本地下载，请重试");
  const stream = response.body.getReader();
  const frames = new FrameReader(stream);
  const files: DownloadFile[] = [];
  let current: DownloadFile | null = null;
  let finished = false;
  try {
    while (true) {
      const bytes = await frames.read(5);
      if (!bytes) break;
      const type = bytes[0];
      const length = new DataView(bytes.buffer).getUint32(1);
      if (length > 48 * 1024 || (type !== 2 && length > 8)) throw new Error("下载数据无效");
      const data = await frames.read(length);
      if (!data) throw new Error("下载中断");
      if (type === 1) {
        if (current || files.length >= 4) throw new Error("下载数据无效");
        const format = decoder.decode(data);
        const mime = types[format];
        if (!Object.hasOwn(types, format)) throw new Error("图片格式无效");
        current = { name: "narra-" + ticket.id + "-" + (files.length + 1) + "." + format, mime, size: 0, parts: [] };
      } else if (type === 2 && current) {
        current.size += data.length;
        if (current.size > MAX_IMAGE_BYTES) throw new Error("图片超过下载大小限制");
        current.parts.push(data);
      } else if (type === 3 && current?.size && length === 0) {
        files.push(current);
        current = null;
      } else if (type === 4 && length === 1 && data[0] === files.length) {
        finished = true;
        break;
      } else throw new Error("下载数据无效");
    }
  } finally {
    await stream.cancel().catch(() => undefined);
    stream.releaseLock();
  }
  if (!finished || !files.length) throw new Error("本地下载失败，请重试");
  const blob = files.length === 1 ? new Blob(files[0].parts, { type: files[0].mime }) : zipFiles(files);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = files.length === 1 ? files[0].name : "narra-" + ticket.id + ".zip";
  document.body.append(link);
  try { link.click(); }
  finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
