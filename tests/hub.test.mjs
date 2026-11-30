// The Hub in src/hub.mjs, which asks upstream on behalf of every subscriber, and sse(). The upstream services are a
// stubbed fetch and time is mocked, so every count of requests below is exact.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { Hub, sse } from '../src/hub.mjs'
import { FI, LOL, WX, DB, adsbdb, advance, answer, count, flightInfo, metar, mockClock, readsb, refuseNetwork, services, settle, snapshot, stubFetch } from './helpers.mjs'

refuseNetwork()

const aircraftAsked = (calls) => count(calls, FI) + count(calls, LOL)

// A subscriber that keeps what it is sent, and leaves when the test ends. With `fail` its send throws, as it does
// once a browser's connection has gone.
function watcher(t, hub, { fail = false } = {}) {
	const got = { aircraft: [], weather: [], calls: 0 }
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
