// Cars on the main roads. They are not real cars: no service gives the positions of real ones. They are made up
// here, as many and as fast as the hour of the day suggests, and they follow the roads of the map in the right
// direction and on the right side.
//
// Nothing here draws or touches the page, so the tests can run it. app.js draws what `locate` returns.
import { LIFT, ground } from './iso.js'

// The road classes that carry cars (motorways, main roads, streets), as build-map.mjs numbers them.
export const CLASSES = 3
const ROAD_WIDTH = [15, 10, 7] // metres, as app.js draws each class
const LANE = 3.2 // metres
const DEFAULT_KMH = [80, 50, 40]
// How fast cars really go compared with the limit: streets have lights and crossings, which are not modelled.
const EASE = [0.95, 0.7, 0.6]
// Cars per kilometre of lane, on a quiet night and at the busiest hour. Real roads hold about four times as many;
// that would be some 15,000 cars on this map, more than is worth drawing.
const DENSITY = [
	[0.6, 6],
	[0.25, 2.5],
	[0.1, 1.2],
]
// How much of its speed a class of road loses at the busiest hour.
const SLOWDOWN = [0.55, 0.4, 0.3]
const FADE = 0.8 // seconds for a car to appear or disappear

const porto = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Lisbon', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const smooth = (a, b, v) => {
	const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
	return t * t * (3 - 2 * t)
}

// How busy the roads are, from 0 to 1, by the clock in Porto (which keeps Lisbon's time): quiet at night, a plateau through the day, and on
// working days a peak in the morning and a longer one in the evening.
export function busyness(date = new Date()) {
	const parts = Object.fromEntries(porto.formatToParts(date).map((p) => [p.type, p.value]))
	const h = +parts.hour + +parts.minute / 60
	const weekend = parts.weekday === 'Sat' || parts.weekday === 'Sun'
	const peak = (at, width) => Math.exp(-(((h - at) / width) ** 2))
	const day = smooth(6, 8.5, h) * (1 - smooth(20, 23.5, h))
	const level = weekend ? 0.06 + day * (0.36 + 0.14 * peak(13, 3.5)) : 0.06 + day * 0.46 + 0.48 * peak(8.5, 1.1) + 0.48 * peak(18.2, 1.5)
	return Math.min(1, level)
}

// The roads as a network. `roads` holds, per class, each road's points as [x, y, x, y, ...] in metres; `info` holds
// three numbers for each: 1 if it is one-way (in the order of its points), its lanes, and its limit in km/h (0 if
// unknown). build-map.mjs cuts the roads where they meet, so a road joins others only at its two ends.
export function buildNetwork(roads, info) {
	const ways = []
	const laneMetres = new Array(CLASSES).fill(0)
	for (let k = 0; k < CLASSES; k++) {
		;(roads[k] || []).forEach((p, i) => {
			const cum = new Float64Array(p.length / 2)
			for (let j = 1; j < cum.length; j++) cum[j] = cum[j - 1] + Math.hypot(p[2 * j] - p[2 * j - 2], p[2 * j + 1] - p[2 * j - 1])
			const len = cum[cum.length - 1]
			if (!(len > 0.5)) return
			const one = info?.[k]?.[3 * i] === 1
			const total = Math.max(1, info?.[k]?.[3 * i + 1] || (one ? (k === 0 ? 2 : 1) : 2))
			// Lanes in each direction, and how wide one is drawn: no wider than the road as the map shows it.
			const lanes = one ? total : Math.max(1, total >> 1)
			const across = one ? lanes : 2 * lanes
			laneMetres[k] += len * across
			ways.push({ k, p, cum, len, one, lanes, laneWidth: Math.min(LANE, (ROAD_WIDTH[k] - 1.5) / across), speed: ((info?.[k]?.[3 * i + 2] || DEFAULT_KMH[k]) / 3.6) * EASE[k], weight: laneMetres[k], next: [[], []], hidden: null })
		})
	}
	// Where a car may go from each end of each road: `next[0]` at the last point (reached going forwards), `next[1]`
	// at the first (reached going backwards, on a two-way road).
	const leaving = new Map()
	const key = (w, end) => (end ? `${w.p.at(-2)},${w.p.at(-1)}` : `${w.p[0]},${w.p[1]}`)
	const leave = (w, end, dir) => {
		const k = key(w, end)
		if (!leaving.has(k)) leaving.set(k, [])
		leaving.get(k).push({ way: w, dir })
	}
	for (const w of ways) {
		leave(w, 0, 0)
		if (!w.one) leave(w, 1, 1)
	}
	for (const w of ways) {
		for (const dir of w.one ? [0] : [0, 1]) {
			// No turning back onto the road just driven. A road of the same class is three times as likely as a turn-off.
			w.next[dir] = (leaving.get(key(w, dir ? 0 : 1)) || []).filter((n) => n.way !== w).map((n) => ({ ...n, odds: n.way.lanes * (n.way.k === w.k ? 3 : 1) }))
		}
	}
	return { ways, laneMetres, byClass: Array.from({ length: CLASSES }, (_, k) => ways.filter((w) => w.k === k)) }
}

