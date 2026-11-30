// Parts of the Worker's request handling that use nothing but web standards. They are kept out of worker.mjs, which
// imports cloudflare:workers, so that plain Node can load them and the tests can check them.
import { cleanSnapshot, flightQuery } from './upstream.mjs'
import { cleanVessels } from './ais.mjs'

// Whether an Authorization header carries the feeder's token.
export async function feederAllowed(authorization, token) {
	const given = (authorization || '').replace(/^Bearer /, '')
	return given !== '' && (await sameSecret(given, token))
}

// Compares two secrets without the time taken giving away how much of a guess was right.
// crypto.subtle.timingSafeEqual is Cloudflare's addition to Web Crypto.
async function sameSecret(a, b) {
	const encoder = new TextEncoder()
	const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', encoder.encode(a)), crypto.subtle.digest('SHA-256', encoder.encode(b))])
	return crypto.subtle.timingSafeEqual(x, y)
}

// One message from the feeder, read: the aircraft snapshot (with `ac`) and the vessel snapshot (with `vessels`) it
// carries, each checked field by field, or null for one it does not carry. Null for the whole message if it carries
// neither, is not JSON, or is too long to be a snapshot at all.
export function feederMessage(message) {
	if (typeof message !== 'string' || message.length > 300000) return null
	let data
	try {
		data = JSON.parse(message)
	} catch {
		return null
	}
	const aircraft = cleanSnapshot(data)
	const vessels = cleanVessels(data)
	return aircraft || vessels ? { aircraft, vessels } : null
}

// The address the edge cache keeps an answer under: the polled snapshots and weather for the seconds they stay
// current, and route lookups for their six hours. It is rebuilt from the accepted parameters only, so extra ones
// cannot be used to get past the cache. null for an address that is not cached, false for a flight lookup with bad
// parameters.
export function cacheKey(url) {
	if (['/api/aircraft', '/api/weather', '/api/vessels'].includes(url.pathname)) return new URL(url.pathname, url.origin)
	if (url.pathname !== '/api/flight') return null
	const query = flightQuery(url.searchParams)
	return query ? new URL(`/api/flight?hex=${query.hex}&callsign=${query.callsign}`, url.origin) : false
}
