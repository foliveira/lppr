// The Hub in src/hub.mjs, which asks upstream on behalf of every subscriber, and sse(). The upstream services are a
// stubbed fetch and time is mocked, so every count of requests below is exact.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { Hub, sse } from '../src/hub.mjs'
import { FI, LOL, WX, DB, adsbdb, advance, ais, answer, count, fakeSockets, flightInfo, leixoes, metar, mockClock, readsb, refuseNetwork, services, settle, snapshot, stubFetch } from './helpers.mjs'

refuseNetwork()

const aircraftAsked = (calls) => count(calls, FI) + count(calls, LOL)

// A subscriber that keeps what it is sent, and leaves when the test ends. With `fail` its send throws, as it does
// once a browser's connection has gone.
function watcher(t, hub, { fail = false } = {}) {
	const got = { aircraft: [], weather: [], vessels: [], calls: 0 }
	got.leave = hub.subscribe((event, value) => {
		got.calls++
		if (fail) throw new Error('connection gone')
		got[event].push(value)
	})
	t.after(got.leave)
	return got
}

// A snapshot as the feeder pushes it in.
const pushed = (n = 0) => ({ now: 1_900_000_000_000 + n, source: 'feeder', ac: [{ ...snapshot().ac[0], seen: n }] })

describe('Hub rounds', () => {
	test('subscribers share one upstream request per round and each gets the same snapshot', async (t) => {
		mockClock(t)
		const calls = stubFetch(t, services())
		const hub = new Hub()
		const all = [watcher(t, hub), watcher(t, hub), watcher(t, hub)]
		await settle()
		assert.equal(count(calls, FI), 1)
		await advance(t, 4000)
		assert.equal(count(calls, FI), 3)
		assert.equal(count(calls, LOL), 0)
		for (const w of all) assert.equal(w.aircraft.length, 3)
		for (let i = 0; i < 3; i++) for (const w of all) assert.equal(w.aircraft[i], all[0].aircraft[i])
		assert.deepEqual(all[0].aircraft[0], snapshot())
	})

	test('asks nothing upstream before anyone subscribes', async (t) => {
		mockClock(t)
		const calls = stubFetch(t, services())
		new Hub()
		await advance(t, 60_000)
		assert.deepEqual(calls, [])
	})

	test('stops asking upstream once the last subscriber leaves', async (t) => {
		mockClock(t)
		const calls = stubFetch(t, services())
		const hub = new Hub()
		const a = watcher(t, hub)
		const b = watcher(t, hub)
		await advance(t, 4000)
		assert.equal(count(calls, FI), 3)
		a.leave()
		await advance(t, 2000)
		assert.equal(count(calls, FI), 4)
		// The next round was already booked when b leaves; it must not ask for anything.
		b.leave()
		await advance(t, 60_000)
		assert.equal(count(calls, FI), 4)
		assert.equal(count(calls, WX), 1)

		// And polling starts again with the next subscriber.
		const c = watcher(t, hub)
		await settle()
		assert.equal(count(calls, FI), 5)
		assert.equal(c.aircraft.length, 1)
	})

	test('stops asking upstream when the last subscriber leaves during a round', async (t) => {
		mockClock(t)
		let answerNow
		const calls = stubFetch(t, services({ [FI]: () => new Promise((resolve) => (answerNow = () => resolve(answer(readsb())))) }))
		const hub = new Hub()
		const a = watcher(t, hub)
		a.leave()
		answerNow()
		await advance(t, 30_000)
		assert.equal(count(calls, FI), 1)
	})

	test('a newcomer gets the known weather and a fresh snapshot at once', async (t) => {
		mockClock(t)
		const calls = stubFetch(t, services())
		const hub = new Hub()
		const a = watcher(t, hub)
		await settle()
		const b = watcher(t, hub) // no settling: what it gets, it gets during subscribe
		assert.equal(b.weather.length, 1)
		assert.equal(b.aircraft.length, 1)
		assert.equal(b.weather[0], a.weather[0])
		assert.equal(b.aircraft[0], a.aircraft[0])
		assert.equal(count(calls, FI), 1)

		// A snapshot older than five seconds is not handed out as current; the weather, good for five minutes, is.
		a.leave()
		b.leave()
		await advance(t, 10_000)
		const before = count(calls, FI)
		const c = watcher(t, hub)
		assert.equal(c.weather.length, 1)
		assert.equal(c.aircraft.length, 0)
		await settle()
		assert.equal(c.aircraft.length, 1)
		assert.equal(count(calls, FI), before + 1)
	})

	test('a subscriber whose send throws is dropped, and the others still get every event', async (t) => {
		mockClock(t)
		stubFetch(t, services())
		const hub = new Hub()
		const a = watcher(t, hub)
		const gone = watcher(t, hub, { fail: true })
		const c = watcher(t, hub)
		await settle()
		assert.equal(gone.calls, 1)
		for (const w of [a, c]) assert.deepEqual([w.aircraft.length, w.weather.length], [1, 1])
		await advance(t, 4000)
		assert.equal(gone.calls, 1)
		for (const w of [a, c]) assert.equal(w.aircraft.length, 3)
	})

	test('weather is asked for once per five minutes, however many rounds pass', async (t) => {
		mockClock(t)
		const calls = stubFetch(t, services())
		const hub = new Hub()
		const a = watcher(t, hub)
		await settle()
		await advance(t, 298_000)
		assert.equal(count(calls, FI), 150)
		assert.equal(count(calls, WX), 1)
		assert.equal(a.weather.length, 1)
		await advance(t, 2000)
		assert.equal(count(calls, WX), 2)
		assert.equal(a.weather.length, 2)
	})

	test('a slow weather request does not hold up the aircraft', async (t) => {
		mockClock(t)
		let release
		const calls = stubFetch(t, services({ [WX]: () => new Promise((resolve) => (release = () => resolve(answer([metar()])))) }))
		const hub = new Hub()
		const a = watcher(t, hub)
		await settle()
		assert.equal(a.aircraft.length, 1)
		await advance(t, 10_000)
		assert.equal(a.aircraft.length, 6)
		assert.equal(count(calls, FI), 6)
		assert.equal(count(calls, WX), 1) // still waiting, and not asked again meanwhile
		assert.equal(a.weather.length, 0)
		release()
		await settle()
		assert.equal(a.weather.length, 1)
	})
})

