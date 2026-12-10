'use strict';

const {
  compactSensitiveValue,
  createMappedNormalizedView,
  normalizeSensitiveValue,
  sourceRangeForMappedMatch,
} = require('./normalization.cjs');
const { findDeterministicValues } = require('./values.cjs');
const { splitIntoSensitiveParts } = require('./values.cjs');

const CATEGORY_PRIORITY = Object.freeze({
  PRIVATE_KEY: 100,
  API_KEY: 95,
  CREDIT_CARD: 90,
  US_SSN: 90,
  PROTECTED_TERM: 85,
  EMAIL: 80,
  PHONE: 70,
  CONFIDENTIAL_PASSAGE: 60,
  INTERNAL_STRATEGY: 58,
  FINANCIAL_BUSINESS: 58,
  CLIENT_CONFIDENTIAL: 58,
  PEOPLE_OR_HR: 58,
  UNRELEASED_WORK: 58,
  LEGAL_OR_SECURITY: 58,
  PERSONAL_PRIVATE: 58,
  OTHER_SENSITIVE: 55,
});

const SEVERITY_PRIORITY = Object.freeze({
  CRITICAL: 3,
  HIGH: 2,
  MEDIUM: 1,
});

const DEFINITIONS = Object.freeze({
  PRIVATE_KEY: {
    severity: 'CRITICAL', confidence: 1, reviewRequired: false,
    reason: 'A private-key block matched a validated delimiter pattern.',
  },
  API_KEY: {
    severity: 'CRITICAL', confidence: 0.99, reviewRequired: false,
    reason: 'A credential-like token matched a known secret format.',
  },
  CREDIT_CARD: {
    severity: 'CRITICAL', confidence: 0.99, reviewRequired: false,
    reason: 'A payment-card candidate passed length and checksum validation.',
  },
  US_SSN: {
    severity: 'CRITICAL', confidence: 0.99, reviewRequired: false,
    reason: 'A US Social Security number matched a validated format.',
  },
  PROTECTED_TERM: {
    severity: 'HIGH', confidence: 1, reviewRequired: false,
    reason: 'The value matched a term explicitly protected for this document.',
  },
  EMAIL: {
    severity: 'HIGH', confidence: 0.99, reviewRequired: false,
    reason: 'An email address matched a structured identifier pattern.',
  },
  PHONE: {
    severity: 'HIGH', confidence: 0.86, reviewRequired: true,
    reason: 'A phone-number-like value requires confirmation because formats are ambiguous.',
  },
  CONFIDENTIAL_PASSAGE: {
    severity: 'HIGH', confidence: 0.72, reviewRequired: true,
    reason: 'The passage contains an explicit confidentiality marker and requires review.',
  },
  INTERNAL_STRATEGY: {
    severity: 'HIGH', confidence: 0.78, reviewRequired: true,
    reason: 'The local model identified non-public internal strategy or decision-making.',
  },
  FINANCIAL_BUSINESS: {
    severity: 'HIGH', confidence: 0.78, reviewRequired: true,
    reason: 'The local model identified non-public financial or commercial information.',
  },
  CLIENT_CONFIDENTIAL: {
    severity: 'HIGH', confidence: 0.78, reviewRequired: true,
    reason: 'The local model identified information about a client or customer engagement.',
  },
  PEOPLE_OR_HR: {
    severity: 'HIGH', confidence: 0.78, reviewRequired: true,
    reason: 'The local model identified internal personnel or team information.',
  },
  UNRELEASED_WORK: {
    severity: 'HIGH', confidence: 0.78, reviewRequired: true,
    reason: 'The local model identified unannounced work or plans.',
  },
  LEGAL_OR_SECURITY: {
    severity: 'HIGH', confidence: 0.78, reviewRequired: true,
    reason: 'The local model identified legal, contractual, access, or security information.',
  },
  PERSONAL_PRIVATE: {
    severity: 'HIGH', confidence: 0.78, reviewRequired: true,
    reason: 'The local model identified non-public personal information.',
  },
  OTHER_SENSITIVE: {
    severity: 'MEDIUM', confidence: 0.62, reviewRequired: true,
    reason: 'The local model identified non-public context that requires review.',
  },
});

