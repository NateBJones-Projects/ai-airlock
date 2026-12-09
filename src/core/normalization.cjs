'use strict';

const DEFAULT_IGNORABLE_PATTERN = /[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\uFFF9-\uFFFB\u{E0000}-\u{E007F}]/gu;

function normalizeSensitiveValue(value) {
  return String(value)
    .normalize('NFKC')
    .replace(DEFAULT_IGNORABLE_PATTERN, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLocaleLowerCase('en-US');
}

function compactSensitiveValue(value) {
  return normalizeSensitiveValue(value).replace(/[^\p{L}\p{N}]/gu, '');
}

function createMappedNormalizedView(value, options = {}) {
  const source = String(value);
  const removeWhitespace = options.removeWhitespace === true;
  // A compact view drops punctuation as well as spacing, so a term can be matched against it the
  // same way compactSensitiveValue strips a term. The two have to agree, or a term like
  // "100/month" never matches the document's "100/month".
  const removePunctuation = options.removePunctuation === true;
  const lowercase = options.lowercase !== false;
  const segmenter = new Intl.Segmenter('en-US', { granularity: 'grapheme' });
  let text = '';
  const starts = [];
  const ends = [];

  for (const item of segmenter.segment(source)) {
    const sourceStart = item.index;
    const sourceEnd = sourceStart + item.segment.length;
    let piece = item.segment.normalize('NFKC').replace(DEFAULT_IGNORABLE_PATTERN, '');
    if (lowercase) piece = piece.toLocaleLowerCase('en-US');
    if (removePunctuation) {
      piece = piece.replace(/[^\p{L}\p{N}]/gu, '');
    }
    if (removeWhitespace) {
      piece = piece.replace(/\s+/gu, '');
    } else if (/^\s+$/u.test(piece)) {
      piece = ' ';
      if (text.endsWith(' ')) {
        ends[ends.length - 1] = sourceEnd;
        continue;
      }
    }

    text += piece;
    for (let index = 0; index < piece.length; index += 1) {
      starts.push(sourceStart);
      ends.push(sourceEnd);
    }
  }

  return { text, starts, ends };
}

function sourceRangeForMappedMatch(view, start, length) {
  if (!view || !Number.isInteger(start) || !Number.isInteger(length) || length <= 0
    || start < 0 || start + length > view.text.length) {
    throw new RangeError('Normalized match coordinates are outside the mapped view.');
  }
  return {
    start: view.starts[start],
    end: view.ends[start + length - 1],
  };
}

module.exports = {
  compactSensitiveValue,
  createMappedNormalizedView,
  normalizeSensitiveValue,
  sourceRangeForMappedMatch,
};
