// Shared by the tests: a stand-in for fetch, canned upstream answers, and ways to let promises settle and to move a
// mocked clock. Nothing here reaches the network.
import { before, after } from 'node:test'

export const FI = 'opendata.adsb.fi'
export const LOL = 'api.adsb.lol'
export const WX = 'aviationweather.gov'
export const DB = 'api.adsbdb.com'

// Between tests fetch refuses outright, so a test that forgets to stub it fails instead of going online. The real
// fetch is put back when the file is done.
export function refuseNetwork() {
	let real
	before(() => {
		real = globalThis.fetch
		globalThis.fetch = async (input) => {
			throw new Error(`the tests do not use the network (asked for ${input})`)
		}
	})
	after(() => {
		globalThis.fetch = real
	})
}

// Puts `respond(url, init)` in place of fetch for the rest of test `t` and returns the list of URLs asked for, in
// order. Whatever fetch was before is put back when the test ends.
export function stubFetch(t, respond) {
	const previous = globalThis.fetch
	const calls = []
	globalThis.fetch = async (input, init) => {
		const url = input instanceof Request ? input.url : String(input)
		calls.push(url)
		return respond(url, init)
	}
	t.after(() => {
		globalThis.fetch = previous
	})
	return calls
}

export const hostOf = (url) => new URL(url).host
export const count = (calls, host) => calls.filter((url) => hostOf(url) === host).length

// An HTTP answer as an upstream service would send it.
export const answer = (body, status = 200, headers = {}) =>
	new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

// A readsb-style answer, as adsb.fi and adsb.lol send it.
export const readsb = (now = 1_900_000_000_000) => ({
	now,
	ac: [
		{ hex: '4ca123', flight: 'TAP123  ', r: 'CS-TVA', t: 'A20N', desc: 'AIRBUS A-320neo', category: 'A3', lat: 41.26, lon: -8.68, alt_baro: 1200, gs: 140, track: 21, true_heading: 20, baro_rate: -640, squawk: '1234', seen_pos: 0.4 },
		{ hex: '4ca456', flight: 'RYR1', r: 'EI-ABC', t: 'B738', lat: 41.25, lon: -8.68, alt_baro: 'ground', gs: 12, track: 200, seen: 1 },
	],
})

// The same two aircraft as loadAircraft gives them back.
export const snapshot = (now = 1_900_000_000_000, source = 'adsb.fi') => ({
	now,
	source,
	ac: [
		{ hex: '4ca123', flight: 'TAP123', reg: 'CS-TVA', type: 'A20N', desc: 'AIRBUS A-320neo', cat: 'A3', lat: 41.26, lon: -8.68, ground: false, alt: 1200, gs: 140, track: 21, heading: 20, vs: -640, squawk: '1234', seen: 0.4 },
		{ hex: '4ca456', flight: 'RYR1', reg: 'EI-ABC', type: 'B738', desc: '', cat: '', lat: 41.25, lon: -8.68, ground: true, alt: 0, gs: 12, track: 200, heading: null, vs: null, squawk: '', seen: 1 },
	],
})

// One METAR as aviationweather.gov sends it.
export const metar = () => ({
	rawOb: 'METAR LPPR 291200Z 35012G25KT 9999 -RA FEW020 18/12 Q1018',
	reportTime: '2026-11-29T12:00:00.000Z',
	temp: 18,
	dewp: 12,
	wdir: 350,
	wspd: 12,
	wgst: 25,
	visib: '6+',
	altim: 1018,
	wxString: '-RA',
	clouds: [{ cover: 'FEW', base: 2000 }],
	fltCat: 'VFR',
	metarType: 'METAR',
})

// An adsbdb answer for an aircraft and callsign it knows.
const airport = (iata, icao, city, name) => ({ country_iso_name: 'PT', country_name: 'Portugal', elevation: 374, iata_code: iata, icao_code: icao, latitude: 38.78, longitude: -9.13, municipality: city, name })
export const adsbdb = () => ({
	response: {
		aircraft: { type: 'A320 251N', icao_type: 'A20N', manufacturer: 'Airbus', mode_s: '4CA123', registration: 'CS-TVA', registered_owner_country_iso_name: 'PT', registered_owner_country_name: 'Portugal', registered_owner: 'TAP Air Portugal', url_photo: null },
		flightroute: {
			callsign: 'TAP123',
			callsign_iata: 'TP123',
			airline: { name: 'TAP Air Portugal', icao: 'TAP', iata: 'TP' },
			origin: airport('LIS', 'LPPT', 'Lisbon', 'Humberto Delgado Airport'),
			destination: airport('OPO', 'LPPR', 'Porto', 'Francisco Sa Carneiro Airport'),
		},
	},
})

// The same answer as loadFlight gives it back.
export const flightInfo = () => ({
	aircraft: { type: 'A320 251N', manufacturer: 'Airbus', owner: 'TAP Air Portugal', country: 'Portugal', reg: 'CS-TVA' },
	route: {
		airline: 'TAP Air Portugal',
		iata: 'TP123',
		origin: { iata: 'LIS', icao: 'LPPT', city: 'Lisbon', name: 'Humberto Delgado Airport', country: 'Portugal' },
		destination: { iata: 'OPO', icao: 'LPPR', city: 'Porto', name: 'Francisco Sa Carneiro Airport', country: 'Portugal' },
	},
})

// All four services answering normally. `overrides` maps a host to its own `respond(url)`.
export const services =
	(overrides = {}) =>
	(url) => {
		const host = hostOf(url)
		if (overrides[host]) return overrides[host](url)
		if (host === FI || host === LOL) return answer(readsb())
		if (host === WX) return answer([metar()])
		if (host === DB) return answer(adsbdb())
		throw new TypeError(`no such service in the tests: ${host}`)
	}

// Lets every promise that can settle now do so (the stubbed requests answer at once). Only setTimeout, setInterval
// and Date are ever mocked, so setImmediate runs for real, after the microtask queue has emptied.
export async function settle() {
	for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve))
}

// Mocks the timers and the clock for test `t`. Each call starts a day after the previous one, because
// src/upstream.mjs remembers for the whole process when each feed may next be asked; starting beyond anything an
// earlier test could have set keeps the tests independent of each other. Returns the start time.
let epoch = Date.UTC(2030, 0, 1)
export function mockClock(t) {
	epoch += 24 * 3600 * 1000
	t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: epoch })
	return epoch
}

// Moves the mocked clock on by `ms`, half a second at a time, letting promises settle after each step, so that a
// timer booked by something that finished during a step fires at its proper time.
export async function advance(t, ms) {
	for (let left = ms; left > 0; left -= 500) {
		t.mock.timers.tick(Math.min(500, left))
		await settle()
	}
}
