// The upstream requests in src/upstream.mjs, against a stubbed fetch: loadAircraft (two feeds, with rest periods),
// loadWeather and loadFlight.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { FI, LOL, WX, DB, adsbdb, answer, count, flightInfo, hostOf, metar, readsb, refuseNetwork, snapshot, stubFetch } from './helpers.mjs'

refuseNetwork()

// src/upstream.mjs keeps, for the whole process, when each aircraft feed may next be asked. Each test imports its own
// copy (a different query string makes a separate module), so no test sees what another left behind.
let copies = 0
const fresh = () => import(`../src/upstream.mjs?copy=${++copies}`)

// Mocks the clock and returns `at(ms)`, which sets it to `ms` after the start.
function clock(t, start = Date.UTC(2030, 0, 1)) {
	t.mock.timers.enable({ apis: ['Date'], now: start })
	return (ms) => t.mock.timers.setTime(start + ms)
}

const feeds = ({ fi = () => answer(readsb()), lol = () => answer(readsb()) } = {}) =>
	(url) => (hostOf(url) === FI ? fi(url) : hostOf(url) === LOL ? lol(url) : Promise.reject(new TypeError(`unexpected ${url}`)))

describe('loadAircraft', () => {
	test("reads a callsign of '@' as none", async (t) => {
		const { loadAircraft } = await fresh()
		clock(t)
		stubFetch(t, () => answer({ now: 1, ac: [{ hex: '4ca123', lat: 41.25, lon: -8.68, flight: '@@@@@@@@', r: 'CS-TJE' }] }))
		const { ac } = await loadAircraft()
		assert.equal(ac[0].flight, '')
		assert.equal(ac[0].reg, 'CS-TJE')
	})

	test('maps a readsb answer to the trimmed shape', async (t) => {
		const { loadAircraft, cleanSnapshot } = await fresh()
		clock(t)
		const calls = stubFetch(t, () =>
			answer({
				now: 1_900_000_000_123,
				total: 5,
				ac: [
					{ hex: '4ca123', flight: 'TAP123  ', r: 'CS-TVA', t: 'A20N', desc: 'AIRBUS A-320neo', category: 'A3', lat: 41.26, lon: -8.68, alt_baro: 1200, alt_geom: 1300, gs: 140, track: 21, true_heading: 20, mag_heading: 22, baro_rate: -640, geom_rate: -600, squawk: '1234', seen_pos: 0.4, seen: 0.1, rssi: -20, messages: 999 },
					{ hex: '4ca456', flight: 'RYR1', lat: 41.25, lon: -8.68, alt_baro: 'ground', alt_geom: 400, gs: 12 },
					{ hex: '4ca789', flight: 'NOPOS', alt_baro: 3000 },
					{ hex: '4caabc', lat: '41.2', lon: -8.6, alt_baro: 3000 },
					{ hex: '~2a0001', lat: 41.26, lon: -8.69, alt_geom: 2500, mag_heading: 90, geom_rate: 128, seen: 3 },
				],
			}),
		)
		const got = await loadAircraft()
		assert.deepEqual(calls, ['https://opendata.adsb.fi/api/v3/lat/41.2481/lon/-8.6814/dist/9'])
		const blank = { reg: '', type: '', desc: '', cat: '', squawk: '' }
		assert.deepEqual(got, {
			now: 1_900_000_000_123,
			source: 'adsb.fi',
			ac: [
				{ hex: '4ca123', flight: 'TAP123', reg: 'CS-TVA', type: 'A20N', desc: 'AIRBUS A-320neo', cat: 'A3', lat: 41.26, lon: -8.68, ground: false, alt: 1200, gs: 140, track: 21, heading: 20, vs: -640, squawk: '1234', seen: 0.4 },
				{ ...blank, hex: '4ca456', flight: 'RYR1', lat: 41.25, lon: -8.68, ground: true, alt: 0, gs: 12, track: null, heading: null, vs: null, seen: 0 },
				{ ...blank, hex: '~2a0001', flight: '', lat: 41.26, lon: -8.69, ground: false, alt: 2500, gs: null, track: null, heading: 90, vs: 128, seen: 3 },
			],
		})
		// The feeder sends snapshots of this same shape, and the Worker must let them through untouched.
		assert.deepEqual(cleanSnapshot(got), got)
	})

	test("reads an older answer's aircraft list, and takes the current time when it has none", async (t) => {
		const { loadAircraft } = await fresh()
		clock(t, 1_950_000_000_000)
		const { ac } = readsb()
		stubFetch(t, () => answer({ aircraft: ac }))
		assert.deepEqual(await loadAircraft(), { ...snapshot(1_950_000_000_000), source: 'adsb.fi' })
	})

	test('falls back to adsb.lol when adsb.fi answers 403, and leaves adsb.fi alone for 15 minutes', async (t) => {
		const { loadAircraft } = await fresh()
		const at = clock(t)
		let fiRefuses = true
		const calls = stubFetch(t, feeds({ fi: () => (fiRefuses ? answer({ error: 'forbidden' }, 403) : answer(readsb())) }))
		const hosts = () => calls.map(hostOf)

		assert.equal((await loadAircraft()).source, 'adsb.lol')
		assert.deepEqual(hosts(), [FI, LOL])

		// Two seconds on, adsb.fi is resting after its 403 and adsb.lol is within its 180 s, so nobody is asked.
		at(2000)
		await assert.rejects(loadAircraft(), { message: 'adsb.fi is resting; adsb.lol is resting' })
		assert.deepEqual(hosts(), [FI, LOL])

		at(180_000)
		assert.equal((await loadAircraft()).source, 'adsb.lol')
		at(15 * 60_000 - 1)
		assert.equal((await loadAircraft()).source, 'adsb.lol')
		assert.deepEqual(hosts(), [FI, LOL, LOL, LOL])

		fiRefuses = false
		at(15 * 60_000)
		assert.equal((await loadAircraft()).source, 'adsb.fi')
		assert.deepEqual(hosts(), [FI, LOL, LOL, LOL, FI])
	})

	test('after a 429, a feed rests for as long as retry-after says', async (t) => {
		const { loadAircraft } = await fresh()
		const at = clock(t)
		const calls = stubFetch(t, feeds({ fi: () => answer('', 429, { 'retry-after': '30' }), lol: () => answer('', 500) }))
		await assert.rejects(loadAircraft())
		assert.equal(count(calls, FI), 1)
		at(29_999)
		await assert.rejects(loadAircraft(), /adsb\.fi is resting/)
		assert.equal(count(calls, FI), 1)
		at(30_000)
		await assert.rejects(loadAircraft(), /opendata\.adsb\.fi answered 429/)
		assert.equal(count(calls, FI), 2)
	})

	test('after a 429 without a usable retry-after, a feed rests five minutes', async (t) => {
		let headers
		const calls = stubFetch(t, feeds({ fi: () => answer('', 429, headers), lol: () => answer('', 500) }))
		for (headers of [{}, { 'retry-after': 'soon' }, { 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' }, { 'retry-after': '0' }]) {
			const { loadAircraft } = await fresh()
			const at = clock(t)
			const before = count(calls, FI)
			await assert.rejects(loadAircraft())
			at(299_999)
			await assert.rejects(loadAircraft(), /adsb\.fi is resting/)
			assert.equal(count(calls, FI), before + 1, JSON.stringify(headers))
			at(300_000)
			await assert.rejects(loadAircraft(), /opendata\.adsb\.fi answered 429/)
			assert.equal(count(calls, FI), before + 2, JSON.stringify(headers))
			t.mock.timers.reset()
		}
	})

	test('asks adsb.lol at most once every 180 seconds, and adsb.fi at most once every 2', async (t) => {
		const { loadAircraft } = await fresh()
		const at = clock(t)
		let fiUp = false
		const calls = stubFetch(t, feeds({ fi: () => (fiUp ? answer(readsb()) : answer('', 500)) }))

		assert.equal((await loadAircraft()).source, 'adsb.lol')
		for (const ms of [2000, 60_000, 120_000, 179_799]) {
			at(ms)
			await assert.rejects(loadAircraft(), { message: 'opendata.adsb.fi answered 500; adsb.lol is resting' })
		}
		assert.equal(count(calls, LOL), 1)
		assert.equal(count(calls, FI), 5)
		at(180_000)
		assert.equal((await loadAircraft()).source, 'adsb.lol')
		assert.equal(count(calls, LOL), 2)

		// adsb.fi, once it answers, is not asked again within two seconds; the next feed is tried instead.
		fiUp = true
		at(400_000)
		assert.equal((await loadAircraft()).source, 'adsb.fi')
		at(401_000)
		assert.equal((await loadAircraft()).source, 'adsb.lol')
		at(402_000)
		assert.equal((await loadAircraft()).source, 'adsb.fi')
		assert.deepEqual(calls.slice(-3).map(hostOf), [FI, LOL, FI])
	})

	test('throws, naming each feed, when none answers', async (t) => {
		const { loadAircraft } = await fresh()
		clock(t)
		stubFetch(t, feeds({ fi: () => answer('', 500), lol: () => answer({ error: 'busy' }, 503) }))
		await assert.rejects(loadAircraft(), { message: 'opendata.adsb.fi answered 500; api.adsb.lol answered 503' })
	})

	test('throws when a feed answers without an aircraft list', async (t) => {
		const { loadAircraft } = await fresh()
		clock(t)
		stubFetch(t, feeds({ fi: () => answer({ msg: 'no' }), lol: () => answer({ ac: 'none' }) }))
		await assert.rejects(loadAircraft(), { message: 'adsb.fi sent no aircraft list; adsb.lol sent no aircraft list' })
	})

	test('names each feed when the request itself fails', async (t) => {
		const { loadAircraft } = await fresh()
		clock(t)
		stubFetch(t, () => Promise.reject(new TypeError('fetch failed')))
		await assert.rejects(loadAircraft(), { message: 'adsb.fi: fetch failed; adsb.lol: fetch failed' })
	})
})

describe('loadWeather', () => {
	test('maps the METAR fields', async (t) => {
		const { loadWeather } = await fresh()
		const calls = stubFetch(t, () => answer([metar(), { rawOb: 'an older one' }]))
		assert.deepEqual(await loadWeather(), {
			raw: 'METAR LPPR 291200Z 35012G25KT 9999 -RA FEW020 18/12 Q1018',
			time: '2026-11-29T12:00:00.000Z',
			temp: 18,
			dewp: 12,
			wdir: 350,
			wspd: 12,
			wgst: 25,
			visib: '6+',
			qnh: 1018,
			wx: '-RA',
			clouds: [{ cover: 'FEW', base: 2000 }],
			cat: 'VFR',
		})
		assert.deepEqual(calls, ['https://aviationweather.gov/api/data/metar?ids=LPPR&format=json'])
	})

	test('fills in what a quiet METAR leaves out', async (t) => {
		const { loadWeather } = await fresh()
		const { wgst, wxString, clouds, fltCat, ...quiet } = metar()
		stubFetch(t, () => answer([quiet]))
		const got = await loadWeather()
		assert.deepEqual({ wgst: got.wgst, wx: got.wx, clouds: got.clouds, cat: got.cat }, { wgst: null, wx: '', clouds: [], cat: '' })
	})

	test('throws when there is no METAR, an error status, or no answer', async (t) => {
		const { loadWeather } = await fresh()
		let respond = () => answer([])
		stubFetch(t, () => respond())
		await assert.rejects(loadWeather(), { message: 'no METAR' })
		respond = () => answer('<html>', 502)
		await assert.rejects(loadWeather(), { message: `${WX} answered 502` })
		respond = () => Promise.reject(new TypeError('fetch failed'))
		await assert.rejects(loadWeather(), { message: 'fetch failed' })
	})
})

describe('loadFlight', () => {
	test('maps the route and airframe', async (t) => {
		const { loadFlight } = await fresh()
		const calls = stubFetch(t, () => answer(adsbdb()))
		assert.deepEqual(await loadFlight('4ca123', 'TAP123'), flightInfo())
		assert.deepEqual(calls, ['https://api.adsbdb.com/v0/aircraft/4ca123?callsign=TAP123'])
	})

	test('asks for the airframe alone when adsbdb does not know the callsign', async (t) => {
		const { loadFlight } = await fresh()
		const { aircraft } = adsbdb().response
		const calls = stubFetch(t, (url) => (url.includes('?callsign=') ? answer({ response: 'unknown callsign' }, 404) : answer({ response: { aircraft } })))
		assert.deepEqual(await loadFlight('4ca123', 'XYZ999'), { aircraft: flightInfo().aircraft, route: null })
		assert.deepEqual(calls, ['https://api.adsbdb.com/v0/aircraft/4ca123?callsign=XYZ999', 'https://api.adsbdb.com/v0/aircraft/4ca123'])
	})

	test('asks once, without a callsign, for an aircraft that has none', async (t) => {
		const { loadFlight } = await fresh()
		const { aircraft } = adsbdb().response
		const calls = stubFetch(t, () => answer({ response: { aircraft } }))
		assert.deepEqual(await loadFlight('4ca123', ''), { aircraft: flightInfo().aircraft, route: null })
		assert.deepEqual(calls, ['https://api.adsbdb.com/v0/aircraft/4ca123'])
	})

	test('gives nulls for an aircraft adsbdb does not know', async (t) => {
		const { loadFlight } = await fresh()
		const calls = stubFetch(t, () => answer({ response: 'unknown aircraft' }, 404))
		assert.deepEqual(await loadFlight('4ca123', 'TAP123'), { aircraft: null, route: null })
		assert.equal(count(calls, DB), 2)
	})

	test('throws on a network failure', async (t) => {
		const { loadFlight } = await fresh()
		stubFetch(t, () => Promise.reject(new TypeError('fetch failed')))
		await assert.rejects(loadFlight('4ca123', 'TAP123'), { message: 'fetch failed' })
		await assert.rejects(loadFlight('4ca123', ''), { message: 'fetch failed' })
	})

	test('throws when adsbdb itself fails', async (t) => {
		const { loadFlight } = await fresh()
		stubFetch(t, () => answer('<html>Bad gateway</html>', 502, { 'content-type': 'text/html' }))
		await assert.rejects(loadFlight('4ca123', 'TAP123'), { message: 'api.adsbdb.com answered 502' })
	})
})
