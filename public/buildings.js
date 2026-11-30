// Extruded buildings for the angled view: walls, roofs and ground shadows, prepared once at load.
//
// Painting order matters: a building must be painted after every building it stands in front of, or the roof of a
// low house behind a tall block ends up on the block's wall. One fill per building is far too slow for 30,000
// buildings, so they are grouped into layers instead. Buildings that overlap on screen are sorted by which one is
// in front, and each building goes one layer above every overlapping building painted before it. Inside a layer no
// two buildings overlap, so a layer can be filled colour by colour and cut into cells for culling.
//
// On the hills, a building's roof is level at its height above the ground at the middle of its footprint, and each
// corner of its walls reaches down to the ground at that corner.
import { isoU, isoV, LIFT, TERRAIN_LIFT, VIEWER, SUN, SHADOW } from './iso.js'
import { elevation, warp } from './terrain.js'

// Porto's colours: terracotta roofs on the low houses, paler roofs on the blocks, cream walls in the sun and a
// warmer, darker shade on the walls turned away. The terminals' walls are glazed.
const CITY_LIT = '#fbf6ec'
const CITY_SHADE = '#d6b593'
// `edge` outlines the roof once zoomed in; `always` outlines it at every zoom, for the airport's own buildings.
const STYLES = {
	low: { roof: '#e2a988', lit: CITY_LIT, shade: CITY_SHADE, edge: 'rgb(130 74 46 / 0.4)' },
	mid: { roof: '#ead0b8', lit: CITY_LIT, shade: CITY_SHADE, edge: 'rgb(130 90 60 / 0.35)' },
	tall: { roof: '#f1e8dc', lit: CITY_LIT, shade: CITY_SHADE, edge: 'rgb(130 100 70 / 0.35)' },
	terminal: { roof: '#f7f4ee', lit: '#d5dfe3', shade: '#a3b3bd', edge: '#b3ab9c', always: true },
	works: { roof: '#e8dcc0', lit: '#e0d2b1', shade: '#c4b088', edge: '#c9b78f', always: true },
	hangar: { roof: '#cfd6db', lit: '#b9c2c9', shade: '#8f9aa3', edge: '#98a2aa', always: true },
	shaft: { roof: null, lit: '#f7f4ee', shade: '#cfc8bc' },
	cab: { roof: '#c8452f', lit: '#6d8191', shade: '#4b5a66', edge: '#9c3523', always: true },
}
const roofStyle = (h) => (h < 11 ? STYLES.low : h < 26 ? STYLES.mid : STYLES.tall)
// Light added at night (scaled by how dark it is): whole terminals, and the walls of the tall blocks.
const GLOW = { terminal: 'rgb(255 226 170 / 0.3)', city: 'rgb(255 214 150 / 0.16)' }

const SHADOW_CELL = 600 // world metres, like the map's other cells
const BLOCK = 400 // iso units: the size of the cells buildings are grouped in, so a zoomed-in view culls the rest

// None of these paths calls closePath: a fill closes every piece anyway, roof rings repeat their first point for the
// outline, and in Chrome each closePath costs time in proportion to the path so far, which made building them take
// seconds.

// Rings are wound clockwise on the y-down map and holes the other way, so the outside of every edge is on its left
// and its outward normal is (dy, -dx). This sorts the edges of ring `r` into classes with `kind(nx, ny)` (0 for
// none) and calls `each(first, len, class)` once for every run of neighbouring edges in the same class.
function runs(r, kind, each) {
	const n = r.length / 2 - 1 // the last point repeats the first
	if (n < 2) return
	const k = new Int8Array(n)
	for (let i = 0; i < n; i++) k[i] = kind(r[2 * i + 3] - r[2 * i + 1], r[2 * i] - r[2 * i + 2])
	// Start where the class changes, so that no run is cut in two at the ring's seam.
	let start = 0
	while (start < n && k[start] === k[(start + n - 1) % n]) start++
	if (start === n) return
	for (let j = 0; j < n; ) {
		const first = (start + j) % n
		let len = 1
		while (j + len < n && k[(start + j + len) % n] === k[first]) len++
		j += len
		if (k[first]) each(first, len, k[first])
	}
}

