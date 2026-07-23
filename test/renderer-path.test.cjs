'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { safeRendererPath } = require('../src/renderer-path.cjs')

const ROOT = path.join(__dirname, 'fixture-renderer-root')

test('airlock://app/ resolves to index.html under the given root', () => {
  const result = safeRendererPath('airlock://app/', ROOT)
  assert.ok(result)
  assert.equal(result, path.join(ROOT, 'index.html'))
  assert.ok(result.endsWith('index.html'))
  assert.ok(result.startsWith(ROOT))
})

test('airlock://app/styles.css resolves to join(root, styles.css)', () => {
  const result = safeRendererPath('airlock://app/styles.css', ROOT)
  assert.equal(result, path.join(ROOT, 'styles.css'))
})

test('rejects path traversal and invalid requests without throwing', () => {
  const cases = [
    'airlock://app/%2e%2e/secret.txt',
    'airlock://app/../secret.txt',
    'airlock://app/..%2f..%2fsecret.txt',
    'airlock://app/%E0%A4%A',
    'airlock://evil/x',
    'https://example.com/',
    'file:///etc/passwd',
    'not a url at all',
    ''
  ]

  for (const input of cases) {
    assert.equal(
      safeRendererPath(input, ROOT),
      null,
      `expected null for ${JSON.stringify(input)}`
    )
  }
})
