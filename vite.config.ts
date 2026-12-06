import react from '@vitejs/plugin-react'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import * as tls from 'node:tls'
import { defineConfig, type Plugin } from 'vite'
import { isPublicAddress } from './src/network.ts'

const MAX_SCAN_BYTES = 2 * 1024 * 1024
const MAX_REDIRECTS = 5
const trustedCaCertificates = typeof tls.getCACertificates === 'function'
  ? [...tls.getCACertificates('default'), ...tls.getCACertificates('system')]
  : undefined

class ScanRequestError extends Error {}

async function resolvePublicAddress(url: URL): Promise<{ address: string; family: number }> {
  if (!['http:', 'https:'].includes(url.protocol)) throw new ScanRequestError('Only HTTP and HTTPS websites can be scanned.')
  if (url.username || url.password) throw new ScanRequestError('URLs containing embedded credentials cannot be scanned.')
  if (url.port) throw new ScanRequestError('Only standard HTTP and HTTPS website ports can be scanned.')

  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (hostname === 'localhost' || /\.(?:localhost|local|internal|test|example|invalid)$/.test(hostname)) {
    throw new ScanRequestError('Only publicly routable website domains can be scanned.')
  }

  const literalFamily = isIP(hostname)
  if (literalFamily) {
    if (!isPublicAddress(hostname, literalFamily)) throw new ScanRequestError('Only public internet websites can be scanned.')
    return { address: hostname, family: literalFamily }
  }

  let addresses: Array<{ address: string; family: number }>
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true })
  } catch {
    throw new ScanRequestError(`Could not resolve ${hostname}. Check the URL and try again.`)
  }
  if (addresses.length === 0 || addresses.some(({ address, family }) => !isPublicAddress(address, family))) {
    throw new ScanRequestError(`${hostname} resolves to a private or reserved network address and cannot be scanned.`)
  }
  return addresses.find(({ family }) => family === 4) ?? addresses[0]
}

