// The one place that talks to the upstream services. However many browsers are watching, a Hub asks adsb.fi once
// every two seconds and the weather service once every five minutes, and hands each answer to every subscriber.
// With nobody watching it asks for nothing. The Node server holds one Hub in memory; on Cloudflare one Durable
// Object holds the only Hub for the whole world (see worker.mjs).
import { TTL, loadAircraft, loadWeather, loadFlight } from './upstream.mjs'

export class Hub {
	subscribers = new Set()
	aircraft = { value: null, at: 0, pending: null }
	weather = { value: null, at: 0, pending: null }
	flights = new Map()
	timer = null

	// Whether anyone wants aircraft right now, when that began, and when a snapshot was last pushed in.
	demand = false
	demandSince = 0
	pollersUntil = 0
	pushedAt = 0

	// `onDemand(wanted)` is called when the first watcher arrives and when the last one leaves.
	// `feederPresent()` says whether something is connected that pushes snapshots in (see push below).
	constructor({ onDemand = () => {}, feederPresent = () => false } = {}) {
		this.onDemand = onDemand
		this.feederPresent = feederPresent
	}

	#checkDemand() {
		const wanted = this.subscribers.size > 0 || Date.now() < this.pollersUntil
		if (wanted === this.demand) return
		this.demand = wanted
		this.demandSince = Date.now()
		this.onDemand(wanted)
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

	// `send(event, value)` is called with 'aircraft' every two seconds and with 'weather' when it is refreshed.
	// Returns the function that ends the subscription.
	subscribe(send) {
		this.subscribers.add(send)
		// A newcomer gets what is already known at once, instead of waiting for the next round.
		if (this.weather.value) send('weather', this.weather.value)
		if (this.aircraft.value && Date.now() - this.aircraft.at < 5000) send('aircraft', this.aircraft.value)
		this.#checkDemand()
		if (!this.timer) this.#round()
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
