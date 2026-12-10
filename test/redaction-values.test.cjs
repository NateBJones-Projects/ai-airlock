'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const core = require('../src/core/index.cjs');
const { findDeterministicValues, findModelCandidates } = require('../src/core/values.cjs');
const { scanOutput } = require('../src/core/verify-pass.cjs');
const { isPlaceName } = require('../src/core/places.cjs');
const { isGenericWord } = require('../src/core/generic-words.cjs');

test('a state name mentioned once in passing is found', () => {
  // This is the leak the postmortem found: nothing matched it, the model did
  // not flag it, and it narrowed the document down to one region.
  const text = 'The MVP provides zoning data access across central Indiana counties in a mobile-capable platform.';
  const job = core.createTextJob({ text, protectedTerms: [], semanticSpans: [] });
  assert.ok(!job.sanitizedPreview.includes('Indiana'), 'the state name must not survive');
  assert.ok(job.sanitizedPreview.includes('[LOCATION]'), 'it must be replaced by a placeholder');
});

test('a place name beside a place noun is found and the noun survives', () => {
  const text = 'The MVP serves real estate professionals in Marion County (Indianapolis) and its surroundings.';
  const job = core.createTextJob({ text, protectedTerms: [], semanticSpans: [] });
  assert.ok(!job.sanitizedPreview.includes('Marion'), 'the place name must not survive');
  assert.ok(!job.sanitizedPreview.includes('Indianapolis'), 'the city must not survive');
  assert.ok(job.sanitizedPreview.includes('County'), 'the generic noun must survive');
});

test('a duration number is masked but its unit word is kept', () => {
  // The postmortem found "Week" being replaced everywhere. Only the number is
  // the schedule detail; the noun is what makes the sentence readable.
  const text = '- **Week 1:** Hold initial discovery meetings.\n### Phase 1 | Discovery & Research: 3 Weeks\n- **Week 4-5:** Create a roadmap.';
  const job = core.createTextJob({ text, protectedTerms: [], semanticSpans: [] });
  const output = job.sanitizedPreview;
  assert.ok(output.includes('Week [TIMELINE]'), 'the week number must be masked');
  assert.ok(output.includes('[TIMELINE] Weeks'), 'the week count must be masked');
  assert.ok(output.includes('Phase 1'), 'a phase label is structure, not a duration');
  assert.ok(output.includes('Week'), 'the word Week must survive');
});

test('a price is masked but the currency symbol stays', () => {
  const text = 'The MVP costs $23,900 and hosting is $100 /month.';
  const job = core.createTextJob({ text, protectedTerms: [], semanticSpans: [] });
  assert.ok(job.sanitizedPreview.includes('$[PRICE]'), 'the amount must go, the $ must stay');
  assert.ok(!job.sanitizedPreview.includes('23,900'), 'the amount must not survive');
});

test('a payment percentage is masked', () => {
  const text = '- A 25% upfront down payment is required to initiate the project.';
  const job = core.createTextJob({ text, protectedTerms: [], semanticSpans: [] });
  assert.ok(!job.sanitizedPreview.includes('25%'), 'the percentage must not survive');
  assert.ok(job.sanitizedPreview.includes('[PAYMENT]'), 'it must be replaced by a placeholder');
});

test('an ordinary number in a sentence is not treated as a price', () => {
  const text = 'The MVP will support up to 3 platforms and 2 teams.';
  const job = core.createTextJob({ text, protectedTerms: [], semanticSpans: [] });
  assert.equal(job.sanitizedPreview, text, 'an ordinary number must be left alone');
});

test('a name the caller protected keeps the caller label', () => {
  const text = 'Written by Justin Sheehan for Isaac VanCuren.';
  const job = core.createTextJob({
    text,
    protectedTerms: ['Justin Sheehan:AUTHOR', 'Isaac VanCuren:CLIENT'],
    semanticSpans: [],
  });
  assert.ok(job.sanitizedPreview.includes('[AUTHOR]'));
  assert.ok(job.sanitizedPreview.includes('[CLIENT]'));
});

test('the place list holds real place names and not common words', () => {
  assert.equal(isPlaceName('Indiana'), true);
  assert.equal(isPlaceName('Indianapolis'), true);
  assert.equal(isPlaceName('Week'), false);
  assert.equal(isPlaceName('Phase'), false);
});

