// server.mjs as a black box: started as a child process on a free port, asked over real sockets. Its upstream
// requests go to canned answers (fixtures/offline-fetch.mjs, loaded with --import), so nothing reaches the network.
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { request } from 'node:http'
import { connect, createServer } from 'node:net'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OFFLINE = new URL('./fixtures/offline-fetch.mjs', import.meta.url).href
const HOST = '127.0.0.1'

let server
let port
let output = ''

async function freePort() {
	const probe = createServer()
	probe.listen(0, HOST)
	await once(probe, 'listening')
	const { port } = probe.address()
	probe.close()
	await once(probe, 'close')
	return port
}

before(async () => {
	port = await freePort()
	const env = { ...process.env, PORT: String(port) }
	delete env.NODE_TEST_CONTEXT // this is a server, not a test file
	delete env.AISSTREAM_KEY // the vessels are off, and nothing tries to reach aisstream.io
	server = spawn(process.execPath, ['--import', OFFLINE, 'server.mjs'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] })
	// Should the test runner itself be stopped, the server goes with it.
	process.once('exit', () => server.kill())
	server.stdout.setEncoding('utf8')
	server.stderr.setEncoding('utf8')
	server.stderr.on('data', (text) => (output += text))
	await new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`the server did not start:\n${output}`)), 5000)
		server.stdout.on('data', (text) => {
			output += text
			if (output.includes(`localhost:${port}`)) {
				clearTimeout(timer)
				resolve()
			}
		})
		server.once('exit', (code) => {
			clearTimeout(timer)
			reject(new Error(`the server exited with ${code}:\n${output}`))
		})
	})
})

after(async () => {
	if (server && server.exitCode === null && server.signalCode === null) {
		server.kill()
		await once(server, 'exit')
	}
})

// One request through node:http, which sends the path as it is given.
function ask(path, { method = 'GET', headers = {} } = {}) {
	return new Promise((resolve, reject) => {
		const req = request({ host: HOST, port, path, method, headers, agent: false }, (res) => {
			const parts = []
			res.on('data', (part) => parts.push(part))
			res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts).toString('utf8') }))
		})
		req.on('error', reject)
		req.end()
	})
}

// One request written byte for byte on a socket, so that no client tidies the request target first.
function raw(target) {
	return new Promise((resolve, reject) => {
		const socket = connect(port, HOST)
		let text = ''
		socket.setEncoding('latin1')
		socket.on('data', (part) => (text += part))
		socket.on('end', () => resolve({ status: Number(text.slice(9, 12)), text }))
		socket.on('error', reject)
		socket.write(`GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`)
	})
}

const json = (res) => {
	assert.equal(res.headers['content-type'], 'application/json')
	return JSON.parse(res.body)
}

describe('server.mjs: files', { timeout: 10_000 }, () => {
	test('serves index.html at /', async () => {
		const res = await ask('/')
		assert.equal(res.status, 200)
		assert.equal(res.headers['content-type'], 'text/html; charset=utf-8')
		assert.equal(res.headers['x-content-type-options'], 'nosniff')
		assert.match(res.body, /<html/i)
		assert.equal(res.body, (await ask('/index.html')).body)
	})

	test('answers HEAD without a body', async () => {
		const res = await ask('/', { method: 'HEAD' })
		assert.equal(res.status, 200)
		assert.equal(res.body, '')
	})

	test('serves nothing from outside public/', async () => {
		// Each would reach server.mjs or package.json at the repository's root if a ".." got through.
		const targets = [
			'/../server.mjs',
			'/../../server.mjs',
			'/%2e%2e/server.mjs',
			'/%2E%2E/server.mjs',
			'/.%2e/server.mjs',
			'/%2e%2e%2fserver.mjs',
			'/..%2fserver.mjs',
			'/..%2Fserver.mjs',
			'/..%5cserver.mjs',
			'/%2e%2e%5cserver.mjs',
			'/data/../../server.mjs',
			'/data/%2e%2e/%2e%2e/server.mjs',
			'/data/..%2f..%2fserver.mjs',
			'/./../server.mjs',
			'/%252e%252e/server.mjs',
			'/..%252fserver.mjs',
			'/%c0%ae%c0%ae/server.mjs',
			'/%00/../server.mjs',
			'//../server.mjs',
			'http://localhost/../server.mjs',
			'http://localhost/%2e%2e/server.mjs',
			'../server.mjs',
			'/../package.json',
			'/%2e%2e/package.json',
			'/..%2fpackage.json',
		]
		for (const target of targets) {
			const res = await raw(target)
			assert.ok([400, 403, 404].includes(res.status), `${target}: status ${res.status}`)
			assert.ok(!res.text.includes('createServer(') && !res.text.includes('"devDependencies"'), `${target} leaked a file`)
		}
	})

	test('refuses a malformed request target as a client error, not an upstream one', async () => {
		for (const target of ['/%E0%A4%A', '/%c0%ae%c0%ae/index.html', '/%', '//']) {
			const res = await raw(target)
			assert.equal(res.status, 400, `${target}: status ${res.status}`)
		}
	})

	test('does not serve _headers, which is configuration for Cloudflare', async () => {
		for (const target of ['/_headers', '/%5Fheaders', '/%5fheaders', '/data/../_headers', '/./_headers']) {
			const res = await raw(target)
			assert.equal(res.status, 404, target)
			assert.ok(res.text.includes('Not found'), target)
		}
	})

	test('refuses every method but GET and HEAD', async () => {
		for (const [method, path] of [['POST', '/'], ['PUT', '/index.html'], ['DELETE', '/api/aircraft'], ['PATCH', '/api/stream'], ['OPTIONS', '/'], ['POST', '/api/flight?hex=4ca123']]) {
			const res = await ask(path, { method })
			assert.equal(res.status, 405, `${method} ${path}`)
		}
	})
})

