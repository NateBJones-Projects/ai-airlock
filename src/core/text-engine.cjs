'use strict';

const { detectSensitiveSpans } = require('./detectors.cjs');
const { normalizeSensitiveValue } = require('./normalization.cjs');

const AUTHORIZATION = 'NOT_ASSESSED';
const POLICY_VERSION = '0.2';
const READY_STATUS = 'READY_FOR_VERIFICATION';

function makeCoverage() {
  return {
    complete: true,
    inspected: ['TEXT_BODY'],
    blocked: [],
    warnings: [],
  };
}

function assignFindings(text, spans) {
  const counters = new Map();
  const placeholders = new Map();

  return spans.map((span, index) => {
    const value = text.slice(span.start, span.end);
    const normalizedKey = `${span.category}\u0000${normalizeSensitiveValue(value)}`;
    let placeholder = placeholders.get(normalizedKey);
    if (!placeholder) {
      const next = (counters.get(span.category) || 0) + 1;
      counters.set(span.category, next);
      const suffix = String(next).padStart(2, '0');
      // A protected term with a label reads as that label, so the document stays readable.
      const label = typeof span.label === 'string' ? span.label.trim() : '';
      placeholder = label
        ? `[${label}]`
        : span.category === 'CONFIDENTIAL_PASSAGE'
          ? `[CONFIDENTIAL_PASSAGE_REMOVED_${suffix}]`
          : `[${span.category}_${suffix}]`;
      placeholders.set(normalizedKey, placeholder);
    }

    return {
      id: `finding_${String(index + 1).padStart(3, '0')}`,
      start: span.start,
      end: span.end,
      value,
      category: span.category,
      severity: span.severity,
      confidence: span.confidence,
      placeholder,
      reason: span.reason,
      reviewRequired: span.reviewRequired,
    };
  });
}

function validateFindings(sourceText, findings) {
  let previousEnd = 0;
  for (const finding of findings) {
    if (!Number.isInteger(finding.start) || !Number.isInteger(finding.end)
      || finding.start < previousEnd || finding.end <= finding.start
      || finding.end > sourceText.length
      || sourceText.slice(finding.start, finding.end) !== finding.value) {
      throw new TypeError('The job contains invalid or overlapping finding coordinates.');
    }
    previousEnd = finding.end;
  }
}

function renderText(sourceText, findings, keepIds = new Set()) {
  validateFindings(sourceText, findings);
  let cursor = 0;
  let output = '';
  for (const finding of findings) {
    output += sourceText.slice(cursor, finding.start);
    output += keepIds.has(finding.id) ? finding.value : finding.placeholder;
    cursor = finding.end;
  }
  return output + sourceText.slice(cursor);
}

function createTextJob(input) {
  if (!input || typeof input !== 'object' || typeof input.text !== 'string') {
    throw new TypeError('createTextJob requires an object with a text string.');
  }
  if (input.protectedTerms !== undefined && !Array.isArray(input.protectedTerms)) {
    throw new TypeError('protectedTerms must be an array when provided.');
  }

  const sourceText = input.text;
  // The values the local model identified. They are treated as protected terms,
  // so they are replaced at every occurrence and the leak check covers them.
  const identified = (Array.isArray(input.identifiedValues) ? input.identifiedValues : [])
    .filter((value) => typeof value === 'string' && value.trim().length >= 2)
    .map((value) => value.trim());
  const combinedTerms = [
    ...(input.protectedTerms || []),
    ...identified.map((value) => `${value}:IDENTIFIED`),
  ];
  const spans = detectSensitiveSpans(
    sourceText,
    combinedTerms,
    Array.isArray(input.semanticSpans) ? input.semanticSpans : [],
  );
  const findings = assignFindings(sourceText, spans);
  const reviewRequired = findings.some((finding) => finding.reviewRequired);

  return {
    sourceKind: 'TEXT',
    sourceText,
    findings,
    sanitizedPreview: renderText(sourceText, findings),
    status: reviewRequired ? 'REVIEW_REQUIRED' : READY_STATUS,
    authorization: AUTHORIZATION,
    policyVersion: POLICY_VERSION,
    coverage: makeCoverage(),
  };
}

function applyDecisions(job, decisions = {}) {
  if (!job || typeof job !== 'object' || typeof job.sourceText !== 'string'
    || !Array.isArray(job.findings)) {
    throw new TypeError('applyDecisions requires a text job created by createTextJob.');
  }
  const keepIds = decisions.keepIds === undefined ? [] : decisions.keepIds;
  if (!Array.isArray(keepIds) || keepIds.some((id) => typeof id !== 'string')) {
    throw new TypeError('keepIds must be an array of finding IDs.');
  }

  const knownIds = new Set(job.findings.map((finding) => finding.id));
  const keepSet = new Set(keepIds);
  for (const id of keepSet) {
    if (!knownIds.has(id)) throw new RangeError('A keep decision referenced an unknown finding.');
    const finding = job.findings.find((candidate) => candidate.id === id);
    if (finding.severity === 'CRITICAL') {
      throw new RangeError('Critical findings cannot be kept.');
    }
    if (finding.reviewRequired !== true) {
      throw new RangeError('Only an uncertain finding presented for review can be kept.');
    }
  }

  const confirmedReview = decisions.confirmedReview === true;
  const unresolvedReview = job.findings.some((finding) => finding.reviewRequired) && !confirmedReview;
  const sanitizedText = renderText(job.sourceText, job.findings, keepSet);
  const removedFindings = job.findings.filter((finding) => !keepSet.has(finding.id));
  const keptFindings = job.findings.filter((finding) => keepSet.has(finding.id));

  return {
    sourceKind: job.sourceKind || 'TEXT',
    findings: job.findings,
    removedFindings,
    keptFindings,
    sanitizedText,
    sanitizedPreview: sanitizedText,
    status: unresolvedReview ? 'REVIEW_REQUIRED' : READY_STATUS,
    authorization: AUTHORIZATION,
    policyVersion: job.policyVersion || POLICY_VERSION,
    confirmedReview,
    coverage: job.coverage || makeCoverage(),
  };
}

module.exports = {
  applyDecisions,
  createTextJob,
  renderText,
};
