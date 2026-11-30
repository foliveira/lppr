// The vessels, from the AIS messages that ships and boats send by radio, as aisstream.io relays them over one
// WebSocket. This file reads those messages into a table of vessels and keeps the one connection; the Hub decides
// when the connection is wanted and shares the table with the browsers. Only web standards are used here
// (WebSocket, TextDecoder, timers), so the Node server and the Cloudflare Worker can both import it.

export const AIS_URL = 'wss://stream.aisstream.io/v0/stream'
export const AIS_SOURCE = 'aisstream.io'

// The area asked for: the drawn map, which runs from 41.130 to 41.275 north and from 8.745 to 8.575 west, and about
// a kilometre more on each side so that a ship is known just before it sails in. aisstream.io sends only what is
// inside, so keeping this small is how the site avoids asking for more than it shows.
export const BOX = { south: 41.121, west: -8.757, north: 41.284, east: -8.563 }
// A position a little outside the box is still taken, as a ship on the edge can report itself just across it.
const SLACK = 0.005

// The only messages asked for: positions from the two classes of transponder, and the names, types and sizes.
export const MESSAGE_TYPES = ['PositionReport', 'StandardClassBPositionReport', 'ExtendedClassBPositionReport', 'ShipStaticData', 'StaticDataReport']

// The message that opens a subscription. aisstream.io closes the connection unless it comes within 3 seconds.
export const subscription = (key) => ({ APIKey: key, BoundingBoxes: [[[BOX.south, BOX.west], [BOX.north, BOX.east]]], FilterMessageTypes: MESSAGE_TYPES })

// Seconds between two vessel events, which is also how long /api/vessels may be kept in a cache.
export const SEND_EVERY = 5

// How much is held. A moored ship with a class A transponder reports only every 3 minutes, and a class B one
// every 3 minutes at rest too, so a position is kept for 15 minutes before the vessel is taken off the map. Names,
// types and sizes come only every 6 minutes, so they are kept for a day: a vessel that comes back is known at once.
const MAX_VESSELS = 500
const POSITION_FOR = 15 * 60_000
const KNOWN_FOR = 24 * 3600_000
const MAX_KNOWN = 2000

// Each check below returns the value if it is of the right kind and inside the range AIS allows, and null (or '')
// otherwise. AIS marks a value it does not have with one just outside its range (a speed of 102.3, a course of
// 360, a heading of 511, a latitude of 91), so those become null too.
const number = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const range = (v, min, below) => (typeof v === 'number' && v >= min && v < below ? v : null)
const whole = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : null)
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
// Names and destinations come padded with spaces or with '@', which stands for a blank. Tabs and line breaks become
// spaces, and other control characters (and invisible formatting ones) are taken out, so that nothing can break the
// text it is shown in.
const text = (v, max) => (typeof v === 'string' ? v.replace(/\s/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/[@ ]+/g, ' ').trim().slice(0, max).trimEnd() : '')
const shipType = (v) => whole(v, 1, 99)
const draught = (v) => (typeof v === 'number' && v > 0 && v <= 25.5 ? v : null)
const imo = (v) => whole(v, 1_000_000, 9_999_999)
// To the bow, to the stern, to port and to starboard from the antenna, in metres. All four zero means not known.
const dims = (a, b, c, d) => {
	const dim = [whole(a, 0, 511), whole(b, 0, 511), whole(c, 0, 63), whole(d, 0, 63)]
	return dim.includes(null) || dim.every((m) => m === 0) ? null : dim
}
// An MMSI is nine digits. aisstream.io sends it as a number, and sometimes as a string too.
const mmsiOf = (v) => (whole(v, 100_000_000, 999_999_999) ? String(v) : typeof v === 'string' && /^\d{9}$/.test(v) ? v : null)
const inBox = (lat, lon) =>
	typeof lat === 'number' && typeof lon === 'number' && lat >= BOX.south - SLACK && lat <= BOX.north + SLACK && lon >= BOX.west - SLACK && lon <= BOX.east + SLACK