describe('server.mjs: API', { timeout: 10_000 }, () => {
	test('answers an unknown /api/ address with 404 JSON', async () => {
		for (const path of ['/api/x', '/api/', '/api/aircraft/x', '/api/flights']) {
			const res = await ask(path)
			assert.equal(res.status, 404, path)
			assert.deepEqual(json(res), { error: 'unknown endpoint' })
		}
	})

	test('answers a flight lookup with bad parameters with 400', async () => {
		for (const search of ['', '?hex=zzzzzz', '?hex=4ca12', '?hex=4ca123&callsign=TAP/1', '?hex=4ca123&callsign=TAP%2F1', '?hex=4ca123&callsign=TAP%3F', '?hex=4ca123&callsign=ABCDEFGHI', '?hex=4ca123%23']) {
			const res = await ask(`/api/flight${search}`)
			assert.equal(res.status, 400, search)
			assert.deepEqual(json(res), { error: 'bad hex or callsign' })
		}
	})

	test('answers a lookup for an aircraft not on the map with 404', async () => {
		const res = await ask('/api/flight?hex=abcdef&callsign=XYZ1')
		assert.equal(res.status, 404)
		assert.deepEqual(json(res), { error: 'not an aircraft in view' })
	})

	test('serves the aircraft, the weather and a route lookup from upstream', async () => {
		const aircraft = await ask('/api/aircraft')
		assert.equal(aircraft.status, 200)
		assert.equal(aircraft.headers['cache-control'], 'no-store')
		const snapshot = json(aircraft)
		assert.equal(snapshot.source, 'adsb.fi')
		assert.deepEqual(
			snapshot.ac.map((a) => [a.hex, a.flight, a.reg]),
			[['4ca123', 'TAP123', 'CS-TVA']],
		)

		const weather = await ask('/api/weather')
		assert.equal(weather.status, 200)
		assert.equal(weather.headers['cache-control'], 'public, max-age=60')
		assert.match(json(weather).raw, /\(canned\)$/)

		// Now that 4ca123 is on the map, it can be looked up, in either case.
		const flight = await ask('/api/flight?hex=4CA123&callsign=tap123')
		assert.equal(flight.status, 200)
		assert.deepEqual(json(flight), { aircraft: { type: 'A320 251N', manufacturer: 'Airbus', reg: 'CS-TVA' }, route: null })
	})

	test('answers /api/vessels with vessels off when there is no key', async () => {
		const res = await ask('/api/vessels?x=1')
		assert.equal(res.status, 200)
		assert.equal(res.headers['cache-control'], 'no-store')
		const body = json(res)
		assert.deepEqual(Object.keys(body), ['now', 'source', 'vessels', 'off'])
		assert.equal(typeof body.now, 'number')
		assert.deepEqual({ ...body, now: 0 }, { now: 0, source: '', vessels: [], off: true })
	})

	test('streams server-sent events', async () => {
		const { status, headers, text } = await new Promise((resolve, reject) => {
			const req = request({ host: HOST, port, path: '/api/stream', agent: false }, (res) => {
				let text = ''
				res.setEncoding('utf8')
				res.on('error', () => {}) // closing the stream below ends it abruptly, on purpose
				res.on('data', (part) => {
					text += part
					if (text.includes('event: aircraft\ndata: ') && text.endsWith('\n\n')) {
						req.destroy()
						resolve({ status: res.statusCode, headers: res.headers, text })
					}
				})
			})
			req.on('error', reject)
			req.end()
		})
		assert.equal(status, 200)
		assert.equal(headers['content-type'], 'text/event-stream')
		assert.ok(text.startsWith('retry: 3000\n\n'))
		const event = text.split('\n\n').find((frame) => frame.startsWith('event: aircraft\n'))
		const data = JSON.parse(event.split('\n')[1].slice('data: '.length))
		assert.equal(data.ac[0].hex, '4ca123')
		// With vessels off, the stream says nothing about them.
		assert.ok(!text.includes('event: vessels'))
	})
})
