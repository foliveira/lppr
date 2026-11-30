// The one place that talks to the upstream services. However many browsers are watching, a Hub asks adsb.fi once
// every two seconds and the weather service once every five minutes, holds one connection to aisstream.io for the
// vessels, and hands each answer to every subscriber. With nobody watching it asks for nothing, and closes that
// connection a minute later. The Node server holds one Hub in memory; on Cloudflare one Durable Object holds the
// only Hub for the whole world (see worker.mjs).
import { TTL, loadAircraft, loadWeather, loadFlight } from './upstream.mjs'
import { AIS_SOURCE, AisFeed, SEND_EVERY, expireVessels, foldMessage, listVessels, newTable, replaceVessels } from './ais.mjs'

// An open connection to aisstream.io is kept this many seconds after the last watcher leaves, so that a page being
// reloaded does not make it connect again.
const LINGER = 60
// Pushed vessels count as current for this many seconds after the last push.
const PUSHED_FOR = 30

export class Hub {
	subscribers = new Set()
	aircraft = { value: null, at: 0, pending: null }
	weather = { value: null, at: 0, pending: null }
	flights = new Map()
	timer = null

	// Whether anyone wants aircraft right now, when that began (or ended), and when a snapshot was last pushed in.
	demand = false
	demandSince = 0
	pollersUntil = 0
	pushedAt = 0

	// The vessels: what is held and where it last came from; what the watchers were last told (whether it changed
	// since, whether it was stale, whether vessels were on); the timers for the events and for opening and closing the
	// connection; until when a poll counts as watching them, whether anyone is and since when; and when vessels were
	// last pushed in, and whether the feeder said they were stale.
	vessels = {
		table: newTable(),
		source: AIS_SOURCE,
		changed: false,
		sentStale: false,
		sentOn: false,
		timer: null,
		steer: null,
		pollersUntil: 0,
		watched: false,
		watchedSince: 0,
		pushedAt: 0,
		pushedStale: false,
	}

	// `onDemand(wanted)` is called when the first watcher arrives and when the last one leaves.
	// `feederPresent()` says whether something is connected that pushes snapshots in (see push below), and
	// `feederSendsVessels()` whether it is known to push vessels too. The Worker keeps that on the feeder's
	// connection, where it outlasts this Hub; without it, the answer is whether any vessels have been pushed to this Hub.
	// `aisKey` is the key for aisstream.io; without one the Hub never connects there itself. `openSocket(url)` makes
	// that connection's WebSocket, and is there for the tests.
	constructor({ onDemand = () => {}, feederPresent = () => false, feederSendsVessels, aisKey = '', openSocket } = {}) {
		this.onDemand = onDemand
		this.feederPresent = feederPresent
		this.feederSendsVessels = feederSendsVessels ?? (() => this.vessels.pushedAt > 0)
		this.ais = new AisFeed({ key: aisKey, openSocket, onMessage: (message) => this.#heardVessel(message), onDown: () => this.#steerVessels() })
	}

	#checkDemand() {
		const wanted = this.subscribers.size > 0 || Date.now() < this.pollersUntil
		if (wanted === this.demand) return
		this.demand = wanted
		this.demandSince = Date.now()
		this.onDemand(wanted)
		this.#steerVessels()
	}

	// A snapshot fetched somewhere else and handed in (the feeder, through the Worker). It goes out to every
	// subscriber at once, and while such snapshots keep coming the Hub does not ask the aircraft feeds itself.
	push(value) {
		this.aircraft.value = value
		this.aircraft.at = this.pushedAt = Date.now()
		this.#broadcast('aircraft', value)
	}

	// True while pushed snapshots are arriving, or a feeder is connected and has only just been asked to start.
	#fed() {
		return Date.now() - this.pushedAt < 8000 || (this.feederPresent() && Date.now() - this.demandSince < 8000)
	}

	// `send(event, value)` is called with 'aircraft' every two seconds, with 'weather' when it is refreshed, and with
	// 'vessels' at most every five seconds when they have changed (never while vessels are off, but once when they go
	// off). Returns the function that ends the subscription.
	subscribe(send) {
		this.subscribers.add(send)
		// A newcomer gets what is already known at once, instead of waiting for the next round.
		if (this.weather.value) send('weather', this.weather.value)
		if (this.aircraft.value && Date.now() - this.aircraft.at < 5000) send('aircraft', this.aircraft.value)
		this.#checkDemand()
		if (!this.timer) this.#round()
		// With vessels on, a newcomer is told what is held even when that is nothing, so that it knows where it stands.
		if (this.#vesselsOn()) {
			const vessels = this.#vesselSnapshot(Date.now())
			send('vessels', vessels)
			this.vessels.sentOn = true
			// With nobody else watching, this newcomer is now up to date, so the next event waits for a change.
			if (this.subscribers.size === 1) {
				this.vessels.changed = false
				this.vessels.sentStale = vessels.stale === true
			}
		}
		this.#bookVessels()
		return () => {
			this.subscribers.delete(send)
			this.#checkDemand()
		}
	}