// One message from aisstream.io read into what it says about one vessel: its MMSI, and a position, facts about
// the vessel (`about`), or both. `alias` is the name aisstream.io puts with every message, which it remembers from
// earlier ones. Returns null for anything that says nothing usable. It never throws, whatever it is given.
export function readMessage(message) {
	if (!isObject(message) || !MESSAGE_TYPES.includes(message.MessageType)) return null
	const kind = message.MessageType
	const body = isObject(message.Message) ? message.Message[kind] : null
	if (!isObject(body)) return null
	const meta = isObject(message.MetaData) ? message.MetaData : {}
	const mmsi = mmsiOf(body.UserID) ?? mmsiOf(meta.MMSI) ?? mmsiOf(meta.MMSI_String)
	if (!mmsi) return null
	const heard = { mmsi, position: null, about: null, alias: text(meta.ShipName, 20) }
	if (kind.endsWith('PositionReport') && body.Valid !== false) {
		const lat = number(body.Latitude) ?? number(meta.Latitude) ?? number(meta.latitude)
		const lon = number(body.Longitude) ?? number(meta.Longitude) ?? number(meta.longitude)
		if (inBox(lat, lon)) {
			heard.position = { lat, lon, sog: range(body.Sog, 0, 102.3), cog: range(body.Cog, 0, 360), heading: range(body.TrueHeading, 0, 360) }
			// Only class A transponders say what the vessel is doing (under way, at anchor, moored and so on).
			if (kind === 'PositionReport') heard.position.nav = whole(body.NavigationalStatus, 0, 15)
		}
	}
	const d = isObject(body.Dimension) ? body.Dimension : {}
	if (kind === 'ExtendedClassBPositionReport' && body.Valid !== false) heard.about = { name: text(body.Name, 20), type: shipType(body.Type), dim: dims(d.A, d.B, d.C, d.D) }
	if (kind === 'ShipStaticData' && body.Valid !== false) {
		heard.about = { name: text(body.Name, 20), callsign: text(body.CallSign, 7), type: shipType(body.Type), dim: dims(d.A, d.B, d.C, d.D), draught: draught(body.MaximumStaticDraught), dest: text(body.Destination, 20), imo: imo(body.ImoNumber) }
	}
	if (kind === 'StaticDataReport') {
		// A class B transponder sends its facts in two parts: A with the name, B with the type, callsign and size.
		// Each says whether it is the one filled in; PartNumber is the fallback.
		const partB = body.PartNumber === true || body.PartNumber === 1
		const filled = (report, wanted) => isObject(report) && (typeof report.Valid === 'boolean' ? report.Valid : wanted)
		const a = body.ReportA
		const b = body.ReportB
		const about = {}
		if (filled(a, !partB)) about.name = text(a.Name, 20)
		if (filled(b, partB)) {
			const bd = isObject(b.Dimension) ? b.Dimension : {}
			Object.assign(about, { type: shipType(b.ShipType), callsign: text(b.CallSign, 7), dim: dims(bd.A, bd.B, bd.C, bd.D) })
		}
		if (Object.keys(about).length) heard.about = about
	}
	return heard.position || heard.about || heard.alias ? heard : null
}

// The table of vessels: where each was last heard, and what is known about it, both keyed by MMSI. Each map is
// kept in the order its entries were last touched, so the first entry is always the one heard from longest ago.
export const newTable = () => ({ positions: new Map(), about: new Map() })

const FIELDS = ['name', 'callsign', 'type', 'dim', 'draught', 'dest', 'imo']
const unknown = (v) => v === undefined || v === null || v === ''
const same = (a, b) => (Array.isArray(a) && Array.isArray(b) ? a.join() === b.join() : a === b)

// Adds what is known about a vessel to what was known before. A value that is not known never wipes out one that
// is, so the facts from different messages add up whichever arrives first. Returns true if anything changed.
function remember(table, mmsi, about, alias, now) {
	const old = table.about.get(mmsi)
	const next = old ? { ...old } : { name: '', callsign: '', type: null, dim: null, draught: null, dest: '', imo: null, at: now }
	let changed = false
	for (const field of FIELDS) {
		const value = about?.[field]
		if (unknown(value) || same(next[field], value)) continue
		next[field] = value
		changed = true
	}
	// aisstream.io's own name for the vessel is used until the vessel has sent its own.
	if (!next.name && alias) {
		next.name = alias
		changed = true
	}
	if (!old && !changed) return false
	next.at = now
	table.about.delete(mmsi)
	table.about.set(mmsi, next)
	if (table.about.size > MAX_KNOWN) table.about.delete(table.about.keys().next().value)
	return changed
}

