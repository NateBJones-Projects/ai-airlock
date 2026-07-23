'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { applyDecisions, createTextJob } = require('../src/core/text-engine.cjs')

test('structured secrets remain mandatory inside a reviewable semantic passage', () => {
  const text = 'Internal plan: contact boss@example.com before the private September launch.'
  const semanticSpans = [{
    start: 0,
    end: text.length,
    category: 'INTERNAL_STRATEGY',
    severity: 'HIGH',
    confidence: 0.9,
    reviewRequired: true,
    reason: 'Internal strategy.'
  }]
  const job = createTextJob({ text, semanticSpans })
  const email = job.findings.find((finding) => finding.category === 'EMAIL')
  const semantic = job.findings.filter((finding) => finding.category === 'INTERNAL_STRATEGY')

  assert.ok(email)
  assert.ok(semantic.length >= 1)
  const result = applyDecisions(job, {
    keepIds: semantic.map((finding) => finding.id),
    confirmedReview: true
  })
  assert.ok(!result.sanitizedText.includes('boss@example.com'))
  assert.ok(result.sanitizedText.includes('[EMAIL_01]'))
})
