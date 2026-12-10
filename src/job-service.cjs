'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')

const { normalizeSensitiveValue } = require('./core/normalization.cjs');
const { usableIdentifications } = require('./semantic/identifying-vote.cjs');

const MAX_FILE_BYTES = 25 * 1024 * 1024
const MAX_TEXT_CHARACTERS = 2_000_000
const FILE_TOKEN_TTL_MS = 5 * 60 * 1000
const SUPPORTED_EXTENSIONS = new Set(['.txt', '.md', '.docx'])

class AirlockError extends Error {
  constructor (code, safeMessage) {
    super(code)
    this.code = code
    this.safeMessage = typeof safeMessage === 'string' && safeMessage.trim().length > 0
      ? safeMessage
      : 'Try the action again. If it still does not work, close and reopen AI Airlock.'
  }
}

function fileReadError (error) {
  if (error?.code === 'EACCES' || error?.code === 'EPERM') {
    return new AirlockError(
      'FILE_PERMISSION_DENIED',
      'AI Airlock cannot read this file. Choose a copy in a folder you can open, then scan again.'
    )
  }
  return new AirlockError(
    'FILE_UNAVAILABLE',
    'The selected file is no longer available. Choose it again, or choose a local copy that is fully downloaded.'
  )
}

function sha256 (value) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

function validateProtectedTerms (terms) {
  if (terms == null) return []
  if (!Array.isArray(terms) || terms.length > 32) {
    throw new AirlockError(
      'PROTECTED_TERMS_LIMIT',
      'Use 32 or fewer custom protected terms, then start the scan again.'
    )
  }

  const seen = new Set()
  const clean = []
  for (const term of terms) {
    if (typeof term !== 'string') {
      throw new AirlockError(
        'INVALID_PROTECTED_TERMS',
        'Protected terms must be plain text. Remove the invalid term, then start the scan again.'
      )
    }
    const trimmed = term.trim()
    if (!trimmed) continue
    if (trimmed.length > 160) {
      throw new AirlockError(
        'PROTECTED_TERM_TOO_LONG',
        'Shorten each custom protected term to 160 characters or fewer, then start the scan again.'
      )
    }
    const key = trimmed.normalize('NFKC').toLocaleLowerCase('en-US')
    if (!seen.has(key)) {
      seen.add(key)
      clean.push(trimmed)
    }
  }
  return clean
}

function publicFinding (finding) {
  return {
    id: finding.id,
    category: finding.category,
    displayValue: finding.value,
    placeholder: finding.placeholder,
    reason: finding.reason,
    severity: finding.severity,
    confidence: finding.confidence,
    reviewRequired: Boolean(finding.reviewRequired),
    selected: true
  }
}

function publicJob (storedJob, result = storedJob.coreJob) {
  const findings = Array.isArray(storedJob.coreJob.findings)
    ? storedJob.coreJob.findings.map(publicFinding)
    : []

  const outputVerified = result.verification?.ok === true || result.verification?.status === 'PASSED'
  const readyToExport = result === storedJob.lastResult && result.status === 'READY_FOR_VERIFICATION' && !outputVerified

  return {
    jobId: storedJob.id,
    status: result.status || storedJob.coreJob.status || 'REVIEW_REQUIRED',
    authorization: 'NOT_ASSESSED',
    policy: 'generic-strict-v2',
    phase: outputVerified ? 'VERIFIED' : readyToExport ? 'READY_TO_EXPORT' : 'INPUT_REVIEW',
    readyToExport,
    verificationStatus: outputVerified ? 'PASSED' : 'NOT_RUN',
    source: {
      kind: storedJob.sourceKind,
      displayName: storedJob.displayName
    },
    coverage: storedJob.coverage,
    warnings: [...storedJob.warnings],
    semantic: storedJob.semanticMetadata
      ? {
          model: storedJob.semanticMetadata.model,
          policy: storedJob.semanticMetadata.policy,
          segments: storedJob.semanticMetadata.segments,
          batches: storedJob.semanticMetadata.batches,
          flagged: storedJob.semanticMetadata.flagged
        }
      : null,
    findings,
    summary: {
      total: findings.length,
      critical: findings.filter((finding) => String(finding.severity).toUpperCase() === 'CRITICAL').length,
      review: findings.filter((finding) => finding.reviewRequired).length
    },
    sanitizedPreview: result.sanitizedText || result.sanitizedPreview || storedJob.coreJob.sanitizedText || ''
  }
}

