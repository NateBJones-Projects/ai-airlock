'use strict'

const path = require('node:path')

/**
 * Resolve a custom airlock://app/... request URL to an absolute file path
 * under rendererRoot, or null if the request is invalid or escapes the root.
 * Never throws for any string input.
 *
 * @param {string} requestUrl
 * @param {string} rendererRoot
 * @returns {string|null}
 */
function safeRendererPath (requestUrl, rendererRoot) {
  try {
    const request = new URL(requestUrl)
    if (request.protocol !== 'airlock:' || request.host !== 'app') return null

    // Inspect the raw path before WHATWG URL normalization collapses ".." /
    // "%2e%2e" segments (which would otherwise map onto a sibling under the root).
    const rawPathMatch = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/app(\/[^?#]*)?/i.exec(String(requestUrl))
    const rawPathname = (rawPathMatch && rawPathMatch[1]) || '/'
    const decodedRawPathname = decodeURIComponent(rawPathname)
    if (decodedRawPathname.replace(/\\/g, '/').split('/').includes('..')) {
      return null
    }

    const requestedPath = decodeURIComponent(request.pathname).replace(/^\/+/, '') || 'index.html'
    const resolved = path.resolve(rendererRoot, requestedPath)
    const relative = path.relative(rendererRoot, resolved)
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      return requestedPath === 'index.html' ? resolved : null
    }
    return resolved
  } catch {
    return null
  }
}

module.exports = { safeRendererPath }
