// The stations, drawn as models of the kind of station each one is:
//
// - a railway halt (`railway=halt`): platforms beside the tracks, with glass shelters, lamps and name boards;
// - a railway station: platforms under long canopies, joined by a footbridge with a lift tower on each platform;
// - a Metro station on the surface, as most of them are: two low platforms beside the tracks, with shelters;
// - a Metro station under the ground: its entrance, a stair down behind a low parapet, and the M on its post;
// - a Metro station mapped as the building over it (Trindade, Aeroporto): a glazed hall under a vault.
//
// The platforms follow the tracks as the map has them, so a station on a curve curves too. The buildings the map
// has over the platforms (their canopies, mapped as plain blocks) are taken out, as the model draws them.
//
// The drawings are made with the kit in art.js, which says what a drawing is.
import { Art, pairs, area, centroid, contains, frame, clockwise, depth, within, range, across } from './art.js'
import { footprint } from './landmarks.js'

const GLOW = 'rgb(255 226 170 / 0.5)'
const PLATFORM = '#d3cec2'
const PLATFORM_TOP = '#e6e1d6'
const SAFETY = '#e8c33a'
const STEEL = '#6b747b'
const GLASS = '#8fb1c0'
const BOARD = '#24508f' // the stations' name boards are white on blue
const METRO = '#1f5fa8' // Metro do Porto's blue

const DRAWN_ELSEWHERE = new Set() // stations that have a drawing of their own in landmarks.js
const HALF_TRACK = 1.75 // metres from a track's middle to the platform's edge
const PLATFORM_LEN = 220 // metres: long enough for two suburban units
const RAIL_HIGH = 1 // metres above the rail
const METRO_LEN = 76 // metres: two trams coupled
const METRO_HIGH = 0.35
let PLATFORM_HIGH = RAIL_HIGH // of the station being drawn
const STEP = 10 // metres between the points a platform's edges are worked out at

// ---------------------------------------------------------------- the tracks at a station

// The tracks through a station, seen in a frame laid along them: u along the tracks from the station's point, v
// across. `crossings(u)` gives where the tracks cross the line u, as v, in order.
export function trackFrame(rail, x, y) {
	let best = null
	for (const p of rail) {
		for (let j = 0; j + 3 < p.length; j += 2) {
			const ax = p[j]
			const ay = p[j + 1]
			const dx = p[j + 2] - ax
			const dy = p[j + 3] - ay
			const L = dx * dx + dy * dy
			if (!L) continue
			const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L))
			const d = Math.hypot(ax + t * dx - x, ay + t * dy - y)
			if (!best || d < best.d) best = { d, ux: dx / Math.sqrt(L), uy: dy / Math.sqrt(L) }
		}
	}
	if (!best || best.d > 80) return null
	// The tracks run left to right across the screen where they can, so that +v is always the same side.
	let { ux, uy } = best
	if (ux < 0) [ux, uy] = [-ux, -uy]
	const at = (u, v) => [x + u * ux - v * uy, y + u * uy + v * ux]
	const uv = (px, py) => [(px - x) * ux + (py - y) * uy, -(px - x) * uy + (py - y) * ux]
	const near = rail.filter((p) => {
		for (let j = 0; j < p.length; j += 2) if (Math.abs(p[j] - x) < 400 && Math.abs(p[j + 1] - y) < 400) return true
		return false
	})
	const crossings = (u) => {
		const vs = []
		for (const p of near) {
			for (let j = 0; j + 3 < p.length; j += 2) {
				const a = uv(p[j], p[j + 1])
				const b = uv(p[j + 2], p[j + 3])
				if (a[0] <= u === b[0] <= u) continue
				// Only the tracks that run along: not those that cross the station on a bridge, say.
				if (Math.abs(b[0] - a[0]) < 0.85 * Math.hypot(b[0] - a[0], b[1] - a[1])) continue
				const v = a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0])
				if (Math.abs(v) < 60) vs.push(v)
			}
		}
		vs.sort((a, b) => a - b)
		// Two pieces of one track meeting at the line give the same crossing twice.
		return vs.filter((v, i) => i === 0 || v - vs[i - 1] > 1.2)
	}
	return { at, uv, crossings, dir: [ux, uy] }
}

