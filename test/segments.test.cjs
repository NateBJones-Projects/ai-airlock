'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { batchSegments, segmentText } = require('../src/semantic/segments.cjs')

test('segmentText preserves exact source coordinates', () => {
  const text = 'Public opening.\n\nInternal plan for September.\n\nFinal paragraph.'
  const segments = segmentText(text)
  assert.equal(segments.length, 3)
  for (const segment of segments) {
    assert.equal(text.slice(segment.start, segment.end), segment.text)
  }
  assert.deepEqual(segments.map((segment) => segment.id), ['S00001', 'S00002', 'S00003'])
})

test('transcript turns are coalesced into bounded review passages', () => {
  const turns = Array.from({ length: 12 }, (_, index) => (
    `14:30:${String(index).padStart(2, '0')} --> 14:30:${String(index + 1).padStart(2, '0')}\nSpeaker ${index % 2}: ${'detail '.repeat(24)}`
  )).join('\n\n')
  const segments = segmentText(turns)
  assert.ok(segments.length < 12)
  assert.ok(segments.every((segment) => segment.text.length <= 900))
  assert.equal(segments.map((segment) => segment.text).join('\n\n').replace(/\s+/gu, ' ').trim(), turns.replace(/\s+/gu, ' ').trim())
})

test('semantic batches contain one passage so a small model cannot omit siblings', () => {
  const segments = segmentText('One.\n\nTwo.\n\nThree.')
  const batches = batchSegments(segments)
  assert.equal(batches.length, 3)
  assert.ok(batches.every((batch) => batch.length === 1))
})