class JobService {
  constructor (core, options = {}) {
    this.core = core
    this.semanticService = options.semanticService || null
    // The vote service finds the names and places that no rule can enumerate.
    // It is separate from the semantic service because it asks a different
    // question and is measured separately.
    this.identifyingVoteService = options.identifyingVoteService || null
    this.jobs = new Map()
    this.fileTokens = new Map()
    this.now = options.now || (() => Date.now())
    this.randomUUID = options.randomUUID || (() => crypto.randomUUID())
  }

  async registerFileToken (filePath) {
    const file = await this.#validateFile(filePath)
    const token = this.randomUUID()
    this.fileTokens.set(token, {
      filePath,
      expiresAt: this.now() + FILE_TOKEN_TTL_MS
    })
    return {
      token,
      displayName: path.basename(filePath),
      extension: file.extension.slice(1),
      size: file.stat.size
    }
  }

  async analyzeToken (token, protectedTerms, options = {}) {
    this.#pruneFileTokens()
    if (typeof token !== 'string' || !this.fileTokens.has(token)) {
      throw new AirlockError(
        'FILE_TOKEN_EXPIRED',
        'The temporary file selection expired. Choose the file again to restart the local scan.'
      )
    }
    const entry = this.fileTokens.get(token)
    this.fileTokens.delete(token)
    return this.analyzePath(entry.filePath, protectedTerms, options)
  }

  async analyzePath (filePath, protectedTerms, options = {}) {
    const cleanedProtectedTerms = validateProtectedTerms(protectedTerms)
    const file = await this.#validateFile(filePath)
    let inputBuffer
    try {
      inputBuffer = await fs.readFile(filePath)
    } catch (error) {
      throw fileReadError(error)
    }
    if (inputBuffer.length !== file.stat.size) {
      throw new AirlockError(
        'SOURCE_CHANGED_DURING_SCAN',
        'The source file changed while AI Airlock was reading it. Choose the current file and scan it again.'
      )
    }
    const sourceProbe = {
      filePath,
      hash: sha256(inputBuffer),
      size: file.stat.size,
      mtimeMs: file.stat.mtimeMs
    }

    let text
    let coverage
    let warnings = []
    if (file.extension === '.docx') {
      const inventory = this.core.inventoryDocxBuffer(inputBuffer)
      const blockedReasons = inventory.blockedReasons || inventory.blockers || []
      if (blockedReasons.length > 0) {
        return {
          status: 'BLOCKED',
          phase: 'BLOCKED',
          authorization: 'NOT_ASSESSED',
          policy: 'generic-strict-v2',
          source: { kind: 'docx', displayName: path.basename(filePath) },
          coverage: inventory.coverage || { visibleText: false, structuralParts: false },
          warnings: blockedReasons.map(() => 'This document contains content the current build cannot inspect.'),
          findings: [],
          summary: { total: 0, critical: 0, review: 0 },
          sanitizedPreview: ''
        }
      }
      text = this.core.extractDocxText(inputBuffer)
      coverage = {
        ...(inventory.coverage || {
        complete: true,
        inspected: ['DOCX_PACKAGE', 'DOCX_DOCUMENT_TEXT'],
        blocked: [],
        warnings: []
        }),
        stripped: Array.isArray(inventory.strippedParts) ? inventory.strippedParts : []
      }
      warnings = Array.isArray(inventory.warnings) ? inventory.warnings : []
    } else {
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(inputBuffer)
      } catch {
        throw new AirlockError(
          'MALFORMED_TEXT_ENCODING',
          'AI Airlock cannot read this text encoding. Save a copy as UTF-8 TXT or Markdown, then choose that copy.'
        )
      }
      coverage = {
        complete: true,
        inspected: ['TEXT_BODY'],
        blocked: [],
        warnings: []
      }
    }

