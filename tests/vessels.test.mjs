// public/vessels.js: what each vessel is, the model it is drawn as, where it is between two reports, and its flag.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { KINDS, DELAY, CARRY, kindOf, typeKey, hullOf, freeboardOf, makingWay, statusKey, headingOf, placeAt, addSample, easeTo, serverOffset, hullCentre, flagOf, flagName, deckPieces, buildModel } from '../public/vessels.js'
import { WORDS, wordsFor } from '../public/i18n.js'
import { coveredBy } from '../public/cars.js'
import { LIFT, TERRAIN_LIFT, ground } from '../public/iso.js'

const KT = 0.5144
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps
const parts = (m) => m.blocks.flatMap((b) => b.parts)
const roles = (m) => new Set(parts(m).map((p) => p.role).filter(Boolean))

describe('kindOf', () => {
	test('gives every range of AIS ship types its kind', () => {
		const expect = { 30: 'fishing', 31: 'tug', 32: 'tug', 33: 'dredger', 34: 'harbour', 35: 'military', 36: 'sailing', 37: 'pleasure', 50: 'launch', 51: 'launch', 52: 'tug', 53: 'harbour', 54: 'harbour', 55: 'launch', 58: 'harbour' }
		for (const [type, kind] of Object.entries(expect)) assert.equal(kindOf(Number(type)), kind, type)
		for (let type = 40; type <= 49; type++) assert.equal(kindOf(type), 'fast', type)
		for (let type = 60; type <= 69; type++) assert.equal(kindOf(type), 'passenger', type)
		for (let type = 70; type <= 79; type++) assert.equal(kindOf(type), 'cargo', type)
		for (let type = 80; type <= 89; type++) assert.equal(kindOf(type), 'tanker', type)
		for (const type of [1, 20, 29, 38, 56, 57, 59, 90, 99]) assert.equal(kindOf(type), 'other', type)
	})

	test('draws an unknown or impossible type as a plain boat', () => {
		for (const type of [null, undefined, 0, 100, 255, -1, 52.5, '52']) assert.equal(kindOf(type), 'other', String(type))
	})

	test('before the type is heard, goes by a status of fishing or sailing', () => {
		assert.equal(kindOf(null, 7), 'fishing')
		assert.equal(kindOf(null, 8), 'sailing')
		assert.equal(kindOf(null, 0), 'other')
		// A known type wins over the status.
		assert.equal(kindOf(70, 8), 'cargo')
	})

	test('every kind has a size to use until the real one is heard', () => {
		for (const [kind, k] of Object.entries(KINDS)) assert.ok(k.len > k.beam && k.beam > 0, kind)
	})
})

describe('typeKey', () => {
	test('names each range of types', () => {
		assert.equal(typeKey(52), 'vtTug')
		assert.equal(typeKey(31), 'vtTowing')
		assert.equal(typeKey(45), 'vtFast')
		assert.equal(typeKey(69), 'vtPassenger')
		assert.equal(typeKey(70), 'vtCargo')
		assert.equal(typeKey(84), 'vtTanker')
		assert.equal(typeKey(95), 'vtOther')
		assert.equal(typeKey(57), 'vtOther')
	})

	test('says nothing for an unknown type', () => {
		for (const type of [null, 0, 100, 3.5]) assert.equal(typeKey(type), null)
	})

	test('every word it can give is in both languages', () => {
		for (let type = 1; type <= 99; type++) {
			const key = typeKey(type)
			assert.ok(WORDS.en[key] && WORDS.pt[key], `${type}: ${key}`)
		}
		assert.ok(WORDS.en.vessel && WORDS.pt.vessel)
	})
})

