// The drawing kit for the buildings that are drawn by hand: the landmarks (landmarks.js) and the airport's own
// buildings (airport.js).
//
// Such a building is not a solid. It is a flat drawing (see Art, below), made once for the one angle the map is seen
// from and the one place the sun stands: shapes and lines in iso space, in the order they are painted. Its builder
// works in world metres, with heights in metres above the ground at the drawing's middle, and says where each shape
// goes. buildings.js then paints the drawing among the other buildings.
import { isoU, isoV, LIFT, TERRAIN_LIFT, TILT, EXAGGERATION, VIEWER, SUN, SHADOW } from './iso.js'
import { elevation, warp } from './terrain.js'

const COS_A = Math.sqrt(1 - TILT * TILT) // the view's elevation, as in iso.js
const EYE = [VIEWER[0] * COS_A, VIEWER[1] * COS_A, TILT] // towards the viewer

// ---------------------------------------------------------------- geometry

export const pairs = (flat) => {
	const out = []
	for (let i = 0; i + 3 < flat.length; i += 2) out.push([flat[i], flat[i + 1]]) // the last point repeats the first
	return out
}
export function area(r) {
	let s = 0
	for (let i = 0; i < r.length; i++) {
		const a = r[i]
		const b = r[(i + 1) % r.length]
		s += a[0] * b[1] - b[0] * a[1]
	}
	return s / 2
}
// Clockwise on the y-down map, like the baked rings: the outside of each edge (dx, dy) is then towards (dy, -dx).
export const clockwise = (r) => (area(r) > 0 ? r : r.slice().reverse())
export const centroid = (r) => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length]
export function contains(flat, x, y) {
	let c = false
	for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
		const yi = flat[i + 1]
		const yj = flat[j + 1]
		if (yi > y !== yj > y && x < ((flat[j] - flat[i]) * (y - yi)) / (yj - yi) + flat[i]) c = !c
	}
	return c
}

// The smallest rectangle around a ring, as a frame: u along its long side (turned to point along `dir` if given), v
// across it. `at(u, v)` gives the world point, `uv(x, y)` the other way.
export function frame(r, dir) {
	let best = null
	for (let i = 0; i < r.length; i++) {
		const a = r[i]
		const b = r[(i + 1) % r.length]
		const len = Math.hypot(b[0] - a[0], b[1] - a[1])
		if (len < 1e-6) continue
		const c = (b[0] - a[0]) / len
		const s = (b[1] - a[1]) / len
		let u0 = Infinity
		let u1 = -Infinity
		let v0 = Infinity
		let v1 = -Infinity
		for (const p of r) {
			const u = p[0] * c + p[1] * s
			const v = -p[0] * s + p[1] * c
			u0 = Math.min(u0, u)
			u1 = Math.max(u1, u)
			v0 = Math.min(v0, v)
			v1 = Math.max(v1, v)
		}
		const A = (u1 - u0) * (v1 - v0)
		if (best && A >= best.A) continue
		const cu = (u0 + u1) / 2
		const cv = (v0 + v1) / 2
		best = u1 - u0 >= v1 - v0 ? { A, c, s, L: u1 - u0, W: v1 - v0 } : { A, c: -s, s: c, L: v1 - v0, W: u1 - u0 }
		best.cx = cu * c - cv * s
		best.cy = cu * s + cv * c
	}
	let { c, s } = best
	if (dir && c * dir[0] + s * dir[1] < 0) [c, s] = [-c, -s]
	const { cx, cy, L, W } = best
	return { cx, cy, L, W, c, s, at: (u, v) => [cx + u * c - v * s, cy + u * s + v * c], uv: (x, y) => [(x - cx) * c + (y - cy) * s, -(x - cx) * s + (y - cy) * c] }
}

