// Turns the raw OpenStreetMap download (the files in .cache/osm/, from fetch-osm.mjs) into public/data/airport.json:
// everything projected to metres around the airport reference point, x east and y south, simplified and grouped
// into the layers app.js draws. Run: node scripts/build-map.mjs
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { file as demFile, mosaic } from './dem.mjs'
import { TERRAIN_LIFT, TILT, VIEWER } from '../public/iso.js'

const ORIGIN = { lat: 41.2481, lon: -8.6814 } // the airport's reference point
// The map: the airport in the north, Leixões and the sea in the west, Porto and the Douro in the south. It reaches
// a kilometre further west than the download, which is only sea.
const BBOX = { s: 41.13, w: -8.745, n: 41.275, e: -8.575 }
const rad = Math.PI / 180
const M_LAT = 111132.92 - 559.82 * Math.cos(2 * ORIGIN.lat * rad) + 1.175 * Math.cos(4 * ORIGIN.lat * rad)
const M_LON = 111412.84 * Math.cos(ORIGIN.lat * rad) - 93.5 * Math.cos(3 * ORIGIN.lat * rad)
const px = (lon) => (lon - ORIGIN.lon) * M_LON
const py = (lat) => -(lat - ORIGIN.lat) * M_LAT
const pt = (g) => [px(g.lon), py(g.lat)]
const bounds = { minX: px(BBOX.w), maxX: px(BBOX.e), minY: py(BBOX.n), maxY: py(BBOX.s) }

// The download comes in parts (see fetch-osm.mjs); an element that lies across two of them is taken once.
const els = []
let osmTimestamp = null
{
	const seen = new Set()
	const files = (await readdir('.cache/osm')).filter((f) => f.endsWith('.json')).sort()
	if (!files.length) throw new Error('nothing in .cache/osm/; run node scripts/fetch-osm.mjs first')
	for (const f of files) {
		const part = JSON.parse(await readFile(`.cache/osm/${f}`, 'utf8'))
		const stamp = part.osm3s?.timestamp_osm_base
		if (stamp && (!osmTimestamp || stamp < osmTimestamp)) osmTimestamp = stamp
		for (const el of part.elements) {
			const key = el.type[0] + el.id
			if (seen.has(key)) continue
			seen.add(key)
			els.push(el)
		}
	}
}

// ---- geometry helpers ----
const r1 = (n) => Math.round(n * 10) / 10
const flat = (pts) => pts.flatMap((p) => [r1(p[0]), r1(p[1])])
const same = (a, b) => Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01
const isClosed = (pts) => pts.length > 3 && same(pts[0], pts.at(-1))

function simplify(pts, tol) {
	if (pts.length < 3) return pts
	const keep = new Uint8Array(pts.length)
	keep[0] = keep[pts.length - 1] = 1
	const stack = [[0, pts.length - 1]]
	while (stack.length) {
		const [a, b] = stack.pop()
		const [ax, ay] = pts[a]
		const dx = pts[b][0] - ax
		const dy = pts[b][1] - ay
		const len = Math.hypot(dx, dy) || 1
		let worst = 0
		let at = -1
		for (let i = a + 1; i < b; i++) {
			const d = len === 1 && !dx && !dy ? Math.hypot(pts[i][0] - ax, pts[i][1] - ay) : Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len
			if (d > worst) {
				worst = d
				at = i
			}
		}
		if (worst > tol) {
			keep[at] = 1
			stack.push([a, at], [at, b])
		}
	}
	return pts.filter((_, i) => keep[i])
}

// Signed area in screen space (y down): positive means clockwise on screen.
function area(pts) {
	let s = 0
	for (let i = 0; i < pts.length - 1; i++) s += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1]
	return s / 2
}
// Outers one way round and holes the other, so a plain non-zero fill of a whole layer keeps the holes.
const wind = (pts, clockwise) => (area(pts) > 0 === clockwise ? pts : pts.slice().reverse())

function centroid(pts) {
	let x = 0
	let y = 0
	let a = 0
	for (let i = 0; i < pts.length - 1; i++) {
		const c = pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1]
		x += (pts[i][0] + pts[i + 1][0]) * c
		y += (pts[i][1] + pts[i + 1][1]) * c
		a += c
	}
	if (Math.abs(a) < 1e-6) return pts[0]
	return [x / (3 * a), y / (3 * a)]
}

function joinWays(ways) {
	const left = ways.map((w) => w.slice())
	const rings = []
	while (left.length) {
		let cur = left.pop()
		let grew = true
		while (!isClosed(cur) && grew) {
			grew = false
			for (let i = 0; i < left.length; i++) {
				const w = left[i]
				if (same(cur.at(-1), w[0])) cur = cur.concat(w.slice(1))
				else if (same(cur.at(-1), w.at(-1))) cur = cur.concat(w.slice(0, -1).reverse())
				else if (same(cur[0], w.at(-1))) cur = w.concat(cur.slice(1))
				else if (same(cur[0], w[0])) cur = w.slice().reverse().concat(cur.slice(1))
				else continue
				left.splice(i, 1)
				grew = true
				break
			}
		}
		rings.push(cur)
	}
	return rings
}

// Every area feature as { tags, rings: [outer..., holes...] } in projected metres.
function polygonsOf(el, tol) {
	const prep = (pts, clockwise) => {
		const s = simplify(pts, tol)
		return s.length >= 4 ? wind(s, clockwise) : null
	}
	if (el.type === 'way') {
		const pts = el.geometry.map(pt)
		if (!isClosed(pts)) return null
		const ring = prep(pts, true)
		return ring && [ring]
	}
	if (el.type === 'relation') {
		const outers = joinWays(el.members.filter((m) => m.type === 'way' && m.geometry && m.role !== 'inner').map((m) => m.geometry.map(pt)))
		const inners = joinWays(el.members.filter((m) => m.type === 'way' && m.geometry && m.role === 'inner').map((m) => m.geometry.map(pt)))
		const rings = [...outers.filter(isClosed).map((r) => prep(r, true)), ...inners.filter(isClosed).map((r) => prep(r, false))].filter(Boolean)
		return rings.length ? rings : null
	}
	return null
}
const ringArea = (rings) => Math.abs(area(rings[0]))
const inBox = (p, pad = 0) => p[0] > bounds.minX - pad && p[0] < bounds.maxX + pad && p[1] > bounds.minY - pad && p[1] < bounds.maxY + pad

