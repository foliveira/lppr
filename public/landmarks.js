// Landmarks: hand-made drawings of the buildings with shapes people know, in place of the boxes the map has for
// them.
//
// Each landmark names the points ("claims") that fall inside the OpenStreetMap buildings it replaces. Those
// buildings are taken out of the map and their footprints handed to the landmark's builder, so that every drawing
// stands exactly where the map has it. A landmark whose buildings are not found (after a rebuild of the map, say) is
// left out and the boxes stay.
//
// The drawings are made with the kit in art.js, which says what a drawing is.
import { isoU } from './iso.js'
import { Art, pairs, area, clockwise, centroid, contains, frame, resample, between, at, clip, polygon, box, inset, within, across, shade, wallTone, depth, farFirst, inFront, range, blend } from './art.js'
import { CAMPUSES } from './campus.js'

// ---------------------------------------------------------------- the landmarks

const GLOW = 'rgb(255 214 150 / 0.22)'
const WHITE = '#f3f2ee'

// Each builder gets, for each claim, the buildings found there (largest first, each { rings: [[x, y]...], h }),
// and `ctx` with `inside(x, y)` and the map. It returns drawings, and optionally a label and roads to hide.
const GRANITE = '#cdc5b4' // Porto's granite, weathered
const TILE = '#c98a68' // roof tiles

// A point given as [latitude, longitude], in the map's metres.
const xy = (map, [lat, lon]) => [(lon - map.origin.lon) * map.metres.lon, -(lat - map.origin.lat) * map.metres.lat]
// The end of a frame's long side, or the middle of a long side, that lies furthest the way `dir` points: where a
// building's front is, given which way it faces. Returns the point `back` metres in from the wall and the unit
// vector out through the front.
function front(f, dir, back = 0) {
	const sides = [
		[f.L / 2, 0, 1, 0],
		[-f.L / 2, 0, -1, 0],
		[0, f.W / 2, 0, 1],
		[0, -f.W / 2, 0, -1],
	].map(([u, v, du, dv]) => {
		const out = [f.c * du - f.s * dv, f.s * du + f.c * dv]
		return { u: u - du * back, v: v - dv * back, du, dv, out, facing: out[0] * dir[0] + out[1] * dir[1] }
	})
	return sides.reduce((best, side) => (side.facing > best.facing ? side : best))
}
// A square of side 2r about (x, y), turned as the frame is.
const square = (f, x, y, r) => clockwise([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + (f.c * a - f.s * b) * r, y + (f.s * a + f.c * b) * r]))

// A church of granite and whitewash: the nave under a tiled roof, and a tower at each side of its front, or one.
// `faces` is the way the front looks on the map (x east, y south).
function church({ name, at, faces, nave = 17, towers = 2, tower = 30, size = 3.4, wall = '#e9e4d8', top = 'dome' }) {
	return {
		name,
		claims: { main: at },
		build({ main }) {
			const ring = main[0].rings[0]
			const f = frame(ring)
			const a = new Art(f.cx, f.cy)
			a.outline(ring)
			a.block(ring, 0, nave, wall, { roof: TILE, edge: '#e9c9b4', bands: { from: 0, to: 1.6, colour: GRANITE }, posts: { at: [nave * 0.45], tall: 3.2, every: 7, colour: '#6f7a84', width: 1.1 }, rows: { at: [nave - 0.6], colour: GRANITE, width: 0.5 } })
			// The ridge of the roof, along the nave.
			a.line([[a.at(...f.at(-f.L / 2 + 3, 0), nave + 0.1), a.at(...f.at(f.L / 2 - 3, 0), nave + 0.1)]], shade(TILE, 0.85), 0.5)
			const fr = front(f, faces, size + 0.5)
			const along = [-fr.dv, fr.du] // across the front, in the frame
			const half = (fr.du ? f.W : f.L) / 2 - size - 0.5
			const spots = towers === 2 ? [-half, half] : [0]
			const places = spots.map((k) => f.at(fr.u + along[0] * k, fr.v + along[1] * k))
			for (const [x, y] of farFirst(places)) {
				const sq = square(f, x, y, size)
				a.block(sq, 0, tower, GRANITE, { roof: shade(GRANITE, 0.92), rows: { at: [nave, tower - 6.5, tower - 0.5], colour: shade(GRANITE, 0.82), width: 0.4 }, posts: { at: [tower - 5.5], tall: 3.6, every: size, colour: '#4f5961', width: 1 } })
				if (top === 'dome') {
					a.turned(x, y, [[size * 0.82, tower], [size * 0.8, tower + 1.2], [size * 0.62, tower + 3.2], [size * 0.3, tower + 4.6], [0.3, tower + 5.4]], '#d8d2c2')
					a.line([[a.at(x, y, tower + 5.2), a.at(x, y, tower + 8)]], '#6f7378', 0.3)
				} else {
					// A pyramid of tiles.
					a.taper(sq.map((q) => [...q, tower]), sq.map(() => [x, y, tower + size * 1.7]), TILE)
				}
			}
			return { drawings: [a], label: { x: f.cx, y: f.cy, h: tower + 12 } }
		},
	}
}

