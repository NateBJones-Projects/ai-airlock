'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const MODEL = path.join(ROOT, 'resources', 'models', 'gemma-3-1b-it-Q4_K_M.gguf')
const MODEL_SHA256 = '8ccc5cd1f1b3602548715ae25a66ed73fd5dc68a210412eea643eb20eb75a135'
const runtimePlatform = process.platform === 'darwin' ? 'macos-arm64' : `${process.platform}-${process.arch}`
const binaryName = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'
const SERVER = path.join(ROOT, 'resources', 'runtime', runtimePlatform, binaryName)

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

async function main () {
  await fsp.access(MODEL, fs.constants.R_OK)
  await fsp.access(SERVER, fs.constants.X_OK)

  const actualModelHash = await sha256File(MODEL)
  if (actualModelHash !== MODEL_SHA256) {
    throw new Error(`Gemma model checksum mismatch: ${actualModelHash}`)
  }

  const env = { ...process.env }
  if (process.platform === 'darwin') {
    env.DYLD_LIBRARY_PATH = path.dirname(SERVER)
  } else if (process.platform === 'win32') {
    env.PATH = `${path.dirname(SERVER)};${process.env.PATH || ''}`
  } else {
    env.LD_LIBRARY_PATH = path.dirname(SERVER)
  }

  const version = spawnSync(SERVER, ['--version'], {
    cwd: path.dirname(SERVER),
    encoding: 'utf8',
    env
  })
  if (version.status !== 0 || !`${version.stdout}${version.stderr}`.includes('10050')) {
    throw new Error('The bundled llama.cpp runtime did not pass its version check.')
  }

  const modelSize = (await fsp.stat(MODEL)).size
  process.stdout.write(`Bundled assets verified: Gemma 3 1B (${modelSize} bytes), llama.cpp b10050.\n`)
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
})
