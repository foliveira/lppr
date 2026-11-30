// public/cars.js: the made-up cars. The roads here are a few straight lines, so every position can be worked out
// by hand.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { busyness, buildNetwork, carsFor, createTraffic, locate, coveredBy, isHidden } from '../public/cars.js'
import { LIFT, ground } from '../public/iso.js'

// A repeatable stand-in for Math.random.
function seeded(seed = 1) {
	let s = seed
	return () => {
		s = (s * 1664525 + 1013904223) % 4294967296
		return s / 4294967296
	}
}

// One road of class `k`: [one-way, lanes, km/h].
const net = (...roads) => {
	const byClass = [[], [], []]
	const info = [[], [], []]
	for (const [k, points, facts] of roads) {
		byClass[k].push(points)
		info[k].push(...facts)
	}
	return buildNetwork(byClass, info)
}

describe('busyness', () => {
	// November: Porto, which keeps Lisbon's time, is on UTC.
	const at = (iso) => busyness(new Date(iso))

	test('stays between 0 and 1 all week', () => {
		for (let h = 0; h < 24 * 7; h += 0.25) {
			const level = at(new Date(Date.UTC(2026, 10, 23) + h * 3600000).toISOString())
			assert.ok(level >= 0 && level <= 1, `${h}: ${level}`)
		}
	})

	test('a working day peaks in the morning and the evening and is quiet at night', () => {
		const night = at('2026-11-25T03:30:00Z')
		const morning = at('2026-11-25T08:30:00Z')
		const noon = at('2026-11-25T13:00:00Z')
		const evening = at('2026-11-25T18:15:00Z')
		assert.ok(night < 0.1)
		assert.ok(morning > 0.9 && evening > 0.9)
		assert.ok(noon > night * 3 && noon < morning - 0.2)
	})

	test('a Sunday has no rush hour', () => {
		assert.ok(at('2026-11-29T08:30:00Z') < 0.5)
		assert.ok(at('2026-11-29T08:30:00Z') < at('2026-11-25T08:30:00Z') - 0.4)
	})

	test('goes by the clock in Portugal, summer time included', () => {
		// 07:30 UTC in July is 08:30 in Porto.
		assert.ok(Math.abs(at('2026-07-01T07:30:00Z') - at('2026-11-25T08:30:00Z')) < 1e-9)
	})
})

describe('buildNetwork', () => {
	test('joins roads end to end, in the direction they may be driven', () => {
		const n = net([0, [0, 0, 100, 0], [1, 2, 80]], [0, [100, 0, 200, 0], [1, 2, 80]], [1, [100, 0, 100, 100], [0, 2, 50]])
		const [a, b, c] = n.ways
		assert.deepEqual(a.next[0].map((o) => [n.ways.indexOf(o.way), o.dir]), [[1, 0], [2, 0]])
		// The motorway onwards is likelier than the turn-off.
		assert.ok(a.next[0][0].odds > a.next[0][1].odds)
		assert.deepEqual(b.next[0], [])
		// The two-way road leads nowhere at its far end, and at its near end onto the second motorway piece only:
		// the first piece ends there and cannot be entered.
		assert.deepEqual(c.next[0], [])
		assert.deepEqual(c.next[1].map((o) => n.ways.indexOf(o.way)), [1])
	})

	test('never sends a car back down the road it came by', () => {
		const n = net([1, [0, 0, 100, 0], [0, 2, 50]], [1, [100, 0, 200, 0], [0, 2, 50]])
		const [a, b] = n.ways
		assert.deepEqual(a.next[0].map((o) => [o.way, o.dir]), [[b, 0]])
		assert.deepEqual(b.next[1].map((o) => [o.way, o.dir]), [[a, 1]])
		assert.deepEqual(a.next[1], [])
	})

	test('counts lanes in each direction and fills in what is not mapped', () => {
		const n = net([0, [0, 0, 1000, 0], [1, 0, 0]], [1, [0, 50, 1000, 50], [0, 4, 0]], [2, [0, 90, 1000, 90], [0, 0, 30]])
		assert.deepEqual(n.ways.map((w) => w.lanes), [2, 2, 1])
		assert.deepEqual(n.laneMetres, [2000, 4000, 2000])
		// Limits of 80 and 50 km/h where none is mapped, and streets slower than their limit.
		assert.ok(Math.abs(n.ways[0].speed - (80 / 3.6) * 0.95) < 1e-9)
		assert.ok(Math.abs(n.ways[1].speed - (50 / 3.6) * 0.7) < 1e-9)
		assert.ok(Math.abs(n.ways[2].speed - (30 / 3.6) * 0.6) < 1e-9)
	})

	test('leaves out a road with no length', () => {
		assert.equal(net([0, [5, 5, 5, 5], [1, 2, 80]]).ways.length, 0)
	})
})

