'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { GemmaSemanticService } = require('../src/semantic/gemma-semantic-service.cjs')

function delay (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function createFakeRuntime (events, { completeImpl } = {}) {
  return {
    ensureReady: async () => {
      events.push('ensureReady-start')
      await delay(10)
      events.push('ensureReady-end')
    },
    complete: completeImpl || (async () => {
      events.push('complete-start')
      await delay(15)
      events.push('complete-end')
      return {
        choices: [{ message: { content: JSON.stringify({ category: 'NONE', confidence: 'HIGH' }) } }]
      }
    }),
    stop: async () => {
      events.push('stop-start')
      await delay(10)
      events.push('stop-end')
    }
  }
}

function assertNoCompleteInterleave (events) {
  let openCompletes = 0
  for (const event of events) {
    if (event === 'complete-start') {
      openCompletes += 1
      assert.equal(openCompletes, 1, 'complete-start must not nest or interleave')
    } else if (event === 'complete-end') {
      assert.equal(openCompletes, 1, 'complete-end without matching open complete-start')
      openCompletes -= 1
    }
  }
  assert.equal(openCompletes, 0, 'every complete-start must have a complete-end')
}

test('concurrent detect() calls serialize: second scan waits for first stop', async () => {
  const events = []
  const runtime = createFakeRuntime(events)
  const service = new GemmaSemanticService({ runtime })

  const first = service.detect('First scan passage.')
  // Let the first scan begin runtime work before scheduling the second.
  await delay(5)
  const second = service.detect('Second scan passage.')

  const [firstResult, secondResult] = await Promise.all([first, second])

  assert.ok(Array.isArray(firstResult.spans))
  assert.ok(Array.isArray(secondResult.spans))
  assert.ok(firstResult.metadata)
  assert.ok(secondResult.metadata)

  const firstStopEnd = events.indexOf('stop-end')
  assert.ok(firstStopEnd >= 0, 'first scan must stop')

  // Second scan's first runtime event is ensureReady-start after the first stop settles.
  const secondEnsureReady = events.indexOf('ensureReady-start', firstStopEnd + 1)
  assert.ok(secondEnsureReady > firstStopEnd, 'second scan must not start runtime work before first stop')

  // Full sequence for two successful scans should be sequential blocks.
  const firstEnsureReady = events.indexOf('ensureReady-start')
  assert.ok(firstEnsureReady < firstStopEnd)
  assert.ok(secondEnsureReady > firstStopEnd)

  assertNoCompleteInterleave(events)

  // Exactly two ensureReady / stop cycles.
  assert.equal(events.filter((e) => e === 'ensureReady-start').length, 2)
  assert.equal(events.filter((e) => e === 'stop-end').length, 2)
})

test('rejected first detect does not poison the queue; second detect still runs', async () => {
  const events = []
  let ensureReadyCount = 0

  const runtime = {
    ensureReady: async () => {
      ensureReadyCount += 1
      events.push(`ensureReady-${ensureReadyCount}`)
      await delay(5)
    },
    complete: async () => {
      events.push('complete-throw')
      await delay(5)
      throw new Error('synthetic complete failure')
    },
    stop: async () => {
      events.push('stop')
      await delay(5)
    }
  }

  const service = new GemmaSemanticService({ runtime })

  const first = service.detect('Failing scan.')
  await delay(2)
  const second = service.detect('Recovery scan.')

  await assert.rejects(first, /synthetic complete failure/)
  // Second still executes and eventually settles (also fails because complete always throws,
  // but the important part is that it ran — ensureReady was called again).
  await assert.rejects(second, /synthetic complete failure/)

  assert.ok(ensureReadyCount >= 2, `expected at least 2 ensureReady calls, got ${ensureReadyCount}`)
  assert.ok(events.includes('ensureReady-1'))
  assert.ok(events.includes('ensureReady-2'))
  // First stop must complete before second ensureReady (serialization still holds on reject path).
  const firstStop = events.indexOf('stop')
  const secondEnsure = events.indexOf('ensureReady-2')
  assert.ok(firstStop >= 0 && secondEnsure > firstStop)
})
