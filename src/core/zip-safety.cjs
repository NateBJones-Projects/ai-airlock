'use strict';

const { Unzip, UnzipInflate } = require('fflate');

const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;
const MAX_ENTRY_BYTES = 12 * 1024 * 1024;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;
const MAX_ENTRIES = 256;

class ZipSafetyError extends Error {
  constructor(code) {
    super(code);
    this.name = 'ZipSafetyError';
    this.code = code;
  }
}

function fail(code) {
  throw new ZipSafetyError(code);
}

function coerceArchiveBuffer(input) {
  if (!Buffer.isBuffer(input) && !(input instanceof Uint8Array)) fail('INVALID_DOCX_BUFFER');
  const buffer = Buffer.isBuffer(input)
    ? input
    : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (buffer.length === 0) fail('EMPTY_ARCHIVE');
  if (buffer.length > MAX_ARCHIVE_BYTES) fail('ARCHIVE_TOO_LARGE');
  return buffer;
}

function findEndOfCentralDirectory(buffer) {
  const minimum = Math.max(0, buffer.length - 22 - 65_535);
  for (let offset = buffer.length - 22; offset >= minimum; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  fail('MALFORMED_ARCHIVE');
}

function validateEntryName(name) {
  if (!name || name.includes('\0') || name.includes('\\') || name.startsWith('/')) {
    fail('UNSAFE_ARCHIVE_PATH');
  }
  const segments = name.split('/');
  if (segments.some((segment) => segment === '..' || segment === '.')) fail('UNSAFE_ARCHIVE_PATH');
}

function crc32(buffer) {
  let value = 0xffffffff;
  for (const byte of buffer) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value >>> 1) ^ (0xedb88320 & -(value & 1));
    }
  }
  return (value ^ 0xffffffff) >>> 0;
}

