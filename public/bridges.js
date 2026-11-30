// The bridges and viaducts: decks that stand clear of the ground, on piers, in place of roads and tracks drawn down
// in the valley they cross.
//
// build-map.mjs works out which bridges those are and how high their decks run (`map.bridges`: each a line of points
// with the deck's height above the sea at each). A viaduct is drawn by rule: a deck in its road's colour, its side
// towards the viewer, and a pier every so often. The bridges over the Douro are known by their shapes, so each gets
// its own structure under the same deck: the concrete arches of Arrábida and Infante, the iron arches of Luiz I and
// Maria Pia, and the white beam of São João on its two piers.
//
// They are drawings like the landmarks (see art.js). Heights here are above the sea, not above the ground, since a
// deck runs level while the ground falls away under it.
import { Art, shade, wallTone, depth } from './art.js'
import { isoU, isoV, TERRAIN_LIFT, LIFT } from './iso.js'
import { elevation } from './terrain.js'

// By class: 0 to 3 the roads as app.js draws them, 4 the railway, 5 the Metro, 6 a railway no longer used.
export const HALF = [7.5, 5, 3.5, 2.5, 2.5, 2.3, 2.6]
const TOP = ['#f4cf86', '#fffdf7', '#fbf8f0', '#f6f2e8', '#b9b5ab', '#bdb9b0', '#a9a69d']
const EDGE = ['#d7a955', '#d9d0bd', '#ddd5c4', '#ddd5c4', '#8f8c85', '#8f8c85', '#7d7a74']
const CONCRETE = '#d6d2c8'
const IRON = '#5c666f'
const STEP = 12 // metres between the points a deck is worked out at
const PIECE = 150 // metres: a long viaduct is cut into drawings of this length, each placed among the buildings

// A bridge as a line to walk along: `at(s)` gives the point s metres from its start, the deck's height there and
// the unit vector of the way it runs.
export function course(b) {
	const n = b.p.length / 2
	const cum = new Float64Array(n)
	for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(b.p[2 * i] - b.p[2 * i - 2], b.p[2 * i + 1] - b.p[2 * i - 1])
	const len = cum[n - 1]
	const at = (s) => {
		const d = Math.max(0, Math.min(len, s))
		let i = 1
		while (i < n - 1 && cum[i] < d) i++
		const span = cum[i] - cum[i - 1] || 1
		const t = (d - cum[i - 1]) / span
		const ax = b.p[2 * i - 2]
		const ay = b.p[2 * i - 1]
		const ux = (b.p[2 * i] - ax) / span
		const uy = (b.p[2 * i + 1] - ay) / span
		return { s: d, x: ax + ux * span * t, y: ay + uy * span * t, z: (b.z[i - 1] + (b.z[i] - b.z[i - 1]) * t) / 10, ux, uy }
	}
	return { len, at }
}

// A point of the drawing: `w` metres to the right of the bridge's line at `q`, `z` metres above the sea.
const P = (q, w, z) => [isoU(q.x - q.uy * w, q.y + q.ux * w), isoV(q.x - q.uy * w, q.y + q.ux * w) - z * TERRAIN_LIFT]
const G = (q, w = 0) => [q.x - q.uy * w, q.y + q.ux * w]
const groundZ = (q, w = 0) => elevation(...G(q, w))
const steps = (from, to, step) => {
	const n = Math.max(1, Math.ceil((to - from) / step))
	return Array.from({ length: n + 1 }, (_, k) => from + ((to - from) * k) / n)
}