// ---- layers ----
const out = {
	osmTimestamp,
	origin: ORIGIN,
	metres: { lat: M_LAT, lon: M_LON },
	bounds: Object.fromEntries(Object.entries(bounds).map(([k, v]) => [k, Math.round(v)])),
	water: [],
	sand: [], // beaches
	quay: [], // piers and breakwaters mapped as areas
	quayLines: [], // and those mapped as lines: { w: width in metres, p: points }
	field: [], // farmland and meadows
	green: [],
	park: [], // parks and gardens: drawn as the other green, and planted with trees by public/trees.js
	wood: [],
	scrub: [],
	pitch: [],
	paths: [], // the footpaths in the parks, gardens and woods
	trees: [], // for each mapped tree: x, y (whole metres) and its kind, as public/trees.js numbers them
	airfield: [],
	apron: [],
	works: [],
	paintWhite: [],
	paintYellow: [],
	buildings: [], // each one [height in metres, outer ring, ...more rings]
	terminals: [],
	hangars: [],
	tower: null,
	roads: [[], [], [], []], // motorway, main, street, service
	// For the cars (public/cars.js): three numbers for each road of the first three classes, in the same order.
	// 1 if it is one-way (the way its points run), its lanes, and its speed limit in km/h (0 if not mapped).
	roadInfo: [[], [], []],
	rail: [],
	railTunnel: [], // the places in `rail` of the tracks that run in a tunnel
	metro: [], // Metro do Porto: light rail, on the surface outside the city centre
	metroTunnel: [],
	tram: [], // the old trams' tracks
	// The bridges and viaducts that stand clear of the ground, each a line of points `p` with the deck's height above
	// the sea at each (`z`, in decimetres), its name `n` if it has one, and its class `c`: 0 to 3 a road of that
	// class, 4 the railway, 5 the Metro, 6 a railway no longer used. public/bridges.js draws them.
	bridges: [],
	// The roads and tracks that run on those bridges, so that they are not drawn on the ground under them and what
	// runs on them is drawn up on the deck: the class `c` as above, the way's place `i` in its list, and the deck's
	// heights at its points.
	decks: [],
	metroStations: [],
	railStations: [],
	runways: [],
	thresholds: [],
	taxiways: [],
	taxiLabels: [],
	holds: [],
	jetBridges: [],
	stands: [],
	standLines: [],
	gates: [],
	helipads: [],
	windsocks: [],
	lights: { taxi: [], edge: [], rwy: [], approach: [], papi: [] },
	labels: [],
}

const GREEN = new Set(['grass', 'cemetery', 'recreation_ground', 'allotments', 'village_green', 'greenfield', 'golf_course', 'grassland'])
// The fields round the airport and Maia: paler than the parks, or the north of the map would be all one green.
const FIELD = new Set(['farmland', 'meadow', 'vineyard', 'orchard'])
const PARK = new Set(['park', 'garden'])
const WOOD = new Set(['wood', 'forest'])
// Ways people walk on that are not the pavement beside a street: of these, the ones in a park are kept.
const WALK = new Set(['footway', 'path', 'pedestrian', 'steps'])
const BESIDE_STREET = /sidewalk|crossing|traffic_island|link|access_aisle/
const walks = []
// Whether a station or a stop is one of Metro do Porto's.
const isMetro = (t) => t.station === 'subway' || t.station === 'light_rail' || /Metro do Porto/i.test(`${t.network || ''} ${t.operator || ''}`)
// A tree's kind from its tags: 0 broadleaved (and unknown), 1 pine, 2 cypress, 3 palm.
function treeKind(t) {
	const name = `${t.genus || ''} ${t.species || ''} ${t.taxon || ''}`
	if (t.leaf_type === 'palm' || /Arecaceae|Phoenix|Washingtonia|Trachycarpus|Syagrus/i.test(name)) return 3
	if (/Cupressus|Thuja|Juniperus/i.test(name)) return 2
	if (t.leaf_type === 'needleleaved' || /Pinus|Cedrus|Araucaria|Casuarina/i.test(name)) return 1
	return 0
}
const TREE_ROW_STEP = 9 // metres between the trees of a mapped row
const ROAD = { motorway: 0, trunk: 0, motorway_link: 0, trunk_link: 0, primary: 1, secondary: 1, primary_link: 1, tertiary: 2, residential: 3, unclassified: 3, service: 3 }
const carries = (t) => t.highway in ROAD && ROAD[t.highway] < 3 && !t.tunnel && t.area !== 'yes'
// How many of the roads that carry cars use each node: two or more is a place where roads meet.
const meetings = new Map()
for (const el of els) {
	if (el.type !== 'way' || !el.tags || !carries(el.tags)) continue
	// A way that closes on itself (a roundabout) names its first node twice.
	for (const id of new Set(el.nodes)) meetings.set(id, (meetings.get(id) || 0) + 1)
}

// A building's height in metres from its tags, or null. `height` may carry a unit ("12 m"), which parseFloat drops.
function tagHeight(t) {
	const h = parseFloat(t.height)
	if (h > 0) return h
	const levels = parseFloat(t['building:levels'])
	return levels > 0 ? levels * 3.2 : null
}
// Heights for untagged buildings, from the average of the tagged ones of each type around the airport. Without
// them an untagged apartment block would stand at half the height of the tagged block next door.
const TYPE_HEIGHT = { apartments: 16, residential: 15, house: 6.5, detached: 6.5, semidetached_house: 6.5, terrace: 6.5, garage: 4, garages: 4, shed: 3.5, roof: 5, carport: 3.5, hut: 3 }

