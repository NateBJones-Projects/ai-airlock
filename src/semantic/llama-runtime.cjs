'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const net = require('node:net')
const path = require('node:path')
const { spawn } = require('node:child_process')

class SemanticModelError extends Error {
  constructor (code, safeMessage, cause) {
    super(code, { cause })
    this.name = 'SemanticModelError'
    this.code = code
    this.safeMessage = safeMessage
  }
}

function delay (milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

async function sha256File (filePath) {
  const hash = crypto.createHash('sha256')
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', resolve)
  })
  return hash.digest('hex')
}

async function reserveLoopbackPort () {
  const server = net.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : null
  await new Promise((resolve) => server.close(resolve))
  if (!Number.isSafeInteger(port)) throw new Error('No loopback port was available.')
  return port
}

class LlamaRuntime {
  constructor (options = {}) {
    this.serverPath = options.serverPath
    this.modelPath = options.modelPath
    this.expectedModelSha256 = options.expectedModelSha256
    this.fetch = options.fetch || globalThis.fetch
    this.spawn = options.spawn || spawn
    this.startTimeoutMs = options.startTimeoutMs || 30_000
    this.requestTimeoutMs = options.requestTimeoutMs || 120_000
    this.child = null
    this.endpoint = null
    this.apiKey = null
    this.ready = false
    this.verified = false
    this.startPromise = null
    this.logTail = ''
  }

  async ensureReady (options = {}) {
    if (this.ready && this.child?.exitCode == null) return
    if (this.startPromise) return this.startPromise
    this.startPromise = this.#start(options.onProgress)
    try {
      await this.startPromise
    } finally {
      this.startPromise = null
    }
  }

  async #verifyAssets (onProgress) {
    if (this.verified) return
    if (typeof onProgress === 'function') onProgress({ phase: 'MODEL_VERIFYING' })
    try {
      await fsp.access(this.serverPath, fs.constants.X_OK)
      await fsp.access(this.modelPath, fs.constants.R_OK)
    } catch (error) {
      throw new SemanticModelError(
        'LOCAL_MODEL_MISSING',
        'The bundled local model or its runtime is missing. Reinstall AI Airlock, then try again.',
        error
      )
    }

    if (this.expectedModelSha256) {
      const actualHash = await sha256File(this.modelPath)
      if (actualHash !== this.expectedModelSha256) {
        throw new SemanticModelError(
          'LOCAL_MODEL_CHECKSUM_FAILED',
          'The bundled local model did not pass its integrity check. Reinstall AI Airlock before scanning another document.'
        )
      }
    }
    this.verified = true
  }

  async #start (onProgress) {
    await this.#verifyAssets(onProgress)
    if (typeof onProgress === 'function') onProgress({ phase: 'MODEL_LOADING' })

    const port = await reserveLoopbackPort()
    const apiKey = crypto.randomBytes(24).toString('hex')
    const runtimeDirectory = path.dirname(this.serverPath)
    const args = [
      '-m', this.modelPath,
      '--host', '127.0.0.1',
      '--port', String(port),
      '--ctx-size', '8192',
      '--n-gpu-layers', '99',
      '--threads', String(Math.max(2, Math.min(8, require('node:os').availableParallelism()))),
      '--api-key', apiKey,
      '--no-webui',
      '--no-slots',
      '--reasoning', 'off',
      '--parallel', '1'
    ]

    let child
    try {
      const env = { ...process.env }
      if (process.platform === 'darwin') {
        env.DYLD_LIBRARY_PATH = runtimeDirectory
      } else if (process.platform === 'win32') {
        env.PATH = `${runtimeDirectory};${process.env.PATH || ''}`
      } else {
        env.LD_LIBRARY_PATH = runtimeDirectory
      }

      child = this.spawn(this.serverPath, args, {
        cwd: runtimeDirectory,
        env,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch (error) {
      throw new SemanticModelError(
        'LOCAL_MODEL_START_FAILED',
        'The bundled local model could not start. Close and reopen AI Airlock, then try again.',
        error
      )
    }

    this.child = child
    this.endpoint = `http://127.0.0.1:${port}`
    this.apiKey = apiKey
    this.logTail = ''
    let spawnError = null
    const capture = (chunk) => {
      this.logTail = `${this.logTail}${String(chunk)}`.slice(-8000)
    }
    child.stdout?.on('data', capture)
    child.stderr?.on('data', capture)
    child.once('error', (error) => {
      spawnError = error
      if (this.child === child) {
        this.ready = false
        this.child = null
        this.endpoint = null
        this.apiKey = null
      }
    })
    child.once('exit', () => {
      if (this.child === child) {
        this.ready = false
        this.child = null
        this.endpoint = null
        this.apiKey = null
      }
    })

    const deadline = Date.now() + this.startTimeoutMs
    while (Date.now() < deadline) {
      if (spawnError) {
        throw new SemanticModelError(
          'LOCAL_MODEL_START_FAILED',
          'The bundled local model could not start. Close and reopen AI Airlock, then try again.',
          spawnError
        )
      }
      if (child.exitCode != null) {
        throw new SemanticModelError(
          'LOCAL_MODEL_START_FAILED',
          'The bundled local model stopped before the scan began. Close and reopen AI Airlock, then try again.'
        )
      }
      try {
        const response = await this.fetch(`${this.endpoint}/health`, {
          headers: { authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(1000)
        })
        if (response.ok) {
          this.ready = true
          return
        }
      } catch {
        // The local process is still loading the model.
      }
      await delay(100)
    }

    await this.stop()
    throw new SemanticModelError(
      'LOCAL_MODEL_TIMEOUT',
      'The bundled local model took too long to start. Close other memory-heavy apps, then try the scan again.'
    )
  }

  async complete (request) {
    await this.ensureReady()
    let response
    try {
      response = await this.fetch(`${this.endpoint}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(this.requestTimeoutMs)
      })
    } catch (error) {
      throw new SemanticModelError(
        'LOCAL_MODEL_REQUEST_FAILED',
        'The local semantic scan stopped before it checked every section. Nothing was saved. Try the scan again.',
        error
      )
    }

    if (!response.ok) {
      throw new SemanticModelError(
        'LOCAL_MODEL_RESPONSE_FAILED',
        'The local semantic scan returned an invalid response. Nothing was saved. Try the scan again.'
      )
    }

    try {
      return await response.json()
    } catch (error) {
      throw new SemanticModelError(
        'LOCAL_MODEL_RESPONSE_FAILED',
        'The local semantic scan returned an invalid response. Nothing was saved. Try the scan again.',
        error
      )
    }
  }

  async stop () {
    const child = this.child
    this.ready = false
    this.child = null
    this.endpoint = null
    this.apiKey = null
    if (!child || child.exitCode != null) return

    child.kill('SIGTERM')
    const exited = new Promise((resolve) => child.once('exit', () => resolve(true)))
    const stopped = await Promise.race([exited, delay(2000).then(() => false)])
    if (!stopped && child.exitCode == null) child.kill('SIGKILL')
  }
}

module.exports = {
  LlamaRuntime,
  SemanticModelError,
  reserveLoopbackPort,
  sha256File
}