// The deck from `s0` to `s1`: its side towards the viewer, `depth(s)` metres deep, its top and its shadow.
function deck(a, line, c, s0, s1, deep) {
	const half = HALF[c]
	const qs = steps(s0, s1, STEP).map(line.at)
	const sides = new Map()
	for (let i = 0; i + 1 < qs.length; i++) {
		const p = qs[i]
		const q = qs[i + 1]
		// The right-hand side's outside faces (-uy, ux).
		const sign = depth([-p.uy, p.ux]) > 0 ? 1 : -1
		const fill = shade(CONCRETE, wallTone(-sign * p.uy, sign * p.ux))
		if (!sides.has(fill)) sides.set(fill, [])
		sides.get(fill).push([P(p, sign * half, p.z), P(q, sign * half, q.z), P(q, sign * half, q.z - deep(q.s)), P(p, sign * half, p.z - deep(p.s))])
		const h = (k, w) => Math.max(0, k.z - groundZ(k, w))
		a.throw([[...G(p, -half), h(p, -half)], [...G(q, -half), h(q, -half)], [...G(q, half), h(q, half)], [...G(p, half), h(p, half)]])
	}
	for (const [fill, quads] of sides) a.fill(quads, fill)
	const left = qs.map((q) => P(q, -half, q.z))
	const right = qs.map((q) => P(q, half, q.z))
	a.fill([...left, ...right.slice().reverse()], TOP[c])
	a.line([left, right], EDGE[c], c < 4 ? 0.45 : 0.6)
	if (c === 0) a.line([qs.map((q) => P(q, 0, q.z))], '#fbf3dc', 0.3)
	if (c >= 4 && c < 6) a.line([-0.72, 0.72].map((w) => qs.map((q) => P(q, w, q.z))), '#6f7378', 0.22)
	a.stand([...qs.map((q) => G(q, -half)), ...qs.map((q) => G(q, half)).reverse()])
}

// Piers under the deck at the given places, each from the ground up to the deck's underside.
function piers(a, line, list, deep, width, colour = CONCRETE) {
	const posts = []
	for (const s of list) {
		const q = line.at(s)
		const g = groundZ(q)
		if (q.z - deep(s) - g > 3) posts.push([P(q, 0, g), P(q, 0, q.z - deep(s))])
	}
	// The farthest first.
	posts.sort((p, q) => p[0][1] - q[0][1])
	a.line(posts, shade(colour, 0.86), width)
}

// The stretch of a bridge that is over the water: the longest run of ground at the level of the river.
export function overWater(line) {
	let best = null
	let from = null
	const all = steps(0, line.len, 5)
	for (const s of all) {
		const wet = groundZ(line.at(s)) < 1
		if (wet && from === null) from = s
		if ((!wet || s === all.at(-1)) && from !== null) {
			if (!best || s - from > best[1] - best[0]) best = [from, s]
			from = null
		}
	}
	return best && best[1] - best[0] > 60 ? best : null
}

// An arch under the deck, between the banks: where it springs from each bank, and its height at any point. Its
// crown comes up to the deck's underside.
function arch(line, water, margin, rise, deep) {
	const s0 = Math.max(0, water[0] - margin)
	const s1 = Math.min(line.len, water[1] + margin)
	const mid = (s0 + s1) / 2
	const crown = line.at(mid).z - deep(mid)
	const spring = (s) => Math.max(groundZ(line.at(s)), crown - rise)
	const z0 = spring(s0)
	const z1 = spring(s1)
	const z = (s) => {
		const t = (s - s0) / (s1 - s0)
		const chord = z0 + (z1 - z0) * t
		return chord + (crown - (z0 + z1) / 2) * 4 * t * (1 - t)
	}
	return { s0, s1, z }
}

// The shadow an arch throws on the water and the banks: from its rib, `thick` metres deep, at `w` metres to the
// right of the bridge's line. Seen from the south, most of an arch is hidden under its own deck, and its shadow on
// the river is what shows its shape.
function archShadow(a, line, ar, w, thick) {
	const ss = steps(ar.s0, ar.s1, 10)
	for (let i = 0; i + 1 < ss.length; i++) {
		const p = line.at(ss[i])
		const q = line.at(ss[i + 1])
		const h = (k, z) => Math.max(0, z - groundZ(k, w))
		a.throw([[...G(p, w), h(p, ar.z(p.s) - thick)], [...G(q, w), h(q, ar.z(q.s) - thick)], [...G(q, w), h(q, ar.z(q.s))], [...G(p, w), h(p, ar.z(p.s))]])
	}
}