// A lighthouse: a round tower with a gallery, a lantern and a cap, standing at a point the map has no building for.
function lighthouse({ name, at, tall, radius, colour = WHITE, bands = [], cap = '#c8452f', label = true }) {
	return {
		name,
		claims: {},
		build(_, { map, inside }) {
			const [x, y] = xy(map, at)
			if (!inside(x, y)) return null
			const a = new Art(x, y)
			const shaft = tall * 0.8
			a.turned(x, y, [[radius, 0], [radius * 0.72, shaft]], colour)
			for (const h of bands) a.line([a.circle(x, y, radius * (1 - 0.28 * (h / shaft)), h).slice(0, 21)], '#2f353b', Math.max(0.5, tall * 0.02))
			a.turned(x, y, [[radius * 0.95, shaft], [radius * 0.95, shaft + tall * 0.03]], '#4a5259')
			a.turned(x, y, [[radius * 0.5, shaft + tall * 0.03], [radius * 0.5, tall * 0.93]], '#bfe0ea', { glow: 'rgb(255 244 200 / 0.9)' })
			a.turned(x, y, [[radius * 0.62, tall * 0.93], [0.15, tall]], cap)
			a.cast(polygon(8, radius, x, y), 0, shaft)
			return { drawings: [a], label: label && { x, y, h: tall + 6 } }
		},
	}
}

// A fort of granite by the sea: its walls leaning in a little, a walk behind the parapet, the yard inside, and a
// round sentry box at each of its sharpest corners.
function fort({ name, at, tall = 8 }) {
	return {
		name,
		claims: { main: at },
		build({ main }) {
			const ring = main[0].rings[0]
			const f = frame(ring)
			const a = new Art(f.cx, f.cy)
			a.outline(ring)
			const DARK = '#b0a794'
			a.block(ring, 0, tall, '#bdb4a1', { roof: '#c9c1b0', rows: { at: [tall - 1.2], colour: '#9d9482', width: 0.4 }, posts: { from: tall - 1.2, to: tall, every: 2.6, colour: DARK, width: 0.9 } })
			const yard = inset(ring, Math.min(7, f.W * 0.22))
			if (Math.abs(area(yard)) > 80) {
				a.roof(yard, tall - 3, '#d8d0bc')
				a.wall(yard, tall - 3, tall, DARK, { inside: true })
			}
			// The sentry boxes, at the corners that turn most.
			const n = ring.length
			const turn = (i) => {
				const p = ring[(i + n - 1) % n]
				const q = ring[i]
				const r = ring[(i + 1) % n]
				const u = [q[0] - p[0], q[1] - p[1]]
				const v = [r[0] - q[0], r[1] - q[1]]
				return 1 - (u[0] * v[0] + u[1] * v[1]) / ((Math.hypot(...u) || 1) * (Math.hypot(...v) || 1))
			}
			const corners = ring.map((q, i) => ({ q, t: turn(i) })).sort((p, q) => q.t - p.t).slice(0, 4).map((c) => c.q)
			for (const [x, y] of farFirst(corners)) {
				a.turned(x, y, [[1.5, tall - 2], [1.5, tall + 2]], '#c5bcaa')
				a.turned(x, y, [[1.8, tall + 2], [0.2, tall + 3.6]], '#a89f8d')
			}
			return { drawings: [a], label: { x: f.cx, y: f.cy, h: tall + 8 } }
		},
	}
}