// ---- the sea and the mouth of the Douro: the coastline closed round the edge of the map ----
// A coastline runs with the land on its left and the water on its right. Each stretch of it comes onto the map
// at one edge and leaves at another; the water is closed by going on clockwise round the map from where a stretch
// leaves to where the next one comes in, well outside the map's edge.
{
	const coast = joinWays(els.filter((e) => e.type === 'way' && e.tags?.natural === 'coastline').map((e) => e.geometry.map(pt)))
	const far = 4000
	const B = { x0: bounds.minX - far, x1: bounds.maxX + far, y0: bounds.minY - far, y1: bounds.maxY + far }
	const W = B.x1 - B.x0
	const H = B.y1 - B.y0
	const round = 2 * (W + H)
	// An end of a stretch, carried straight out through the edge it is nearest to.
	const push = (p) => {
		const d = [p[1] - bounds.minY, bounds.maxX - p[0], bounds.maxY - p[1], p[0] - bounds.minX]
		const k = d.indexOf(Math.min(...d))
		return k === 0 ? [p[0], B.y0] : k === 1 ? [B.x1, p[1]] : k === 2 ? [p[0], B.y1] : [B.x0, p[1]]
	}
	// How far clockwise round the outer box a point on it is, from its north-west corner.
	const turn = (p) => (p[1] === B.y0 ? p[0] - B.x0 : p[0] === B.x1 ? W + p[1] - B.y0 : p[1] === B.y1 ? W + H + B.x1 - p[0] : 2 * W + H + B.y1 - p[1])
	const corners = [[B.x1, B.y0, W], [B.x1, B.y1, W + H], [B.x0, B.y1, 2 * W + H], [B.x0, B.y0, 0]]
	const open = coast.filter((l) => l.length > 1 && !isClosed(l)).map((l) => {
		const line = [push(l[0]), ...l, push(l.at(-1))]
		return { line, from: turn(line[0]), to: turn(line.at(-1)), used: false }
	})
	const ahead = (from, to) => (to - from + round) % round
	for (const first of open) {
		if (first.used) continue
		const ring = []
		for (let cur = first; ; ) {
			cur.used = true
			ring.push(...cur.line)
			const next = open.reduce((best, o) => (ahead(cur.to, o.from) < ahead(cur.to, best.from) ? o : best))
			const reach = ahead(cur.to, next.from)
			ring.push(...corners.filter((c) => ahead(cur.to, c[2]) < reach).sort((a, b) => ahead(cur.to, a[2]) - ahead(cur.to, b[2])).map((c) => [c[0], c[1]]))
			if (next === first || next.used) break
			cur = next
		}
		ring.push(ring[0])
		out.water.push([flat(wind(simplify(ring, 2), true))])
	}
	console.log(`coast: ${open.length} stretches of coastline, ${coast.length - open.length} islands left out`)
}

// ---- the Douro above its mouth, the Leça and the ponds: mapped as areas of water ----
for (const el of els) {
	if (el.tags?.natural !== 'water' || el.type === 'node') continue
	const rings = polygonsOf(el, 1.5)
	if (rings && ringArea(rings) > 60 && rings[0].some((p) => inBox(p))) out.water.push(rings.map(flat))
}

