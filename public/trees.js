// Trees. The map has some 17,000 of them, each mapped on its own or as part of a row. Most parks and woods are only
// mapped as an area, so those are planted here: woods thickly, parks and gardens loosely unless their trees are
// already mapped, scrub with bushes. A made-up tree stands at the same spot on every visit.
//
// Planting (plantTrees) touches no canvas, so the tests can run it. Drawing is prepared once (prepareTrees): every
// tree is two blobs, a dark one and a lighter one towards the sun, gathered by colour into strips across the screen
// that are painted from the farthest to the nearest.
import { isoU, isoV, LIFT, TERRAIN_LIFT, SHADOW } from './iso.js'
import { elevation, warp, UP } from './terrain.js'

export const BROADLEAF = 0
export const PINE = 1
export const CYPRESS = 2
export const PALM = 3
export const BUSH = 4

// A number from 0 to 1 that depends only on the whole numbers given.
const chance = (i, j, k = 0) => ((Math.imul(i + 11, 73856093) ^ Math.imul(j + 7, 19349663) ^ Math.imul(k + 3, 83492791)) >>> 8) / 16777216

// ---------------------------------------------------------------- where a tree cannot stand

const CELL = 4 // metres
export const BUILT = 1 // a building stands here
export const PAVED = 2 // a road, a railway, a path, water, a pitch or the airfield

// The map as a grid of small squares, each marked with what is on it. `solid` are the buildings, as the map file has
// them: [height, outer ring, ...more rings].
export function groundMask(map, solid = map.buildings) {
	const b = map.bounds
	const cols = Math.ceil((b.maxX - b.minX) / CELL) + 1
	const rows = Math.ceil((b.maxY - b.minY) / CELL) + 1
	const cells = new Uint8Array(cols * rows)
	// Every square whose middle is inside the rings (an outer ring and its holes, as flat [x, y, ...] lists).
	const fill = (rings, bit) => {
		let y0 = Infinity
		let y1 = -Infinity
		for (const r of rings) {
			for (let i = 1; i < r.length; i += 2) {
				y0 = Math.min(y0, r[i])
				y1 = Math.max(y1, r[i])
			}
		}
		const first = Math.max(0, Math.ceil((y0 - b.minY) / CELL - 0.5))
		const last = Math.min(rows - 1, Math.floor((y1 - b.minY) / CELL - 0.5))
		const xs = []
		for (let j = first; j <= last; j++) {
			const y = b.minY + (j + 0.5) * CELL
			xs.length = 0
			for (const r of rings) {
				for (let i = 0; i + 3 < r.length; i += 2) {
					if (r[i + 1] > y !== r[i + 3] > y) xs.push(r[i] + ((r[i + 2] - r[i]) * (y - r[i + 1])) / (r[i + 3] - r[i + 1]))
				}
			}
			xs.sort((p, q) => p - q)
			for (let k = 0; k + 1 < xs.length; k += 2) {
				const from = Math.max(0, Math.ceil((xs[k] - b.minX) / CELL - 0.5))
				const to = Math.min(cols - 1, Math.floor((xs[k + 1] - b.minX) / CELL - 0.5))
				for (let i = from; i <= to; i++) cells[j * cols + i] |= bit
			}
		}
	}
	// Every square within `half` metres of a line, or nearly: a square box round each step along it.
	const stroke = (p, half) => {
		for (let i = 0; i + 3 < p.length; i += 2) {
			const n = Math.max(1, Math.ceil(Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]) / CELL))
			for (let k = 0; k <= n; k++) {
				const x = p[i] + ((p[i + 2] - p[i]) * k) / n - b.minX
				const y = p[i + 1] + ((p[i + 3] - p[i + 1]) * k) / n - b.minY
				const i0 = Math.max(0, Math.floor((x - half) / CELL))
				const i1 = Math.min(cols - 1, Math.floor((x + half) / CELL))
				const j0 = Math.max(0, Math.floor((y - half) / CELL))
				const j1 = Math.min(rows - 1, Math.floor((y + half) / CELL))
				for (let c = j0; c <= j1; c++) for (let a = i0; a <= i1; a++) cells[c * cols + a] |= PAVED
			}
		}
	}
	for (const building of solid) fill(building.slice(1), BUILT)
	for (const list of [map.terminals, map.hangars]) for (const t of list || []) fill(t.rings, BUILT)
	for (const layer of [map.water, map.pitch, map.airfield, map.apron]) for (const rings of layer || []) fill(rings, PAVED)
	const widths = [9, 6.5, 5, 3.5] // half of each road class's width, and a verge
	;(map.roads || []).forEach((roads, cls) => roads.forEach((r) => stroke(r, widths[cls])))
	for (const r of map.rail || []) stroke(r, 4)
	for (const r of map.paths || []) stroke(r, 1.2)
	// Nothing grows off the map.
	return (x, y) => (x < b.minX || y < b.minY || x > b.maxX || y > b.maxY ? PAVED : cells[Math.floor((y - b.minY) / CELL) * cols + Math.floor((x - b.minX) / CELL)])
}

