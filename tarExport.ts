/**
 * Pure-JS POSIX ustar TAR archive generator for in-browser Download TAR exports.
 * Zero dependencies; produces valid 512-byte-blocked archives with checksums.
 */
export interface TarInputFile {
  name: string;
  content: string | Uint8Array;
}

function writeAscii(buf: Uint8Array, offset: number, length: number, text: string): void {
  for (let i = 0; i < length; i++) {
    buf[offset + i] = i < text.length ? text.charCodeAt(i) & 0x7f : 0;
  }
}

function writeOctal(buf: Uint8Array, offset: number, length: number, value: number): void {
  const oct = Math.max(0, Math.floor(value)).toString(8).padStart(length - 1, "0");
  writeAscii(buf, offset, length - 1, oct.slice(-(length - 1)));
  buf[offset + length - 1] = 0;
}

export function buildUstarTar(files: TarInputFile[]): Uint8Array {
  const enc = new TextEncoder();
  const blocks: Uint8Array[] = [];
  const nowSec = Math.floor(Date.now() / 1000);

  for (const file of files) {
    const data = typeof file.content === "string" ? enc.encode(file.content) : file.content;
    const header = new Uint8Array(512);
    const cleanName = file.name.replace(/^\/+/, "").slice(0, 99);

    writeAscii(header, 0, 100, cleanName);
    writeOctal(header, 100, 8, 0o644);
    writeOctal(header, 108, 8, 0);
    writeOctal(header, 116, 8, 0);
    writeOctal(header, 124, 12, data.length);
    writeOctal(header, 136, 12, nowSec);
    // Checksum field filled with spaces while computing
    for (let i = 148; i < 156; i++) header[i] = 32;
    header[156] = 48; // '0' regular file
    writeAscii(header, 257, 6, "ustar\0");
    writeAscii(header, 263, 2, "00");

    let sum = 0;
    for (let i = 0; i < 512; i++) sum += header[i]!;
    const chk = sum.toString(8).padStart(6, "0");
    writeAscii(header, 148, 6, chk);
    header[154] = 0;
    header[155] = 32;

    blocks.push(header);
    const padLen = (512 - (data.length % 512)) % 512;
    const body = new Uint8Array(data.length + padLen);
    body.set(data, 0);
    blocks.push(body);
  }

  // Two 512-byte zero blocks terminate a POSIX tar archive
  blocks.push(new Uint8Array(1024));

  const total = blocks.reduce((acc, b) => acc + b.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const b of blocks) {
    out.set(b, pos);
    pos += b.length;
  }
  return out;
}

export function triggerTarDownload(filename: string, files: TarInputFile[]): number {
  const bytes = buildUstarTar(files);
  if (typeof document !== "undefined" && typeof URL !== "undefined" && typeof Blob !== "undefined") {
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/x-tar" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  return bytes.length;
}
