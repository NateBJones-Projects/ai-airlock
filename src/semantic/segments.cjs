'use strict'

const DEFAULT_MAX_SEGMENT_CHARACTERS = 900
const DEFAULT_MAX_BATCH_CHARACTERS = 8000
const DEFAULT_MAX_BATCH_SEGMENTS = 1

function trimRange (text, start, end) {
  let safeStart = start
  let safeEnd = end
  while (safeStart < safeEnd && /\s/u.test(text[safeStart])) safeStart += 1
  while (safeEnd > safeStart && /\s/u.test(text[safeEnd - 1])) safeEnd -= 1
  return { start: safeStart, end: safeEnd }
}

function paragraphRanges (text) {
  const ranges = []
  const separator = /(?:\r\n|\r|\n)[\t ]*(?:(?:\r\n|\r|\n)[\t ]*)+/gu
  let cursor = 0

  for (const match of text.matchAll(separator)) {
    const range = trimRange(text, cursor, match.index)
    if (range.end > range.start) ranges.push(range)
    cursor = match.index + match[0].length
  }

  const tail = trimRange(text, cursor, text.length)
  if (tail.end > tail.start) ranges.push(tail)
  return ranges
}

function transcriptSpeaker (text, range) {
  const match = text.slice(range.start, range.end).match(
    /^\d{1,2}:\d{2}:\d{2}\s+-->\s+\d{1,2}:\d{2}:\d{2}\s*(?:\r\n|\r|\n)([^:\r\n]{1,80}):/u
  )
  return match?.[1]?.trim() || null
}

function coalesceTranscriptRanges (text, ranges, maxCharacters) {
  const output = []
  let current = null
  let currentIsTranscript = false

  for (const range of ranges) {
    const speaker = transcriptSpeaker(text, range)
    const canJoin = current && currentIsTranscript && speaker && range.end - current.start <= maxCharacters
    if (canJoin) {
      current.end = range.end
      continue
    }
    if (current) output.push(current)
    current = { ...range }
    currentIsTranscript = Boolean(speaker)
  }
  if (current) output.push(current)
  return output
}

function hardSplitRange (text, range, maxCharacters) {
  const ranges = []
  let cursor = range.start

  while (range.end - cursor > maxCharacters) {
    const idealEnd = cursor + maxCharacters
    const minimumEnd = cursor + Math.floor(maxCharacters * 0.6)
    let splitAt = idealEnd

    for (let index = idealEnd; index > minimumEnd; index -= 1) {
      if (/\s/u.test(text[index])) {
        splitAt = index
        break
      }
    }

    const piece = trimRange(text, cursor, splitAt)
    if (piece.end > piece.start) ranges.push(piece)
    cursor = splitAt
    while (cursor < range.end && /\s/u.test(text[cursor])) cursor += 1
  }

  const tail = trimRange(text, cursor, range.end)
  if (tail.end > tail.start) ranges.push(tail)
  return ranges
}

function sentenceRanges (text, range) {
  const source = text.slice(range.start, range.end)
  if (typeof Intl?.Segmenter !== 'function') return [range]

  const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' })
  const ranges = []
  for (const sentence of segmenter.segment(source)) {
    const sentenceStart = range.start + sentence.index
    const sentenceRange = trimRange(text, sentenceStart, sentenceStart + sentence.segment.length)
    if (sentenceRange.end > sentenceRange.start) ranges.push(sentenceRange)
  }
  return ranges.length > 0 ? ranges : [range]
}

function splitLongRange (text, range, maxCharacters) {
  const sentences = sentenceRanges(text, range)
    .flatMap((sentence) => sentence.end - sentence.start > maxCharacters
      ? hardSplitRange(text, sentence, maxCharacters)
      : [sentence])

  const packed = []
  let current = null
  for (const sentence of sentences) {
    if (!current) {
      current = { ...sentence }
      continue
    }
    if (sentence.end - current.start <= maxCharacters) {
      current.end = sentence.end
      continue
    }
    packed.push(current)
    current = { ...sentence }
  }
  if (current) packed.push(current)
  return packed
}

function segmentText (text, options = {}) {
  if (typeof text !== 'string') throw new TypeError('segmentText requires a string.')
  const maxCharacters = Number.isSafeInteger(options.maxCharacters) && options.maxCharacters >= 200
    ? options.maxCharacters
    : DEFAULT_MAX_SEGMENT_CHARACTERS

  const logicalRanges = coalesceTranscriptRanges(text, paragraphRanges(text), maxCharacters)
  const ranges = logicalRanges.flatMap((range) => (
    range.end - range.start > maxCharacters
      ? splitLongRange(text, range, maxCharacters)
      : [range]
  ))

  return ranges.map((range, index) => ({
    id: `S${String(index + 1).padStart(5, '0')}`,
    start: range.start,
    end: range.end,
    text: text.slice(range.start, range.end)
  }))
}

function batchSegments (segments, options = {}) {
  if (!Array.isArray(segments)) throw new TypeError('batchSegments requires an array.')
  const maxCharacters = Number.isSafeInteger(options.maxCharacters) && options.maxCharacters >= 1000
    ? options.maxCharacters
    : DEFAULT_MAX_BATCH_CHARACTERS
  const maxSegments = Number.isSafeInteger(options.maxSegments) && options.maxSegments >= 1
    ? options.maxSegments
    : DEFAULT_MAX_BATCH_SEGMENTS

  const batches = []
  let current = []
  let currentCharacters = 0

  for (const segment of segments) {
    const segmentCharacters = segment.text.length + segment.id.length + 24
    const wouldOverflow = current.length > 0 && (
      current.length >= maxSegments || currentCharacters + segmentCharacters > maxCharacters
    )
    if (wouldOverflow) {
      batches.push(current)
      current = []
      currentCharacters = 0
    }
    current.push(segment)
    currentCharacters += segmentCharacters
  }

  if (current.length > 0) batches.push(current)
  return batches
}

module.exports = {
  DEFAULT_MAX_BATCH_CHARACTERS,
  DEFAULT_MAX_BATCH_SEGMENTS,
  DEFAULT_MAX_SEGMENT_CHARACTERS,
  batchSegments,
  segmentText
}