test('the generic list holds common nouns and keeps real names out of it', () => {
  assert.equal(isGenericWord('week'), true);
  assert.equal(isGenericWord('phase'), true);
  assert.equal(isGenericWord('sales'), true);
  // These look like ordinary words but are surnames and a county.
  assert.equal(isGenericWord('Johnson'), false);
  assert.equal(isGenericWord('Marion'), false);
});

test('the model candidates exclude strings that are entirely generic', () => {
  const text = '### Quality Assurance: 3 Weeks\n- **Week 1:** Hold meetings.';
  const candidates = findModelCandidates(text);
  assert.ok(!candidates.some((candidate) => candidate.value === 'Quality Assurance'));
});

test('the independent pass finds a price that survived', () => {
  const scan = scanOutput('The total is $23,900 for the MVP.');
  assert.ok(scan.findings.some((finding) => finding.kind === 'MONEY'));
});

test('the independent pass finds a place that survived', () => {
  const scan = scanOutput('The MVP serves Marion County.');
  assert.ok(scan.findings.some((finding) => finding.kind === 'PLACE'));
});

test('the independent pass finds an email that survived', () => {
  const scan = scanOutput('Contact isaac@example.com for details.');
  assert.ok(scan.findings.some((finding) => finding.kind === 'EMAIL'));
});

test('the independent pass does not fire on a clean document', () => {
  const clean = [
    '# Proposal',
    '',
    'Written by [AUTHOR] for [CLIENT].',
    '',
    'The MVP serves real estate professionals in [COUNTY] and its surroundings.',
    '',
    '### Phase 1 | Discovery & Research: [TIMELINE] Weeks',
    '',
    '- **Week [TIMELINE]:** Hold initial discovery meetings.',
    '',
    'The total is $[PRICE] and hosting is $[PRICE].',
  ].join('\n');
  const scan = scanOutput(clean);
  assert.deepEqual(scan.findings, [], 'a clean document must not be blocked');
});

test('the independent pass allows a value the user deliberately kept', () => {
  const scan = scanOutput('Call 415-555-0100 today.', { keptValues: ['415-555-0100'] });
  assert.deepEqual(scan.findings, [], 'a kept value must not be blocked');
});

test('a name written in capitals is found, not treated as an acronym', () => {
  // "KARA HULL" and "TRINITY COMMUNICATIONS" are names in capitals. Only a
  // single all-caps word is an acronym, and the two are told apart by shape.
  const text = '> — KARA HULL, TRINITY COMMUNICATIONS';
  const candidates = findModelCandidates(text);
  assert.ok(candidates.some((candidate) => candidate.value === 'KARA HULL'));
  assert.ok(candidates.some((candidate) => candidate.value === 'TRINITY COMMUNICATIONS'));
});

test('a single all-caps word stays an acronym and is not offered to the model', () => {
  const text = 'The MVP is built on GIS and delivered as a SaaS app.';
  const candidates = findModelCandidates(text);
  assert.ok(!candidates.some((candidate) => candidate.value === 'MVP'));
  assert.ok(!candidates.some((candidate) => candidate.value === 'GIS'));
  assert.ok(!candidates.some((candidate) => candidate.value === 'SaaS'));
});

test('a lower-case phrase that names a set of places is found', () => {
  // "donut counties" is written in lower case, so it never becomes a
  // capitalised candidate, and it narrows the region as much as a state name.
  const text = 'The MVP serves Marion County and its surrounding donut counties.';
  const job = core.createTextJob({ text, protectedTerms: [], semanticSpans: [] });
  assert.ok(!job.sanitizedPreview.includes('donut'), 'the descriptor must not survive');
  assert.ok(job.sanitizedPreview.includes('counties'), 'the noun must survive');
});

test('a place is replaced at every place it appears', () => {
  // The document says "donut counties" five times. Matching it once and
  // leaving the other four is a leak.
  const text = [
    'It serves Marion County and its surrounding donut counties.',
    'It serves Marion County and its surrounding donut counties.',
    'It serves Marion County and its surrounding donut counties.',
  ].join('\n');
  const job = core.createTextJob({ text, protectedTerms: [], semanticSpans: [] });
  assert.ok(!job.sanitizedPreview.includes('donut'), 'every occurrence must go');
  assert.ok(!job.sanitizedPreview.includes('Marion'), 'every occurrence must go');
});

test('the independent pass reports a searchable quote as a warning, not a leak', () => {
  const scan = scanOutput('> "A genuine team, eager to take charge."');
  assert.deepEqual(scan.findings, [], 'a quote is not a leak');
  assert.ok(scan.warnings.some((warning) => warning.kind === 'SEARCHABLE_QUOTE'));
});