function place(table, mmsi, position, now) {
	const old = table.positions.get(mmsi)
	table.positions.delete(mmsi)
	// A class B transponder never sends a navigational status, so one that was sent before is kept.
	table.positions.set(mmsi, { ...position, nav: position.nav === undefined ? (old?.nav ?? null) : position.nav, at: now })
	if (table.positions.size > MAX_VESSELS) table.positions.delete(table.positions.keys().next().value)
	// A vessel still being heard keeps what is known about it.
	const about = table.about.get(mmsi)
	if (about) {
		about.at = now
		table.about.delete(mmsi)
		table.about.set(mmsi, about)
	}
}

// Folds one message from aisstream.io into `table`, as heard at time `now` (the time it arrived here: the times in
// the messages are not used). It reads no clock, does no I/O and never throws; the table is the only thing it
// changes. Returns true when what the map shows has changed: a vessel heard again, a new one, or new facts about
// one that is on the map.
export function foldMessage(table, message, now) {
	const heard = readMessage(message)
	if (!heard) return false
	const known = remember(table, heard.mmsi, heard.about, heard.alias, now)
	if (heard.position) place(table, heard.mmsi, heard.position, now)
	return Boolean(heard.position) || (known && table.positions.has(heard.mmsi))
}

// Puts vessels pushed in from outside (already checked by cleanVessels) in place of every position held. What is
// known about them is added to what was known before.
export function replaceVessels(table, vessels, now) {
	table.positions.clear()
	for (const v of vessels.slice(0, MAX_VESSELS)) {
		const { mmsi, lat, lon, sog, cog, heading, nav, seen } = v
		remember(table, mmsi, v, '', now)
		table.positions.delete(mmsi)
		table.positions.set(mmsi, { lat, lon, sog, cog, heading, nav, at: now - seen * 1000 })
	}
}

// Drops positions not heard for 15 minutes and facts not heard for a day. Returns true if a vessel left the map.
export function expireVessels(table, now) {
	let dropped = false
	for (const [mmsi, p] of table.positions) {
		if (now - p.at < POSITION_FOR) continue
		table.positions.delete(mmsi)
		dropped = true
	}
	for (const [mmsi, a] of table.about) if (now - a.at >= KNOWN_FOR) table.about.delete(mmsi)
	return dropped
}

// The vessels on the map, in the shape the browsers are sent (see docs/api.md).
export function listVessels(table, now) {
	const vessels = []
	for (const [mmsi, p] of table.positions) {
		const a = table.about.get(mmsi)
		vessels.push({
			mmsi,
			name: a?.name || '',
			callsign: a?.callsign || '',
			type: a?.type ?? null,
			lat: p.lat,
			lon: p.lon,
			sog: p.sog,
			cog: p.cog,
			heading: p.heading,
			nav: p.nav,
			dim: a?.dim ? [...a.dim] : null,
			draught: a?.draught ?? null,
			dest: a?.dest || '',
			imo: a?.imo ?? null,
			seen: Math.max(0, Math.round((now - p.at) / 100) / 10),
		})
	}
	return vessels
}

// A vessel snapshot that arrived from outside (pushed by the feeder) rebuilt field by field, with the same checks
// as the messages from aisstream.io, so that only values of the expected kinds reach the browsers whatever was
// sent. Returns null if it is not a vessel snapshot at all.
export function cleanVessels(data) {
	if (!isObject(data) || !Array.isArray(data.vessels) || data.vessels.length > MAX_VESSELS) return null
	const vessels = []
	const given = new Set()
	for (const v of data.vessels) {
		// RegExp.test turns its argument into a string, so the type is checked first.
		if (!isObject(v) || typeof v.mmsi !== 'string' || !/^\d{9}$/.test(v.mmsi) || given.has(v.mmsi) || !inBox(number(v.lat), number(v.lon))) continue
		// A position heard longer ago than positions are kept would only be dropped again at once.
		const seen = Math.max(0, number(v.seen) ?? 0)
		if (seen > POSITION_FOR / 1000) continue
		given.add(v.mmsi)
		const dim = Array.isArray(v.dim) && v.dim.length === 4 ? dims(...v.dim) : null
		vessels.push({
			mmsi: v.mmsi,
			name: text(v.name, 20),
			callsign: text(v.callsign, 7),
			type: shipType(v.type),
			lat: v.lat,
			lon: v.lon,
			sog: range(v.sog, 0, 102.3),
			cog: range(v.cog, 0, 360),
			heading: range(v.heading, 0, 360),
			nav: whole(v.nav, 0, 15),
			dim,
			draught: draught(v.draught),
			dest: text(v.dest, 20),
			imo: imo(v.imo),
			seen,
		})
	}
	const snapshot = { now: number(data.now) ?? Date.now(), source: text(data.source, 20), vessels }
	if (data.stale === true) snapshot.stale = true
	return snapshot
}