// Follows the track that crosses u = 0 at `v0` along the station, both ways, as far as `half` metres: for each
// point STEP metres apart, the track's v there. It stops where the track ends or turns away.
function follow(tf, v0, half) {
	const out = new Map([[0, v0]])
	for (const way of [1, -1]) {
		let v = v0
		for (let u = way * STEP; Math.abs(u) <= half; u += way * STEP) {
			const next = tf.crossings(u).reduce((b, w) => (Math.abs(w - v) < Math.abs(b - v) ? w : b), Infinity)
			if (!(Math.abs(next - v) < 2.5)) break
			v = next
			out.set(u, v)
		}
	}
	return out
}

// The platforms of a station: a side platform outside the outermost track on each side, and an island between two
// tracks wherever they are far enough apart for one. Each is { inner: Map(u → v), outer: Map(u → v), side } in the
// station's frame, where `inner` is the edge along a track.
export function platforms(tf, length = PLATFORM_LEN, wide = 5) {
	const vs = tf.crossings(0)
	if (!vs.length) return []
	const half = length / 2
	const tracks = vs.map((v) => follow(tf, v, half))
	const out = []
	const edge = (track, offset, width) => {
		const inner = new Map()
		const outer = new Map()
		for (const [u, v] of track) {
			inner.set(u, v + offset)
			outer.set(u, v + offset + Math.sign(offset) * width)
		}
		return { inner, outer }
	}
	out.push({ ...edge(tracks[0], -HALF_TRACK, wide), side: -1 })
	for (let i = 0; i + 1 < tracks.length; i++) {
		const gap = vs[i + 1] - vs[i] - 2 * HALF_TRACK
		if (gap < 4 || gap > 14) continue
		// An island: its two edges each follow their own track, over the stretch where both are found.
		const a = tracks[i]
		const b = tracks[i + 1]
		const inner = new Map()
		const outer = new Map()
		for (const [u, v] of a) {
			if (!b.has(u)) continue
			const w = b.get(u) - v - 2 * HALF_TRACK
			if (w < 3 || w > 16) continue
			inner.set(u, v + HALF_TRACK)
			outer.set(u, b.get(u) - HALF_TRACK)
		}
		if (inner.size >= 4) out.push({ inner, outer, side: 0 })
	}
	if (tracks.length > 1) out.push({ ...edge(tracks.at(-1), HALF_TRACK, wide), side: 1 })
	// Too short to be a platform, where the tracks part soon after the station's point.
	return out.filter((p) => p.inner.size >= 4)
}

// A platform's outline between u0 and u1 (or all of it), as world points, pulled in by `inset` metres from both
// edges.
function outline(tf, p, u0 = -Infinity, u1 = Infinity, inset = 0) {
	const us = [...p.inner.keys()].filter((u) => u >= u0 && u <= u1).sort((a, b) => a - b)
	if (us.length < 2) return null
	const towards = (u) => Math.sign(p.outer.get(u) - p.inner.get(u))
	const a = us.map((u) => tf.at(u, p.inner.get(u) + towards(u) * inset))
	const b = us.map((u) => tf.at(u, p.outer.get(u) - towards(u) * inset)).reverse()
	return clockwise([...a, ...b])
}
const span = (p) => {
	const us = [...p.inner.keys()]
	return [Math.min(...us), Math.max(...us)]
}
// The middle of a platform at u, and its width there.
const middle = (tf, p, u) => {
	const near = [...p.inner.keys()].reduce((b, k) => (Math.abs(k - u) < Math.abs(b - u) ? k : b))
	return { at: tf.at(near, (p.inner.get(near) + p.outer.get(near)) / 2), v: (p.inner.get(near) + p.outer.get(near)) / 2, width: Math.abs(p.outer.get(near) - p.inner.get(near)), u: near }
}

// ---------------------------------------------------------------- railway stations