// A band between two copies of the chain of points `first` to `first + len` of ring `r`: along the chain moved by
// `move(x, y)` -> [u, v], then back along it moved by `back`. For a run of edges facing one way the band is a simple
// polygon, and every band built this way turns the same way round.
function band(path, r, first, len, move, back) {
	const n = r.length / 2 - 1
	for (let j = 0; j <= len; j++) {
		const p = 2 * ((first + j) % n)
		const [u, v] = move(r[p], r[p + 1])
		if (j) path.lineTo(u, v)
		else path.moveTo(u, v)
	}
	for (let j = len; j >= 0; j--) {
		const p = 2 * ((first + j) % n)
		const [u, v] = back(r[p], r[p + 1])
		path.lineTo(u, v)
	}
}

// The walls of one ring, in iso space, from `bottom(x, y)` up to `upper(x, y)` (each giving [u, v]). Each run of
// neighbouring edges that face the viewer and face the light the same way becomes one strip, put in the path
// `pathFor(lit)` returns (skipped if it returns null). With `split` false, lit and shaded walls are not told apart.
export function walls(r, bottom, upper, pathFor, split = true) {
	runs(
		r,
		(nx, ny) => (nx * VIEWER[0] + ny * VIEWER[1] <= 0 ? 0 : !split || nx * SUN[0] + ny * SUN[1] > 0 ? 1 : 2),
		(first, len, side) => {
			const path = pathFor(side === 1)
			if (path) band(path, r, first, len, bottom, upper)
		},
	)
}

// A roof `t` iso units up.
function roof(path, r, t) {
	path.moveTo(isoU(r[0], r[1]), isoV(r[0], r[1]) - t)
	for (let i = 2; i < r.length; i += 2) path.lineTo(isoU(r[i], r[i + 1]), isoV(r[i], r[i + 1]) - t)
}

// The ground shadow of a block standing from `base` to `top` metres above the ground, in world metres: the footprint
// swept along the light, each point then lifted onto the ground where it falls. Leaving out the footprint itself (the
// building covers it), that is the union of the bands swept by the runs of edges whose outside faces along the
// shadow. Each band turns the same way round, so a non-zero fill covers overlapping bands, and overlapping shadows of
// neighbours, once and without holes. (Lifting moves points only up the screen, and the ground never folds over, so
// the bands keep their turn.)
function shadow(path, r, base, top) {
	const ax = SHADOW[0] * base
	const ay = SHADOW[1] * base
	const bx = SHADOW[0] * top
	const by = SHADOW[1] * top
	const near = (x, y) => warp(x + ax, y + ay)
	const far = (x, y) => warp(x + bx, y + by)
	runs(
		r,
		(nx, ny) => (nx * SHADOW[0] + ny * SHADOW[1] > 0 ? 1 : 0),
		(first, len) => band(path, r, first, len, near, far),
	)
	if (base > 0) {
		// A block that does not reach the ground (the tower's cab) also needs the end of the sweep nearest to it,
		// wound like the bands: backwards, as the footprint's outer ring is wound the other way.
		path.moveTo(...near(r[r.length - 2], r[r.length - 1]))
		for (let i = r.length - 4; i >= 0; i -= 2) path.lineTo(...near(r[i], r[i + 1]))
	}
}

// A binary heap of indices, smallest key first.
function heap(keys) {
	const a = []
	return {
		get size() {
			return a.length
		},
		push(i) {
			let k = a.push(i) - 1
			while (k > 0) {
				const up = (k - 1) >> 1
				if (keys[a[up]] <= keys[i]) break
				a[k] = a[up]
				k = up
			}
			a[k] = i
		},
		pop() {
			const top = a[0]
			const last = a.pop()
			if (a.length) {
				let k = 0
				for (;;) {
					let c = 2 * k + 1
					if (c >= a.length) break
					if (c + 1 < a.length && keys[a[c + 1]] < keys[a[c]]) c++
					if (keys[a[c]] >= keys[last]) break
					a[k] = a[c]
					k = c
				}
				a[k] = last
			}
			return top
		},
	}
}

