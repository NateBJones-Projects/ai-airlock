'use strict';

const {
  Document,
  Packer,
  Paragraph,
  TextRun,
} = require('docx');
const {
  XMLBuilder,
  XMLParser,
  XMLValidator,
} = require('fast-xml-parser');
const { strFromU8, zipSync } = require('fflate');
const { ZipSafetyError, unzipValidated } = require('./zip-safety.cjs');

const REQUIRED_PARTS = new Set([
  '[Content_Types].xml',
  '_rels/.rels',
  'word/document.xml',
]);

const ALLOWED_PARTS = new Set([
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
  'word/webSettings.xml',
  'word/theme/theme1.xml',
  'word/comments.xml',
  'word/_rels/comments.xml.rels',
  'word/footnotes.xml',
  'word/_rels/footnotes.xml.rels',
  'word/endnotes.xml',
  'word/_rels/endnotes.xml.rels',
  'word/_rels/fontTable.xml.rels',
]);

const AUXILIARY_TEXT_PARTS = new Set([
  'word/footnotes.xml',
  'word/endnotes.xml',
]);

const SAFE_RELATIONSHIP_SUFFIXES = new Set([
  'officeDocument',
  'metadata/core-properties',
  'extended-properties',
  'custom-properties',
  'styles',
  'numbering',
  'footnotes',
  'endnotes',
  'settings',
  'comments',
  'fontTable',
  'theme',
  'webSettings',
  'hyperlink',
]);

const EXPECTED_CONTENT_TYPES = Object.freeze({
  'docProps/app.xml': 'application/vnd.openxmlformats-officedocument.extended-properties+xml',
  'docProps/core.xml': 'application/vnd.openxmlformats-package.core-properties+xml',
  'docProps/custom.xml': 'application/vnd.openxmlformats-officedocument.custom-properties+xml',
  'word/comments.xml': 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml',
  'word/document.xml': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
  'word/endnotes.xml': 'application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml',
  'word/fontTable.xml': 'application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml',
  'word/footnotes.xml': 'application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml',
  'word/numbering.xml': 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml',
  'word/settings.xml': 'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml',
  'word/styles.xml': 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml',
  'word/theme/theme1.xml': 'application/vnd.openxmlformats-officedocument.theme+xml',
  'word/webSettings.xml': 'application/vnd.openxmlformats-officedocument.wordprocessingml.webSettings+xml',
});

const RELATIONSHIP_CONTENT_TYPE = 'application/vnd.openxmlformats-package.relationships+xml';

class DocxSafetyError extends Error {
  constructor(reasons) {
    super('DOCX_BLOCKED');
    this.name = 'DocxSafetyError';
    this.code = 'DOCX_BLOCKED';
    this.reasons = [...reasons];
  }
}

function decodeXml(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new DocxSafetyError(['INVALID_XML_ENCODING']);
  }
}

function relationshipArray(parsed) {
  const relationships = parsed?.Relationships?.Relationship;
  if (!relationships) return [];
  return Array.isArray(relationships) ? relationships : [relationships];
}

