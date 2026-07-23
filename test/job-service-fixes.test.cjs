'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const core = require('../src/core/index.cjs')
const { JobService } = require('../src/job-service.cjs')

const TWIN_PHONE_TEXT =
  'Call me at 555-201-3344 today. Backup line: 555-201-3344 after hours.'

function stubSemanticService (tracker) {
  return {
    detect: async () => {
      if (tracker) tracker.calls += 1
      return {
        spans: [],
        metadata: {
          model: 'stub-model',
          policy: 'generic-strict-v2',
          segments: 1,
          batches: 1,
          flagged: 0
        }
      }
    }
  }
}

test('duplicate-value keep-one export succeeds; output keeps raw twin and placeholder; receipt counts both', async () => {
  const service = new JobService(core, { semanticService: null })
  const job = await service.analyzeText(TWIN_PHONE_TEXT, [])
  const phones = job.findings.filter((finding) => finding.category === 'PHONE')
  assert.equal(phones.length, 2)
  assert.equal(phones[0].displayValue, phones[1].displayValue)

  const exported = await service.prepareExport(job.jobId, {
    keepIds: [phones[0].id],
    confirmedReview: true
  })

  assert.equal(exported.status, 'SANITIZED')
  assert.equal(exported.verificationStatus, 'PASSED')

  const output = exported.outputBuffer.toString('utf8')
  assert.ok(output.includes('555-201-3344'), 'kept raw phone value remains in output')
  assert.ok(
    output.includes(phones[1].placeholder) || /\[PHONE_\d+\]/.test(output),
    'replaced twin becomes a placeholder'
  )
  assert.equal(exported.receipt.actions.replaced, 1)
  assert.equal(exported.receipt.actions.explicitlyKept, 1)
})

test('a removed value that genuinely leaks still fails verification', async () => {
  const leakingCore = {
    ...core,
    applyDecisions (job, decisions) {
      const result = core.applyDecisions(job, decisions)
      if (Array.isArray(result.removedFindings) && result.removedFindings.length > 0) {
        const leaked = result.removedFindings[0].value
        result.sanitizedText = `${result.sanitizedText} LEAK:${leaked}`
        result.sanitizedPreview = result.sanitizedText
      }
      return result
    }
  }

  const service = new JobService(leakingCore, { semanticService: null })
  const job = await service.analyzeText('Reach me at 555-201-3344 please.', [])
  const phones = job.findings.filter((finding) => finding.category === 'PHONE')
  assert.ok(phones.length >= 1)

  await assert.rejects(
    () => service.prepareExport(job.jobId, {
      keepIds: [],
      confirmedReview: true
    }),
    (error) => {
      assert.equal(error.code, 'OUTPUT_VERIFY_FAILED')
      assert.match(error.safeMessage || error.message, /Removed content reappeared/i)
      return true
    }
  )
})

test('33 protected terms are rejected with PROTECTED_TERMS_LIMIT before semantic detect runs', async () => {
  const tracker = { calls: 0 }
  const service = new JobService(core, { semanticService: stubSemanticService(tracker) })
  const terms = Array.from({ length: 33 }, (_, index) => `term-${index}`)

  await assert.rejects(
    () => service.analyzeText('Scan this after term validation fails.', terms),
    (error) => {
      assert.equal(error.code, 'PROTECTED_TERMS_LIMIT')
      return true
    }
  )
  assert.equal(tracker.calls, 0, 'semanticService.detect must not run for invalid term lists')
})

test('161-character protected term is rejected with PROTECTED_TERM_TOO_LONG before semantic detect runs', async () => {
  const tracker = { calls: 0 }
  const service = new JobService(core, { semanticService: stubSemanticService(tracker) })
  const terms = ['a'.repeat(161)]

  await assert.rejects(
    () => service.analyzeText('Scan this after term validation fails.', terms),
    (error) => {
      assert.equal(error.code, 'PROTECTED_TERM_TOO_LONG')
      return true
    }
  )
  assert.equal(tracker.calls, 0, 'semanticService.detect must not run for overlong terms')
})

test('valid scan with stub semantic service still completes', async () => {
  const tracker = { calls: 0 }
  const service = new JobService(core, {
    semanticService: stubSemanticService(tracker),
    randomUUID: () => 'valid-scan-job'
  })
  const job = await service.analyzeText('Public intro with no sensitive material.', ['project-codename'])

  assert.equal(job.jobId, 'valid-scan-job')
  assert.equal(tracker.calls, 1)
  assert.ok(job.semantic)
  assert.equal(job.semantic.model, 'stub-model')
  assert.equal(job.status, 'READY_FOR_VERIFICATION')
})