// The structures of the bridges people know, by a word of their names.
const KNOWN = [
	{
		// Ponte da Arrábida (Edgar Cardoso, 1963): a concrete arch of 270 m, the deck carried on it by rows of slim
		// columns.
		match: /Arr[áa]bida/,
		draw(a, line, c, water) {
			const deep = () => 2.6
			const ar = arch(line, water, 14, 54, deep)
			const side = depth([-line.at(line.len / 2).uy, line.at(line.len / 2).ux]) > 0 ? 1 : -1
			const w = side * HALF[c] * 0.55
			piers(a, line, steps(0, line.len, 24).filter((s) => s < ar.s0 - 6 || s > ar.s1 + 6), deep, 1.6)
			const ss = steps(ar.s0, ar.s1, 8)
			// The columns on the arch, then the arch's rib.
			a.line(ss.filter((_, i) => i % 3 === 1).map((s) => [P(line.at(s), w, ar.z(s)), P(line.at(s), w, line.at(s).z - 2)]).filter((l) => l[0][1] - l[1][1] > 3), shade(CONCRETE, 0.9), 1.1)
			const thick = (s) => 3.2 + 2.2 * Math.abs((2 * (s - ar.s0)) / (ar.s1 - ar.s0) - 1)
			a.fill([...ss.map((s) => P(line.at(s), w, ar.z(s))), ...ss.slice().reverse().map((s) => P(line.at(s), w, ar.z(s) - thick(s)))], shade(CONCRETE, 0.84))
			a.line([ss.map((s) => P(line.at(s), w, ar.z(s)))], shade(CONCRETE, 1.02), 0.5)
			archShadow(a, line, ar, w, 5)
			deck(a, line, c, 0, line.len, deep)
		},
	},
	{
		// Ponte do Infante (2003): a very flat, thin concrete arch of 280 m that meets a deep deck in the middle.
		match: /Infante/,
		draw(a, line, c, water) {
			const deep = () => 4.2
			const ar = arch(line, water, 16, 25, deep)
			const side = depth([-line.at(line.len / 2).uy, line.at(line.len / 2).ux]) > 0 ? 1 : -1
			const w = side * HALF[c]
			const ss = steps(ar.s0, ar.s1, 8)
			piers(a, line, steps(ar.s0 + 35, ar.s1 - 35, 35).filter((s) => line.at(s).z - 4.2 - ar.z(s) > 2).concat(steps(0, line.len, 35).filter((s) => s < ar.s0 - 8 || s > ar.s1 + 8)), deep, 1.4)
			a.fill([...ss.map((s) => P(line.at(s), w, ar.z(s))), ...ss.slice().reverse().map((s) => P(line.at(s), w, ar.z(s) - 1.6))], shade(CONCRETE, 0.86))
			archShadow(a, line, ar, w, 2.5)
			deck(a, line, c, 0, line.len, deep)
		},
	},
	{
		// Ponte Luiz I (Théophile Seyrig, 1886): two iron arches of 172 m, deep at the banks and slim at the crown,
		// carrying the upper deck (now the Metro's) on iron columns, with the lower deck hung from them.
		match: /Lu[ií][sz] I\b|Lu[ií][sz] 1|D\. Lu[ií][sz]/,
		draw(a, line, c, water, { low }) {
			const deep = () => 2.2
			if (c !== 5 && c !== 6 && line.at(line.len / 2).z < 30) {
				// The lower deck: hung, so nothing stands in the river under it.
				piers(a, line, steps(0, line.len, 30).filter((s) => s < water[0] - 4 || s > water[1] + 4), deep, 1.4, '#b9b3a6')
				return deck(a, line, c, 0, line.len, deep)
			}
			const ar = arch(line, water, 6, 46, deep)
			const side = depth([-line.at(line.len / 2).uy, line.at(line.len / 2).ux]) > 0 ? 1 : -1
			const w = side * 1.5
			const ss = steps(ar.s0, ar.s1, 7)
			const t = (s) => (s - ar.s0) / (ar.s1 - ar.s0)
			// The lower chord is flatter than the upper one, so the arch is deepest at the banks.
			const upper = (s) => ar.z(s)
			const under = (s) => ar.z(s) - 6 - 11 * Math.pow(Math.abs(2 * t(s) - 1), 2)
			// The masonry piers on the banks and the iron ones beyond them.
			piers(a, line, [ar.s0 - 3, ar.s1 + 3], deep, 6.5, '#cbbfa6')
			piers(a, line, steps(0, line.len, 34).filter((s) => s < ar.s0 - 20 || s > ar.s1 + 20), deep, 2, IRON)
			// The rods the lower deck hangs from.
			if (low !== null) a.line(ss.filter((s) => under(s) > low + 4).map((s) => [P(line.at(s), w, under(s)), P(line.at(s), w, low)]), IRON, 0.3, { alpha: 0.85 })
			// The columns that carry the upper deck on the arch.
			a.line(ss.filter((_, i) => i % 4 === 2).map((s) => [P(line.at(s), w, upper(s)), P(line.at(s), w, line.at(s).z - 2)]).filter((l) => l[0][1] - l[1][1] > 4), IRON, 1)
			// The arch: its two chords and the lattice between them.
			const zig = ss.map((s, i) => P(line.at(s), w, i % 2 ? upper(s) : Math.max(under(s), groundZ(line.at(s)))))
			a.line([zig], IRON, 0.35)
			a.line([ss.map((s) => P(line.at(s), w, upper(s))), ss.map((s) => P(line.at(s), w, Math.max(under(s), groundZ(line.at(s)))))], '#4f5961', 0.8)
			archShadow(a, line, ar, w, 5)
			deck(a, line, c, 0, line.len, deep)
		},
	},
	{
		// Ponte Maria Pia (Eiffel and Seyrig, 1877): an iron arch of 160 m shaped like a crescent, slim at the banks
		// and deep at the crown, the railway's deck on lattice piers. No train has crossed it since 1991.
		match: /Maria Pia/,
		draw(a, line, c, water) {
			const deep = () => 2.4
			const ar = arch(line, water, 4, 42, deep)
			const ss = steps(ar.s0, ar.s1, 7)
			const t = (s) => (s - ar.s0) / (ar.s1 - ar.s0)
			const under = (s) => ar.z(s) - 10 * 4 * t(s) * (1 - t(s))
			piers(a, line, steps(0, line.len, 38).filter((s) => s < ar.s0 - 10 || s > ar.s1 + 10), deep, 2.2, IRON)
			a.line(ss.filter((_, i) => i % 5 === 2).map((s) => [P(line.at(s), 0, ar.z(s)), P(line.at(s), 0, line.at(s).z - 2)]).filter((l) => l[0][1] - l[1][1] > 4), IRON, 1.2)
			a.line([ss.map((s, i) => P(line.at(s), 0, i % 2 ? ar.z(s) : under(s)))], IRON, 0.35)
			a.line([ss.map((s) => P(line.at(s), 0, ar.z(s))), ss.map((s) => P(line.at(s), 0, under(s)))], '#4f5961', 0.8)
			archShadow(a, line, ar, 0, 6)
			deck(a, line, c, 0, line.len, deep)
		},
	},
	{
		// Ponte de São João (Edgar Cardoso, 1991): the railway on a white concrete beam, 250 m between two piers
		// that stand in the river, the beam deeper over each pier.
		match: /S[ãa]o Jo[ãa]o/,
		draw(a, line, c, water) {
			const at = [water[0] + 22, water[1] - 22]
			const deep = (s) => 5 + 8 * Math.max(0, 1 - Math.min(...at.map((p) => Math.abs(s - p))) / 95) ** 2
			piers(a, line, at, deep, 8, '#e4e1d9')
			piers(a, line, steps(0, line.len, 60).filter((s) => s < water[0] - 30 || s > water[1] + 30), deep, 3.5, '#e4e1d9')
			deck(a, line, c, 0, line.len, deep)
		},
	},
]

