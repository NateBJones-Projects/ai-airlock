'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const core = require('../src/core/index.cjs')
const { JobService } = require('../src/job-service.cjs')

test('JobService includes semantic findings and coverage in the existing review workflow', async () => {
  const text = 'Public intro.\n\nA private product decision.'
  const semanticService = {
    detect: async () => ({
      spans: [{
        start: text.indexOf('A private'),
        end: text.length,
        category: 'INTERNAL_STRATEGY',
        severity: 'HIGH',
        confidence: 0.9,
        reviewRequired: true,
        reason: 'Internal strategy.'
      }],
      metadata: {
        model: 'Gemma 3 1B IT Q4_K_M',
        policy: 'generic-strict-v2',
        segments: 2,
        batches: 2,
        flagged: 1
      }
    })
  }
  const service = new JobService(core, {
    semanticService,
    randomUUID: () => 'test-job'
  })
  const job = await service.analyzeText(text, [])

  assert.equal(job.jobId, 'test-job')
  assert.equal(job.policy, 'generic-strict-v2')
  assert.equal(job.semantic.flagged, 1)
  assert.ok(job.coverage.inspected.includes('SEMANTIC_CONTENT'))
  assert.equal(job.findings[0].category, 'INTERNAL_STRATEGY')
  assert.equal(job.findings[0].reviewRequired, true)
})