describe('hullOf', () => {
	test('takes the length and beam from the four distances, and puts the middle where the antenna says', () => {
		// The antenna 120 m from the bow, 20 m from the stern, 8 m from port and 10 m from starboard.
		assert.deepEqual(hullOf([120, 20, 8, 10], 'cargo'), { len: 140, beam: 18, ahead: 50, right: 1, known: true })
		// An antenna at the stern, on the centreline: the middle is ahead of it.
		assert.deepEqual(hullOf([0, 30, 4, 4], 'tug'), { len: 30, beam: 8, ahead: -15, right: 0, known: true })
	})

	test('puts the hull on the position when the place of the antenna is not known (A and C both 0)', () => {
		assert.deepEqual(hullOf([0, 30, 0, 8], 'other'), { len: 30, beam: 8, ahead: 0, right: 0, known: true })
	})

	test('falls back on the usual size of its kind without a size, or with one that cannot be right', () => {
		for (const dim of [null, undefined, [0, 0, 0, 0], [10, 10, 0, 0], [400, 300, 10, 10], [10, 'x', 2, 2], [10, 10, 2]]) {
			assert.deepEqual(hullOf(dim, 'tanker'), { len: KINDS.tanker.len, beam: KINDS.tanker.beam, ahead: 0, right: 0, known: false }, JSON.stringify(dim))
		}
	})

	test('never draws a hull wider than it is long', () => {
		assert.ok(hullOf([5, 5, 20, 20]).beam <= 6)
	})
})

describe('freeboardOf', () => {
	test('the deeper it sits, the lower its freeboard', () => {
		let before = Infinity
		for (const draught of [5, 8, 11, 14, 17]) {
			const { free } = freeboardOf('tanker', 250, draught)
			assert.ok(free < before, `${draught}: ${free}`)
			before = free
		}
	})

	test('a light tanker shows its red anti-fouling and a laden one does not', () => {
		const light = freeboardOf('tanker', 250, 6)
		const laden = freeboardOf('tanker', 250, 15.5)
		assert.ok(light.band > 5 && laden.band < 0.1)
		assert.ok(light.free > laden.free * 2)
		assert.equal(laden.laden, 1)
	})

	test('without a draught it is drawn half laden', () => {
		const half = freeboardOf('cargo', 200, null)
		assert.equal(half.laden, 0.5)
		assert.ok(half.free < freeboardOf('cargo', 200, 3).free && half.free > freeboardOf('cargo', 200, 10).free)
	})

	test('small craft show no anti-fouling band', () => {
		assert.equal(freeboardOf('sailing', 11, 1).band, 0)
		assert.equal(freeboardOf('tug', 30, 3).band, 0)
	})
})

describe('what it is doing', () => {
	test('making way means more than half a knot, and two at anchor or moored', () => {
		assert.equal(makingWay(null, 0), false)
		assert.equal(makingWay(0.4, 0), false)
		assert.equal(makingWay(0.6, 0), true)
		assert.equal(makingWay(1.5, 1), false)
		assert.equal(makingWay(1.5, 5), false)
		assert.equal(makingWay(3, 5), true)
	})

	test('says what each status means', () => {
		assert.equal(statusKey(1, 0.1), 'vsAnchor')
		assert.equal(statusKey(5, 0), 'vsMoored')
		assert.equal(statusKey(6, 0), 'vsAground')
		assert.equal(statusKey(7, 3), 'vsFishing')
		assert.equal(statusKey(8, 5), 'vsSailing')
		assert.equal(statusKey(0, 11), 'vsUnderWay')
		assert.equal(statusKey(0, 0), 'vsStopped')
		assert.equal(statusKey(0, null), 'vsUnderWay')
		assert.equal(statusKey(15, 0.2), 'vsStopped')
		assert.equal(statusKey(null, 6), 'vsUnderWay')
		assert.equal(statusKey(null, null), null)
	})

	test('a ship "moored" at eight knots is under way: its crew forgot to change the status', () => {
		assert.equal(statusKey(5, 8), 'vsUnderWay')
		assert.equal(statusKey(1, 8), 'vsUnderWay')
	})

	test('every status word is in both languages', () => {
		for (const nav of [null, 0, 1, 2, 3, 4, 5, 6, 7, 8, 15]) {
			for (const sog of [null, 0, 10]) {
				const key = statusKey(nav, sog)
				if (key) assert.ok(WORDS.en[key] && WORDS.pt[key], key)
			}
		}
		for (const key of ['knots', 'lastHeardMin', 'noVessels', 'aisStale', 'madeira', 'azores']) assert.ok(WORDS.en[key] && WORDS.pt[key], key)
	})

	test('points along the heading, else the course while it moves, else the heading it had', () => {
		assert.equal(headingOf(121, 123, true, 90), 121)
		assert.equal(headingOf(null, 123, true, 90), 123)
		assert.equal(headingOf(null, 123, false, 90), 90)
		assert.equal(headingOf(null, 123, false, null), 123)
		assert.equal(headingOf(null, null, false, null), 0)
		// 511 is what AIS sends for "not known".
		assert.equal(headingOf(511, 200, true), 200)
	})
})