// The bridges of the map as drawings. Returns them with the labels of the ones that have a name people know;
// `inside(x, y)` says whether a point is on the map.
export function placeBridges(map, inside = () => true) {
	const drawings = []
	const labels = []
	const attempt = (name, make) => {
		try {
			make()
		} catch (e) {
			console.warn(`bridges: ${name || 'a bridge'} could not be drawn`, e)
		}
	}
	const named = new Set()
	const all = (map.bridges || []).map((b) => ({ b, line: course(b), known: KNOWN.find((k) => k.match.test(b.n || '')) }))
	for (const { b, line, known } of all) {
		const mid = line.at(line.len / 2)
		if (!inside(mid.x, mid.y) && !inside(line.at(0).x, line.at(0).y) && !inside(line.at(line.len).x, line.at(line.len).y)) continue
		const water = known && overWater(line)
		if (known && water) {
			// The lower deck of a bridge with two, for what hangs from the upper one.
			const lows = all.filter((o) => o.known === known && o.b.c < 4 && o.line.at(o.line.len / 2).z < 30).map((o) => o.line.at(o.line.len / 2).z)
			attempt(b.n, () => {
				const a = new Art(mid.x, mid.y)
				known.draw(a, line, b.c, water, { low: lows.length ? Math.min(...lows) : null })
				drawings.push(a.done())
			})
			const text = b.n.replace(/^Ponte (de |da |do )?D(om|\.) /, 'Ponte ')
			if (!named.has(known)) {
				named.add(known)
				const top = all.filter((o) => o.known === known).reduce((best, o) => (o.line.at(o.line.len / 2).z > best.line.at(best.line.len / 2).z ? o : best))
				const over = overWater(top.line) || water
				const q = top.line.at((over[0] + over[1]) / 2)
				labels.push({ x: q.x, y: q.y, h: ((q.z - elevation(q.x, q.y)) * TERRAIN_LIFT) / LIFT + 10, text, kind: 'landmark' })
			}
			continue
		}
		// A viaduct: a deck on a pier every 36 m, in pieces.
		const deep = () => (b.c === 0 ? 2.4 : 1.8)
		const cuts = steps(0, line.len, PIECE)
		for (let i = 0; i + 1 < cuts.length; i++) {
			attempt(b.n, () => {
				const q = line.at((cuts[i] + cuts[i + 1]) / 2)
				const a = new Art(q.x, q.y)
				const first = Math.ceil((cuts[i] - 18) / 36) * 36 + 18
				piers(a, line, steps(first, cuts[i + 1] - 0.01, 36).filter((s) => s >= cuts[i] && s < cuts[i + 1]), deep, b.c === 0 ? 2.2 : 1.6)
				deck(a, line, b.c, cuts[i], cuts[i + 1], deep)
				drawings.push(a.done())
			})
		}
	}
	return { drawings, labels }
}

// For each road and track that runs on a bridge, the deck's heights at its points in metres: `roads[class]`, `rail`
// and `metro` map a way's place in its list to them.
export function deckHeights(map) {
	const out = { roads: [new Map(), new Map(), new Map(), new Map()], rail: new Map(), metro: new Map() }
	for (const d of map.decks || []) (d.c < 4 ? out.roads[d.c] : d.c === 4 ? out.rail : out.metro).set(d.i, Float32Array.from(d.z, (v) => v / 10))
	return out
}
