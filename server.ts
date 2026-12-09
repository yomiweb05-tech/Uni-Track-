import fs from 'node:fs'
import path from 'node:path'
import express from 'express'

async function startServer() {
  const app = express()
  const port = Number(process.env.PORT) || 3000
  const isProd = process.env.NODE_ENV === 'production'

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' })
  })

  if (!isProd) {
    const { createServer } = await import('vite')
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    })
    app.use(vite.middlewares)
  } else {
    const distDir = path.resolve(process.cwd(), 'dist')
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir))
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'))
      })
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`UniTrack server listening on http://0.0.0.0:${port}`)
  })
}

void startServer()