describe('Hub plain requests', () => {
	test('concurrent aircraftNow and weatherNow calls share one request, and an answer is reused while fresh', async (t) => {
		mockClock(t)
		const calls = stubFetch(t, services())
		const hub = new Hub()
		const [x, y, z] = await Promise.all([hub.aircraftNow(), hub.aircraftNow(), hub.aircraftNow()])
		assert.equal(count(calls, FI), 1)
		assert.deepEqual(x, snapshot())
		assert.equal(y, x)
		assert.equal(z, x)
		await advance(t, 1500)
		assert.equal(await hub.aircraftNow(), x)
		assert.equal(count(calls, FI), 1)
		await advance(t, 500)
		await hub.aircraftNow()
		assert.equal(count(calls, FI), 2)

		const [w1, w2] = await Promise.all([hub.weatherNow(), hub.weatherNow()])
		assert.equal(count(calls, WX), 1)
		assert.equal(w2, w1)
		await advance(t, 299_000)
		assert.equal(await hub.weatherNow(), w1)
		assert.equal(count(calls, WX), 1)
		await advance(t, 1000)
		await hub.weatherNow()
		assert.equal(count(calls, WX), 2)
	})
})

describe('Hub failures', () => {
	test('an upstream failure sends the last snapshot again, marked stale', async (t) => {
		mockClock(t)
		let down = false
		stubFetch(t, services({ [FI]: () => (down ? answer('', 500) : answer(readsb())), [LOL]: () => answer('', 500) }))
		const hub = new Hub()
		const a = watcher(t, hub)
		await settle()
		const good = a.aircraft[0]
		down = true
		await advance(t, 2000)
		assert.equal(a.aircraft.length, 2)
		assert.deepEqual(a.aircraft[1], { ...snapshot(), stale: true })
		assert.equal(good.stale, undefined)
	})

	test('an upstream failure with nothing known sends the error', async (t) => {
		mockClock(t)
		stubFetch(t, services({ [FI]: () => answer('', 500), [LOL]: () => answer('', 503) }))
		const hub = new Hub()
		const a = watcher(t, hub)
		await settle()
		assert.deepEqual(a.aircraft, [{ error: 'opendata.adsb.fi answered 500; api.adsb.lol answered 503' }])
	})

	test('aircraftNow and weatherNow give the last answer marked stale when a refresh fails, and throw with none', async (t) => {
		mockClock(t)
		let down = true
		stubFetch(t, services({ [FI]: () => (down ? answer('', 500) : answer(readsb())), [LOL]: () => answer('', 500), [WX]: () => (down ? answer('', 502) : answer([metar()])) }))
		const hub = new Hub()
		await assert.rejects(hub.aircraftNow(), /opendata\.adsb\.fi answered 500/)
		await assert.rejects(hub.weatherNow(), { message: 'aviationweather.gov answered 502' })
		down = false
		await advance(t, 2000)
		const aircraft = await hub.aircraftNow()
		const weather = await hub.weatherNow()
		down = true
		await advance(t, 300_000)
		assert.deepEqual(await hub.aircraftNow(), { ...aircraft, stale: true })
		assert.deepEqual(await hub.weatherNow(), { ...weather, stale: true })
	})
})

