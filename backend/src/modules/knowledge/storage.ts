import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, lstat, realpath, unlink } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { isAbsolute, resolve, sep } from 'node:path';
import { env } from '../../config/env.js';
import { HttpError } from '../../middleware/errors.js';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_PNG_RASTER_BYTES = 32 * 1024 * 1024;
export type SupportedImageType = 'image/jpeg' | 'image/png' | 'image/webp';
export interface StoredImage { storageKey: string; mediaType: SupportedImageType; byteSize: number; sha256: string; originalName: string; }

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let index = start; index < end; index += 1) {
    crc ^= bytes[index]!;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function validPng(bytes: Uint8Array): boolean {
  if (bytes.length < 45 || ![0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a].every((value, index) => bytes[index] === value)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8; let first = true; let sawData = false; let sawEnd = false; const compressed: Buffer[] = [];
  let rasterBytes = 0; const scanlines: Array<{ rowLength: number; count: number }> = [];
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const typeOffset = offset + 4; const dataOffset = offset + 8; const end = dataOffset + length;
    if (end + 4 > bytes.length) return false;
    const type = String.fromCharCode(...bytes.slice(typeOffset, typeOffset + 4));
    if (!/^[A-Za-z]{4}$/.test(type) || crc32(bytes, typeOffset, end) !== view.getUint32(end)) return false;
    if (first) {
      if (type !== 'IHDR' || length !== 13) return false;
      const width = view.getUint32(dataOffset); const height = view.getUint32(dataOffset + 4);
      const depth = bytes[dataOffset + 8]!; const color = bytes[dataOffset + 9]!;
      const validDepths: Record<number, number[]> = { 0: [1,2,4,8,16], 2: [8,16], 3: [1,2,4,8], 4: [8,16], 6: [8,16] };
      if (!width || !height || width * height > 100_000_000 || !validDepths[color]?.includes(depth) || bytes[dataOffset + 10] !== 0 || bytes[dataOffset + 11] !== 0 || (bytes[dataOffset + 12] !== 0 && bytes[dataOffset + 12] !== 1)) return false;
      const channels: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
      const passes = bytes[dataOffset + 12] === 0
        ? [[0,0,1,1]]
        : [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];
      for (const [x0, y0, dx, dy] of passes) {
        const passWidth = width <= x0! ? 0 : Math.ceil((width - x0!) / dx!);
        const passHeight = height <= y0! ? 0 : Math.ceil((height - y0!) / dy!);
        if (!passWidth || !passHeight) continue;
        const rowLength = Math.ceil(passWidth * channels[color]! * depth / 8) + 1;
        rasterBytes += rowLength * passHeight;
        scanlines.push({ rowLength, count: passHeight });
      }
      if (rasterBytes > MAX_PNG_RASTER_BYTES) return false;
      first = false;
    } else if (type === 'IHDR') return false;
    if (type === 'IDAT') { sawData = true; compressed.push(Buffer.from(bytes.slice(dataOffset, end))); }
    if (type === 'IEND') {
      if (length !== 0 || !sawData || end + 4 !== bytes.length) return false;
      sawEnd = true; break;
    }
    offset = end + 4;
  }
  if (first || !sawData || !sawEnd) return false;
  try {
    const raster = inflateSync(Buffer.concat(compressed), { maxOutputLength: rasterBytes + 1 });
    if (raster.length !== rasterBytes) return false;
    let cursor = 0;
    for (const { rowLength, count } of scanlines) {
      for (let row = 0; row < count; row += 1) {
        if (raster[cursor]! > 4) return false;
        cursor += rowLength;
      }
    }
    return cursor === raster.length;
  } catch { return false; }
}
function validJpeg(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) return false;
  const startOfFrame = new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);
  let offset = 2; let frame = false; let scan = false;
  while (offset <= bytes.length - 2) {
    if (bytes[offset] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++]!;
    if (marker === 0xd9) return frame && scan && offset === bytes.length;
    if (marker === 0x00 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) return false;
    if (marker === 0x01) continue;
    if (offset + 2 > bytes.length) return false;
    const length = (bytes[offset]! << 8) | bytes[offset + 1]!;
    if (length < 2 || offset + length > bytes.length) return false;
    if (startOfFrame.has(marker)) {
      const height = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
      const width = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      if (length < 8 || !height || !width || width * height > 100_000_000) return false;
      frame = true;
    }
    offset += length;
    if (marker === 0xda) {
      if (!frame) return false;
      scan = true;
      while (offset < bytes.length - 1) {
        if (bytes[offset] !== 0xff) { offset += 1; continue; }
        const next = bytes[offset + 1];
        if (next === 0x00 || (next !== undefined && next >= 0xd0 && next <= 0xd7)) { offset += 2; continue; }
        break;
      }
    }
  }
  return false;
}
function validWebp(bytes: Uint8Array): boolean {
  if (bytes.length < 30 || String.fromCharCode(...bytes.slice(0, 4)) !== 'RIFF' || String.fromCharCode(...bytes.slice(8, 12)) !== 'WEBP') return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) + 8 !== bytes.length) return false;
  let offset = 12; let imageChunk = false; let extendedHeader = false;
  while (offset + 8 <= bytes.length) {
    const type = String.fromCharCode(...bytes.slice(offset, offset + 4)); const length = view.getUint32(offset + 4, true);
    const data = offset + 8; const end = data + length;
    if (end + (length & 1) > bytes.length) return false;
    if (type === 'VP8X') {
      if (length !== 10 || bytes[data + 1] !== 0 || bytes[data + 2] !== 0 || bytes[data + 3] !== 0) return false;
      const width = 1 + bytes[data + 4]! + (bytes[data + 5]! << 8) + (bytes[data + 6]! << 16);
      const height = 1 + bytes[data + 7]! + (bytes[data + 8]! << 8) + (bytes[data + 9]! << 16);
      if (width * height > 100_000_000) return false;
      extendedHeader = true;
    } else if (type === 'VP8 ') {
      if (length < 10 || bytes[data + 3] !== 0x9d || bytes[data + 4] !== 0x01 || bytes[data + 5] !== 0x2a) return false;
      imageChunk = true;
    } else if (type === 'VP8L') {
      if (length < 5 || bytes[data] !== 0x2f) return false;
      imageChunk = true;
    }
    offset = end + (length & 1);
  }
  return offset === bytes.length && imageChunk && (!extendedHeader || imageChunk);
}