// How many cars the network holds at a level of busyness.
export function carsFor(net, level, max = Infinity) {
	let n = 0
	for (let k = 0; k < CLASSES; k++) n += (net.laneMetres[k] / 1000) * (DENSITY[k][0] + (DENSITY[k][1] - DENSITY[k][0]) * level)
	return Math.min(max, Math.round(n))
}

// Car paint: white, silver, grey and black still make up about half, the rest in colour.
const BODIES = [
	'#f4f4f1', '#f4f4f1', '#d9dcde', '#b9bfc4', '#8d959c', '#4c545c', '#2f353b', '#1e2226',
	'#34506e', '#24477e', '#3f7cc0', '#6fa3c7', '#2d6a6a',
	'#8e3b34', '#b8262b', '#d8432f', '#6e2233',
	'#2f5a3a', '#6f8a3c', '#9bb6a0',
	'#c9c2ad', '#a98b62', '#6b4a35', '#e0a23b', '#e07a2c', '#5c3f73',
]
// Taxis in Portugal are black with a green roof, the only colours allowed since 2018; some of the older cream ones
// are still about.
const TAXI = { body: '#1d2125', roof: '#2e8c4f' }
const OLD_TAXI = { body: '#e4d9b6', roof: '#e4d9b6' }
const TAXI_SHARE = 0.04