describe('Hub demand', () => {
	test('onDemand is told true when the first watcher arrives and false when the last leaves, once each', async (t) => {
		mockClock(t)
		stubFetch(t, services())
		const said = []
		const hub = new Hub({ onDemand: (wanted) => said.push(wanted) })
		const a = watcher(t, hub)
		assert.deepEqual(said, [true])
		const b = watcher(t, hub)
		await advance(t, 4000)
		a.leave()
		assert.deepEqual(said, [true])
		b.leave()
		assert.deepEqual(said, [true, false])
		await advance(t, 20_000)
		assert.deepEqual(said, [true, false])
	})

	test('a subscriber dropped because its send threw counts as leaving', async (t) => {
		mockClock(t)
		stubFetch(t, services())
		const said = []
		const hub = new Hub({ onDemand: (wanted) => said.push(wanted) })
		watcher(t, hub, { fail: true })
		assert.deepEqual(said, [true])
		await settle()
		assert.deepEqual(said, [true, false])
	})

	test('a browser polling aircraftNow counts as a watcher for ten seconds after its last poll', async (t) => {
		mockClock(t)
		stubFetch(t, services())
		const said = []
		const hub = new Hub({ onDemand: (wanted) => said.push(wanted) })
		await hub.aircraftNow()
		assert.deepEqual(said, [true])
		await advance(t, 5000)
		await hub.aircraftNow()
		await advance(t, 10_000) // 15 s: the first poll's ten seconds are over, the second's are not
		assert.deepEqual(said, [true])
		await advance(t, 1000)
		assert.deepEqual(said, [true, false])
		await advance(t, 30_000)
		assert.deepEqual(said, [true, false])
	})

	test('a poller and a subscriber together: demand ends when both have gone', async (t) => {
		mockClock(t)
		stubFetch(t, services())
		const said = []
		const hub = new Hub({ onDemand: (wanted) => said.push(wanted) })
		const a = watcher(t, hub)
		await settle()
		await hub.aircraftNow()
		a.leave()
		assert.deepEqual(said, [true])
		await advance(t, 11_000)
		assert.deepEqual(said, [true, false])
	})
})

describe('Hub fed by pushes', () => {
	test('push goes out at once, and while pushes keep coming the feeds are not asked', async (t) => {
		mockClock(t)
		const calls = stubFetch(t, services())
		const hub = new Hub()
		hub.push(pushed(0)) // before anyone watches
		const a = watcher(t, hub)
		assert.deepEqual(a.aircraft, [pushed(0)])
		for (let i = 1; i <= 10; i++) {
			await advance(t, 2000)
			const next = pushed(i)
			hub.push(next)
			assert.equal(a.aircraft.at(-1), next) // no settling: it went out during push
		}
		assert.equal(a.aircraft.length, 11)
		assert.equal(aircraftAsked(calls), 0)
		assert.equal(count(calls, WX), 1) // the weather is still the Hub's own

		// The pushes stop. Eight seconds later the Hub asks the feeds itself.
		await advance(t, 6000)
		assert.equal(aircraftAsked(calls), 0)
		await advance(t, 2000)
		assert.equal(aircraftAsked(calls), 1)
		assert.equal(a.aircraft.at(-1).source, 'adsb.fi')
	})

	test('aircraftNow gives the pushed snapshot without asking the feeds', async (t) => {
		mockClock(t)
		const calls = stubFetch(t, services())
		const hub = new Hub()
		hub.push(pushed(1))
		await advance(t, 5000) // older than the 2 s an asked-for snapshot is kept
		assert.deepEqual(await hub.aircraftNow(), pushed(1))
		assert.equal(aircraftAsked(calls), 0)
	})

	test('with a feeder connected, the feeds are left alone for 8 s after demand starts', async (t) => {
		mockClock(t)
		const calls = stubFetch(t, services())
		const said = []
		const hub = new Hub({ feederPresent: () => true, onDemand: (wanted) => said.push(wanted) })
		const a = watcher(t, hub)
		assert.deepEqual(said, [true])
		await settle()
		assert.equal(aircraftAsked(calls), 0)
		await advance(t, 6000)
		assert.equal(aircraftAsked(calls), 0)
		await advance(t, 2000) // the feeder has sent nothing in 8 s
		assert.equal(aircraftAsked(calls), 1)

		// Demand ends and starts again later: a new grace period.
		a.leave()
		await advance(t, 30_000)
		watcher(t, hub)
		await advance(t, 6000)
		assert.equal(aircraftAsked(calls), 1)
		await advance(t, 2000)
		assert.equal(aircraftAsked(calls), 2)
		assert.deepEqual(said, [true, false, true])
	})

	test('without a feeder, the first round asks the feeds at once', async (t) => {
		mockClock(t)
		const calls = stubFetch(t, services())
		const hub = new Hub({ feederPresent: () => false })
		watcher(t, hub)
		await settle()
		assert.equal(aircraftAsked(calls), 1)
	})
})

