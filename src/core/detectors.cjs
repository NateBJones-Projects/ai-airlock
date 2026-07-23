'use strict';

const {
  createMappedNormalizedView,
  normalizeSensitiveValue,
  sourceRangeForMappedMatch,
} = require('./normalization.cjs');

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

function makeCandidate(start, end, category) {
  return { start, end, category, ...DEFINITIONS[category] };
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

function detectProtectedTerms(text, protectedTerms, target, normalizedView) {
  if (!Array.isArray(protectedTerms)) return;
  const terms = [...new Set(protectedTerms
    .map((term) => String(term).trim())
    .filter((term) => term.length >= 2))]
    .sort((left, right) => right.length - left.length || left.localeCompare(right));

  const view = normalizedView || createMappedNormalizedView(text);
  for (const term of terms) {
    const normalizedTerm = normalizeSensitiveValue(term);
    if (normalizedTerm.length < 2) continue;
    for (let start = 0; start < view.text.length;) {
      const index = view.text.indexOf(normalizedTerm, start);
      if (index === -1) break;
      const range = sourceRangeForMappedMatch(view, index, normalizedTerm.length);
      target.push(makeCandidate(range.start, range.end, 'PROTECTED_TERM'));
      start = index + Math.max(normalizedTerm.length, 1);
    }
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
      reason: group.candidates.length > 1
        ? 'Overlapping sensitive signals were combined into one removal span.'
        : selected.reason,
    };
  });
}

function validAdditionalSpan(text, span) {
  return span && typeof span === 'object'
    && Number.isInteger(span.start) && Number.isInteger(span.end)
    && span.start >= 0 && span.end > span.start && span.end <= text.length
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
  const semantic = mergeOverlaps(semanticCandidates)
    .flatMap((span) => subtractOverlaps(text, span, deterministic));

  return [...deterministic, ...semantic]
    .sort((left, right) => left.start - right.start || left.end - right.end);
}

module.exports = {
  detectSensitiveSpans,
  passesLuhn,
};