// The cars themselves. `random` can be replaced to make a run repeatable.
export function createTraffic(net, { random = Math.random, max = 4500 } = {}) {
	const cars = []
	// The left lane goes at the road's speed and each lane to its right a little slower. Cars in one lane all go at
	// the same speed, so they never run into each other.
	const speedOf = (car, level) => car.way.speed * (1 - 0.1 * (car.way.lanes - 1 - car.lane)) * (1 - SLOWDOWN[car.way.k] * level * level)

	function pickWay(level) {
		const share = net.laneMetres.map((m, k) => m * (DENSITY[k][0] + (DENSITY[k][1] - DENSITY[k][0]) * level))
		let r = random() * share.reduce((a, b) => a + b, 0)
		let k = 0
		while (k < CLASSES - 1 && r >= share[k]) r -= share[k++]
		const list = net.byClass[k]
		if (!list.length) return net.ways[Math.floor(random() * net.ways.length)]
		// The roads of a class by their running total of lane-metres, so a longer or wider road is likelier.
		const at = random() * list.at(-1).weight
		let lo = 0
		let hi = list.length - 1
		while (lo < hi) {
			const mid = (lo + hi) >> 1
			if (list[mid].weight > at) hi = mid
			else lo = mid + 1
		}
		return list[lo]
	}

	function spawn(level, fade) {
		for (let tries = 0; tries < 6; tries++) {
			const way = pickWay(level)
			if (!way) return
			const dir = way.one || random() < 0.5 ? 0 : 1
			const lane = Math.floor(random() * way.lanes)
			const s = random() * way.len
			if (cars.some((c) => c.way === way && c.dir === dir && c.lane === lane && Math.abs(c.s - s) < 12)) continue
			const kind = random()
			// Mostly cars; a few lorries on the motorways and STCP's blue buses in town, and taxis everywhere.
			const lorry = way.k === 0 && kind < 0.08
			const bus = way.k > 0 && kind < 0.05
			if (lorry || bus) {
				cars.push({ way, dir, lane, s, fade, shown: 0, dying: false, kind: lorry ? 'lorry' : 'bus', len: lorry ? 11 : 12, wid: 2.5, colour: bus ? '#3f7fbd' : '#e9e9e4' })
				return
			}
			const taxi = random() < TAXI_SHARE ? (random() < 0.15 ? OLD_TAXI : TAXI) : null
			const colour = taxi ? taxi.body : BODIES[Math.floor(random() * BODIES.length)]
			cars.push({ way, dir, lane, s, fade, shown: 0, dying: false, kind: taxi ? 'taxi' : 'car', len: 4.2 + random() * 0.6, wid: 1.85, colour, roof: taxi ? taxi.roof : colour })
			return
		}
	}

	function choose(options) {
		let r = random() * options.reduce((a, o) => a + o.odds, 0)
		for (const o of options) if ((r -= o.odds) < 0) return o
		return options.at(-1)
	}

	// Fills the roads at once, with every car already in full view.
	function fill(level) {
		cars.length = 0
		const n = carsFor(net, level, max)
		for (let i = 0; i < n; i++) spawn(level, 1)
	}

	// Moves every car by `dt` seconds. A car at the end of its road goes on along one of the roads that leave from
	// there; where none does (the edge of the map, a tunnel's mouth) it fades away, and a new one appears somewhere.
	function step(dt, level) {
		let alive = 0
		for (let i = cars.length - 1; i >= 0; i--) {
			const car = cars[i]
			if (car.dying) {
				car.fade -= dt / FADE
				if (car.fade <= 0) {
					cars[i] = cars.at(-1)
					cars.pop()
				}
				continue
			}
			alive++
			car.fade = Math.min(1, car.fade + dt / FADE)
			car.s += speedOf(car, level) * dt
			while (car.s >= car.way.len) {
				const options = car.way.next[car.dir]
				if (!options.length) {
					car.s = car.way.len
					car.dying = true
					break
				}
				const to = choose(options)
				car.s -= car.way.len
				car.way = to.way
				car.dir = to.dir
				car.lane = Math.min(car.lane, to.way.lanes - 1)
			}
		}
		const want = carsFor(net, level, max)
		for (let n = Math.min(want - alive, 25); n > 0; n--) spawn(level, 0)
		// Too many, as the evening goes quiet: a few leave at a time.
		for (let n = Math.min(alive - Math.ceil(want * 1.05), 3); n > 0; n--) {
			const car = cars[Math.floor(random() * cars.length)]
			if (car) car.dying = true
		}
	}

	return { cars, fill, step }
}

// Where a car is: the middle of its lane (to the right of the road's line, as Portugal drives), and the unit vector
// of the way it is going. Written into `out` as { x, y, ux, uy, at, z }, `at` being the distance along the road's own
// direction and `z` the height of the bridge's deck above the sea there, or -1 on the ground (a road on a bridge has
// its deck's heights in `way.z`, one for each point; app.js puts them there). The map has y pointing south, so the right of a direction (ux, uy) is (-uy, ux).
export function locate(car, out = {}) {
	const { p, cum, len, one, lanes, laneWidth } = car.way
	const at = car.dir ? len - car.s : car.s
	let lo = 1
	let hi = cum.length - 1
	while (lo < hi) {
		const mid = (lo + hi) >> 1
		if (cum[mid] >= at) hi = mid
		else lo = mid + 1
	}
	const span = cum[lo] - cum[lo - 1] || 1
	const t = (at - cum[lo - 1]) / span
	const ax = p[2 * lo - 2]
	const ay = p[2 * lo - 1]
	const sign = car.dir ? -1 : 1
	const ux = ((p[2 * lo] - ax) / span) * sign
	const uy = ((p[2 * lo + 1] - ay) / span) * sign
	const right = (one ? (lanes - 1) / 2 - car.lane : lanes - 0.5 - car.lane) * laneWidth
	out.x = ax + (p[2 * lo] - ax) * t - uy * right
	out.y = ay + (p[2 * lo + 1] - ay) * t + ux * right
	out.ux = ux
	out.uy = uy
	out.at = at
	const z = car.way.z
	out.z = z ? z[lo - 1] + (z[lo] - z[lo - 1]) * t : -1
	return out
}

