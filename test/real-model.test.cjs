'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { LlamaRuntime } = require('../src/semantic/llama-runtime.cjs')
const { GemmaSemanticService } = require('../src/semantic/gemma-semantic-service.cjs')

const enabled = process.env.AIRLOCK_RUN_MODEL_TEST === '1'

test('bundled Gemma model detects synthetic semantic privacy cases', { skip: !enabled, timeout: 120_000 }, async () => {
  const fixturePath = path.join(__dirname, 'fixtures', 'semantic-cases.json')
  const cases = JSON.parse(fs.readFileSync(fixturePath, 'utf8'))
  const text = cases.map((item) => item.text).join('\n\n')
  const runtimePlatform = process.platform === 'darwin' ? 'macos-arm64' : `${process.platform}-${process.arch}`
  const binaryName = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'
  const runtime = new LlamaRuntime({
    serverPath: path.join(__dirname, '..', 'resources', 'runtime', runtimePlatform, binaryName),
    modelPath: path.join(__dirname, '..', 'resources', 'models', 'gemma-3-1b-it-Q4_K_M.gguf'),
    expectedModelSha256: '8ccc5cd1f1b3602548715ae25a66ed73fd5dc68a210412eea643eb20eb75a135'
  })
  const service = new GemmaSemanticService({ runtime })
  const result = await service.detect(text)
  const flaggedText = new Map(result.spans.map((span) => [text.slice(span.start, span.end), span.category]))

  for (const item of cases) {
    if (!item.sensitive) {
      assert.equal(flaggedText.has(item.text), false, `${item.id} should remain unflagged`)
      continue
    }
    assert.ok(flaggedText.has(item.text), `${item.id} should be flagged`)
    assert.ok(item.allowedCategories.includes(flaggedText.get(item.text)), `${item.id} category should be allowed`)
  }
})
