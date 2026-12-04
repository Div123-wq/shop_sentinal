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
          const html = await response.text()
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify({ ok: response.ok, finalUrl: response.url, status: response.status, html }))
        } catch (error) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : 'Unable to fetch website' }))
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
