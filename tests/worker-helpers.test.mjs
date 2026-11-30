// src/worker-helpers.mjs: the feeder's token check and the edge cache's keys. The rest of the Worker imports
// cloudflare:workers, which plain Node cannot load.
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { timingSafeEqual } from 'node:crypto'
import { cacheKey, feederAllowed } from '../src/worker-helpers.mjs'

describe('feederAllowed', () => {
	// crypto.subtle.timingSafeEqual is Cloudflare's addition to Web Crypto. For these tests it is Node's own
	// constant-time comparison, which has the same contract: equal-length buffers in, a boolean out, and a throw when
	// the lengths differ (so comparing the raw secrets of different lengths, instead of their digests, would show).
	before(() => {
		crypto.subtle.timingSafeEqual = (a, b) => timingSafeEqual(new Uint8Array(a), new Uint8Array(b))
	})
	after(() => {
		delete crypto.subtle.timingSafeEqual
	})

	const TOKEN = 'test-token-not-a-secret'

	test('lets in the token given as a bearer token', async () => {
		assert.equal(await feederAllowed(`Bearer ${TOKEN}`, TOKEN), true)
	})

	test('refuses anything else', async () => {
		for (const header of [null, undefined, '', 'Bearer', 'Bearer ', 'Bearer wrong', `Bearer ${TOKEN.slice(0, -1)}`, `Bearer ${TOKEN}x`, `Bearer ${TOKEN} `, `Bearer  ${TOKEN}`, `Basic ${TOKEN}`, `Bearer ${TOKEN.toUpperCase()}`]) {
			assert.equal(await feederAllowed(header, TOKEN), false, `let in ${JSON.stringify(header)}`)
		}
	})

	test('compares secrets of any length without throwing', async () => {
		assert.equal(await feederAllowed('Bearer x', TOKEN), false)
		assert.equal(await feederAllowed(`Bearer ${'y'.repeat(5000)}`, TOKEN), false)
	})
})

describe('cacheKey', () => {
	const key = (path, origin = 'https://lppt.live') => cacheKey(new URL(path, origin))

	test('keys the snapshot and the weather on their path alone', () => {
		assert.equal(key('/api/aircraft').href, 'https://lppt.live/api/aircraft')
		assert.equal(key('/api/aircraft?bust=1&x=2').href, 'https://lppt.live/api/aircraft')
		assert.equal(key('/api/weather?t=123#frag').href, 'https://lppt.live/api/weather')
	})

	test('keys a flight lookup on its normalised parameters alone', () => {
		const expected = 'https://lppt.live/api/flight?hex=4ca123&callsign=TAP123'
		assert.equal(key('/api/flight?hex=4ca123&callsign=TAP123').href, expected)
		assert.equal(key('/api/flight?hex=4CA123&callsign=tap123').href, expected)
		assert.equal(key('/api/flight?callsign=TAP123&extra=1&hex=4ca123').href, expected)
		assert.equal(key('/api/flight?hex=4ca123').href, 'https://lppt.live/api/flight?hex=4ca123&callsign=')
	})

	test('keeps the origin', () => {
		assert.equal(key('/api/aircraft', 'http://localhost:8787').href, 'http://localhost:8787/api/aircraft')
	})

	test('says false for a flight lookup with bad parameters', () => {
		for (const search of ['', '?hex=zzzzzz', '?hex=4ca123&callsign=TAP/1', '?hex=4ca123&callsign=TAP%3F1', '?hex=4ca123&callsign=ABCDEFGHI']) {
			assert.equal(key(`/api/flight${search}`), false, search)
		}
	})

	test('says null for addresses that are not cached', () => {
		for (const path of ['/api/stream', '/api/ingest', '/api/x', '/api/aircraft/', '/api/flights?hex=4ca123', '/']) {
			assert.equal(key(path), null, path)
		}
	})
})
