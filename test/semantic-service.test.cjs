'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { GemmaSemanticService, validateDecision } = require('../src/semantic/gemma-semantic-service.cjs')
const { LlamaRuntime } = require('../src/semantic/llama-runtime.cjs')

function completion (decision) {
  return {
    choices: [{ message: { content: JSON.stringify(decision) } }]
  }
}

test('validateDecision accepts only the constrained privacy schema', () => {
  assert.deepEqual(
    validateDecision('{"category":"INTERNAL_STRATEGY","confidence":"HIGH"}'),
    { category: 'INTERNAL_STRATEGY', confidence: 'HIGH' }
  )
  assert.throws(() => validateDecision('{"category":"NONE"}'), /LOCAL_MODEL_INCOMPLETE/u)
  assert.throws(() => validateDecision('{"category":"MADE_UP","confidence":"HIGH"}'), /LOCAL_MODEL_INCOMPLETE/u)
})

test('semantic service walks every passage and maps model decisions to exact spans', async () => {
  const responses = [
    completion({ category: 'NONE', confidence: 'HIGH' }),
    completion({ category: 'INTERNAL_STRATEGY', confidence: 'MEDIUM' }),
    completion({ category: 'FINANCIAL_BUSINESS', confidence: 'HIGH' })
  ]
  const calls = []
  const runtime = {
    ensureReady: async () => {},
    complete: async (request) => {
      calls.push(request)
      return responses.shift()
    },
    stop: async () => {}
  }
  const text = 'Public advice.\n\nThe internal direction changed.\n\nOur private target is $10 million.'
  const service = new GemmaSemanticService({ runtime })
  const result = await service.detect(text)

  assert.equal(calls.length, 3)
  assert.equal(result.metadata.segments, 3)
  assert.equal(result.spans.length, 2)
  assert.equal(text.slice(result.spans[0].start, result.spans[0].end), 'The internal direction changed.')
  assert.equal(result.spans[0].category, 'INTERNAL_STRATEGY')
  assert.equal(result.spans[1].category, 'FINANCIAL_BUSINESS')
})

test('semantic service retries one malformed response and fails closed after two', async () => {
  let calls = 0
  const runtime = {
    ensureReady: async () => {},
    complete: async () => {
      calls += 1
      return { choices: [{ message: { content: '{"category":"NONE"}' } }] }
    },
    stop: async () => {}
  }
  const service = new GemmaSemanticService({ runtime })
  await assert.rejects(service.detect('One passage.'), (error) => error.code === 'LOCAL_MODEL_INCOMPLETE')
  assert.equal(calls, 2)
})

test('llama runtime turns an asynchronous spawn failure into a safe model error', async () => {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.exitCode = null
  child.kill = () => {}

  const runtime = new LlamaRuntime({
    serverPath: process.execPath,
    modelPath: __filename,
    startTimeoutMs: 500,
    spawn: () => {
      queueMicrotask(() => child.emit('error', new Error('synthetic spawn failure')))
      return child
    },
    fetch: async () => {
      throw new Error('not ready')
    }
  })

  await assert.rejects(
    runtime.ensureReady(),
    (error) => error.code === 'LOCAL_MODEL_START_FAILED' &&
      error.safeMessage.includes('could not start')
  )
})
