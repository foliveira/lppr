// The two checks on input from outside: cleanSnapshot (snapshots pushed in by the feeder) and flightQuery (the
// parameters of /api/flight, which end up in an adsbdb URL).
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanSnapshot, flightQuery, callsign } from '../src/upstream.mjs'
import { snapshot } from './helpers.mjs'

const AIRCRAFT_FIELDS = ['hex', 'flight', 'reg', 'type', 'desc', 'cat', 'lat', 'lon', 'ground', 'alt', 'gs', 'track', 'heading', 'vs', 'squawk', 'seen']
const plane = (fields = {}) => ({ ...snapshot().ac[0], ...fields })
const one = (fields) => cleanSnapshot({ now: 1, source: 'feeder', ac: [plane(fields)] })

describe('cleanSnapshot', () => {
	test('keeps a well-formed snapshot as it is', () => {
		const good = snapshot()
		assert.deepEqual(cleanSnapshot(structuredClone(good)), good)
		// Also after a trip through JSON, which is how it arrives.
		assert.deepEqual(cleanSnapshot(JSON.parse(JSON.stringify(good))), good)
	})

	test('refuses anything that is not a snapshot', () => {
		for (const bad of [null, undefined, 0, 42, '', 'ac', true, [], [{ hex: '4ca123' }], {}, { ac: null }, { ac: {} }, { ac: 'abc' }, { ac: { length: 1, 0: plane() } }]) {
			assert.equal(cleanSnapshot(bad), null, `accepted ${JSON.stringify(bad)}`)
		}
	})

	test('refuses more than 400 aircraft', () => {
		const ac = Array.from({ length: 401 }, (_, i) => plane({ hex: i.toString(16).padStart(6, '0') }))
		assert.equal(cleanSnapshot({ now: 1, ac }), null)
		assert.equal(cleanSnapshot({ now: 1, ac: ac.slice(0, 400) }).ac.length, 400)
	})

	test('drops aircraft with a bad address or position and keeps the rest', () => {
		const bad = [
			null,
			'4ca123',
			42,
			[],
			{ ...plane(), hex: undefined },
			plane({ hex: '' }),
			plane({ hex: '4CA123' }),
			plane({ hex: '4ca12' }),
			plane({ hex: '4ca1234' }),
			plane({ hex: 'g4ca12' }),
			plane({ hex: '~~4ca12' }),
			plane({ hex: '4ca123\n' }),
			plane({ hex: '<b>4ca' }),
			// The right characters in the wrong type: a browser calling string methods on these would throw.
			plane({ hex: 123456 }),
			plane({ hex: ['4ca123'] }),
			plane({ lat: undefined }),
			plane({ lat: null }),
			plane({ lat: '41.2' }),
			plane({ lat: NaN }),
			plane({ lon: Infinity }),
			plane({ lon: -Infinity }),
			plane({ lon: [38] }),
		]
		const good = [plane({ hex: 'a1b2c3' }), plane({ hex: '~2a0001' })]
		const out = cleanSnapshot({ now: 1, ac: [bad[0], good[0], ...bad.slice(1), good[1]] })
		assert.deepEqual(
			out.ac.map((a) => a.hex),
			['a1b2c3', '~2a0001'],
		)
	})

	test('cuts over-long text to its limit', () => {
		const long = 'X'.repeat(100)
		const [a] = one({ flight: long, reg: long, type: long, desc: long, cat: long, squawk: long }).ac
		assert.deepEqual(
			{ flight: a.flight.length, reg: a.reg.length, type: a.type.length, desc: a.desc.length, cat: a.cat.length, squawk: a.squawk.length },
			{ flight: 8, reg: 12, type: 4, desc: 60, cat: 2, squawk: 4 },
		)
		assert.equal(cleanSnapshot({ now: 1, source: long, ac: [] }).source.length, 20)
	})

	test('turns fields of the wrong type into empty values', () => {
		const [a] = one({ flight: 123, reg: null, type: ['A20N'], desc: { x: 1 }, cat: true, squawk: 7700, ground: 'true', alt: '1200', gs: null, track: NaN, heading: Infinity, vs: [1], seen: 'now' }).ac
		assert.deepEqual(
			{ flight: a.flight, reg: a.reg, type: a.type, desc: a.desc, cat: a.cat, squawk: a.squawk, ground: a.ground, alt: a.alt, gs: a.gs, track: a.track, heading: a.heading, vs: a.vs, seen: a.seen },
			{ flight: '', reg: '', type: '', desc: '', cat: '', squawk: '', ground: false, alt: null, gs: null, track: null, heading: null, vs: null, seen: 0 },
		)
		for (const ground of [1, 'yes', {}, null]) assert.equal(one({ ground }).ac[0].ground, false)
		assert.equal(one({ ground: true }).ac[0].ground, true)
		const top = cleanSnapshot({ now: 'soon', source: 42, ac: [] })
		assert.equal(top.source, '')
		assert.equal(typeof top.now, 'number')
	})

	test('leaves out fields it does not know', () => {
		const sent = JSON.parse(`{
			"now": 1, "source": "feeder", "extra": "<script>", "__proto__": { "polluted": true },
			"ac": [{ "hex": "4ca123", "lat": 41.2, "lon": -8.6, "html": "<img src=x>", "constructor": 1, "__proto__": { "admin": true } }]
		}`)
		const out = cleanSnapshot(sent)
		assert.deepEqual(Object.keys(out), ['now', 'source', 'ac'])
		assert.deepEqual(Object.keys(out.ac[0]), AIRCRAFT_FIELDS)
		assert.equal(Object.getPrototypeOf(out.ac[0]), Object.prototype)
		assert.equal(out.ac[0].admin, undefined)
		assert.equal({}.polluted, undefined)
	})

	test('takes the current time when now is missing or not a number', (t) => {
		t.mock.timers.enable({ apis: ['Date'], now: 1_234_567_890_000 })
		assert.equal(cleanSnapshot({ ac: [] }).now, 1_234_567_890_000)
		assert.equal(cleanSnapshot({ now: '1', ac: [] }).now, 1_234_567_890_000)
		assert.equal(cleanSnapshot({ now: 5, ac: [] }).now, 5)
	})
})

