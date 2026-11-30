// The three live data sources, each as a plain function that asks upstream once and returns the trimmed answer.
// Caching is left to the caller, because it differs between the Node server (memory) and the Cloudflare Worker
// (the edge cache). Only `fetch` and other web standards are used here, so both can import this file.

export const AIRPORT = { lat: 41.2481, lon: -8.6814, icao: 'LPPR' }
const RADIUS_NM = 9 // reaches the far corners of the map, which runs 13 km south of the airport
const UA = 'airport-map/0.1'

// How long each answer may be reused, in seconds.
export const TTL = { aircraft: 2, weather: 300, flight: 6 * 3600 }

// A callsign as transponders send it. They pad it to eight characters with '@', which stands for a blank, so an
// aircraft that sends none arrives as '@@@@@@@@'. Both are read as spaces and trimmed away.
export const callsign = (value) => (typeof value === 'string' ? value.replace(/@/g, ' ').trim() : '')

async function getJson(url, ms = 8000) {
	const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(ms) })
	if (!res.ok) throw Object.assign(new Error(`${new URL(url).host} answered ${res.status}`), { status: res.status, retryAfter: +res.headers.get('retry-after') || 0 })
	return res.json()
}

// Community ADS-B networks that serve the same readsb-style JSON, in order of preference. `every` is the shortest
// time in seconds between two requests to that feed that its limits allow:
// - adsb.fi asks for at most one request a second, but answers 403 to Cloudflare Workers.
// - adsb.lol allows 500 requests a day per address (its x-ratelimit headers say so), which is one every 173 s. It is
//   a last resort that keeps the map from being empty, not a live feed.
const FEEDS = [
	{ name: 'adsb.fi', every: 2, url: `https://opendata.adsb.fi/api/v3/lat/${AIRPORT.lat}/lon/${AIRPORT.lon}/dist/${RADIUS_NM}` },
	{ name: 'adsb.lol', every: 180, url: `https://api.adsb.lol/v2/point/${AIRPORT.lat}/${AIRPORT.lon}/${RADIUS_NM}` },
]
// When each feed may next be asked. A feed that refuses us is left alone for a while instead of being asked again
// every two seconds: 15 minutes after a 403, and after a 429 for as long as it says, or 5 minutes.
const notBefore = FEEDS.map(() => 0)

export async function loadAircraft() {
	let data = null
	let source = ''
	const errors = []
	for (let at = 0; at < FEEDS.length && !data; at++) {
		const feed = FEEDS[at]
		if (Date.now() < notBefore[at]) {
			errors.push(`${feed.name} is resting`)
			continue
		}
		notBefore[at] = Date.now() + feed.every * 1000 - 200
		try {
			const answer = await getJson(feed.url, 5000)
			if (!Array.isArray(answer.ac || answer.aircraft)) throw new Error(`${feed.name} sent no aircraft list`)
			data = answer
			source = feed.name
		} catch (err) {
			errors.push(err.status || err.message.startsWith(feed.name) ? err.message : `${feed.name}: ${err.message}`)
			if (err.status === 403) notBefore[at] = Date.now() + 15 * 60000
			else if (err.status === 429) notBefore[at] = Date.now() + (err.retryAfter || 300) * 1000
		}
	}
	if (!data) throw new Error(errors.join('; '))
	const now = data.now || Date.now()
	const ac = []
	for (const a of data.ac || data.aircraft || []) {
		if (typeof a.lat !== 'number' || typeof a.lon !== 'number') continue
		const ground = a.alt_baro === 'ground'
		ac.push({
			hex: a.hex,
			flight: callsign(a.flight),
			reg: a.r || '',
			type: a.t || '',
			desc: a.desc || '',
			cat: a.category || '',
			lat: a.lat,
			lon: a.lon,
			ground,
			alt: ground ? 0 : (a.alt_baro ?? a.alt_geom ?? null),
			gs: a.gs ?? null,
			track: a.track ?? null,
			heading: a.true_heading ?? a.mag_heading ?? null,
			vs: a.baro_rate ?? a.geom_rate ?? null,
			squawk: a.squawk || '',
			seen: a.seen_pos ?? a.seen ?? 0,
		})
	}
	return { now, source, ac }
}