function inspectRelationships(name, xml, blockers, strippedParts) {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    removeNSPrefix: true,
  });
  let parsed;
  let relationships;
  try {
    parsed = parser.parse(xml);
    if (!Object.prototype.hasOwnProperty.call(parsed, 'Relationships')) {
      blockers.add('MALFORMED_RELATIONSHIPS');
      return;
    }
    relationships = relationshipArray(parsed);
  } catch {
    blockers.add('MALFORMED_XML');
    return;
  }

  if (name === '_rels/.rels'
    && !relationships.some((relationship) => String(relationship.Type || '').endsWith('/officeDocument')
      && String(relationship.Target || '').replace(/^\//u, '') === 'word/document.xml')) {
    blockers.add('MISSING_DOCUMENT_RELATIONSHIP');
  }

  for (const relationship of relationships) {
    const type = typeof relationship.Type === 'string' ? relationship.Type : '';
    const target = typeof relationship.Target === 'string' ? relationship.Target : '';
    const suffix = [...SAFE_RELATIONSHIP_SUFFIXES].find((candidate) => type.endsWith(`/${candidate}`));
    if (/vba|macro/iu.test(type)) blockers.add('UNSUPPORTED_MACRO');
    else if (/image|video|audio/iu.test(type)) blockers.add('UNSUPPORTED_MEDIA');
    else if (/chart|diagram/iu.test(type)) blockers.add('UNSUPPORTED_CHART');
    else if (/\/(?:oleObject|package|embeddedPackage)$/iu.test(type)) blockers.add('UNSUPPORTED_EMBEDDING');
    else if (!suffix) blockers.add('UNKNOWN_RELATIONSHIP');

    if (relationship.TargetMode === 'External') {
      if (suffix === 'hyperlink') strippedParts.add('EXTERNAL_RELATIONSHIPS');
      else blockers.add('UNSAFE_EXTERNAL_RELATIONSHIP');
    } else if (target.startsWith('/') || target.includes('\\')
      || target.split('/').includes('..')) {
      blockers.add('UNSAFE_RELATIONSHIP');
    }
  }

  if (name !== '_rels/.rels' && relationships.length > 0) {
    strippedParts.add('PACKAGE_RELATIONSHIPS');
  }
}

function inspectContentTypes(xml, names, blockers) {
  let parsed;
  try {
    parsed = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '',
      removeNSPrefix: true,
    }).parse(xml);
  } catch {
    blockers.add('MALFORMED_CONTENT_TYPES');
    return;
  }

  const defaults = new Map();
  for (const entry of asArray(parsed?.Types?.Default)) {
    const extension = typeof entry?.Extension === 'string'
      ? entry.Extension.toLocaleLowerCase('en-US')
      : '';
    const contentType = typeof entry?.ContentType === 'string' ? entry.ContentType : '';
    if (!extension || !contentType || defaults.has(extension)) {
      blockers.add('MALFORMED_CONTENT_TYPES');
      continue;
    }
    defaults.set(extension, contentType);
  }

  const overrides = new Map();
  for (const entry of asArray(parsed?.Types?.Override)) {
    const partName = typeof entry?.PartName === 'string' ? entry.PartName : '';
    const contentType = typeof entry?.ContentType === 'string' ? entry.ContentType : '';
    if (!partName.startsWith('/') || !contentType || overrides.has(partName)) {
      blockers.add('MALFORMED_CONTENT_TYPES');
      continue;
    }
    const packageName = partName.slice(1);
    if (!names.includes(packageName)) blockers.add('CONTENT_TYPE_PART_MISSING');
    overrides.set(partName, contentType);
  }

  for (const name of names) {
    if (name === '[Content_Types].xml') continue;
    const extension = name.split('.').at(-1)?.toLocaleLowerCase('en-US') || '';
    const declared = overrides.get(`/${name}`) || defaults.get(extension);
    const expected = name.endsWith('.rels')
      ? RELATIONSHIP_CONTENT_TYPE
      : EXPECTED_CONTENT_TYPES[name];
    if (!declared || !expected || declared !== expected) blockers.add('CONTENT_TYPE_MISMATCH');
  }
}