describe('placeAt', () => {
	const at = (t, x, y, more = {}) => ({ t, x, y, hdg: 90, cog: 90, sog: 10, moving: true, ...more })

	test('is shown further behind the feed than the planes, and carried on for about a minute', () => {
		assert.ok(DELAY >= 10000 && DELAY <= 30000)
		assert.ok(CARRY >= 30 && CARRY <= 90)
	})

	test('moves in a straight line between two reports', () => {
		const s = [at(0, 0, 0), at(10000, 100, 50)]
		assert.deepEqual(placeAt(s, 5000), { x: 50, y: 25, hdg: 90, i: 0 })
		assert.deepEqual(placeAt(s, 10000), { x: 100, y: 50, hdg: 90, i: 1 })
	})

	test('says which report it works from, so that what the vessel is doing changes when it gets there', () => {
		const s = [at(0, 0, 0, { nav: 0 }), at(10000, 100, 0, { nav: 0 }), at(20000, 100, 0, { nav: 5, moving: false, sog: 0 })]
		assert.equal(placeAt(s, 15000).i, 1)
		assert.equal(s[placeAt(s, 19999).i].nav, 0)
		assert.equal(s[placeAt(s, 20000).i].nav, 5)
		assert.equal(placeAt(s, -5000).i, 0)
	})

	test('turns the short way round between two reports', () => {
		const s = [at(0, 0, 0, { hdg: 350 }), at(10000, 0, 0, { hdg: 10 })]
		assert.ok(near(placeAt(s, 5000).hdg, 0) || near(placeAt(s, 5000).hdg, 360))
	})

	test('before its first report, one making way is as far back along its course as it has come since', () => {
		const p = placeAt([at(10000, 0, 0), at(20000, 50, 0)], 0)
		assert.ok(near(p.x, -10 * KT * 10) && near(p.y, 0))
		const far = placeAt([at(600000, 0, 0)], 0)
		assert.ok(near(far.x, -10 * KT * CARRY))
	})

	test('before its first report, one that is still waits there', () => {
		assert.deepEqual(placeAt([at(10000, 5, 5, { moving: false, sog: 0 }), at(20000, 9, 9)], 0), { x: 5, y: 5, hdg: 90, i: 0 })
	})

	test('goes on along its course at its speed past the last report', () => {
		const p = placeAt([at(0, 0, 0)], 30000)
		assert.ok(near(p.x, 10 * KT * 30) && near(p.y, 0))
		// Due north is up the map, which is -y.
		const north = placeAt([at(0, 0, 0, { cog: 0 })], 10000)
		assert.ok(near(north.x, 0) && near(north.y, -10 * KT * 10))
	})

	test('stops where the carrying left it, and never goes on for long', () => {
		const p = placeAt([at(0, 0, 0)], 600000)
		assert.ok(near(p.x, 10 * KT * CARRY))
	})

	test('goes along the heading when the course is not known', () => {
		const p = placeAt([at(0, 0, 0, { cog: null, hdg: 180 })], 10000)
		assert.ok(near(p.x, 0) && near(p.y, 10 * KT * 10))
	})

	test('a vessel that is not making way stays where it was last heard', () => {
		assert.deepEqual(placeAt([at(0, 7, 8, { moving: false, sog: 0.3 })], 60000), { x: 7, y: 8, hdg: 90, i: 0 })
	})
})

