const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const core = require(path.join(ROOT, 'src/core/index.cjs'))

/**
 * The local model flags whole segments, and the protected terms inside them are cut out first.
 * What is left over can be connective tissue: "by", ",", ".". Replacing one of those mangles the
 * sentence and breaks the final leak check, because the same character appears elsewhere in the
 * document, which blocks the whole export. These tests pin that behaviour down.
 */

const semanticSegment = 'Prepared for Isaac VanCuren by Justin Sheehan, Astra Applications.'

test('a leftover connector piece from a semantic span is dropped', () => {
  const text = semanticSegment
  const job = core.createTextJob({
    text,
    protectedTerms: ['Isaac VanCuren', 'Justin Sheehan', 'Astra Applications'],
    semanticSpans: [{ start: 0, end: text.length, category: 'INTERNAL_STRATEGY', severity: 'HIGH', confidence: 0.9, reviewRequired: true, reason: 'test' }]
  })
  const values = job.findings.map((finding) => finding.value)
  assert.ok(!values.includes('by'), 'the connector "by" must not become its own finding')
  assert.ok(!values.includes(','), 'a bare comma must not become its own finding')
  assert.ok(!values.includes('.'), 'a bare full stop must not become its own finding')
})

test('a real word inside a semantic span is still removed', () => {
  const text = 'The internal rollout plan for Q3 costs 40000 and covers onboarding.'
  const job = core.createTextJob({
    text,
    protectedTerms: [],
    semanticSpans: [{ start: 0, end: text.length, category: 'INTERNAL_STRATEGY', severity: 'HIGH', confidence: 0.9, reviewRequired: true, reason: 'test' }]
  })
  assert.ok(job.findings.length > 0, 'the segment must still be removed')
})

test('a removed value with no word in it is not treated as a leak', () => {
  const verification = core.verifySanitizedOutput('a, b, c.', [{ id: 'finding_001', value: ',' }])
  assert.equal(verification.ok, true, 'a bare comma must not block an otherwise clean export')
})

test('a removed value that genuinely leaks still fails verification', () => {
  const verification = core.verifySanitizedOutput('Isaac VanCuren wrote it.', [{ id: 'finding_001', value: 'Isaac VanCuren' }])
  assert.equal(verification.ok, false, 'a real value that survived must still fail')
})

test('a protected term with a label is replaced by that label', () => {
  const text = 'Prepared for Isaac VanCuren.'
  const job = core.createTextJob({ text, protectedTerms: ['Isaac VanCuren:CLIENT'], semanticSpans: [] })
  const finding = job.findings.find((candidate) => candidate.category === 'PROTECTED_TERM')
  assert.ok(finding, 'the protected term must be found')
  assert.equal(finding.placeholder, '[CLIENT]')
})

test('a protected term with no label keeps the numbered placeholder', () => {
  const text = 'Prepared for Isaac VanCuren.'
  const job = core.createTextJob({ text, protectedTerms: ['Isaac VanCuren'], semanticSpans: [] })
  const finding = job.findings.find((candidate) => candidate.category === 'PROTECTED_TERM')
  assert.ok(finding, 'the protected term must be found')
  assert.match(finding.placeholder, /^\[PROTECTED_TERM_\d+\]$/)
})

test('the deterministic pass alone can redact a document without the semantic model', () => {
  const source = 'Proposal for Isaac VanCuren.\n\nThe total is $23,900 for the MVP build.'
  const job = core.createTextJob({
    text: source,
    protectedTerms: ['Isaac VanCuren:CLIENT', '23,900:PRICE'],
    semanticSpans: []
  })
  const result = core.applyDecisions(job, { keepIds: [], confirmedReview: true })
  assert.ok(!result.sanitizedText.includes('Isaac VanCuren'), 'the client name must be gone')
  assert.ok(!result.sanitizedText.includes('23,900'), 'the price must be gone')
  assert.ok(result.sanitizedText.includes('[CLIENT]'), 'the label must be readable')
  assert.ok(result.sanitizedText.includes('[PRICE]'), 'the price label must be readable')
  assert.ok(result.sanitizedText.includes('The total is'), 'the rest of the text must survive')
})

test('a connector-only piece is dropped rather than replaced', () => {
  const text = 'The rollout covers onboarding, and training for the team.'
  const job = core.createTextJob({
    text,
    protectedTerms: [],
    semanticSpans: [{ start: 0, end: text.length, category: 'INTERNAL_STRATEGY', severity: 'HIGH', confidence: 0.9, reviewRequired: true, reason: 'test' }]
  })
  const values = job.findings.map((finding) => finding.value)
  assert.ok(!values.includes(', and'), 'a connector fragment must not become its own finding')
})

test('a value that occurred twice in the source and was removed twice is not a leak', () => {
  const source = '## PHASE 1 | DISCOVERY\n\n- PHASE 1 | DISCOVERY\n\nbody'
  const job = core.createTextJob({
    text: source,
    protectedTerms: [],
    semanticSpans: [{ start: 0, end: 19, category: 'INTERNAL_STRATEGY', severity: 'HIGH', confidence: 0.9, reviewRequired: true, reason: 'test' }]
  })
  const result = core.applyDecisions(job, { keepIds: [], confirmedReview: true })
  const removed = result.removedFindings.map((f) => ({ id: f.id, value: f.value }))
  const withSource = core.verifySanitizedOutput({ output: result.sanitizedText, removed, sourceText: source }, removed)
  assert.equal(withSource.ok, true, 'both copies were removed, so the value is not a leak')
})

test('a value that genuinely survives is still a leak', () => {
  const source = 'secret value here and secret value there'
  const output = 'secret value here and secret value there'
  const verification = core.verifySanitizedOutput({ output, removed: [{ id: 'finding_001', value: 'secret value' }], sourceText: source }, [{ id: 'finding_001', value: 'secret value' }])
  assert.equal(verification.ok, false, 'a value that is still present must fail')
})

test('a protected term matches across different spacing', () => {
  const text = 'Hosting is $100 /month and the total is $23,900.'
  const job = core.createTextJob({ text, protectedTerms: ['100/month:PRICE', '23,900:PRICE'], semanticSpans: [] })
  const values = job.findings.map((finding) => finding.value)
  assert.ok(values.includes('100 /month'), 'the spaced form must be matched and replaced')
  assert.ok(values.includes('23,900'), 'a price with a comma must be matched as one term')
  const result = core.applyDecisions(job, { keepIds: [], confirmedReview: true })
  const verification = core.verifySanitizedOutput(result.sanitizedText, result.removedFindings.map((f) => ({ id: f.id, value: f.value })))
  assert.equal(verification.ok, true, 'the replaced terms must not still be found in the output')
})

test('a term that contains a colon is not split into a label', () => {
  const text = 'Ratio 3:1 applies.'
  const job = core.createTextJob({ text, protectedTerms: ['Ratio 3:1'], semanticSpans: [] })
  const finding = job.findings.find((candidate) => candidate.category === 'PROTECTED_TERM')
  assert.ok(finding, 'the term must still match as written')
  assert.equal(finding.value, 'Ratio 3:1', 'the whole term must be matched, not just the part before the colon')
  assert.match(finding.placeholder, /^\[PROTECTED_TERM_\d+\]$/, 'the trailing "1" must not be taken as a label')
})