// ---- terrain: the elevation on a regular grid in the map's metres ----
// From the terrain tiles fetch-dem.mjs downloads. The grid reaches a few cells past the map so the edge of the slab
// can be sampled; the sea, the river and anything below sea level count as 0. The raw data has buildings and trees in it,
// which would make roads ripple, so it is smoothed with a Gaussian of a little over one cell.
let groundAt
{
	const CELL = 40
	const MARGIN = 5
	let sample
	try {
		sample = mosaic((x, y) => readFileSync(demFile(x, y)))
	} catch (e) {
		throw new Error(`terrain tiles missing or unreadable (${e.message}); run node scripts/fetch-dem.mjs first`)
	}
	const x0 = Math.floor(bounds.minX / CELL) * CELL - MARGIN * CELL
	const y0 = Math.floor(bounds.minY / CELL) * CELL - MARGIN * CELL
	const cols = Math.ceil((bounds.maxX - x0) / CELL) + MARGIN + 1
	const rows = Math.ceil((bounds.maxY - y0) / CELL) + MARGIN + 1
	let e = new Float64Array(cols * rows)
	for (let j = 0; j < rows; j++) {
		for (let i = 0; i < cols; i++) e[j * cols + i] = Math.max(0, sample(ORIGIN.lon + (x0 + i * CELL) / M_LON, ORIGIN.lat - (y0 + j * CELL) / M_LAT))
	}
	const SIGMA = 1.25
	const kernel = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((k) => Math.exp((-k * k) / (2 * SIGMA * SIGMA)))
	const sum = kernel.reduce((a, b) => a + b)
	const blur = (src, dx, dy) => {
		const out = new Float64Array(src.length)
		for (let j = 0; j < rows; j++) {
			for (let i = 0; i < cols; i++) {
				let v = 0
				for (let k = -4; k <= 4; k++) {
					const a = Math.min(cols - 1, Math.max(0, i + k * dx))
					const b = Math.min(rows - 1, Math.max(0, j + k * dy))
					v += src[b * cols + a] * kernel[k + 4]
				}
				out[j * cols + i] = v / sum
			}
		}
		return out
	}
	e = blur(blur(e, 1, 0), 0, 1)
	// The smoothing spreads the banks out over the water, which would stand the Douro a few metres up its own
	// gorge. The sea and the wide water of the river lie at sea level: every point of the grid on them is put back
	// to 0, and the banks are held to a slope the view can show.
	{
		const wet = new Uint8Array(cols * rows)
		for (const rings of out.water) {
			const r = rings[0]
			let ax = Infinity
			let ay = Infinity
			let bx = -Infinity
			let by = -Infinity
			for (let k = 0; k < r.length; k += 2) {
				ax = Math.min(ax, r[k])
				bx = Math.max(bx, r[k])
				ay = Math.min(ay, r[k + 1])
				by = Math.max(by, r[k + 1])
			}
			// Ponds and streams on the hills keep the ground's level.
			if ((bx - ax) * (by - ay) < 250000) continue
			for (let j = Math.max(0, Math.ceil((ay - y0) / CELL)); j <= Math.min(rows - 1, Math.floor((by - y0) / CELL)); j++) {
				const y = y0 + j * CELL
				// Where this row of the grid crosses the rings' edges: between each pair of crossings is water.
				const xs = []
				for (const ring of rings) {
					for (let k = 0; k + 3 < ring.length; k += 2) {
						if (ring[k + 1] > y !== ring[k + 3] > y) xs.push(ring[k] + ((ring[k + 2] - ring[k]) * (y - ring[k + 1])) / (ring[k + 3] - ring[k + 1]))
					}
				}
				xs.sort((p, q) => p - q)
				for (let k = 0; k + 1 < xs.length; k += 2) {
					for (let i = Math.max(0, Math.ceil((xs[k] - x0) / CELL)); i <= Math.min(cols - 1, Math.floor((xs[k + 1] - x0) / CELL)); i++) wet[j * cols + i] = 1
				}
			}
		}
		// How far each point is from the water, in cells (a chamfer distance, swept down and back up the grid).
		const d = Float32Array.from(wet, (w) => (w ? 0 : Infinity))
		const relax = (i, j, di, dj, step) => {
			const a = i + di
			const b = j + dj
			if (a >= 0 && a < cols && b >= 0 && b < rows && d[b * cols + a] + step < d[j * cols + i]) d[j * cols + i] = d[b * cols + a] + step
		}
		for (let j = 0; j < rows; j++) {
			for (let i = 0; i < cols; i++) {
				relax(i, j, -1, 0, 1)
				relax(i, j, 0, -1, 1)
				relax(i, j, -1, -1, Math.SQRT2)
				relax(i, j, 1, -1, Math.SQRT2)
			}
		}
		for (let j = rows - 1; j >= 0; j--) {
			for (let i = cols - 1; i >= 0; i--) {
				relax(i, j, 1, 0, 1)
				relax(i, j, 0, 1, 1)
				relax(i, j, 1, 1, Math.SQRT2)
				relax(i, j, -1, 1, Math.SQRT2)
			}
		}
		// The banks rise from the water no faster than the view can show without folding (see below).
		const RISE = 0.36 * CELL
		for (let k = 0; k < e.length; k++) e[k] = Math.min(e[k], d[k] * RISE)
	}
	out.terrain = { x0, y0, cell: CELL, cols, rows, dm: Array.from(e, (v) => Math.round(v * 10)) }
	const at = (x, y) => {
		const fx = Math.min(cols - 1.001, Math.max(0, (x - x0) / CELL))
		const fy = Math.min(rows - 1.001, Math.max(0, (y - y0) / CELL))
		const i = Math.floor(fx)
		const j = Math.floor(fy)
		const g = (a, b) => e[b * cols + a]
		return (g(i, j) * (1 - fx + i) + g(i + 1, j) * (fx - i)) * (1 - fy + j) + (g(i, j + 1) * (1 - fx + i) + g(i + 1, j + 1) * (fx - i)) * (fy - j)
	}
	// Where a slope rises towards the viewer faster than the view's tilt can show, the lifted ground would fold over
	// itself. The steepest such slope, as a share of the one that would fold:
	let fold = 0
	for (let j = 0; j + 1 < rows; j++) {
		for (let i = 0; i + 1 < cols; i++) {
			const dx = (e[j * cols + i + 1] - e[j * cols + i]) / CELL
			const dy = (e[(j + 1) * cols + i] - e[j * cols + i]) / CELL
			fold = Math.max(fold, ((dx * VIEWER[0] + dy * VIEWER[1]) * TERRAIN_LIFT) / TILT)
		}
	}
	groundAt = at
	console.log(`terrain: ${cols}x${rows} cells of ${CELL} m, ${e.reduce((a, b) => Math.min(a, b)).toFixed(1)} to ${e.reduce((a, b) => Math.max(a, b)).toFixed(1)} m; steepest fold ${(fold * 100).toFixed(0)}% of folding`)
}