describe('locate', () => {
	const n = net([0, [0, 0, 100, 0, 100, 100], [1, 3, 80]], [1, [0, 0, 100, 0], [0, 2, 50]], [1, [0, 0, 100, 0], [0, 4, 50]])
	const [oneWay, twoWay, wide] = n.ways

	test('a one-way road has its lanes about its middle, the slow lane on the right', () => {
		// Going east, the right is south, which is +y.
		const slow = locate({ way: oneWay, dir: 0, lane: 0, s: 40 })
		const mid = locate({ way: oneWay, dir: 0, lane: 1, s: 40 })
		const fast = locate({ way: oneWay, dir: 0, lane: 2, s: 40 })
		assert.deepEqual([slow.x, mid.x, fast.x], [40, 40, 40])
		assert.ok(Math.abs(mid.y) < 1e-9 && slow.y > 2 && Math.abs(fast.y + slow.y) < 1e-9)
		assert.deepEqual([slow.ux, slow.uy], [1, 0])
	})

	test('follows the road round a corner', () => {
		// 50 m past the corner, going south: the right is west.
		const at = locate({ way: oneWay, dir: 0, lane: 0, s: 150 })
		assert.ok(Math.abs(at.y - 50) < 1e-9 && at.x < 98)
		assert.ok(Math.abs(at.ux) < 1e-9 && Math.abs(at.uy - 1) < 1e-9)
	})

	test('a two-way road keeps each direction on its own right', () => {
		const east = locate({ way: twoWay, dir: 0, lane: 0, s: 30 })
		const west = locate({ way: twoWay, dir: 1, lane: 0, s: 30 })
		assert.ok(east.y > 1 && Math.abs(east.x - 30) < 1e-9 && east.ux === 1)
		// 30 m from the far end, facing west, on the north side.
		assert.ok(west.y < -1 && Math.abs(west.x - 70) < 1e-9 && west.ux === -1)
		assert.ok(Math.abs(east.y + west.y) < 1e-9)
	})

	test('lanes are squeezed to stay on the road as it is drawn', () => {
		// Four lanes on a road drawn 10 m wide: the outer lane's middle stays well inside 5 m.
		const outer = locate({ way: wide, dir: 0, lane: 0, s: 10 })
		const inner = locate({ way: wide, dir: 0, lane: 1, s: 10 })
		assert.ok(outer.y > inner.y && inner.y > 0 && outer.y < 4)
	})

	test('a car on the ground has no height, and one on a bridge is at the height of its deck', () => {
		assert.equal(locate({ way: oneWay, dir: 0, lane: 0, s: 40 }).z, -1)
		// A road with a deck that climbs from 10 m to 20 m along its first 100 m, and is level after the corner.
		const [bridge] = net([0, [0, 0, 100, 0, 100, 100], [1, 3, 80]]).ways
		bridge.z = [10, 20, 20]
		assert.equal(locate({ way: bridge, dir: 0, lane: 0, s: 40 }).z, 14)
		assert.equal(locate({ way: bridge, dir: 0, lane: 2, s: 40 }).z, 14)
		assert.equal(locate({ way: bridge, dir: 0, lane: 0, s: 150 }).z, 20)
		// The other way along a two-way road is measured from the far end.
		const [back] = net([1, [0, 0, 100, 0], [0, 2, 50]]).ways
		back.z = [10, 20]
		assert.equal(locate({ way: back, dir: 1, lane: 0, s: 30 }).z, 17)
		// `out` is written over, so a height from the last car does not stay.
		const out = locate({ way: bridge, dir: 0, lane: 0, s: 40 })
		assert.equal(locate({ way: oneWay, dir: 0, lane: 0, s: 40 }, out).z, -1)
	})
})

