import 'dotenv/config'
import express from 'express'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer as createViteServer } from 'vite'
import { createSemanticProxyRouter } from './server-proxy/geminiRouter'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT || 3000)
const isProd = process.env.NODE_ENV === 'production'

async function startServer() {
  const app = express()
  app.use(express.json({ limit: '64kb' }))

  // Server-side Gemini proxy routes (API key stays strictly on server)
  app.use('/api/semantic', createSemanticProxyRouter())

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    })
    app.use(vite.middlewares)
  } else {
    const distDir = path.resolve(__dirname, 'dist')
    app.use(express.static(distDir))
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'))
    })
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[qiaobu-server] listening on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`,
    )
  })
}

void startServer()
