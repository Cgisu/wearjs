// A small static file server on a free loopback port, with optional response
// headers and in-memory pages.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.zip': 'application/zip',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

/**
 * @param {object} options
 * @param {string} [options.root] directory to serve files from
 * @param {Record<string, string>} [options.headers] added to every file response
 * @param {Record<string, string>} [options.pages] in-memory HTML pages by path
 * @param {boolean} [options.cleanUrls] serve `/a.html` at `/a` and `/index.html` at `/`
 * @param {string} [options.host] interface name to bind (default 127.0.0.1)
 */
export async function startStaticServer({
  root,
  headers = {},
  pages = {},
  cleanUrls = false,
  host = '127.0.0.1',
} = {}) {
  const base = root ? path.resolve(root) : undefined
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)
    if (pages[pathname] !== undefined) {
      res.writeHead(200, { 'content-type': TYPES['.html'], 'cache-control': 'no-store' })
      res.end(pages[pathname])
      return
    }
    let file = base ? path.join(base, pathname) : undefined
    if (file && cleanUrls && !path.extname(file)) {
      file = pathname.endsWith('/') ? path.join(file, 'index.html') : `${file}.html`
    }
    if (
      !file ||
      !file.startsWith(base) ||
      !fs.existsSync(file) ||
      fs.statSync(file).isDirectory()
    ) {
      res.writeHead(404)
      res.end('not found')
      return
    }
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
      ...headers,
    })
    res.end(fs.readFileSync(file))
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, host, resolve)
  })
  const { port } = server.address()
  return {
    port,
    origin: `http://${host}:${port}`,
    async close() {
      await new Promise(resolve => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
    },
  }
}
