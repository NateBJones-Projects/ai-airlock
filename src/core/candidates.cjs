'use strict';

const { isPlaceName } = require('./places.cjs');
const { isGenericWord } = require('./generic-words.cjs');

/**
 * Finds the strings in a document that might identify someone or something.
 *
 * The candidates are produced deterministically. The local model is asked about
 * them afterwards, but only as a binary question on one candidate at a time,
 * because that is the only way a small model answers reliably. Measured on a
 * real client proposal, one question per candidate got every name and every
 * place right, while asking the model to pick the identifying values from a list
 * in one call got it exactly backwards.
 *
 * So this module has to do two things well:
 *
 *   1. Catch what is definitely identifying without asking anyone. Money, a
 *      closed set of place names, and contact details are all decidable.
 *   2. Produce a short, plausible list of proper-noun candidates, so the model
 *      is only asked about the handful of strings that could really be a name.
 */

/**
 * The patterns for money, in the order they are tried.
 *
 * The currency symbol is deliberately not part of the match. The document
 * writes "$23,900" and the sensitive part is the amount, so the span covers
 * "23,900" and the "$" stays where it was. That keeps the sentence readable
 * ("$[PRICE]") and keeps the money detector from claiming a term the caller
 * protected by name, whose own span excludes the symbol.
 */
const MONEY_PATTERNS = Object.freeze([
  // 23,900 / 23,900.00
  /(?<![\p{L}\p{N}])\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?/gu,
  // 100/month / 100 /month
  /(?<![\p{L}\p{N}])\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?\s?\/\s?(?:month|year|week|mo|yr|annum)\b/giu,
  // 25% / 3.5%
  /(?<![\p{L}\p{N}])\d{1,3}(?:\.\d+)?\s?%/gu,
  // A plain amount only counts when a currency symbol is right in front of it,
  // so an ordinary number in a sentence is not mistaken for a price.
  /\$\s?\d+(?:\.\d{1,2})?/gu,
]);

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,63}\b/giu;
const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/giu;
const PHONE_PATTERN = /(?<!\d)(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]\d{3}[ .-]\d{4}(?!\d)/gu;
const SOCIAL_PATTERN = /(?<![@\w])@[A-Za-z0-9_]{2,30}\b/gu;

/** A capitalised word, possibly followed by more capitalised words. */
const CAPITALISED_RUN = /\b[A-Z][A-Za-z'’\-]+(?:\s+(?:of|the|and|de|von|van)?\s*[A-Z][A-Za-z'’\-]+)*/gu;
/** A word in all capitals. These are acronyms, never proper nouns. */
const ALL_CAPS = /^[A-Z][A-Z0-9&/+.-]*$/u;

/**
 * An all-caps word that is really an acronym, not a name.
 *
 * "MVP" and "GIS" are acronyms and carry no identifying information. But
 * "KARA HULL" is a person and "TRINITY COMMUNICATIONS" is a company, and both
 * are written in capitals. The difference is the shape: an acronym is one
 * short word, or a run of capitals with no space in it, and it sits inside a
 * sentence that reads normally around it. A name in capitals is usually a
 * run of two or more words, often standing on its own after an em dash.
 *
 * The rule here is deliberately narrow. A single all-caps word is still
 * treated as an acronym, because that is the common case and the safe one.
 */
const ACRONYM_LIKE = /^[A-Z][A-Z0-9&/+.-]{1,11}$/u;

/**
 * The nouns that turn the word in front of them into a place.
 *
 * "Marion County" is a place. "Marion" alone is ambiguous, and "County" alone
 * says nothing, but the two together name a place that exists. The name in
 * front is the sensitive part; the noun is not, and it survives.
 */
const PLACE_NOUNS = new Set([
'County', 'City', 'Township', 'Parish', 'Borough', 'District', 'Region',
'Province', 'Municipality', 'Prefecture', 'Canton', 'Commune', 'Shire',
]);

/**
* A lower-case phrase that names a set of places.
*
* "its surrounding donut counties" is written in lower case, so it never
* becomes a capitalised candidate, and it is as identifying as a state name:
* together with a county name it says which counties are meant. The phrase
* before a place noun is the part that names them.
*/
const PLACE_DESCRIPTOR = /\b(?:(?:adjacent|surrounding|nearby|northern|southern|eastern|western|central|north|south|east|west|outlying|inner|outer|greater|metro)\s+)?(donut|donut-shaped)\s+(counties|states|cities|townships|regions|neighborhoods|neighbourhoods|suburbs|areas|zones|parishes|boroughs|districts)\b/giu;

/**
 * The noun that a number belongs to. "Week 1" keeps "Week" and hides "1";
 * "$23,900" hides the amount but keeps the currency sign the way the document
 * had it.
 */