	#broadcast(event, value) {
		for (const send of this.subscribers) {
			try {
				send(event, value)
			} catch {
				this.subscribers.delete(send) // its connection has gone
			}
		}
		this.#checkDemand()
	}

	// One round: refresh, hand out, and book the next round two seconds after this one began.
	async #round() {
		// This round was booked while somebody was watching; if they have all left since, there is nobody to ask for.
		if (!this.subscribers.size) {
			this.timer = null
			return
		}
		const began = Date.now()
		this.timer = true
		if (!this.weather.pending && Date.now() - this.weather.at >= TTL.weather * 1000) {
			// Not awaited: a slow weather service must not hold up the aircraft.
			this.#refresh(this.weather, loadWeather).then(
				(value) => this.#broadcast('weather', value),
				() => {},
			)
		}
		if (!this.#fed()) {
			try {
				this.#broadcast('aircraft', await this.#refresh(this.aircraft, loadAircraft))
			} catch (err) {
				this.#broadcast('aircraft', this.aircraft.value ? { ...this.aircraft.value, stale: true } : { error: err.message })
			}
		}
		if (!this.subscribers.size) {
			this.timer = null
			return
		}
		this.timer = setTimeout(() => this.#round(), Math.max(0, TTL.aircraft * 1000 - (Date.now() - began)))
	}

	// Asks upstream, unless a request for the same thing is already under way, in which case that one is shared.
	#refresh(slot, load) {
		slot.pending ??= load()
			.then((value) => {
				slot.value = value
				slot.at = Date.now()
				return value
			})
			.finally(() => {
				slot.pending = null
			})
		return slot.pending
	}

	// For plain HTTP requests (browsers without a working stream): the current answer, refreshed if it has expired.
	// A failed refresh gives the last good answer marked stale.
	async #current(slot, ttl, load) {
		if (slot.value && Date.now() - slot.at < ttl * 1000) return slot.value
		try {
			return await this.#refresh(slot, load)
		} catch (err) {
			if (slot.value) return { ...slot.value, stale: true }
			throw err
		}
	}
	aircraftNow() {
		// A browser polling this instead of holding a stream counts as a watcher for the next ten seconds.
		this.pollersUntil = Date.now() + 10000
		this.#checkDemand()
		setTimeout(() => this.#checkDemand(), 10500)
		if (this.#fed() && this.aircraft.value) return this.aircraft.value
		return this.#current(this.aircraft, TTL.aircraft, loadAircraft)
	}
	weatherNow() {
		return this.#current(this.weather, TTL.weather, loadWeather)
	}
	// The vessels as they are now, for a browser polling instead of holding a stream. A poll counts as watching the
	// vessels for the next ten seconds, so it opens the connection to aisstream.io too; it is no demand for the
	// aircraft, so a feeder is not told to start for it. With vessels off it changes nothing at all.
	vesselsNow() {
		const now = Date.now()
		if (!this.#vesselsOn()) return { now, source: '', vessels: [], off: true }
		this.vessels.pollersUntil = now + 10000
		this.#steerVessels()
		setTimeout(() => this.#steerVessels(), 10500)
		return this.#vesselSnapshot(now)
	}

	// Vessels fetched somewhere else and handed in (the feeder, through the Worker), already checked by cleanVessels.
	// They take the place of the positions held and go out with the next vessel event. While such snapshots keep
	// coming the Hub does not hold its own connection to aisstream.io.
	pushVessels(snapshot) {
		const now = Date.now()
		replaceVessels(this.vessels.table, snapshot.vessels, now)
		Object.assign(this.vessels, { pushedAt: now, source: snapshot.source || '', pushedStale: snapshot.stale === true, changed: true })
		this.#steerVessels()
		this.#bookVessels()
	}

	// Until when vessels count as being pushed in: thirty seconds after the last push.
	#pushedUntil() {
		return this.vessels.pushedAt && this.vessels.pushedAt + PUSHED_FOR * 1000
	}

	// A connected feeder known to push vessels is about to be told to start when demand starts, so it is given as long
	// to send them before the Hub connects itself. This only ever puts off opening a connection: one the Hub already
	// has is kept.
	#graceUntil() {
		return this.demand && !this.ais.active && this.feederPresent() && this.feederSendsVessels() ? this.demandSince + PUSHED_FOR * 1000 : 0
	}

	// Vessels are on when there is a key for aisstream.io or something is pushing them in.
	#vesselsOn() {
		const now = Date.now()
		return this.ais.enabled || now < this.#pushedUntil() || now < this.#graceUntil()
	}

	#heardVessel(message) {
		if (this.vessels.source !== AIS_SOURCE) {
			this.vessels.source = AIS_SOURCE
			this.vessels.changed = true
		}
		if (foldMessage(this.vessels.table, message, Date.now())) this.vessels.changed = true
	}

	// What the browsers are sent: the vessels held, under the name of where they last came from, and marked stale,
	// even with none held, once something has gone wrong with the source now responsible for them. While the feeder
	// pushes, or is being waited for, that is the feeder, which says itself whether its own source has gone quiet.
	// Otherwise it is the connection to aisstream.io: stale after a connection failed until one opens again, and while
	// what is held came from somewhere else (after a handover from the feeder, until the connection is heard from). A
	// first connection that is still opening is not a fault. With vessels off, an empty list that says so.
	#vesselSnapshot(now) {
		if (!this.#vesselsOn()) return { now, source: '', vessels: [], off: true }
		if (expireVessels(this.vessels.table, now)) this.vessels.changed = true
		const snapshot = { now, source: this.vessels.source, vessels: listVessels(this.vessels.table, now) }
		const feeder = now < this.#pushedUntil() || now < this.#graceUntil()
		if (feeder ? this.vessels.pushedStale : this.ais.down || this.vessels.source !== AIS_SOURCE) snapshot.stale = true
		return snapshot
	}

	// Books the next vessel event, five seconds on. Like #round, it is booked only while somebody is watching.
	#bookVessels() {
		if (this.vessels.timer || !this.subscribers.size || !this.#vesselsOn()) return
		this.vessels.timer = setTimeout(() => this.#vesselRound(), SEND_EVERY * 1000)
	}

	// Sends the vessels if anything changed since the last event: a vessel heard again, changed, added or dropped,
	// the connection lost or found again, or vessels turned back on. When vessels have gone off (no key, and the
	// feeder has stopped pushing them), the watchers are told so once, so that they do not go on showing the last
	// ones as current, and the rounds stop until vessels are on again.
	#vesselRound() {
		this.vessels.timer = null
		if (!this.subscribers.size) return
		const snapshot = this.#vesselSnapshot(Date.now())
		if (snapshot.off) {
			if (!this.vessels.sentOn) return
			this.vessels.sentOn = false
			return this.#broadcast('vessels', snapshot)
		}
		const stale = snapshot.stale === true
		if (this.vessels.changed || stale !== this.vessels.sentStale || !this.vessels.sentOn) {
			Object.assign(this.vessels, { changed: false, sentStale: stale, sentOn: true })
			this.#broadcast('vessels', snapshot)
		}
		this.#bookVessels()
	}

	// Opens or closes the connection to aisstream.io. It is wanted while somebody watches the vessels (a stream, or a
	// poll of the aircraft or the vessels in the last ten seconds) and no vessels are being pushed in. For a minute
	// after the last watcher leaves, a connection the Hub has is kept, so that a reload does not connect again; that
	// minute never opens one, and drops a retry that is waiting. Looks again when time alone would change the answer.
	// Also called by the feed when its connection fails, before it books a retry.
	#steerVessels() {
		clearTimeout(this.vessels.steer)
		this.vessels.steer = null
		if (!this.ais.enabled) return
		const now = Date.now()
		const watched = this.demand || now < this.vessels.pollersUntil
		if (watched !== this.vessels.watched) {
			this.vessels.watched = watched
			this.vessels.watchedSince = now
		}
		const pushedUntil = this.#pushedUntil()
		const graceUntil = this.#graceUntil()
		const lingerUntil = this.vessels.watchedSince + LINGER * 1000
		let wanted = false
		let next = 0
		if (now < pushedUntil) next = pushedUntil
		else if (watched && now < graceUntil) next = graceUntil
		else if (watched) wanted = true
		else if (now < lingerUntil && this.ais.active) {
			wanted = true
			next = lingerUntil
		}
		this.ais.want(wanted)
		if (next) this.vessels.steer = setTimeout(() => this.#steerVessels(), next - now)
	}

	// Route and airframe for one aircraft, asked for once and kept for six hours. Only aircraft in the current
	// snapshot, under the callsign they are flying, are looked up: the map never asks about any other, and without
	// this anyone could make the site send adsbdb a request for every address they can think of. Returns null for
	// the rest, and throws when the lookup itself fails.
	async flight(hex, callsign) {
		const seen = this.aircraft.value?.ac?.find((a) => a.hex === hex)
		if (!seen || (seen.flight || '') !== callsign) return null
		const key = `${hex}:${callsign}`
		const hit = this.flights.get(key)
		if (hit && (hit.pending || Date.now() - hit.at < TTL.flight * 1000)) return hit.pending || hit.value
		const pending = loadFlight(hex, callsign).then(
			(value) => {
				if (this.flights.size > 3000) this.flights.delete(this.flights.keys().next().value)
				this.flights.set(key, { value, at: Date.now() })
				return value
			},
			(err) => {
				// A failure is not kept, and is passed on as one: answered as "nothing known", it would sit in the caches
				// in front of the Hub for hours.
				this.flights.delete(key)
				throw err
			},
		)
		this.flights.set(key, { pending })
		return pending
	}
}

// One server-sent event, as the bytes of text that go on the wire.
export const sse = (event, value) => `event: ${event}\ndata: ${JSON.stringify(value)}\n\n`