describe('createTraffic', () => {
	// A square of one-way motorway, driven clockwise on screen, with no way out.
	const ring = () => net([0, [0, 0, 500, 0], [1, 2, 90]], [0, [500, 0, 500, 500], [1, 2, 90]], [0, [500, 500, 0, 500], [1, 2, 90]], [0, [0, 500, 0, 0], [1, 2, 90]])

	test('fills the roads with as many cars as the hour calls for', () => {
		const n = ring()
		const quiet = createTraffic(n, { random: seeded() })
		quiet.fill(0)
		const rush = createTraffic(n, { random: seeded() })
		rush.fill(1)
		// 4 km of motorway lane: 0.6 cars a kilometre at night, 6 at the busiest.
		assert.equal(carsFor(n, 0), 2)
		assert.equal(carsFor(n, 1), 24)
		assert.equal(quiet.cars.length, 2)
		assert.equal(rush.cars.length, 24)
		assert.equal(carsFor(n, 1, 10), 10)
	})

	test('each vehicle says what it is, so it can be drawn as one: lorries on motorways, buses in town', () => {
		const motorway = createTraffic(ring(), { random: seeded(3) })
		motorway.fill(1)
		const town = createTraffic(net([1, [0, 0, 4000, 0], [0, 2, 50]]), { random: seeded(3) })
		town.fill(1)
		for (const car of [...motorway.cars, ...town.cars]) {
			assert.ok(['car', 'taxi', 'lorry', 'bus'].includes(car.kind))
			assert.equal(car.len > 8, car.kind === 'lorry' || car.kind === 'bus')
		}
		assert.ok(motorway.cars.every((c) => c.kind !== 'bus'))
		assert.ok(town.cars.every((c) => c.kind !== 'lorry'))
		// The buses are STCP's blue.
		const long = createTraffic(net([1, [0, 0, 40000, 0], [0, 2, 50]]), { random: seeded(3) })
		long.fill(1)
		const buses = long.cars.filter((c) => c.kind === 'bus')
		assert.ok(buses.length > 0)
		assert.ok(buses.every((c) => c.colour === '#3f7fbd'))
	})

	test('some cars are taxis, black with a green roof or the older cream', () => {
		const t = createTraffic(net([1, [0, 0, 100000, 0], [0, 2, 50]]), { random: seeded(5) })
		t.fill(1)
		const taxis = t.cars.filter((c) => c.kind === 'taxi')
		const cars = t.cars.filter((c) => c.kind === 'car')
		assert.ok(taxis.length > 0 && taxis.length < cars.length / 10)
		assert.ok(taxis.some((c) => c.colour === '#1d2125' && c.roof === '#2e8c4f'))
		for (const c of taxis) assert.ok((c.colour === '#1d2125' && c.roof === '#2e8c4f') || c.colour === c.roof)
		assert.ok(cars.every((c) => c.roof === c.colour))
		assert.ok(new Set(cars.map((c) => c.colour)).size > 15)
	})

	test('cars go round, staying on the road, and none is lost where roads join', () => {
		const t = createTraffic(ring(), { random: seeded(7) })
		t.fill(0.5)
		const count = t.cars.length
		for (let i = 0; i < 600; i++) t.step(0.1, 0.5)
		assert.equal(t.cars.length, count)
		for (const car of t.cars) {
			assert.equal(car.dying, false)
			assert.ok(car.s >= 0 && car.s < car.way.len)
			const at = locate(car)
			// Within a lane and a half of the square's line.
			const off = Math.min(Math.abs(at.x), Math.abs(at.x - 500), Math.abs(at.y), Math.abs(at.y - 500))
			assert.ok(off < 5, `car ${off} m off the road`)
		}
	})

	test('a car moves at its lane’s speed, slower at the busy hour', () => {
		const run = (level) => {
			const t = createTraffic(net([0, [0, 0, 100000, 0], [1, 1, 90]]), { random: seeded(3), max: 1 })
			t.fill(level)
			const from = t.cars[0].s
			t.step(1, level)
			return t.cars[0].s - from
		}
		assert.ok(Math.abs(run(0) - (90 / 3.6) * 0.95) < 1e-6)
		assert.ok(Math.abs(run(1) - (90 / 3.6) * 0.95 * 0.45) < 1e-6)
	})

	test('a car fades away at a dead end and another appears', () => {
		// Half a kilometre of one lane holds three cars at the busiest hour.
		const t = createTraffic(net([0, [0, 0, 500, 0], [1, 1, 90]]), { random: seeded(5) })
		t.fill(1)
		assert.equal(t.cars.length, 3)
		let died = 0
		let faded = false
		for (let i = 0; i < 400; i++) {
			t.step(0.1, 1)
			const dying = t.cars.filter((c) => c.dying)
			died = Math.max(died, dying.length)
			faded ||= dying.some((c) => c.fade < 1 && c.fade > 0 && c.s === c.way.len)
			assert.ok(t.cars.filter((c) => !c.dying).length <= 3)
		}
		assert.ok(died > 0 && faded)
		assert.equal(t.cars.filter((c) => !c.dying).length, 3)
		// A new car starts unseen and fades in.
		const fresh = createTraffic(net([0, [0, 0, 500, 0], [1, 1, 90]]), { random: seeded(5), max: 1 })
		fresh.step(0.1, 1)
		assert.equal(fresh.cars[0].fade, 0)
	})

	test('cars leave when the roads go quiet', () => {
		const t = createTraffic(net([0, [0, 0, 500, 0], [1, 2, 90]], [0, [500, 0, 500, 500], [1, 2, 90]], [0, [500, 500, 0, 500], [1, 2, 90]], [0, [0, 500, 0, 0], [1, 2, 90]]), { random: seeded(9) })
		t.fill(1)
		for (let i = 0; i < 600; i++) t.step(0.1, 0)
		assert.ok(t.cars.length <= 3, `${t.cars.length} cars left`)
	})

	test('no two cars start on top of each other', () => {
		// 180 cars dropped at random along 30 km of one lane: left to chance, some would land within a car's length.
		const t = createTraffic(net([0, [0, 0, 30000, 0], [1, 1, 90]]), { random: seeded(11) })
		t.fill(1)
		assert.equal(t.cars.length, 180)
		const along = t.cars.map((c) => c.s).sort((a, b) => a - b)
		for (let i = 1; i < along.length; i++) assert.ok(along[i] - along[i - 1] >= 12)
	})
})

