'use strict';

const { isPlaceName } = require('./places.cjs');
const { isGenericWord } = require('./generic-words.cjs');
const { compactSensitiveValue, normalizeSensitiveValue } = require('./normalization.cjs');

/**
 * An independent check on the sanitized output.
 *
 * The engine already verifies that everything it removed is gone. That check
 * cannot catch what the engine never noticed. The postmortem found "Indiana"
 * surviving in the output: no rule matched it, the model did not flag it, and
 * nothing looked at the finished document to ask whether a state name was
 * still in it.
 *
 * So this pass looks at the finished document on its own terms and asks the
 * question the engine could not: is anything still here that identifies
 * someone, somewhere, or something expensive?
 *
 * It is deliberately independent of the engine. It does not know what was
 * removed or why. It only sees the output and the source.
 */

/** Money and percentages that should not survive. */
const MONEY_PATTERN = /\$\s?\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\$\s?\d+(?:\.\d{1,2})?|(?<![\p{L}\p{N}])\d{1,3}(?:\.\d+)?\s?%/gu;

/** Contact details that should not survive. */
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,63}\b/giu;
const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/giu;
const PHONE_PATTERN = /(?<!\d)(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]\d{3}[ .-]\d{4}(?!\d)/gu;

/** A capitalised word that is not a sentence starter and not a known generic noun. */
const CAPITALISED_WORD = /(?<![.\n!?]\s)(?<!^)\b[A-Z][A-Za-z'’-]{2,}\b/gmu;
const ALL_CAPS = /^[A-Z][A-Z0-9&/+.-]*$/u;

/**
 * A word that appears only inside markdown structure, like a heading label.
 *
 * "Sales and Onboarding Support" is a section label. "Isaac VanCuren" in a
 * heading is still a name. So this is only used as a signal, never as the
 * whole decision.
 */
function insideMarkdownOnly (text, word) {
  const pattern = new RegExp(`(?<![A-Za-z])${word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?![A-Za-z])`, 'gu');
  let found = false;
  let inProse = false;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    found = true;
    const lineStart = text.lastIndexOf('\n', match.index) + 1;
    const lineEnd = text.indexOf('\n', match.index);
    const line = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd);
    const before = line.slice(0, match.index - lineStart).trimEnd();
    const after = line.slice(match.index - lineStart + match[0].length).trimStart();

    const isHeading = /^\s*#{1,6}\s/u.test(line);
    const isBoldLabel = /^\s*[-*+]?\s*\*\*[^*]+\*\*\s*:?\s*$/u.test(line);
    const inBold = before.endsWith('**') || after.startsWith('**');
    if (!isHeading && !isBoldLabel && !inBold) inProse = true;
  }
  return found && !inProse;
}

/**
 * Scans the output for anything that should not have survived.
 *
 * Returns every hit, with the line it was found on. An empty result means the
 * output is clean.
 */