describe('Hub flight lookups', () => {
	test('gives null, without asking, for an aircraft not in the current snapshot or under another callsign', async (t) => {
		mockClock(t)
		const calls = stubFetch(t, services())
		const hub = new Hub()
		assert.equal(await hub.flight('4ca123', 'TAP123'), null) // nothing known yet
		hub.push(snapshot())
		assert.equal(await hub.flight('4ca999', 'TAP123'), null)
		assert.equal(await hub.flight('4ca123', 'RYR1'), null)
		assert.equal(await hub.flight('4ca123', ''), null)
		assert.equal(await hub.flight('4ca123', 'TAP1234'), null)
		assert.equal(count(calls, DB), 0)
		assert.deepEqual(await hub.flight('4ca123', 'TAP123'), flightInfo())
		assert.equal(count(calls, DB), 1)
	})

	test('concurrent lookups share one request, and the answer is kept six hours', async (t) => {
		mockClock(t)
		const calls = stubFetch(t, services())
		const hub = new Hub()
		hub.push(snapshot())
		const answers = await Promise.all([hub.flight('4ca123', 'TAP123'), hub.flight('4ca123', 'TAP123'), hub.flight('4ca123', 'TAP123')])
		assert.equal(count(calls, DB), 1)
		assert.deepEqual(answers[0], flightInfo())
		assert.equal(answers[1], answers[0])
		assert.equal(answers[2], answers[0])

		t.mock.timers.tick(6 * 3600_000 - 1)
		hub.push(snapshot())
		assert.equal(await hub.flight('4ca123', 'TAP123'), answers[0])
		assert.equal(count(calls, DB), 1)
		t.mock.timers.tick(1)
		assert.deepEqual(await hub.flight('4ca123', 'TAP123'), flightInfo())
		assert.equal(count(calls, DB), 2)
	})

	test('an unknown aircraft is kept like any answer', async (t) => {
		mockClock(t)
		const calls = stubFetch(t, services({ [DB]: () => answer({ response: 'unknown aircraft' }, 404) }))
		const hub = new Hub()
		hub.push(snapshot())
		assert.deepEqual(await hub.flight('4ca456', 'RYR1'), { aircraft: null, route: null })
		const asked = count(calls, DB)
		assert.deepEqual(await hub.flight('4ca456', 'RYR1'), { aircraft: null, route: null })
		assert.equal(count(calls, DB), asked)
	})

	test('a network failure is passed on and not kept', async (t) => {
		mockClock(t)
		let down = true
		const calls = stubFetch(t, services({ [DB]: () => (down ? Promise.reject(new TypeError('fetch failed')) : answer(adsbdb())) }))
		const hub = new Hub()
		hub.push(snapshot())
		await assert.rejects(hub.flight('4ca123', 'TAP123'), { message: 'fetch failed' })
		assert.equal(count(calls, DB), 1)
		await assert.rejects(hub.flight('4ca123', 'TAP123'), { message: 'fetch failed' })
		assert.equal(count(calls, DB), 2)
		down = false
		assert.deepEqual(await hub.flight('4ca123', 'TAP123'), flightInfo())
		assert.deepEqual(await hub.flight('4ca123', 'TAP123'), flightInfo())
		assert.equal(count(calls, DB), 3)
	})
})

// A Hub with a key for aisstream.io and a stand-in socket for it, its other upstream services stubbed.
function vesselHub(t, options = {}) {
	stubFetch(t, services())
	const sockets = fakeSockets()
	return { hub: new Hub({ aisKey: 'test-key', openSocket: sockets.openSocket, ...options }), ...sockets }
}

// Vessels as the feeder pushes them in, once the Worker has checked them.
const pushedVessels = (seen = 1, extra = {}) => ({ now: 1_900_000_000_000, source: 'feeder', vessels: [leixoes(seen)], ...extra })

const hear = (socket, ...messages) => {
	for (const message of messages) socket.receive(JSON.stringify(message))
}

