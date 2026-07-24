(() => {
  'use strict'

  const STAGES = ['input', 'scan', 'review', 'export']

  const STAGE_COPY = Object.freeze({
    input: {
      number: '01',
      title: 'Add your file',
      description: 'Choose a document or paste text.'
    },
    scan: {
      number: '02',
      title: 'Check the file',
      description: 'Look for private details and anything this version cannot inspect.'
    },
    review: {
      number: '03',
      title: 'Review choices',
      description: 'Check anything Airlock is unsure about.'
    },
    export: {
      number: '04',
      title: 'Save a copy',
      description: 'Make and check a new clean file.'
    }
  })

  const CATEGORY_COPY = Object.freeze({
    PRIVATE_KEY: { group: 'Passwords and keys', label: 'Security key' },
    API_KEY: { group: 'Passwords and keys', label: 'Access key' },
    CREDIT_CARD: { group: 'ID and payment details', label: 'Payment card' },
    US_SSN: { group: 'ID and payment details', label: 'Social Security number' },
    EMAIL: { group: 'Contact details', label: 'Email address' },
    PHONE: { group: 'Contact details', label: 'Possible phone number' },
    PROTECTED_TERM: { group: 'Company terms', label: 'Company term' },
    CONFIDENTIAL_PASSAGE: { group: 'Confidential text', label: 'Possibly confidential text' },
    INTERNAL_STRATEGY: { group: 'Internal context', label: 'Internal strategy' },
    FINANCIAL_BUSINESS: { group: 'Internal context', label: 'Financial or business detail' },
    CLIENT_CONFIDENTIAL: { group: 'Internal context', label: 'Client information' },
    PEOPLE_OR_HR: { group: 'Internal context', label: 'People or team information' },
    UNRELEASED_WORK: { group: 'Internal context', label: 'Unreleased work' },
    LEGAL_OR_SECURITY: { group: 'Internal context', label: 'Legal or security information' },
    PERSONAL_PRIVATE: { group: 'Personal details', label: 'Private personal information' },
    OTHER_SENSITIVE: { group: 'Internal context', label: 'Possibly sensitive context' },
    PERSON: { group: 'Names and places', label: 'Person' },
    ORGANIZATION: { group: 'Names and places', label: 'Organization' },
    LOCATION: { group: 'Names and places', label: 'Location' },
    SECRET: { group: 'Passwords and keys', label: 'Secret' }
  })

  const SURFACE_COPY = Object.freeze({
    TEXT_BODY: 'Text body',
    DOCUMENT_BODY: 'Document body',
    HEADERS: 'Headers',
    FOOTERS: 'Footers',
    COMMENTS: 'Comments',
    REVISIONS: 'Tracked changes',
    CORE_PROPERTIES: 'Document properties',
    CUSTOM_PROPERTIES: 'Custom properties',
    RELATIONSHIPS: 'Document relationships',
    OOXML_PARTS: 'Document container parts',
    SEMANTIC_CONTENT: 'Meaning and context'
  })

  const STRIPPED_COPY = Object.freeze({
    COMMENTS: 'comments',
    EXTERNAL_RELATIONSHIPS: 'external links',
    PACKAGE_RELATIONSHIPS: 'source relationships',
    REVISION_MARKUP: 'tracked changes',
    SOURCE_METADATA: 'source metadata'
  })

  const BLOCK_COPY = Object.freeze({
    BRIDGE_UNAVAILABLE: {
      title: 'The local Airlock service is unavailable.',
      copy: 'Close and reopen the desktop app. No material was processed.'
    },
    UNSUPPORTED: {
      title: 'This file type is not supported in this build.',
      copy: 'Use pasted text, TXT, Markdown, or a text-only DOCX file.'
    },
    ENCRYPTED: {
      title: 'Encrypted material cannot be inspected.',
      copy: 'Airlock did not open or transform the file. Use an unencrypted working copy only if company policy permits it.'
    },
    PASSWORD: {
      title: 'Password-protected material cannot be inspected.',
      copy: 'Airlock stopped before creating a copy.'
    },
    MACRO: {
      title: 'Active content is not supported.',
      copy: 'Macro-enabled or executable document content is blocked by this build.'
    },
    IMAGE: {
      title: 'Visual content cannot be inspected in this build.',
      copy: 'Images, drawings, or charts may contain sensitive information, so Airlock did not create a copy.'
    },
    EMBEDDED: {
      title: 'An embedded item could not be inspected.',
      copy: 'Airlock blocks attached packages and objects rather than silently omitting them.'
    },
    UNKNOWN_PART: {
      title: 'We could not check every part of this Word file.',
      copy: 'Airlock stopped rather than risk leaving something private behind. Nothing was saved.'
    },
    MALFORMED: {
      title: 'The document structure could not be read safely.',
      copy: 'The file may be damaged or malformed. No copy was created.'
    },
    TOO_LARGE: {
      title: 'This input is larger than the safe processing limit.',
      copy: 'Use a smaller working document. Airlock did not retain this job.'
    },
    VERIFY: {
      title: 'The final safety check failed.',
      copy: 'Airlock found a problem in the new copy and did not save it. Your original is unchanged.'
    },
    INCOMPLETE: {
      title: 'We could not check the entire file.',
      copy: 'Airlock stopped without making a copy because some content could not be inspected.'
    },
    INPUT: {
      title: 'Check the pasted text and try again.',
      copy: 'Your text is still here. Fix the optional company terms or the text itself, then scan it again.'
    },
    MODEL: {
      title: 'The bundled local model could not finish the scan.',
      copy: 'Nothing was changed or saved. Close other memory-heavy apps, then try again. If it still fails, reinstall AI Airlock.'
    },
    UNEXPECTED: {
      title: 'Something went wrong while cleaning this file.',
      copy: 'Airlock forgot the temporary job and did not save a copy. Try again or choose another file.'
    }
  })

  const elements = {
    app: document.querySelector('#app'),
    workspace: document.querySelector('#workspace'),
    liveStatus: document.querySelector('#liveStatus'),
    versionLabel: document.querySelector('#versionLabel'),
    resetButton: document.querySelector('#resetButton'),
    resetDialog: document.querySelector('#resetDialog'),
    confirmResetButton: document.querySelector('#confirmResetButton'),
    sealStep: document.querySelector('#sealStep'),
    railProgress: document.querySelector('#railProgress'),
    railTitle: document.querySelector('#railTitle'),
    railDescription: document.querySelector('#railDescription'),
    stageItems: [...document.querySelectorAll('.step-item')],
    inputStage: document.querySelector('#inputStage'),
    scanStage: document.querySelector('#scanStage'),
    reviewStage: document.querySelector('#reviewStage'),
    exportStage: document.querySelector('#exportStage'),
    fileTab: document.querySelector('#fileTab'),
    pasteTab: document.querySelector('#pasteTab'),
    filePanel: document.querySelector('#filePanel'),
    pastePanel: document.querySelector('#pastePanel'),
    dropZone: document.querySelector('#dropZone'),
    fileProtectedTerms: document.querySelector('#fileProtectedTerms'),
    pasteInput: document.querySelector('#pasteInput'),
    pasteCount: document.querySelector('#pasteCount'),
    protectedTerms: document.querySelector('#protectedTerms'),
    scanPasteButton: document.querySelector('#scanPasteButton'),
    scanRunning: document.querySelector('#scanRunning'),
    scanResult: document.querySelector('#scanResult'),
    blockedResult: document.querySelector('#blockedResult'),
    scanTitle: document.querySelector('#scanTitle'),
    scanLede: document.querySelector('#scanLede'),
    scanStatus: document.querySelector('#scanStatus'),
    scanProgressLabel: document.querySelector('#scanProgressLabel'),
    scanProgressCopy: document.querySelector('#scanProgressCopy'),
    resultKicker: document.querySelector('#resultKicker'),
    resultTitle: document.querySelector('#resultTitle'),
    findingTotal: document.querySelector('#findingTotal'),
    findingCounts: document.querySelector('#findingCounts'),
    coverageTitle: document.querySelector('#coverageTitle'),
    coverageCopy: document.querySelector('#coverageCopy'),
    continueReviewButton: document.querySelector('#continueReviewButton'),
    scanAgainButton: document.querySelector('#scanAgainButton'),
    blockedTitle: document.querySelector('#blockedTitle'),
    blockedCopy: document.querySelector('#blockedCopy'),
    blockedResetButton: document.querySelector('#blockedResetButton'),
    reviewTitle: document.querySelector('#reviewTitle'),
    reviewLede: document.querySelector('#reviewLede'),
    reviewStatus: document.querySelector('#reviewStatus'),
    replaceCount: document.querySelector('#replaceCount'),
    keepCount: document.querySelector('#keepCount'),
    reviewSummaryCopy: document.querySelector('#reviewSummaryCopy'),
    reviewRequiredGroup: document.querySelector('#reviewRequiredGroup'),
    findingsList: document.querySelector('#findingsList'),
    automaticFindings: document.querySelector('#automaticFindings'),
    automaticCount: document.querySelector('#automaticCount'),
    automaticFindingsList: document.querySelector('#automaticFindingsList'),
    emptyReview: document.querySelector('#emptyReview'),
    applyReviewButton: document.querySelector('#applyReviewButton'),
    reviewResetButton: document.querySelector('#reviewResetButton'),
    exportTitle: document.querySelector('#exportTitle'),
    exportLede: document.querySelector('#exportLede'),
    exportStatus: document.querySelector('#exportStatus'),
    exportPreflight: document.querySelector('#exportPreflight'),
    verificationDetails: document.querySelector('#verificationDetails'),
    verificationList: document.querySelector('#verificationList'),
    saveNotice: document.querySelector('#saveNotice'),
    saveNoticeCopy: document.querySelector('#saveNoticeCopy'),
    exportSuccess: document.querySelector('#exportSuccess'),
    exportSuccessCopy: document.querySelector('#exportSuccessCopy'),
    exportFileNames: document.querySelector('#exportFileNames'),
    exportOutputName: document.querySelector('#exportOutputName'),
    exportRemovalNoteName: document.querySelector('#exportRemovalNoteName'),
    cloudSyncNotice: document.querySelector('#cloudSyncNotice'),
    exportChecksum: document.querySelector('#exportChecksum'),
    exportActions: document.querySelector('#exportActions'),
    successActions: document.querySelector('#successActions'),
    exportButton: document.querySelector('#exportButton'),
    exportResetButton: document.querySelector('#exportResetButton'),
    startAnotherButton: document.querySelector('#startAnotherButton'),
    revealButton: document.querySelector('#revealButton')
  }

  const state = {
    stage: 'input',
    inputMode: 'file',
    jobId: null,
    findings: [],
    coverage: null,
    keepIds: new Set(),
    reviewRequired: false,
    confirmedReview: false,
    busy: false,
    completed: false,
    blockedInputRecoverable: false,
    operationVersion: 0
  }

  class AirlockError extends Error {
    constructor (code, safeMessage) {
      super('The local operation could not be completed.')
      this.name = 'AirlockError'
      this.code = typeof code === 'string' ? code : 'UNEXPECTED_ERROR'
      this.safeMessage = typeof safeMessage === 'string' && safeMessage.length <= 800
        ? safeMessage
        : null
    }
  }

  function announce (message) {
    elements.liveStatus.textContent = ''
    window.requestAnimationFrame(() => {
      elements.liveStatus.textContent = message
    })
  }

  function setActionLabel (button, label) {
    button.replaceChildren(document.createTextNode(label))
    const arrow = document.createElement('span')
    arrow.setAttribute('aria-hidden', 'true')
    arrow.textContent = '→'
    button.append(arrow)
  }

  function setStage (stage, focus = true) {
    if (!STAGES.includes(stage)) return
    state.stage = stage
    elements.app.dataset.stage = stage

    for (const name of STAGES) {
      const stageElement = elements[`${name}Stage`]
      stageElement.hidden = name !== stage
    }

    const activeIndex = STAGES.indexOf(stage)
    elements.stageItems.forEach((item, index) => {
      item.classList.toggle('is-active', index === activeIndex)
      item.classList.toggle('is-complete', index < activeIndex)
    })

    const copy = STAGE_COPY[stage]
    elements.sealStep.textContent = copy.number
    elements.railProgress.textContent = `Step ${activeIndex + 1} of ${STAGES.length}`
    elements.railTitle.textContent = copy.title
    elements.railDescription.textContent = copy.description
    document.title = `${copy.title} · AI Airlock`

    if (focus) {
      elements.workspace.scrollTop = 0
      elements.workspace.focus({ preventScroll: true })
    }
  }

  function setInputMode (mode, focusPanel = false) {
    const usePaste = mode === 'paste'
    state.inputMode = usePaste ? 'paste' : 'file'
    elements.fileTab.classList.toggle('is-active', !usePaste)
    elements.pasteTab.classList.toggle('is-active', usePaste)
    elements.fileTab.setAttribute('aria-selected', String(!usePaste))
    elements.pasteTab.setAttribute('aria-selected', String(usePaste))
    elements.fileTab.tabIndex = usePaste ? -1 : 0
    elements.pasteTab.tabIndex = usePaste ? 0 : -1
    elements.filePanel.hidden = usePaste
    elements.pastePanel.hidden = !usePaste

    if (focusPanel) {
      if (usePaste) elements.pasteInput.focus()
      else elements.dropZone.focus()
    }
  }

  function updatePasteState () {
    const count = elements.pasteInput.value.length
    elements.pasteCount.textContent = `${count.toLocaleString()} ${count === 1 ? 'character' : 'characters'}`
    elements.scanPasteButton.disabled = state.busy || elements.pasteInput.value.trim().length === 0
  }

  function parseProtectedTerms (rawTerms) {
    return [...new Set(rawTerms
      .split(/[\n,]/u)
      .map((term) => term.trim())
      .filter(Boolean))]
  }

  async function invokeAirlock (method, ...args) {
    const bridge = window.airlock
    if (!bridge || typeof bridge[method] !== 'function') {
      throw new AirlockError('BRIDGE_UNAVAILABLE')
    }

    let response
    try {
      response = await bridge[method](...args)
    } catch {
      throw new AirlockError('UNEXPECTED_ERROR')
    }

    if (!response || response.ok !== true) {
      throw new AirlockError(response?.error?.code, response?.error?.message)
    }
    return response.data
  }

  function extractAnalysis (data) {
    if (!data || typeof data !== 'object') return null
    const candidate = data.analysis || data.job || data.result || data
    return candidate && typeof candidate === 'object' ? candidate : null
  }

  function extractJobId (data, analysis) {
    const value = data?.jobId || analysis?.jobId || data?.id || analysis?.id
    return typeof value === 'string' && value.length > 0 ? value : null
  }

  function extractFindings (analysis) {
    return Array.isArray(analysis?.findings)
      ? analysis.findings.filter((finding) => finding && typeof finding === 'object' && typeof finding.id === 'string')
      : []
  }

  function extractCoverage (analysis) {
    const coverage = analysis?.coverage
    if (!coverage || typeof coverage !== 'object') return null
    return coverage
  }

  function normalizedStatus (analysis) {
    return typeof analysis?.status === 'string' ? analysis.status.toUpperCase() : ''
  }

  function coverageIsComplete (coverage) {
    return coverage?.complete === true && (!Array.isArray(coverage.blocked) || coverage.blocked.length === 0)
  }

  function isBlockedAnalysis (analysis, coverage) {
    return normalizedStatus(analysis) === 'BLOCKED' || !coverageIsComplete(coverage)
  }

  function blockKeyFromCode (code) {
    const safeCode = typeof code === 'string' ? code.toUpperCase() : ''
    if (safeCode.includes('BRIDGE')) return 'BRIDGE_UNAVAILABLE'
    if (safeCode.includes('MODEL') || safeCode.includes('RUNTIME')) return 'MODEL'
    if (safeCode.includes('ENCRYPT')) return 'ENCRYPTED'
    if (safeCode.includes('PASSWORD')) return 'PASSWORD'
    if (safeCode.includes('MACRO') || safeCode.includes('ACTIVE')) return 'MACRO'
    if (safeCode.includes('IMAGE') || safeCode.includes('DRAWING') || safeCode.includes('CHART') || safeCode.includes('VISUAL')) return 'IMAGE'
    if (safeCode.includes('EMBED') || safeCode.includes('OLE') || safeCode.includes('PACKAGE')) return 'EMBEDDED'
    if (safeCode.includes('UNKNOWN') && safeCode.includes('PART')) return 'UNKNOWN_PART'
    if (safeCode.includes('MALFORM') || safeCode.includes('CORRUPT') || safeCode.includes('PARSE')) return 'MALFORMED'
    if (safeCode.includes('LARGE') || safeCode.includes('LIMIT') || safeCode.includes('SIZE')) return 'TOO_LARGE'
    if (safeCode.includes('VERIFY') || safeCode.includes('MISMATCH') || safeCode.includes('RESIDUE')) return 'VERIFY'
    if (safeCode.includes('INCOMPLETE') || safeCode.includes('COVERAGE')) return 'INCOMPLETE'
    if (safeCode.includes('TERM') || safeCode.includes('EMPTY_TEXT') || safeCode.includes('TEXT_TOO_LARGE')) return 'INPUT'
    if (safeCode.includes('UNSUPPORTED') || safeCode.includes('EXTENSION') || safeCode.includes('FORMAT')) return 'UNSUPPORTED'
    return 'UNEXPECTED'
  }

  function blockCodeFromAnalysis (analysis, coverage) {
    const direct = analysis?.reasonCode || analysis?.code || analysis?.blockedCode
    if (typeof direct === 'string') return direct
    if (Array.isArray(coverage?.blocked) && coverage.blocked.length > 0) {
      const first = coverage.blocked[0]
      if (typeof first === 'string') return first
      if (typeof first?.code === 'string') return first.code
    }
    return 'INCOMPLETE_COVERAGE'
  }

  function safeCategory (category) {
    const key = typeof category === 'string' ? category.toUpperCase() : ''
    return CATEGORY_COPY[key] || { group: 'Sensitive content', label: 'Sensitive content' }
  }

  function safeSeverity (severity) {
    const value = typeof severity === 'string' ? severity.toUpperCase() : ''
    if (value === 'CRITICAL' || value === 'HIGH') return 'high'
    if (value === 'MEDIUM') return 'medium'
    return 'standard'
  }

  function setBusy (busy) {
    state.busy = busy
    elements.dropZone.disabled = busy
    elements.fileTab.disabled = busy
    elements.pasteTab.disabled = busy
    elements.exportButton.disabled = busy
    updatePasteState()
  }

  async function startFileChoice () {
    if (state.busy) return
    const protectedTerms = parseProtectedTerms(elements.fileProtectedTerms.value)
    setBusy(true)
    try {
      const token = await invokeAirlock('chooseFile')
      if (!token || token.canceled === true) return
      const scanSucceeded = await analyzeInput(() => invokeAirlock('analyzeFile', token, protectedTerms))
      if (scanSucceeded) elements.fileProtectedTerms.value = ''
    } catch (error) {
      if (error instanceof AirlockError) showBlocked(error.code, error.safeMessage)
      else showBlocked('UNEXPECTED_ERROR')
    } finally {
      setBusy(false)
    }
  }

  async function startDroppedFile (file) {
    if (!file || state.busy) return
    const protectedTerms = parseProtectedTerms(elements.fileProtectedTerms.value)
    setBusy(true)
    try {
      const scanSucceeded = await analyzeInput(() => invokeAirlock('analyzeFile', file, protectedTerms))
      if (scanSucceeded) elements.fileProtectedTerms.value = ''
    } catch (error) {
      if (error instanceof AirlockError) showBlocked(error.code, error.safeMessage)
      else showBlocked('UNEXPECTED_ERROR')
    } finally {
      setBusy(false)
    }
  }

  async function startPastedText () {
    if (state.busy || !elements.pasteInput.value.trim()) return

    const sourceText = elements.pasteInput.value
    const protectedTerms = parseProtectedTerms(elements.protectedTerms.value)

    setBusy(true)
    try {
      const scanSucceeded = await analyzeInput(() => invokeAirlock('analyzePastedText', sourceText, protectedTerms))
      if (scanSucceeded) {
        elements.pasteInput.value = ''
        elements.protectedTerms.value = ''
        updatePasteState()
      }
    } catch (error) {
      if (error instanceof AirlockError) showBlocked(error.code, error.safeMessage)
      else showBlocked('UNEXPECTED_ERROR')
    } finally {
      setBusy(false)
    }
  }

  async function analyzeInput (operation) {
    const operationVersion = ++state.operationVersion
    prepareScanStage()
    setStage('scan')
    announce('Local scan started. Nothing is being uploaded.')

    const data = await operation()
    const analysis = extractAnalysis(data)
    const coverage = extractCoverage(analysis)
    const jobId = extractJobId(data, analysis)

    if (operationVersion !== state.operationVersion) {
      if (jobId) await clearJobBestEffort(jobId)
      return false
    }

    state.jobId = jobId

    if (!analysis || !state.jobId || isBlockedAnalysis(analysis, coverage)) {
      const code = analysis
        ? blockCodeFromAnalysis(analysis, coverage)
        : 'INCOMPLETE_COVERAGE'
      await discardJob()
      showBlocked(code)
      return false
    }

    state.coverage = coverage
    state.findings = extractFindings(analysis)
    state.keepIds = new Set()
    state.reviewRequired = state.findings.some((finding) => finding.reviewRequired === true)
    state.confirmedReview = !state.reviewRequired
    renderScanResult()
    return true
  }

  function prepareScanStage () {
    elements.scanRunning.hidden = false
    elements.scanResult.hidden = true
    elements.blockedResult.hidden = true
    elements.scanTitle.textContent = 'Checking your document locally.'
    elements.scanLede.textContent = 'Airlock is preparing its bundled model and rule-based checks. Nothing is being uploaded.'
    elements.scanStatus.textContent = 'Preparing'
    elements.scanStatus.className = 'status-stamp'
    elements.scanProgressLabel.textContent = 'PREPARING LOCAL SCAN'
    elements.scanProgressCopy.textContent = 'If any section cannot be checked, Airlock stops without making a copy.'
  }

  function handleScanProgress (progress) {
    if (!state.busy || state.stage !== 'scan' || !progress) return
    if (progress.phase === 'MODEL_VERIFYING') {
      elements.scanStatus.textContent = 'Checking model'
      elements.scanProgressLabel.textContent = 'VERIFYING BUNDLED MODEL'
      elements.scanProgressCopy.textContent = 'Airlock is checking the local model file before giving it any document text.'
      return
    }
    if (progress.phase === 'MODEL_LOADING') {
      elements.scanStatus.textContent = 'Loading model'
      elements.scanProgressLabel.textContent = 'LOADING GEMMA 3 1B'
      elements.scanProgressCopy.textContent = 'The model is loading into memory on this device. No network connection is used.'
      return
    }
    if (progress.phase === 'MODEL_SCANNING') {
      const current = Number.isSafeInteger(progress.currentBatch) ? progress.currentBatch : 1
      const total = Number.isSafeInteger(progress.totalBatches) ? progress.totalBatches : current
      elements.scanStatus.textContent = `${current} of ${total}`
      elements.scanProgressLabel.textContent = 'CHECKING MEANING AND CONTEXT'
      elements.scanProgressCopy.textContent = `The bundled model is reviewing section group ${current} of ${total}. Structured secrets are checked separately.`
      if (current === 1 || current === total || current % 10 === 0) {
        announce(`Local semantic scan ${current} of ${total}.`)
      }
      return
    }
    if (progress.phase === 'MODEL_COMPLETE') {
      elements.scanStatus.textContent = 'Finishing'
      elements.scanProgressLabel.textContent = 'COMBINING LOCAL CHECKS'
      elements.scanProgressCopy.textContent = 'Airlock is combining semantic candidates with its deterministic privacy rules.'
    }
  }

  function categoryCounts (findings) {
    const counts = new Map()
    for (const finding of findings) {
      const group = safeCategory(finding.category).group
      counts.set(group, (counts.get(group) || 0) + 1)
    }

    const sorted = [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    if (sorted.length <= 4) return sorted
    const shown = sorted.slice(0, 3)
    const remainder = sorted.slice(3).reduce((sum, entry) => sum + entry[1], 0)
    shown.push(['Other sensitive content', remainder])
    return shown
  }

  function renderFindingCounts (findings) {
    elements.findingCounts.replaceChildren()
    const groups = categoryCounts(findings)
    const displayGroups = groups.length > 0 ? groups : [['Private items', 0]]

    for (const [label, count] of displayGroups) {
      const wrapper = document.createElement('div')
      wrapper.className = 'finding-count'
      const term = document.createElement('dt')
      const description = document.createElement('dd')
      term.textContent = label
      description.textContent = String(count)
      wrapper.append(term, description)
      elements.findingCounts.append(wrapper)
    }
  }

  function coverageSummary (coverage) {
    const inspected = Array.isArray(coverage?.inspected) ? coverage.inspected : []
    const known = inspected
      .map((surface) => SURFACE_COPY[typeof surface === 'string' ? surface.toUpperCase() : ''])
      .filter(Boolean)

    const stripped = Array.isArray(coverage?.stripped)
      ? [...new Set(coverage.stripped
          .map((part) => STRIPPED_COPY[typeof part === 'string' ? part.toUpperCase() : ''])
          .filter(Boolean))]
      : []
    const strippedCopy = stripped.length > 0
      ? ` ${stripped.join(', ')} will not be copied.`
      : ''
    if (known.length === 0) {
      return `Every part this version supports was checked.${strippedCopy} The clean copy will be checked again before saving.`
    }
    const visible = [...new Set(known)].slice(0, 4)
    const suffix = known.length > visible.length ? ` and ${known.length - visible.length} more` : ''
    return `Checked: ${visible.join(', ')}${suffix}.${strippedCopy} The clean copy will be checked again before saving.`
  }

  function renderScanResult () {
    const reviewCount = state.findings.filter((finding) => finding.reviewRequired === true).length
    elements.scanRunning.hidden = true
    elements.blockedResult.hidden = true
    elements.scanResult.hidden = false
    elements.scanTitle.textContent = 'Scan finished.'
    elements.scanLede.textContent = 'Airlock checked structured details plus meaning and context. Your clean copy has not been made yet.'
    elements.scanStatus.textContent = reviewCount > 0 ? 'Your review needed' : 'Scan complete'
    elements.scanStatus.className = reviewCount > 0
      ? 'status-stamp status-stamp-amber'
      : 'status-stamp status-stamp-neutral'
    elements.resultKicker.textContent = reviewCount > 0 ? 'Please check' : 'Ready for you'
    elements.resultTitle.textContent = reviewCount > 0
      ? `${reviewCount} ${reviewCount === 1 ? 'item needs' : 'items need'} a quick choice.`
      : 'See what Airlock will hide.'
    elements.findingTotal.textContent = String(state.findings.length)
    elements.coverageTitle.textContent = 'File check complete'
    elements.coverageCopy.textContent = coverageSummary(state.coverage)
    setActionLabel(
      elements.continueReviewButton,
      reviewCount > 0 ? `Review ${reviewCount} ${reviewCount === 1 ? 'item' : 'items'}` : 'See what will change'
    )
    renderFindingCounts(state.findings)
    announce(reviewCount > 0
      ? `Scan complete. ${reviewCount} items require review.`
      : 'Scan complete. The planned changes are ready to review.')
    elements.continueReviewButton.focus()
  }

  function renderReview () {
    elements.findingsList.replaceChildren()
    elements.automaticFindingsList.replaceChildren()
    const needsReview = state.findings.filter((finding) => finding.reviewRequired === true)
    const automatic = state.findings.filter((finding) => finding.reviewRequired !== true)
    state.reviewRequired = needsReview.length > 0

    needsReview.forEach((finding) => {
      elements.findingsList.append(createFindingRow(finding))
    })
    automatic.forEach((finding) => {
      elements.automaticFindingsList.append(createFindingRow(finding))
    })

    elements.reviewRequiredGroup.hidden = needsReview.length === 0
    elements.automaticFindings.hidden = automatic.length === 0
    elements.automaticFindings.open = needsReview.length === 0 && automatic.length > 0
    elements.automaticCount.textContent = String(automatic.length)
    elements.emptyReview.hidden = state.findings.length !== 0

    if (state.reviewRequired) {
      elements.reviewTitle.textContent = `Check ${needsReview.length} ${needsReview.length === 1 ? 'item' : 'items'} Airlock is unsure about.`
      elements.reviewLede.textContent = 'The safest choice is already selected: hide each item. Leave something visible only if you are sure it can be shared.'
      elements.reviewStatus.textContent = 'Your review needed'
      elements.reviewStatus.className = 'status-stamp status-stamp-amber'
      state.confirmedReview = false
    } else {
      elements.reviewTitle.textContent = state.findings.length > 0
        ? 'See what Airlock will hide.'
        : 'No private details were found.'
      elements.reviewLede.textContent = state.findings.length > 0
        ? 'These items will be hidden automatically. The new copy still has to pass one final check.'
        : 'Airlock checked every supported part. It will still make and check a separate copy before saving.'
      elements.reviewStatus.textContent = 'Ready'
      elements.reviewStatus.className = 'status-stamp status-stamp-neutral'
      state.confirmedReview = true
    }

    elements.applyReviewButton.disabled = false
    updateDecisionSummary()
    setStage('review')
    announce(state.reviewRequired
      ? `${needsReview.length} items need a choice. Hide is selected by default.`
      : 'Review what Airlock will hide, then continue to save.')
  }

  function createFindingRow (finding) {
    const row = document.createElement('article')
    row.className = `finding-row severity-${safeSeverity(finding.severity)}`

    const content = document.createElement('div')
    const meta = document.createElement('div')
    meta.className = 'finding-meta'
    const category = document.createElement('span')
    category.className = 'finding-category'
    category.textContent = safeCategory(finding.category).label
    meta.append(category)

    const value = document.createElement('p')
    value.className = 'finding-value'
    const visibleValue = typeof finding.displayValue === 'string'
      ? finding.displayValue
      : (typeof finding.value === 'string' ? finding.value : 'Sensitive value')
    value.textContent = visibleValue

    const details = document.createElement('details')
    details.className = 'finding-details'
    const detailsSummary = document.createElement('summary')
    detailsSummary.textContent = 'Why Airlock flagged this'
    const reason = document.createElement('p')
    reason.className = 'finding-reason'
    reason.textContent = typeof finding.reason === 'string'
      ? finding.reason
      : 'This item may contain a private detail.'

    const placeholder = document.createElement('span')
    placeholder.className = 'finding-placeholder'
    placeholder.textContent = typeof finding.placeholder === 'string'
      ? `In the clean copy: ${finding.placeholder}`
      : 'In the clean copy: a simple label'

    details.append(detailsSummary, reason, placeholder)
    content.append(meta, value, details)
    row.append(content)

    if (finding.reviewRequired === true) {
      row.append(createDecisionToggle(finding.id))
    } else {
      const automatic = document.createElement('span')
      automatic.className = 'automatic-action'
      automatic.textContent = 'Will hide'
      row.append(automatic)
    }

    return row
  }

  function createDecisionToggle (findingId) {
    const toggle = document.createElement('div')
    toggle.className = 'decision-toggle'
    toggle.setAttribute('role', 'group')
    toggle.setAttribute('aria-label', 'Choose whether this item stays visible')

    const replaceButton = document.createElement('button')
    replaceButton.type = 'button'
    replaceButton.textContent = 'Hide it'
    const keepButton = document.createElement('button')
    keepButton.type = 'button'
    keepButton.className = 'keep-button'
    keepButton.textContent = 'Leave visible'

    const setDecision = (keep) => {
      if (keep) state.keepIds.add(findingId)
      else state.keepIds.delete(findingId)
      replaceButton.setAttribute('aria-pressed', String(!keep))
      keepButton.setAttribute('aria-pressed', String(keep))
      updateDecisionSummary()
      announce(keep ? 'This item will stay visible in the clean copy.' : 'This item will be hidden in the clean copy.')
    }

    replaceButton.addEventListener('click', () => setDecision(false))
    keepButton.addEventListener('click', () => setDecision(true))
    setDecision(state.keepIds.has(findingId))
    toggle.append(replaceButton, keepButton)
    return toggle
  }

  function updateDecisionSummary () {
    const keepCount = state.keepIds.size
    const replaceCount = Math.max(0, state.findings.length - keepCount)
    elements.keepCount.textContent = String(keepCount)
    elements.replaceCount.textContent = String(replaceCount)
    elements.reviewSummaryCopy.textContent = keepCount > 0
      ? `${keepCount} ${keepCount === 1 ? 'item will' : 'items will'} stay readable in the clean copy.`
      : 'Safest choice: hide every item Airlock found.'

    if (!state.busy) {
      if (state.reviewRequired && keepCount > 0) {
        setActionLabel(elements.applyReviewButton, `Continue with ${keepCount} visible`)
      } else if (state.reviewRequired) {
        setActionLabel(elements.applyReviewButton, 'Hide all and continue')
      } else {
        setActionLabel(elements.applyReviewButton, 'Continue to save')
      }
    }
  }

  async function applyReview () {
    if (state.busy || !state.jobId) return
    if (state.reviewRequired) state.confirmedReview = true
    setBusy(true)
    elements.applyReviewButton.disabled = true
    elements.applyReviewButton.textContent = 'Applying your choices…'

    const decisions = {
      keepIds: [...state.keepIds],
      confirmedReview: state.confirmedReview
    }

    try {
      const data = await invokeAirlock('applyDecisions', state.jobId, decisions)
      const analysis = extractAnalysis(data)
      const coverage = extractCoverage(analysis)
      const status = normalizedStatus(analysis)
      const readyForExport = status === 'READY_FOR_VERIFICATION' &&
        (analysis?.readyToExport === true || analysis?.phase === 'READY_TO_EXPORT')

      if (!analysis || isBlockedAnalysis(analysis, coverage)) {
        const code = analysis ? blockCodeFromAnalysis(analysis, coverage) : 'INCOMPLETE_COVERAGE'
        scrubFindingData()
        await discardJob()
        showBlocked(code)
        return
      }

      if (status === 'REVIEW_REQUIRED') {
        state.confirmedReview = false
        elements.applyReviewButton.disabled = false
        setActionLabel(elements.applyReviewButton, 'Try these choices again')
        announce('Airlock still needs your review before it can continue.')
        return
      }

      if (!readyForExport) {
        scrubFindingData()
        await discardJob()
        showBlocked('INCOMPLETE_COVERAGE')
        return
      }

      scrubFindingData()
      prepareExportStage()
      setStage('export')
      announce('Your choices were applied. The clean copy is ready to save and check.')
    } catch (error) {
      scrubFindingData()
      await discardJob()
      showBlocked(
        error instanceof AirlockError ? error.code : 'UNEXPECTED_ERROR',
        error instanceof AirlockError ? error.safeMessage : null
      )
    } finally {
      setBusy(false)
    }
  }

  function scrubFindingData () {
    elements.findingsList.replaceChildren()
    elements.automaticFindingsList.replaceChildren()
    state.findings = []
    state.coverage = null
  }

  function isSafeExportName (value) {
    return typeof value === 'string' && value.length >= 1 && value.length <= 255
  }

  function isSafeOutputSha256 (value) {
    return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
  }

  function clearExportSuccessDetails () {
    elements.exportOutputName.textContent = ''
    elements.exportRemovalNoteName.textContent = ''
    elements.exportOutputName.parentElement.hidden = true
    elements.exportRemovalNoteName.parentElement.hidden = true
    elements.exportFileNames.hidden = true
    elements.cloudSyncNotice.hidden = true
    elements.exportChecksum.textContent = ''
    elements.exportChecksum.hidden = true
    elements.revealButton.hidden = true
  }

  function prepareExportStage () {
    state.completed = false
    elements.exportTitle.textContent = 'Save your clean copy.'
    elements.exportLede.textContent = 'Airlock will make a new file, check it again, and save a short note showing what kinds of details it removed.'
    elements.exportStatus.textContent = 'Ready to save'
    elements.exportStatus.className = 'status-stamp status-stamp-neutral'
    elements.exportPreflight.hidden = false
    elements.verificationDetails.hidden = false
    elements.verificationDetails.open = false
    elements.saveNotice.hidden = true
    elements.exportSuccess.hidden = true
    elements.exportActions.hidden = false
    elements.successActions.hidden = true
    elements.exportButton.disabled = false
    clearExportSuccessDetails()
    setActionLabel(elements.exportButton, 'Save clean copy')
  }

  function recoverableExportCopy (code) {
    const safeCode = typeof code === 'string' ? code.toUpperCase() : ''
    if (safeCode.includes('ALREADY_EXISTS') || safeCode === 'EEXIST') {
      return 'That filename is already in use. Choose “Save clean copy,” then pick a new name.'
    }
    if (safeCode.includes('OVERWRITE')) {
      return 'Airlock will not replace your original. Choose “Save clean copy,” then use a different name or folder.'
    }
    if (safeCode.includes('RECEIPT_NAME') || safeCode.includes('REMOVAL_NOTE_NAME') || safeCode.includes('OUTPUT_PATH') || safeCode.includes('FOLDER_UNAVAILABLE') || safeCode === 'ENOENT') {
      return 'Airlock could not use that save location. Try again and choose another folder.'
    }
    if (safeCode.includes('PERMISSION_DENIED') || ['EACCES', 'EPERM', 'EROFS'].includes(safeCode)) {
      return 'Airlock cannot save in that folder. Try again and choose a folder you can edit.'
    }
    if (safeCode.includes('STORAGE_FULL') || safeCode === 'ENOSPC' || safeCode === 'EDQUOT') {
      return 'There is not enough free space in that location. Free some space or choose another drive, then try again.'
    }
    if (safeCode.includes('WRITE_FAILED') || ['EIO', 'EMFILE'].includes(safeCode)) {
      return 'The file could not be saved in that location. Nothing was kept. Choose another folder and try again.'
    }
    return null
  }

  function showExportRetry (message) {
    elements.exportStatus.textContent = 'Not saved'
    elements.exportStatus.className = 'status-stamp status-stamp-amber'
    elements.exportButton.disabled = false
    setActionLabel(elements.exportButton, 'Try saving again')
    elements.saveNoticeCopy.replaceChildren()
    const heading = document.createElement('strong')
    heading.textContent = 'Nothing was saved. '
    elements.saveNoticeCopy.append(heading, document.createTextNode(message))
    elements.saveNotice.hidden = false
    announce(`Nothing was saved. ${message}`)
    elements.exportButton.focus()
  }

  async function exportJob () {
    if (state.busy || !state.jobId) return
    setBusy(true)
    elements.saveNotice.hidden = true
    elements.exportStatus.textContent = 'Saving and checking'
    elements.exportStatus.className = 'status-stamp'
    elements.exportButton.textContent = 'Saving and checking…'
    announce('Making the clean copy and running the final check.')

    const jobId = state.jobId
    const decisions = {
      keepIds: [...state.keepIds],
      confirmedReview: state.confirmedReview
    }

    try {
      const data = await invokeAirlock('exportJob', jobId, decisions)
      if (data?.canceled === true) {
        elements.exportStatus.textContent = 'Ready to save'
        elements.exportStatus.className = 'status-stamp status-stamp-neutral'
        elements.exportButton.disabled = false
        setActionLabel(elements.exportButton, 'Save clean copy')
        elements.saveNoticeCopy.replaceChildren()
        const heading = document.createElement('strong')
        heading.textContent = 'Nothing was saved. '
        elements.saveNoticeCopy.append(heading, document.createTextNode('Choose “Save clean copy” whenever you are ready.'))
        elements.saveNotice.hidden = false
        announce('Nothing was saved. The job is still ready when you are.')
        return
      }
      const result = extractAnalysis(data)
      const status = normalizedStatus(result)
      const coverage = extractCoverage(result)
      const verificationPassed = result?.verified === true ||
        result?.verification?.complete === true ||
        result?.verification?.passed === true ||
        result?.verificationStatus === 'PASSED' ||
        status === 'SANITIZED'

      if (!result || status !== 'SANITIZED' || verificationPassed !== true || (coverage && !coverageIsComplete(coverage))) {
        await discardJob()
        showBlocked(result ? blockCodeFromAnalysis(result, coverage) : 'VERIFY_FAILED')
        return
      }

      state.completed = true
      state.jobId = null
      state.keepIds.clear()
      state.confirmedReview = false
      await clearJobBestEffort(jobId)
      renderExportSuccess(result)
    } catch (error) {
      const code = error instanceof AirlockError ? error.code : 'VERIFY_FAILED'
      const retryCopy = recoverableExportCopy(code)
      if (retryCopy) {
        showExportRetry(retryCopy)
      } else {
        await discardJob()
        showBlocked(code, error instanceof AirlockError ? error.safeMessage : null)
      }
    } finally {
      setBusy(false)
    }
  }

  async function revealOutput () {
    if (typeof window.airlock?.revealOutput !== 'function') return
    try {
      await window.airlock.revealOutput()
    } catch {
      // The file was moved or the reveal was declined; nothing sensitive to report.
    }
  }

  function renderExportSuccess (exportResult) {
    const result = exportResult && typeof exportResult === 'object' ? exportResult : {}
    const outputName = isSafeExportName(result.outputName) ? result.outputName : null
    const removalNoteName = isSafeExportName(result.removalNoteName) ? result.removalNoteName : null
    const outputSha256 = isSafeOutputSha256(result.outputSha256) ? result.outputSha256 : null
    const cloudSyncWarning = result.cloudSyncWarning === true

    elements.exportTitle.textContent = 'Your clean copy was saved.'
    elements.exportLede.textContent = 'The new file passed Airlock’s final check. Your company’s permission is still not assessed.'
    elements.exportStatus.textContent = 'Redacted'
    elements.exportStatus.className = 'status-stamp'
    elements.exportPreflight.hidden = true
    elements.verificationDetails.hidden = true
    elements.saveNotice.hidden = true
    elements.exportSuccess.hidden = false
    elements.exportActions.hidden = true
    elements.successActions.hidden = false
    elements.exportSuccessCopy.textContent = 'The clean file and removal note were saved. Airlock forgot the temporary details from this job.'

    elements.exportOutputName.textContent = outputName || ''
    elements.exportRemovalNoteName.textContent = removalNoteName || ''
    elements.exportOutputName.parentElement.hidden = !outputName
    elements.exportRemovalNoteName.parentElement.hidden = !removalNoteName
    elements.exportFileNames.hidden = !(outputName || removalNoteName)

    elements.cloudSyncNotice.hidden = !cloudSyncWarning
    elements.revealButton.hidden = result.canReveal !== true

    if (outputSha256) {
      elements.exportChecksum.textContent = `Clean copy checksum: ${outputSha256}`
      elements.exportChecksum.hidden = false
    } else {
      elements.exportChecksum.textContent = ''
      elements.exportChecksum.hidden = true
    }

    let announcement = 'Clean copy saved and checked. Company permission was not assessed.'
    if (cloudSyncWarning) {
      announcement += ' The folder you chose may sync to a cloud service such as iCloud, Dropbox, OneDrive, or Google Drive, so the redacted copy could leave this device.'
    }
    announce(announcement)
    elements.startAnotherButton.focus()
  }

  function showBlocked (code, safeMessage = null) {
    const blockKey = blockKeyFromCode(code)
    const copy = BLOCK_COPY[blockKey] || BLOCK_COPY.UNEXPECTED
    const detail = typeof safeMessage === 'string' && safeMessage.trim().length > 0
      ? safeMessage.trim()
      : copy.copy
    state.blockedInputRecoverable = (state.inputMode === 'paste' && elements.pasteInput.value.trim().length > 0) ||
      (state.inputMode === 'file' && elements.fileProtectedTerms.value.trim().length > 0 && blockKey === 'INPUT')
    setStage('scan')
    elements.scanRunning.hidden = true
    elements.scanResult.hidden = true
    elements.blockedResult.hidden = false
    elements.scanTitle.textContent = 'We could not safely clean this file.'
    elements.scanLede.textContent = 'Nothing was changed or saved. Here is what happened.'
    elements.scanStatus.textContent = 'Blocked'
    elements.scanStatus.className = 'status-stamp status-stamp-red'
    elements.blockedTitle.textContent = copy.title
    elements.blockedCopy.textContent = detail
    elements.blockedResetButton.textContent = state.blockedInputRecoverable
      ? 'Go back and fix it'
      : String(code).toUpperCase().includes('SOURCE_CHANGED')
        ? 'Scan the file again'
      : 'Try another file'
    announce(`Airlock stopped. ${copy.title}`)
    elements.blockedResetButton.focus()
  }

  function handleBlockedReset () {
    if (state.blockedInputRecoverable) {
      prepareScanStage()
      setStage('input')
      setInputMode(state.inputMode, true)
      announce(state.inputMode === 'paste'
        ? 'Your pasted text is still here. Make any changes, then scan it again.'
        : 'Your company terms are still here. Make any changes, then choose the file again.')
      return
    }
    resetJob()
  }

  async function clearJobBestEffort (jobId) {
    if (!jobId) return
    try {
      await invokeAirlock('clearJob', jobId)
    } catch {
      // The main process also clears sensitive jobs on export and window close.
    }
  }

  async function discardJob () {
    const jobId = state.jobId
    state.jobId = null
    if (jobId) await clearJobBestEffort(jobId)
  }

  function clearRendererState () {
    elements.pasteInput.value = ''
    elements.fileProtectedTerms.value = ''
    elements.protectedTerms.value = ''
    elements.findingCounts.replaceChildren()
    elements.findingsList.replaceChildren()
    elements.automaticFindingsList.replaceChildren()
    elements.emptyReview.hidden = true
    state.findings = []
    state.coverage = null
    state.keepIds.clear()
    state.reviewRequired = false
    state.confirmedReview = false
    state.completed = false
    state.blockedInputRecoverable = false
    updatePasteState()
  }

  async function resetJob () {
    state.operationVersion += 1
    const jobId = state.jobId
    state.jobId = null
    clearRendererState()
    setInputMode('file')
    setStage('input')
    prepareScanStage()
    prepareExportStage()
    setBusy(false)
    if (jobId) await clearJobBestEffort(jobId)
    announce('Job cleared. Choose a new document when you are ready.')
    elements.dropZone.focus()
  }

  function requestReset () {
    const hasInput = elements.pasteInput.value.length > 0 ||
      elements.protectedTerms.value.length > 0 ||
      elements.fileProtectedTerms.value.length > 0
    const hasJob = Boolean(state.jobId) || state.stage !== 'input'
    if (!hasInput && !hasJob) {
      elements.dropZone.focus()
      return
    }
    if (typeof elements.resetDialog.showModal === 'function') {
      elements.resetDialog.showModal()
    } else {
      resetJob()
    }
  }

  async function loadVersion () {
    try {
      const data = await invokeAirlock('getVersion')
      const version = typeof data?.app === 'string' ? data.app : ''
      if (/^[0-9A-Za-z._+-]{1,24}$/u.test(version)) {
        elements.versionLabel.textContent = `v${version}`
      }
    } catch {
      elements.versionLabel.textContent = 'local'
    }
  }

  function bindEvents () {
    if (typeof window.airlock?.onScanProgress === 'function') {
      window.airlock.onScanProgress(handleScanProgress)
    }
    elements.fileTab.addEventListener('click', () => setInputMode('file', true))
    elements.pasteTab.addEventListener('click', () => setInputMode('paste', true))

    elements.fileTab.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        setInputMode('paste')
        elements.pasteTab.focus()
      }
    })

    elements.pasteTab.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        setInputMode('file')
        elements.fileTab.focus()
      }
    })

    elements.dropZone.addEventListener('click', startFileChoice)
    elements.dropZone.addEventListener('dragenter', (event) => {
      event.preventDefault()
      if (!state.busy) elements.dropZone.classList.add('is-dragging')
    })
    elements.dropZone.addEventListener('dragover', (event) => {
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    })
    elements.dropZone.addEventListener('dragleave', (event) => {
      if (!elements.dropZone.contains(event.relatedTarget)) {
        elements.dropZone.classList.remove('is-dragging')
      }
    })
    elements.dropZone.addEventListener('drop', (event) => {
      event.preventDefault()
      elements.dropZone.classList.remove('is-dragging')
      const files = event.dataTransfer?.files
      if (!files || files.length === 0) return
      if (files.length > 1) {
        showBlocked('UNSUPPORTED_MULTIPLE_FILES')
        return
      }
      startDroppedFile(files[0])
    })

    elements.pasteInput.addEventListener('input', updatePasteState)
    elements.scanPasteButton.addEventListener('click', startPastedText)
    elements.continueReviewButton.addEventListener('click', renderReview)
    elements.scanAgainButton.addEventListener('click', requestReset)
    elements.blockedResetButton.addEventListener('click', handleBlockedReset)
    elements.reviewResetButton.addEventListener('click', requestReset)
    elements.exportResetButton.addEventListener('click', requestReset)
    elements.startAnotherButton.addEventListener('click', resetJob)
    elements.revealButton.addEventListener('click', revealOutput)
    elements.applyReviewButton.addEventListener('click', applyReview)
    elements.exportButton.addEventListener('click', exportJob)

    elements.resetButton.addEventListener('click', requestReset)
    elements.resetDialog.addEventListener('close', () => {
      if (elements.resetDialog.returnValue === 'confirm') resetJob()
    })

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !elements.resetDialog.open) {
        event.preventDefault()
        requestReset()
      }
    })

    window.addEventListener('beforeunload', () => {
      if (state.jobId && window.airlock?.clearJob) {
        window.airlock.clearJob(state.jobId)
      }
    })
  }

  function init () {
    bindEvents()
    setInputMode('file')
    setStage('input', false)
    updatePasteState()
    prepareScanStage()
    prepareExportStage()
    loadVersion()
  }

  init()
})()
