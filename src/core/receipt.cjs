'use strict';

const { createHash } = require('node:crypto');

const ENGINE_VERSION = '0.2.2';
const SAFE_STATUSES = new Set(['SANITIZED', 'REVIEW_REQUIRED', 'BLOCKED']);
const SAFE_SOURCE_KINDS = new Set(['TEXT', 'DOCX']);
const SAFE_SURFACES = new Set(['TEXT_BODY', 'DOCX_PACKAGE', 'DOCX_DOCUMENT_TEXT', 'SEMANTIC_CONTENT']);
const SAFE_STRIPPED_PARTS = new Set([
  'COMMENTS',
  'EXTERNAL_RELATIONSHIPS',
  'PACKAGE_RELATIONSHIPS',
  'REVISION_MARKUP',
  'SOURCE_METADATA',
]);

const BROAD_CATEGORIES = Object.freeze({
  API_KEY: 'CREDENTIALS',
  PRIVATE_KEY: 'CREDENTIALS',
  CREDIT_CARD: 'FINANCIAL_IDENTIFIERS',
  US_SSN: 'PERSONAL_IDENTIFIERS',
  EMAIL: 'PERSONAL_IDENTIFIERS',
  PHONE: 'PERSONAL_IDENTIFIERS',
  PROTECTED_TERM: 'ORGANIZATION_DEFINED',
  CONFIDENTIAL_PASSAGE: 'CONFIDENTIAL_CONTENT',
  INTERNAL_STRATEGY: 'CONFIDENTIAL_CONTENT',
  FINANCIAL_BUSINESS: 'CONFIDENTIAL_CONTENT',
  CLIENT_CONFIDENTIAL: 'CONFIDENTIAL_CONTENT',
  PEOPLE_OR_HR: 'CONFIDENTIAL_CONTENT',
  UNRELEASED_WORK: 'CONFIDENTIAL_CONTENT',
  LEGAL_OR_SECURITY: 'CONFIDENTIAL_CONTENT',
  PERSONAL_PRIVATE: 'PERSONAL_IDENTIFIERS',
  OTHER_SENSITIVE: 'CONFIDENTIAL_CONTENT',
});

const CATEGORY_LABELS = Object.freeze({
  CREDENTIALS: 'Passwords and access keys',
  FINANCIAL_IDENTIFIERS: 'Payment details',
  PERSONAL_IDENTIFIERS: 'Personal and contact details',
  ORGANIZATION_DEFINED: 'Company names and terms you added',
  CONFIDENTIAL_CONTENT: 'Possibly confidential business text',
  OTHER_SENSITIVE_DATA: 'Other sensitive details',
});

const STRIPPED_LABELS = Object.freeze({
  COMMENTS: 'Comments',
  EXTERNAL_RELATIONSHIPS: 'External links',
  PACKAGE_RELATIONSHIPS: 'Source-file relationships',
  REVISION_MARKUP: 'Tracked changes',
  SOURCE_METADATA: 'Document metadata',
});

function makeTimestamp(now) {
  if (now === undefined) return new Date().toISOString();
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.valueOf())) throw new TypeError('Receipt timestamp must be a valid date.');
  return date.toISOString();
}

function getBroadCounts(findings) {
  const counts = new Map();
  for (const finding of findings) {
    const broad = BROAD_CATEGORIES[finding?.category] || 'OTHER_SENSITIVE_DATA';
    counts.set(broad, (counts.get(broad) || 0) + 1);
  }
  return [...counts.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([category, count]) => ({ category, count }));
}

function checksumSanitizedOutput(output) {
  if (output === undefined || output === null) return undefined;
  if (typeof output !== 'string' && !Buffer.isBuffer(output) && !(output instanceof Uint8Array)) {
    throw new TypeError('sanitizedOutput must be a string or buffer.');
  }
  return createHash('sha256').update(output).digest('hex');
}

