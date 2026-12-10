'use strict';

const JSZip = require('jszip');
const { verifySanitizedOutput } = require('./verification.cjs');

const REQUIRED_OUTPUT_PARTS = new Set([
  '[Content_Types].xml',
  '_rels/.rels',
  'word/document.xml',
]);

const ALLOWED_OUTPUT_PARTS = new Set([
  '[Content_Types].xml',
  '_rels/.rels',
  'docProps/app.xml',
  'docProps/core.xml',
  'docProps/custom.xml',
  'word/document.xml',
  'word/_rels/document.xml.rels',
  'word/styles.xml',
  'word/numbering.xml',
  'word/settings.xml',
  'word/fontTable.xml',
  'word/footnotes.xml',
  'word/_rels/footnotes.xml.rels',
  'word/endnotes.xml',
  'word/_rels/endnotes.xml.rels',
  'word/_rels/fontTable.xml.rels',
]);

function decodeXmlEntities(value) {
  if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/iu.test(value)) {
    throw new TypeError('Unsupported XML entity.');
  }
  return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/giu, (entity, token) => {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    const normalized = token.toLocaleLowerCase('en-US');
    if (Object.prototype.hasOwnProperty.call(named, normalized)) return named[normalized];
    const codePoint = normalized.startsWith('#x')
      ? Number.parseInt(normalized.slice(2), 16)
      : Number.parseInt(normalized.slice(1), 10);
    if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) {
      throw new TypeError('Invalid XML character reference.');
    }
    return String.fromCodePoint(codePoint);
  });
}

function extractGeneratedDocumentText(xml) {
  if (/<!DOCTYPE|<!ENTITY/iu.test(xml)) throw new TypeError('Unsafe XML declaration.');
  const body = xml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/u)?.[1];
  if (typeof body !== 'string') throw new TypeError('Document body is missing.');
  const paragraphs = [];
  for (const paragraph of body.matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/gu)) {
    const content = paragraph[1];
    let text = '';
    for (const token of content.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/gu)) {
      if (token[1] !== undefined) text += decodeXmlEntities(token[1]);
      else if (token[2] === 'tab') text += '\t';
      else text += '\n';
    }
    if (/<w:t\b/iu.test(content)
      && [...content.matchAll(/<w:t\b/gu)].length !== [...content.matchAll(/<w:t(?:\s[^>]*)?>[\s\S]*?<\/w:t>/gu)].length) {
      throw new TypeError('Text node structure is unsupported.');
    }
    text = text.replace(/\n$/u, '');
    paragraphs.push(text);
  }
  if (paragraphs.length === 0) throw new TypeError('Document paragraphs are missing.');
  return paragraphs.join('\n');
}

async function verifyDocxOutput(input, expectedText, removedFindings, sourceText) {
  if (!Buffer.isBuffer(input) && !(input instanceof Uint8Array)) {
    throw new TypeError('DOCX verification requires a buffer.');
  }
  if (typeof expectedText !== 'string') throw new TypeError('Expected DOCX text is required.');

  let archive;
  try {
    archive = await JSZip.loadAsync(Buffer.from(input), {
      checkCRC32: true,
      createFolders: false,
    });
  } catch {
    return { ok: false, status: 'FAILED', checkedValues: 0, leaks: [], structural: false };
  }

  const names = Object.values(archive.files)
    .filter((entry) => !entry.dir)
    .map((entry) => entry.name)
    .sort();
  if ([...REQUIRED_OUTPUT_PARTS].some((name) => !names.includes(name))
    || names.some((name) => !ALLOWED_OUTPUT_PARTS.has(name))) {
    return { ok: false, status: 'FAILED', checkedValues: 0, leaks: [], structural: false };
  }

  const decodedParts = [];
  let documentXml = '';
  try {
    for (const name of names) {
      const bytes = await archive.file(name).async('uint8array');
      if (name.endsWith('.xml') || name.endsWith('.rels')) {
        const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        decodedParts.push(xml, decodeXmlEntities(xml));
        if (name === 'word/document.xml') documentXml = xml;
      }
    }
  } catch {
    return { ok: false, status: 'FAILED', checkedValues: 0, leaks: [], structural: false };
  }

  let independentlyExtracted;
  try {
    independentlyExtracted = extractGeneratedDocumentText(documentXml);
  } catch {
    return { ok: false, status: 'FAILED', checkedValues: 0, leaks: [], structural: false };
  }
  if (independentlyExtracted !== expectedText.replace(/\r\n?/gu, '\n')) {
    return { ok: false, status: 'FAILED', checkedValues: 0, leaks: [], structural: false };
  }

  // The source is passed on when it is known, so a value that occurred more than once in the
  // source is judged on the number of copies rather than on a single match.
  const source = typeof sourceText === 'string' ? sourceText : null;
  const textCheck = verifySanitizedOutput(
    source === null ? independentlyExtracted : { output: independentlyExtracted, removed: removedFindings, sourceText: source },
    removedFindings
  );
  const packageCheck = verifySanitizedOutput(
    source === null ? decodedParts.join('\n') : { output: decodedParts.join('\n'), removed: removedFindings, sourceText: source },
    removedFindings
  );
  const leaks = [...textCheck.leaks, ...packageCheck.leaks]
    .filter((leak, index, all) => all.findIndex((candidate) => (
      candidate.findingId === leak.findingId && candidate.matchType === leak.matchType
    )) === index);
  return {
    ok: textCheck.ok && packageCheck.ok,
    status: textCheck.ok && packageCheck.ok ? 'PASSED' : 'FAILED',
    checkedValues: Math.max(textCheck.checkedValues, packageCheck.checkedValues),
    leaks,
    structural: true,
  };
}

module.exports = {
  extractGeneratedDocumentText,
  verifyDocxOutput,
};