function inspectPackage(files) {
  const blockers = new Set();
  const strippedParts = new Set();
  const names = Object.keys(files).filter((name) => !name.endsWith('/'));

  for (const required of REQUIRED_PARTS) {
    if (!files[required]) blockers.add('MISSING_REQUIRED_PART');
  }
  for (const name of names) {
    const lowerName = name.toLocaleLowerCase('en-US');
    if (lowerName === 'encryptioninfo' || lowerName === 'encryptedpackage') {
      blockers.add('ENCRYPTED_ARCHIVE');
    } else if (/vbaproject|macros?|activex/iu.test(name) || name.endsWith('.bin')) {
      blockers.add('UNSUPPORTED_MACRO');
    } else if (/^(?:word\/)?media\//u.test(name) || /\/media\//u.test(name)) {
      blockers.add('UNSUPPORTED_MEDIA');
    } else if (/\/charts?\//u.test(name)) {
      blockers.add('UNSUPPORTED_CHART');
    } else if (/\/embeddings?\//u.test(name) || /\/ole/iu.test(name)) {
      blockers.add('UNSUPPORTED_EMBEDDING');
    } else if (!ALLOWED_PARTS.has(name)) {
      blockers.add('UNKNOWN_CONTENT_PART');
    }

    if (name.startsWith('docProps/')) strippedParts.add('SOURCE_METADATA');
    if (name === 'word/comments.xml') strippedParts.add('COMMENTS');
  }

  for (const name of names.filter((part) => part.endsWith('.xml') || part.endsWith('.rels'))) {
    let xml;
    try {
      xml = decodeXml(files[name]);
    } catch (error) {
      if (error instanceof DocxSafetyError) blockers.add(error.reasons[0]);
      continue;
    }
    if (/<!DOCTYPE|<!ENTITY/iu.test(xml) || XMLValidator.validate(xml) !== true) {
      blockers.add('MALFORMED_XML');
      continue;
    }
    if (name.endsWith('.rels')) inspectRelationships(name, xml, blockers, strippedParts);
    if (name === '[Content_Types].xml') {
      if (/macroEnabled|vbaProject/iu.test(xml)) blockers.add('UNSUPPORTED_MACRO');
      inspectContentTypes(xml, names, blockers);
    }
    if (AUXILIARY_TEXT_PARTS.has(name) && /<(?:[A-Za-z_][\w.-]*:)?(?:t|delText)\b/iu.test(xml)) {
      blockers.add('UNSUPPORTED_AUXILIARY_TEXT');
    }
  }

  if (files['word/document.xml']) {
    let documentXml;
    try {
      documentXml = decodeXml(files['word/document.xml']);
    } catch (error) {
      if (error instanceof DocxSafetyError) blockers.add(error.reasons[0]);
      documentXml = '';
    }
    if (/<(?:[A-Za-z_][\w.-]*:)?(?:drawing|pict|object|altChunk|txbxContent|subDoc|oleObject|control|webObject|oMath|oMathPara)\b/iu.test(documentXml)) {
      blockers.add('UNSUPPORTED_VISUAL_CONTENT');
    }
    if (/<(?:[A-Za-z_][\w.-]*:)?(?:instrText|fldSimple|fldChar)\b/iu.test(documentXml)) {
      blockers.add('UNSUPPORTED_FIELD_CONTENT');
    }
    if (/<(?:[A-Za-z_][\w.-]*:)?(?:vanish|webHidden|specVanish)\b/iu.test(documentXml)) blockers.add('UNSUPPORTED_HIDDEN_CONTENT');
    if (/<(?:[A-Za-z_][\w.-]*:)?(?:sym|noBreakHyphen|softHyphen|ptab|ruby|AlternateContent)\b/iu.test(documentXml)) {
      blockers.add('UNSUPPORTED_VISIBLE_CONTENT');
    }
    if (/<(?:[A-Za-z_][\w.-]*:)?(?:del|ins)\b/iu.test(documentXml)) strippedParts.add('REVISION_MARKUP');

    try {
      const parsed = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true }).parse(documentXml);
      if (!parsed?.document?.body) blockers.add('MALFORMED_DOCUMENT_XML');
    } catch {
      blockers.add('MALFORMED_DOCUMENT_XML');
    }
  }

  return {
    blockers: [...blockers].sort(),
    strippedParts: [...strippedParts].sort(),
  };
}

function inspectDocx(input) {
  let files;
  try {
    files = unzipValidated(input);
  } catch (error) {
    const code = error instanceof ZipSafetyError ? error.code : 'MALFORMED_ARCHIVE';
    return { files: null, blockers: [code], strippedParts: [] };
  }
  return { files, ...inspectPackage(files) };
}

function inventoryDocxBuffer(input) {
  const inspection = inspectDocx(input);
  const blockedReasons = [...inspection.blockers];
  return {
    ok: blockedReasons.length === 0,
    sourceKind: 'DOCX',
    blockedReasons,
    blockers: [...blockedReasons],
    strippedParts: [...inspection.strippedParts],
    coverage: {
      complete: blockedReasons.length === 0,
      inspected: inspection.files ? ['DOCX_PACKAGE', 'DOCX_DOCUMENT_TEXT'] : [],
      stripped: [...inspection.strippedParts],
      blocked: [...blockedReasons],
      warnings: [],
    },
  };
}