// ---------------------------------------------------------------- planting

function ringHolds(r, x, y) {
	let hit = false
	for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
		if (r[i + 1] > y !== r[j + 1] > y && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) hit = !hit
	}
	return hit
}
const holds = (rings, x, y) => ringHolds(rings[0], x, y) && !rings.slice(1).some((r) => ringHolds(r, x, y))
function boxOf(r) {
	const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
	for (let i = 0; i < r.length; i += 2) {
		box.x0 = Math.min(box.x0, r[i])
		box.x1 = Math.max(box.x1, r[i])
		box.y0 = Math.min(box.y0, r[i + 1])
		box.y1 = Math.max(box.y1, r[i + 1])
	}
	return box
}
function ringArea(r) {
	let s = 0
	for (let i = 0; i + 3 < r.length; i += 2) s += r[i] * r[i + 3] - r[i + 2] * r[i + 1]
	return Math.abs(s / 2)
}

// One spot in every square of a grid of `step` metres laid over the whole map, moved about inside its square, for
// each square whose spot is on the area. The grid belongs to the map and not to the area, so two areas that
// overlap propose the same spots.
function scatter(rings, step, each) {
	const box = boxOf(rings[0])
	for (let gy = Math.floor(box.y0 / step); gy <= Math.floor(box.y1 / step); gy++) {
		for (let gx = Math.floor(box.x0 / step); gx <= Math.floor(box.x1 / step); gx++) {
			const x = (gx + chance(gx, gy, step)) * step
			const y = (gy + chance(gy, gx, step + 1)) * step
			if (holds(rings, x, y)) each(x, y, gx, gy)
		}
	}
}

const WOOD_STEP = 9 // metres between the trees of a wood, about
const PARK_STEP = 17
const SCRUB_STEP = 9
const PARK_SHARE = 0.62 // of a park's spots, how many carry a tree
const SCRUB_SHARE = 0.7
const MAPPED_ENOUGH = 1 / 900 // mapped trees per square metre above which a park is left as mapped
const APART = 4.5 // metres: no made-up tree nearer than this to another tree