// `n` points on a ring, at even angles around `o`: where rays from `o` leave it. Rings of different footprints
// sampled this way line up, so that surfaces can be spanned between them.
export function resample(r, n, o) {
	const out = []
	for (let k = 0; k < n; k++) {
		const dx = Math.cos((2 * Math.PI * k) / n)
		const dy = Math.sin((2 * Math.PI * k) / n)
		let far = 0
		for (let i = 0; i < r.length; i++) {
			const a = r[i]
			const b = r[(i + 1) % r.length]
			const ex = b[0] - a[0]
			const ey = b[1] - a[1]
			const den = dx * ey - dy * ex
			if (Math.abs(den) < 1e-9) continue
			const t = ((a[0] - o[0]) * ey - (a[1] - o[1]) * ex) / den
			const w = ((a[0] - o[0]) * dy - (a[1] - o[1]) * dx) / den
			if (t > 0 && w >= 0 && w <= 1) far = Math.max(far, t)
		}
		out.push([o[0] + dx * far, o[1] + dy * far])
	}
	return out
}
export const between = (a, b, t) => a.map((p, i) => [p[0] + (b[i][0] - p[0]) * t, p[1] + (b[i][1] - p[1]) * t])
export const at = (r, h) => r.map((p) => [p[0], p[1], h])
// The part of a ring where `side(x, y)` is not negative.
export function clip(r, side) {
	const out = []
	for (let i = 0; i < r.length; i++) {
		const a = r[i]
		const b = r[(i + 1) % r.length]
		const sa = side(...a)
		const sb = side(...b)
		if (sa >= 0) out.push(a)
		if (sa * sb < 0) {
			const t = sa / (sa - sb)
			out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
		}
	}
	return out
}
export const polygon = (n, r, x, y, turn = 0) => Array.from({ length: n }, (_, k) => [x + r * Math.cos(turn + (2 * Math.PI * k) / n), y + r * Math.sin(turn + (2 * Math.PI * k) / n)])
// A rectangle in a frame, from u0 to u1 along it and v0 to v1 across it.
export const box = (f, u0, u1, v0, v1) => clockwise([f.at(u0, v0), f.at(u1, v0), f.at(u1, v1), f.at(u0, v1)])
// A ring moved inwards by `d` metres (outwards if negative), each corner along the line that halves it. Good for the
// few metres of a parapet or a setback; a ring with narrow necks would cross itself further in.
export function inset(ring, d) {
	const r = clockwise(ring)
	const n = r.length
	return r.map((p, i) => {
		const a = r[(i + n - 1) % n]
		const b = r[(i + 1) % n]
		const l1 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1
		const l2 = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1
		// The inside of a clockwise ring's edge (dx, dy) is towards (-dy, dx).
		const n1 = [-(p[1] - a[1]) / l1, (p[0] - a[0]) / l1]
		const n2 = [-(b[1] - p[1]) / l2, (b[0] - p[0]) / l2]
		const k = d / Math.max(0.35, 1 + n1[0] * n2[0] + n1[1] * n2[1])
		return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k]
	})
}
// Whether (x, y) is inside a ring of points.
export const within = (ring, x, y) => contains([...ring, ring[0]].flat(), x, y)
// The stretches of the line u = `u` of a frame that lie on a footprint (its outer ring, then its courtyards), each
// as [v0, v1], in order.
export function spans(f, rings, u) {
	const vs = []
	for (const ring of rings) {
		for (let i = 0; i < ring.length; i++) {
			const a = f.uv(...ring[i])
			const b = f.uv(...ring[(i + 1) % ring.length])
			if (a[0] <= u !== b[0] <= u) vs.push(a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0]))
		}
	}
	vs.sort((a, b) => a - b)
	const out = []
	for (let i = 0; i + 1 < vs.length; i += 2) out.push([vs[i], vs[i + 1]])
	return out
}
// Where that line crosses one ring: the least and the greatest v, or null.
export function across(f, ring, u) {
	const s = spans(f, [ring], u)
	return s.length ? [s[0][0], s.at(-1)[1]] : null
}
// A number from 0 to 1 that depends only on the two whole numbers given: for scattering things the same way on
// every visit.
export const chance = (i, j = 0) => ((Math.imul(i + 11, 73856093) ^ Math.imul(j + 7, 19349663) ^ Math.imul(i * j + 3, 83492791)) >>> 8) / 16777216

// ---------------------------------------------------------------- drawings

