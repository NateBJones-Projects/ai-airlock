'use strict'

const path = require('node:path')
const { pathToFileURL } = require('node:url')
const fs = require('node:fs/promises')
const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  net,
  protocol,
  session,
  shell
} = require('electron')
const core = require('./core/index.cjs')
const { AirlockError, JobService } = require('./job-service.cjs')
const { safeRendererPath } = require('./renderer-path.cjs')
const { GemmaSemanticService } = require('./semantic/gemma-semantic-service.cjs')
const { IdentifyingVoteService } = require('./semantic/identifying-vote.cjs')
const { LlamaRuntime } = require('./semantic/llama-runtime.cjs')

const APP_ORIGIN = 'airlock://app'
const RENDERER_ROOT = path.join(__dirname, 'renderer')
const SESSION_PARTITION = 'airlock-memory'
const FALLBACK_EXPORT_STEM = 'pasted-text'
const MODEL_FILENAME = 'gemma-3-1b-it-Q4_K_M.gguf'
const MODEL_SHA256 = '8ccc5cd1f1b3602548715ae25a66ed73fd5dc68a210412eea643eb20eb75a135'

protocol.registerSchemesAsPrivileged([{
  scheme: 'airlock',
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: false,
    corsEnabled: false,
    allowServiceWorkers: false,
    codeCache: false
  }
}])

app.enableSandbox()

let mainWindow = null
let lastExportPath = null

function bundledResourcePath (...parts) {
  const resourceRoot = app.isPackaged
    ? process.resourcesPath
    : path.join(__dirname, '..', 'resources')
  return path.join(resourceRoot, ...parts)
}

const runtimePlatform = process.platform === 'darwin'
  ? `macos-${process.arch}`
  : `${process.platform}-${process.arch}`
const semanticRuntime = new LlamaRuntime({
  serverPath: bundledResourcePath('runtime', runtimePlatform, 'llama-server'),
  modelPath: bundledResourcePath('models', MODEL_FILENAME),
  expectedModelSha256: MODEL_SHA256
})
const semanticService = new GemmaSemanticService({ runtime: semanticRuntime })
// The vote service gets its own runtime. It runs after the semantic pass, and
// each service stops the runtime when it finishes, so sharing one would kill
// the model between the two passes.
const voteRuntime = new LlamaRuntime({
  serverPath: bundledResourcePath('runtime', runtimePlatform, 'llama-server'),
  modelPath: bundledResourcePath('models', MODEL_FILENAME),
  expectedModelSha256: MODEL_SHA256
})
const identifyingVoteService = new IdentifyingVoteService({ runtime: voteRuntime })
const jobService = new JobService(core, { semanticService, identifyingVoteService })

function configureSession (airlockSession) {
  airlockSession.protocol.handle('airlock', (request) => {
    const filePath = safeRendererPath(request.url, RENDERER_ROOT)
    if (!filePath) {
      return new Response('Not found', {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8' }
      })
    }
    return net.fetch(pathToFileURL(filePath).toString())
  })

  airlockSession.setPermissionCheckHandler(() => false)
  airlockSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))

  airlockSession.webRequest.onBeforeRequest({
    urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'ftp://*/*']
  }, (_details, callback) => callback({ cancel: true }))

  airlockSession.on('will-download', (event) => event.preventDefault())
}

function createWindow () {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 880,
    minHeight: 640,
    show: false,
    title: 'AI Airlock',
    backgroundColor: '#F3F5F4',
    autoHideMenuBar: true,
    webPreferences: {
      partition: SESSION_PARTITION,
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      spellcheck: false,
      devTools: !app.isPackaged
    }
  })

  const trustedNavigation = (targetUrl) => targetUrl === `${APP_ORIGIN}/` || targetUrl.startsWith(`${APP_ORIGIN}/#`)
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!trustedNavigation(targetUrl)) event.preventDefault()
  })
  mainWindow.webContents.on('will-frame-navigate', (event, details) => {
    if (!trustedNavigation(details.url)) event.preventDefault()
  })
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault())

  mainWindow.once('ready-to-show', () => mainWindow.show())
  mainWindow.on('closed', () => { mainWindow = null })
  mainWindow.loadURL(`${APP_ORIGIN}/`)
}

function senderIsTrusted (event) {
  try {
    const senderUrl = new URL(event.senderFrame.url)
    return senderUrl.protocol === 'airlock:' && senderUrl.host === 'app'
  } catch {
    return false
  }
}

function registerSafeHandler (channel, handler) {
  ipcMain.handle(channel, async (event, payload) => {
    if (!senderIsTrusted(event)) {
      return { ok: false, error: { code: 'UNTRUSTED_SENDER', message: 'Request was rejected.' } }
    }
    try {
      return { ok: true, data: await handler(payload, event) }
    } catch (error) {
      const safeError = error instanceof AirlockError
      return {
        ok: false,
        error: {
          code: safeError ? error.code : 'UNEXPECTED_ERROR',
          message: safeError
            ? error.safeMessage
            : 'That did not work. Your source was not changed. Try again, or close and reopen AI Airlock.'
        }
      }
    }
  })
}