// ---- bridges and viaducts ----
// A bridge is mapped as a way like any other, so its road would be drawn down in the valley it crosses. The ways
// with a bridge tag are joined end to end into whole bridges, and a bridge whose deck (a straight grade between the
// ground at its two ends) stands well clear of the ground under it is a deck: `deckOf` then holds, for each of its
// ways, the deck's height above the sea at each of the way's points.
const RAILS = new Set(['rail', 'subway', 'light_rail'])
const dm = (list) => list.map((v) => Math.round(v * 10))
const deckOf = new Map() // way id → heights
{
	const group = (t) => (t.highway in ROAD ? 'road' : RAILS.has(t.railway) ? t.railway === 'rail' ? 'rail' : 'metro' : /^(disused|abandoned)$/.test(t.railway) ? 'old' : null)
	const spans = els.filter((el) => el.type === 'way' && el.tags?.bridge && el.tags.bridge !== 'no' && !el.tags.tunnel && group(el.tags) && el.nodes?.length > 1)
	const atNode = new Map()
	for (const w of spans) {
		for (const n of [w.nodes[0], w.nodes.at(-1)]) {
			if (!atNode.has(n)) atNode.set(n, [])
			atNode.get(n).push(w)
		}
	}
	const used = new Set()
	const heading = (w, fromEnd) => {
		const g = w.geometry.map(pt)
		const [a, b] = fromEnd ? [g.at(-2), g.at(-1)] : [g[1], g[0]]
		const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
		return [(b[0] - a[0]) / l, (b[1] - a[1]) / l] // the way it runs on leaving by that end
	}
	// A chain of [way, reversed] grown from one way at both ends, each time with the way that carries straight on.
	const chains = []
	for (const first of spans) {
		if (used.has(first.id)) continue
		used.add(first.id)
		const chain = [[first, false]]
		for (const front of [false, true]) {
			for (;;) {
				const [w, rev] = front ? chain[0] : chain.at(-1)
				const leavesByLast = front ? rev : !rev
				const node = leavesByLast ? w.nodes.at(-1) : w.nodes[0]
				const out = heading(w, leavesByLast)
				let best = null
				for (const o of atNode.get(node) || []) {
					if (used.has(o.id) || group(o.tags) !== group(w.tags)) continue
					const entersByFirst = o.nodes[0] === node
					const back = heading(o, !entersByFirst) // leaving `o` by the end at the joint points back along `out`
					const cos = -(back[0] * out[0] + back[1] * out[1])
					if (cos > 0.7 && (!best || cos > best.cos)) best = { o, cos, entersByFirst }
				}
				if (!best) break
				used.add(best.o.id)
				// Appended, a way is run from the joint onwards; prepended, towards it.
				if (front) chain.unshift([best.o, best.entersByFirst])
				else chain.push([best.o, !best.entersByFirst])
			}
		}
		const pts = []
		for (const [w, rev] of chain) {
			const g = w.geometry.map(pt)
			const ids = w.nodes.slice()
			if (rev) {
				g.reverse()
				ids.reverse()
			}
			g.forEach((p, k) => {
				if (pts.length && k === 0) return
				pts.push({ p, id: ids[k] })
			})
		}
		let len = 0
		const cum = pts.map((q, k) => (len += k ? Math.hypot(q.p[0] - pts[k - 1].p[0], q.p[1] - pts[k - 1].p[1]) : 0))
		chains.push({ chain, pts, cum, len })
	}
	const outlines = els.filter((e) => e.type === 'way' && e.tags?.man_made === 'bridge' && e.tags.name && e.geometry).map((e) => ({ name: e.tags.name, ring: e.geometry.map(pt) }))
	const holds = (r, [x, y]) => {
		let hit = false
		for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit
		return hit
	}
	const nodeZ = new Map()
	const MIN_CLEAR = 6 // metres between the deck and the ground under it, somewhere along it
	let made = 0
	for (const { chain, pts, cum, len } of chains.sort((a, b) => b.len - a.len)) {
		if (len < 40) continue
		const z0 = nodeZ.get(pts[0].id) ?? groundAt(...pts[0].p)
		const z1 = nodeZ.get(pts.at(-1).id) ?? groundAt(...pts.at(-1).p)
		const z = pts.map((_, k) => z0 + ((z1 - z0) * cum[k]) / len)
		// Sampled every 10 m: a bridge over a narrow river may have no point of its own over the water.
		let clear = 0
		for (let k = 1; k < pts.length; k++) {
			const n = Math.ceil((cum[k] - cum[k - 1]) / 10)
			for (let j = 0; j <= n; j++) {
				const f = j / n
				const x = pts[k - 1].p[0] + (pts[k].p[0] - pts[k - 1].p[0]) * f
				const y = pts[k - 1].p[1] + (pts[k].p[1] - pts[k - 1].p[1]) * f
				clear = Math.max(clear, z[k - 1] + (z[k] - z[k - 1]) * f - groundAt(x, y))
			}
		}
		if (clear < MIN_CLEAR) continue
		made++
		pts.forEach((q, k) => nodeZ.set(q.id, z[k]))
		// Its name: from its own tags, or from the outline of a bridge (`man_made=bridge`) it lies in.
		const spot = (f) => {
			let k = 1
			while (k < pts.length - 1 && cum[k] < f * len) k++
			const t = (f * len - cum[k - 1]) / (cum[k] - cum[k - 1] || 1)
			return [pts[k - 1].p[0] + (pts[k].p[0] - pts[k - 1].p[0]) * t, pts[k - 1].p[1] + (pts[k].p[1] - pts[k - 1].p[1]) * t]
		}
		const name = chain.map(([w]) => w.tags['bridge:name'] || (/^(Ponte|Viaduto)\b/.test(w.tags.name || '') ? w.tags.name : '')).find(Boolean) || [0.5, 0.35, 0.65].map((f) => outlines.find((o) => holds(o.ring, spot(f)))?.name).find(Boolean) || ''
		for (const [w] of chain) deckOf.set(w.id, w.nodes.map((id) => nodeZ.get(id)))
		if (!pts.some((q) => inBox(q.p))) continue
		const t = chain[0][0].tags
		out.bridges.push({ c: group(t) === 'road' ? ROAD[t.highway] : group(t) === 'rail' ? 4 : group(t) === 'metro' ? 5 : 6, n: name, p: flat(pts.map((q) => q.p)), z: dm(z) })
	}
	console.log(`decks: ${made} of ${chains.length} bridges stand clear of the ground`)
}

let aerodrome = null
const taxiSegs = []

