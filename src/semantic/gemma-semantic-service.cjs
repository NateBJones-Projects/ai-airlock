'use strict'

const { batchSegments, segmentText } = require('./segments.cjs')
const {
  CATEGORIES,
  CONFIDENCE_LEVELS,
  MODEL_NAME,
  POLICY_NAME,
  SYSTEM_PROMPT,
  buildResponseFormat,
  buildUserPrompt,
  decisionToSpan
} = require('./policy.cjs')
const { SemanticModelError } = require('./llama-runtime.cjs')

const MAX_SEMANTIC_CHARACTERS = 300_000

function responseContent (response) {
  const content = response?.choices?.[0]?.message?.content
  if (typeof content !== 'string' || content.trim().length === 0) {
    throw new SemanticModelError(
      'LOCAL_MODEL_INCOMPLETE',
      'The local model did not finish checking every section. Nothing was saved. Try the scan again.'
    )
  }
  return content
}

function validateDecision (content) {
  let parsed
  try {
    parsed = JSON.parse(content)
  } catch (error) {
    throw new SemanticModelError('LOCAL_MODEL_INCOMPLETE', 'The local model returned an incomplete section check.', error)
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
    !CATEGORIES.includes(parsed.category) || !CONFIDENCE_LEVELS.includes(parsed.confidence)) {
    throw new SemanticModelError('LOCAL_MODEL_INCOMPLETE', 'The local model returned an unsupported privacy decision.')
  }
  return parsed
}

class GemmaSemanticService {
  constructor (options = {}) {
    if (!options.runtime) throw new TypeError('GemmaSemanticService requires a local model runtime.')
    this.runtime = options.runtime
    this.maxCharacters = options.maxCharacters || MAX_SEMANTIC_CHARACTERS
    this.batchOptions = options.batchOptions || {}
    // Serialize detect() so concurrent scans never share the runtime mid-flight.
    // Chain on settled outcomes so a rejected scan does not poison the queue.
    this.#detectChain = Promise.resolve()
  }

  #detectChain

  async #classifySegment (segment) {
    let lastError = null
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await this.runtime.complete({
          temperature: 0,
          seed: 43110,
          cache_prompt: true,
          max_tokens: 96,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: buildUserPrompt(segment, attempt > 0) }
          ],
          response_format: buildResponseFormat()
        })
        return validateDecision(responseContent(response))
      } catch (error) {
        lastError = error
      }
    }

    if (lastError instanceof SemanticModelError) {
      throw new SemanticModelError(
        'LOCAL_MODEL_INCOMPLETE',
        'The local model could not produce a complete decision for every section. Nothing was saved. Try the scan again.',
        lastError
      )
    }
    throw lastError
  }

  async #detectUnlocked (text, options) {
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {}
    const segments = segmentText(text)
    const batches = batchSegments(segments, this.batchOptions)
    const spans = []
    onProgress({ phase: 'MODEL_PREPARING', segments: segments.length, batches: batches.length })

    try {
      await this.runtime.ensureReady({ onProgress })
      for (let index = 0; index < batches.length; index += 1) {
        const [segment] = batches[index]
        onProgress({
          phase: 'MODEL_SCANNING',
          completedBatches: index,
          totalBatches: batches.length,
          currentBatch: index + 1
        })
        const decision = await this.#classifySegment(segment)
        const span = decisionToSpan(segment, decision)
        if (span) spans.push(span)
      }
      onProgress({
        phase: 'MODEL_COMPLETE',
        completedBatches: batches.length,
        totalBatches: batches.length,
        flagged: spans.length
      })
    } finally {
      await this.runtime.stop()
    }

    return {
      spans,
      metadata: {
        model: MODEL_NAME,
        policy: POLICY_NAME,
        segments: segments.length,
        batches: batches.length,
        flagged: spans.length
      }
    }
  }

  async detect (text, options = {}) {
    if (typeof text !== 'string') throw new TypeError('Semantic detection requires a text string.')
    if (text.length > this.maxCharacters) {
      throw new SemanticModelError(
        'SEMANTIC_INPUT_TOO_LARGE',
        'This document is too long for a reliable local semantic scan. Split it into sections of about 300,000 characters or fewer.'
      )
    }

    // Promise-chain mutex: the next scan does not touch the runtime until this one
    // has fully settled (including finally-stop). Settled chain never rejects.
    const run = this.#detectChain.then(() => this.#detectUnlocked(text, options))
    this.#detectChain = run.then(() => undefined, () => undefined)
    return run
  }

  async stop () {
    await this.runtime.stop()
  }
}

module.exports = {
  GemmaSemanticService,
  MAX_SEMANTIC_CHARACTERS,
  responseContent,
  validateDecision
}