// The trees of the map, as { x, y, kind, r, h, tint, front } each: where it stands, its crown's radius and its
// height in metres, which of its kind's greens it has, and whether a building stands right behind it (such a tree is
// painted after the buildings, or the wall behind would be painted over its crown).
//
// `inside(x, y)` says whether a point is on the map, and `covered(x, y)` whether a building in front hides it.
export function plantTrees(map, { solid = map.buildings, inside = () => true, covered = () => false } = {}) {
	const ground = groundMask(map, solid)
	const trees = []
	// The trees so far, in squares of APART metres, for keeping a made-up tree clear of the others.
	const near = new Map()
	const spot = (x, y) => (Math.floor(x / APART) + 20000) * 40000 + Math.floor(y / APART) + 20000
	const free = (x, y) => {
		for (let dy = -APART; dy <= APART; dy += APART) {
			for (let dx = -APART; dx <= APART; dx += APART) {
				const list = near.get(spot(x + dx, y + dy))
				if (list) for (let i = 0; i < list.length; i += 2) if (Math.hypot(list[i] - x, list[i + 1] - y) < APART) return false
			}
		}
		return true
	}
	const add = (x, y, kind, size = 1) => {
		const i = Math.round(x * 3)
		const j = Math.round(y * 3)
		const a = chance(i, j, 1)
		const c = chance(i, j, 2)
		let r
		let h
		if (kind === PINE) {
			r = 3.4 + 1.8 * a
			h = 9 + 4 * c
		} else if (kind === CYPRESS) {
			r = 1.1 + 0.5 * a
			h = 9 + 4 * c
		} else if (kind === PALM) {
			r = 2.2 + 0.7 * a
			h = 7 + 5 * c
		} else if (kind === BUSH) {
			r = 1.1 + 1.1 * a
			h = 0.9 * r + 0.4
		} else {
			r = (2.3 + 1.9 * a) * size
			h = (5.5 + 4 * c) * size
		}
		// What its crown is drawn over: the ground from its foot to as far behind it as the crown stands high.
		let front = 0
		if (!covered(x, y)) {
			const reach = h * LIFT + r
			for (let s = 2; s <= reach && !front; s += 2.2) if (ground(x + UP[0] * s, y + UP[1] * s) & BUILT) front = 1
		}
		trees.push({ x, y, kind, r, h, tint: Math.floor(chance(i, j, 3) * 3), front })
		const k = spot(x, y)
		if (!near.has(k)) near.set(k, [])
		near.get(k).push(x, y)
	}

	// The mapped ones first: they are where they are. Street trees are a little smaller than park trees.
	const mapped = map.trees || []
	const tally = new Map() // mapped trees in each 50 m square, for counting them in a park
	for (let i = 0; i < mapped.length; i += 3) {
		const x = mapped[i]
		const y = mapped[i + 1]
		if (!inside(x, y) || ground(x, y) & BUILT) continue
		add(x, y, mapped[i + 2], 0.88)
		const k = Math.floor(x / 50) + ',' + Math.floor(y / 50)
		if (!tally.has(k)) tally.set(k, [])
		tally.get(k).push(x, y)
	}
	const mappedIn = (rings) => {
		const box = boxOf(rings[0])
		let n = 0
		for (let cy = Math.floor(box.y0 / 50); cy <= Math.floor(box.y1 / 50); cy++) {
			for (let cx = Math.floor(box.x0 / 50); cx <= Math.floor(box.x1 / 50); cx++) {
				const list = tally.get(cx + ',' + cy)
				if (list) for (let i = 0; i < list.length; i += 2) if (holds(rings, list[i], list[i + 1])) n++
			}
		}
		return n
	}
	// A made-up tree needs open ground, no wall within a couple of metres, and room from the other trees.
	const CLEAR = 2
	const walled = (x, y) => (ground(x - CLEAR, y - CLEAR) | ground(x + CLEAR, y - CLEAR) | ground(x - CLEAR, y + CLEAR) | ground(x + CLEAR, y + CLEAR)) & BUILT
	const open = (x, y) => inside(x, y) && !ground(x, y) && !walled(x, y) && free(x, y)

	// Woods: pines in some stretches and broadleaved trees in others, as they grow.
	for (const rings of map.wood || []) {
		scatter(rings, WOOD_STEP, (x, y, gx, gy) => {
			if (!open(x, y)) return
			const pines = chance(Math.floor(x / 70), Math.floor(y / 70), 5) < 0.4
			add(x, y, chance(gx, gy, 6) < (pines ? 0.75 : 0.1) ? PINE : BROADLEAF)
		})
	}
	// Parks and gardens: loose groups of trees with lawn between them, and now and then a pine or a palm.
	for (const rings of map.park || []) {
		const size = ringArea(rings[0]) - rings.slice(1).reduce((s, r) => s + ringArea(r), 0)
		if (mappedIn(rings) > size * MAPPED_ENOUGH) continue
		scatter(rings, PARK_STEP, (x, y, gx, gy) => {
			// Whole patches are left as lawn, so that the trees stand in groups.
			if (chance(Math.floor(x / 45), Math.floor(y / 45), 8) < 0.3 || chance(gx, gy, 7) > PARK_SHARE || !open(x, y)) return
			const c = chance(gx, gy, 9)
			add(x, y, c < 0.1 ? PINE : c < 0.14 ? PALM : BROADLEAF)
		})
	}
	// Scrub: bushes, and the odd small tree.
	for (const rings of map.scrub || []) {
		scatter(rings, SCRUB_STEP, (x, y, gx, gy) => {
			const c = chance(gx, gy, 10)
			if (c > SCRUB_SHARE || !open(x, y)) return
			if (c < 0.05) add(x, y, BROADLEAF, 0.75)
			else add(x, y, BUSH)
		})
	}
	return trees
}

