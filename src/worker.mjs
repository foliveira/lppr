// Live LPPR on Cloudflare Workers. The files in public/ are served by Workers static assets without running this
// code; only the requests that match no file come here, which in practice is /api/*.
//
// All live data comes from one Durable Object, FeedHub. There is a single instance of it for the whole world, and it
// is the only thing that talks to the upstream services: it asks each of them once per interval and hands the answer
// to every connected browser over a server-sent event stream. So adsb.fi sees one request every two seconds from
// this site while anyone is watching, and none when nobody is.
import { DurableObject } from 'cloudflare:workers'
import { TTL, flightQuery } from './upstream.mjs'
import { SEND_EVERY } from './ais.mjs'
import { Hub, sse } from './hub.mjs'
import { cacheKey, feederAllowed, feederMessage } from './worker-helpers.mjs'

const json = (value, status = 200, cacheControl = 'no-store') =>
	new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', 'cache-control': cacheControl, 'x-content-type-options': 'nosniff' } })

export class FeedHub extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env)
		this.hub = new Hub({
			// The feeder fetches from adsb.fi only while somebody is watching, so it is told when that starts and stops.
			onDemand: (wanted) => this.tellFeeders(wanted ? 'start' : 'stop'),
			feederPresent: () => this.ctx.getWebSockets('feeder').length > 0,
			// Whether the feeder sends vessels is kept on its connection (see webSocketMessage), which outlasts
			// hibernation, so a Hub woken by the next visitor still waits for the feeder's vessels instead of connecting
			// to aisstream.io only to be pushed off it a moment later.
			feederSendsVessels: () => this.ctx.getWebSockets('feeder').some((ws) => ws.deserializeAttachment()?.vessels),
			// The key for aisstream.io, a secret (see wrangler.jsonc). Unlike the feeder's, this connection goes out from
			// here, so it lives only while this object is in memory, which is while someone is watching (and for up to a
			// minute after the last one leaves, if it is open). It cannot be kept through hibernation.
			aisKey: env.AISSTREAM_KEY,
		})
		// The feeder's keep-alive is answered without waking this object, so an idle feeder connection costs nothing.
		this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
	}

	tellFeeders(word) {
		for (const ws of this.ctx.getWebSockets('feeder')) {
			try {
				ws.send(word)
			} catch {}
		}
	}

	// The feeder's connection (see docs/feeder.md). It is the feeder that connects out to here, never the
	// other way round, and the Worker has already checked its token. The socket is accepted for hibernation: while nobody
	// is watching, this object can leave memory and the connection stays open.
	ingest(request) {
		if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'expected a websocket' }, 426)
		for (const old of this.ctx.getWebSockets('feeder')) old.close(1000, 'replaced by a newer connection')
		const pair = new WebSocketPair()
		this.ctx.acceptWebSocket(pair[1], ['feeder'])
		pair[1].send(this.hub.demand ? 'start' : 'stop')
		return new Response(null, { status: 101, webSocket: pair[0] })
	}

	// Each message from the feeder is a snapshot of the aircraft (with `ac`) or of the vessels (with `vessels`), or
	// both at once (see feederMessage in worker-helpers.mjs). Anything else is dropped.
	webSocketMessage(ws, message) {
		const pushed = feederMessage(message)
		if (!pushed) return
		if (pushed.aircraft) this.hub.push(pushed.aircraft)
		if (pushed.vessels) {
			if (!ws.deserializeAttachment()?.vessels) ws.serializeAttachment({ vessels: true })
			this.hub.pushVessels(pushed.vessels)
		}
		// A feeder still sending with nobody watching missed its 'stop' (this object was restarted, say).
		if (!this.hub.demand) ws.send('stop')
	}

	webSocketClose(ws, code) {
		try {
			ws.close(code === 1005 || code === 1006 ? 1000 : code, 'closing')
		} catch {}
	}

	async fetch(request) {
		const url = new URL(request.url)
		try {
			if (url.pathname === '/api/stream') return this.stream(request)
			if (url.pathname === '/api/ingest') return this.ingest(request)
			// Two seconds in a cache, so a browser polling this (or anything hammering it) mostly stops at the edge.
			if (url.pathname === '/api/aircraft') return json(await this.hub.aircraftNow(), 200, `public, max-age=${TTL.aircraft}`)
			if (url.pathname === '/api/weather') return json(await this.hub.weatherNow(), 200, 'public, max-age=60')
			// Five seconds for the vessels, which are sent out no more often than that.
			if (url.pathname === '/api/vessels') return json(this.hub.vesselsNow(), 200, `public, max-age=${SEND_EVERY}`)
			if (url.pathname === '/api/flight') {
				const query = flightQuery(url.searchParams)
				if (!query) return json({ error: 'bad hex or callsign' }, 400)
				const found = await this.hub.flight(query.hex, query.callsign)
				if (!found) return json({ error: 'not an aircraft in view' }, 404)
				return json(found, 200, `public, max-age=${TTL.flight}`)
			}
			return json({ error: 'unknown endpoint' }, 404)
		} catch (err) {
			return json({ error: err.message }, 502)
		}
	}

	// One browser's stream. The open response keeps this object in memory, and with it the Hub's timer; when the
	// last stream closes the Hub stops asking upstream and the object is free to be put to sleep.
	stream(request) {
		// A ceiling far above any real audience, so that opening streams cannot be used to fill this object's memory.
		if (this.hub.subscribers.size >= MAX_STREAMS) return json({ error: 'too many viewers right now' }, 503, 'no-store')
		const encoder = new TextEncoder()
		let leave = () => {}
		const body = new ReadableStream({
			start: (controller) => {
				controller.enqueue(encoder.encode('retry: 3000\n\n'))
				leave = this.hub.subscribe((event, value) => {
					// enqueue throws once the browser has gone, and the Hub drops a subscriber whose send throws. A browser
					// that is still connected but has stopped reading is dropped the same way, before its backlog grows.
					if (controller.desiredSize !== null && controller.desiredSize < -MAX_BACKLOG) {
						controller.close()
						throw new Error('not reading')
					}
					controller.enqueue(encoder.encode(sse(event, value)))
				})
			},
			cancel: () => leave(),
		})
		request.signal?.addEventListener('abort', () => leave())
		return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
	}
}

const MAX_STREAMS = 2000
const MAX_BACKLOG = 30 // unread events: a minute of planes, or about 45 seconds with the vessels

export default {
	async fetch(request, env, ctx) {
		const url = new URL(request.url)
		if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request)
		if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method not allowed' }, 405)

		// The feeder's way in. It exists only when a FEED_TOKEN secret is set, and opens only to that token.
		if (url.pathname === '/api/ingest') {
			if (!env.FEED_TOKEN) return json({ error: 'unknown endpoint' }, 404)
			if (!(await feederAllowed(request.headers.get('authorization'), env.FEED_TOKEN))) return json({ error: 'not allowed' }, 401)
		}

		// The same name always reaches the same object. It is created in western Europe, near Porto and adsb.fi.
		const hub = env.HUB.get(env.HUB.idFromName('lis'), { locationHint: 'weur' })

		// What the edge cache may answer without waking the hub (see cacheKey in worker-helpers.mjs).
		const cached = cacheKey(url)
		if (cached === false) return json({ error: 'bad hex or callsign' }, 400)
		if (cached) {
			const key = new Request(cached)
			const hit = await caches.default.match(key)
			if (hit) return hit
			const res = await hub.fetch(key)
			if (res.ok) ctx.waitUntil(caches.default.put(key, res.clone()))
			return res
		}
		return hub.fetch(request)
	},
}