// Where a footprint's outer ring crosses the vertical screen line at `u`: its nearest and farthest ground depth.
function span(item, u) {
	const U = item.ou
	const V = item.ov
	let lo = Infinity
	let hi = -Infinity
	for (let i = 0; i + 1 < U.length; i++) {
		const u0 = U[i]
		const u1 = U[i + 1]
		if ((u0 - u) * (u1 - u) > 0) continue
		const v = u0 === u1 ? V[i] : V[i] + ((V[i + 1] - V[i]) * (u - u0)) / (u1 - u0)
		lo = Math.min(lo, v, u0 === u1 ? V[i + 1] : v)
		hi = Math.max(hi, v, u0 === u1 ? V[i + 1] : v)
	}
	return lo <= hi ? [lo, hi] : null
}

// Of two buildings that overlap on screen, which one is farther away: compared on the vertical screen line through
// the middle of the width they share, where the one whose footprint lies wholly behind the other's is farther. Negative
// when `a` is. Long or bent buildings can still fool one line; the depth of the nearest corner settles the rest.
//
// A footprint with bays fools it too: what stands in a bay is neither wholly behind nor wholly in front. A drawing
// that says it stands against another building's wall (a jet bridge, in a bay of its terminal) is taken to be the
// nearer of the two there.
function farther(a, b) {
	const u = (Math.max(a.u0, b.u0) + Math.min(a.u1, b.u1)) / 2
	const sa = span(a, u)
	const sb = span(b, u)
	if (sa && sb) {
		if (sa[1] <= sb[0] + 0.05) return -1
		if (sb[1] <= sa[0] + 0.05) return 1
		if (a.against !== b.against) return a.against ? 1 : -1
		return sa[0] + sa[1] - sb[0] - sb[1]
	}
	return a.key - b.key
}

const pathIn = (map, key) => {
	let path = map.get(key)
	if (!path) map.set(key, (path = new Path2D()))
	return path
}