function addMatches(text, regex, category, target) {
  regex.lastIndex = 0;
  for (const match of text.matchAll(regex)) {
    if (!match[0]) continue;
    target.push(makeCandidate(match.index, match.index + match[0].length, category));
  }
}

function addMappedMatches(view, regex, category, target) {
  regex.lastIndex = 0;
  for (const match of view.text.matchAll(regex)) {
    if (!match[0]) continue;
    const range = sourceRangeForMappedMatch(view, match.index, match[0].length);
    target.push(makeCandidate(range.start, range.end, category));
  }
}

function makeCandidate(start, end, category, label) {
  const candidate = { start, end, category, ...DEFINITIONS[category] };
  // A protected term can name the placeholder that should stand in for it, so a name reads as
  // "[CLIENT]" instead of "[PROTECTED_TERM_01]".
  if (typeof label === 'string' && label.trim() !== '') candidate.label = label.trim();
  return candidate;
}

function isValidSsn(value) {
  const digits = value.replace(/\D/gu, '');
  if (digits.length !== 9) return false;
  const area = Number(digits.slice(0, 3));
  const group = Number(digits.slice(3, 5));
  const serial = Number(digits.slice(5));
  return area !== 0 && area !== 666 && area < 900 && group !== 0 && serial !== 0;
}

function passesLuhn(value) {
  const digits = value.replace(/\D/gu, '');
  if (digits.length < 13 || digits.length > 19 || /^(\d)\1+$/u.test(digits)) return false;
  let sum = 0;
  let doubleDigit = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = Number(digits[index]);
    if (doubleDigit) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    doubleDigit = !doubleDigit;
  }
  return sum % 10 === 0;
}

/**
 * A protected term, and the label that should stand in for it.
 *
 * A term may be given on its own ("Isaac VanCuren"), or as "term:label"
 * ("Isaac VanCuren:CLIENT"). The label is what the reader sees in place of the term, so a proposal
 * can say "[CLIENT]" rather than "[PROTECTED_TERM_01]" and stay readable while it is shared.
 */
function parseProtectedTerms(protectedTerms) {
  if (!Array.isArray(protectedTerms)) return [];
  const parsed = [];
  for (const raw of protectedTerms) {
    const text = String(raw ?? '').trim();
    if (text.length < 2) continue;
    // A term may contain a colon of its own ("Ratio 3:1"), so a colon only introduces a label when
    // the text after it is a short label word and the text before it still matches in the document.
    // The label is also only a label if it is short and holds no whitespace.
    const cut = text.lastIndexOf(':');
    const value = cut > 0 ? text.slice(0, cut).trim() : text;
    const tail = cut > 0 ? text.slice(cut + 1).trim() : '';
    const looksLabelled = cut > 0
      && tail.length > 0
      && tail.length <= 32
      && !/\s/u.test(tail)
      && /^[A-Za-z][A-Za-z0-9_]*$/u.test(tail);
    const label = looksLabelled ? tail : '';
    const term = looksLabelled ? value : text;
    if (term.length < 2) continue;
    if (!parsed.some((entry) => entry.value === term)) parsed.push({ value: term, label });
  }
  return parsed.sort((left, right) => right.value.length - left.value.length || left.value.localeCompare(right.value));
}

/**
 * Trims a compact match back to the characters that actually spell the term.
 *
 * A compact match is found by dropping spacing and punctuation, so it can start before the term
 * does or run past its end. The trimmed range is the span of the source that carries the term's own
 * letters and digits, which is what has to be replaced for the term to be gone.
 */
function trimToTerm(text, range, term) {
  const wanted = compactSensitiveValue(term);
  if (!wanted) return null;
  let start = range.start;
  let end = range.end;
  // A character that carries no letters or digits is punctuation or spacing.
  // It is not part of the term, so it cannot be the character the trim looks
  // for. Testing it anyway would always succeed, because every string
  // contains the empty string, and the trim would never move.
  const belongsToTerm = (character) => {
    const compact = compactSensitiveValue(character);
    return compact.length > 0 && wanted.includes(compact);
  };
  // Pull the start forward to the first character that belongs to the term.
  while (start < end && !belongsToTerm(text[start])) start += 1;
  // Pull the end back to the last character that belongs to the term.
  while (end > start && !belongsToTerm(text[end - 1])) end -= 1;
  if (end <= start) return null;
  return { start, end };
}