    return this.#createStoredJob({
      text,
      protectedTerms: cleanedProtectedTerms,
      sourceKind: file.extension.slice(1),
      displayName: path.basename(filePath),
      coverage,
      warnings,
      sourceProbe,
      onProgress: options.onProgress
    })
  }

  async analyzeText (text, protectedTerms, options = {}) {
    const cleanedProtectedTerms = validateProtectedTerms(protectedTerms)
    if (typeof text !== 'string' || text.trim().length === 0) {
      throw new AirlockError('EMPTY_TEXT', 'Paste the text you want to inspect, then select Scan pasted text.')
    }
    if (text.length > MAX_TEXT_CHARACTERS) {
      throw new AirlockError(
        'TEXT_TOO_LARGE',
        'This pasted text is over 2,000,000 characters. Split it into smaller sections and scan each section separately.'
      )
    }

    return this.#createStoredJob({
      text,
      protectedTerms: cleanedProtectedTerms,
      sourceKind: 'pasted-text',
      displayName: 'Pasted text',
      coverage: {
        complete: true,
        inspected: ['TEXT_BODY'],
        blocked: [],
        warnings: []
      },
      warnings: [],
      sourceProbe: null,
      onProgress: options.onProgress
    })
  }

  applyDecisions (jobId, decisions = {}) {
    const storedJob = this.#getStoredJob(jobId)
    if (!decisions || typeof decisions !== 'object' || !Array.isArray(decisions.keepIds || [])) {
      throw new AirlockError(
        'REVIEW_STATE_MISMATCH',
        'The review choices could not be read. Return to the input step and scan the material again.'
      )
    }
    const keepIds = decisions.keepIds || []
    const findingsById = new Map(storedJob.coreJob.findings.map((finding) => [finding.id, finding]))
    for (const id of keepIds) {
      const finding = findingsById.get(id)
      if (!finding) {
        throw new AirlockError(
          'REVIEW_STATE_MISMATCH',
          'The review choices no longer match this scan. Return to the input step and scan the material again.'
        )
      }
      if (finding && String(finding.severity).toUpperCase() === 'CRITICAL') {
        throw new AirlockError(
          'CRITICAL_KEEP_FORBIDDEN',
          'Critical identifiers and credentials cannot remain. Choose Replace for every critical finding, then continue.'
        )
      }
      if (finding.reviewRequired !== true) {
        throw new AirlockError(
          'KEEP_NOT_ALLOWED',
          'This high-confidence item must be replaced. Only an uncertain item shown with a Keep choice can remain.'
        )
      }
    }

    const result = this.core.applyDecisions(storedJob.coreJob, {
      keepIds,
      confirmedReview: decisions.confirmedReview === true
    })
    result.sourceKind = storedJob.sourceKind === 'docx' ? 'DOCX' : 'TEXT'
    result.coverage = storedJob.coverage
    storedJob.lastResult = result
    return publicJob(storedJob, result)
  }

  async prepareExport (jobId, decisions = {}) {
    const storedJob = this.#getStoredJob(jobId)
    this.applyDecisions(jobId, decisions)
    const result = storedJob.lastResult
    if (result.status !== 'READY_FOR_VERIFICATION') {
      throw new AirlockError(
        'REVIEW_NOT_CONFIRMED',
        'Return to Review, resolve every flagged item, and confirm the review before creating a copy.'
      )
    }
    await this.assertSourceUnchanged(jobId)

    let outputBuffer
    let verificationText = result.sanitizedText
    let extension
    if (storedJob.sourceKind === 'docx') {
      try {
        outputBuffer = Buffer.from(await this.core.rebuildDocx(result.sanitizedText))
      } catch {
        throw new AirlockError(
          'OUTPUT_REBUILD_FAILED',
          'AI Airlock could not rebuild this Word document. No file was saved. Scan a TXT or Markdown copy instead.'
        )
      }
      const outputInventory = this.core.inventoryDocxBuffer(outputBuffer)
      const blockers = outputInventory.blockedReasons || outputInventory.blockers || []
      if (blockers.length > 0) {
        throw new AirlockError(
          'OUTPUT_STRUCTURE_FAILED',
          'The rebuilt Word document failed its structure check. No file was saved. Scan a TXT or Markdown copy instead.'
        )
      }
      try {
        verificationText = this.core.extractDocxText(outputBuffer)
      } catch {
        throw new AirlockError(
          'OUTPUT_PARSE_FAILED',
          'AI Airlock could not reopen the rebuilt Word document for verification. No file was saved.'
        )
      }
      extension = '.docx'
    } else {
      outputBuffer = Buffer.from(result.sanitizedText, 'utf8')
      extension = storedJob.sourceKind === 'md' ? '.md' : '.txt'
    }

    // Exclude removed findings whose value was also explicitly kept (duplicate twins).
    // Verification would otherwise treat the kept occurrence as a leak of the replaced twin.
    // createReceipt / renderRemovalNote still receive the full result with all removedFindings.
    const keptNormalizedValues = new Set(
      (Array.isArray(result.keptFindings) ? result.keptFindings : [])
        .map((finding) => normalizeSensitiveValue(finding.value))
        .filter((value) => value.length > 0)
    )
    const removedFindingsForVerification = (
      Array.isArray(result.removedFindings) ? result.removedFindings : []
    ).filter((finding) => {
      const normalized = normalizeSensitiveValue(finding.value)
      return normalized.length === 0 || !keptNormalizedValues.has(normalized)
    })

    let verification
    try {
      verification = this.core.verifySanitizedOutput(
        { output: verificationText, removed: removedFindingsForVerification, sourceText: storedJob.coreJob.sourceText },
        removedFindingsForVerification
      )
      if (storedJob.sourceKind === 'docx') {
        const independent = await this.core.verifyDocxOutput(
          outputBuffer,
          result.sanitizedText,
          removedFindingsForVerification,
          storedJob.coreJob.sourceText
        )
        verification = {
          ok: verification.ok && independent.ok,
          status: verification.ok && independent.ok ? 'PASSED' : 'FAILED',
          checkedValues: Math.max(verification.checkedValues, independent.checkedValues),
          leaks: [...verification.leaks, ...independent.leaks],
          structural: independent.structural === true
        }
      }
    } catch {
      throw new AirlockError(
        'OUTPUT_VERIFY_FAILED',
        'Final verification could not be completed. No file was saved. Start a new scan before trying again.'
      )
    }
    if (!verification.ok) {
      throw new AirlockError(
        'OUTPUT_VERIFY_FAILED',
        'Removed content reappeared in the rebuilt output. AI Airlock blocked the export and saved no file.'
      );
    }

    // An independent look at the finished output. The check above can only
    // confirm that what the engine removed is gone. It cannot see what the
    // engine never noticed, and "Indiana" survived a whole scan because no
    // rule matched it and the model did not flag it. This pass reads the
    // output on its own terms: is there still a price, a contact detail, a
    // place name, or a capitalised word with no generic meaning?
    let independentScan = { findings: [], warnings: [] };
    try {
      independentScan = this.core.scanOutput(verificationText, {
        sourceText: storedJob.coreJob.sourceText,
        keptValues: (Array.isArray(result.keptFindings) ? result.keptFindings : [])
          .map((finding) => finding.value),
      });
    } catch {
      throw new AirlockError(
        'OUTPUT_VERIFY_FAILED',
        'Final verification could not be completed. No file was saved. Start a new scan before trying again.'
      );
    }
    if (independentScan.findings.length > 0) {
      const first = independentScan.findings[0];
      throw new AirlockError(
        'OUTPUT_VERIFY_FAILED',
        `AI Airlock found ${independentScan.findings.length} item(s) in the sanitized copy that still identify someone or something, starting with "${String(first.value).slice(0, 40)}". The export was blocked and no file was saved.`
      );
    }

    result.status = 'SANITIZED'
    result.verification = verification
    let receipt
    let removalNote
    try {
      receipt = this.core.createReceipt(result, {
        verification,
        sanitizedOutput: outputBuffer
      })
      removalNote = this.core.renderRemovalNote(receipt)
    } catch {
      throw new AirlockError(
        'RECEIPT_BUILD_FAILED',
        'AI Airlock could not create the non-sensitive removal note. No file was saved. Start a new scan before trying again.'
      )
    }

    return {
      sourceBaseName: storedJob.displayName,
      extension,
      outputBuffer,
      receipt,
      removalNote,
      outputSha256: sha256(outputBuffer),
      status: 'SANITIZED',
      authorization: 'NOT_ASSESSED',
      phase: 'VERIFIED',
      verificationStatus: 'PASSED',
      coverage: {
        complete: true,
        blocked: []
      }
    }
  }

  async assertSourceUnchanged (jobId) {
    const storedJob = this.#getStoredJob(jobId)
    if (!storedJob.sourceProbe) return true

    let stat
    let currentBuffer
    try {
      stat = await fs.stat(storedJob.sourceProbe.filePath)
      currentBuffer = await fs.readFile(storedJob.sourceProbe.filePath)
    } catch {
      throw new AirlockError(
        'SOURCE_CHANGED',
        'The source file changed, moved, or became unavailable. Choose the current file and scan it again.'
      )
    }
    const unchanged = stat.size === storedJob.sourceProbe.size &&
      stat.mtimeMs === storedJob.sourceProbe.mtimeMs &&
      sha256(currentBuffer) === storedJob.sourceProbe.hash
    if (!unchanged) {
      throw new AirlockError(
        'SOURCE_CHANGED',
        'The source file changed after the scan. Choose the current file and scan it again before exporting.'
      )
    }
    return true
  }

  assertOutputDoesNotReplaceSource (jobId, outputPath) {
    const storedJob = this.#getStoredJob(jobId)
    if (!storedJob.sourceProbe) return true
    if (typeof outputPath !== 'string' || !path.isAbsolute(outputPath)) {
      throw new AirlockError(
        'INVALID_OUTPUT_PATH',
        'Choose a local folder and a new filename for the sanitized working copy.'
      )
    }
    if (path.resolve(outputPath) === path.resolve(storedJob.sourceProbe.filePath)) {
      throw new AirlockError(
        'SOURCE_OVERWRITE_FORBIDDEN',
        'Choose a different filename or folder. AI Airlock never overwrites the source document.'
      )
    }
    return true
  }

  clearJob (jobId) {
    const removed = this.jobs.delete(jobId)
    return { cleared: removed }
  }

  clearAll () {
    this.jobs.clear()
    this.fileTokens.clear()
  }

  #getStoredJob (jobId) {
    if (typeof jobId !== 'string' || !this.jobs.has(jobId)) {
      throw new AirlockError(
        'JOB_NOT_FOUND',
        'This local scan is no longer available. Return to Input and scan the material again.'
      )
    }
    return this.jobs.get(jobId)
  }

  async #createStoredJob ({
    text,
    protectedTerms,
    sourceKind,
    displayName,
    coverage,
    warnings,
    sourceProbe,
    onProgress
  }) {
    let semanticResult = { spans: [], metadata: null }
    if (this.semanticService) {
      try {
        semanticResult = await this.semanticService.detect(text, { onProgress })
      } catch (error) {
        throw new AirlockError(
          typeof error?.code === 'string' ? error.code : 'LOCAL_MODEL_FAILED',
          typeof error?.safeMessage === 'string'
            ? error.safeMessage
            : 'The local semantic model could not finish checking every section. Nothing was saved. Try the scan again.'
        )
      }
    }

    // The vote service asks the local model about each candidate string on its
    // own. It is the only part of the scan that can find a name or a place
    // that no rule and no list would cover.
    let voteResult = { votes: [], metadata: null }
    if (this.identifyingVoteService) {
      try {
        const candidates = this.core.findModelCandidates(text);
        voteResult = await this.identifyingVoteService.vote(candidates, { onProgress });
      } catch (error) {
        throw new AirlockError(
          typeof error?.code === 'string' ? error.code : 'LOCAL_MODEL_FAILED',
          typeof error?.safeMessage === 'string'
            ? error.safeMessage
            : 'The local model could not finish checking every name. Nothing was saved. Try the scan again.'
        );
      }
    }

    const completeCoverage = semanticResult.metadata || voteResult.metadata
      ? {
          ...coverage,
          inspected: [...new Set([...(coverage.inspected || []), 'SEMANTIC_CONTENT'])]
        }
      : coverage
    const coreJob = this.core.createTextJob({
      text,
      protectedTerms: validateProtectedTerms(protectedTerms),
      semanticSpans: semanticResult.spans,
      // The model's vote is narrowed before it is used. It voted identifying
      // for 140 of 169 candidates on a real proposal, including "At", "In",
      // "By" and "Hold". Acting on all of them would replace a word inside
      // every sentence, and a one-letter value would then be found elsewhere
      // in the text and fail the leak check.
      identifiedValues: usableIdentifications(voteResult.votes)
    })
    coreJob.sourceKind = sourceKind === 'docx' ? 'DOCX' : 'TEXT'
    coreJob.coverage = completeCoverage
    const id = this.randomUUID()
    const storedJob = {
      id,
      coreJob,
      sourceKind,
      displayName,
      coverage: completeCoverage,
      warnings,
      sourceProbe,
      semanticMetadata: semanticResult.metadata,
      lastResult: null
    }
    this.jobs.set(id, storedJob)
    return publicJob(storedJob)
  }

  async #validateFile (filePath) {
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
      throw new AirlockError('INVALID_FILE', 'Choose one local file from this computer, then try again.')
    }
    const extension = path.extname(filePath).toLocaleLowerCase('en-US')
    if (!SUPPORTED_EXTENSIONS.has(extension)) {
      throw new AirlockError(
        'UNSUPPORTED_FORMAT',
        'Choose a TXT, Markdown, or text-only DOCX file. Images, scans, spreadsheets, slides, and PDFs are not supported.'
      )
    }
    let stat
    try {
      stat = await fs.stat(filePath)
    } catch (error) {
      throw fileReadError(error)
    }
    if (!stat.isFile()) {
      throw new AirlockError('INVALID_FILE', 'Choose one file rather than a folder, then try again.')
    }
    if (stat.size === 0) {
      throw new AirlockError('EMPTY_FILE', 'This file is empty. Choose a file that contains text to inspect.')
    }
    if (stat.size > MAX_FILE_BYTES) {
      throw new AirlockError(
        'FILE_TOO_LARGE',
        'This file is over 25 MB. Create a smaller working copy and scan that copy instead.'
      )
    }
    return { extension, stat }
  }

  #pruneFileTokens () {
    const now = this.now()
    for (const [token, entry] of this.fileTokens.entries()) {
      if (entry.expiresAt <= now) this.fileTokens.delete(token)
    }
  }
}

module.exports = {
  AirlockError,
  JobService,
  MAX_FILE_BYTES,
  MAX_TEXT_CHARACTERS,
  publicJob,
  validateProtectedTerms
}