function createReceipt(result, options = {}) {
  if (!result || typeof result !== 'object') throw new TypeError('createReceipt requires a job result.');
  const findings = Array.isArray(result.findings) ? result.findings : [];
  const removed = Array.isArray(result.removedFindings) ? result.removedFindings : findings;
  const kept = Array.isArray(result.keptFindings) ? result.keptFindings : [];
  const coverage = result.coverage && typeof result.coverage === 'object' ? result.coverage : {};
  const verification = options.verification || result.verification;
  const output = options.sanitizedOutput
    ?? result.sanitizedText
    ?? result.sanitizedPreview;
  const checksum = checksumSanitizedOutput(output);
  const verificationPassed = verification?.ok === true || verification?.status === 'PASSED';
  const coverageComplete = coverage.complete === true
    && (!Array.isArray(coverage.blocked) || coverage.blocked.length === 0);
  let receiptStatus = SAFE_STATUSES.has(result.status) ? result.status : 'BLOCKED';
  if (result.status === 'READY_FOR_VERIFICATION' || result.status === 'SANITIZED') {
    receiptStatus = verificationPassed && coverageComplete ? 'SANITIZED' : 'BLOCKED';
  }

  const receipt = {
    receiptVersion: '0.1',
    engineVersion: ENGINE_VERSION,
    createdAt: makeTimestamp(options.now),
    status: receiptStatus,
    authorization: 'NOT_ASSESSED',
    policyVersion: typeof result.policyVersion === 'string' && /^\d+(?:\.\d+)*$/u.test(result.policyVersion)
      ? result.policyVersion
      : '0.1',
    sourceKind: SAFE_SOURCE_KINDS.has(result.sourceKind) ? result.sourceKind : 'UNKNOWN',
    categoryScope: 'REMOVED_ONLY',
    categories: getBroadCounts(removed),
    actions: {
      replaced: removed.length,
      explicitlyKept: kept.length,
    },
    coverage: {
      complete: coverage.complete === true,
      inspected: Array.isArray(coverage.inspected)
        ? coverage.inspected.filter((surface) => SAFE_SURFACES.has(surface))
        : [],
      stripped: Array.isArray(coverage.stripped)
        ? coverage.stripped.filter((part) => SAFE_STRIPPED_PARTS.has(part))
        : [],
      blockedCount: Array.isArray(coverage.blocked) ? coverage.blocked.length : 0,
      warningCount: Array.isArray(coverage.warnings) ? coverage.warnings.length : 0,
    },
    verification: {
      status: verification?.ok === true || verification?.status === 'PASSED' ? 'PASSED'
        : verification?.ok === false || verification?.status === 'FAILED' ? 'FAILED'
          : 'NOT_RUN',
      leakCount: Array.isArray(verification?.leaks) ? verification.leaks.length : 0,
    },
  };
  if (checksum) receipt.sanitizedOutputSha256 = checksum;
  return receipt;
}

function renderRemovalNote(receipt) {
  if (!receipt || typeof receipt !== 'object') {
    throw new TypeError('renderRemovalNote requires a receipt.');
  }

  const categories = Array.isArray(receipt.categories) ? receipt.categories : [];
  const stripped = Array.isArray(receipt.coverage?.stripped) ? receipt.coverage.stripped : [];
  const hiddenCount = Number.isSafeInteger(receipt.actions?.replaced) && receipt.actions.replaced >= 0
    ? receipt.actions.replaced
    : categories.reduce((total, item) => total + (Number.isSafeInteger(item?.count) ? item.count : 0), 0);
  const keptCount = Number.isSafeInteger(receipt.actions?.explicitlyKept) && receipt.actions.explicitlyKept >= 0
    ? receipt.actions.explicitlyKept
    : 0;
  const createdAt = typeof receipt.createdAt === 'string' ? receipt.createdAt : 'Not recorded';
  const finalCheck = receipt.verification?.status === 'PASSED' ? 'Passed' : 'Did not pass';
  const result = receipt.status === 'SANITIZED' ? 'Clean copy created' : 'No clean copy created';

  const lines = [
    'AI Airlock removal note',
    '========================',
    '',
    `Result: ${result}`,
    `Final check: ${finalCheck}`,
    `Created: ${createdAt}`,
    '',
    'What Airlock hid',
    '-----------------',
  ];

  if (categories.length === 0) {
    lines.push('No sensitive details were detected in the supported parts of this copy.');
  } else {
    for (const item of categories) {
      const label = CATEGORY_LABELS[item?.category] || CATEGORY_LABELS.OTHER_SENSITIVE_DATA;
      const count = Number.isSafeInteger(item?.count) && item.count >= 0 ? item.count : 0;
      lines.push(`- ${label}: ${count}`);
    }
  }
  lines.push(`Total hidden: ${hiddenCount}`);

  if (keptCount > 0) {
    lines.push('', `Left visible after your review: ${keptCount}`);
  }

  if (stripped.length > 0) {
    lines.push('', 'Other document information removed', '----------------------------------');
    for (const part of stripped) {
      lines.push(`- ${STRIPPED_LABELS[part] || 'Unsupported source information'}`);
    }
  }

  lines.push(
    '',
    'Important',
    '---------',
    '- This note lists only types and counts. It never repeats the details that were hidden.',
    '- Airlock checks only the file types and document parts supported by this version.',
    '- A clean copy is not company permission to use an AI tool. Check your company rules before sharing it.',
    '',
  );

  return lines.join('\n');
}

module.exports = {
  createReceipt,
  renderRemovalNote,
};