// A station or a halt on the railway. `halt` is true for a halt. Returns the drawing and the platforms' outlines, or
// null where the map has no tracks to put them along. A Metro station on the surface is drawn as a halt with
// shorter and lower platforms (`metro`).
export function railStation(rail, s, halt, metro = false) {
	const tf = trackFrame(rail, s.x, s.y)
	if (!tf) return null
	PLATFORM_HIGH = metro ? METRO_HIGH : RAIL_HIGH
	const list = platforms(tf, metro ? METRO_LEN : PLATFORM_LEN, metro ? 3.2 : 5)
	if (!list.length) return null
	const a = new Art(s.x, s.y)
	const rings = list.map((p) => outline(tf, p))
	// The farthest platform first, so that nearer ones and what stands on them cover it.
	const order = list.map((p, i) => i).sort((i, j) => depth(centroid(rings[i])) - depth(centroid(rings[j])))
	for (const i of order) {
		const p = list[i]
		const ring = rings[i]
		a.block(ring, 0, PLATFORM_HIGH, PLATFORM, { roof: PLATFORM_TOP })
		// The yellow line along the edge of each platform that has a train beside it.
		const [u0, u1] = span(p)
		const line = range(u0, u1, STEP).filter((u) => p.inner.has(u)).map((u) => {
			const v = p.inner.get(u) + Math.sign(p.outer.get(u) - p.inner.get(u)) * 0.6
			return a.at(...tf.at(u, v), PLATFORM_HIGH)
		})
		a.line(line, SAFETY, 0.25)
		if (p.side === 0) {
			const back = range(u0, u1, STEP).filter((u) => p.outer.has(u)).map((u) => a.at(...tf.at(u, p.outer.get(u) - Math.sign(p.outer.get(u) - p.inner.get(u)) * 0.6), PLATFORM_HIGH))
			a.line(back, SAFETY, 0.25)
		}
		if (halt) haltFurniture(a, tf, p)
		else canopy(a, tf, p)
	}
	if (!halt) footbridge(a, tf, list)
	return { art: a, rings }
}

// Lamps along the middle of a platform, every 25 m, lit at night.
function lamps(a, tf, p, skip = () => false) {
	const [u0, u1] = span(p)
	const posts = []
	const heads = []
	for (let u = u0 + 8; u <= u1 - 8; u += 25) {
		if (skip(u)) continue
		const m = middle(tf, p, u).at
		posts.push([a.at(...m, PLATFORM_HIGH), a.at(...m, PLATFORM_HIGH + 4.5)])
		heads.push(a.circle(...m, 0.35, PLATFORM_HIGH + 4.6, 8))
	}
	a.line(posts, STEEL, 0.18)
	a.fill(heads, '#f3efe2', { glow: 'rgb(255 236 190 / 0.85)' })
}

// A name board on two legs, across the platform's middle at u.
function board(a, tf, p, u) {
	const m = middle(tf, p, u)
	const ring = [tf.at(m.u - 1.6, m.v - 0.08), tf.at(m.u + 1.6, m.v - 0.08), tf.at(m.u + 1.6, m.v + 0.08), tf.at(m.u - 1.6, m.v + 0.08)]
	a.line([-1.2, 1.2].map((k) => [a.at(...tf.at(m.u + k, m.v), PLATFORM_HIGH), a.at(...tf.at(m.u + k, m.v), PLATFORM_HIGH + 2.3)]), STEEL, 0.14)
	a.block(clockwise(ring), PLATFORM_HIGH + 2.3, PLATFORM_HIGH + 3.1, BOARD, { roof: '#1b3d6d' })
}

// A halt's platform: two glass shelters with a dark roof, set back against its far side, name boards and lamps.
function haltFurniture(a, tf, p) {
	const [u0, u1] = span(p)
	const mid = (u0 + u1) / 2
	const short = u1 - u0 < 120
	const shelters = short ? [mid] : [mid - 28, mid + 22]
	for (const u of shelters) {
		const m = middle(tf, p, u)
		if (m.width < 3) continue
		// The shelter stands with its back to the platform's outer edge (or along the middle of an island).
		const back = p.side === 0 ? m.v - 1 : m.v + (p.side < 0 ? -1 : 1) * (m.width / 2 - 1.6)
		const ring = clockwise([tf.at(m.u - 3.5, back - 0.9), tf.at(m.u + 3.5, back - 0.9), tf.at(m.u + 3.5, back + 0.9), tf.at(m.u - 3.5, back + 0.9)])
		a.wall(ring, PLATFORM_HIGH, PLATFORM_HIGH + 2.5, GLASS, { posts: { from: PLATFORM_HIGH, to: PLATFORM_HIGH + 2.5, every: 1.75, colour: STEEL, width: 0.12 }, glow: GLOW })
		const roof = clockwise([tf.at(m.u - 3.8, back - 1.2), tf.at(m.u + 3.8, back - 1.2), tf.at(m.u + 3.8, back + 1.2), tf.at(m.u - 3.8, back + 1.2)])
		a.block(roof, PLATFORM_HIGH + 2.5, PLATFORM_HIGH + 2.75, '#4e5961', { roof: '#5d6970' })
	}
	for (const u of short ? [u0 + 12] : [u0 + 30, u1 - 30]) board(a, tf, p, u)
	lamps(a, tf, p, (u) => shelters.some((at) => Math.abs(u - at) < 6))
}

