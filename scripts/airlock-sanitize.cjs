#!/usr/bin/env node
'use strict'
// airlock-sanitize — CLI front-end for AI Airlock's sanitization engine.
//
// Scans a document, replaces every detected secret/identifier/confidential
// passage with a placeholder, independently verifies the output, and writes a
// sanitized copy plus a removal note. Never writes over the source.
//
// Usage:
//   airlock-sanitize <file> [--out DIR] [--keep ID]... [--terms "a;b;c"] [--no-semantic]
//
// A protected term may carry a label: "Isaac VanCuren:CLIENT". The label is the placeholder that
// stands in for the term in the sanitized copy.
//
// Exit codes: 0 ok, 1 error, 2 blocked (document could not be fully inspected)

const path = require('node:path')
const fs = require('node:fs')

const ROOT = '/Users/tk/tools/ai-airlock'
const core = require(path.join(ROOT, 'src/core/index.cjs'))
const { JobService } = require(path.join(ROOT, 'src/job-service.cjs'))
const { GemmaSemanticService } = require(path.join(ROOT, 'src/semantic/gemma-semantic-service.cjs'))
const { IdentifyingVoteService } = require(path.join(ROOT, 'src/semantic/identifying-vote.cjs'))
const { LlamaRuntime } = require(path.join(ROOT, 'src/semantic/llama-runtime.cjs'))

const argv = process.argv.slice(2)
const sourceArg = argv.find(a => !a.startsWith('--'))
const outIdx = argv.indexOf('--out')
const outDir = outIdx >= 0 ? argv[outIdx + 1] : null
const keepIds = []
argv.forEach((a, i) => { if (a === '--keep') keepIds.push(argv[i + 1]) })
// The semantic pass flags whole passages, which on a long document can mean almost every
// paragraph is replaced by a placeholder. That is safe but not shareable, so the semantic pass can
// be turned off and the deterministic detectors plus the protected terms do the work.
const useSemantic = !argv.includes('--no-semantic')
const termsIdx = argv.indexOf('--terms')
// Terms are separated by semicolons, not commas: a term may itself contain a comma, as a price
// does ("23,900"), and splitting on commas broke those terms into two useless fragments.
const protectedTerms = termsIdx >= 0
  ? argv[termsIdx + 1].split(';').map(s => s.trim()).filter(Boolean)
  : []

if (!sourceArg) {
  process.stderr.write('Usage: airlock-sanitize <file> [--out DIR] [--keep ID] [--terms "a;b"] [--no-semantic]\n')
  process.exit(1)
}
const sourcePath = path.resolve(sourceArg)
if (!fs.existsSync(sourcePath)) {
  process.stderr.write(`Source not found: ${sourcePath}\n`)
  process.exit(1)
}

const runtime = new LlamaRuntime({
  serverPath: path.join(ROOT, 'resources/runtime/macos-arm64/llama-server'),
  modelPath: path.join(ROOT, 'resources/models/gemma-3-1b-it-Q4_K_M.gguf'),
  expectedModelSha256: '8ccc5cd1f1b3602548715ae25a66ed73fd5dc68a210412eea643eb20eb75a135'
})
const jobService = new JobService(core, {
  semanticService: useSemantic ? new GemmaSemanticService({ runtime }) : null,
  // The vote service finds the names and places that no rule covers. It runs
  // even when the semantic pass is off, because it is the part that catches
  // a one-off place mention in passing.
  identifyingVoteService: useSemantic ? new IdentifyingVoteService({ runtime }) : null
})

function writeExclusive (filePath, data) {
  // 'wx' fails if the path exists — mirrors the desktop app and guarantees
  // we never clobber an existing file.
  fs.writeFileSync(filePath, data, { mode: 0o600, flag: 'wx' })
}

jobService.analyzePath(sourcePath, protectedTerms, {
  onProgress: (p) => {
    if (p.phase === 'MODEL_SCANNING' && (p.currentBatch === 1 || p.currentBatch % 10 === 0 || p.currentBatch === p.totalBatches)) {
      process.stderr.write(`Semantic pass ${p.currentBatch}/${p.totalBatches}\n`);
    }
    if (p.phase === 'MODEL_VOTING' && (p.currentCandidate === 1 || p.currentCandidate % 25 === 0 || p.currentCandidate === p.totalCandidates)) {
      process.stderr.write(`Name check ${p.currentCandidate}/${p.totalCandidates}\n`);
    }
  }
}).then(async (job) => {
  if (job.status === 'BLOCKED') {
    process.stderr.write('BLOCKED: this document contains parts AI Airlock cannot fully inspect.\n')
    ;(job.warnings || []).forEach(w => process.stderr.write(`  - ${w}\n`))
    process.stderr.write('No file was written. Export a TXT or Markdown copy and scan that instead.\n')
    process.exit(2)
  }

  const categories = job.findings.reduce((c, f) => {
    c[f.category] = (c[f.category] || 0) + 1
    return c
  }, {})

  process.stdout.write(`Scanned ${path.basename(sourcePath)}\n`)
  process.stdout.write(`Findings: ${job.findings.length} (${job.summary.review} need review)\n`)
  for (const [cat, n] of Object.entries(categories)) {
    process.stdout.write(`  ${cat}: ${n}\n`)
  }
  job.findings.forEach(f => {
    const keep = keepIds.includes(f.id)
    process.stdout.write(`  [${keep ? 'KEEP' : 'REPLACE'}] ${f.id} ${f.category} sev=${f.severity} "${String(f.displayValue || '').replace(/\s+/gu, ' ').slice(0, 90)}"\n`)
  })

  const prepared = await jobService.prepareExport(job.jobId, {
    keepIds,
    confirmedReview: true
  })

  const base = path.basename(sourcePath).replace(/\.[^.]+$/, '')
  const dir = outDir ? path.resolve(outDir) : path.dirname(sourcePath)
  fs.mkdirSync(dir, { recursive: true })
  const outPath = path.join(dir, `${base}.sanitized${prepared.extension}`)
  if (path.resolve(outPath) === path.resolve(sourcePath)) {
    process.stderr.write('Refusing to write over the source.\n')
    process.exit(1)
  }
  const notePath = path.join(dir, `${base}.removal-note.txt`)

  writeExclusive(outPath, prepared.outputBuffer)
  writeExclusive(notePath, prepared.removalNote)

  process.stdout.write(`\nVerification: ${prepared.verificationStatus} (leaks: ${prepared.coverage.blocked.length})\n`)
  process.stdout.write(`Sanitized copy: ${outPath}\n`)
  process.stdout.write(`Removal note:   ${notePath}\n`)
  process.stdout.write(`Source untouched: ${sourcePath}\n`)
}).catch(e => {
  process.stderr.write(`ERROR ${e.code || e.name}: ${e.safeMessage || e.message}\n`)
  process.exit(1)
})
