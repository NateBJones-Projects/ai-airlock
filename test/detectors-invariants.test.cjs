'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { applyDecisions, createTextJob } = require('../src/core/text-engine.cjs')

test('email inside a confidential-marked line stays non-keepable with keepable remainders', () => {
  const text = 'This is confidential: contact jane.doe@acme.com about the term sheet.'
  const job = createTextJob({ text })

  const email = job.findings.find((finding) => finding.category === 'EMAIL')
  assert.ok(email, 'expected an EMAIL finding')
  assert.equal(email.reviewRequired, false)
  assert.equal(email.value, 'jane.doe@acme.com')

  const confidential = job.findings.filter((finding) => finding.category === 'CONFIDENTIAL_PASSAGE')
  assert.ok(confidential.length >= 1, 'expected confidential remainder finding(s)')
  assert.ok(confidential.every((finding) => finding.reviewRequired === true))
  assert.ok(
    confidential.every((finding) => !finding.value.includes('jane.doe@acme.com')),
    'confidential remainders must not contain the email',
  )

  // Sorted, non-overlapping, exact slices (validateFindings contract).
  let previousEnd = 0
  for (const finding of job.findings) {
    assert.ok(finding.start >= previousEnd)
    assert.equal(text.slice(finding.start, finding.end), finding.value)
    previousEnd = finding.end
  }

  const keepableIds = job.findings
    .filter((finding) => finding.reviewRequired === true)
    .map((finding) => finding.id)
  const result = applyDecisions(job, {
    keepIds: keepableIds,
    confirmedReview: true,
  })
  assert.ok(!result.sanitizedText.includes('jane.doe@acme.com'))
  assert.ok(result.sanitizedText.includes('[EMAIL_01]'))
})

test('protected term inside a confidential line stays non-keepable', () => {
  const text = 'Confidential: Project Bluebird pricing strategy is changing.'
  const job = createTextJob({ text, protectedTerms: ['Project Bluebird'] })

  const term = job.findings.find((finding) => finding.category === 'PROTECTED_TERM')
  assert.ok(term, 'expected a PROTECTED_TERM finding')
  assert.equal(term.reviewRequired, false)
  assert.equal(term.value, 'Project Bluebird')

  const confidential = job.findings.filter((finding) => finding.category === 'CONFIDENTIAL_PASSAGE')
  assert.ok(confidential.length >= 1)
  assert.ok(confidential.every((finding) => finding.reviewRequired === true))
  assert.ok(
    confidential.every((finding) => !finding.value.includes('Project Bluebird')),
    'confidential remainders must not contain the protected term',
  )

  const result = applyDecisions(job, {
    keepIds: confidential.map((finding) => finding.id),
    confirmedReview: true,
  })
  assert.ok(!result.sanitizedText.includes('Project Bluebird'))
  assert.ok(result.sanitizedText.includes('[PROTECTED_TERM_01]'))
})

test('API key inside a confidential line stays CRITICAL and cannot be kept', () => {
  const apiKey = 'sk-abcdefghijklmnopqrstuvwxyz012345'
  const text = `Confidential: rotate ${apiKey} before the board deck ships.`
  const job = createTextJob({ text })

  const keyFinding = job.findings.find((finding) => finding.category === 'API_KEY')
  assert.ok(keyFinding, 'expected an API_KEY finding')
  assert.equal(keyFinding.severity, 'CRITICAL')
  assert.equal(keyFinding.reviewRequired, false)
  assert.equal(keyFinding.value, apiKey)

  const confidential = job.findings.filter((finding) => finding.category === 'CONFIDENTIAL_PASSAGE')
  assert.ok(confidential.length >= 1)
  assert.ok(confidential.every((finding) => !finding.value.includes(apiKey)))

  assert.throws(
    () => applyDecisions(job, { keepIds: [keyFinding.id], confirmedReview: true }),
    (error) => error instanceof RangeError && /Critical findings cannot be kept/i.test(error.message),
  )

  const result = applyDecisions(job, {
    keepIds: confidential.map((finding) => finding.id),
    confirmedReview: true,
  })
  assert.ok(!result.sanitizedText.includes(apiKey))
  assert.ok(result.sanitizedText.includes('[API_KEY_01]'))
})

test('plain confidential line with no structured identifiers remains a single keepable finding', () => {
  const text = 'This section is confidential and for internal use only.'
  const job = createTextJob({ text })

  assert.equal(job.findings.length, 1)
  const finding = job.findings[0]
  assert.equal(finding.category, 'CONFIDENTIAL_PASSAGE')
  assert.equal(finding.reviewRequired, true)
  assert.equal(finding.value, text)

  const result = applyDecisions(job, {
    keepIds: [finding.id],
    confirmedReview: true,
  })
  assert.equal(result.sanitizedText, text)
})

test('duplicate phone numbers still yield two reviewable PHONE findings', () => {
  const text = 'Call 415-555-0100 or backup 415-555-0199 about scheduling.'
  const job = createTextJob({ text })

  const phones = job.findings.filter((finding) => finding.category === 'PHONE')
  assert.equal(phones.length, 2)
  assert.ok(phones.every((finding) => finding.reviewRequired === true))
  assert.deepEqual(
    phones.map((finding) => finding.value).sort(),
    ['415-555-0100', '415-555-0199'],
  )
})