// How long to wait before connecting again after a connection failed: about 5 seconds the first time, twice as long
// after each failure in a row, but never more than 10 minutes. aisstream.io asks for exactly this, with some
// randomness so that clients cut off together do not all come back at once.
const FIRST_RETRY = 5000
const LAST_RETRY = 600_000
// A connection that has not opened by then is given up and counts as failed. aisstream.io holds the WebSocket
// handshake for a long time before it accepts: 20 to 33 seconds has been measured, with the network part done in a
// fraction of a second. So the limit leaves room for three times that.
const OPEN_WITHIN = 90_000
// A connection has worked once it has delivered vessels and stayed open this long, counted from when it opened; only
// then do the waits start again from 5 seconds. One closed on purpose sooner than this after it was made counts as a
// failure. That is counted from when it was made, handshake and all, because what aisstream.io feels is how often
// connections are started. It also means that closing one a minute after the last watcher left is never a failure,
// however long it took to open. So neither a server that sends one message and hangs up, nor a Hub that opens and
// closes the connection in quick turns, can make it connect more often.
const WORKS_AFTER = 60_000
// An open connection that has delivered no vessel for as long as positions are kept is closed, and counts as failed.
// By then every vessel it brought has left the map anyway, and a connection that has quietly died looks the same.
// Where nothing at all is heard, that makes one connection every 15 minutes at first, slowing to about every 25 as
// the waits grow.
const QUIET_FOR = POSITION_FOR
// No real message comes near this size. A bigger frame is not even read.
const MAX_FRAME = 64 * 1024
const decoder = new TextDecoder()

// The connection to aisstream.io. There is never more than one. It is opened only while vessels are wanted (see
// want), sends the subscription as soon as it opens, and hands each message it receives to `onMessage`. When a
// connection fails it calls `onDown`, after the wait before the next one is set and before that one is booked, so
// that the Hub can say whether a connection is still wanted at all. Nothing aisstream.io does, or fails to do, makes
// it throw: errors, early closes and garbage are all taken as a failed connection or ignored. Without a key it never
// connects at all.
// `openSocket(url)` makes the WebSocket, so that the tests can give it a stand-in. `random` sets the jitter.
export class AisFeed {
	#key
	#openSocket
	#onMessage
	#onDown
	#random
	#socket = null
	#retry = null
	#guard = null
	#delay = FIRST_RETRY
	#notBefore = 0
	// About the connection there is now: when it was made, when it opened and when it last delivered a vessel (0 for
	// not yet), and whether aisstream.io refused it.
	#madeAt = 0
	#openedAt = 0
	#heardAt = 0
	#refused = false
	// Whether a connection has failed (or been given up, or refused) and none has opened since.
	#down = false
	wanted = false
	connected = false

	constructor({ key = '', openSocket = (url) => new WebSocket(url), onMessage = () => {}, onDown = () => {}, random = Math.random } = {}) {
		this.#key = typeof key === 'string' ? key.trim() : ''
		this.#openSocket = openSocket
		this.#onMessage = onMessage
		this.#onDown = onDown
		this.#random = random
	}

	get enabled() {
		return this.#key !== ''
	}

	// Whether there is a connection, open or still opening. A wait before the next one is not a connection.
	get active() {
		return this.#socket !== null
	}

	// Whether something has gone wrong: a connection failed and none has opened since. A first connection that is
	// still opening, or one closed on purpose, is not that.
	get down() {
		return this.#down
	}