export async function loadWeather() {
	const [metar] = await getJson(`https://aviationweather.gov/api/data/metar?ids=${AIRPORT.icao}&format=json`)
	if (!metar) throw new Error('no METAR')
	return {
		raw: metar.rawOb,
		time: metar.reportTime,
		temp: metar.temp,
		dewp: metar.dewp,
		wdir: metar.wdir,
		wspd: metar.wspd,
		wgst: metar.wgst ?? null,
		visib: metar.visib,
		qnh: metar.altim,
		wx: metar.wxString || '',
		clouds: metar.clouds || [],
		cat: metar.fltCat || '',
	}
}

// A snapshot that arrived from outside (pushed by the feeder) rebuilt field by field, so that only values of the
// expected kinds reach the browsers whatever was sent. Returns null if it is not a snapshot at all.
export function cleanSnapshot(data) {
	if (!data || typeof data !== 'object' || !Array.isArray(data.ac) || data.ac.length > 400) return null
	const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '')
	const number = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
	const ac = []
	for (const a of data.ac) {
		// RegExp.test turns its argument into a string, so the type is checked first: 123456 or ['4ca123'] would pass.
		if (!a || typeof a !== 'object' || typeof a.hex !== 'string' || !/^~?[0-9a-f]{6}$/.test(a.hex) || number(a.lat) === null || number(a.lon) === null) continue
		ac.push({
			hex: a.hex,
			flight: callsign(text(a.flight, 8)),
			reg: text(a.reg, 12),
			type: text(a.type, 4),
			desc: text(a.desc, 60),
			cat: text(a.cat, 2),
			lat: a.lat,
			lon: a.lon,
			ground: a.ground === true,
			alt: number(a.alt),
			gs: number(a.gs),
			track: number(a.track),
			heading: number(a.heading),
			vs: number(a.vs),
			squawk: text(a.squawk, 4),
			seen: number(a.seen) ?? 0,
		})
	}
	return { now: number(data.now) ?? Date.now(), source: text(data.source, 20), ac }
}

// The values accepted for a flight lookup. Both end up in an upstream URL, so nothing else gets through.
export function flightQuery(params) {
	const hex = (params.get('hex') || '').toLowerCase()
	const callsign = (params.get('callsign') || '').toUpperCase()
	return /^[0-9a-f]{6}$/.test(hex) && /^[A-Z0-9]{0,8}$/.test(callsign) ? { hex, callsign } : null
}

// Route and airframe from adsbdb. An aircraft or callsign it does not know is an ordinary answer with nulls, which
// callers cache too, so the same unknown is not asked for on every click. A network failure or a server error
// throws.
export async function loadFlight(hex, callsign) {
	const ask = async (query) => {
		const res = await fetch(`https://api.adsbdb.com/v0/aircraft/${hex}${query}`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) })
		const body = await res.json().catch(() => null)
		// An unknown aircraft or callsign is a 404 with a JSON body. A server error, or an answer that is not JSON at
		// all (a proxy's error page), is a failure and must not be mistaken for "unknown".
		if (res.status >= 500 || body === null) throw new Error(`api.adsbdb.com answered ${res.status}`)
		return body.response && typeof body.response === 'object' ? body.response : null
	}
	// Asked for with a callsign it does not know, adsbdb answers with nothing at all, so the airframe is then asked
	// for on its own.
	const r = (callsign && (await ask(`?callsign=${callsign}`))) || (await ask(''))
	if (!r) return { aircraft: null, route: null }
	const a = r.aircraft
	const f = r.flightroute
	const place = (p) => p && { iata: p.iata_code, icao: p.icao_code, city: p.municipality, name: p.name, country: p.country_name }
	return {
		aircraft: a ? { type: a.type, manufacturer: a.manufacturer, owner: a.registered_owner, country: a.registered_owner_country_name, reg: a.registration } : null,
		route: f ? { airline: f.airline?.name || '', iata: f.callsign_iata || '', origin: place(f.origin), destination: place(f.destination) } : null,
	}
}
