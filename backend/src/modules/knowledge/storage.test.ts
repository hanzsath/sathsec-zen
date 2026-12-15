import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertKnowledgeStorageReady, detectImageType, safeOriginalName, validateImage } from './storage.js';

describe('Knowledge image validation', () => {
  const png = readFileSync(new URL('./fixtures/tiny.png', import.meta.url));
  const jpeg = readFileSync(new URL('./fixtures/tiny.jpg', import.meta.url));
  const webp = readFileSync(new URL('./fixtures/tiny.webp', import.meta.url));
  it('detects supported raster signatures and sanitizes display names', () => {
    expect(detectImageType(png)).toBe('image/png');
    expect(safeOriginalName('../../diagram.png')).toBe('diagram.png');
    expect(safeOriginalName('../')).toBe('image');
    expect(validateImage(png, 'image/png')).toBe('image/png');
    expect(validateImage(jpeg, 'image/jpeg')).toBe('image/jpeg');
    expect(validateImage(webp, 'image/webp')).toBe('image/webp');
  });
  it('rejects malformed image payloads, mismatched types, active formats and oversized files', () => {
    expect(() => validateImage(png, 'image/jpeg')).toThrow(/valid JPEG, PNG and WebP/i);
    expect(() => validateImage(Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,...new Array(40).fill(0)]), 'image/png')).toThrow(/valid JPEG, PNG and WebP/i);
    expect(() => validateImage(Uint8Array.from([0xff,0xd8,0xff,0xd9]), 'image/jpeg')).toThrow(/valid JPEG, PNG and WebP/i);
    expect(() => validateImage(new TextEncoder().encode('RIFF\x04\x00\x00\x00WEBP'), 'image/webp')).toThrow(/valid JPEG, PNG and WebP/i);
    expect(() => validateImage(new TextEncoder().encode('<svg/>'), 'image/svg+xml')).toThrow(/valid JPEG, PNG and WebP/i);
    expect(() => validateImage(png, 'image/png', 10)).toThrow(/upload limit/i);
  });
  it('rejects PNGs whose decoded raster would exceed the decompression budget', () => {
    const large = Uint8Array.from(png);
    const view = new DataView(large.buffer, large.byteOffset, large.byteLength);
    view.setUint32(16, 3000);
    view.setUint32(20, 3000);
    let crc = 0xffffffff;
    for (let index = 12; index < 29; index += 1) {
      crc ^= large[index]!;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    view.setUint32(29, (crc ^ 0xffffffff) >>> 0);
    expect(detectImageType(large)).toBeNull();
    expect(() => validateImage(large, 'image/png')).toThrow(/valid JPEG, PNG and WebP/i);
  });
  it('requires pre-provisioned private storage and never creates an ephemeral fallback', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zen-knowledge-storage-test-'));
    const missing = join(root, 'not-mounted');
    try {
      await expect(assertKnowledgeStorageReady(missing)).rejects.toMatchObject({ code: 'KNOWLEDGE_STORAGE_CONFIG' });
      await expect(stat(missing)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(assertKnowledgeStorageReady(root)).resolves.toBeUndefined();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