for (const el of els) {
	const t = el.tags || {}
	const aero = t.aeroway

	if (el.type === 'node') {
		const p = pt(el)
		if (aero === 'navigationaid') {
			const kind = t.navigationaid
			const dir = t['light:direction'] ? +t['light:direction'] : null
			if (kind === 'txc' || kind === 'txe') out.lights.taxi.push(r1(p[0]), r1(p[1]), kind === 'txe' ? 1 : 0)
			else if (kind === 'rwe') out.lights.edge.push(r1(p[0]), r1(p[1]))
			else if (kind === 'tdz') out.lights.rwy.push(r1(p[0]), r1(p[1]))
			else if (kind === 'als') out.lights.approach.push(r1(p[0]), r1(p[1]), dir ?? -1)
			else if (kind === 'papi') out.lights.papi.push(r1(p[0]), r1(p[1]))
		} else if (aero === 'parking_position' && t.ref) out.stands.push({ x: r1(p[0]), y: r1(p[1]), ref: t.ref })
		else if (aero === 'gate' && t.ref) out.gates.push({ x: r1(p[0]), y: r1(p[1]), ref: t.ref })
		else if (aero === 'windsock') out.windsocks.push([r1(p[0]), r1(p[1])])
		else if (t.natural === 'tree' && inBox(p)) out.trees.push(Math.round(p[0]), Math.round(p[1]), treeKind(t))
		else if ((t.railway === 'station' || t.railway === 'halt' || t.railway === 'tram_stop') && inBox(p)) {
			const station = { x: r1(p[0]), y: r1(p[1]), name: t.name }
			if (isMetro(t)) out.metroStations.push(station)
			else if (t.railway !== 'tram_stop') {
				// A halt is a station without points or signals of its own: public/stations.js draws it with shelters
				// in place of canopies.
				if (t.station === 'funicular') continue
				if (t.railway === 'halt') station.halt = 1
				out.railStations.push(station)
			}
		}
		continue
	}

	// ---- airport ----
	if (aero === 'aerodrome') {
		const rings = polygonsOf(el, 1)
		if (rings) {
			out.airfield.push(rings.map(flat))
			if (t.iata === 'OPO' || !aerodrome || ringArea(rings) > ringArea(aerodrome)) aerodrome = rings
		}
		continue
	}
	if (aero === 'runway') {
		const pts = el.geometry.map(pt)
		const line = { w: +t.width || 45, p: flat(pts) }
		if (t.runway === 'displaced_threshold') out.thresholds.push(line)
		else out.runways.push(line)
		continue
	}
	if (aero === 'taxiway') {
		const pts = simplify(el.geometry.map(pt), 0.3)
		out.taxiways.push({ ref: t.ref || '', p: flat(pts) })
		if (t.ref) taxiSegs.push({ ref: t.ref, pts })
		continue
	}
	if (aero === 'apron' || (aero === 'construction' && t.construction === 'apron')) {
		const rings = polygonsOf(el, 0.5)
		if (!rings) continue
		;(aero === 'apron' ? out.apron : out.works).push(rings.map(flat))
		if (t.name && aero === 'apron') {
			const c = centroid(rings[0])
			out.labels.push({ x: r1(c[0]), y: r1(c[1]), text: t.name, kind: 'apron' })
		}
		continue
	}
	if (aero === 'construction') {
		out.taxiways.push({ ref: '', works: 1, p: flat(simplify(el.geometry.map(pt), 0.3)) })
		continue
	}
	if (aero === 'aerodrome_marking') {
		const rings = polygonsOf(el, 0.15)
		if (rings) (t.colour === 'yellow' ? out.paintYellow : out.paintWhite).push(rings.map(flat))
		continue
	}
	if (aero === 'holding_position') {
		out.holds.push({ type: t['holding_position:type'] || '', p: flat(el.geometry.map(pt)) })
		continue
	}
	if (aero === 'jet_bridge') {
		out.jetBridges.push(flat(el.geometry.map(pt)))
		continue
	}
	if (aero === 'parking_position') {
		const pts = el.geometry.map(pt)
		out.standLines.push(flat(pts))
		// A stand drawn as its lead-in line is labelled where the nose wheel stops: the end nearer a terminal is not
		// known here, so the label sits at the line's middle.
		if (t.ref) out.stands.push({ x: r1((pts[0][0] + pts.at(-1)[0]) / 2), y: r1((pts[0][1] + pts.at(-1)[1]) / 2), ref: t.ref })
		continue
	}
	if (aero === 'helipad') {
		const pts = el.geometry.map(pt)
		const c = isClosed(pts) ? centroid(pts) : pts[0]
		out.helipads.push([r1(c[0]), r1(c[1])])
		continue
	}
	if (aero === 'terminal' || aero === 'hangar' || aero === 'tower') {
		const rings = polygonsOf(el, 0.4)
		if (!rings) continue
		const c = centroid(rings[0])
		let h
		if (aero === 'tower') {
			h = tagHeight(t) || 40
			out.tower = { x: r1(c[0]), y: r1(c[1]), h, rings: rings.map(flat) }
		} else if (aero === 'hangar') {
			// No hangar here has a mapped height: the big maintenance hangars stand about 22 m, small ones lower.
			h = tagHeight(t) || r1(18 + 4 * Math.min(1, Math.max(0, (ringArea(rings) - 1500) / 8000)))
			out.hangars.push({ h, rings: rings.map(flat) })
		} else {
			// Terminal 1 is mapped as three levels, but its roof stands near 15 m. Sites still being built stay low.
			const works = t.building === 'construction'
			h = works ? 6 : Math.max(tagHeight(t) || 0, 15)
			out.terminals.push({ works: works ? 1 : 0, h, rings: rings.map(flat) })
		}
		if (t.name) out.labels.push({ x: r1(c[0]), y: r1(c[1]), h, text: t.name, kind: aero === 'terminal' ? 'terminal' : 'building' })
		continue
	}

	// ---- city ----
	// Most Metro stations are mapped as the outline of the station under the ground, a few as a node, and a few as
	// the building over them, which is then drawn like any other.
	if (t.railway === 'station' && el.type === 'way') {
		const c = centroid(el.geometry.map(pt))
		if (inBox(c)) (isMetro(t) ? out.metroStations : out.railStations).push({ x: r1(c[0]), y: r1(c[1]), name: t.name })
		if (!t.building) continue
	}
	// Oil tanks and silos are mapped as what they are, not as buildings, but stand like them.
	const tank = (t.man_made === 'storage_tank' || t.man_made === 'silo') && !t.building
	if (t.building || tank) {
		const rings = polygonsOf(el, tank ? 0.6 : 1.2)
		if (!rings) continue
		const c = centroid(rings[0])
		if (!inBox(c)) continue
		const a = ringArea(rings)
		const nearAirport = Math.hypot(c[0], c[1]) < 2600
		if (a < (nearAirport ? 25 : 70)) continue
		const h = r1(tagHeight(t) || (tank ? (t.man_made === 'silo' ? 30 : 14) : TYPE_HEIGHT[t.building] || (a > 2500 ? 12 : 8)))
		out.buildings.push([h, ...rings.map(flat)])
		if (t.name && nearAirport && a > 3000 && /cargo|carga|hangar|TAP|FedEx|UPS|DHL|Portway|Groundforce/i.test(t.name)) out.labels.push({ x: r1(c[0]), y: r1(c[1]), h, text: t.name, kind: 'building' })
		continue
	}
	if (t.highway) {
		if (WALK.has(t.highway) && !t.tunnel && t.area !== 'yes' && !BESIDE_STREET.test(t.footway || '')) walks.push(simplify(el.geometry.map(pt), 0.8))
		if (t.tunnel || t.area === 'yes' || !(t.highway in ROAD)) continue
		if (t.highway === 'service' && (t.service === 'parking_aisle' || t.service === 'driveway')) continue
		const cls = ROAD[t.highway]
		// A way on a bridge keeps all its points, each with the deck's height there.
		const deck = deckOf.get(el.id)
		if (cls === 3) {
			const pts = deck ? el.geometry.map(pt) : simplify(el.geometry.map(pt), 1)
			if (!pts.some((p) => inBox(p))) continue
			if (deck) out.decks.push({ c: cls, i: out.roads[cls].length, z: dm(deck) })
			out.roads[cls].push(flat(pts))
			continue
		}
		// The roads that carry cars are cut where they meet each other, so that a car at the end of one finds the
		// next. Motorways and roundabouts are one-way unless mapped otherwise; `oneway=-1` runs against the points.
		const back = t.oneway === '-1' || t.oneway === 'reverse'
		const oneway = back || t.oneway === 'yes' || t.oneway === '1' || (t.oneway !== 'no' && (t.highway === 'motorway' || t.highway === 'motorway_link' || t.junction === 'roundabout'))
		const lanes = Math.min(8, Math.max(0, parseInt(t.lanes) || 0))
		const limit = Math.min(130, Math.max(0, parseInt(t.maxspeed) || 0))
		let from = 0
		for (let i = 1; i < el.nodes.length; i++) {
			if (i < el.nodes.length - 1 && meetings.get(el.nodes[i]) < 2) continue
			let pts = el.geometry.slice(from, i + 1).map(pt)
			let z = deck?.slice(from, i + 1)
			if (!deck) pts = simplify(pts, 1)
			from = i
			if (!pts.some((p) => inBox(p))) continue
			if (back) {
				pts = pts.reverse()
				z?.reverse()
			}
			if (z) out.decks.push({ c: cls, i: out.roads[cls].length, z: dm(z) })
			out.roads[cls].push(flat(pts))
			out.roadInfo[cls].push(oneway ? 1 : 0, lanes, limit)
		}
		continue
	}
	if (RAILS.has(t.railway) || t.railway === 'tram') {
		// Sidings and depots are left out; the tracks in tunnels are kept and marked, so that the lines are whole
		// and a train can run through out of sight.
		if (/^(yard|siding|spur)$/.test(t.service || '')) continue
		const deck = deckOf.get(el.id)
		const pts = deck ? el.geometry.map(pt) : simplify(el.geometry.map(pt), 1)
		if (!pts.some((p) => inBox(p, 300))) continue
		if (t.railway === 'tram') {
			if (!t.tunnel) out.tram.push(flat(pts))
			continue
		}
		const metro = t.railway !== 'rail'
		const list = metro ? out.metro : out.rail
		const under = t.tunnel && t.tunnel !== 'no'
		if (under) (metro ? out.metroTunnel : out.railTunnel).push(list.length)
		else if (deck) out.decks.push({ c: metro ? 5 : 4, i: list.length, z: dm(deck) })
		list.push(flat(pts))
		continue
	}
	if (t.man_made === 'pier' || t.man_made === 'breakwater' || t.man_made === 'groyne') {
		const pts = el.geometry.map(pt)
		if (isClosed(pts)) {
			const rings = polygonsOf(el, 0.8)
			if (rings && rings[0].some((p) => inBox(p))) out.quay.push(rings.map(flat))
		} else if (pts.some((p) => inBox(p))) out.quayLines.push({ w: +t.width || (t.man_made === 'breakwater' ? 9 : t.man_made === 'pier' ? 5 : 4), p: flat(simplify(pts, 0.8)) })
		continue
	}
	if (t.natural === 'coastline') continue
	if (t.natural === 'tree_row') {
		// A row of trees is mapped as a line: one tree at every so many metres along it.
		const pts = el.geometry.map(pt)
		let left = TREE_ROW_STEP / 2
		for (let i = 1; i < pts.length; i++) {
			const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
			for (; left < len; left += TREE_ROW_STEP) {
				const p = [pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * left) / len, pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * left) / len]
				if (inBox(p)) out.trees.push(Math.round(p[0]), Math.round(p[1]), treeKind(t))
			}
			left -= len
		}
		continue
	}
	if (t.natural === 'water') continue // taken before the terrain was made
	const kind = t.natural === 'beach' || t.natural === 'sand' ? 'sand' : t.leisure === 'pitch' ? 'pitch' : WOOD.has(t.natural) || WOOD.has(t.landuse) ? 'wood' : t.natural === 'scrub' ? 'scrub' : PARK.has(t.leisure) ? 'park' : FIELD.has(t.landuse) ? 'field' : GREEN.has(t.landuse) || GREEN.has(t.leisure) || GREEN.has(t.natural) ? 'green' : null
	if (kind) {
		const rings = polygonsOf(el, kind === 'pitch' ? 0.5 : 1.5)
		if (rings && ringArea(rings) > (kind === 'field' ? 400 : kind === 'green' || kind === 'park' ? 150 : 60) && rings[0].some((p) => inBox(p))) out[kind].push(rings.map(flat))
	}
}