// ---------------------------------------------------------------- what the buildings hide

// A building of height h is drawn from its footprint up the screen by h * LIFT. Moving up the screen is moving
// across the map along UP, so the building covers the ground points that lie up to that far beyond its footprint.
// Returns a test for one ground point. `buildings` are [height, outer ring, ...] as in airport.json.
const UP = ground(0, -1)
const GRID = 60
export function coveredBy(buildings) {
	const cells = new Map()
	for (const b of buildings) {
		const ring = b[1]
		const reach = b[0] * LIFT
		let x0 = Infinity
		let y0 = Infinity
		let x1 = -Infinity
		let y1 = -Infinity
		for (let i = 0; i < ring.length; i += 2) {
			x0 = Math.min(x0, ring[i])
			x1 = Math.max(x1, ring[i])
			y0 = Math.min(y0, ring[i + 1])
			y1 = Math.max(y1, ring[i + 1])
		}
		const item = { ring, reach }
		const sx = reach * UP[0]
		const sy = reach * UP[1]
		for (let cx = Math.floor(Math.min(x0, x0 + sx) / GRID); cx <= Math.floor(Math.max(x1, x1 + sx) / GRID); cx++) {
			for (let cy = Math.floor(Math.min(y0, y0 + sy) / GRID); cy <= Math.floor(Math.max(y1, y1 + sy) / GRID); cy++) {
				const k = cx + ',' + cy
				if (!cells.has(k)) cells.set(k, [])
				cells.get(k).push(item)
			}
		}
	}
	const inside = (ring, x, y) => {
		let hit = false
		for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
			if (ring[i + 1] > y !== ring[j + 1] > y && x < ((ring[j] - ring[i]) * (y - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) hit = !hit
		}
		return hit
	}
	// Whether the stretch from (x, y) to (bx, by) crosses the ring's edge.
	const crosses = (ring, x, y, bx, by) => {
		const dx = bx - x
		const dy = by - y
		for (let i = 0; i + 3 < ring.length; i += 2) {
			const ex = ring[i + 2] - ring[i]
			const ey = ring[i + 3] - ring[i + 1]
			const den = dx * ey - dy * ex
			if (!den) continue
			const t = ((ring[i] - x) * ey - (ring[i + 1] - y) * ex) / den
			const u = ((ring[i] - x) * dy - (ring[i + 1] - y) * dx) / den
			if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return true
		}
		return false
	}
	return (x, y) => {
		const list = cells.get(Math.floor(x / GRID) + ',' + Math.floor(y / GRID))
		if (!list) return false
		for (const { ring, reach } of list) {
			// The point of the footprint that would cover this one lies back towards the viewer, within the reach.
			if (inside(ring, x, y) || crosses(ring, x, y, x - reach * UP[0], y - reach * UP[1])) return true
		}
		return false
	}
}

// Whether the car is behind a building. Worked out once for each road, every few metres along it, when the first
// car comes by.
const SAMPLE = 5
export function isHidden(car, covered) {
	const w = car.way
	// On a bridge a car is above the roofs beside it.
	if (w.z) return false
	if (!w.hidden) {
		w.hidden = new Uint8Array(Math.floor(w.len / SAMPLE) + 2)
		// A lane number that puts the probe on the road's own line.
		const probe = { way: w, dir: 0, lane: w.one ? (w.lanes - 1) / 2 : w.lanes - 0.5, s: 0 }
		const at = {}
		for (let i = 0; i < w.hidden.length; i++) {
			probe.s = Math.min(w.len, i * SAMPLE)
			locate(probe, at)
			w.hidden[i] = covered(at.x, at.y) ? 1 : 0
		}
	}
	return w.hidden[Math.round((car.dir ? w.len - car.s : car.s) / SAMPLE)] === 1
}