// `inside(x, y)` says whether a point is on the map: a building that is not wholly on it is left out, so that none
// hangs over the edge of the slab. `models` are the landmarks' drawings, prepared by landmarks.js; each one is
// painted in its own order, as one building among the others.
export function prepareBuildings(map, inside, models = []) {
	// Each building is one or more stacked blocks ("pieces") with a style.
	const items = []
	// Two sets of shadows: all of them, and for wide views only those of buildings tall enough for their shadow to
	// be more than a pixel there, which is far less to fill.
	const shadowCells = new Map()
	const wideCells = new Map()
	const cellAt = (cells, x, y) => {
		const cx = Math.floor(x / SHADOW_CELL)
		const cy = Math.floor(y / SHADOW_CELL)
		let cell = cells.get(cx + ',' + cy)
		if (!cell) cells.set(cx + ',' + cy, (cell = { x: cx * SHADOW_CELL, y: cy * SHADOW_CELL, path: new Path2D() }))
		return cell.path
	}
	const add = (pieces, glow) => {
		const outer = pieces[0].rings[0]
		for (let i = 0; i < outer.length; i += 2) if (!inside(outer[i], outer[i + 1])) return
		// The ground level the roofs are measured from, in iso units up the screen.
		let cx = 0
		let cy = 0
		for (let i = 2; i < outer.length; i += 2) {
			cx += outer[i]
			cy += outer[i + 1]
		}
		const level = elevation((cx * 2) / (outer.length - 2), (cy * 2) / (outer.length - 2)) * TERRAIN_LIFT
		for (const p of pieces) {
			const top = level + p.top * LIFT
			const base = level + p.base * LIFT
			// A wall corner standing on ground above the roof (a shed on a steep slope) is cut off at the roof.
			const foot = p.base ? () => base : (x, y) => Math.min(top, elevation(x, y) * TERRAIN_LIFT)
			p.roofAt = top
			p.bottom = (x, y) => [isoU(x, y), isoV(x, y) - foot(x, y)]
			p.upper = (x, y) => [isoU(x, y), isoV(x, y) - top]
		}
		let u0 = Infinity
		let u1 = -Infinity
		let v0 = Infinity
		let v1 = -Infinity
		for (const p of pieces) {
			for (const r of p.rings) {
				for (let i = 0; i < r.length; i += 2) {
					const u = isoU(r[i], r[i + 1])
					u0 = Math.min(u0, u)
					u1 = Math.max(u1, u)
					v0 = Math.min(v0, p.upper(r[i], r[i + 1])[1])
					v1 = Math.max(v1, p.bottom(r[i], r[i + 1])[1])
				}
			}
		}
		// The footprint as it lies on the flat ground, for telling which building is in front. Lifting moves a building
		// only up the screen and the ground never folds over, so on the hills the front one is still the one whose
		// footprint is nearer.
		const ou = new Float64Array(outer.length / 2)
		const ov = new Float64Array(outer.length / 2)
		let key = -Infinity
		for (let i = 0; i < outer.length; i += 2) {
			ou[i / 2] = isoU(outer[i], outer[i + 1])
			ov[i / 2] = isoV(outer[i], outer[i + 1])
			key = Math.max(key, ov[i / 2])
		}
		items.push({ pieces, u0, u1, v0, v1, ou, ov, key, glow, against: false })

		const all = cellAt(shadowCells, outer[0], outer[1])
		const wide = pieces.at(-1).top >= 12 && cellAt(wideCells, outer[0], outer[1])
		for (const p of pieces) {
			for (const r of p.rings) {
				shadow(all, r, p.base, p.top)
				if (wide) shadow(wide, r, p.base, p.top)
			}
		}
	}
	const addModel = (m) => {
		const outer = m.hull
		for (let i = 0; i < outer.length; i += 2) if (!inside(outer[i], outer[i + 1])) return
		let u0 = Infinity
		let u1 = -Infinity
		let v0 = Infinity
		let v1 = -Infinity
		for (const op of m.ops) {
			for (const p of op.polys) {
				for (let i = 0; i < p.length; i += 2) {
					u0 = Math.min(u0, p[i])
					u1 = Math.max(u1, p[i])
					v0 = Math.min(v0, p[i + 1])
					v1 = Math.max(v1, p[i + 1])
				}
			}
		}
		const ou = new Float64Array(outer.length / 2)
		const ov = new Float64Array(outer.length / 2)
		let key = -Infinity
		for (let i = 0; i < outer.length; i += 2) {
			ou[i / 2] = isoU(outer[i], outer[i + 1])
			ov[i / 2] = isoV(outer[i], outer[i + 1])
			key = Math.max(key, ov[i / 2])
		}
		items.push({ pieces: [], model: m, u0, u1, v0, v1, ou, ov, key, against: !!m.against })
		// Each face's shadow goes in the cell of its own first point, as a long model reaches across several.
		for (const s of m.shadows) {
			for (const cells of [shadowCells, wideCells]) {
				const path = cellAt(cells, s[0], s[1])
				path.moveTo(s[0], s[1])
				for (let i = 2; i < s.length; i += 2) path.lineTo(s[i], s[i + 1])
			}
		}
	}
	// At night the terminals are lit, and the windows of the tall blocks. Lighting every building of a few floors
	// took longer than all the rest of the night layer, for a glow that barely shows.
	for (const [h, ...rings] of map.buildings) add([{ rings, base: 0, top: h, style: roofStyle(h) }], h >= 20 ? GLOW.city : null)
	for (const t of map.terminals) add([{ rings: t.rings, base: 0, top: t.h, style: t.works ? STYLES.works : STYLES.terminal }], t.works ? null : GLOW.terminal)
	for (const h of map.hangars) add([{ rings: h.rings, base: 0, top: h.h, style: STYLES.hangar }])
	if (map.tower) {
		// A slim shaft, then a wider glazed cab under a red roof.
		const { x, y, h, rings } = map.tower
		const cab = rings.map((r) => r.map((n, i) => (i % 2 ? y + (n - y) * 1.35 : x + (n - x) * 1.35)))
		add([
			{ rings, base: 0, top: h - 5, style: STYLES.shaft },
			{ rings: cab, base: h - 5, top: h, style: STYLES.cab },
		])
	}
	for (const m of models) addModel(m)

	// Pairs that overlap on screen, found through a coarse grid, each pair settled once.
	const n = items.length
	const G = 80
	const grid = new Map()
	const near = items.map(() => [])
	const after = items.map(() => [])
	const waiting = new Int32Array(n)
	const seen = new Int32Array(n).fill(-1)
	for (let i = 0; i < n; i++) {
		const a = items[i]
		for (let gx = Math.floor(a.u0 / G); gx <= Math.floor(a.u1 / G); gx++) {
			for (let gy = Math.floor(a.v0 / G); gy <= Math.floor(a.v1 / G); gy++) {
				const k = (gx + 2000) * 4000 + gy + 2000
				let cell = grid.get(k)
				if (!cell) grid.set(k, (cell = []))
				for (const j of cell) {
					if (seen[j] === i) continue
					seen[j] = i
					const b = items[j]
					if (b.u1 <= a.u0 || b.u0 >= a.u1 || b.v1 <= a.v0 || b.v0 >= a.v1) continue
					near[i].push(j)
					near[j].push(i)
					if (farther(a, b) < 0) {
						after[i].push(j)
						waiting[j]++
					} else {
						after[j].push(i)
						waiting[i]++
					}
				}
				cell.push(i)
			}
		}
	}

	// Back to front: a building is ready once everything it stands in front of is placed; of the ready ones, the
	// one whose nearest corner is farthest back goes first. If the comparisons ever go round in a circle, the
	// farthest building left breaks it.
	const keys = Float64Array.from(items, (it) => it.key)
	const ready = heap(keys)
	for (let i = 0; i < n; i++) if (!waiting[i]) ready.push(i)
	const byKey = Array.from(items.keys()).sort((a, b) => keys[a] - keys[b])
	let cursor = 0
	const placed = new Uint8Array(n)
	const order = []
	while (order.length < n) {
		let i
		if (ready.size) i = ready.pop()
		else {
			while (placed[byKey[cursor]]) cursor++
			i = byKey[cursor]
		}
		if (placed[i]) continue
		placed[i] = 1
		order.push(i)
		for (const j of after[i]) if (--waiting[j] === 0 && !placed[j]) ready.push(j)
	}
	const layer = new Int32Array(n).fill(-1)
	for (const i of order) {
		let l = 0
		for (const j of near[i]) if (layer[j] >= l) l = layer[j] + 1
		layer[i] = l
	}

	// One block of paths for each layer and cell, so a zoomed-in view only fills what it shows.
	const blank = (l) => ({ layer: l, u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity, walls: new Map(), roofs: new Map(), glow: new Map(), stages: [], models: [], mask: null })
	const grow = (e, it) => {
		e.u0 = Math.min(e.u0, it.u0)
		e.u1 = Math.max(e.u1, it.u1)
		e.v0 = Math.min(e.v0, it.v0)
		e.v1 = Math.max(e.v1, it.v1)
	}
	const cells = new Map()
	for (const i of order) {
		const it = items[i]
		const k = layer[i] + ':' + Math.floor((it.u0 + it.u1) / 2 / BLOCK) + ',' + Math.floor((it.v0 + it.v1) / 2 / BLOCK)
		let e = cells.get(k)
		if (!e) cells.set(k, (e = blank(layer[i])))
		grow(e, it)
		if (it.model) {
			// A drawing's light goes on in stages, in the order it is painted: the lit shapes, then whatever is
			// painted in front of them, which keeps their light off it. Lit shapes that come after that (the roof
			// lights on a roof that hides a lit wall) start the next stage.
			let stage = null
			for (const op of it.model.ops) {
				const path = new Path2D()
				for (const p of op.polys) {
					path.moveTo(p[0], p[1])
					for (let i = 2; i < p.length; i += 2) path.lineTo(p[i], p[i + 1])
				}
				e.models.push({ ...op, path })
				if (op.fill && !op.alpha) (e.mask ||= new Path2D()).addPath(path)
				if (op.glow) {
					if (!stage || stage.cover) e.stages.push((stage = { glow: new Map(), cover: null }))
					pathIn(stage.glow, op.glow).addPath(path)
				} else if (stage && op.fill && !op.alpha) (stage.cover ||= new Path2D()).addPath(path)
			}
		}
		for (const p of it.pieces) {
			const st = p.style
			for (const r of p.rings) walls(r, p.bottom, p.upper, (lit) => pathIn(e.walls, lit ? st.lit : st.shade))
			if (it.glow) {
				const path = pathIn(e.glow, it.glow)
				for (const r of p.rings) {
					walls(r, p.bottom, p.upper, () => path)
					if (it.glow === GLOW.terminal) roof(path, r, p.roofAt)
				}
			}
			if (st.roof) {
				const path = pathIn(e.roofs, st)
				for (const r of p.rings) roof(path, r, p.roofAt)
			}
		}
	}
	// In painting order. Many small paths fill much faster than a few large ones, so there is no coarser version for
	// wide views.
	const blocks = [...cells.values()].sort((a, b) => a.layer - b.layer)
	return { blocks, shadows: [...shadowCells.values()], wideShadows: [...wideCells.values()] }
}

