'use strict'

const { contextBridge, ipcRenderer, webUtils } = require('electron')

function invoke (channel, payload) {
  return ipcRenderer.invoke(channel, payload)
}

const PROGRESS_PHASES = new Set([
  'MODEL_PREPARING',
  'MODEL_VERIFYING',
  'MODEL_LOADING',
  'MODEL_SCANNING',
  'MODEL_COMPLETE'
])

function safeProgress (progress) {
  if (!progress || !PROGRESS_PHASES.has(progress.phase)) return null
  const safe = { phase: progress.phase }
  for (const key of ['segments', 'batches', 'completedBatches', 'totalBatches', 'currentBatch', 'flagged']) {
    if (Number.isSafeInteger(progress[key]) && progress[key] >= 0 && progress[key] <= 100000) {
      safe[key] = progress[key]
    }
  }
  return safe
}

contextBridge.exposeInMainWorld('airlock', Object.freeze({
  chooseFile: () => invoke('airlock:choose-file'),

  analyzeFile: (fileOrToken, protectedTerms = []) => {
    if (fileOrToken && typeof fileOrToken.token === 'string') {
      return invoke('airlock:analyze-token', {
        token: fileOrToken.token,
        protectedTerms
      })
    }

    const filePath = webUtils.getPathForFile(fileOrToken)
    return invoke('airlock:analyze-path', { filePath, protectedTerms })
  },

  analyzePastedText: (text, protectedTerms = []) => invoke('airlock:analyze-text', {
    text,
    protectedTerms
  }),

  applyDecisions: (jobId, decisions) => invoke('airlock:apply-decisions', {
    jobId,
    decisions
  }),

  exportJob: (jobId, decisions) => invoke('airlock:export-job', {
    jobId,
    decisions
  }),

  clearJob: (jobId) => invoke('airlock:clear-job', { jobId }),
  revealOutput: () => invoke('airlock:reveal-output'),
  onScanProgress: (callback) => {
    if (typeof callback !== 'function') return false
    ipcRenderer.on('airlock:scan-progress', (_event, progress) => {
      const safe = safeProgress(progress)
      if (safe) callback(safe)
    })
    return true
  },
  getVersion: () => invoke('airlock:get-version')
}))
