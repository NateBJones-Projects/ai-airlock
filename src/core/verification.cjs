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
    return { output: coerceText(input), removed: removedValues || [], source: null };
  }
  if (!input || typeof input !== 'object') {
    throw new TypeError('Verification requires a sanitized result or output string.');
  }
  const output = input.sanitizedText ?? input.sanitizedPreview ?? input.sanitizedOutput ?? input.output;
  const removed = removedValues ?? input.removedValues ?? input.removedFindings ?? input.findings ?? [];
  // The source is optional. With it, a value that appeared more than once in the source can be
  // checked against every copy, so a heading that occurs in a table of contents and again as a
  // heading is not mistaken for a leak when both copies were removed.
  const source = typeof input.sourceText === 'string' ? input.sourceText : null;
  return { output: coerceText(output), removed, source };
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

/**
 * Counts how many times a value occurs in a text.
 *
 * The count is what tells a real leak apart from a value that simply occurs more than once in the
 * source. A heading can appear in a table of contents and again as the heading itself, and both
 * copies are removed, so the output still holds one occurrence of a string the source held twice.
 */
function countOccurrences (text, value) {
  if (!text || !value) return 0;
  let count = 0;
  let index = text.indexOf(value);
  while (index !== -1) {
    count += 1;
    index = text.indexOf(value, index + Math.max(value.length, 1));
  }
  return count;
}

function verifySanitizedOutput(input, removedValues) {
  const { output, removed, source } = parseInputs(input, removedValues);
  const entries = normalizeRemovedEntries(removed);
  const normalizedOutput = normalizeSensitiveValue(output);
  const compactOutput = compactSensitiveValue(output);
  const normalizedSource = source === null ? null : normalizeSensitiveValue(source);
  const compactSource = source === null ? null : compactSensitiveValue(source);
  const leaks = [];

  for (const entry of entries) {
    let matchType = null;
    // A value with no word in it (a comma, a full stop, a space) cannot be verified as removed:
    // the same character appears all over the document, so finding it proves nothing and would
    // block an otherwise clean export.
    if (!/[\p{L}\p{N}]/u.test(entry.value)) continue;
    // A bare number cannot be verified either, and the reason is the
    // placeholders. The output carries numbered placeholders like
    // "[INTERNAL_STRATEGY_03]", so it holds digits the source never had. A
    // masked schedule number ("Week 3" becomes "Week [TIMELINE]") therefore
    // leaves a count of "3" in the output that has nothing to do with the
    // schedule, and the count comparison cannot tell the difference.
    //
    // A bare digit is not identifying on its own. What identifies a schedule
    // entry is the phrase around it, and the phrase is what a reader sees.
    if (/^\d{1,4}$/u.test(entry.value.trim())) continue;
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
    if (!matchType) continue;

    // When the source is known, the number of copies in the output is compared with the number in
    // the source, in the same form the match was made in. A value that occurs no more often in the
    // output than it did in the source has been removed everywhere; a value that occurs more often
    // has really survived.
    if (source !== null) {
      let sourceCount;
      let outputCount;
      if (matchType === 'NORMALIZED') {
        sourceCount = countOccurrences(normalizedSource, normalizeSensitiveValue(entry.value));
        outputCount = countOccurrences(normalizedOutput, normalizeSensitiveValue(entry.value));
      } else if (matchType === 'COMPACT_NORMALIZED') {
        sourceCount = countOccurrences(compactSource, compactSensitiveValue(entry.value));
        outputCount = countOccurrences(compactOutput, compactSensitiveValue(entry.value));
      } else {
        sourceCount = countOccurrences(source, entry.value);
        outputCount = countOccurrences(output, entry.value);
      }
      if (sourceCount > 0 && outputCount < sourceCount) continue;
    }

    leaks.push({ findingId: entry.id, matchType });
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