// ---------------------------------------------------------------- drawing

const BLOCK = 400 // iso units: the width of the strips the trees are gathered in, for culling
const STRIP = 14 // iso units: their height. Trees in one strip are painted together, the strips from far to near
const FAR_BLOCK = 900 // iso units: the size of the squares the trees are gathered in for the view from far away
const SHADOW_CELL = 600 // world metres, as buildings.js cuts the buildings' shadows

const TRUNK = '#8d7257'
// For each kind, the dark and the light green of each of its tints.
const GREENS = {
	[BROADLEAF]: [['#6f9a58', '#96bb76'], ['#7aa462', '#a0c37f'], ['#64905a', '#8bb174']],
	[PINE]: [['#56814f', '#73a064'], ['#5c8752', '#7aa568'], ['#4f7a4c', '#6c9860']],
	[CYPRESS]: [['#4c7347', '#648d5a'], ['#527a4b', '#6a935e'], ['#476d45', '#5f8757']],
	[PALM]: [['#5d8d4b', '#86b165'], ['#64934f', '#8cb66a'], ['#588848', '#80ab61']],
	[BUSH]: [['#86a96b', '#a4c286'], ['#8eb072', '#abc88c'], ['#7fa266', '#9dbc80']],
}
const DOT = '#8cb072' // every tree, from far away
export const NEAR = 0.55 // the zoom from which trees are drawn as trees, with their shadows
const ROUND = Array.from({ length: 8 }, (_, k) => [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)]).flat()

const blob = (path, cx, cy, rx, ry) => {
	path.moveTo(cx + rx, cy)
	path.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
}
const pathIn = (map, key) => {
	let path = map.get(key)
	if (!path) map.set(key, (path = new Path2D()))
	return path
}