async function requestPublicPage(url: URL, address: { address: string; family: number }): Promise<{ status: number; location?: string; html: string; truncated: boolean }> {
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest
  const hostname = url.hostname.replace(/^\[|\]$/g, '')

  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (error?: Error, result?: { status: number; location?: string; html: string; truncated: boolean }) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      if (error) reject(error)
      else if (result) resolve(result)
    }

    const timeout = setTimeout(() => {
      clientRequest.destroy(new Error('Website request timed out.'))
    }, 20000)

    const clientRequest = request({
      hostname,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      headers: {
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8,*/*;q=0.5',
        'Accept-Encoding': 'identity',
        'User-Agent': 'Mozilla/5.0 Shop-Sentinel/1.0',
      },
      ...(trustedCaCertificates ? { ca: trustedCaCertificates } : {}),
      servername: isIP(hostname) ? undefined : hostname,
      lookup: (_lookupHostname, options, callback) => {
        if (typeof options === 'object' && options !== null && 'all' in options && options.all) {
          callback(null, [address])
        } else {
          callback(null, address.address, address.family)
        }
      },
    }, (response) => {
      const status = response.statusCode ?? 502
      const location = response.headers.location
      if ([301, 302, 303, 307, 308].includes(status) || status < 200 || status >= 300) {
        response.destroy()
        finish(undefined, { status, location: Array.isArray(location) ? location[0] : location, html: '', truncated: false })
        return
      }

      const chunks: Buffer[] = []
      let totalBytes = 0
      let truncated = false
      response.on('data', (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        const remaining = MAX_SCAN_BYTES - totalBytes
        if (remaining <= 0) {
          truncated = true
          finish(undefined, { status, html: Buffer.concat(chunks).toString('utf8'), truncated })
          response.destroy()
          return
        }
        const accepted = bytes.subarray(0, remaining)
        chunks.push(accepted)
        totalBytes += accepted.length
        if (accepted.length < bytes.length) {
          truncated = true
          finish(undefined, { status, html: Buffer.concat(chunks).toString('utf8'), truncated })
          response.destroy()
        }
      })
      response.on('end', () => finish(undefined, { status, html: Buffer.concat(chunks).toString('utf8'), truncated }))
      response.on('error', (error) => finish(error))
      response.on('aborted', () => finish(new Error('The website closed the response before the page was received.')))
    })

    clientRequest.on('error', (error) => finish(error))
    clientRequest.end()
  })
}

async function fetchPublicPage(startUrl: URL): Promise<{ finalUrl: string; status: number; html: string; truncated: boolean }> {
  let url = startUrl
  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    const address = await resolvePublicAddress(url)
    const response = await requestPublicPage(url, address)
    if (![301, 302, 303, 307, 308].includes(response.status)) {
      return { finalUrl: url.href, ...response }
    }
    if (!response.location) throw new Error('The website returned a redirect without a destination.')
    if (redirectCount === MAX_REDIRECTS) throw new Error('The website redirected too many times.')
    url = new URL(response.location, url)
  }
  throw new Error('The website redirected too many times.')
}

function scanProxyPlugin(): Plugin {
  return {
    name: 'shop-sentinel-scan-proxy',
    configureServer(server) {
      server.middlewares.use('/api/scan', async (req, res) => {
        try {
          if (req.method !== 'GET') {
            res.statusCode = 405
            res.setHeader('Allow', 'GET')
            res.end()
            return
          }
          const remoteAddress = req.socket.remoteAddress?.toLowerCase().replace(/^::ffff:/, '') ?? ''
          if (remoteAddress !== '::1' && remoteAddress !== '127.0.0.1' && !remoteAddress.startsWith('127.')) {
            res.statusCode = 403
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ ok: false, error: 'Only local scan requests are allowed.' }))
            return
          }
          const requestUrl = new URL(req.url ?? '/', 'http://localhost')
          const target = requestUrl.searchParams.get('url')
          if (!target) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'Missing url parameter' }))
            return
          }
          let url: URL
          try {
            url = new URL(target)
          } catch {
            throw new ScanRequestError('Enter a valid website URL.')
          }
          const result = await fetchPublicPage(url)
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          if (result.status < 200 || result.status >= 300) {
            res.statusCode = 502
            res.end(JSON.stringify({ ok: false, status: result.status, error: `Website returned HTTP ${result.status}.` }))
            return
          }
          if (!result.html) {
            res.statusCode = 502
            res.end(JSON.stringify({ ok: false, status: result.status, error: 'The website returned an empty page.' }))
            return
          }
          if (result.status === 202 && /(?:awswaf|challenge\.js|gokuProps)/i.test(result.html)) {
            res.statusCode = 502
            res.end(JSON.stringify({ ok: false, status: 403, error: 'The website returned an anti-automation challenge.' }))
            return
          }
          res.end(JSON.stringify({ ok: true, finalUrl: result.finalUrl, status: result.status, html: result.html, truncated: result.truncated }))
        } catch (error) {
          res.statusCode = error instanceof ScanRequestError ? 400 : 502
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ ok: false, error: scanErrorMessage(error) }))
        }
      })
    },
  }
}

function scanErrorMessage(error: unknown): string {
  const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : ''
  if (['UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_UNTRUSTED'].includes(code)) {
    return 'TLS certificate verification failed. The website may have an incomplete certificate chain, or its certificate authority is not trusted by this computer. Check the site certificate or install your organization\'s trusted root CA, then restart the scan service. Certificate verification is not bypassed.'
  }
  if (['CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID'].includes(code)) {
    return 'The website certificate is expired or not yet valid. The site owner must correct its certificate before it can be scanned securely.'
  }
  return error instanceof Error ? error.message : 'Unable to fetch website.'
}

export default defineConfig({
  plugins: [react(), scanProxyPlugin()],
  build: {
    rollupOptions: {
      input: {
        popup: 'index.html',
        'service-worker': 'src/service-worker.ts',
        content: 'src/content.ts',
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
})