function scanOutput (output, options = {}) {
  if (typeof output !== 'string') throw new TypeError('scanOutput requires a text string.');

  const findings = [];
  const warnings = [];
  const lines = output.split('\n');

  // A value the user deliberately kept is allowed to stay. The review screen
  // is where that decision is made, so the independent pass must not undo it.
  const keptValues = new Set(
    (Array.isArray(options.keptValues) ? options.keptValues : [])
      .filter((value) => typeof value === 'string' && value.trim().length > 0)
      .map((value) => value.trim())
  );
  const isKept = (value) => keptValues.has(value)
    || [...keptValues].some((kept) => compactSensitiveValue(kept) === compactSensitiveValue(value));

  const report = (kind, value, detail) => {
    if (isKept(value)) return;
    const line = lines.findIndex((text) => text.includes(value)) + 1;
    findings.push({ kind, value, line, detail });
  };

  // ---- Money ------------------------------------------------------------
  MONEY_PATTERN.lastIndex = 0;
  for (const match of output.matchAll(MONEY_PATTERN)) {
    report('MONEY', match[0], 'A price, amount, or percentage survived in the output.');
  }

  // ---- Contact details --------------------------------------------------
  EMAIL_PATTERN.lastIndex = 0;
  for (const match of output.matchAll(EMAIL_PATTERN)) {
    report('EMAIL', match[0], 'An email address survived in the output.');
  }
  URL_PATTERN.lastIndex = 0;
  for (const match of output.matchAll(URL_PATTERN)) {
    report('URL', match[0], 'A URL survived in the output.');
  }
  PHONE_PATTERN.lastIndex = 0;
  for (const match of output.matchAll(PHONE_PATTERN)) {
    report('PHONE', match[0], 'A phone number survived in the output.');
  }

  // ---- Place names ------------------------------------------------------
  // Two ways a place is written: as a name from the closed list ("Indiana",
  // "Indianapolis"), and as a name beside a place noun ("Marion County",
  // "Cook County"). The second pattern catches every county, city and
  // township in the country without needing a list of them.
  const placePattern = /\b[A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)*\b/gu;
  const seenPlaces = new Set();
  placePattern.lastIndex = 0;
  for (const match of output.matchAll(placePattern)) {
    const phrase = match[0];
    const words = phrase.split(/\s+/u);
    const isPlace = words.length === 1
      ? isPlaceName(words[0])
      : isPlaceName(phrase) || (isPlaceName(words[words.length - 1]) && words.length === 2);
    if (!isPlace) continue;
    if (seenPlaces.has(phrase)) continue;
    seenPlaces.add(phrase);
    report('PLACE', phrase, 'A place name survived in the output.');
  }

  // A name beside a place noun: "Marion County", "Cook County", "Travis City".
  const PLACE_NOUNS = new Set([
    'County', 'City', 'Township', 'Parish', 'Borough', 'District', 'Region',
    'Province', 'Municipality', 'Prefecture', 'Canton', 'Commune',
  ]);
  const placeNounPattern = /\b([A-Z][A-Za-z'’-]+)\s+(County|City|Township|Parish|Borough|District|Region|Province|Municipality|Prefecture|Canton|Commune)\b/gu;
  placeNounPattern.lastIndex = 0;
  for (const match of output.matchAll(placeNounPattern)) {
    const name = match[1];
    const phrase = match[0];
    if (seenPlaces.has(phrase)) continue;
    // "Seamless County-to-County Transitions" is a heading, not a place. The
    // name in front of the noun has to be a name, not a descriptive word.
    if (isGenericWord(name)) continue;
    // A name that is part of a longer hyphenated phrase is a compound.
    if (/-\s*$/u.test(output.slice(Math.max(0, match.index - 2), match.index))) continue;
    seenPlaces.add(phrase);
    report('PLACE', phrase, 'A place name survived in the output.');
  }

  // ---- Capitalised words that are not known generic nouns ---------------
  //
  // This is reported, not blocked on. A capitalised word with no known generic
  // meaning is a signal, not a leak: "Minimum Viable Product", "Quality
  // Assurance" and "Cross-County Consistency" all look like names and are
  // not. Measured on a real proposal, treating this as a leak blocked a
  // perfectly clean export 77 times over. The model is the thing that can
  // tell these apart, and it is asked about them during the scan.
  const seenWords = new Set();
  for (const line of lines) {
    CAPITALISED_WORD.lastIndex = 0;
    for (const match of line.matchAll(CAPITALISED_WORD)) {
      const word = match[0];
      if (seenWords.has(word)) continue;
      seenWords.add(word);
      if (ALL_CAPS.test(word)) continue;
      if (isGenericWord(word)) continue;
      if (isPlaceName(word)) continue;
      // A word that only ever appears inside a heading label is a label.
      if (insideMarkdownOnly(output, word)) continue;
      warnings.push({
        kind: 'PROPER_NOUN',
        value: word,
        detail: 'A capitalised word with no known generic meaning survived. It may be a name that was missed, or it may be an ordinary word.',
      });
    }
  }

  // ---- Warnings, not leaks ----------------------------------------------
  // Wording that is searchable even after the names are gone. A testimonial
  // quote is not a leak, but a reader could search for it and find the
  // company, so it is reported rather than left silent.
  const quotePattern = /^>\s*["“](.{20,}?)["”]/gmu;
  let match;
  while ((match = quotePattern.exec(output)) !== null) {
    warnings.push({
      kind: 'SEARCHABLE_QUOTE',
      value: `${match[1].slice(0, 60)}...`,
      detail: 'A testimonial quote survived. It is not a name, but it is wording a reader could search for.',
    });
  }

  return { findings, warnings };
}

module.exports = {
  scanOutput,
};
