// Live LPPR server for local use: serves public/ and proxies the live data, so the browser only ever talks to this
// origin and the upstream services see one polite, cached client. No dependencies. Run: node server.mjs
// The deployed site runs src/worker.mjs on Cloudflare instead; both share src/upstream.mjs.
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { flightQuery } from './src/upstream.mjs'
import { Hub, sse } from './src/hub.mjs'

const PORT = +process.env.PORT || 8020
const PUBLIC = join(fileURLToPath(new URL('.', import.meta.url)), 'public')

// The one Hub that asks upstream on behalf of every connected browser. The vessels need a key for aisstream.io
// (see docs/api.md); without one they are off.
const hub = new Hub({ aisKey: process.env.AISSTREAM_KEY })

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webp': 'image/webp' }
const zipped = new Map()

function send(req, res, status, body, type, cache = 'no-store') {
	const headers = { 'content-type': type, 'cache-control': cache, 'x-content-type-options': 'nosniff' }
	if (body.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && /json|javascript|html|css|svg/.test(type)) {
		body = gzipSync(body)
		headers['content-encoding'] = 'gzip'
		headers.vary = 'accept-encoding'
	}
	res.writeHead(status, headers).end(body)
}
const sendJson = (req, res, status, value, cache) => send(req, res, status, Buffer.from(JSON.stringify(value)), 'application/json', cache)

async function serveFile(req, res, pathname) {
	let decoded
	try {
		decoded = decodeURIComponent(pathname)
	} catch {
		return send(req, res, 400, Buffer.from('Bad request'), 'text/plain') // a malformed %-escape
	}
	const rel = normalize(decoded).replace(/^([/\\])+/, '')
	const file = join(PUBLIC, rel === '' || rel === '.' ? 'index.html' : rel)
	if (file !== PUBLIC && !file.startsWith(PUBLIC + sep)) return send(req, res, 403, Buffer.from('Forbidden'), 'text/plain')
	// _headers is configuration for Cloudflare's static assets, not a page.
	if (rel.startsWith('_')) return send(req, res, 404, Buffer.from('Not found'), 'text/plain')
	try {
		const info = await stat(file)
		if (!info.isFile()) throw new Error('not a file')
		const type = TYPES[extname(file)] || 'application/octet-stream'
		const cache = file.includes(`${sep}data${sep}`) ? 'public, max-age=3600' : 'no-cache'
		// The map file is a few megabytes, so its compressed form is made once and kept.
		const key = `${file}:${info.mtimeMs}`
		if (/\bgzip\b/.test(req.headers['accept-encoding'] || '') && info.size > 200_000) {
			if (!zipped.has(key)) zipped.set(key, gzipSync(await readFile(file)))
			return res.writeHead(200, { 'content-type': type, 'cache-control': cache, 'content-encoding': 'gzip', vary: 'accept-encoding' }).end(zipped.get(key))
		}
		send(req, res, 200, await readFile(file), type, cache)
	} catch {
		send(req, res, 404, Buffer.from('Not found'), 'text/plain')
	}
}

createServer(async (req, res) => {
	// A request target that is not an address at all (such as "//") is the client's mistake, not an upstream failure.
	if (!URL.canParse(req.url, 'http://localhost')) return send(req, res, 400, Buffer.from('Bad request'), 'text/plain')
	try {
		const url = new URL(req.url, 'http://localhost')
		if (req.method !== 'GET' && req.method !== 'HEAD') return send(req, res, 405, Buffer.from('Method not allowed'), 'text/plain')
		if (url.pathname === '/api/stream') {
			res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
			res.write('retry: 3000\n\n')
			const leave = hub.subscribe((event, value) => res.write(sse(event, value)))
			req.on('close', leave)
			return
		}
		if (url.pathname === '/api/aircraft') return sendJson(req, res, 200, await hub.aircraftNow())
		if (url.pathname === '/api/weather') return sendJson(req, res, 200, await hub.weatherNow(), 'public, max-age=60')
		if (url.pathname === '/api/vessels') return sendJson(req, res, 200, hub.vesselsNow())
		if (url.pathname === '/api/flight') {
			const query = flightQuery(url.searchParams)
			if (!query) return sendJson(req, res, 400, { error: 'bad hex or callsign' })
			const found = await hub.flight(query.hex, query.callsign)
			if (!found) return sendJson(req, res, 404, { error: 'not an aircraft in view' })
			return sendJson(req, res, 200, found, 'public, max-age=600')
		}
		if (url.pathname.startsWith('/api/')) return sendJson(req, res, 404, { error: 'unknown endpoint' })
		await serveFile(req, res, url.pathname)
	} catch (err) {
		console.error(`${req.url}: ${err.message}`)
		if (!res.headersSent) sendJson(req, res, 502, { error: err.message })
		else res.end()
	}
}).listen(PORT, () => console.log(`Live LPPR on http://localhost:${PORT}`))