describe('addSample', () => {
	const report = (t, x, y, more = {}) => ({ t, x, y, hdg: 90, cog: 90, sog: 10, heading: 90, nav: 0, moving: true, ...more })

	test('adds a new report and keeps the last eight', () => {
		const s = []
		for (let i = 0; i < 10; i++) assert.equal(addSample(s, report(i * 5000, i * 25, 0)), 'added')
		assert.equal(s.length, 8)
		assert.equal(s[0].t, 10000)
	})

	test('takes the same report sent again for the same, even with a new time', () => {
		const s = [report(0, 0, 0)]
		assert.equal(addSample(s, report(300, 0, 0)), 'same')
		// Through the feeder the time is worked out again on each push.
		assert.equal(addSample(s, report(4000, 0.3, -0.2)), 'same')
		assert.equal(s.length, 1)
	})

	test('takes a report at the same place for a new one if what the vessel is doing has changed', () => {
		const s = [report(0, 0, 0)]
		assert.equal(addSample(s, report(5000, 0, 0, { nav: 5, sog: 0, moving: false })), 'added')
		assert.equal(addSample(s, report(10000, 0, 0, { nav: 5, sog: 0, moving: false, heading: 95 })), 'added')
	})

	test('ignores a report older than the last', () => {
		const s = [report(10000, 0, 0)]
		assert.equal(addSample(s, report(5000, 50, 0)), 'same')
		assert.equal(s.length, 1)
	})

	test('forgets the old reports after a gap longer than the carrying, so the vessel is put at its new place', () => {
		const s = [report(0, 0, 0), report(5000, 25, 0)]
		assert.equal(addSample(s, report(5000 + CARRY * 1000 + 1, 2500, 0)), 'gap')
		assert.deepEqual(s.map((r) => r.x), [2500])
		// Placed on the new report, never on a line from the old ones across whatever lies between.
		const p = placeAt(s, 5000 + CARRY * 1000 + 1)
		assert.equal(p.x, 2500)
		const short = [report(0, 0, 0)]
		assert.equal(addSample(short, report(CARRY * 1000, 300, 0)), 'added')
	})
})

describe('easeTo', () => {
	test('eases towards the new place over about half a second', () => {
		const v = { x: 0, y: 0, hdg: 0 }
		easeTo(v, { x: 100, y: 0, hdg: 0 }, 0.016)
		assert.ok(v.x > 0 && v.x < 10)
	})

	test('goes straight there when it has no place yet, after a gap, or after a while with no frames', () => {
		for (const [v, options] of [[{ x: 0, y: 0, hdg: null }, {}], [{ x: 0, y: 0, hdg: 0 }, { snap: true }], [{ x: 0, y: 0, hdg: 0 }, { idle: 5000 }]]) {
			easeTo(v, { x: 2500, y: 10, hdg: 45 }, 0.1, options)
			assert.deepEqual(v, { x: 2500, y: 10, hdg: 45 })
		}
	})
})

describe('serverOffset', () => {
	test('follows the vessel snapshots, not the browser clock alone', () => {
		const list = []
		assert.equal(serverOffset(list, 1_000_500, 1_000_000), 500)
		assert.equal(serverOffset(list, 1_005_500, 1_005_000), 500)
	})

	test('is not pulled back by one answer that waited in a cache', () => {
		const list = []
		serverOffset(list, 1_000_500, 1_000_000)
		// A polled answer up to 5 s old.
		assert.equal(serverOffset(list, 1_006_000, 1_010_000), 500)
	})

	test('follows a change to the browser clock within a minute', () => {
		const list = []
		serverOffset(list, 1_000_500, 1_000_000)
		// The browser clock is put an hour forward: the offset falls by an hour once the old one is a minute old.
		const later = 1_000_000 + 3_600_000 + 61_000
		assert.equal(serverOffset(list, 1_061_500, later), 1_061_500 - later)
		// And a clock put back raises it at once.
		assert.equal(serverOffset(list, 1_070_000, 900_000), 170_000)
	})

	test('a snapshot without a time changes nothing', () => {
		const list = []
		serverOffset(list, 2000, 1000)
		assert.equal(serverOffset(list, undefined, 1500), 1000)
		assert.equal(serverOffset([], undefined, 1500), 0)
	})
})