// The paths for drawing `trees` (from plantTrees): `back` for the trees painted before the buildings and `front`
// for those painted after them, each a list of strips in painting order; `far`, every tree as a dot, in a few large
// squares (thousands of strips, each filled on its own, took a quarter of a second at the widest view); and
// `shadows`, in world metres on the ground, cut into the same cells as the buildings' shadows.
export function prepareTrees(trees) {
	const layers = [new Map(), new Map()]
	const far = new Map()
	const shadowCells = new Map()
	for (const t of trees) {
		const lift = elevation(t.x, t.y) * TERRAIN_LIFT
		const u = isoU(t.x, t.y)
		const v = isoV(t.x, t.y) - lift
		const row = Math.floor(v / STRIP)
		const key = row * 4096 + Math.floor(u / BLOCK) + 2048
		let e = layers[t.front].get(key)
		if (!e) layers[t.front].set(key, (e = { row, u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity, dark: new Map(), light: new Map(), trunks: new Path2D() }))
		const { r, h, kind } = t
		const tall = h * LIFT
		const [dark, light] = GREENS[kind][t.tint]
		e.u0 = Math.min(e.u0, u - r)
		e.u1 = Math.max(e.u1, u + r)
		e.v0 = Math.min(e.v0, v - tall - r)
		e.v1 = Math.max(e.v1, v + 1)
		const d = pathIn(e.dark, dark)
		const l = pathIn(e.light, light)
		let top // how high the middle of the crown stands, in metres
		if (kind === CYPRESS) {
			top = h / 2
			blob(d, u, v - tall / 2, r, tall / 2)
			blob(l, u - r * 0.28, v - tall * 0.55, r * 0.5, tall * 0.36)
		} else if (kind === PINE) {
			// A stone pine: a flat, wide crown on a bare trunk.
			top = h - r * 0.4
			e.trunks.rect(u - 0.3, v - top * LIFT, 0.6, top * LIFT)
			blob(d, u, v - top * LIFT, r, r * 0.52)
			blob(l, u - r * 0.2, v - top * LIFT - r * 0.14, r * 0.7, r * 0.3)
		} else if (kind === PALM) {
			// Fronds round the top of a thin trunk, the ones towards the sun lighter.
			top = h - r * 0.3
			const cy = v - top * LIFT
			e.trunks.rect(u - 0.22, cy, 0.44, top * LIFT)
			for (let k = 0; k < 7; k++) {
				const a = (k / 7) * Math.PI * 2 + 0.3
				const path = Math.cos(a) < -0.2 || (Math.sin(a) < -0.6 && Math.cos(a) < 0.5) ? l : d
				const fx = u + Math.cos(a) * r * 0.5
				const fy = cy + Math.sin(a) * r * 0.32 + Math.abs(Math.cos(a)) * r * 0.12
				path.moveTo(fx + Math.cos(a) * r * 0.55, fy + Math.sin(a) * r * 0.36)
				path.ellipse(fx, fy, r * 0.55, r * 0.17, Math.atan2(Math.sin(a) * 0.66, Math.cos(a)), 0, Math.PI * 2)
			}
		} else if (kind === BUSH) {
			top = h / 2
			blob(d, u, v - top * LIFT, r, r * 0.72)
			blob(l, u - r * 0.22, v - top * LIFT - r * 0.2, r * 0.6, r * 0.4)
		} else {
			top = h - r * 0.85
			e.trunks.rect(u - 0.25, v - top * LIFT, 0.5, top * LIFT)
			blob(d, u, v - top * LIFT, r, r * 1.05)
			blob(l, u - r * 0.24, v - top * LIFT - r * 0.28, r * 0.68, r * 0.66)
		}
		const fk = Math.floor(u / FAR_BLOCK) + ',' + Math.floor(v / FAR_BLOCK)
		let g = far.get(fk)
		if (!g) far.set(fk, (g = { u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity, path: new Path2D() }))
		g.u0 = Math.min(g.u0, u - r)
		g.u1 = Math.max(g.u1, u + r)
		g.v0 = Math.min(g.v0, v - tall - r)
		g.v1 = Math.max(g.v1, v + 1)
		g.path.rect(u - r * 0.85, v - top * LIFT - r * 0.6, r * 1.7, r * 1.3)
		// The crown's shadow: a round patch on the ground, where the sun throws it.
		const [sx, sy] = warp(t.x + SHADOW[0] * top, t.y + SHADOW[1] * top)
		const ck = Math.floor(t.x / SHADOW_CELL) + ',' + Math.floor(t.y / SHADOW_CELL)
		let cell = shadowCells.get(ck)
		if (!cell) shadowCells.set(ck, (cell = { x: Math.floor(t.x / SHADOW_CELL) * SHADOW_CELL, y: Math.floor(t.y / SHADOW_CELL) * SHADOW_CELL, path: new Path2D() }))
		const sr = kind === CYPRESS ? r * 1.6 : r * 0.92
		// Eight corners are round enough for a shadow and far quicker to fill than an arc. Wound against the clock,
		// like the buildings' shadows, so that the two can be filled as one shape.
		cell.path.moveTo(sx + sr, sy)
		for (let k = 1; k < 8; k++) cell.path.lineTo(sx + sr * ROUND[2 * k], sy - sr * ROUND[2 * k + 1])
	}
	const strips = (layer) => [...layer.values()].sort((a, b) => a.row - b.row)
	return { back: strips(layers[0]), front: strips(layers[1]), far: [...far.values()], shadows: [...shadowCells.values()] }
}

const seenIn = (e, view) => e.u1 >= view.u0 && e.u0 <= view.u1 && e.v1 >= view.v0 && e.v0 <= view.v1

// Paints the strips that reach into `view` (a rectangle in iso space), with the context set to iso space: each tree
// a crown with its lit side and, close up, its trunk.
export function drawTrees(c, strips, view, z) {
	for (const e of strips) {
		if (!seenIn(e, view)) continue
		if (z > 1.2) {
			c.fillStyle = TRUNK
			c.fill(e.trunks)
		}
		for (const [colour, path] of e.dark) {
			c.fillStyle = colour
			c.fill(path)
		}
		for (const [colour, path] of e.light) {
			c.fillStyle = colour
			c.fill(path)
		}
	}
}
// The view from far away (below the zoom NEAR): every tree a dot.
export function drawTreeDots(c, far, view) {
	c.fillStyle = DOT
	for (const g of far) if (seenIn(g, view)) c.fill(g.path)
}