// ---- the footpaths in the parks, gardens and woods: those whose middle lies in one ----
{
	const boxes = [...out.park, ...out.wood].map((rings) => {
		const r = rings[0]
		let x0 = Infinity
		let y0 = Infinity
		let x1 = -Infinity
		let y1 = -Infinity
		for (let i = 0; i < r.length; i += 2) {
			x0 = Math.min(x0, r[i])
			x1 = Math.max(x1, r[i])
			y0 = Math.min(y0, r[i + 1])
			y1 = Math.max(y1, r[i + 1])
		}
		return { r, x0, y0, x1, y1 }
	})
	const inRing = (r, x, y) => {
		let hit = false
		for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
			if (r[i + 1] > y !== r[j + 1] > y && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) hit = !hit
		}
		return hit
	}
	for (const pts of walks) {
		if (pts.length < 2) continue
		const a = pts[(pts.length - 1) >> 1]
		const b = pts[pts.length >> 1]
		const x = (a[0] + b[0]) / 2
		const y = (a[1] + b[1]) / 2
		if (boxes.some((g) => x > g.x0 && x < g.x1 && y > g.y0 && y < g.y1 && inRing(g.r, x, y))) out.paths.push(flat(pts))
	}
}

// ---- runway geometry for the drawn markings and the status logic ----
{
	const ends = out.runways.flatMap((r) => [
		[r.p[0], r.p[1]],
		[r.p.at(-2), r.p.at(-1)],
	])
	const south = ends.reduce((a, b) => (b[1] > a[1] ? b : a))
	const north = ends.reduce((a, b) => (b[1] < a[1] ? b : a))
	// True bearing from the southern end to the northern one. The runway's two names come from its `ref` ("17/35"),
	// the one flown towards the north first; without a `ref` they are worked out from the bearing.
	const bearing = (Math.atan2(north[0] - south[0], -(north[1] - south[1])) / rad + 360) % 360
	const tagged = els.find((e) => e.tags?.aeroway === 'runway' && /^\d\d[LRC]?\/\d\d[LRC]?$/.test(e.tags.ref || ''))?.tags.ref.split('/')
	const number = (deg) => String(((Math.round(deg / 10) + 35) % 36) + 1).padStart(2, '0')
	const off = (name) => Math.abs(((parseInt(name) * 10 - bearing + 540) % 360) - 180)
	const names = tagged ? tagged.sort((p, q) => off(p) - off(q)) : [number(bearing), number(bearing + 180)]
	out.runway = { a: south, b: north, width: 45, bearing: r1(bearing), names, length: +els.find((e) => e.tags?.aeroway === 'runway' && e.tags.length)?.tags.length || 3480 }
	console.log(`runway ${names.join('/')}: bearing ${bearing.toFixed(1)}°, ${names[0]} threshold end at ${groundAt(...south).toFixed(1)} m, ${names[1]} end at ${groundAt(...north).toFixed(1)} m`)
	// Displaced thresholds extend the paved strip past each landing threshold.
	const all = [...ends, ...out.thresholds.flatMap((r) => [[r.p[0], r.p[1]], [r.p.at(-2), r.p.at(-1)]])]
	out.runway.paved = [all.reduce((a, b) => (b[1] > a[1] ? b : a)), all.reduce((a, b) => (b[1] < a[1] ? b : a))]
}