describe('coveredBy', () => {
	// A building 20 m square and 30 m high. It is drawn 30 * LIFT higher on screen, which covers the ground for
	// that far along UP beyond it.
	const UP = ground(0, -1)
	const reach = 30 * LIFT
	const covered = coveredBy([[30, [0, 0, 20, 0, 20, 20, 0, 20, 0, 0]]])

	test('the ground under and just behind a building is hidden', () => {
		assert.equal(covered(10, 10), true)
		assert.equal(covered(10 + UP[0] * reach * 0.5, 10 + UP[1] * reach * 0.5), true)
		// Past the reach from the middle, but still within it from the far wall.
		assert.equal(covered(10 + UP[0] * (reach + 3), 10 + UP[1] * (reach + 3)), true)
	})

	test('the ground in front, beside and far behind is not', () => {
		assert.equal(covered(10 - UP[0] * 15, 10 - UP[1] * 15), false)
		assert.equal(covered(10 + UP[0] * (reach + 25), 10 + UP[1] * (reach + 25)), false)
		assert.equal(covered(60, 10), false)
		assert.equal(covered(5000, 5000), false)
	})

	test('a road is checked along its length once and remembered', () => {
		// A road passing behind the building, crosswise to UP.
		const side = [-UP[1], UP[0]]
		const len = Math.hypot(...side)
		const mid = [10 + UP[0] * 25, 10 + UP[1] * 25]
		const a = [mid[0] - (side[0] / len) * 100, mid[1] - (side[1] / len) * 100]
		const b = [mid[0] + (side[0] / len) * 100, mid[1] + (side[1] / len) * 100]
		const n = net([1, [...a, ...b], [0, 2, 50]])
		let asked = 0
		const counting = (x, y) => (asked++, covered(x, y))
		assert.equal(isHidden({ way: n.ways[0], dir: 0, lane: 0, s: 100 }, counting), true)
		assert.equal(isHidden({ way: n.ways[0], dir: 0, lane: 0, s: 20 }, counting), false)
		// The other direction measures from the other end.
		assert.equal(isHidden({ way: n.ways[0], dir: 1, lane: 0, s: 180 }, counting), false)
		const first = asked
		isHidden({ way: n.ways[0], dir: 0, lane: 0, s: 50 }, counting)
		assert.equal(asked, first)
	})

	test('a road on a bridge is never hidden: it stands above what would cover it', () => {
		const side = [-UP[1], UP[0]]
		const len = Math.hypot(...side)
		const mid = [10 + UP[0] * 25, 10 + UP[1] * 25]
		const a = [mid[0] - (side[0] / len) * 100, mid[1] - (side[1] / len) * 100]
		const b = [mid[0] + (side[0] / len) * 100, mid[1] + (side[1] / len) * 100]
		const n = net([1, [...a, ...b], [0, 2, 50]])
		n.ways[0].z = [30, 30]
		let asked = 0
		const counting = (x, y) => (asked++, covered(x, y))
		assert.equal(isHidden({ way: n.ways[0], dir: 0, lane: 0, s: 100 }, counting), false)
		assert.equal(isHidden({ way: n.ways[0], dir: 0, lane: 0, s: 100 }, () => true), false)
		assert.equal(asked, 0)
	})
})