export function detectImageType(bytes: Uint8Array): SupportedImageType | null {
  if (validPng(bytes)) return 'image/png';
  if (validJpeg(bytes)) return 'image/jpeg';
  if (validWebp(bytes)) return 'image/webp';
  return null;
}
export function safeOriginalName(value: string): string {
  const base = value.replace(/\\/g, '/').split('/').at(-1) ?? '';
  // eslint-disable-next-line no-control-regex -- reject control bytes in display filenames
  const clean = base.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255);
  return clean && clean !== '.' && clean !== '..' ? clean : 'image';
}
export function validateImage(bytes: Uint8Array, claimedType: string, maximum = MAX_IMAGE_BYTES): SupportedImageType {
  if (!bytes.length || bytes.length > maximum) throw new HttpError(413, 'KNOWLEDGE_IMAGE_SIZE', 'Image must be no larger than the configured upload limit.');
  const actual = detectImageType(bytes);
  if (!actual || actual !== claimedType) throw new HttpError(422, 'KNOWLEDGE_IMAGE_TYPE', 'Only valid JPEG, PNG and WebP image files are supported.');
  return actual;
}
async function storageRoot(directory = env.KNOWLEDGE_STORAGE_DIR): Promise<string> {
  if (!isAbsolute(directory)) throw new HttpError(500, 'KNOWLEDGE_STORAGE_CONFIG', 'Knowledge image storage is not configured.');
  const root = resolve(directory);
  const info = await lstat(root).catch(() => null);
  if (!info) throw new HttpError(500, 'KNOWLEDGE_STORAGE_CONFIG', 'Private Knowledge image storage is unavailable.');
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) throw new HttpError(500, 'KNOWLEDGE_STORAGE_CONFIG', 'Knowledge image storage is not a private directory.');
  const actual = await realpath(root);
  if (actual !== root && !actual.startsWith(`${root}${sep}`)) throw new HttpError(500, 'KNOWLEDGE_STORAGE_CONFIG', 'Knowledge image storage path is invalid.');
  return actual;
}
export async function assertKnowledgeStorageReady(directory = env.KNOWLEDGE_STORAGE_DIR): Promise<void> {
  await storageRoot(directory);
}
export async function writeImage(bytes: Uint8Array, claimedType: string, originalName: string, maximum = MAX_IMAGE_BYTES): Promise<StoredImage> {
  const mediaType = validateImage(bytes, claimedType, maximum);
  const root = await storageRoot();
  const storageKey = randomUUID();
  const target = resolve(root, storageKey);
  if (!target.startsWith(`${root}${sep}`)) throw new HttpError(400, 'KNOWLEDGE_STORAGE_PATH', 'Image storage path is invalid.');
  const handle = await open(target, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); }
  catch (error) { await handle.close(); await unlink(target).catch(() => undefined); throw error; }
  await handle.close();
  return { storageKey, mediaType, byteSize: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex'), originalName: safeOriginalName(originalName) };
}
export async function readImage(storageKey: string, expectedSize: number): Promise<Buffer> {
  if (!/^[0-9a-f-]{36}$/.test(storageKey)) throw new HttpError(404, 'KNOWLEDGE_ATTACHMENT_NOT_FOUND', 'Image not found.');
  const root = await storageRoot();
  const target = resolve(root, storageKey);
  if (!target.startsWith(`${root}${sep}`)) throw new HttpError(404, 'KNOWLEDGE_ATTACHMENT_NOT_FOUND', 'Image not found.');
  const info = await lstat(target).catch(() => null);
  if (!info?.isFile() || info.isSymbolicLink() || info.size !== expectedSize) throw new HttpError(404, 'KNOWLEDGE_ATTACHMENT_NOT_FOUND', 'Image not found.');
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size !== expectedSize) throw new HttpError(404, 'KNOWLEDGE_ATTACHMENT_NOT_FOUND', 'Image not found.');
    return await handle.readFile();
  } finally { await handle.close(); }
}
export async function removeStoredImage(storageKey: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/.test(storageKey)) return;
  const root = await storageRoot();
  const target = resolve(root, storageKey);
  if (target.startsWith(`${root}${sep}`)) await unlink(target).catch(() => undefined);
}