export const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
// A colour made brighter or darker: `k` is 1 for a level roof in the sun.
export const shade = (hex, k) => {
	const [r, g, b] = rgb(hex)
	// The side away from the light is a little warmer, as on the other buildings.
	const f = (v, e) => Math.max(0, Math.min(255, Math.round(v * Math.pow(k, e))))
	return `rgb(${f(r, 1)} ${f(g, 1.04)} ${f(b, 1.12)})`
}
// How bright a wall is whose outside faces (nx, ny) on the ground: 0.94 turned to the sun, 0.76 turned away.
export const wallTone = (nx, ny) => Math.round((0.76 + 0.18 * Math.max(0, (nx * SUN[0] + ny * SUN[1]) / Math.hypot(nx, ny))) * 50) / 50
// How bright a sloping face is whose outside faces (nx, ny, nz), nz upwards: a wall's tone where it is upright, a
// level roof's (1) where it lies flat, and in between a little more where it leans towards the sun.
export const slopeTone = (nx, ny, nz) => {
	const len = Math.hypot(nx, ny, nz) || 1
	const flat = Math.hypot(nx, ny) / len
	const up = Math.abs(nz) / len
	if (flat < 1e-6) return 1
	const wall = wallTone(nx, ny)
	const sun = (nx * SUN[0] + ny * SUN[1]) / (flat * len)
	return Math.round((wall + (1 - wall) * up + 0.12 * sun * flat * up) * 50) / 50
}
export const depth = (p) => p[0] * VIEWER[0] + p[1] * VIEWER[1]
export const farFirst = (list, where = (p) => p) => list.slice().sort((p, q) => depth(where(p)) - depth(where(q)))
// Whether something standing at `p`, outside a ring, is in front of it: nearer than the ring's nearest point to it.
export const inFront = (p, ring) => depth(p) > depth(ring.reduce((best, q) => (Math.hypot(q[0] - p[0], q[1] - p[1]) < Math.hypot(best[0] - p[0], best[1] - p[1]) ? q : best)))
export const range = (from, to, step) => Array.from({ length: Math.floor((to - from) / step + 1e-9) + 1 }, (_, k) => from + k * step)

// The chains of neighbouring edges of a ring whose outside faces the viewer (with `inside`, those whose inside
// does), as indices into the ring turned clockwise, the farthest chain first.
export function seen(ring, inside = false) {
	const r = clockwise(ring)
	const n = r.length
	const front = r.map((a, i) => {
		const b = r[(i + 1) % n]
		const towards = (b[1] - a[1]) * VIEWER[0] + (a[0] - b[0]) * VIEWER[1]
		return inside ? towards < -1e-9 : towards > 1e-9
	})
	const chains = []
	let start = 0
	while (start < n && front[start] === front[(start + n - 1) % n]) start++
	if (start === n) {
		if (front[0]) chains.push(Array.from({ length: n + 1 }, (_, k) => k % n))
		return { r, chains }
	}
	for (let j = 0; j < n; ) {
		const first = (start + j) % n
		let len = 1
		while (j + len < n && front[(start + j + len) % n] === front[first]) len++
		if (front[first]) chains.push(Array.from({ length: len + 1 }, (_, k) => (first + k) % n))
		j += len
	}
	const far = (c) => c.reduce((s, i) => s + depth(r[i]), 0) / c.length
	return { r, chains: chains.sort((a, b) => far(a) - far(b)) }
}
const height = (h) => (typeof h === 'function' ? h : () => h)
// A paint running between two points of the drawing through tones of one colour ([place from 0 to 1, tone] each).
export const blend = (from, to, colour, tones) => ({ x0: from[0], y0: from[1], x1: to[0], y1: to[1], stops: tones.map(([t, k]) => [t, shade(colour, k)]) })
// Across a round body, from the side the light comes from to the other.
export const ROUND = [
	[0, 0.93],
	[0.28, 1.03],
	[0.62, 0.9],
	[1, 0.74],
]
// Over a low dome, from its lit shoulder down to the far side.
export const DOMED = [
	[0, 0.98],
	[0.3, 1.04],
	[0.7, 0.92],
	[1, 0.8],
]