// A station's platform: a canopy on a row of posts down the middle, over most of its length, with lamps beyond it.
const CANOPY = 4.4
function canopy(a, tf, p) {
	const [u0, u1] = span(p)
	const c0 = u0 + (u1 - u0) * 0.18
	const c1 = u1 - (u1 - u0) * 0.18
	const roof = outline(tf, p, c0, c1, 0.4)
	if (!roof) return
	a.line(range(c0 + 4, c1 - 4, 8).map((u) => {
		const m = middle(tf, p, u).at
		return [a.at(...m, PLATFORM_HIGH), a.at(...m, CANOPY)]
	}), STEEL, 0.3)
	a.block(roof, CANOPY, CANOPY + 0.45, '#8c969d', { roof: '#c3c9cc', edge: '#e4e8ea' })
	// Roof lights along the canopy's middle.
	a.line([range(c0 + 6, c1 - 6, STEP).map((u) => a.at(...middle(tf, p, u).at, CANOPY + 0.47))], '#a9c6d3', 0.9)
	board(a, tf, p, c0 - 8)
	lamps(a, tf, p, (u) => u > c0 - 4 && u < c1 + 4)
}

// A footbridge across all the tracks near one end of the platforms: a glazed walkway on a lift tower that stands
// on each platform.
const DECK = 7.2
function footbridge(a, tf, list) {
	const ends = list.map(span)
	const u = Math.min(...ends.map((e) => e[1])) - 22
	const vs = list.flatMap((p) => {
		const m = middle(tf, p, u)
		return [m.v - m.width / 2, m.v + m.width / 2]
	})
	const v0 = Math.min(...vs) + 0.5
	const v1 = Math.max(...vs) - 0.5
	if (v1 - v0 < 6) return
	const walk = clockwise([tf.at(u - 1.6, v0), tf.at(u + 1.6, v0), tf.at(u + 1.6, v1), tf.at(u - 1.6, v1)])
	// The towers behind the walkway first, then the walkway, then the towers in front of it.
	const towers = list.map((p) => {
		const m = middle(tf, p, u)
		return clockwise([tf.at(u - 3.4, m.v - 1.3), tf.at(u - 1.6, m.v - 1.3), tf.at(u - 1.6, m.v + 1.3), tf.at(u - 3.4, m.v + 1.3)])
	})
	const towerOf = (ring) => a.block(ring, PLATFORM_HIGH, DECK + 2.6, '#dfe2e1', { roof: '#b8bfc2', bands: { from: PLATFORM_HIGH + 0.4, to: DECK + 2.2, colour: GLASS, glow: GLOW } })
	const far = (ring) => depth(centroid(ring)) < depth(centroid(walk))
	for (const ring of towers.filter(far)) towerOf(ring)
	a.block(walk, DECK, DECK + 2.6, '#e8eae9', { roof: '#c9cfd1', edge: '#f2f4f4', bands: { from: DECK + 0.7, to: DECK + 2.1, colour: GLASS, glow: GLOW } })
	for (const ring of towers.filter((r) => !far(r))) towerOf(ring)
}

// ---------------------------------------------------------------- Metro stations

const ROAD_HALF = [7.5, 5, 3.5, 2.5] // metres, half of each road class as app.js draws it