// Paints the buildings that reach into `view` (a rectangle in iso space), with the context set to iso space.
export function drawBuildings(c, entries, view, z) {
	const outlines = z > 0.9
	c.lineJoin = 'round'
	c.lineWidth = 0.7 / z
	for (const e of entries) {
		if (e.u1 < view.u0 || e.u0 > view.u1 || e.v1 < view.v0 || e.v0 > view.v1) continue
		for (const [colour, path] of e.walls) {
			c.fillStyle = colour
			c.fill(path)
		}
		for (const [style, path] of e.roofs) {
			c.fillStyle = style.roof
			c.fill(path)
			if (outlines || (style.always && z > 0.2)) {
				c.strokeStyle = style.edge
				c.stroke(path)
			}
		}
		if (e.models.length) {
			paintModels(c, e.models, z)
			c.lineWidth = 0.7 / z
		}
	}
}

// A landmark's fill as a canvas paint: a colour, or a blend between two points of the drawing ({ x0, y0, x1, y1,
// stops }, in iso space), made into a gradient the first time it is used.
function paintOf(c, fill) {
	if (typeof fill === 'string') return fill
	if (!fill.gradient) {
		fill.gradient = c.createLinearGradient(fill.x0, fill.y0, fill.x1, fill.y1)
		for (const [at, colour] of fill.stops) fill.gradient.addColorStop(at, colour)
	}
	return fill.gradient
}