// ---- taxiway labels: one per named way, at its middle, kept apart from labels of the same name ----
for (const { ref, pts } of taxiSegs) {
	let len = 0
	for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
	if (len < 60) continue
	let walk = len / 2
	for (let i = 1; i < pts.length; i++) {
		const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
		if (walk <= d) {
			const k = walk / d
			const x = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k
			const y = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k
			if (!out.taxiLabels.some((l) => l.ref === ref && Math.hypot(l.x - x, l.y - y) < 350)) out.taxiLabels.push({ x: r1(x), y: r1(y), ref })
			break
		}
		walk -= d
	}
}

// Stands mapped twice (as a node and as a lead-in line) keep one label.
out.stands = out.stands.filter((s, i) => !out.stands.some((o, j) => j < i && o.ref === s.ref && Math.hypot(o.x - s.x, o.y - s.y) < 60))
// A Metro station whose nearest track runs in a tunnel is under the ground: public/stations.js draws its entrance,
// and for the others their platforms.
{
	const under = new Set(out.metroTunnel)
	for (const st of [...out.metroStations, ...out.railStations]) {
		const tracks = out.metroStations.includes(st) ? out.metro : out.rail
		const tunnels = out.metroStations.includes(st) ? under : new Set(out.railTunnel)
		let best = Infinity
		let bestOpen = Infinity
		tracks.forEach((p, k) => {
			for (let i = 0; i + 3 < p.length; i += 2) {
				const dx = p[i + 2] - p[i]
				const dy = p[i + 3] - p[i + 1]
				const t = Math.max(0, Math.min(1, ((st.x - p[i]) * dx + (st.y - p[i + 1]) * dy) / (dx * dx + dy * dy || 1)))
				const d = Math.hypot(p[i] + t * dx - st.x, p[i + 1] + t * dy - st.y)
				if (tunnels.has(k)) best = Math.min(best, d)
				else bestOpen = Math.min(bestOpen, d)
			}
		})
		if (best < bestOpen && best < 80) st.under = 1
		st.far = Math.min(best, bestOpen) > 150
	}
}
// Metro stations mapped more than once (as a node and as an outline, say) keep one marker.
// A Metro station with no track near it is on a line still being built.
out.metroStations = out.metroStations.filter((s, i) => s.name && !s.far && !out.metroStations.some((o, j) => j < i && o.name === s.name))
for (const s of [...out.metroStations, ...out.railStations]) delete s.far
out.railStations = out.railStations.filter((s, i) => s.name && !out.railStations.some((o, j) => j < i && o.name === s.name))

await mkdir('public/data', { recursive: true })
const json = JSON.stringify(out)
await writeFile('public/data/airport.json', json)
const count = (v) => (Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : v)
console.log(`public/data/airport.json: ${(json.length / 1e6).toFixed(2)} MB`)
console.log(Object.entries(out).filter(([k]) => k !== 'terrain').map(([k, v]) => `${k}=${k === 'roads' ? v.map((a) => a.length).join('/') : k === 'lights' ? Object.entries(v).map(([n, a]) => n + ':' + a.length).join(',') : typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v).slice(0, 160) : count(v)}`).join('\n'))
