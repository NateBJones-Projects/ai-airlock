'use strict'

const path = require('node:path')
const core = require('../src/core/index.cjs')
const { JobService } = require('../src/job-service.cjs')
const { GemmaSemanticService } = require('../src/semantic/gemma-semantic-service.cjs')
const { LlamaRuntime } = require('../src/semantic/llama-runtime.cjs')

const filePath = process.argv[2]
const showSamples = process.argv.includes('--samples')

if (!filePath || !path.isAbsolute(filePath)) {
  process.stderr.write('Usage: node scripts/evaluate-file.cjs /absolute/path/to/file.txt [--samples]\n')
  process.exit(1)
}

const root = path.join(__dirname, '..')
const runtimePlatform = process.platform === 'darwin' ? 'macos-arm64' : `${process.platform}-${process.arch}`
const binaryName = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'
const runtime = new LlamaRuntime({
  serverPath: path.join(root, 'resources', 'runtime', runtimePlatform, binaryName),
  modelPath: path.join(root, 'resources', 'models', 'gemma-3-1b-it-Q4_K_M.gguf'),
  expectedModelSha256: '8ccc5cd1f1b3602548715ae25a66ed73fd5dc68a210412eea643eb20eb75a135'
})
const semanticService = new GemmaSemanticService({ runtime })
const jobService = new JobService(core, { semanticService })

const startedAt = Date.now()
jobService.analyzePath(filePath, [], {
  onProgress: (progress) => {
    if (progress.phase === 'MODEL_SCANNING' && (
      progress.currentBatch === 1 || progress.currentBatch % 10 === 0 || progress.currentBatch === progress.totalBatches
    )) {
      process.stderr.write(`Local semantic pass ${progress.currentBatch}/${progress.totalBatches}\n`)
    }
  }
}).then((job) => {
  const categories = job.findings.reduce((counts, finding) => {
    counts[finding.category] = (counts[finding.category] || 0) + 1
    return counts
  }, {})
  const result = {
    file: path.basename(filePath),
    durationSeconds: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
    semantic: job.semantic,
    findings: job.findings.length,
    reviewRequired: job.summary.review,
    categories
  }
  if (showSamples) {
    result.samples = job.findings.slice(0, 20).map((finding) => ({
      category: finding.category,
      text: finding.displayValue.replace(/\s+/gu, ' ').slice(0, 220)
    }))
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}).catch((error) => {
  process.stderr.write(`${error.code || error.name}: ${error.safeMessage || error.message}\n`)
  process.exitCode = 1
})
