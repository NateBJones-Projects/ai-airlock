'use strict';

const { isPlaceName } = require('./places.cjs');
const { isGenericWord } = require('./generic-words.cjs');
const { findCandidates, splitGenericParts } = require('./candidates.cjs');

/**
 * The parts of a string that identify something, and the part that does not.
 *
 * "Marion County" identifies a place through "Marion". "County" says nothing.
 * "Isaac VanCuren" identifies a person through both words. "Week" identifies
 * nothing at all.
 *
 * This is the rule the postmortem asked for and the tool did not have: replace
 * the specific value, never the common noun beside it.
 */
function splitIntoSensitiveParts (value) {
  const { specific, generic } = splitGenericParts(value);
  if (specific) return { sensitive: specific, generic };
  return { sensitive: value, generic: '' };
}

/**
 * Masks a number that belongs to a unit word, keeping the unit.
 *
 * The postmortem found "Week" being replaced everywhere, including headings
 * like "Phase 1: 3 [TIMELINE]". The schedule detail is the number. The noun
 * is not sensitive and must survive, or the document stops making sense.
 *
 * "Week 1"      -> "[TIMELINE] 1"
 * "3 Weeks"     -> "3 [TIMELINE]"
 * "Phase 1"     -> "Phase 1"
 */
function maskNumberWithUnit (text, start, end) {
  const value = text.slice(start, end);
  const numberMatch = value.match(/\d+/u);
  if (!numberMatch) return null;

  const numberStart = start + numberMatch.index;
  const numberEnd = numberStart + numberMatch[0].length;

  // What is on either side of the number?
  const before = text.slice(Math.max(0, start - 24), start);
  const after = text.slice(end, end + 24);

  const unitBefore = before.match(/([A-Za-z]+)\s*$/u)?.[1] || '';
  const unitAfter = after.match(/^\s*([A-Za-z]+)/u)?.[1] || '';

  const isUnit = (word) => word && isGenericWord(word) && /^(?:week|day|month|year|quarter|phase|sprint|cycle)s?$/iu.test(word);

  if (isUnit(unitBefore)) {
    return { start: numberStart, end: numberEnd, label: 'TIMELINE', keptPrefix: unitBefore };
  }
  if (isUnit(unitAfter)) {
    return { start: numberStart, end: numberEnd, label: 'TIMELINE', keptPrefix: '' };
  }
  return null;
}

/**
 * Finds the values in a document that must be hidden, using only deterministic
 * rules.
 *
 * These are the ones that need no judgement: money, contact details, and
 * place names from a closed list. A state mentioned once in passing is
 * exactly the kind of thing a model skips, and it is exactly the kind of
 * thing that narrows a document down to one region.
 */
function findDeterministicValues (text) {
  const values = [];
  for (const candidate of findCandidates(text)) {
    // Email and phone already have their own detectors, with their own
    // severity and review rules. Adding them here too would produce a second
    // finding for the same value.
    if (candidate.kind === 'MONEY') {
      // A percentage is a payment term, not a price. The postmortem draws the
      // line there: "$23,900" is what something costs, "25% upfront" is how
      // the deal is paid.
      const isPercentage = /%/u.test(candidate.value);
      values.push({ ...candidate, label: isPercentage ? 'PAYMENT' : 'PRICE' });
    } else if (candidate.kind === 'URL') {
      values.push({ ...candidate, label: 'URL' });
    } else if (candidate.kind === 'SOCIAL') {
      values.push({ ...candidate, label: 'SOCIAL' });
    } else if (candidate.kind === 'PLACE') {
      values.push({ ...candidate, label: 'LOCATION' });
    }
  }
  return values;
}

/**
 * The candidates the local model should be asked about.
 *
 * Everything decidable has already been decided. What is left is the set of
 * capitalised strings that might be a name, minus the ones that are obviously
 * common nouns. The model is asked one question about each, on its own.
 *
 * The model is asked in the positive direction only. Measured on a real
 * proposal, asking it the negated question ("is this generic?") produced recall
 * 0/14: it agrees with whatever it is asked.
 */
function findModelCandidates (text) {
  const candidates = findCandidates(text).filter((candidate) => candidate.kind === 'PROPER');
  const filtered = [];
  for (const candidate of candidates) {
    const words = candidate.value.split(/\s+/u);
    // Every word generic means the whole phrase is a heading, not a name.
    if (words.every((word) => isGenericWord(word))) continue;
    filtered.push(candidate);
  }
  return filtered;
}

module.exports = {
  findDeterministicValues,
  findModelCandidates,
  maskNumberWithUnit,
  splitIntoSensitiveParts,
};