// Where a Metro entrance can stand near (x, y): off the roads and outside the buildings, as near as can be. Returns
// the point and the direction of the nearest road, for the stair to run along it.
export function entranceSpot(map, x, y) {
	const segs = []
	map.roads.forEach((cls, k) => {
		for (const p of cls) {
			for (let j = 0; j + 3 < p.length; j += 2) {
				if (Math.min(Math.abs(p[j] - x), Math.abs(p[j + 2] - x)) > 120 || Math.min(Math.abs(p[j + 1] - y), Math.abs(p[j + 3] - y)) > 120) continue
				segs.push([p[j], p[j + 1], p[j + 2], p[j + 3], ROAD_HALF[k]])
			}
		}
	})
	// The buildings near, each as its outer ring (flat, as the map has it) and the box round it.
	const homes = map.buildings.filter((b) => Math.abs(b[1][0] - x) < 200 && Math.abs(b[1][1] - y) < 200).map((b) => {
		const r = b[1]
		const xs = r.filter((_, i) => i % 2 === 0)
		const ys = r.filter((_, i) => i % 2 === 1)
		return { r, x0: Math.min(...xs) - 5, x1: Math.max(...xs) + 5, y0: Math.min(...ys) - 5, y1: Math.max(...ys) + 5 }
	})
	const clear = (px, py) =>
		homes.every(({ r, x0, x1, y0, y1 }) => {
			if (px < x0 || px > x1 || py < y0 || py > y1) return true
			if (contains(r, px, py)) return false
			for (let i = 0; i < r.length; i += 2) if (Math.hypot(r[i] - px, r[i + 1] - py) < 5) return false
			return true
		})
	const roadNear = (px, py) => {
		let best = { d: Infinity, dir: [1, 0] }
		for (const [ax, ay, bx, by, half] of segs) {
			const dx = bx - ax
			const dy = by - ay
			const L = dx * dx + dy * dy || 1
			const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L))
			const d = Math.hypot(ax + t * dx - px, ay + t * dy - py) - half
			if (d < best.d) best = { d, dir: [dx / Math.sqrt(L), dy / Math.sqrt(L)] }
		}
		return best
	}
	for (let r = 0; r <= 60; r += 3) {
		for (let k = 0; k < Math.max(1, Math.round((2 * Math.PI * r) / 3)); k++) {
			const t = (2 * Math.PI * k) / Math.max(1, Math.round((2 * Math.PI * r) / 3))
			const px = x + r * Math.cos(t)
			const py = y + r * Math.sin(t)
			const road = roadNear(px, py)
			if (road.d < 4.5 || road.d > 25) continue
			if (!clear(px, py)) continue
			return { x: px, y: py, dir: road.dir }
		}
	}
	return { x, y, dir: [1, 0] }
}

// The M on a white sign, on a post at (x, y), its top `top` metres up. The sign is turned to face the viewer
// as squarely as it can while standing along or across `dir`.
function metroSign(a, x, y, dir, top) {
	let [ux, uy] = Math.abs(depth(dir)) >= Math.abs(depth([-dir[1], dir[0]])) ? dir : [-dir[1], dir[0]]
	if (depth([ux, uy]) < 0) [ux, uy] = [-ux, -uy]
	const f = (u, v) => [x + u * ux - v * uy, y + u * uy + v * ux]
	a.line([[a.at(x, y, 0), a.at(x, y, top - 1.4)]], '#4f585f', 0.3)
	const sign = clockwise([f(-0.15, -0.75), f(0.15, -0.75), f(0.15, 0.75), f(-0.15, 0.75)])
	a.block(sign, top - 1.5, top, '#f4f3ef', { roof: '#e7e5df', glow: 'rgb(255 240 220 / 0.7)' })
	// The M on the face turned to the viewer.
	const p = (v, h) => a.at(...f(0.16, v), top - 1.5 + h)
	a.line([[p(-0.48, 0.25), p(-0.48, 1.25), p(0, 0.6), p(0.48, 1.25), p(0.48, 0.25)]], METRO, 0.26, { glow: 'rgb(90 150 255 / 0.8)' })
}

// A Metro entrance: the stair down, inside a low parapet, and the sign at its head.
export function metroEntrance(map, s) {
	const spot = entranceSpot(map, s.x, s.y)
	const [ux, uy] = spot.dir
	const at = (u, v) => [spot.x + u * ux - v * uy, spot.y + u * uy + v * ux]
	const a = new Art(spot.x, spot.y)
	const pit = clockwise([at(-3.5, -1.5), at(3.5, -1.5), at(3.5, 1.5), at(-3.5, 1.5)])
	a.block(pit, 0, 0.9, '#d8d5cd', { roof: '#3b4248', edge: '#eeece6' })
	// The steps going down, seen through the opening.
	a.line(range(-2.6, 2.6, 0.65).map((u) => [a.at(...at(u, -1.25), 0.9), a.at(...at(u, 1.25), 0.9)]), '#5c646b', 0.12)
	a.line([[a.at(...at(-3.5, -1.5), 0.9), a.at(...at(3.5, -1.5), 0.9)], [a.at(...at(-3.5, 1.5), 0.9), a.at(...at(3.5, 1.5), 0.9)]], '#9aa3a9', 0.12)
	metroSign(a, ...at(4.6, 1.9), spot.dir, 4.2)
	a.stand([...pit, at(4.8, 2.1)])
	return a
}