// Each builder gets, for each claim, the buildings found there (largest first, each { rings: [[x, y]...], h }),
// and `ctx` with `inside(x, y)` and the map. It returns drawings, and optionally a label and roads to hide.
const LANDMARKS = [
	{
		// Igreja e Torre dos Clérigos (Nicolau Nasoni, 1763): the oval church at the head of its street, and behind
		// it, at the west end, the granite tower of 75 m that stands over the whole city.
		name: 'Torre dos Clérigos',
		claims: { main: [41.145779, -8.614161] },
		build({ main }) {
			const ring = main[0].rings[0]
			const f = frame(ring, [-1, 0]) // u towards the west, where the tower is
			const a = new Art(f.cx, f.cy)
			a.outline(ring)
			a.block(ring, 0, 19, '#e4ddcd', { roof: TILE, edge: '#e9c9b4', bands: { from: 0, to: 2, colour: GRANITE }, rows: { at: [9.5, 18.4], colour: GRANITE, width: 0.5 }, posts: { at: [4, 12], tall: 3.4, every: 6.5, colour: '#6f7a84', width: 1.1 } })
			// The tower: three stages, each a little slimmer, a belfry with tall openings, and a small dome.
			const [tx, ty] = f.at(f.L / 2 - 6.5, 0)
			const stage = (r, from, to, o = {}) => a.block(square(f, tx, ty, r), from, to, GRANITE, { roof: shade(GRANITE, 0.9), rows: { at: [from + 0.4, to - 0.6], colour: shade(GRANITE, 0.8), width: 0.45 }, ...o })
			stage(5.6, 0, 34, { posts: { at: [8, 17, 26], tall: 3.4, every: 5.6, colour: '#59636b', width: 0.9 } })
			stage(4.9, 34, 52, { posts: { at: [38, 45], tall: 4, every: 4.9, colour: '#59636b', width: 0.9 } })
			stage(4.1, 52, 63, { posts: { at: [54], tall: 6.5, every: 4.1, colour: '#3f484f', width: 1.3 } })
			a.turned(tx, ty, [[3.4, 63], [3.3, 65.5], [2.8, 68], [1.6, 70.4], [0.9, 71.2], [0.9, 73], [0.2, 74.2]], '#d6cfbf')
			a.line([[a.at(tx, ty, 74), a.at(tx, ty, 77.5)], [a.at(tx - 0.9, ty, 76.3), a.at(tx + 0.9, ty, 76.3)]], '#5d6268', 0.3)
			return { drawings: [a], label: { x: tx, y: ty, h: 82 } }
		},
	},
	church({ name: 'Sé do Porto', at: [41.142796, -8.611207], faces: [-1, 0], nave: 19, tower: 31, size: 4.3, wall: '#c9c0ae' }),
	church({ name: 'Igreja da Lapa', at: [41.15711, -8.612024], faces: [0, 1], nave: 20, tower: 36, size: 3.8, wall: '#ddd6c6' }),
	church({ name: 'Igreja da Trindade', at: [41.151098, -8.610264], faces: [0, 1], nave: 20, towers: 1, tower: 40, size: 4, wall: '#d8d1c0' }),
	church({ name: 'Igreja de Santo Ildefonso', at: [41.146186, -8.606595], faces: [-1, 0], nave: 14, tower: 24, size: 2.8, wall: '#cfdbe6', top: 'pyramid' }),
	{
		// The city hall (Correia da Silva, finished 1957): granite and marble round two courtyards at the head of
		// the Avenida dos Aliados, with a clock tower of 70 m over the middle of its front.
		name: 'Câmara Municipal do Porto',
		claims: { main: [41.150018, -8.610684] },
		build({ main }) {
			const rings = main[0].rings
			const f = frame(rings[0])
			const a = new Art(f.cx, f.cy)
			a.outline(rings[0])
			const STONE = '#d9d3c5'
			const TOP = 25
			a.block(rings, 0, TOP, STONE, { roof: '#9aa3a2', edge: '#ece8de', bands: { from: 0, to: 5, colour: '#c3bcab' }, rows: { at: [5, 20.5, TOP - 0.4], colour: '#bfb8a8', width: 0.45 }, posts: [{ at: [7, 11.5, 16], tall: 2.6, every: 3.6, colour: '#6d7780', width: 1.1 }, { at: [1.2], tall: 3, every: 3.6, colour: '#5d6770', width: 1.4 }] })
			// The tower stands over the front, which looks south down the avenue.
			const fr = front(f, [0, 1], 7)
			const [tx, ty] = f.at(fr.u, fr.v)
			a.block(square(f, tx, ty, 6), TOP, 48, STONE, { roof: '#cfc9bb', rows: { at: [TOP + 0.4, 47.4], colour: '#bfb8a8', width: 0.45 }, posts: { at: [29, 36], tall: 4.5, every: 4, colour: '#6d7780', width: 1 } })
			a.block(square(f, tx, ty, 4.9), 48, 58, STONE, { roof: '#cfc9bb', rows: { at: [57.4], colour: '#bfb8a8', width: 0.45 } })
			// The clock, on the face turned to the viewer.
			const face = farFirst([[1, 0], [-1, 0], [0, 1], [0, -1]].map(([du, dv]) => [tx + (f.c * du - f.s * dv) * 5, ty + (f.s * du + f.c * dv) * 5])).at(-1)
			const c = a.at(...face, 53)
			a.fill(Array.from({ length: 20 }, (_, k) => [c[0] + 2.4 * Math.cos((k * Math.PI) / 10), c[1] + 2.4 * Math.sin((k * Math.PI) / 10)]), '#f3f1ea', { glow: 'rgb(255 240 200 / 0.8)' })
			a.line([[c, [c[0], c[1] - 1.8]], [c, [c[0] + 1.2, c[1]]]], '#30363c', 0.3)
			a.turned(tx, ty, [[4.2, 58], [4, 60], [3, 63.5], [1.4, 66], [0.5, 67]], '#8f9a98')
			a.line([[a.at(tx, ty, 67), a.at(tx, ty, 72)]], '#6f7378', 0.35)
			return { drawings: [a], label: { x: tx, y: ty, h: 76 } }
		},
	},
	{
		// Casa da Música (Rem Koolhaas, 2005): a block of white concrete cut into slanting faces, narrow at the
		// ground, with a great window of rippled glass at each end of the hall.
		name: 'Casa da Música',
		claims: { main: [41.158825, -8.630797] },
		build({ main }) {
			const ring = main[0].rings[0]
			const o = centroid(ring)
			const f = frame(ring)
			const a = new Art(...o)
			const sized = (k, h, du = 0) => ring.map((q) => [o[0] + (q[0] - o[0]) * k + f.c * du, o[1] + (q[1] - o[1]) * k + f.s * du, h])
			const foot = sized(0.62, 0)
			const waist = sized(1, 13)
			const roof = sized(0.84, 37, 2)
			a.stand(foot.map((q) => [q[0], q[1]]))
			const CONCRETE_WHITE = '#f2f1ec'
			a.taper(foot, waist, CONCRETE_WHITE)
			a.taper(waist, roof, CONCRETE_WHITE, { cap: '#e3e2dc' })
			// The window at the end of the hall that faces the viewer, with its ripples.
			const end = depth([f.c, f.s]) > 0 ? 1 : -1
			const pane = [[-0.2, 15], [0.2, 15], [0.17, 31], [-0.17, 31]].map(([v, h]) => {
				const k = h < 13 ? 1 : 1 - 0.16 * ((h - 13) / 24)
				return a.at(...f.at(end * (f.L / 2) * k * 0.985, v * f.W), h)
			})
			a.fill(pane, '#7fa5b8', { glow: 'rgb(255 226 170 / 0.5)' })
			a.line(range(0.1, 0.9, 0.1).map((t) => [0, 1].map((e) => [pane[e ? 1 : 0][0] + (pane[e ? 2 : 3][0] - pane[e ? 1 : 0][0]) * t, pane[e ? 1 : 0][1] + (pane[e ? 2 : 3][1] - pane[e ? 1 : 0][1]) * t])), '#c9dde6', 0.25, { alpha: 0.8 })
			a.cast(ring, 0, 34)
			return { drawings: [a], label: { x: o[0], y: o[1], h: 44 } }
		},
	},
	{
		// Estádio do Dragão (Manuel Salgado, 2003): blue seats under a wide, pale roof that floats over the stands,
		// open at the two ends.
		name: 'Estádio do Dragão',
		claims: { main: [41.161735, -8.583672] },
		build({ main }) {
			const b = main.find((m) => m.rings.length >= 2)
			if (!b) return null
			const o = centroid(b.rings[0])
			const N = 72
			const outer = resample(b.rings[0], N, o)
			// The pitch is the largest opening in the footprint.
			const hole = b.rings.slice(1).reduce((best, r) => (Math.abs(area(r)) > Math.abs(area(best)) ? r : best))
			const pitch = resample(hole, N, o)
			const eave = between(outer, pitch, 0.6)
			const a = new Art(...o)
			const us = outer.map((q) => isoU(...q))
			const across = (colour, from, to) => blend([Math.min(...us), 0], [Math.max(...us), 0], colour, [[0, from], [1, to]])
			a.roof(pitch, 0.3, '#62a952')
			a.between(at(eave, 27), at(pitch, 1), across('#2f62ad', 1, 0.84))
			a.line(range(0, N - 1, 6).map((j) => [a.at(...eave[j], 27), a.at(...pitch[j], 1)]), '#dfe6ee', 0.7)
			a.wall(eave, 27, 34, '#cfd6da', { inside: true })
			// The roof: pale sheets on slim trusses, lifted clear of the stands.
			a.between(at(outer, 36), at(eave, 39), across('#eef2f3', 1.03, 0.9), { alpha: 0.93 })
			a.line(range(0, N - 1, 2).map((j) => [a.at(...outer[j], 36), a.at(...eave[j], 39)]), '#c9d2d6', 0.3)
			a.line([...eave, eave[0]].map((q) => a.at(...q, 39)), '#fbfcfc', 0.5)
			a.wall(outer, 0, 24, '#d9dcda', { rows: { at: [6, 12, 18], colour: '#9fb0bd', width: 0.8 }, posts: { from: 0, to: 24, every: 9, colour: '#eceeed', width: 0.6 } })
			a.wall(outer, 24, 30, '#6f8fae', { glow: GLOW })
			a.wall(outer, 0, 0, null, { rows: { at: [35.5, 36.6], colour: '#ffffff', width: 0.4 }, posts: { from: 30, to: 36, every: 6.4, colour: '#e3e7e8', width: 0.35 } })
			a.cast(outer, 0, 34)
			return { drawings: [a], label: { x: o[0], y: o[1], h: 48 } }
		},
	},
	{
		// Super Bock Arena, the Pavilhão Rosa Mota (1952) in the gardens of the Palácio de Cristal: a round hall
		// under a wide, low dome with rings of small round skylights.
		name: 'Super Bock Arena',
		claims: { main: [41.146855, -8.625923] },
		build({ main }) {
			const ring = main[0].rings[0]
			const o = centroid(ring)
			const a = new Art(...o)
			const N = 48
			const r = resample(ring, N, o)
			const sized = (k, h) => r.map((q) => [o[0] + (q[0] - o[0]) * k, o[1] + (q[1] - o[1]) * k, h])
			a.wall(r, 0, 9, '#e3e0d6', { glow: GLOW, bands: { from: 2.5, to: 7, colour: '#7fa3b3', glow: GLOW }, posts: { from: 0, to: 9, every: 6, colour: '#efede6', width: 0.8 } })
			const rings = [sized(1.02, 9)]
			for (let k = 1; k <= 8; k++) rings.push(sized(Math.cos((k / 8) * (Math.PI / 2)) * 1.02 + 0.02, 9 + 20 * Math.sin((k / 8) * (Math.PI / 2))))
			a.shell(rings, '#9fc0ae', { ribs: 4, hoops: [2, 4, 6], lineColour: '#86a895', lineWidth: 0.22 })
			a.cast(r, 0, 9)
			for (const k of [2, 5]) a.cast(rings[k].map((q) => [q[0], q[1]]), 9, rings[k + 1][0][2])
			return { drawings: [a], label: { x: o[0], y: o[1], h: 36 } }
		},
	},
	{
		// The church of the Mosteiro da Serra do Pilar, on its rock above the bridge: round, whitewashed between
		// granite pilasters, under a dome with a lantern.
		name: 'Serra do Pilar',
		claims: { main: [41.138296, -8.607476] },
		build({ main }) {
			const ring = main[0].rings[0]
			const [x, y] = centroid(ring)
			const R = Math.sqrt(Math.abs(area(ring)) / Math.PI)
			const a = new Art(x, y)
			const drum = polygon(28, R, x, y)
			a.stand(drum)
			a.turned(x, y, [[R, 0], [R, 15]], '#eeeae0')
			a.wall(drum, 0, 0, null, { posts: { from: 0, to: 15, every: (2 * Math.PI * R) / 18, colour: GRANITE, width: 0.8 }, rows: { at: [14.6], colour: GRANITE, width: 0.6 } })
			a.turned(x, y, [[R * 1.02, 15], [R * 0.98, 16.5], [R * 0.86, 20.5], [R * 0.62, 24], [R * 0.3, 26.2], [R * 0.16, 26.8]], '#d5cfc0', { tones: [[0, 0.98], [0.3, 1.04], [0.7, 0.92], [1, 0.8]] })
			a.turned(x, y, [[R * 0.16, 26.8], [R * 0.16, 30], [0.2, 31.5]], '#e6e1d4')
			a.line([[a.at(x, y, 31.3), a.at(x, y, 34)]], '#6f7378', 0.3)
			a.cast(drum, 0, 20)
			return { drawings: [a], label: { x, y, h: 40 } }
		},
	},
	{
		// Terminal de Cruzeiros de Leixões (Luís Pedro Silva, 2015): a white spiral at the end of the south mole,
		// its curved walls covered in a million small white tiles.
		name: 'Terminal de Cruzeiros',
		claims: { main: [41.177267, -8.702083] },
		build({ main }) {
			const ring = main[0].rings[0]
			const [x, y] = centroid(ring)
			const f = frame(ring)
			const R = Math.min(f.W / 2, Math.sqrt(Math.abs(area(ring)) / Math.PI))
			const a = new Art(x, y)
			a.stand(ring)
			const TILES = '#f4f3ee'
			// The ribbons wind up round the hall, each turn a little further in and out again.
			const turns = [[R * 1.0, 0], [R * 1.06, 6], [R * 0.9, 12], [R * 1.0, 18], [R * 0.82, 24], [R * 0.9, 29], [R * 0.6, 31]]
			a.turned(x, y, turns, TILES, { cap: '#e6e5df' })
			a.line(turns.slice(1, -1).map(([r, h]) => a.circle(x, y, r, h).slice(0, 21)), '#cfd3d2', 0.5)
			// The band of glass under the top ribbon, and the arm that runs out to the ships.
			a.line([a.circle(x, y, R * 0.86, 26.5).slice(0, 21)], '#6f93a6', 1.6, { glow: 'rgb(255 226 170 / 0.5)' })
			a.cast(polygon(16, R, x, y), 0, 28)
			return { drawings: [a], label: { x, y, h: 38 } }
		},
	},
	lighthouse({ name: 'Farol de Leça', at: [41.201298, -8.712136], tall: 46, radius: 3.6, bands: [9, 18, 27] }),
	lighthouse({ name: 'Farolim de Felgueiras', at: [41.144716, -8.679525], tall: 11, radius: 1.9, colour: GRANITE, label: false }),
	fort({ name: 'Castelo do Queijo', at: [41.168546, -8.689943], tall: 9 }),
	fort({ name: 'Forte de São João da Foz', at: [41.148984, -8.674495], tall: 8 }),
	{
		// She Changes (Janet Echelman, 2005), which Matosinhos calls the Anémona: a red net hung from a steel ring
		// 45 m across, held up over the roundabout by three leaning poles, moving with the wind.
		name: 'She Changes',
		claims: {},
		build(_, { map, inside }) {
			// The middle of the roundabout: the middle of the roads that go round it.
			const guess = xy(map, [41.17334, -8.68846])
			const near = []
			for (const cls of map.roads.slice(0, 3)) for (const r of cls) for (let i = 0; i < r.length; i += 2) if (Math.hypot(r[i] - guess[0], r[i + 1] - guess[1]) < 45) near.push([r[i], r[i + 1]])
			const [x, y] = near.length > 8 ? centroid(near) : guess
			if (!inside(x, y)) return null
			const a = new Art(x, y)
			const RED = '#d9412f'
			const ringAt = (r, h, dx = 0) => a.circle(x + dx, y, r, h, 36)
			const top = ringAt(21, 40, 3)
			const mid = ringAt(11, 24, 1)
			const low = ringAt(15, 13, -1)
			// The poles, the far part of the net, then the near part over it.
			const poles = [0.4, 2.5, 4.6].map((t) => [x + 30 * Math.cos(t), y + 30 * Math.sin(t)])
			a.line(farFirst(poles).map(([px, py], i) => [a.at(px, py, 0), a.at(x + (px - x) * 0.72, y + (py - y) * 0.72, [50, 36, 28][i])]), '#d5d9dc', 0.8)
			a.fill([top, mid.slice().reverse()], RED, { alpha: 0.3 })
			a.fill([mid, low.slice().reverse()], RED, { alpha: 0.22 })
			a.line(range(0, 35, 2).map((k) => [top[k], mid[k], low[k]]), RED, 0.25, { alpha: 0.75 })
			a.line([[...mid, mid[0]], [...low, low[0]]], RED, 0.3, { alpha: 0.7 })
			a.line([[...top, top[0]]], '#e9ecee', 0.6)
			a.stand(polygon(8, 6, x, y))
			return { drawings: [a], label: { x, y, h: 54 } }
		},
	},
	// The hospital and the other large buildings dressed by rule (campus.js).
	...CAMPUSES,
]