function scanProgressFor (event) {
  return (progress) => {
    if (!event.sender.isDestroyed()) event.sender.send('airlock:scan-progress', progress)
  }
}

async function pathExists (filePath) {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

async function uniqueRemovalNotePath (outputPath) {
  const parsed = path.parse(outputPath)
  for (let index = 1; index <= 100; index += 1) {
    const suffix = index === 1 ? '' : `-${index}`
    const candidate = path.join(parsed.dir, `${parsed.name}-removal-note${suffix}.txt`)
    if (!(await pathExists(candidate))) return candidate
  }
  throw new AirlockError(
    'REMOVAL_NOTE_NAME_UNAVAILABLE',
    'That folder has too many matching removal-note names. Choose another folder or rename the clean copy.'
  )
}

function classifyWriteError (error) {
  if (error?.code === 'EEXIST') {
    return new AirlockError('OUTPUT_ALREADY_EXISTS', 'A file with that name already exists. Choose a new name.')
  }
  if (error?.code === 'EACCES' || error?.code === 'EPERM' || error?.code === 'EROFS') {
    return new AirlockError(
      'OUTPUT_PERMISSION_DENIED',
      'AI Airlock cannot save in that folder. Choose Desktop, Documents, or another folder you can edit.'
    )
  }
  if (error?.code === 'ENOSPC' || error?.code === 'EDQUOT') {
    return new AirlockError(
      'OUTPUT_STORAGE_FULL',
      'There is not enough free space to save both files. Free some space or choose another drive, then try again.'
    )
  }
  if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
    return new AirlockError(
      'OUTPUT_FOLDER_UNAVAILABLE',
      'That folder is no longer available. Choose a different folder and try again.'
    )
  }
  return new AirlockError(
    'OUTPUT_WRITE_FAILED',
    'The files could not be saved there. Your source was not changed. Choose another folder and try again.'
  )
}

function airgapBaseFromSource (sourceBaseName) {
  let raw = typeof sourceBaseName === 'string' ? sourceBaseName.trim() : ''
  if (!raw || raw.toLocaleLowerCase('en-US') === 'pasted text') raw = FALLBACK_EXPORT_STEM
  const parsed = path.parse(raw)
  let stem = (parsed.ext ? parsed.name : raw).replace(/[/\\:*?"<>|]/gu, '').trim()
  if (!stem) stem = FALLBACK_EXPORT_STEM
  // An already-airgapped name advances the pass number instead of stacking suffixes.
  const priorPass = stem.match(/^(.*)_airgap_(\d{1,3})$/iu)
  if (priorPass) {
    const carriedStem = priorPass[1].trim() || FALLBACK_EXPORT_STEM
    return { base: carriedStem, start: Number(priorPass[2]) + 1 }
  }
  return { base: stem, start: 1 }
}

async function nextAirgapOutputPath (directory, base, start, extension) {
  const first = Number.isSafeInteger(start) && start >= 1 ? start : 1
  for (let index = first; index < first + 999; index += 1) {
    const suffix = String(index).padStart(2, '0')
    const candidate = path.join(directory, `${base}_airgap_${suffix}${extension}`)
    if (!(await pathExists(candidate))) return candidate
  }
  return path.join(directory, `${base}_airgap_${Date.now()}${extension}`)
}

async function chooseNewOutputPath (prepared, jobId) {
  const { base, start } = airgapBaseFromSource(prepared.sourceBaseName)
  let defaultPath = await nextAirgapOutputPath(app.getPath('documents'), base, start, prepared.extension)
  while (true) {
    const saveResult = await dialog.showSaveDialog(mainWindow, {
      title: 'Save your clean copy',
      buttonLabel: 'Save clean copy',
      defaultPath,
      filters: prepared.extension === '.docx'
        ? [{ name: 'Word document', extensions: ['docx'] }]
        : [{ name: 'Text document', extensions: [prepared.extension.slice(1)] }]
    })
    if (saveResult.canceled || !saveResult.filePath) return null

    let outputPath = saveResult.filePath
    if (path.extname(outputPath).toLocaleLowerCase('en-US') !== prepared.extension) {
      outputPath += prepared.extension
    }

    let problem = null
    try {
      jobService.assertOutputDoesNotReplaceSource(jobId, outputPath)
      if (await pathExists(outputPath)) {
        problem = new AirlockError(
          'OUTPUT_ALREADY_EXISTS',
          'A file with that name already exists. Type a new name so nothing is replaced.'
        )
      }
      if (!problem) await uniqueRemovalNotePath(outputPath)
    } catch (error) {
      problem = error instanceof AirlockError ? error : classifyWriteError(error)
    }
    if (!problem) {
      if (mayBeCloudSynced(outputPath)) {
        const cloudChoice = await dialog.showMessageBox(mainWindow, {
          type: 'warning',
          buttons: ['Choose another folder', 'Save here anyway'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          message: 'This folder may sync to the cloud',
          detail: 'The folder you picked looks like it syncs to iCloud, Dropbox, OneDrive, or Google Drive. Your redacted copy could be copied off this device. Save here anyway?'
        })
        if (cloudChoice.response !== 1) {
          defaultPath = outputPath
          continue
        }
      }
      return outputPath
    }

    const choice = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['Choose another name', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
      message: 'Choose a different place to save',
      detail: problem.safeMessage
    })
    if (choice.response === 1) return null
    defaultPath = outputPath
  }
}

function mayBeCloudSynced (filePath) {
  const normalized = filePath.toLocaleLowerCase('en-US')
  return [
    '/library/mobile documents/',
    '/icloud drive/',
    '/dropbox/',
    '/onedrive',
    '/google drive/'
  ].some((marker) => normalized.includes(marker))
}

registerSafeHandler('airlock:get-version', () => ({
  app: app.getVersion(),
  policy: 'generic-strict-v2',
  model: 'Gemma 3 1B',
  authorization: 'NOT_ASSESSED'
}))

registerSafeHandler('airlock:choose-file', async () => {
  const selection = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose a document to scan locally',
    buttonLabel: 'Choose document',
    properties: ['openFile'],
    filters: [
      { name: 'Supported documents', extensions: ['txt', 'md', 'docx'] }
    ]
  })
  if (selection.canceled || selection.filePaths.length !== 1) return { canceled: true }
  return jobService.registerFileToken(selection.filePaths[0])
})