describe('Hub vessels', () => {
	test('without a key and with nothing pushed in, vessels are off: no event, no connection', async (t) => {
		const start = mockClock(t)
		stubFetch(t, services())
		const { opened, openSocket } = fakeSockets()
		const hub = new Hub({ openSocket })
		const a = watcher(t, hub)
		await advance(t, 60_000)
		assert.equal(a.vessels.length, 0)
		assert.deepEqual(hub.vesselsNow(), { now: start + 60_000, source: '', vessels: [], off: true })
		assert.equal(opened.length, 0)
		assert.equal(a.aircraft.length, 31) // the aircraft go on as before
	})

	test('connects once when the first watcher arrives, however many there are, and subscribes as it opens', async (t) => {
		mockClock(t)
		const { hub, opened, last } = vesselHub(t)
		await advance(t, 60_000)
		assert.equal(opened.length, 0)
		watcher(t, hub)
		watcher(t, hub)
		watcher(t, hub)
		assert.equal(opened.length, 1)
		last().open()
		assert.equal(JSON.parse(last().sent[0]).APIKey, 'test-key')
		await advance(t, 10 * 60_000)
		assert.equal(opened.length, 1)
	})

	test('sends the vessels at most every five seconds, and only when something has changed', async (t) => {
		const start = mockClock(t)
		const { hub, last } = vesselHub(t)
		const a = watcher(t, hub)
		// At once: nothing known yet. The connection is still opening, which is not a fault.
		assert.deepEqual(a.vessels, [{ now: start, source: 'aisstream.io', vessels: [] }])
		last().open()
		await advance(t, 1000)
		hear(last(), ais.position(), ais.statics())
		await advance(t, 3500)
		assert.equal(a.vessels.length, 1)
		await advance(t, 500)
		assert.deepEqual(a.vessels[1], { now: start + 5000, source: 'aisstream.io', vessels: [leixoes(4)] })
		await advance(t, 10_000)
		assert.equal(a.vessels.length, 2) // nothing new at 10 s or 15 s

		// Heard four more times before the next event: one event.
		await advance(t, 1000)
		hear(last(), ais.position(), ais.position(), ais.position(), ais.position())
		await advance(t, 4000)
		assert.equal(a.vessels.length, 3)
		assert.deepEqual(a.vessels[2].vessels, [leixoes(4)])

		// Facts about a vessel that is not on the map are no change.
		hear(last(), ais.statics(263999999, { Destination: 'VIGO' }))
		await advance(t, 30_000)
		assert.equal(a.vessels.length, 3)
	})

	test('a newcomer gets the vessels at once', async (t) => {
		const start = mockClock(t)
		const { hub, last } = vesselHub(t)
		const a = watcher(t, hub)
		assert.deepEqual(a.vessels, [{ now: start, source: 'aisstream.io', vessels: [] }])
		last().open()
		hear(last(), ais.position(), ais.statics())
		await advance(t, 2000)
		const b = watcher(t, hub) // no settling: what it gets, it gets during subscribe
		assert.deepEqual(b.vessels, [{ now: start + 2000, source: 'aisstream.io', vessels: [leixoes(2)] }])
		await advance(t, 3000)
		assert.equal(a.vessels.length, 2)
		assert.equal(b.vessels.length, 2)

		// A newcomer alone is up to date after that, so the next event waits for a change.
		a.leave()
		b.leave()
		await advance(t, 30_000)
		const c = watcher(t, hub)
		assert.equal(c.vessels.length, 1)
		assert.equal(c.vessels[0].stale, undefined) // the connection was kept open meanwhile
		await advance(t, 10_000)
		assert.equal(c.vessels.length, 1)
	})

	test('a newcomer gets the vessels whenever they are on, even an empty list', async (t) => {
		const start = mockClock(t)
		const { hub, last } = vesselHub(t)
		const a = watcher(t, hub)
		last().open()
		hear(last(), ais.position())
		await advance(t, 10 * 60_000)
		hear(last(), ais.statics(263999999)) // the connection is still delivering, though not this vessel
		await advance(t, 5 * 60_000)
		assert.deepEqual(a.vessels.at(-1).vessels, [])
		// A browser whose stream reconnects now is told that the list is empty.
		const b = watcher(t, hub)
		assert.deepEqual(b.vessels, [{ now: start + 15 * 60_000, source: 'aisstream.io', vessels: [] }])
	})

	test('keeps the connection open for a minute after the last watcher leaves, and a watcher who comes back keeps it', async (t) => {
		mockClock(t)
		const { hub, opened, last } = vesselHub(t)
		const a = watcher(t, hub)
		last().open()
		a.leave()
		await advance(t, 59_500)
		assert.equal(last().closed, false)
		assert.equal(hub.vessels.timer, null) // the vessel events stopped with the last watcher
		const b = watcher(t, hub)
		await advance(t, 120_000)
		assert.equal(last().closed, false)
		b.leave()
		await advance(t, 59_500)
		assert.equal(last().closed, false)
		await advance(t, 500)
		assert.equal(last().closed, true)
		assert.equal(opened.length, 1)
		watcher(t, hub)
		assert.equal(opened.length, 2)
	})

	test('a visitor who leaves while the connection is still opening does not make the next visitor wait', async (t) => {
		mockClock(t)
		const { hub, opened, last } = vesselHub(t)
		const a = watcher(t, hub)
		await advance(t, 10_000)
		a.leave()
		// aisstream.io can take half a minute to accept a connection: this one opens 33 s after it was made, and is
		// kept for the minute after the visitor left.
		await advance(t, 23_000)
		assert.equal(last().closed, false)
		last().open()
		await advance(t, 36_500)
		assert.equal(hub.ais.connected, true)
		await advance(t, 500)
		assert.equal(last().closed, true)
		// Closing it then was no failure, so the next visitor is connected at once.
		const b = watcher(t, hub)
		assert.equal(opened.length, 2)

		// The same when the connection is still opening as the minute ends.
		await advance(t, 10_000)
		b.leave()
		await advance(t, 59_500)
		assert.equal(last().closed, false)
		await advance(t, 500)
		assert.equal(last().closed, true)
		watcher(t, hub)
		assert.equal(opened.length, 3)
	})

	test('the minute after the last watcher leaves never opens a connection: not after a drop, nor for a retry booked before', async (t) => {
		mockClock(t)
		const { hub, opened, last } = vesselHub(t)
		const a = watcher(t, hub)
		last().open()
		a.leave()
		await advance(t, 10_000)
		last().drop()
		await advance(t, 10 * 60_000)
		assert.equal(opened.length, 1)

		// Dropped while watched, so a retry is booked; the watcher leaves before it is due.
		const b = watcher(t, hub)
		assert.equal(opened.length, 2)
		last().open()
		last().drop()
		b.leave()
		await advance(t, 10 * 60_000)
		assert.equal(opened.length, 2)
	})

	test('a first visitor is told the vessels are stale only once something has gone wrong', async (t) => {
		const start = mockClock(t)
		const { hub, last } = vesselHub(t)
		const a = watcher(t, hub)
		assert.deepEqual(a.vessels, [{ now: start, source: 'aisstream.io', vessels: [] }])
		assert.equal(hub.vesselsNow().stale, undefined)
		last().open()
		await advance(t, 5000)
		assert.equal(hub.vesselsNow().stale, undefined)
		assert.equal(a.vessels.length, 1) // nothing changed, so no event
		// The connection fails: now the vessels are stale, and the next event says so.
		last().fail()
		assert.equal(hub.vesselsNow().stale, true)
		await advance(t, 5000)
		assert.deepEqual(a.vessels[1], { now: start + 10_000, source: 'aisstream.io', vessels: [], stale: true })

		// A first connection that never opens is stale once it is given up, after 90 s.
		const other = vesselHub(t)
		watcher(t, other.hub)
		await advance(t, 89_500)
		assert.equal(other.hub.vesselsNow().stale, undefined)
		await advance(t, 500)
		assert.equal(other.last().closed, true)
		assert.equal(other.hub.vesselsNow().stale, true)
	})

	test('a lost connection marks the vessels stale until it is back', async (t) => {
		mockClock(t)
		const { hub, opened, last } = vesselHub(t)
		const a = watcher(t, hub)
		last().open()
		hear(last(), ais.position())
		await advance(t, 5000)
		assert.equal(a.vessels.length, 2)
		assert.equal(a.vessels[1].stale, undefined)
		last().drop()
		await advance(t, 5000)
		assert.equal(a.vessels.length, 3)
		assert.equal(a.vessels[2].stale, true)
		assert.equal(hub.vesselsNow().stale, true)
		// It connects again 4 to 6 seconds after the drop. While that connection is opening the vessels are still
		// stale, and the next event after it opens says they are current again.
		await advance(t, 1000)
		assert.equal(opened.length, 2)
		assert.equal(hub.vesselsNow().stale, true)
		last().open()
		await advance(t, 4000)
		assert.equal(a.vessels.length, 4)
		assert.equal(a.vessels[3].stale, undefined)
	})

	test('a vessel not heard for 15 minutes leaves the map, and the event says so', async (t) => {
		mockClock(t)
		const { hub, last } = vesselHub(t)
		const a = watcher(t, hub)
		last().open()
		hear(last(), ais.position())
		await advance(t, 10 * 60_000)
		hear(last(), ais.statics(263999999))
		await advance(t, 5 * 60_000 - 1000)
		assert.equal(a.vessels.length, 2)
		await advance(t, 1000)
		assert.equal(a.vessels.length, 3)
		assert.deepEqual(a.vessels[2], { now: a.vessels[2].now, source: 'aisstream.io', vessels: [] })
		await advance(t, 60_000)
		assert.equal(a.vessels.length, 3)
	})

	test('polling vesselsNow opens the connection, which closes a minute after the polls stop, and is no aircraft demand', async (t) => {
		const start = mockClock(t)
		const said = []
		const { hub, opened, last } = vesselHub(t, { onDemand: (wanted) => said.push(wanted) })
		assert.deepEqual(hub.vesselsNow(), { now: start, source: 'aisstream.io', vessels: [] })
		assert.equal(opened.length, 1)
		last().open()
		hear(last(), ais.position())
		await advance(t, 5000)
		assert.deepEqual(
			hub.vesselsNow().vessels.map((v) => [v.mmsi, v.seen]),
			[['263622000', 5]],
		)
		// The last poll was at 5 s, so it counts as watching until 15 s, and the connection is closed a minute later.
		await advance(t, 70_000)
		assert.equal(last().closed, false)
		await advance(t, 500)
		assert.equal(last().closed, true)
		assert.equal(opened.length, 1)
		// None of it was demand for the aircraft, so a feeder would never have been told to start.
		assert.deepEqual(said, [])
		assert.equal(hub.demand, false)
	})

	test('polling vesselsNow with vessels off does nothing at all', async (t) => {
		const start = mockClock(t)
		stubFetch(t, services())
		const said = []
		const { opened, openSocket } = fakeSockets()
		const hub = new Hub({ openSocket, onDemand: (wanted) => said.push(wanted) })
		for (let i = 0; i < 3; i++) {
			assert.deepEqual(hub.vesselsNow(), { now: start + i * 5000, source: '', vessels: [], off: true })
			await advance(t, 5000)
		}
		assert.deepEqual(said, [])
		assert.equal(hub.demand, false)
		assert.equal(hub.vessels.pollersUntil, 0)
		assert.equal(opened.length, 0)
	})

	test('pushed vessels take over from the connection, which comes back 30 s after the last push', async (t) => {
		const start = mockClock(t)
		const { hub, opened, last } = vesselHub(t)
		const a = watcher(t, hub)
		last().open()
		hear(last(), ais.classB())
		hub.pushVessels(pushedVessels(1))
		assert.equal(last().closed, true)
		for (let i = 0; i < 12; i++) {
			await advance(t, 5000)
			hub.pushVessels(pushedVessels(1))
		}
		assert.equal(opened.length, 1)
		// The pushed vessels took the place of the one heard from aisstream.io, and went out under the feeder's name.
		assert.equal(a.vessels.length, 13)
		assert.deepEqual(a.vessels.at(-1), { now: start + 60_000, source: 'feeder', vessels: [leixoes(6)] })

		// The pushes stop. Thirty seconds after the last one the Hub connects itself again. It keeps what was pushed,
		// under the feeder's name and marked stale until the connection is open and has been heard from.
		await advance(t, 29_500)
		assert.equal(opened.length, 1)
		await advance(t, 500)
		assert.equal(opened.length, 2)
		const held = hub.vesselsNow()
		assert.deepEqual([held.source, held.stale, held.vessels.map((v) => v.mmsi)], ['feeder', true, ['263622000']])
		// Open, but nothing heard on it yet: what is held is still the feeder's last list, so it stays stale.
		last().open()
		const opening = hub.vesselsNow()
		assert.deepEqual([opening.source, opening.stale], ['feeder', true])
		await advance(t, 5000)
		assert.deepEqual([a.vessels.at(-1).source, a.vessels.at(-1).stale], ['feeder', true])
		hear(last(), ais.position(263622000, { Sog: 4 }))
		await advance(t, 5000)
		assert.deepEqual(a.vessels.at(-1).vessels, [{ ...leixoes(), sog: 4, seen: a.vessels.at(-1).vessels[0].seen }])
		assert.equal(a.vessels.at(-1).source, 'aisstream.io')
		assert.equal(a.vessels.at(-1).stale, undefined)
	})

	test('a feeder pushing vessels every 31 s cannot make the Hub reconnect every 31 s', async (t) => {
		mockClock(t)
		t.mock.method(Math, 'random', () => 0.5)
		const { hub, opened } = vesselHub(t)
		watcher(t, hub)
		for (let i = 0; i < 20; i++) {
			hub.pushVessels(pushedVessels(1))
			await advance(t, 31_000)
		}
		// Each push closes a connection made a second before it, which counts as a failure, so the waits grow.
		assert.equal(opened.length, 7)
	})

	test('without a key, pushed vessels turn vessels on for as long as they keep coming, and their end is announced once', async (t) => {
		const start = mockClock(t)
		stubFetch(t, services())
		const { opened, openSocket } = fakeSockets()
		const hub = new Hub({ openSocket })
		const a = watcher(t, hub)
		hub.pushVessels(pushedVessels(1))
		await advance(t, 5000)
		assert.deepEqual(a.vessels, [{ now: start + 5000, source: 'feeder', vessels: [leixoes(6)] }])
		assert.deepEqual(hub.vesselsNow(), a.vessels[0])
		// The feeder can say its own source has gone quiet.
		hub.pushVessels(pushedVessels(1, { stale: true }))
		await advance(t, 5000)
		assert.equal(a.vessels[1].stale, true)
		// The last push was at 5 s, so vessels are off from 35 s, and the watchers are told so, once.
		await advance(t, 24_500)
		assert.equal(hub.vesselsNow().off, undefined)
		await advance(t, 500)
		assert.equal(hub.vesselsNow().off, true)
		assert.equal(a.vessels.length, 3)
		assert.deepEqual(a.vessels[2], { now: start + 35_000, source: '', vessels: [], off: true })
		await advance(t, 60_000)
		assert.equal(a.vessels.length, 3)
		assert.equal(watcher(t, hub).vessels.length, 0)
		// When they come back, so do the events.
		hub.pushVessels(pushedVessels(1))
		await advance(t, 5000)
		assert.equal(a.vessels.length, 4)
		assert.deepEqual(a.vessels[3].vessels, [leixoes(6)])
		assert.equal(opened.length, 0)
	})

	test('a connected feeder that has pushed vessels before gets 30 s after demand starts before the Hub connects itself', async (t) => {
		mockClock(t)
		const { hub, opened } = vesselHub(t, { feederPresent: () => true })
		const a = watcher(t, hub)
		assert.equal(opened.length, 1) // no vessels pushed yet, so nothing to wait for
		hub.pushVessels(pushedVessels(1))
		a.leave()
		await advance(t, 120_000)
		watcher(t, hub)
		await advance(t, 29_500)
		assert.equal(opened.length, 1)
		await advance(t, 500)
		assert.equal(opened.length, 2)
	})

	test('a woken Hub gives a feeder that is known to send vessels its 30 s, though it has had no push itself', async (t) => {
		mockClock(t)
		// A fresh Hub, as on Cloudflare when the object wakes from hibernation: the feeder's connection survived it,
		// and so did the mark that this feeder sends vessels, but nothing was pushed to this Hub yet.
		const { hub, opened } = vesselHub(t, { feederPresent: () => true, feederSendsVessels: () => true })
		const a = watcher(t, hub)
		await advance(t, 29_500)
		assert.equal(opened.length, 0)
		// Waiting for the feeder is not a fault either: nothing is stale yet.
		assert.deepEqual([a.vessels.length, a.vessels[0].vessels, a.vessels[0].stale], [1, [], undefined])
		await advance(t, 500)
		assert.equal(opened.length, 1) // no push came, so the Hub connects itself

		// A feeder not known to send vessels gets no wait, even when the Hub has had pushes before.
		const other = vesselHub(t, { feederPresent: () => true, feederSendsVessels: () => false })
		other.hub.pushVessels(pushedVessels(1))
		await advance(t, 120_000)
		watcher(t, other.hub)
		assert.equal(other.opened.length, 1)
	})

	test("a reload does not close the Hub's own connection, even when a connected feeder once pushed vessels", async (t) => {
		mockClock(t)
		const { hub, opened, last } = vesselHub(t, { feederPresent: () => true })
		hub.pushVessels(pushedVessels(1))
		await advance(t, 10 * 60_000)
		const a = watcher(t, hub)
		await advance(t, 30_000) // the feeder sent no vessels after start, so the Hub connects itself
		assert.equal(opened.length, 1)
		last().open()
		hear(last(), ais.position(), ais.statics())
		await advance(t, 5000)
		// A reload: the page goes, and comes back a second later.
		a.leave()
		await advance(t, 1000)
		const b = watcher(t, hub)
		assert.deepEqual([b.vessels[0].source, b.vessels[0].stale, b.vessels[0].vessels.length], ['aisstream.io', undefined, 1])
		await advance(t, 60_000)
		assert.equal(last().closed, false)
		assert.equal(opened.length, 1)
		assert.equal(hub.vesselsNow().source, 'aisstream.io')
	})
})

describe('sse', () => {
	test('writes one event in the server-sent events format', () => {
		assert.equal(sse('aircraft', { now: 1, ac: [] }), 'event: aircraft\ndata: {"now":1,"ac":[]}\n\n')
		assert.equal(sse('weather', null), 'event: weather\ndata: null\n\n')
	})

	test('keeps a value with line breaks on one data line', () => {
		const value = { raw: 'line one\n\nevent: aircraft\ndata: {"forged":true}\r\n' }
		const text = sse('weather', value)
		const lines = text.split('\n')
		assert.equal(lines.length, 4)
		assert.deepEqual([lines[0], lines[2], lines[3]], ['event: weather', '', ''])
		assert.ok(!text.includes('\r'))
		assert.deepEqual(JSON.parse(lines[1].slice('data: '.length)), value)
	})
})
