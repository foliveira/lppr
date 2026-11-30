// Loaded with `node --import` ahead of server.mjs by tests/server.test.mjs. The server would otherwise ask the real
// upstream services; with this it gets canned answers and never reaches the network. A host without an answer here
// fails like an unreachable one, and a WebSocket cannot be opened at all.
const json = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

const ANSWERS = {
	'opendata.adsb.fi': () => json({ now: 1_900_000_000_000, ac: [{ hex: '4ca123', flight: 'TAP123  ', r: 'CS-TVA', t: 'A20N', lat: 38.79, lon: -9.13, alt_baro: 1200 }] }),
	'aviationweather.gov': () => json([{ rawOb: 'METAR LPPT 291200Z 35012KT CAVOK 18/12 Q1018 (canned)', temp: 18, altim: 1018 }]),
	'api.adsbdb.com': () => json({ response: { aircraft: { type: 'A320 251N', manufacturer: 'Airbus', registration: 'CS-TVA' } } }),
}

globalThis.fetch = async (input) => {
	const url = new URL(input instanceof Request ? input.url : String(input))
	const respond = ANSWERS[url.host]
	if (!respond) throw new TypeError(`fetch failed: no canned answer for ${url.host}`)
	return respond()
}

// The vessels' WebSocket to aisstream.io refuses too, should a key ever reach the server under test.
globalThis.WebSocket = class {
	constructor(url) {
		throw new TypeError(`the tests do not use the network (asked to connect to ${url})`)
	}
}