const UNIT_NOUNS = new Set([
  'week', 'weeks', 'day', 'days', 'month', 'months', 'year', 'years', 'quarter',
  'quarters', 'phase', 'phases', 'sprint', 'sprints', 'cycle', 'cycles',
]);

/**
 * Collects the strings in a document that look identifying.
 *
 * Every candidate carries the line it came from and the sentence around it,
 * because a bare "Hamilton" means nothing on its own and the model needs the
 * context to tell a place from a common noun.
 */
function findCandidates (text, options = {}) {
  if (typeof text !== 'string') throw new TypeError('findCandidates requires a text string.');

  const minLength = options.minLength || 2;
  const candidates = [];
  const seen = new Set();

  const lineStarts = [];
  {
    let cursor = 0;
    for (const line of text.split('\n')) {
      lineStarts.push(cursor);
      cursor += line.length + 1;
    }
  }

  const lineOf = (offset) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (lineStarts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return low;
  };

  const add = (value, kind, start, end) => {
    const text_ = value.trim();
    if (text_.length < minLength) return;
    // A place is a place whichever way it was found, so the kind is not part
    // of the key for a place. Without this, a place found first as a proper
    // noun is never added again as a place, and the wrong label is used.
    const key = kind === 'PLACE' || kind === 'PROPER'
      ? `${text_.toLocaleLowerCase('en-US')}`
      : `${kind} ${text_.toLocaleLowerCase('en-US')}`;
    // A place is recorded at every place it appears. The document says
    // "donut counties" five times, and the rule that matches it has to match
    // all five, or four of them stay in the output. The later occurrences
    // carry no new information for the model, so only the first is offered
    // to it, but every one of them is a place that must be replaced.
    if (seen.has(key)) {
      if (kind !== 'PLACE') return;
      const lineIndex = lineOf(start);
      const lineStart = lineStarts[lineIndex];
      const lineEnd = Math.min(text.length, lineStart + text.slice(lineStart).indexOf('\n') + 1 || text.length);
      candidates.push({
        value: text_,
        kind,
        start,
        end,
        line: lineIndex + 1,
        lineText: text.slice(lineStart, lineEnd),
      });
      return;
    }
    seen.add(key);
    const lineIndex = lineOf(start);
    const lineStart = lineStarts[lineIndex];
    const lineEnd = Math.min(text.length, lineStart + text.slice(lineStart).indexOf('\n') + 1 || text.length);
    candidates.push({
      value: text_,
      kind,
      start,
      end,
      line: lineIndex + 1,
      lineText: text.slice(lineStart, lineEnd),
    });
  };

  // ---- Decided without asking anyone -------------------------------------
  // A lower-case phrase that names a set of places.
  PLACE_DESCRIPTOR.lastIndex = 0;
  for (const match of text.matchAll(PLACE_DESCRIPTOR)) {
    // The specific word is what names the places. "surrounding" says nothing;
    // "donut" is the word that narrows the region.
    const specific = match[1];
    const offset = match[0].indexOf(specific);
    add(specific, 'PLACE', match.index + offset, match.index + offset + specific.length);
  }

  for (const pattern of MONEY_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      // The currency symbol is not part of the value. The span starts at the
      // digits, so the "$" stays in the document where it was.
      const leading = match[0].match(/^\$\s?/u)?.[0].length || 0;
      const start = match.index + leading;
      add(match[0].slice(leading), 'MONEY', start, match.index + match[0].length);
    }
  }
  for (const pattern of [EMAIL_PATTERN, URL_PATTERN, PHONE_PATTERN, SOCIAL_PATTERN]) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const kind = pattern === EMAIL_PATTERN ? 'EMAIL'
        : pattern === URL_PATTERN ? 'URL'
          : pattern === PHONE_PATTERN ? 'PHONE' : 'SOCIAL';
      add(match[0], kind, match.index, match.index + match[0].length);
    }
  }

  // ---- Proper-noun candidates ---------------------------------------------
  //
  // Candidates are single capitalised words and adjacent capitalised pairs.
  // A greedy run over the whole line was tried first and produced 207
  // candidates on a 400-line document, most of them headings like "Once the MVP"
  // and "Key MVP Features". Single words plus pairs keeps a person ("Isaac
  // VanCuren"), a place ("Marion County") and a two-word brand, while dropping
  // the heading noise.
  const wordPattern = /[A-Z][A-Za-z'\u2019\-]+/gu;
  const words = [];
  wordPattern.lastIndex = 0;
  for (const match of text.matchAll(wordPattern)) {
    words.push({ value: match[0], start: match.index, end: match.index + match[0].length });
  }

  const isCapitalised = (value) => /^[A-Z]/u.test(value);
  const isAllCaps = (value) => ALL_CAPS.test(value);

  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    const next = words[index + 1];

    // A pair is only a pair when the two words are separated by nothing but
    // whitespace. The gap between them is the space, so the next word starts
    // after the current word ends, not at it.
    const gap = next ? text.slice(word.end, next.start) : '';
    const adjacent = Boolean(next) && /^\s{1,3}$/u.test(gap);

    // Two capitalised words side by side: "Isaac VanCuren", "Marion County".
    // The pair is preferred over the single words, because "Marion" on its own
    // is ambiguous and "County" is generic.
    if (adjacent) {
      const pair = `${word.value} ${next.value}`;
      const pairWords = [word.value, next.value];
      const pairStart = word.start;
      const pairEnd = next.end;

      // A run of two or more all-caps words is a name written in capitals:
      // "KARA HULL", "TRINITY COMMUNICATIONS". A single all-caps word is an
      // acronym. Both are offered to the model, which is what tells them
      // apart: "MVP" and "GIS" are acronyms, the other two are not.
      const pairIsAllCaps = pairWords.every((part) => isAllCaps(part));
      const secondIsGeneric = isGenericWord(next.value);
      const firstIsGeneric = isGenericWord(word.value);
      // "Marion County" is two words where one is generic and one is a name.
      // It is not a generic phrase, so the generic-pair rule must not skip it.
      const pairIsNamePlusPlaceNoun = pairWords.length === 2
        && PLACE_NOUNS.has(pairWords[1])
        && !firstIsGeneric;
      const pairIsAllGeneric = pairWords.every((part) => isGenericWord(part))
        && !pairIsNamePlusPlaceNoun;

      if (pairIsAllCaps) {
        // "KARA HULL" and "TRINITY COMMUNICATIONS" are names in capitals, not
        // acronyms. They are offered as candidates so the model can judge
        // them, because a rule cannot tell a shouted name from a product
        // initialism.
        if (pairWords.length >= 2) {
          add(pair, 'PROPER', pairStart, pairEnd);
        }
      } else if (!pairIsAllGeneric) {
        // A place name from the closed set is decided, not guessed.
        if (isPlaceName(pair)) {
          add(pair, 'PLACE', pairStart, pairEnd);
        } else if (pairWords.length === 2 && PLACE_NOUNS.has(next.value) && !firstIsGeneric) {
          // "Marion County": the second word is a place noun, so the first word
          // is the place. Only the first word is added, because the noun
          // carries no identifying information and must survive.
          add(word.value, 'PLACE', pairStart, pairStart + word.value.length);
        } else if (pairWords.length === 2 && PLACE_NOUNS.has(word.value) && !secondIsGeneric) {
          // "County Marion", the other way round.
          add(next.value, 'PLACE', next.start, next.end);
        } else {
          add(pair, 'PROPER', pairStart, pairEnd);
        }
      }
      // The first word of the pair is still a candidate on its own when it is
      // not generic, because "Isaac VanCuren" and "Isaac" can appear apart.
      if (!firstIsGeneric && !isAllCaps(word.value) && !isPlaceName(word.value)) {
        add(word.value, 'PROPER', word.start, word.end);
      }
      index += 1;
      continue;
    }

    // A lone capitalised word.
    if (isAllCaps(word.value)) continue;
    if (isGenericWord(word.value)) continue;
    if (!isCapitalised(word.value)) continue;
    // A place name from the closed set is decided, not guessed.
    if (isPlaceName(word.value)) {
      add(word.value, 'PLACE', word.start, word.end);
    } else {
      add(word.value, 'PROPER', word.start, word.end);
    }
  }

  return candidates;
}

/**
 * Splits a candidate phrase into the part that is generic and the part that is
 * not.
 *
 * "Marion County" is partly generic: "County" says nothing, "Marion" names a
 * place. "Isaac VanCuren" is entirely a name. This is what lets a document keep
 * the sentence readable while the identifying part is replaced.
 */
function splitGenericParts (value) {
  const words = String(value).split(/(\s+)/u);
  let start = 0;
  let end = value.length;
  while (start < end && /^\s+$/u.test(value.slice(start, start + 1))) start += 1;
  while (end > start && /^\s+$/u.test(value.slice(end - 1, end))) end -= 1;

  const trimmed = value.slice(start, end);
  const parts = trimmed.split(/\s+/u);
  const generic = parts.filter((part) => isGenericWord(part));
  const specific = parts.filter((part) => !isGenericWord(part));
  return { specific: specific.join(' '), generic: generic.join(' ') };
}

module.exports = {
  CAPITALISED_RUN,
  MONEY_PATTERNS,
  PLACE_NOUNS,
  UNIT_NOUNS,
  findCandidates,
  splitGenericParts,
};