function inspectZipDirectory(input) {
  const buffer = coerceArchiveBuffer(input);
  const endOffset = findEndOfCentralDirectory(buffer);
  const commentLength = buffer.readUInt16LE(endOffset + 20);
  if (endOffset + 22 + commentLength !== buffer.length) fail('MALFORMED_ARCHIVE');

  const disk = buffer.readUInt16LE(endOffset + 4);
  const centralDisk = buffer.readUInt16LE(endOffset + 6);
  const diskEntries = buffer.readUInt16LE(endOffset + 8);
  const totalEntries = buffer.readUInt16LE(endOffset + 10);
  const centralSize = buffer.readUInt32LE(endOffset + 12);
  const centralOffset = buffer.readUInt32LE(endOffset + 16);
  if (disk !== 0 || centralDisk !== 0 || diskEntries !== totalEntries
    || totalEntries === 0 || totalEntries > MAX_ENTRIES
    || centralSize === 0xffffffff || centralOffset === 0xffffffff
    || centralOffset + centralSize !== endOffset) {
    fail(totalEntries > MAX_ENTRIES ? 'TOO_MANY_ARCHIVE_PARTS' : 'MALFORMED_ARCHIVE');
  }

  const entries = [];
  const localRanges = [];
  const names = new Set();
  let totalUncompressed = 0;
  let cursor = centralOffset;
  for (let index = 0; index < totalEntries; index += 1) {
    if (cursor + 46 > endOffset || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      fail('MALFORMED_ARCHIVE');
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const expectedCrc32 = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const filenameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const entryCommentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const next = cursor + 46 + filenameLength + extraLength + entryCommentLength;
    if (next > endOffset || compressedSize === 0xffffffff || uncompressedSize === 0xffffffff
      || localOffset === 0xffffffff || localOffset + 30 > centralOffset
      || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      fail('MALFORMED_ARCHIVE');
    }
    if ((flags & 0x0001) !== 0) fail('ENCRYPTED_ARCHIVE');
    if ((flags & ~0x0800) !== 0) fail('UNSUPPORTED_ZIP_FLAGS');
    if (method !== 0 && method !== 8) fail('UNSUPPORTED_COMPRESSION');

    const centralNameBytes = buffer.subarray(cursor + 46, cursor + 46 + filenameLength);
    const name = centralNameBytes.toString('utf8');
    validateEntryName(name);
    const nameKey = name.toLocaleLowerCase('en-US');
    if (names.has(nameKey)) fail('DUPLICATE_ARCHIVE_PART');
    names.add(nameKey);
    if (uncompressedSize > MAX_ENTRY_BYTES) fail('ARCHIVE_PART_TOO_LARGE');
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_TOTAL_BYTES) fail('ARCHIVE_TOO_LARGE');

    const localFlags = buffer.readUInt16LE(localOffset + 6);
    const localMethod = buffer.readUInt16LE(localOffset + 8);
    const localCrc32 = buffer.readUInt32LE(localOffset + 14);
    const localCompressedSize = buffer.readUInt32LE(localOffset + 18);
    const localUncompressedSize = buffer.readUInt32LE(localOffset + 22);
    const localFilenameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const localNameStart = localOffset + 30;
    const localDataStart = localNameStart + localFilenameLength + localExtraLength;
    const localDataEnd = localDataStart + compressedSize;
    if (localDataEnd > centralOffset
      || !buffer.subarray(localNameStart, localNameStart + localFilenameLength).equals(centralNameBytes)
      || localFlags !== flags
      || localMethod !== method
      || localCrc32 !== expectedCrc32
      || localCompressedSize !== compressedSize
      || localUncompressedSize !== uncompressedSize) {
      fail('ARCHIVE_PART_DISAGREEMENT');
    }
    localRanges.push({ start: localOffset, end: localDataEnd });
    entries.push({ name, compressedSize, uncompressedSize, crc32: expectedCrc32 });
    cursor = next;
  }
  if (cursor !== endOffset) fail('MALFORMED_ARCHIVE');
  localRanges.sort((left, right) => left.start - right.start);
  for (let index = 1; index < localRanges.length; index += 1) {
    if (localRanges[index].start < localRanges[index - 1].end) fail('OVERLAPPING_ARCHIVE_PARTS');
  }
  return { buffer, entries };
}

function unzipValidated(input) {
  const inspection = inspectZipDirectory(input);
  const expected = new Map(inspection.entries.map((entry) => [entry.name, entry]));
  const files = Object.create(null);
  let totalOutput = 0;

  try {
    const unzipper = new Unzip((file) => {
      const expectedEntry = expected.get(file.name);
      if (!expectedEntry || files[file.name]) fail('ARCHIVE_PART_DISAGREEMENT');
      const chunks = [];
      let size = 0;
      file.ondata = (error, chunk, final) => {
        if (error) fail('MALFORMED_ARCHIVE');
        size += chunk.length;
        totalOutput += chunk.length;
        if (size > MAX_ENTRY_BYTES || totalOutput > MAX_TOTAL_BYTES) fail('ARCHIVE_TOO_LARGE');
        chunks.push(Buffer.from(chunk));
        if (final) {
          if (size !== expectedEntry.uncompressedSize) fail('ARCHIVE_PART_DISAGREEMENT');
          const contents = Buffer.concat(chunks, size);
          if (crc32(contents) !== expectedEntry.crc32) fail('ARCHIVE_PART_DISAGREEMENT');
          files[file.name] = contents;
        }
      };
      file.start();
    });
    unzipper.register(UnzipInflate);
    unzipper.push(new Uint8Array(inspection.buffer), true);
  } catch (error) {
    if (error instanceof ZipSafetyError) throw error;
    fail('MALFORMED_ARCHIVE');
  }

  if (Object.keys(files).length !== inspection.entries.length) fail('ARCHIVE_PART_DISAGREEMENT');
  return files;
}

module.exports = {
  ZipSafetyError,
  inspectZipDirectory,
  unzipValidated,
};