// A landmark as a flat drawing: shapes in iso space, painted in the order they are drawn. No solid is worked out
// and nothing is sorted. What gives the drawing volume is how it is drawn: the walls that face the viewer, each in
// the tone of the way it faces, round bodies as one outline blended from the lit side to the other, and lines for
// floors, ribs and cables. The view and the sun never move, so a drawing made for them is always right.
//
// The shadow and the place among the other buildings still come from the ground: `cast` gives blocks that throw
// the shadow, and what the drawing stands on settles which buildings it is in front of. (x, y) is the point whose
// ground level the drawing stands at.
export class Art {
	ops = []
	shadows = []
	feet = []
	leans = false
	constructor(x, y) {
		this.level = elevation(x, y) * TERRAIN_LIFT
	}
	// Where the point `h` metres above (x, y) is drawn. A point on the ground stands on it, as the walls' feet do.
	at(x, y, h = 0) {
		return [isoU(x, y), isoV(x, y) - (h <= 0 ? Math.min(this.level, elevation(x, y) * TERRAIN_LIFT) : this.level + h * LIFT)]
	}
	// One shape ([[u, v]...]) or several filled together, so that shapes that touch or overlap show no seam. Shapes
	// turned opposite ways cut holes in each other.
	fill(shapes, paint, o = {}) {
		const list = shapes.length && typeof shapes[0][0] === 'number' ? [shapes] : shapes
		if (list.length) this.ops.push({ ...o, fill: paint, polys: list.map((p) => p.flat()) })
	}
	line(lines, colour, width, o = {}) {
		const list = lines.length && typeof lines[0][0] === 'number' ? [lines] : lines
		if (list.length) this.ops.push({ ...o, stroke: colour, width, polys: list.map((p) => p.flat()) })
	}
	// The walls of `ring` that face the viewer, from `base` up to `top` (heights, or functions of the point), each in
	// the tone of the way it faces. `colour` may be a function of the edge's index, for patterns, or null for no
	// fill. `o.paint` gives all the walls one paint instead, and `o.inside` draws the far walls, seen from inside.
	//
	// `o.bands`, `o.rows` and `o.posts` (one or a list of each) draw on the walls: bands `{ from, to, colour, glow,
	// alpha }` are strips of another colour along them (glazing, a plinth), rows `{ at: [heights], colour, width,
	// alpha }` are lines along them (floors, cornices) and posts `{ from, to, every, colour, width, alpha }` stand on
	// them every so many metres (mullions, louvres, windows). Posts given `at: [heights]` and `tall` in place of
	// `from` and `to` stand `tall` metres high at each of those heights: the windows of a building, floor by floor.
	// Those are as wide as `width` metres of their wall are seen, so narrower on a wall seen from the side.
	// Each run of walls is drawn whole, with all that is on it, before the next nearer one, so that a wall in front
	// hides what is on the one behind.
	wall(ring, base, top, colour, o = {}) {
		const { paint, inside, bands = [], rows = [], posts = [], ...rest } = o
		const { r, chains } = seen(ring, inside)
		const way = inside ? -1 : 1
		const more = (s) => ({ ...(s.glow ? { glow: s.glow } : {}), ...(s.alpha ? { alpha: s.alpha } : {}) })
		for (const chain of chains) {
			const pts = chain.map((i) => r[i])
			const strip = (from, to, fillOf, extra) => {
				const b = height(from)
				const t = height(to)
				let last = null
				for (let i = 0; i + 1 < pts.length; i++) {
					const p = pts[i]
					const q = pts[i + 1]
					const quad = [this.at(...p, b(...p)), this.at(...q, b(...q)), this.at(...q, t(...q)), this.at(...p, t(...p))].flat()
					const fill = fillOf(chain[i], wallTone(way * (q[1] - p[1]), way * (p[0] - q[0])))
					if (last && last.fill === fill) last.polys.push(quad)
					else this.ops.push((last = { ...extra, fill, polys: [quad] }))
				}
			}
			if (colour !== null) strip(base, top, (i, tone) => paint || shade(typeof colour === 'function' ? colour(i) : colour, tone), rest)
			for (const s of [bands].flat()) strip(s.from, s.to, (i, tone) => s.paint || shade(s.colour, tone), more(s))
			for (const s of [rows].flat()) {
				this.line(s.at.map((h) => pts.map((p) => this.at(...p, height(h)(...p)))), s.colour, s.width, more(s))
			}
			for (const s of [posts].flat()) {
				const stretches = s.at ? s.at.map((h) => [() => h, () => h + s.tall]) : [[height(s.from), height(s.to)]]
				const widths = new Map()
				let left = s.every / 2
				for (let i = 0; i + 1 < pts.length; i++) {
					const p = pts[i]
					const q = pts[i + 1]
					const len = Math.hypot(q[0] - p[0], q[1] - p[1])
					if (len < 1e-9) continue
					const width = s.at ? Math.max(0.2, Math.round((s.width * Math.abs(isoU(q[0] - p[0], q[1] - p[1])) * 10) / len) / 10) : s.width
					if (!widths.has(width)) widths.set(width, [])
					for (; left < len; left += s.every) {
						const m = [p[0] + ((q[0] - p[0]) * left) / len, p[1] + ((q[1] - p[1]) * left) / len]
						for (const [from, to] of stretches) widths.get(width).push([this.at(...m, from(...m)), this.at(...m, to(...m))])
					}
					left -= len
				}
				for (const [width, lines] of widths) this.line(lines, s.colour, width, more(s))
			}
		}
	}
	// The top of `ring` at height `h` (a number, or a function of the point for a sloping roof).
	roof(ring, h, paint, o = {}) {
		const t = height(h)
		this.fill(ring.map((p) => this.at(...p, t(...p))), paint, o)
	}
	// The surface between two rings of [x, y, h] points, one inside the other: a stand's roof, its seats.
	between(outer, inner, paint, o = {}) {
		const a = outer.map((p) => this.at(...p))
		const b = inner.map((p) => this.at(...p))
		this.fill([a, area(a) * area(b) > 0 ? b.reverse() : b], paint, o)
	}
	// A block on `ring` from `base` to `top`: its walls, its roof and its shadow. A list of rings is a footprint with
	// courtyards (the outer ring first): each courtyard gets a floor (`o.floor`) and the walls seen across it, and
	// the roof is cut open over it. `o.roof` is the roof's paint (the walls' colour if not given), `o.edge` the colour
	// of a fine line round the roof's rim, and the rest of `o` is for the walls.
	block(ring, base, top, colour, o = {}) {
		const { roof, edge, floor = '#d8d3c6', ...rest } = o
		const rings = typeof ring[0][0] === 'number' ? [ring] : ring
		const t = height(top)
		const lid = (r) => r.map((p) => this.at(...p, t(...p)))
		// What is seen down a courtyard comes first: the walls in front of it and the roof then hide the rest.
		for (const yard of rings.slice(1)) {
			this.roof(yard, base, floor)
			this.wall(yard, base, top, colour, { ...rest, inside: true })
		}
		this.wall(rings[0], base, top, colour, rest)
		const outer = lid(rings[0])
		this.fill([outer, ...rings.slice(1).map((r) => (area(lid(r)) * area(outer) > 0 ? lid(r).reverse() : lid(r)))], roof || colour)
		if (edge) this.line(rings.map((r) => [...lid(r), lid(r)[0]]), edge, 0.35)
		this.cast(rings[0], base, top)
	}
	// Many small blocks at once, such as the plant on a roof: all their walls, then all their roofs, in as few shapes
	// as there are tones. They must stand clear of each other on screen, as none is painted over another. They
	// throw no shadow on the ground (see shadowOn).
	blocks(rings, base, top, colour, o = {}) {
		const { roof, ...rest } = o
		const tones = new Map()
		const lids = []
		for (const ring of rings) {
			const r = clockwise(ring)
			for (let i = 0; i < r.length; i++) {
				const p = r[i]
				const q = r[(i + 1) % r.length]
				const nx = q[1] - p[1]
				const ny = p[0] - q[0]
				if (nx * VIEWER[0] + ny * VIEWER[1] <= 1e-9) continue
				const tone = wallTone(nx, ny)
				if (!tones.has(tone)) tones.set(tone, [])
				tones.get(tone).push([this.at(...p, base), this.at(...q, base), this.at(...q, top), this.at(...p, top)].flat())
			}
			lids.push(r.map((p) => this.at(...p, top)))
		}
		for (const [tone, polys] of tones) this.ops.push({ ...rest, fill: shade(colour, tone), polys })
		this.fill(lids, roof || colour, rest)
	}
	// The shadows that things `tall` metres high, standing on `rings`, throw on the level roof they stand on, at
	// `level` metres.
	shadowOn(rings, level, tall) {
		const shapes = rings.map((r) => convexHull([...r, ...r.map((p) => [p[0] + SHADOW[0] * tall, p[1] + SHADOW[1] * tall])]).map((p) => this.at(...p, level)))
		this.fill(shapes, '#463428', { alpha: 0.2 })
	}
	// A surface through a grid of [x, y, h] points (rows of the same length), such as a vault or a hanging roof: its
	// patches from the farthest to the nearest, each in the tone of the way it faces. A patch seen from below is
	// painted in `o.under`, or left out if that is false (the far side of a vault that is closed below). `o.ribs`
	// draws every so-many-th row as a line and `o.seams` every so-many-th line across the rows; `o.cast` throws the
	// surface's shadow.
	sheet(grid, colour, o = {}) {
		const { under, ribs, seams, lineColour, lineWidth = 0.3, lineAlpha, cast, ...rest } = o
		const patches = []
		for (let i = 0; i + 1 < grid.length; i++) {
			for (let j = 0; j + 1 < grid[i].length; j++) {
				const q = [grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j]]
				const e = [q[2][0] - q[0][0], q[2][1] - q[0][1], q[2][2] - q[0][2]]
				const g = [q[3][0] - q[1][0], q[3][1] - q[1][1], q[3][2] - q[1][2]]
				let n = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]]
				if (n[2] < 0) n = n.map((v) => -v)
				// Seen from above or from below, as the view has it (heights drawn taller than true).
				const top = n[0] * EYE[0] * EXAGGERATION + n[1] * EYE[1] * EXAGGERATION + n[2] * EYE[2] > 0
				if (cast) this.throw(q)
				if (!top && under === false) continue
				const fill = top ? shade(colour, slopeTone(...n)) : under || shade(colour, 0.7)
				patches.push({ far: q.reduce((s, p) => s + depth(p), 0), fill, quad: q.map((p) => this.at(...p)).flat() })
			}
		}
		let last = null
		for (const p of patches.sort((a, b) => a.far - b.far)) {
			if (last && last.fill === p.fill) last.polys.push(p.quad)
			else this.ops.push((last = { ...rest, fill: p.fill, polys: [p.quad] }))
		}
		const lines = []
		if (ribs) for (let i = 0; i < grid.length; i += ribs) lines.push(grid[i].map((p) => this.at(...p)))
		if (seams) for (let j = 0; j < grid[0].length; j += seams) lines.push(grid.map((row) => this.at(...row[j])))
		if (lines.length) this.line(lines, lineColour || shade(colour, 0.8), lineWidth, lineAlpha ? { alpha: lineAlpha } : {})
	}
	// A barrel vault along a frame's u, from `us[0]` to `us[1]`, springing at `base` metres and rising `rise` more.
	// `width(u)` gives the two sides [v0, v1] there (or is the pair itself). The end towards the viewer is closed
	// with a wall in `o.gable` (the vault's colour if not given), the far side is left out, and the vault throws its
	// shadow. The rest of `o` is for the surface (see sheet).
	vault(f, us, width, base, rise, colour, o = {}) {
		const { gable, steps = 12, arcs = 10, flat = 1, ...rest } = o
		const w = typeof width === 'function' ? width : () => width
		const row = (u) => {
			const [v0, v1] = w(u)
			return range(0, arcs, 1).map((k) => {
				const t = (k / arcs) * Math.PI
				// `flat` below 1 keeps the crown lower and the shoulders fuller than a round arc.
				return [...f.at(u, (v0 + v1) / 2 - ((v1 - v0) / 2) * Math.cos(t)), base + rise * Math.pow(Math.sin(t), flat)]
			})
		}
		const grid = range(0, steps, 1).map((i) => row(us[0] + ((us[1] - us[0]) * i) / steps))
		this.sheet(grid, colour, { under: false, cast: true, ...rest })
		// The end whose outside faces the viewer.
		const out = [f.c * (us[1] - us[0]), f.s * (us[1] - us[0])]
		const end = depth(out) > 0 ? grid.at(-1) : grid[0]
		const way = depth(out) > 0 ? 1 : -1
		this.fill(end.map((p) => this.at(...p)), shade(gable || colour, wallTone(way * out[0], way * out[1])), rest.glow ? { glow: rest.glow } : {})
	}
	// A level circle of radius `r` about (x, y) at height `h`, as it is seen: an ellipse.
	circle(x, y, r, h, n = 40) {
		const [u, v] = [isoU(x, y), isoV(x, y) - this.level - h * LIFT]
		return Array.from({ length: n }, (_, k) => [u + r * Math.cos((2 * Math.PI * k) / n), v + r * TILT * Math.sin((2 * Math.PI * k) / n)])
	}
	// A round body about the upright through (x, y): `profile` lists [radius, height] from the bottom up. Its outline
	// is that of all its level circles together, and one blend across it makes it round. `o.cap` paints the top.
	turned(x, y, profile, colour, o = {}) {
		const { cap, tones = ROUND, ...rest } = o
		const R = Math.max(...profile.map((p) => p[0]))
		const rings = profile.map(([r, h]) => this.circle(x, y, Math.max(r, 0.01), h))
		const shapes = []
		for (let k = 0; k + 1 < rings.length; k++) shapes.push(convexHull([...rings[k], ...rings[k + 1]]))
		const u = isoU(x, y)
		this.fill(shapes, blend([u - R, 0], [u + R, 0], colour, tones), rest)
		if (cap) this.fill(rings.at(-1), cap, rest)
	}
	// A smooth skin through rings of [x, y, h] points, the same number in each, from the bottom ring up: its outline,
	// in one blend from the lit shoulder down to the far side. `o.ribs` draws every so-many-th line up the skin and
	// `o.hoops` the rings of those indices, where the skin faces the viewer.
	shell(rings, colour, o = {}) {
		const { ribs, hoops = [], lineColour, lineWidth = 0.3, tones = DOMED, ...rest } = o
		const flat = rings.map((r) => r.map((p) => this.at(...p)))
		const shapes = []
		for (let k = 0; k + 1 < flat.length; k++) shapes.push(convexHull([...flat[k], ...flat[k + 1]]))
		const us = flat.flat().map((p) => p[0])
		const vs = flat.flat().map((p) => p[1])
		this.fill(shapes, blend([Math.min(...us), Math.min(...vs)], [Math.max(...us), Math.max(...vs)], colour, tones), rest)
		if (!ribs && !hoops.length) return
		const n = rings[0].length
		const c = centroid(rings[0])
		// Whether the patch above ring `k` and after point `j` is turned towards the viewer.
		const faces = (k, j) => {
			if (k < 0 || k + 1 >= rings.length) return false
			const A = rings[k][j % n]
			const B = rings[k][(j + 1) % n]
			const C = rings[k + 1][j % n]
			const e = [B[0] - A[0], B[1] - A[1], (B[2] - A[2]) * EXAGGERATION]
			const g = [C[0] - A[0], C[1] - A[1], (C[2] - A[2]) * EXAGGERATION]
			let nx = e[1] * g[2] - e[2] * g[1]
			let ny = e[2] * g[0] - e[0] * g[2]
			let nz = e[0] * g[1] - e[1] * g[0]
			const len = Math.hypot(nx, ny, nz)
			if (len < 1e-9) return false
			// The outside is upwards, or for an upright patch away from the middle.
			if (nz < -1e-6 * len || (Math.abs(nz) <= 1e-6 * len && nx * (A[0] - c[0]) + ny * (A[1] - c[1]) < 0)) [nx, ny, nz] = [-nx, -ny, -nz]
			return nx * EYE[0] + ny * EYE[1] + nz * EYE[2] > 0
		}
		const lines = []
		const pieces = (count, shown, point) => {
			let piece = null
			for (let i = 0; i < count; i++) {
				if (shown(i)) {
					if (!piece) lines.push((piece = [point(i)]))
					piece.push(point(i + 1))
				} else piece = null
			}
		}
		if (ribs) for (let j = 0; j < n; j += ribs) pieces(rings.length - 1, (k) => faces(k, j) || faces(k, j + n - 1), (k) => flat[k][j])
		for (const k of hoops) pieces(n, (j) => faces(k, j) || faces(k - 1, j), (j) => flat[k][j % n])
		this.line(lines, lineColour || shade(colour, 0.8), lineWidth)
	}
	// The sides that face the viewer of a body between two rings of [x, y, h] points, the same number in each: a
	// leaning leg, a tapering shaft. `o.cap` paints its top.
	taper(low, high, colour, o = {}) {
		const { cap, ...rest } = o
		const n = low.length
		const turn = area(low) > 0 ? 1 : -1
		const sides = []
		for (let i = 0; i < n; i++) {
			const j = (i + 1) % n
			const nx = turn * (low[j][1] - low[i][1])
			const ny = turn * (low[i][0] - low[j][0])
			if (nx * VIEWER[0] + ny * VIEWER[1] > 1e-9) sides.push({ far: depth(low[i]) + depth(low[j]), fill: shade(colour, wallTone(nx, ny)), quad: [low[i], low[j], high[j], high[i]].map((p) => this.at(...p)) })
		}
		for (const s of sides.sort((a, b) => a.far - b.far)) this.fill(s.quad, s.fill, rest)
		if (cap) this.fill(high.map((p) => this.at(...p)), cap, rest)
	}
	// The shadow of a flat piece given as [x, y, h] points.
	throw(pts) {
		const s = pts.map((p) => warp(p[0] + SHADOW[0] * Math.max(0, p[2]), p[1] + SHADOW[1] * Math.max(0, p[2])))
		const a = area(s)
		// Turned the way the other buildings' shadow bands turn, so that a non-zero fill makes one union of them.
		if (Math.abs(a) > 0.05) this.shadows.push((a > 0 ? s.reverse() : s).flat())
	}
	// What throws the shadow: a block on `ring` from `base` to `top` metres. A block that reaches the ground is also
	// part of what the drawing stands on.
	cast(ring, base, top) {
		const t = height(top)
		for (let i = 0; i < ring.length; i++) {
			const p = ring[i]
			const q = ring[(i + 1) % ring.length]
			this.throw([[...p, base], [...q, base], [...q, t(...q)], [...p, t(...p)]])
		}
		this.throw(ring.map((p) => [...p, t(...p)]))
		if (base <= 0) this.stand(ring)
	}
	// More of what the drawing stands on.
	stand(ring) {
		this.feet.push(...ring)
	}
	// Says that the drawing stands against the wall of a larger building, in one of its bays perhaps, and in front
	// of it: where the two footprints do not settle which is nearer, this one is.
	against() {
		this.leans = true
	}
	// The drawing's outline on the ground, for one that stands on a single footprint with bays and wings: the
	// footprint itself, where the outline round everything it stands on would take in the ground between them.
	outline(ring) {
		this.ground = clockwise(ring)
	}
	// What buildings.js needs: the shapes in painting order, the shadows (world metres, lifted onto the ground),
	// whether the drawing stands against another building (`against`), and the outline on the ground (`hull`: round everything the drawing stands on, unless `outline` gave one), which
	// settles which buildings the drawing stands in front of.
	done() {
		const hull = this.ground || convexHull(this.feet)
		return { hull: [...hull, hull[0]].flat(), against: this.leans, ops: this.ops, shadows: this.shadows }
	}
}

// Clockwise on the y-down map.
export function convexHull(points) {
	const p = points.map((q) => [q[0], q[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
	const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
	const half = (list) => {
		const h = []
		for (const q of list) {
			while (h.length >= 2 && cross(h.at(-2), h.at(-1), q) <= 0) h.pop()
			h.push(q)
		}
		h.pop()
		return h
	}
	return clockwise([...half(p), ...half(p.slice().reverse())])
}