function detectProtectedTerms(text, protectedTerms, target, normalizedView) {
  if (!Array.isArray(protectedTerms)) return;
  const terms = parseProtectedTerms(protectedTerms);

  const view = normalizedView || createMappedNormalizedView(text);
  // The same term can be written with different spacing in the document ("100/month" against
  // "$100 /month"), so the term is also matched in its compact form, where spacing and punctuation
  // are dropped. A term that only matches that way is protected all the same, and the match covers
  // the whole term in the source so the leak check cannot find it again.
  const compactView = createMappedNormalizedView(text, { removeWhitespace: true, removePunctuation: true });
  for (const entry of terms) {
    const normalizedTerm = normalizeSensitiveValue(entry.value);
    if (normalizedTerm.length < 2) continue;
    const compactTerm = compactSensitiveValue(entry.value);
    for (let start = 0; start < view.text.length;) {
      const index = view.text.indexOf(normalizedTerm, start);
      if (index === -1) break;
      const range = sourceRangeForMappedMatch(view, index, normalizedTerm.length);
      target.push(makeCandidate(range.start, range.end, 'PROTECTED_TERM', entry.label));
      start = index + Math.max(normalizedTerm.length, 1);
    }
    if (compactTerm.length < 2) continue;
    for (let start = 0; start < compactView.text.length;) {
      const index = compactView.text.indexOf(compactTerm, start);
      if (index === -1) break;
      const range = sourceRangeForMappedMatch(compactView, index, compactTerm.length);
      // The compact match can run past the end of the term when the document has extra spacing, so
      // the range is trimmed back to the term's own characters.
      const trimmed = trimToTerm(text, range, entry.value);
      if (trimmed) target.push(makeCandidate(trimmed.start, trimmed.end, 'PROTECTED_TERM', entry.label));
      start = index + Math.max(compactTerm.length, 1);
    }
  }
}


/**
 * Finds the values that need no judgement: money, contact details, and place
 * names from a closed list.
 *
 * A state mentioned once in passing is exactly what a local model skips, and
 * it is exactly what narrows a document down to one region. So the place list
 * is checked here, deterministically, on every scan.
 *
 * A place name that carries a generic noun beside it keeps that noun:
 * "Marion County" hides "Marion" and leaves "County" in place, so the sentence
 * still reads.
 */
function detectDeterministicValues(text, target, protectedTerms = []) {
  // A value the caller already protected by name keeps the caller's label and
  // span. The money detector must not claim it first, or the term the caller
  // asked for stops appearing in the findings.
  // The comparison is on the compact form, because a protected term is matched
  // against the document in its compact form too: "100/month" against
  // "$100 /month". The dollar sign is punctuation, so it drops out.
  const explicitlyProtected = new Set(
    (Array.isArray(protectedTerms) ? protectedTerms : []).map((entry) => {
      const raw = typeof entry === 'string' ? entry : (entry && entry.value) || '';
      return compactSensitiveValue(String(raw).split(':')[0].trim());
    }).filter(Boolean)
  );
  for (const value of findDeterministicValues(text)) {
    if (explicitlyProtected.has(compactSensitiveValue(value.value))) continue;
    const parts = splitIntoSensitiveParts(value.value);
    if (!parts.sensitive || parts.sensitive === value.value) {
      target.push(makeCandidate(value.start, value.end, 'PROTECTED_TERM', value.label));
      continue;
    }
    // The identifying part is inside the value. Locate it exactly.
    const offset = value.value.indexOf(parts.sensitive);
    if (offset === -1) {
      target.push(makeCandidate(value.start, value.end, 'PROTECTED_TERM', value.label));
      continue;
    }
    target.push(makeCandidate(
      value.start + offset,
      value.start + offset + parts.sensitive.length,
      'PROTECTED_TERM',
      value.label,
    ));
  }
}

/**
 * Masks a number that belongs to a unit word, keeping the unit.
 *
 * The schedule detail is the number. The noun is not sensitive, and hiding it
 * removes the structure the document needs: "Phase 1: 3 [TIMELINE]" instead of
 * "Phase 1: [TIMELINE]".
 */