// A Metro station above the ground: the building over it as a hall glazed all round under a vault, and the sign
// at the corner nearest the viewer.
export function metroHall(b) {
	const ring = b.rings[0]
	const f = frame(ring)
	const top = Math.max(7, Math.min(b.h, 13))
	const a = new Art(f.cx, f.cy)
	a.block(b.rings, 0, top - 2.6, '#e2e0d9', {
		roof: '#d1d4d3',
		bands: { from: 0.6, to: top - 3.4, colour: GLASS, glow: GLOW },
		posts: { from: 0.6, to: top - 3.4, every: 4, colour: '#cfd3d2', width: 0.3 },
	})
	// The vault follows the footprint: across it, wall to wall, wherever along it.
	const us = ring.map((p) => f.uv(...p)[0])
	const width = (u) => {
		const w = across(f, ring, Math.max(Math.min(...us) + 0.05, Math.min(Math.max(...us) - 0.05, u)))
		return w ? [w[0] + 0.3, w[1] - 0.3] : [0, 0]
	}
	a.vault(f, [Math.min(...us) + 0.05, Math.max(...us) - 0.05], width, top - 2.6, Math.min(4, f.W * 0.18), '#c7cdd0', { ribs: 2, gable: '#9fbccb', glow: GLOW, steps: 24 })
	const corner = ring.reduce((best, p) => (depth(p) > depth(best) ? p : best))
	const out = [corner[0] - f.cx, corner[1] - f.cy]
	const l = Math.hypot(...out) || 1
	metroSign(a, corner[0] + (out[0] / l) * 3, corner[1] + (out[1] / l) * 3, [f.c, f.s], 4.4)
	return a
}

// ---------------------------------------------------------------- placing them

// The map's Metro stations that are mapped as the building over them: the building's place in `map.buildings`, or
// -1 for a station under the ground.
function hallOf(map, s) {
	let best = -1
	let bestArea = 1500
	map.buildings.forEach((b, i) => {
		const ring = b[1]
		if (Math.abs(ring[0] - s.x) > 300 || Math.abs(ring[1] - s.y) > 300) return
		const r = pairs(ring)
		const A = Math.abs(area(r))
		if (A < bestArea) return
		const c = centroid(r)
		if (within(r, s.x, s.y) || Math.hypot(c[0] - s.x, c[1] - s.y) < 25) {
			best = i
			bestArea = A
		}
	})
	return best
}

// Takes out of the map the buildings the stations' models replace, and returns the models' drawings. `inside(x, y)`
// says whether a point is on the map; a station off it is not drawn.
export function placeStations(map, inside = () => true) {
	const drawings = []
	const gone = new Set()
	const attempt = (name, make) => {
		try {
			return make()
		} catch (e) {
			console.warn(`stations: ${name} could not be drawn`, e)
			return null
		}
	}
	// The tracks on the surface: a platform stands beside those, not over a tunnel.
	const open = (list, under) => {
		const skip = new Set(under || [])
		return (list || []).filter((_, i) => !skip.has(i))
	}
	const rail = open(map.rail, map.railTunnel)
	const metro = open(map.metro, map.metroTunnel)
	const platformed = (s, tracks, halt, isMetro) => {
		const made = attempt(s.name, () => railStation(tracks, s, halt, isMetro))
		if (!made) return false
		drawings.push(made.art.done())
		// The low blocks the map has standing on the platforms are their canopies and shelters.
		const flat = made.rings.map((r) => [...r, r[0]].flat())
		map.buildings.forEach((b, i) => {
			if (b[0] > 8 || Math.abs(b[1][0] - s.x) > 300 || Math.abs(b[1][1] - s.y) > 300) return
			const c = centroid(pairs(b[1]))
			if (flat.some((r) => contains(r, ...c))) gone.add(i)
		})
		return true
	}
	for (const s of map.railStations || []) {
		if (DRAWN_ELSEWHERE.has(s.name) || !inside(s.x, s.y)) continue
		platformed(s, rail, s.halt === 1, false)
	}
	for (const s of map.metroStations || []) {
		if (DRAWN_ELSEWHERE.has(s.name) || !inside(s.x, s.y)) continue
		const hall = hallOf(map, s)
		if (hall >= 0) {
			const art = attempt(s.name, () => metroHall(footprint(map.buildings[hall])))
			if (art) {
				drawings.push(art.done())
				gone.add(hall)
				continue
			}
		}
		if (!s.under && platformed(s, metro, true, true)) continue
		const art = attempt(s.name, () => metroEntrance(map, s))
		if (art) drawings.push(art.done())
	}
	map.buildings = map.buildings.filter((_, i) => !gone.has(i))
	return drawings
}
