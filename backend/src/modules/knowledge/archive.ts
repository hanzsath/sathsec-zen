import { strToU8, unzipSync, zipSync } from 'fflate';
import type { UnzipFileInfo, Zippable } from 'fflate';
import { HttpError } from '../../middleware/errors.js';
import { normalizeImportPath } from './markdown.js';

export const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;
export const MAX_EXPANDED_BYTES = 20 * 1024 * 1024;
export const MAX_ARCHIVE_FILES = 500;
export interface VaultFiles { articles: Array<{ path: string; content: string }>; images: Array<{ path: string; bytes: Uint8Array }>; unsupported: number; }

function isIgnored(name: string) { return name.split('/').some((part) => part === '.obsidian' || part === '.git' || part.startsWith('.')); }
function isUnsafeArchivePath(path: string) {
  const segments = (path.endsWith('/') ? path.slice(0, -1) : path).split('/');
  // eslint-disable-next-line no-control-regex -- reject control bytes before ZIP path handling
  return !path || path.startsWith('/') || path.startsWith('\\') || /^[a-zA-Z]:/.test(path) || path.includes('\\') || /[\u0000-\u001f]/.test(path) || segments.some((part) => !part || part === '..' || part === '.' || /^[a-zA-Z]:/.test(part));
}
function safeImagePath(path: string) {
  if (!path || path.startsWith('/') || path.startsWith('\\') || /^[a-zA-Z]:/.test(path) || path.includes('\\')) return false;
  const segments = path.split('/');
  if (segments.some((part) => !part || part === '.' || part === '..')) return false;
  return /\.(?:png|jpe?g|webp)$/i.test(path);
}
function zipEntryAllowed(info: UnzipFileInfo, meter: { count: number; bytes: number; unsupported: number }) {
  meter.count++;
  if (meter.count > MAX_ARCHIVE_FILES) throw new HttpError(413, 'KNOWLEDGE_IMPORT_FILE_COUNT', 'The archive contains too many files.');
  const type = (info.attrs >>> 16) & 0xf000;
  if (type === 0xa000) throw new HttpError(422, 'KNOWLEDGE_IMPORT_SYMLINK', 'Symbolic links are not allowed in an import archive.');
  if (isUnsafeArchivePath(info.name)) throw new HttpError(422, 'KNOWLEDGE_IMPORT_PATH', 'The archive contains an unsafe path.');
  if (info.name.endsWith('/') || isIgnored(info.name)) return false;
  const supported = normalizeImportPath(info.name) !== null || safeImagePath(info.name);
  if (!supported) { meter.unsupported++; return false; }
  const perFile = info.name.toLowerCase().endsWith('.md') ? 500_000 : 5 * 1024 * 1024;
  if (!Number.isSafeInteger(info.originalSize) || info.originalSize < 0 || info.originalSize > perFile) throw new HttpError(413, 'KNOWLEDGE_IMPORT_FILE_SIZE', 'An archive file exceeds the supported size limit.');
  meter.bytes += info.originalSize;
  if (meter.bytes > MAX_EXPANDED_BYTES) throw new HttpError(413, 'KNOWLEDGE_IMPORT_EXPANDED_SIZE', 'The expanded archive exceeds the 20 MB limit.');
  return true;
}
export function readVaultZip(bytes: Uint8Array): VaultFiles {
  if (!bytes.length || bytes.byteLength > MAX_ARCHIVE_BYTES) throw new HttpError(413, 'KNOWLEDGE_IMPORT_ARCHIVE_SIZE', 'The archive exceeds the 25 MB upload limit.');
  const meter = { count: 0, bytes: 0, unsupported: 0 };
  try {
    const files = unzipSync(bytes, { filter: (info) => zipEntryAllowed(info, meter), filenameDecoder: (encoded) => new TextDecoder('utf-8', { fatal: true }).decode(encoded) });
    const articles: VaultFiles['articles'] = [];
    const images: VaultFiles['images'] = [];
    let actualBytes = 0;
    for (const [path, content] of Object.entries(files)) {
      actualBytes += content.byteLength;
      if (actualBytes > MAX_EXPANDED_BYTES) throw new HttpError(413, 'KNOWLEDGE_IMPORT_EXPANDED_SIZE', 'The expanded archive exceeds the 20 MB limit.');
      if (normalizeImportPath(path)) articles.push({ path, content: new TextDecoder('utf-8', { fatal: true }).decode(content) });
      else if (safeImagePath(path)) images.push({ path, bytes: content });
    }
    if (!articles.length) throw new HttpError(422, 'KNOWLEDGE_IMPORT_EMPTY', 'The archive contains no supported Markdown articles.');
    return { articles, images, unsupported: meter.unsupported };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(422, 'KNOWLEDGE_IMPORT_ARCHIVE_INVALID', 'The archive is invalid or uses an unsupported compression format.');
  }
}
export function createPortableZip(files: Record<string, Uint8Array | string>): Uint8Array {
  const archive: Zippable = {};
  let expandedBytes = 0;
  let fileCount = 0;
  for (const [path, value] of Object.entries(files)) {
    fileCount += 1;
    if (fileCount > MAX_ARCHIVE_FILES) throw new HttpError(413, 'KNOWLEDGE_EXPORT_FILE_COUNT', 'The exported library exceeds the 500-file limit.');
    expandedBytes += typeof value === 'string' ? Buffer.byteLength(value, 'utf8') : value.byteLength;
    if (expandedBytes > MAX_EXPANDED_BYTES) throw new HttpError(413, 'KNOWLEDGE_EXPORT_SIZE', 'The exported library exceeds the 20 MB expanded-size limit.');
    archive[path] = typeof value === 'string' ? strToU8(value) : value;
  }
  const result = zipSync(archive, { level: 6 });
  if (result.byteLength > MAX_ARCHIVE_BYTES) throw new HttpError(413, 'KNOWLEDGE_EXPORT_SIZE', 'The exported library exceeds the 25 MB download limit.');
  return result;
}
export function portablePath(value: string) {
  // eslint-disable-next-line no-control-regex -- control bytes must not enter exported paths
  return value.normalize('NFC').replace(/[\\/\u0000-\u001f]/g, '-').replace(/^\.+/, '').trim().slice(0, 100) || 'Untitled';
}