function detectUnitNumbers(text, target) {
  const pattern = /\b\d{1,3}\b(?:\s*[-–]\s*\d{1,3})?/gu;
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    const end = start + match[0].length;
    const before = text.slice(Math.max(0, start - 24), start);
    const after = text.slice(end, end + 24);
    const unitBefore = before.match(/([A-Za-z]+)\s*$/u)?.[1] || '';
    const unitAfter = after.match(/^\s*([A-Za-z]+)/u)?.[1] || '';
    // Only a duration is a schedule detail. "Phase 1" and "Step 2" are section
    // labels, and hiding their numbers strips the structure without protecting
    // anything, so they are left alone.
    const isDuration = (word) => /^(?:week|day|month|year|quarter|sprint|cycle)s?$/iu.test(word);
    if (!isDuration(unitBefore) && !isDuration(unitAfter)) continue;
    // A number inside a money value is handled by the money detector.
    if (/[\d$]\s*$/u.test(before)) continue;
    target.push(makeCandidate(start, end, 'PROTECTED_TERM', 'TIMELINE'));
  }
}

function detectConfidentialPassages(text, target) {
  const markers = [
    /\b(?:confidential|strictly private|attorney[ -]client|privileged|do not distribute|internal use only|non[ -]?public|trade secret|under nda)\b/iu,
    /\b(?:revenue|financial|earnings|sales|cash[ -]flow|budget)\s+(?:forecasts?|projections?|guidance|targets?)\b/iu,
    /\b(?:forecasts?|projections?|guidance)\s+(?:for\s+)?(?:revenue|earnings|sales|cash[ -]flow)\b/iu,
    /\bboard(?:[ -]only|\s+(?:deck|materials?|minutes?|packet|presentation|memo|discussion))\b/iu,
    /(?:\bm\s*&\s*a\b|\bdue diligence\b|\bterm sheet\b|\b(?:proposed|pending|potential) (?:merger|acquisition)\b|\b(?:merger|acquisition) (?:target|terms|plan|scenario|price|timeline|talks|negotiations|agreement|candidate|model)\b)/iu,
    /\b(?:executive compensation|compensation bands?|salary bands?|bonus targets?|equity grants?|planned layoffs?|proposed layoffs?|upcoming layoffs?|layoff (?:plan|timeline|list)|reduction in force|headcount reduction)\b/iu,
    /\b(?:security incident|data breach|credential leak|incident response|vulnerability disclosure)\b/iu,
    /\b(?:(?:unreleased|unannounced|embargoed) (?:product|feature|launch|roadmap)|internal product roadmap|roadmap for (?:an )?(?:unreleased|unannounced) (?:product|feature))\b/iu,
    /\b(?:pricing strategy|confidential pricing|contract terms|negotiated rates?|discount floor|renewal terms)\b/iu,
    /\b(?:performance review|termination rationale|medical diagnosis)\b/iu,
  ];
  let offset = 0;
  for (const block of text.split(/(\r\n|\r|\n)/u)) {
    if (block && !/^(?:\r\n|\r|\n)$/u.test(block) && markers.some((marker) => marker.test(block))) {
      const leading = block.match(/^\s*/u)?.[0].length || 0;
      const trailing = block.match(/\s*$/u)?.[0].length || 0;
      const start = offset + leading;
      const end = offset + block.length - trailing;
      if (end > start) target.push(makeCandidate(start, end, 'CONFIDENTIAL_PASSAGE'));
    }
    offset += block.length;
  }
}

function selectCandidate(candidates) {
  return [...candidates].sort((left, right) => {
    const severity = SEVERITY_PRIORITY[right.severity] - SEVERITY_PRIORITY[left.severity];
    if (severity) return severity;
    const length = (right.end - right.start) - (left.end - left.start);
    if (length) return length;
    return CATEGORY_PRIORITY[right.category] - CATEGORY_PRIORITY[left.category];
  })[0];
}

