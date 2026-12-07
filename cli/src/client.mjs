// A thin HTTP client over the SaaSRow API. Every error the server explains
// becomes an ApiClientError carrying the status and that explanation, so
// commands can print it verbatim instead of "request failed".

import { readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
export const VERSION = pkg.version

export class ApiClientError extends Error {
  constructor(status, message, body) {
    super(message)
    this.name = 'ApiClientError'
    this.status = status
    this.body = body
  }
}

function extractMessage(body, status, statusText) {
  if (body && typeof body === 'object') {
    if (body.error && typeof body.error === 'object' && body.error.message) return body.error.message
    if (typeof body.error === 'string') return body.error
    if (typeof body.message === 'string') return body.message
  }
  return statusText ? `${status} ${statusText}` : `Request failed with status ${status}`
}

/** Hosts the API key may follow a redirect to. */
export const SAASROW_HOSTS = ['saasrow.com', 'www.saasrow.com', 'saasrow.pwa.pit.world']

export function isSaasrowHost(hostname) {
  return SAASROW_HOSTS.includes(String(hostname).toLowerCase())
}

export function createClient({ baseUrl, apiKey = null, fetch = globalThis.fetch }) {
  async function request(method, path, { body, query, auth = true } = {}) {
    const url = new URL(path, `${baseUrl}/`)
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
      }
    }
    const headers = {
      Accept: 'application/json',
      'User-Agent': `saasrow-cli/${VERSION} (+https://saasrow.pwa.pit.world)`,
    }
    if (auth && apiKey) headers.Authorization = `Bearer ${apiKey}`
    if (body !== undefined) headers['Content-Type'] = 'application/json'

    // Redirects are followed by hand. fetch drops the Authorization header
    // when a redirect crosses to another host, and saasrow.com answers 308 to
    // the site's current host, so every command that needs the key failed
    // with "Authentication required". The key is re-sent only to a SaaSRow
    // host; any other redirect target is refused.
    const payload = body === undefined ? undefined : JSON.stringify(body)
    let res
    let target = url
    for (let hop = 0; ; hop++) {
      try {
        res = await fetch(target, { method, headers, body: payload, redirect: 'manual' })
      } catch (err) {
        throw new ApiClientError(0, `Could not reach ${target.origin}: ${err.message}`)
      }
      const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
      if (!location) break
      const next = new URL(location, target)
      if (hop >= 3) throw new ApiClientError(0, `Too many redirects from ${url.origin}`)
      if (next.protocol !== 'https:' || !(next.host === url.host || isSaasrowHost(next.hostname))) {
        throw new ApiClientError(0, `${target.origin} redirected to ${next.origin}, which is not a SaaSRow host. Nothing was sent there.`)
      }
      target = next
    }

    const text = await res.text()
    let json = null
    if (text) {
      try {
        json = JSON.parse(text)
      } catch {
        json = { error: text.slice(0, 200) }
      }
    }
    if (!res.ok) throw new ApiClientError(res.status, extractMessage(json, res.status, res.statusText), json)
    return json
  }

  return {
    get: (path, opts) => request('GET', path, opts),
    post: (path, body, opts) => request('POST', path, { ...opts, body }),
    patch: (path, body, opts) => request('PATCH', path, { ...opts, body }),
    delete: (path, opts) => request('DELETE', path, opts),
    baseUrl,
    hasKey: Boolean(apiKey),
  }
}