registerSafeHandler('airlock:analyze-token', (payload = {}, event) => {
  return jobService.analyzeToken(payload.token, payload.protectedTerms, {
    onProgress: scanProgressFor(event)
  })
})

registerSafeHandler('airlock:analyze-path', (payload = {}, event) => {
  return jobService.analyzePath(payload.filePath, payload.protectedTerms, {
    onProgress: scanProgressFor(event)
  })
})

registerSafeHandler('airlock:analyze-text', (payload = {}, event) => {
  return jobService.analyzeText(payload.text, payload.protectedTerms, {
    onProgress: scanProgressFor(event)
  })
})

registerSafeHandler('airlock:apply-decisions', (payload = {}) => {
  return jobService.applyDecisions(payload.jobId, payload.decisions)
})

registerSafeHandler('airlock:export-job', async (payload = {}) => {
  const prepared = await jobService.prepareExport(payload.jobId, payload.decisions)
  const outputPath = await chooseNewOutputPath(prepared, payload.jobId)
  if (!outputPath) return { canceled: true, jobRetained: true }
  const removalNotePath = await uniqueRemovalNotePath(outputPath)
  await jobService.assertSourceUnchanged(payload.jobId)
  try {
    await fs.writeFile(outputPath, prepared.outputBuffer, { mode: 0o600, flag: 'wx' })
  } catch (error) {
    throw classifyWriteError(error)
  }
  try {
    await fs.writeFile(removalNotePath, prepared.removalNote, { mode: 0o600, flag: 'wx' })
  } catch (error) {
    let rolledBack = false
    try {
      await fs.unlink(outputPath)
      rolledBack = true
    } catch {
      rolledBack = false
    }
    if (!rolledBack) {
      throw new AirlockError(
        'OUTPUT_ROLLBACK_FAILED',
        'The removal note could not be saved, and an incomplete clean copy may remain. Delete that copy, then choose another folder and try again.'
      )
    }
    throw classifyWriteError(error)
  }
  jobService.clearJob(payload.jobId)
  lastExportPath = outputPath

  return {
    canceled: false,
    status: prepared.status,
    authorization: prepared.authorization,
    outputName: path.basename(outputPath),
    removalNoteName: path.basename(removalNotePath),
    outputSha256: prepared.outputSha256,
    cloudSyncWarning: mayBeCloudSynced(outputPath),
    canReveal: true
  }
})

registerSafeHandler('airlock:reveal-output', async () => {
  if (typeof lastExportPath !== 'string' || !(await pathExists(lastExportPath))) {
    return { revealed: false }
  }
  shell.showItemInFolder(lastExportPath)
  return { revealed: true }
})

registerSafeHandler('airlock:clear-job', (payload = {}) => {
  return jobService.clearJob(payload.jobId)
})

app.whenReady().then(() => {
  const airlockSession = session.fromPartition(SESSION_PARTITION, { cache: false })
  configureSession(airlockSession)
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

let shutdownStarted = false
app.on('before-quit', (event) => {
  jobService.clearAll()
  if (shutdownStarted) return
  shutdownStarted = true
  event.preventDefault()
  Promise.all([
    semanticService.stop(),
    identifyingVoteService.stop(),
  ]).finally(() => app.quit())
})
