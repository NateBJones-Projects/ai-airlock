#!/usr/bin/env node
'use strict'
/**
 * Prove that the local model did the redaction, and that it ran locally.
 *
 * Two things are shown, because either alone is weak:
 *
 *   1. The model was actually reached. Its raw completions are printed
 *      verbatim and the socket it listened on is shown to be loopback-only.
 *   2. The model changed the outcome. The same document is scanned with the
 *      model off, so the difference in findings and in sanitized length is
 *      attributable to the model and not to the deterministic rules.
 *
 * This drives the app's own modules. It does not reimplement the detector.
 *
 * Usage:
 *   node scripts/prove-local-model.cjs <document.md> "Term A:LABEL;Term B:LABEL"
 *   node scripts/prove-local-model.cjs <document.md> "Term A:LABEL" --repo
 *
 * By default it tests the installed app (/Applications/AI Airlock.app), so the
 * proof is about the code the user actually runs. With --repo it tests this
 * checkout instead, which needs the bundled model and runtime to have been
 * fetched into resources/ (they are gitignored and not shipped).
 *
 * Takes several minutes on a long document: the model scans in batches and
 * loads the model on the first run.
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
  console.error('usage: node scripts/prove-local-model.cjs <document> "Term A:LABEL;Term B:LABEL" [--repo]')
  process.exit(2)
}

const log = (...a) => console.log(...a)

/** Where the code under test lives, and where its model + runtime live. */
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
  const { GemmaSemanticService } = require(path.join(target.codeDir, 'src/semantic/gemma-semantic-service.cjs'))
  const { LlamaRuntime } = require(path.join(target.codeDir, 'src/semantic/llama-runtime.cjs'))

  const text = fs.readFileSync(SOURCE, 'utf8')

  const runtime = new LlamaRuntime({
    serverPath: target.serverPath,
    modelPath: target.modelPath,
    expectedModelSha256: MODEL_SHA256,
  })

  const rawCompletions = []
  const originalComplete = runtime.complete.bind(runtime)
  runtime.complete = async (options) => {
    const result = await originalComplete(options)
    const choice = result && result.choices && result.choices[0]
    const text = choice && choice.message ? choice.message.content : ''
    rawCompletions.push({ prompt: options.messages, raw: text })
    return result
  }

  const semantic = new GemmaSemanticService({ runtime })

  log('=== 1. THE LOCAL MODEL, RUNNING LOCALLY ===')
  log('code under test :', target.label)
  log('model           :', path.basename(target.modelPath))
  log('runtime         :', path.basename(target.serverPath))
  log('document        :', path.basename(SOURCE), `(${text.length} chars)`)
  log('')

  // Probe the live socket while the model is actually running.
  let probed = false
  let liveEndpoint = null
  const probe = setInterval(() => {
    if (probed || !runtime.endpoint) return
    probed = true
    const endpoint = runtime.endpoint
    liveEndpoint = endpoint
    const host = new URL(endpoint).hostname
    log('endpoint        :', endpoint)
    log('HOST            :', host)
    log('IS LOOPBACK ONLY:', host === '127.0.0.1' || host === '::1' ? 'YES' : 'NO -- NOT LOCAL')
    try {
      const lsof = execFileSync('/usr/sbin/lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-a', '-p',
        String(runtime.child.pid)], { encoding: 'utf8' })
      log('--- listening socket for llama-server pid ' + runtime.child.pid + ' ---')
      log(lsof.trim())
      log('BOUND TO LOOPBACK ONLY:',
        /127\.0\.0\.1/.test(lsof) && !/0\.0\.0\.0/.test(lsof) ? 'YES' : 'CHECK')
    } catch (e) {
      log('(lsof probe unavailable:', e.code || e.message, ')')
    }
    try {
      const health = execFileSync('/usr/bin/curl', ['-s', '--max-time', '5',
        endpoint + '/health'], { encoding: 'utf8' })
      log('GET /health ->', health.trim())
    } catch (e) {
      log('(health check failed:', e.message, ')')
    }
    log('')
  }, 1500)

  const started = Date.now()
  const semanticResult = await semantic.detect(text, {})
  const elapsed = ((Date.now() - started) / 1000).toFixed(1)
  clearInterval(probe)
  if (!probed) log('(probe did not fire)')

  log('model spans found :', semanticResult.spans.length)
  log('elapsed           :', elapsed + 's')
  log('')
  log('first 12 spans the MODEL produced (start, end, category, severity):')
  for (const s of semanticResult.spans.slice(0, 12)) {
    const preview = String(text.slice(s.start, s.end)).replace(/\s+/g, ' ').slice(0, 70)
    log(`  [${s.start},${s.end}] ${s.category} ${s.severity}`)
    log(`      "${preview}"`)
  }

  log('')
  log('--- RAW MODEL OUTPUT (verbatim, first 6 completions) ---')
  for (const c of rawCompletions.slice(0, 6)) {
    log('  PROMPT >>>')
    log('    ' + String(c.prompt).replace(/\s+/g, ' ').slice(0, 300))
    log('  MODEL >>>')
    log('    ' + String(c.raw).replace(/\s+/g, ' ').slice(0, 500))
    log('')
  }
  log('total model completions:', rawCompletions.length)

  log('')
  log('=== 3. REDACTION DRIVEN BY THE MODEL SPANS ===')
  const job = core.createTextJob({
    text,
    protectedTerms: TERMS,
    semanticSpans: semanticResult.spans,
  })
  log('total findings :', job.findings.length)
  const byCat = {}
  for (const f of job.findings) byCat[f.category] = (byCat[f.category] || 0) + 1
  log('by category    :', JSON.stringify(byCat))

  const result = core.applyDecisions(job, { keepIds: [], confirmedReview: true })
  const removed = result.removedFindings.map(f => ({ id: f.id, value: f.value }))
  const verification = core.verifySanitizedOutput(
    { output: result.sanitizedText, removed, sourceText: text },
    removed
  )
  log('verification   :', verification.ok ? 'PASSED' : 'FAILED', 'leaks=' + JSON.stringify(verification.leaks))

  log('')
  log('=== 4. CONTROL: SAME DOC WITH THE MODEL SWITCHED OFF ===')
  const jobNoModel = core.createTextJob({ text, protectedTerms: TERMS, semanticSpans: [] })
  const resultNoModel = core.applyDecisions(jobNoModel, { keepIds: [], confirmedReview: true })
  log('findings with model    :', job.findings.length)
  log('findings without model :', jobNoModel.findings.length)
  log('model contributed      :', job.findings.length - jobNoModel.findings.length, 'findings')
  log('sanitized length WITH model   :', result.sanitizedText.length)
  log('sanitized length WITHOUT model:', resultNoModel.sanitizedText.length)

  log('')
  log('=== 5. DO THE SENSITIVE TERMS SURVIVE? ===')
  const probes = ['Isaac', 'VanCuren', 'Justin', 'Sheehan', 'Astra', 'David Johnson',
    'KARA HULL', 'TRINITY', '23,900', '100 /month', '25%', 'Marion', 'Hamilton',
    'Hancock', 'Hendricks', 'Boone', 'Shelby', 'Morgan', 'Indianapolis', 'donut']
  let survived = 0
  for (const p of probes) {
    if (!text.includes(p)) continue
    const inModel = result.sanitizedText.includes(p)
    const inNoModel = resultNoModel.sanitizedText.includes(p)
    if (inModel) survived++
    log(`  ${p.padEnd(16)} source=yes  model-run=${inModel ? 'STILL THERE' : 'redacted'}  no-model-run=${inNoModel ? 'STILL THERE' : 'redacted'}`)
  }

  log('')
  log('=== VERDICT ===')
  const local = probed && /127\.0\.0\.1/.test(String(liveEndpoint || ''))
  log('model ran        :', rawCompletions.length > 0 ? 'YES (' + rawCompletions.length + ' completions)' : 'NO')
  log('ran locally      :', local ? 'YES (loopback)' : 'CHECK')
  log('model contributed:', job.findings.length - jobNoModel.findings.length, 'findings')
  log('leaks in output  :', survived)
  log('VERDICT          :', rawCompletions.length > 0 && local && survived === 0
    ? 'PASS - the local model redacted this document and ran on loopback'
    : 'CHECK')

  try { await runtime.stop() } catch (e) { log('(stop:', e.message, ')') }
}

main().catch(e => {
  log('ERR', e.code || e.name, e.safeMessage || e.message)
  process.exit(1)
})
