import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

function scanProxyPlugin(): Plugin {
  return {
    name: 'shop-sentinel-scan-proxy',
    configureServer(server) {
      server.middlewares.use('/api/scan', async (req, res) => {
        try {
          const requestUrl = new URL(req.url ?? '/', 'http://localhost')
          const target = requestUrl.searchParams.get('url')
          if (!target) {
            res.statusCode = 400
            res.end(JSON.stringify({ error: 'Missing url parameter' }))
            return
          }
          const url = new URL(target)
          if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only HTTP and HTTPS URLs are supported')
          const response = await fetch(url, {
            redirect: 'follow',
            headers: { 'User-Agent': 'Mozilla/5.0 Shop-Sentinel/1.0' },
            signal: AbortSignal.timeout(20000),
          })
          const body = await response.text()
          let html = response.ok ? body : ''
          let source: 'website' | 'reader' = 'website'
          let readerError = ''
          if (!html) {
            try {
              const readerUrl = `https://r.jina.ai/http://${url.host}${url.pathname}${url.search}`
              const readerResponse = await fetch(readerUrl, {
                headers: { Accept: 'text/plain', 'User-Agent': 'Shop-Sentinel/1.0' },
                signal: AbortSignal.timeout(20000),
              })
              if (readerResponse.ok) {
                html = await readerResponse.text()
                source = 'reader'
              } else {
                readerError = `Reader fallback returned HTTP ${readerResponse.status}.`
              }
            } catch (error) {
              readerError = error instanceof Error ? error.message : 'Reader fallback failed.'
            }
          }
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify({
            ok: Boolean(html),
            finalUrl: source === 'website' ? response.url : url.href,
            status: response.status,
            source,
            html,
            error: html ? undefined : `Website returned HTTP ${response.status}.${readerError ? ` ${readerError}` : ''}`,
          }))
        } catch (error) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          const cause = error instanceof Error ? error.cause : undefined
          const causeCode = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined
          const causeMessage = cause instanceof Error ? cause.message : ''
          const detail = [
            error instanceof Error ? error.message : 'Unable to fetch website.',
            causeCode ? String(causeCode) : '',
            causeMessage,
          ].filter(Boolean).join(': ')
          res.end(JSON.stringify({ ok: false, error: detail }))
        }
      })
    },
  }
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