describe('flightQuery', () => {
	const query = (search) => flightQuery(new URLSearchParams(search))

	test('accepts an address and callsign, in normal case', () => {
		assert.deepEqual(query('hex=4CA123&callsign=tap123'), { hex: '4ca123', callsign: 'TAP123' })
		assert.deepEqual(query('hex=a1b2c3&callsign=ABCDEFGH'), { hex: 'a1b2c3', callsign: 'ABCDEFGH' })
		assert.deepEqual(query('hex=a1b2c3'), { hex: 'a1b2c3', callsign: '' })
		assert.deepEqual(query('callsign=&hex=a1b2c3&other=1'), { hex: 'a1b2c3', callsign: '' })
	})

	test('refuses a bad address', () => {
		for (const hex of ['', '4ca12', '4ca1234', 'g4ca12', '~4ca12', '~4ca123', '4ca 12', '4ca12%', '4ca12/', '4ca123\n', '４ca123']) {
			assert.equal(query(new URLSearchParams({ hex, callsign: 'TAP1' })), null, `accepted hex ${JSON.stringify(hex)}`)
		}
		assert.equal(query('callsign=TAP1'), null)
	})

	test('refuses a callsign that is too long or not letters and digits', () => {
		for (const callsign of ['ABCDEFGHI', 'TAP-123', 'TAP_1', 'TAP 1', ' TAP1', 'TAP1\n', 'TAP1\r', 'TÄP1', 'TAP.1']) {
			assert.equal(query(new URLSearchParams({ hex: '4ca123', callsign })), null, `accepted callsign ${JSON.stringify(callsign)}`)
		}
	})

	test('lets nothing through that could change the upstream URL', () => {
		// As the values arrive once the query string has been decoded.
		const values = ['/', '../x', '?x=1', '#x', '&x=1', '=', '%', '%2F', '%2f', '%3F', '%23', '%25', '%252F', '%00', '\0', '\\', '@', ':', ';', '+', ' ', '\t']
		for (const trick of values) {
			assert.equal(query(new URLSearchParams({ hex: '4ca123', callsign: `TAP${trick}` })), null, `accepted callsign TAP${JSON.stringify(trick)}`)
			assert.equal(query(new URLSearchParams({ hex: `4ca12${trick}` })), null, `accepted hex 4ca12${JSON.stringify(trick)}`)
			assert.equal(query(new URLSearchParams({ hex: `${trick}4ca123` })), null, `accepted hex ${JSON.stringify(trick)}4ca123`)
		}
		// As they are written in the request's query string, %-encoded.
		const encoded = ['%2F', '%2f', '%3F', '%23', '%26', '%25', '%252F', '%00', '%0A', '%0D%0A', '+', '%20', '%2E%2E%2F', '%C0%AF']
		for (const trick of encoded) {
			assert.equal(query(`hex=4ca123&callsign=TAP${trick}`), null, `accepted callsign TAP${trick}`)
			assert.equal(query(`hex=4ca12${trick}`), null, `accepted hex 4ca12${trick}`)
			assert.equal(query(`hex=${trick}4ca123`), null, `accepted hex ${trick}4ca123`)
		}
		// Whatever is accepted is plain letters and digits only.
		for (const callsign of ['ſtap1', 'tapı', 'TAP1']) {
			const accepted = query(new URLSearchParams({ hex: '4ca123', callsign }))
			if (accepted) assert.match(accepted.callsign, /^[A-Z0-9]{0,8}$/)
		}
	})
})

describe('callsign', () => {
	test("reads '@' as a blank", () => {
		assert.equal(callsign('@@@@@@@@'), '')
		assert.equal(callsign('TAP123@@'), 'TAP123')
		assert.equal(callsign('  RYR7NG '), 'RYR7NG')
		assert.equal(callsign(undefined), '')
		assert.equal(callsign(42), '')
	})

	test('a pushed aircraft with no callsign has an empty one', () => {
		const snapshot = cleanSnapshot({ now: 1, ac: [{ hex: '4ca123', lat: 41.25, lon: -8.68, flight: '@@@@@@@@' }, { hex: '4ca124', lat: 41.25, lon: -8.68, flight: 'EZY12@@' }] })
		assert.deepEqual(
			snapshot.ac.map((a) => a.flight),
			['', 'EZY12'],
		)
	})
})
