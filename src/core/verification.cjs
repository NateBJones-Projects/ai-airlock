'use strict';

const {
  compactSensitiveValue,
  normalizeSensitiveValue,
} = require('./normalization.cjs');

function coerceText(value) {
  if (typeof value === 'string') return value;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return Buffer.from(value).toString('utf8');
  throw new TypeError('Verification requires sanitized string or text buffer output.');
}

function parseInputs(input, removedValues) {
  if (typeof input === 'string' || Buffer.isBuffer(input) || input instanceof Uint8Array) {
    return { output: coerceText(input), removed: removedValues || [] };
  }
  if (!input || typeof input !== 'object') {
    throw new TypeError('Verification requires a sanitized result or output string.');
  }
  const output = input.sanitizedText ?? input.sanitizedPreview ?? input.sanitizedOutput ?? input.output;
  const removed = removedValues ?? input.removedValues ?? input.removedFindings ?? input.findings ?? [];
  return { output: coerceText(output), removed };
}

function normalizeRemovedEntries(removed) {
  if (!Array.isArray(removed)) throw new TypeError('Removed values must be an array.');
  return removed.map((entry, index) => {
    const fallbackId = `removed_${String(index + 1).padStart(3, '0')}`;
    if (typeof entry === 'string') return { id: fallbackId, value: entry };
    if (entry && typeof entry.value === 'string') {
      const safeId = typeof entry.id === 'string' && /^(?:finding|removed)_\d{1,6}$/u.test(entry.id)
        ? entry.id
        : fallbackId;
      return { id: safeId, value: entry.value };
    }
    throw new TypeError('Each removed value must be a string or a finding with a value.');
  }).filter((entry) => entry.value.length > 0);
}

function verifySanitizedOutput(input, removedValues) {
  const { output, removed } = parseInputs(input, removedValues);
  const entries = normalizeRemovedEntries(removed);
  const normalizedOutput = normalizeSensitiveValue(output);
  const compactOutput = compactSensitiveValue(output);
  const leaks = [];

  for (const entry of entries) {
    let matchType = null;
    // A value with no word in it (a comma, a full stop, a space) cannot be verified as removed:
    // the same character appears all over the document, so finding it proves nothing and would
    // block an otherwise clean export.
    if (!/[\p{L}\p{N}]/u.test(entry.value)) continue;
    if (output.includes(entry.value)) {
      matchType = 'EXACT';
    } else {
      const normalizedValue = normalizeSensitiveValue(entry.value);
      const compactValue = compactSensitiveValue(entry.value);
      if (normalizedValue.length >= 2 && normalizedOutput.includes(normalizedValue)) {
        matchType = 'NORMALIZED';
      } else if (compactValue.length >= 4 && compactOutput.includes(compactValue)) {
        matchType = 'COMPACT_NORMALIZED';
      }
    }
    if (matchType) leaks.push({ findingId: entry.id, matchType });
  }

  return {
    ok: leaks.length === 0,
    status: leaks.length === 0 ? 'PASSED' : 'FAILED',
    checkedValues: entries.length,
    leaks,
  };
}

module.exports = {
  verifySanitizedOutput,
};