describe('hullCentre', () => {
	test('lies ahead of and to starboard of the antenna as the vessel points', () => {
		assert.deepEqual(hullCentre(0, 0, 0, 100, 0).map((v) => Math.round(v) + 0), [0, -100])
		assert.deepEqual(hullCentre(0, 0, 90, 100, 0).map((v) => Math.round(v) + 0), [100, 0])
		// Heading north, starboard is east.
		assert.deepEqual(hullCentre(0, 0, 0, 0, 10).map((v) => Math.round(v) + 0), [10, 0])
		assert.deepEqual(hullCentre(5, 5, 123), [5, 5])
	})
})

describe('the flag', () => {
	const flags = {
		263: 'PT', 255: 'PT', 204: 'PT', 224: 'ES', 225: 'ES', 232: 'GB', 233: 'GB', 234: 'GB', 235: 'GB', 226: 'FR', 227: 'FR', 228: 'FR',
		211: 'DE', 218: 'DE', 244: 'NL', 245: 'NL', 246: 'NL', 247: 'IT', 219: 'DK', 220: 'DK', 257: 'NO', 258: 'NO', 259: 'NO',
		237: 'GR', 239: 'GR', 240: 'GR', 241: 'GR', 248: 'MT', 249: 'MT', 256: 'MT', 215: 'MT', 229: 'MT', 209: 'CY', 210: 'CY', 212: 'CY',
		636: 'LR', 637: 'LR', 351: 'PA', 352: 'PA', 353: 'PA', 354: 'PA', 355: 'PA', 356: 'PA', 357: 'PA', 370: 'PA', 371: 'PA', 372: 'PA',
		373: 'PA', 374: 'PA', 538: 'MH', 311: 'BS', 304: 'AG', 305: 'AG', 477: 'HK', 563: 'SG', 564: 'SG', 565: 'SG', 566: 'SG',
	}

	test('is read from the first three digits of the MMSI', () => {
		for (const [mid, code] of Object.entries(flags)) assert.equal(flagOf(`${mid}123456`)?.code, code, mid)
	})

	test('knows the registers of Madeira and the Azores', () => {
		assert.deepEqual(flagOf('255805000'), { code: 'PT', part: 'madeira' })
		assert.deepEqual(flagOf('204225000'), { code: 'PT', part: 'azores' })
		assert.deepEqual(flagOf('263622000'), { code: 'PT' })
	})

	test('gives no flag for a MID it does not know, or for what is not a ship', () => {
		assert.equal(flagOf('200123456'), null)
		assert.equal(flagOf('299123456'), null)
		// A coast station, an aid to navigation, a short or a missing number.
		assert.equal(flagOf('002630100'), null)
		assert.equal(flagOf('992636001'), null)
		assert.equal(flagOf('26362200'), null)
		assert.equal(flagOf(null), null)
	})

	test('is named in the language of the page', () => {
		assert.equal(flagName('263622000', 'en-GB', wordsFor('en')), 'Portugal')
		assert.equal(flagName('255805000', 'en-GB', wordsFor('en')), 'Portugal (Madeira)')
		assert.equal(flagName('204225000', 'pt-PT', wordsFor('pt')), 'Portugal (Açores)')
		assert.equal(flagName('224000000', 'pt-PT', wordsFor('pt')), 'Espanha')
		assert.equal(flagName('200123456', 'en-GB'), null)
	})
})

describe('deckPieces', () => {
	// A road deck 20 m above the water, 100 m long, running east.
	const deck = { c: 1, p: [0, 0, 100, 0], z: [200, 200] }
	const covered = coveredBy(deckPieces([deck]))
	const UP = ground(0, -1)
	const behind = (metres) => [50 + UP[0] * metres * TERRAIN_LIFT, UP[1] * metres * TERRAIN_LIFT]

	test('cuts a deck into slabs as deep as the deck, for coveredBy', () => {
		const pieces = deckPieces([deck])
		assert.equal(pieces.length, 10)
		for (const [height] of pieces) assert.ok(height > 0 && height * LIFT < 4 * TERRAIN_LIFT)
	})

	test('hides the water where the deck is drawn on the screen', () => {
		// The ground point the deck's top is drawn over, and one the underside is drawn over.
		assert.equal(covered(...behind(20)), true)
		assert.equal(covered(...behind(18)), true)
	})

	test('does not hide the water under the deck or just behind it, which shows below the deck', () => {
		assert.equal(covered(50, 0), false)
		assert.equal(covered(...behind(10)), false)
		assert.equal(covered(...behind(30)), false)
	})

	test('does not hide what is in front of the deck', () => {
		assert.equal(covered(50, 30), false)
	})

	test('is as wide as the deck is drawn: the Metro deck narrower than a road deck', () => {
		const width = (c) => {
			const [, ring] = deckPieces([{ ...deck, c }])[0]
			return Math.abs(ring[1] - ring[5])
		}
		assert.ok(near(width(1), 10) && near(width(5), 4.6))
	})
})