	// Connects when vessels become wanted, and closes when they no longer are. After a failure, the connection is
	// not opened again before its wait is over, however often this is called.
	want(wanted) {
		if (!this.enabled) return
		this.wanted = wanted
		if (wanted) return this.#book()
		if (this.#socket) this.#settle(false)
		this.#stop()
	}

	// Connects now, or when the wait after the last failure is over.
	#book() {
		if (this.#socket || this.#retry) return
		const wait = this.#notBefore - Date.now()
		if (wait <= 0) return this.#connect()
		this.#retry = setTimeout(() => {
			this.#retry = null
			this.#connect()
		}, wait)
	}

	#stop() {
		clearTimeout(this.#retry)
		clearTimeout(this.#guard)
		this.#retry = this.#guard = null
		const ws = this.#socket
		this.#socket = null
		this.connected = false
		try {
			ws?.close()
		} catch {}
	}

	#connect() {
		if (!this.wanted || this.#socket) return
		this.#madeAt = Date.now()
		this.#openedAt = this.#heardAt = 0
		this.#refused = false
		let ws
		try {
			ws = this.#openSocket(AIS_URL)
			this.#socket = ws
			// The messages come as binary frames of UTF-8 JSON.
			ws.binaryType = 'arraybuffer'
			ws.addEventListener('open', () => {
				if (ws !== this.#socket) return
				try {
					ws.send(JSON.stringify(subscription(this.#key)))
				} catch {
					return this.#failed(ws)
				}
				this.connected = true
				this.#down = false
				this.#openedAt = Date.now()
				this.#watch(ws)
			})
			ws.addEventListener('message', (event) => {
				if (ws === this.#socket) this.#receive(ws, event.data)
			})
			ws.addEventListener('error', () => this.#failed(ws))
			ws.addEventListener('close', () => this.#failed(ws))
		} catch {
			// No WebSocket at all (an old runtime), or one that could not even be made: a failed connection like any other.
			this.#socket = ws ?? {}
			return this.#failed(this.#socket)
		}
		this.#watch(ws)
	}

	// Gives up on a connection that has not opened in time, or that is open but has gone quiet for too long. A timer
	// is not booked for every message: when it comes due early, it is simply booked again for the rest.
	#watch(ws) {
		clearTimeout(this.#guard)
		const due = () => (this.connected ? Math.max(this.#openedAt, this.#heardAt) + QUIET_FOR : this.#madeAt + OPEN_WITHIN)
		this.#guard = setTimeout(() => {
			if (ws !== this.#socket) return
			if (Date.now() < due()) return this.#watch(ws)
			this.#failed(ws)
		}, due() - Date.now())
	}

	// Sets the waits as a connection ends. A refused one goes straight to the longest wait. One that worked starts them
	// again from the beginning. One that failed, or was closed on purpose before it could have worked, sets the next
	// wait and makes the one after twice as long.
	#settle(failed) {
		const now = Date.now()
		if (this.#refused) this.#delay = LAST_RETRY
		else if (this.#heardAt && this.#openedAt && now - this.#openedAt >= WORKS_AFTER) this.#delay = FIRST_RETRY
		if (!failed && now - this.#madeAt >= WORKS_AFTER) return
		this.#notBefore = now + Math.min(this.#delay * (0.8 + 0.4 * this.#random()), LAST_RETRY)
		this.#delay = Math.min(this.#delay * 2, LAST_RETRY)
	}

	// The connection has gone, or never came up. The next try waits its turn.
	#failed(ws) {
		if (ws !== this.#socket) return // one that was already let go of
		this.#down = true
		this.#settle(true)
		this.#stop()
		try {
			this.#onDown()
		} catch {}
		if (this.wanted) this.#book()
	}

	#receive(ws, data) {
		let raw = data
		if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
			if (data.byteLength > MAX_FRAME) return
			raw = decoder.decode(data)
		}
		if (typeof raw !== 'string' || raw.length > MAX_FRAME) return
		let message
		try {
			message = JSON.parse(raw)
		} catch {
			return
		}
		if (!isObject(message)) return
		// aisstream.io sends an error before it closes a connection it refuses, as it does for a key that is not valid.
		// Asking again soon would only be refused again. Its text is not kept or logged, as it could repeat the key.
		if (typeof message.error === 'string') {
			this.#refused = true
			return this.#failed(ws)
		}
		// The confirmation of the subscription is not a vessel.
		if (!MESSAGE_TYPES.includes(message.MessageType)) return
		this.#heardAt = Date.now()
		try {
			this.#onMessage(message)
		} catch {}
	}
}