function textContent(nodes) {
  if (!Array.isArray(nodes)) return '';
  let output = '';
  for (const node of nodes) {
    if (node && typeof node['#text'] === 'string') output += node['#text'];
  }
  return output;
}

function walkDocumentNodes(nodes, state) {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    for (const [name, children] of Object.entries(node)) {
      if (name === ':@' || name === '?xml' || name === '#text') continue;
      if (name === 'del' || name === 'moveFrom' || name === 'delText') continue;
      if (name === 't') {
        state.push(textContent(children));
      } else if (name === 'tab') {
        state.push('\t');
      } else if (name === 'br' || name === 'cr') {
        state.push('\n');
      } else if (name === 'p') {
        walkDocumentNodes(children, state);
        state.push('\n');
      } else {
        walkDocumentNodes(children, state);
      }
    }
  }
}

function extractDocxText(input) {
  const inspection = inspectDocx(input);
  if (inspection.blockers.length > 0 || !inspection.files) {
    throw new DocxSafetyError(inspection.blockers);
  }
  const xml = decodeXml(inspection.files['word/document.xml']);
  const parsed = new XMLParser({
    ignoreAttributes: false,
    preserveOrder: true,
    removeNSPrefix: true,
    parseTagValue: false,
    trimValues: false,
  }).parse(xml);
  const chunks = [];
  walkDocumentNodes(parsed, chunks);
  const text = chunks.join('');
  return text.endsWith('\n') ? text.slice(0, -1) : text;
}

function asArray(value) {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function rewriteGeneratedXml(xml, rootName, childName, keep) {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
  const builder = new XMLBuilder({ ignoreAttributes: false, attributeNamePrefix: '@_', format: false });
  const parsed = parser.parse(xml);
  if (parsed?.[rootName]) {
    parsed[rootName][childName] = asArray(parsed[rootName][childName]).filter(keep);
  }
  return Buffer.from(builder.build(parsed), 'utf8');
}

function removeGeneratedCommentParts(generated) {
  const files = unzipValidated(generated);
  delete files['word/comments.xml'];
  delete files['word/_rels/comments.xml.rels'];
  if (files['[Content_Types].xml']) {
    const xml = strFromU8(files['[Content_Types].xml']);
    files['[Content_Types].xml'] = rewriteGeneratedXml(
      xml,
      'Types',
      'Override',
      (entry) => entry?.['@_PartName'] !== '/word/comments.xml',
    );
  }
  if (files['word/_rels/document.xml.rels']) {
    const xml = strFromU8(files['word/_rels/document.xml.rels']);
    files['word/_rels/document.xml.rels'] = rewriteGeneratedXml(
      xml,
      'Relationships',
      'Relationship',
      (entry) => !String(entry?.['@_Type'] || '').endsWith('/comments'),
    );
  }
  return Buffer.from(zipSync(files, { level: 6 }));
}

async function rebuildDocx(text) {
  if (typeof text !== 'string') throw new TypeError('rebuildDocx requires sanitized text.');
  if (text.length > 2_000_000) throw new RangeError('Sanitized text is too large to rebuild.');
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(text)) {
    throw new TypeError('Sanitized text contains unsupported control characters.');
  }
  const normalizedText = text.replace(/\r\n?/gu, '\n');
  const paragraphs = normalizedText.split('\n').map((line) => new Paragraph({
    children: line.length > 0 ? [new TextRun({ text: line })] : [],
  }));
  const document = new Document({
    creator: 'AI Airlock',
    lastModifiedBy: 'AI Airlock',
    title: 'Sanitized working copy',
    description: 'Locally reconstructed sanitized document',
    sections: [{ children: paragraphs }],
  });
  const generated = await Packer.toBuffer(document);
  const rebuilt = removeGeneratedCommentParts(generated);
  const inventory = inventoryDocxBuffer(rebuilt);
  if (!inventory.ok) {
    throw new DocxSafetyError(inventory.blockedReasons);
  }
  if (extractDocxText(rebuilt) !== normalizedText) {
    throw new DocxSafetyError(['OUTPUT_REBUILD_DISAGREEMENT']);
  }
  return rebuilt;
}

module.exports = {
  DocxSafetyError,
  extractDocxText,
  inventoryDocxBuffer,
  rebuildDocx,
};