describe('buildModel', () => {
	const box = (mmsi, len, beam, more = {}) => ({ mmsi, type: 70, dim: [len * 0.8, len * 0.2, beam / 2, beam / 2], draught: len * 0.04, nav: 0, ...more })
	// A container ship and a bulk carrier are told apart by a guess from the MMSI: these find one of each.
	const candidates = Array.from({ length: 40 }, (_, i) => String(636000000 + i * 7919))
	const containerShip = (len, beam) => candidates.map((mmsi) => buildModel(box(mmsi, len, beam))).find((m) => roles(m).has('bay'))
	const sample = [
		{ mmsi: '636092000', type: 71, dim: [250, 50, 24, 24], draught: 12, nav: 0, moving: true },
		{ mmsi: '538001234', type: 80, dim: [200, 50, 22, 22], draught: 15, nav: 1 },
		{ mmsi: '248123000', type: 60, dim: [250, 44, 18, 20], draught: 8, nav: 5 },
		{ mmsi: '263111000', type: 60, dim: [60, 20, 5, 6], draught: 1.6, nav: 0, moving: true },
		{ mmsi: '263222000', type: 52, dim: [20, 10, 6, 6], nav: 0, moving: true },
		{ mmsi: '263333000', type: 50, dim: [10, 5, 2, 2], nav: 0, moving: true },
		{ mmsi: '263444000', type: 30, dim: [14, 8, 3, 3], nav: 7, moving: true },
		{ mmsi: '263555000', type: 36, dim: [8, 4, 2, 2], nav: 8, moving: true },
		{ mmsi: '263556000', type: 36, dim: [30, 10, 3, 3], nav: 5 },
		{ mmsi: '263666000' },
		...[37, 40, 33, 35, 34, 90, 75, 85, 62].flatMap((type) => [{ mmsi: `26377${type}00`, type }, { mmsi: `26388${type}00`, type, dim: [40, 20, 6, 6], draught: 3 }]),
	]

	test('every part stays within the length and beam of the hull', () => {
		for (const v of sample) {
			const m = buildModel(v)
			const h = m.len / 2 + 1e-6
			const w = m.beam / 2 + 1e-6
			for (const p of parts(m)) {
				if (p.outboard) continue
				const pts = p.type === 'solid' ? [...p.lo, ...p.hi] : p.pts.filter((_, i) => i % 3 !== 2)
				for (let i = 0; i < pts.length; i += 2) {
					assert.ok(Math.abs(pts[i]) <= h && Math.abs(pts[i + 1]) <= w, `${m.kind} ${v.mmsi}: ${p.type} ${p.role || ''} at ${pts[i].toFixed(1)}, ${pts[i + 1].toFixed(1)} outside ${m.len} × ${m.beam}`)
				}
			}
		}
	})

	test('every solid has an outline at its top as long as the one at its foot, and heights the right way up', () => {
		for (const v of sample) {
			for (const p of parts(buildModel(v))) {
				if (p.type !== 'solid') continue
				assert.equal(p.lo.length, p.hi.length)
				assert.ok(p.z1 > p.z0)
			}
		}
	})

	test('every part has a colour the page can shade', () => {
		const hex = /^#[0-9a-f]{6}$/
		for (const v of [...sample, ...candidates.map((mmsi) => box(mmsi, 300, 48))]) {
			const m = buildModel(v)
			assert.match(m.colour, hex)
			for (const p of parts(m)) {
				assert.match(p.colour, hex, `${m.kind} ${p.type} ${p.role || ''}`)
				if (p.type === 'solid' && p.top !== null) assert.match(p.top, hex)
				if (p.stripe) assert.match(p.stripe[2], hex)
			}
			for (const l of m.lights) assert.match(l.colour, hex)
		}
	})

	test('its size and place come from the AIS dimensions', () => {
		const m = buildModel({ mmsi: '263622000', type: 52, dim: [20, 10, 6, 6] })
		assert.deepEqual([m.len, m.beam, m.ahead, m.right, m.known], [30, 12, 5, 0, true])
	})

	test('a long narrow hull and a short wide one are drawn so', () => {
		const long = buildModel({ mmsi: '263000001', type: 90, dim: [50, 50, 5, 5] })
		const short = buildModel({ mmsi: '263000001', type: 90, dim: [15, 15, 7, 7] })
		assert.ok(long.len / long.beam > 9 && short.len / short.beam < 2.2)
		const hull = (m) => parts(m).find((p) => p.role === 'hull').hi
		const span = (pts, k) => Math.max(...pts.filter((_, i) => i % 2 === k)) - Math.min(...pts.filter((_, i) => i % 2 === k))
		assert.ok(near(span(hull(long), 0), 100, 0.01) && near(span(hull(long), 1), 10, 0.01))
		assert.ok(near(span(hull(short), 0), 30, 0.01) && near(span(hull(short), 1), 14, 0.01))
	})

	test('a tanker and a container ship of the same size differ', () => {
		const ship = containerShip(200, 32)
		const tanker = buildModel({ mmsi: '538000001', type: 80, dim: [160, 40, 16, 16], draught: 8, nav: 0 })
		assert.ok(ship && roles(ship).has('bay') && !roles(ship).has('pipe'))
		assert.ok(roles(tanker).has('pipe') && roles(tanker).has('manifold') && !roles(tanker).has('bay'))
	})

	test('the number of container bays follows the length', () => {
		const counts = [120, 200, 300].map((len) => containerShip(len, Math.round(len / 6.5)).sections)
		assert.ok(counts[0] < counts[1] && counts[1] < counts[2], counts.join(' '))
		// One to every 40 feet of deck forward of the house, more or less.
		assert.ok(counts[2] > 12 && counts[2] < 24, String(counts[2]))
	})

	test('the number of tank sections on a tanker follows the length', () => {
		const short = buildModel({ mmsi: '538000001', type: 80, dim: [80, 20, 8, 8] })
		const long = buildModel({ mmsi: '538000001', type: 80, dim: [220, 50, 22, 22] })
		assert.ok(short.sections < long.sections)
	})

	test('the freeboard falls as the draught rises', () => {
		let before = Infinity
		for (const draught of [4, 7, 10, 13, 16]) {
			const m = buildModel({ mmsi: '538000001', type: 80, dim: [200, 50, 22, 22], draught })
			assert.ok(m.free < before)
			before = m.free
		}
		const light = buildModel({ mmsi: '538000001', type: 80, dim: [200, 50, 22, 22], draught: 5 })
		assert.ok(light.band > 3)
	})

	test('the same MMSI always looks the same, and different ones do not all look alike', () => {
		const v = { mmsi: '636092000', type: 71, dim: [250, 50, 24, 24], draught: 12 }
		assert.deepEqual(buildModel(v), buildModel({ ...v }))
		const colours = new Set(candidates.map((mmsi) => buildModel({ ...v, mmsi }).colour))
		assert.ok(colours.size > 2)
	})

	test('a tanker sits on a red or green deck, and a dangerous cargo flies its flag', () => {
		const tanker = buildModel({ mmsi: '538000001', type: 81, dim: [160, 40, 16, 16] })
		const hull = parts(tanker).find((p) => p.role === 'hull')
		assert.ok(['#a8452f', '#96503f', '#55704f'].includes(hull.top))
		// Flag B is red whatever the category.
		for (const type of [81, 82, 83, 84, 73, 74]) assert.ok(parts(buildModel({ mmsi: '538000001', type, dim: [160, 40, 16, 16] })).some((p) => p.type === 'flat' && p.colour === '#d23a2a'), String(type))
		assert.ok(!parts(buildModel({ mmsi: '538000001', type: 80, dim: [160, 40, 16, 16] })).some((p) => p.type === 'flat'))
	})

	test('a river cruise ship is long and low, a sea-going one tall', () => {
		const river = buildModel({ mmsi: '263111000', type: 60, dim: [60, 20, 5, 6], draught: 1.6 })
		const sea = buildModel({ mmsi: '248123000', type: 60, dim: [250, 44, 18, 20], draught: 8 })
		assert.ok(river.height < 12 && sea.height > 40)
	})

	test('a sailing boat has its sails up under sail and down when it motors or is moored', () => {
		const sails = (nav, moving) => parts(buildModel({ mmsi: '263555000', type: 36, dim: [8, 4, 2, 2], nav, moving })).filter((p) => p.type === 'flat').length
		assert.equal(sails(8, true), 2)
		assert.equal(sails(0, true), 0)
		assert.equal(sails(5, false), 0)
	})

	test('shows the anchor chain at anchor and the fishing gear when fishing', () => {
		const anchored = buildModel({ mmsi: '538000001', type: 80, dim: [160, 40, 16, 16], nav: 1 })
		assert.ok(parts(anchored).some((p) => p.outboard))
		assert.ok(!parts(buildModel({ mmsi: '538000001', type: 80, dim: [160, 40, 16, 16], nav: 0 })).some((p) => p.outboard))
		const fishing = buildModel({ mmsi: '263444000', type: 30, dim: [14, 8, 3, 3], nav: 7, moving: true })
		assert.equal(parts(fishing).filter((p) => p.outboard).length, 2)
	})

	test('its lights follow what it is doing', () => {
		const colours = (v) => buildModel(v).lights.map((l) => l.colour)
		const way = colours({ mmsi: '263222000', type: 52, dim: [20, 10, 6, 6], nav: 0, moving: true })
		assert.ok(way.includes('#ff3b30') && way.includes('#3dff6e') && way.filter((c) => c === '#fff6e0').length === 2)
		const anchored = colours({ mmsi: '538000001', type: 80, dim: [160, 40, 16, 16], nav: 1, moving: false })
		assert.ok(anchored.length >= 1 && anchored.every((c) => c === '#fff6e0'))
		// Under sail there is no masthead light.
		const sailing = colours({ mmsi: '263555000', type: 36, dim: [8, 4, 2, 2], nav: 8, moving: true })
		assert.equal(sailing.filter((c) => c === '#fff6e0').length, 1)
	})

	test('shows red to port and green to starboard', () => {
		for (const v of [{ mmsi: '263222000', type: 52, dim: [20, 10, 6, 6], nav: 0, moving: true }, { mmsi: '538000002', type: 70, dim: [240, 60, 20, 20], nav: 0, moving: true }, { mmsi: '263555000', type: 36, dim: [8, 4, 2, 2], nav: 8, moving: true }]) {
			const lights = buildModel(v).lights
			const red = lights.filter((l) => l.colour === '#ff3b30')
			const green = lights.filter((l) => l.colour === '#3dff6e')
			assert.ok(red.length === 1 && green.length === 1, v.mmsi)
			// `r` runs to starboard.
			assert.ok(red[0].r < 0 && green[0].r > 0, v.mmsi)
		}
	})

	test('a boat engaged in fishing shows green over white and no masthead light', () => {
		for (const moving of [true, false]) {
			const lights = buildModel({ mmsi: '263444000', type: 30, dim: [14, 8, 3, 3], nav: 7, moving }).lights
			const green = lights.filter((l) => l.colour === '#3dff6e' && l.r === 0)
			assert.equal(green.length, 1)
			const white = lights.filter((l) => l.colour === '#fff6e0' && l.r === 0 && l.z > green[0].z - 3)
			// The all-round white just under the green, and no other white near the masthead.
			assert.equal(white.length, 1)
			assert.ok(white[0].z < green[0].z)
		}
	})

	test('before anything is known it is a modest plain boat of the usual size', () => {
		const m = buildModel({ mmsi: '263666000' })
		assert.equal(m.kind, 'other')
		assert.deepEqual([m.len, m.beam, m.known], [KINDS.other.len, KINDS.other.beam, false])
		assert.ok(m.height < 10)
	})
})