function mergeOverlaps(candidates) {
  const sorted = [...candidates].sort((left, right) => left.start - right.start || right.end - left.end);
  const groups = [];
  for (const candidate of sorted) {
    const group = groups.at(-1);
    if (!group || candidate.start >= group.end) {
      groups.push({ start: candidate.start, end: candidate.end, candidates: [candidate] });
      continue;
    }
    group.end = Math.max(group.end, candidate.end);
    group.candidates.push(candidate);
  }

  return groups.map((group) => {
    const selected = selectCandidate(group.candidates);
    return {
      start: group.start,
      end: group.end,
      category: selected.category,
      severity: selected.severity,
      confidence: selected.confidence,
      reviewRequired: selected.reviewRequired,
      // The label rides along with the span, so the placeholder can read as the label.
      ...(selected.label ? { label: selected.label } : {}),
      reason: group.candidates.length > 1
        ? 'Overlapping sensitive signals were combined into one removal span.'
        : selected.reason,
    };
  });
}

/**
 * The local model works on small segments, and it sometimes flags a bare separator or a single
 * connector word ("by", ",", "."). Replacing one of those with a placeholder mangles the document
 * without protecting anything, and it also breaks the final leak check: the same character appears
 * elsewhere in the text, so the check sees the "removed" value still present and refuses to export
 * the whole document. A span shorter than this, or one that holds no word at all, is dropped before
 * it can reach the document.
 */
const MIN_SEMANTIC_SPAN_LENGTH = 3;

/**
 * Words that carry no content of their own. A piece made only of these, or of punctuation, is
 * connective tissue: ", and", "by", "the". Replacing one of those mangles the document without
 * protecting anything, and it fails the final leak check, because the same words appear elsewhere.
 */
const CONNECTOR_WORDS = new Set([
  'and', 'are', 'been', 'being', 'but', 'can', 'could', 'did', 'does', 'done', 'each', 'for', 'from',
  'had', 'has', 'have', 'how', 'into', 'its', 'may', 'might', 'more', 'must', 'need', 'next', 'not',
  'now', 'off', 'only', 'onto', 'other', 'our', 'out', 'over', 'own', 'same', 'shall', 'should',
  'some', 'such', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this',
  'those', 'through', 'too', 'under', 'until', 'up', 'upon', 'us', 'very', 'was', 'we', 'were', 'what',
  'when', 'where', 'which', 'while', 'who', 'whom', 'why', 'will', 'with', 'would', 'you', 'your',
  'its', 'let', 'lets', 'via', 'per',
]);

/**
 * Whether a piece carries content worth removing.
 *
 * A piece qualifies when it holds a word of four letters or more that is not a connector, or any
 * number at all. Punctuation and connector words on their own do not qualify.
 */
