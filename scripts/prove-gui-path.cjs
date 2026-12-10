#!/usr/bin/env node
'use strict'
/**
 * Prove that the app's own export path produces a clean, redacted document.
 *
 * This drives the app's real JobService -- the same object the GUI's IPC
 * handlers use -- and calls the same two methods the GUI buttons call:
 * analyzePath() to scan, prepareExport() to export. Nothing is reimplemented,
 * so a failure here is a failure in the GUI too.
 *
 * Usage:
 *   node scripts/prove-gui-path.cjs <document.md> "Term A:LABEL;Term B:LABEL"
 *   node scripts/prove-gui-path.cjs <document.md> "Term A:LABEL" --repo
 *
 * By default it tests the installed app, so the proof is about the code the
 * user actually runs. With --repo it tests this checkout instead, which needs
 * the bundled model and runtime in resources/ (gitignored, not shipped).
 *
 * Takes several minutes on a long document.
 */

const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { execFileSync } = require('node:child_process')

const USE_REPO = process.argv.includes('--repo')
const argv = process.argv.slice(2).filter(a => !a.startsWith('--'))
const SOURCE = path.resolve(argv[0] || '')
const TERMS = (argv[1] || '').split(';').map(s => s.trim()).filter(Boolean)

if (!SOURCE || !fs.existsSync(SOURCE)) {
  console.error('usage: node scripts/prove-gui-path.cjs <document> "Term A:LABEL;Term B:LABEL" [--repo]')
  process.exit(2)
}

const log = (...a) => console.log(...a)

function resolveTarget () {
  if (USE_REPO) {
    const repo = path.resolve(__dirname, '..')
    return {
      label: 'this checkout',
      codeDir: repo,
      serverPath: path.join(repo, 'resources/runtime/macos-arm64/llama-server'),
      modelPath: path.join(repo, 'resources/models/gemma-3-1b-it-Q4_K_M.gguf'),
    }
  }
  const app = '/Applications/AI Airlock.app/Contents/Resources'
  const bundle = path.join(os.tmpdir(), 'ai-airlock-proof-bundle')
  if (!fs.existsSync(path.join(bundle, 'src/core/index.cjs'))) {
    fs.rmSync(bundle, { recursive: true, force: true })
    fs.mkdirSync(bundle, { recursive: true })
    execFileSync('npx', ['--yes', 'asar', 'extract', path.join(app, 'app.asar'), bundle], { stdio: 'inherit' })
    log('(extracted the installed app bundle)')
  }
  return {
    label: 'the installed app',
    codeDir: bundle,
    serverPath: path.join(app, 'runtime/macos-arm64/llama-server'),
    modelPath: path.join(app, 'models/gemma-3-1b-it-Q4_K_M.gguf'),
  }
}

const MODEL_SHA256 = '8ccc5cd1f1b3602548715ae25a66ed73fd5dc68a210412eea643eb20eb75a135'

async function main () {
  const target = resolveTarget()

  if (!fs.existsSync(target.modelPath) || !fs.existsSync(target.serverPath)) {
    log('MISSING the model or the runtime at:')
    log('  model  :', target.modelPath)
    log('  runtime:', target.serverPath)
    log('Fetch them with scripts/fetch-bundled-assets.sh, or install the app.')
    process.exit(1)
  }

  const core = require(path.join(target.codeDir, 'src/core/index.cjs'))
  const { JobService } = require(path.join(target.codeDir, 'src/job-service.cjs'))
  const { GemmaSemanticService } = require(path.join(target.codeDir, 'src/semantic/gemma-semantic-service.cjs'))
  const { LlamaRuntime } = require(path.join(target.codeDir, 'src/semantic/llama-runtime.cjs'))

  const runtime = new LlamaRuntime({
    serverPath: target.serverPath,
    modelPath: target.modelPath,
    expectedModelSha256: MODEL_SHA256,
  })

  // Same construction the app's main.cjs uses.
  const jobService = new JobService(core, { semanticService: new GemmaSemanticService({ runtime }) })

  log("=== THE APP'S OWN JOB SERVICE (same object the GUI drives) ===")
  log('code under test :', target.label)
  log('analyzePath  -> the scan the GUI starts')
  log('prepareExport-> the export the GUI button triggers')
  log('')

  const job = await jobService.analyzePath(SOURCE, TERMS, {
    onProgress: (p) => {
      if (p.phase === 'MODEL_SCANNING' && (p.currentBatch === 1 || p.currentBatch % 20 === 0 || p.currentBatch === p.totalBatches)) {
        log(`  semantic pass ${p.currentBatch}/${p.totalBatches}`)
      }
    },
  })

  log('')
  log('=== SCAN RESULT (what the GUI shows the user) ===')
  log('status   :', job.status)
  log('findings :', job.findings.length)
  log('summary  :', JSON.stringify(job.summary))
  const cats = {}
  for (const f of job.findings) cats[f.category] = (cats[f.category] || 0) + 1
  log('by cat   :', JSON.stringify(cats))

  // This is what the GUI does when the user confirms the review.
  const prepared = await jobService.prepareExport(job.jobId, {
    keepIds: [],
    confirmedReview: true,
  })

  log('')
  log('=== EXPORT RESULT (what the GUI reports) ===')
  log('verificationStatus :', prepared.verificationStatus)
  log('blocked leaks      :', prepared.coverage.blocked.length)
  log('output written     :', prepared.outputBuffer ? prepared.outputBuffer.length + ' bytes' : 'NONE')
  log('extension          :', prepared.extension)
  log('removal note       :', prepared.removalNote ? 'present' : 'missing')
  log('')

  const text = prepared.outputBuffer.toString('utf8')
  const source = fs.readFileSync(SOURCE, 'utf8')

  log('=== DOES THE GUI-PATH EXPORT LEAK ANYTHING? ===')
  const probes = ['Isaac', 'VanCuren', 'Justin', 'Sheehan', 'Astra', 'David Johnson',
    'KARA HULL', 'TRINITY', '23,900', '100 /month', '25%', 'Marion', 'Hamilton',
    'Hancock', 'Hendricks', 'Boone', 'Shelby', 'Morgan', 'Indianapolis', 'donut']
  let leaks = 0
  for (const p of probes) {
    if (!source.includes(p)) continue
    const still = text.includes(p)
    if (still) leaks++
    log(`  ${p.padEnd(16)} ${still ? 'STILL THERE' : 'redacted'}`)
  }
  log('')
  log('TOTAL LEAKS IN GUI-PATH EXPORT:', leaks)
  log('VERDICT:', prepared.verificationStatus === 'PASSED' && leaks === 0
    ? 'PASS - the GUI path exports a clean, redacted document'
    : 'FAIL')

  try { await runtime.stop() } catch (e) { log('(stop:', e.message, ')') }
}

main().catch(e => {
  log('ERR', e.code || e.name, e.safeMessage || e.message)
  process.exit(1)
})