// A landmark's shapes and lines, in the order it was drawn. Each fill is also traced in its own paint, a hair wide,
// so that the seams between neighbouring shapes do not let the ground show through.
function paintModels(c, ops, z) {
	for (const op of ops) {
		c.globalAlpha = op.alpha || 1
		if (op.fill) {
			const paint = paintOf(c, op.fill)
			c.fillStyle = paint
			c.fill(op.path)
			if (!op.alpha) {
				c.strokeStyle = paint
				c.lineWidth = 0.5 / z
				c.stroke(op.path)
			}
		} else {
			c.strokeStyle = op.stroke
			c.lineWidth = Math.max(op.width, 0.6 / z)
			c.stroke(op.path)
		}
	}
	c.globalAlpha = 1
}

// The night's light on the buildings, painted back to front over the street lighting with the context in iso space.
// The layer it is painted on is not dimmed and lies above the buildings, so with `cut` each block of buildings
// first cuts away the light behind it (the streets', and the windows' of the blocks behind), then adds its own.
export function lightBuildings(c, entries, view, night, cut) {
	c.fillStyle = '#000'
	for (const e of entries) {
		if (e.u1 < view.u0 || e.u0 > view.u1 || e.v1 < view.v0 || e.v0 > view.v1) continue
		if (cut) {
			c.globalCompositeOperation = 'destination-out'
			c.globalAlpha = 1
			for (const path of e.walls.values()) c.fill(path)
			for (const path of e.roofs.values()) c.fill(path)
			if (e.mask) c.fill(e.mask)
		}
		c.globalCompositeOperation = 'lighter'
		c.globalAlpha = night
		for (const [colour, path] of e.glow) {
			c.fillStyle = colour
			c.fill(path)
		}
		for (const stage of e.stages) {
			c.globalCompositeOperation = 'lighter'
			c.globalAlpha = night
			for (const [colour, path] of stage.glow) {
				c.fillStyle = colour
				c.fill(path)
			}
			if (stage.cover) {
				c.globalCompositeOperation = 'destination-out'
				c.globalAlpha = 1
				c.fillStyle = '#000'
				c.fill(stage.cover)
			}
		}
		c.fillStyle = '#000'
	}
	c.globalCompositeOperation = 'source-over'
	c.globalAlpha = 1
}