// The buildings of the map that hold a point given as [latitude, longitude]: their places in `map.buildings`, the
// largest first.
export function buildingsAt(map, [lat, lon]) {
	const x = (lon - map.origin.lon) * map.metres.lon
	const y = -(lat - map.origin.lat) * map.metres.lat
	const hits = []
	map.buildings.forEach((b, i) => {
		if (contains(b[1], x, y)) hits.push(i)
	})
	return hits.sort((a, b) => Math.abs(area(pairs(map.buildings[b][1]))) - Math.abs(area(pairs(map.buildings[a][1]))))
}
// A building of the map as a builder gets it: its height and its rings as points.
export const footprint = (b) => ({ h: b[0], rings: b.slice(1).map(pairs) })

// Takes the landmarks' buildings out of the map (and the roads they hide), adds their labels, and returns the
// prepared drawings. `inside(x, y)` says whether a point is on the map.
export function placeLandmarks(map, inside) {
	const drawings = []
	const gone = new Set()
	const hides = []
	for (const lm of LANDMARKS) {
		const fp = {}
		const used = []
		let missing = null
		// `extras` are claims the landmark can do without: lesser parts, drawn if the map has them.
		for (const [key, point] of [...Object.entries(lm.claims), ...Object.entries(lm.extras || {})]) {
			const hits = buildingsAt(map, point)
			if (!hits.length && key in lm.claims) missing = key
			fp[key] = hits.map((i) => footprint(map.buildings[i]))
			used.push(...hits)
		}
		let out = null
		if (!missing) {
			try {
				out = lm.build(fp, { inside, map })
			} catch (e) {
				console.warn(`landmarks: ${lm.name || 'a landmark'} could not be built`, e)
			}
		}
		if (!out) {
			console.warn(`landmarks: ${lm.name || 'a landmark'} left out${missing ? ` (nothing mapped at "${missing}")` : ''}`)
			continue
		}
		for (const i of used) gone.add(i)
		for (const a of out.drawings) drawings.push(a.done())
		if (out.label) map.labels.push({ ...out.label, text: lm.name, kind: 'landmark' })
		if (out.hideRoad) hides.push(out.hideRoad)
	}
	map.buildings = map.buildings.filter((_, i) => !gone.has(i))
	if (hides.length) map.roads = map.roads.map((cls) => cls.filter((r) => !hides.some((h) => h(r))))
	return drawings
}