function carriesContent(text, span) {
  const value = text.slice(span.start, span.end).trim();
  if (value.length < MIN_SEMANTIC_SPAN_LENGTH) return false;
  if (/\d/u.test(value)) return true;
  const words = value.match(/[\p{L}][\p{L}\p{M}'-]*/gu) || [];
  return words.some((word) => word.length >= 4 && !CONNECTOR_WORDS.has(word.toLocaleLowerCase('en-US')));
}

function validAdditionalSpan(text, span) {
  return span && typeof span === 'object'
    && Number.isInteger(span.start) && Number.isInteger(span.end)
    && span.start >= 0 && span.end > span.start && span.end <= text.length
    && carriesContent(text, span)
    && Object.hasOwn(DEFINITIONS, span.category)
    && typeof span.reason === 'string' && span.reason.length > 0 && span.reason.length <= 800
    && (span.severity === 'CRITICAL' || span.severity === 'HIGH' || span.severity === 'MEDIUM')
    && Number.isFinite(span.confidence) && span.confidence >= 0 && span.confidence <= 1
    && span.reviewRequired === true;
}

function trimSpan(text, span) {
  let start = span.start;
  let end = span.end;
  while (start < end && /\s/u.test(text[start])) start += 1;
  while (end > start && /\s/u.test(text[end - 1])) end -= 1;
  return end > start ? { ...span, start, end } : null;
}

function subtractOverlaps(text, span, blockers) {
  let pieces = [span];
  for (const blocker of blockers) {
    if (blocker.end <= span.start || blocker.start >= span.end) continue;
    const next = [];
    for (const piece of pieces) {
      if (blocker.end <= piece.start || blocker.start >= piece.end) {
        next.push(piece);
        continue;
      }
      if (blocker.start > piece.start) next.push({ ...piece, end: blocker.start });
      if (blocker.end < piece.end) next.push({ ...piece, start: blocker.end });
    }
    pieces = next;
  }
  return pieces.map((piece) => trimSpan(text, piece)).filter(Boolean);
}

function detectSensitiveSpans(text, protectedTerms = [], additionalSpans = []) {
  const candidates = [];
  const normalizedView = createMappedNormalizedView(text);
  const caseSensitiveView = createMappedNormalizedView(text, {
    lowercase: false,
  });
  const compactCaseSensitiveView = createMappedNormalizedView(text, {
    removeWhitespace: true,
    lowercase: false,
  });
  addMappedMatches(caseSensitiveView, /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/gu, 'PRIVATE_KEY', candidates);
  addMappedMatches(caseSensitiveView, /\b(?:sk-[A-Za-z0-9_-]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/gu, 'API_KEY', candidates);
  addMappedMatches(compactCaseSensitiveView, /(?:AKIA|ASIA)[A-Z0-9]{16}/gu, 'API_KEY', candidates);
  addMappedMatches(normalizedView, /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,63}\b/giu, 'EMAIL', candidates);
  addMappedMatches(normalizedView, /(?<!\d)(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]\d{3}[ .-]\d{4}(?!\d)/gu, 'PHONE', candidates);

  for (const match of normalizedView.text.matchAll(/(?<!\d)\d{3}[- ]\d{2}[- ]\d{4}(?!\d)/gu)) {
    if (isValidSsn(match[0])) {
      const range = sourceRangeForMappedMatch(normalizedView, match.index, match[0].length);
      candidates.push(makeCandidate(range.start, range.end, 'US_SSN'));
    }
  }
  for (const match of normalizedView.text.matchAll(/(?<!\d)(?:\d[ -]?){13,19}(?!\d)/gu)) {
    if (passesLuhn(match[0])) {
      const range = sourceRangeForMappedMatch(normalizedView, match.index, match[0].length);
      candidates.push(makeCandidate(range.start, range.end, 'CREDIT_CARD'));
    }
  }

  detectProtectedTerms(text, protectedTerms, candidates, normalizedView);
  detectDeterministicValues(text, candidates, protectedTerms);
  detectUnitNumbers(text, candidates);
  detectConfidentialPassages(text, candidates);

  // Mandatory findings (reviewRequired:false) must never be absorbed into a
  // keepable reviewable span. Merge each set separately, then cut mandatory
  // ranges out of reviewable spans — the same subtractOverlaps treatment
  // semantic additionalSpans already receive against deterministic spans.
  const mandatoryCandidates = candidates.filter((candidate) => candidate.reviewRequired === false);
  const reviewableCandidates = candidates.filter((candidate) => candidate.reviewRequired === true);
  const mandatory = mergeOverlaps(mandatoryCandidates);
  const reviewable = mergeOverlaps(reviewableCandidates)
    .flatMap((span) => subtractOverlaps(text, span, mandatory));
  const deterministic = [...mandatory, ...reviewable]
    .sort((left, right) => left.start - right.start || left.end - right.end);

  const semanticCandidates = Array.isArray(additionalSpans)
    ? additionalSpans.filter((span) => validAdditionalSpan(text, span))
    : [];
  // A semantic span often covers a whole sentence, and the protected terms inside it are cut out
  // first. What is left over is connective tissue: "by", ",", ".". Replacing one of those with a
  // placeholder mangles the sentence without protecting anything, and it also fails the final leak
  // check, because the same character appears elsewhere in the document. A leftover piece that
  // carries no real content is dropped here, before it can reach the document.
  const semantic = mergeOverlaps(semanticCandidates)
    .flatMap((span) => subtractOverlaps(text, span, deterministic))
    .filter((span) => carriesContent(text, span));

  return [...deterministic, ...semantic]
    .sort((left, right) => left.start - right.start || left.end - right.end);
}

module.exports = {
  detectDeterministicValues,
  detectSensitiveSpans,
  detectUnitNumbers,
  passesLuhn,
};
