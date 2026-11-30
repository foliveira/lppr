// The airport's own buildings, drawn in detail in place of the plain blocks: the terminals with their glazing and
// what stands on their roofs, the jet bridges, the hangars with their doors, the car parks with their decks and
// parked cars, the cargo sheds, and the control tower.
//
// They are drawings like the landmarks (see art.js), but made by rule from each building's footprint instead of by
// hand for one building, as nobody knows a hangar by its shape. The terminals, the hangars and the tower come from
// the map's own lists, and so do the jet bridges; the other buildings are claimed by a point inside them, as the
// landmarks claim theirs. A terminal that is still a building site stays a plain block.
import { VIEWER } from './iso.js'
import { Art, pairs, area, clockwise, centroid, frame, box, inset, within, spans, polygon, chance, farFirst, range } from './art.js'
import { buildingsAt, footprint } from './landmarks.js'

const GLOW = 'rgb(255 226 170 / 0.42)' // lit glass at night
const SKY = '#9fc6d6' // roof lights
const closed = (ring) => [...ring, ring[0]]

// Whether (x, y) is on a footprint: inside its outer ring and in none of its courtyards.
const on = (rings, x, y) => within(rings[0], x, y) && !rings.slice(1).some((r) => within(r, x, y))
// Whether something `hu` by `hv` metres each way from (u, v) of a frame, and `m` metres round it, is on a footprint.
const SPOTS = [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]
const clear = (rings, f, u, v, hu, hv, m) => SPOTS.every(([a, b]) => on(rings, ...f.at(u + a * (hu + m), v + b * (hv + m))))

// Lines across a roof at `top` metres, every `every` metres along the frame: the seams of its sheets.
function seams(a, f, rings, top, every, colour) {
	const lines = []
	for (const u of range(-f.L / 2 + every / 2, f.L / 2 - 1, every)) {
		for (const [v0, v1] of spans(f, rings, u)) if (v1 - v0 > 5) lines.push([a.at(...f.at(u, v0 + 1.2), top), a.at(...f.at(u, v1 - 1.2), top)])
	}
	a.line(lines, colour, 0.18, { alpha: 0.75 })
}

// What stands on a wide flat roof, set out along the building's own lines: roof lights, air handlers in grey
// casings and vents, each where a number made from its place says. `share` is how much of the roof carries
// something.
function plant(a, f, rings, top, share = 0.6) {
	const lights = []
	const units = []
	const vents = []
	let i = 0
	for (const u of range(-f.L / 2 + 8, f.L / 2 - 8, 15)) {
		i++
		let j = 0
		for (const [v0, v1] of spans(f, rings, u)) {
			const w = v1 - v0
			if (w < 13) continue
			const n = Math.max(1, Math.floor((w - 6) / 13))
			for (let k = 0; k < n; k++) {
				j++
				const v = v0 + (w * (k + 0.5)) / n
				const c = chance(i, j) / share
				if (c < 0.45 && clear(rings, f, u, v, 4.5, 2.2, 2)) lights.push(box(f, u - 4.5, u + 4.5, v - 2.2, v + 2.2))
				else if (c < 0.82 && clear(rings, f, u, v, 2.8, 1.8, 2)) units.push(box(f, u - 2.8, u + 2.8, v - 1.8, v + 1.8))
				else if (c < 1 && clear(rings, f, u, v, 1, 1, 2)) vents.push(box(f, u - 1, u + 1, v - 1, v + 1))
			}
		}
	}
	// A roof light is a low kerb with a pane on it, crossed by two glazing bars.
	a.blocks(lights, top, top + 0.5, '#e6e9e9', { roof: SKY, glow: GLOW })
	a.line(lights.flatMap((r) => [1 / 3, 2 / 3].map((t) => [[0, 1], [3, 2]].map(([p, q]) => a.at(r[p][0] + (r[q][0] - r[p][0]) * t, r[p][1] + (r[q][1] - r[p][1]) * t, top + 0.5)))), '#eef3f4', 0.2)
	a.shadowOn(units, top, 2.2)
	a.shadowOn(vents, top, 3)
	a.blocks(units, top, top + 2.2, '#b6bcc0', { roof: '#cbd0d3' })
	a.line(units.map((r) => [a.at(...centroid([r[0], r[1]]), top + 2.2), a.at(...centroid([r[2], r[3]]), top + 2.2)]), '#a3aaae', 0.2)
	a.blocks(vents, top, top + 3, '#c6cacc', { roof: '#9aa1a6' })
}

// A terminal: walls of pale panels over a plinth, a tall band of glass between them with its mullions and a floor
// line, and a roof of seamed metal with a parapet, roof lights and plant.
function terminal(t) {
	const rings = t.rings.map(pairs)
	const f = frame(rings[0])
	const a = new Art(f.cx, f.cy)
	a.outline(rings[0])
	const TOP = t.h
	const sill = TOP * 0.25
	const head = TOP * 0.74
	a.block(rings, 0, TOP, '#e4e8ea', {
		roof: '#eceeec',
		edge: '#ffffff',
		bands: [
			{ from: 0, to: sill - 0.8, colour: '#b3babe' },
			{ from: sill, to: head, colour: '#7fa5b9', glow: GLOW },
		],
		rows: [
			{ at: [(sill + head) / 2], colour: '#e9f0f3', width: 0.3 },
			{ at: [head], colour: '#f8fafa', width: 0.35 },
		],
		posts: [
			{ from: sill, to: head, every: 3, colour: '#dbe7ec', width: 0.22, alpha: 0.85 },
			{ from: 0, to: TOP, every: 12, colour: '#cbd2d6', width: 0.4 },
			{ from: 0.3, to: sill - 1.4, every: 12, colour: '#6d7880', width: 1.8 },
		],
	})
	a.line([closed(inset(rings[0], 1.4)).map((p) => a.at(...p, TOP))], '#cfd4d6', 0.22)
	seams(a, f, rings, TOP, 7.5, '#d6dadb')
	plant(a, f, rings, TOP)
	return a
}

// A shed of ribbed metal: a hangar, or a cargo building. One with a plain rectangle for a footprint gets a low
// curved roof; any other a flat one with seams and a line of roof lights. `doors` are the walls ([p, q] each) that
// open for aircraft, and `docks` puts a row of loading doors along every wall instead.
function shed(rings, top, { doors = [], docks = false } = {}) {
	const ring = clockwise(rings[0])
	const f = frame(ring)
	const a = new Art(f.cx, f.cy)
	a.outline(ring)
	const METAL = '#bcc5cb'
	const plain = rings.length === 1 && ring.length <= 6 && Math.abs(area(ring)) > 0.9 * f.L * f.W && f.W > 14
	const eave = plain ? top * 0.8 : top
	a.block(rings, 0, eave, METAL, {
		roof: '#cdd4d9',
		edge: '#e9edef',
		bands: { from: 0, to: 1.3, colour: '#8d979e' },
		rows: { at: [eave - 1.6], colour: '#a5aeb5', width: 0.3 },
		posts: [{ from: 1.3, to: eave, every: 2.4, colour: '#aab3ba', width: 0.18, alpha: 0.8 }, ...(docks ? [{ from: 0.4, to: 4.4, every: 7, colour: '#59646c', width: 3.4 }] : [])],
	})
	for (const [p, q] of doors) {
		// The doors: tall leaves that slide past each other, with a strip of windows across them.
		const len = Math.hypot(q[0] - p[0], q[1] - p[1])
		const part = (t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
		const high = eave * 0.74
		a.wall([part(0.05), part(0.95)], 0, high, '#929da6', {
			bands: { from: high * 0.52, to: high * 0.66, colour: '#6f93a5', glow: GLOW },
			rows: { at: [high], colour: '#e6eaec', width: 0.5 },
			posts: { from: 0, to: high, every: (len * 0.9) / Math.max(2, Math.round(len / 11)), colour: '#6f7b85', width: 0.35 },
		})
	}
	if (plain) {
		a.vault(f, [-f.L / 2, f.L / 2], [-f.W / 2, f.W / 2], eave, top - eave + 1.5, '#cdd4d9', { steps: Math.max(4, Math.round(f.L / 7)), arcs: 8, flat: 0.8, ribs: 1, lineColour: '#b0b9c0', lineWidth: 0.18, gable: METAL })
		return a
	}
	seams(a, f, rings, top, 6, '#b4bdc4')
	// Roof lights in a line along the middle of each stretch of roof.
	const lights = []
	for (const u of range(-f.L / 2 + 7, f.L / 2 - 7, 12)) {
		for (const [v0, v1] of spans(f, rings, u)) {
			const v = (v0 + v1) / 2
			if (v1 - v0 > 22 && clear(rings, f, u, v, 4, 1.6, 2)) lights.push(box(f, u - 4, u + 4, v - 1.6, v + 1.6))
		}
	}
	a.blocks(lights, top, top + 1.2, '#aeb7be', { roof: SKY, glow: GLOW })
	return a
}

// The walls of a hangar that look onto an apron: where its aircraft go in and out.
function hangarDoors(ring, aprons) {
	const r = clockwise(ring)
	const doors = []
	for (let i = 0; i < r.length; i++) {
		const p = r[i]
		const q = r[(i + 1) % r.length]
		const len = Math.hypot(q[0] - p[0], q[1] - p[1])
		if (len < 28) continue
		// Outwards from a clockwise ring's edge. A door on a wall turned away from the viewer is not drawn.
		const nx = (q[1] - p[1]) / len
		const ny = (p[0] - q[0]) / len
		if (nx * VIEWER[0] + ny * VIEWER[1] < 0.05) continue
		const out = [(p[0] + q[0]) / 2 + nx * 25, (p[1] + q[1]) / 2 + ny * 25]
		if (aprons.some((apron) => within(apron, ...out))) doors.push([p, q])
	}
	return doors
}

// A car park of several open decks: bands of parapet and of shade, and on the top deck the lanes and parked cars.
const CARS = ['#f1f1ee', '#c9ced2', '#9aa2a9', '#5c6570', '#30363d', '#a3524a', '#4d7096']
function carPark({ rings, h }) {
	const f = frame(rings[0])
	const a = new Art(f.cx, f.cy)
	a.outline(rings[0])
	const decks = Math.max(2, Math.round(h / 3))
	const TOP = decks * 3
	const PARAPET = '#dcd9d0'
	a.block(rings, 0, TOP, PARAPET, {
		roof: '#b9bab6',
		edge: '#efeee9',
		bands: range(0, decks - 1, 1).map((k) => ({ from: k * 3 + 1.2, to: k * 3 + 2.75, colour: '#565b5f' })),
		posts: { from: 0, to: TOP, every: 8, colour: PARAPET, width: 0.7 },
	})
	// Lanes every 16 m, with a row of bays along each side of every lane and a car in two of every five.
	const lanes = []
	const cars = CARS.map(() => [])
	let i = 0
	for (const u of range(-f.L / 2 + 9, f.L / 2 - 8, 16)) {
		i++
		for (const [v0, v1] of spans(f, rings, u)) {
			if (v1 - v0 < 12) continue
			lanes.push([a.at(...f.at(u, v0 + 2), TOP), a.at(...f.at(u, v1 - 2), TOP)])
			let j = 0
			for (const v of range(v0 + 4, v1 - 4, 2.7)) {
				for (const side of [-1, 1]) {
					j++
					const c = chance(i, j)
					if (c < 0.42 && clear(rings, f, u + side * 5.2, v, 2.2, 0.95, 0.6)) cars[Math.floor((c / 0.42) * CARS.length)].push(box(f, u + side * 5.2 - 2.2, u + side * 5.2 + 2.2, v - 0.95, v + 0.95))
				}
			}
		}
	}
	a.line(lanes, '#e9e9e4', 0.3, { alpha: 0.7 })
	a.shadowOn(cars.flat(), TOP, 1.4)
	cars.forEach((list, k) => a.blocks(list, TOP, TOP + 1.4, CARS[k]))
	return a
}

// The control tower: a slim shaft of concrete on a low base, widening under a gallery, and on it the cab, its glass
// leaning outwards, under a red roof with the aerials.
function tower({ x, y, h, rings }) {
	const ring = pairs(rings[0])
	const R = Math.max(3, Math.sqrt(Math.abs(area(ring)) / Math.PI))
	const a = new Art(x, y)
	const CAB = Math.max(h, 30) // the cab's floor
	const CONCRETE = '#e6e3db'
	const base = polygon(8, R * 2.1, x, y, Math.PI / 8)
	a.block(base, 0, 5.5, '#dedbd2', { roof: '#cfccc3', edge: '#f1efe9', bands: { from: 1, to: 3.6, colour: '#7f97a4', glow: GLOW }, posts: { from: 1, to: 3.6, every: 2.4, colour: '#dedbd2', width: 0.35 } })
	a.turned(x, y, [[R, 0], [R, CAB - 5]], CONCRETE)
	// A slit of window at every landing of the stair, on the side that is seen.
	const turn = Math.atan2(VIEWER[1], VIEWER[0]) + 0.7
	const stair = [x + R * Math.cos(turn), y + R * Math.sin(turn)]
	a.line(range(8, CAB - 8, 3.4).map((z) => [a.at(...stair, z), a.at(...stair, z + 1.5)]), '#7d8a92', 0.5)
	a.cast(polygon(10, R, x, y), 0, CAB - 5)
	a.turned(x, y, [[R, CAB - 5], [R * 2.05, CAB - 0.8], [R * 2.25, CAB - 0.8], [R * 2.25, CAB]], '#f3f1eb')
	a.line([a.circle(x, y, R * 2.25, CAB + 1.1).slice(0, 21)], '#f6f5f0', 0.3)
	a.turned(x, y, [[R * 1.6, CAB], [R * 1.95, CAB + 3.6]], '#5f8698', { glow: 'rgb(255 226 170 / 0.45)' })
	const low = a.circle(x, y, R * 1.6, CAB, 40)
	const high = a.circle(x, y, R * 1.95, CAB + 3.6, 40)
	a.line(range(1, 19, 2).map((k) => [low[k], high[k]]), '#dfe9ed', 0.25)
	a.turned(x, y, [[R * 2.15, CAB + 3.6], [R * 2.15, CAB + 4.3], [R * 1.2, CAB + 5.4]], '#c8452f', { cap: '#b53d29' })
	a.cast(polygon(10, R * 2.2, x, y), CAB - 1, CAB + 4.3)
	// The aerials, and the red light on the tallest.
	a.line([[-0.5, 4], [0.4, 7.5], [0.9, 3]].map(([d, up]) => [a.at(x + d * R, y, CAB + 5.2), a.at(x + d * R, y, CAB + 5.2 + up)]), '#eceeee', 0.3)
	a.fill(a.circle(x + 0.4 * R, y, 0.5, CAB + 12.7, 8), '#e2473a', { glow: 'rgb(255 80 60 / 0.9)' })
	a.stand(base)
	return { art: a, label: { x, y, h: CAB + 13, text: 'Torre de Controlo', kind: 'landmark' } }
}

// How far a point is from the nearest wall of a ring.
function toWall(ring, [x, y]) {
	let best = Infinity
	for (let i = 0; i < ring.length; i++) {
		const [ax, ay] = ring[i]
		const [bx, by] = ring[(i + 1) % ring.length]
		const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)))
		best = Math.min(best, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)))
	}
	return best
}

// A jet bridge, along the line the map has for it: from the terminal's wall a short fixed link to a round turning
// head on a column, then the glazed tunnel in two lengths, the outer one sliding over the inner, carried near its
// end by a wheeled leg, and at the aircraft the cab with its dark hood. `walls` are the terminals' outer rings,
// which tell the terminal's end of the line from the aircraft's. A line that ends inside a terminal is not a
// bridge to an aircraft and is left as it is.
function jetBridge(line, walls) {
	let pts = []
	for (let i = 0; i + 1 < line.length; i += 2) pts.push([line[i], line[i + 1]])
	const off = (p) => Math.min(...walls.map((ring) => toWall(ring, p)))
	if (off(pts.at(-1)) < off(pts[0])) pts = pts.reverse()
	if (pts.length < 2 || walls.some((ring) => within(ring, ...pts.at(-1)))) return null
	const cum = [0]
	for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
	const length = cum.at(-1)
	if (length < 10) return null
	// The point `s` metres along the line, and the way the line runs there.
	const along = (s) => {
		let i = 1
		while (i < pts.length - 1 && cum[i] < s) i++
		const span = cum[i] - cum[i - 1] || 1
		const t = (s - cum[i - 1]) / span
		const d = [(pts[i][0] - pts[i - 1][0]) / span, (pts[i][1] - pts[i - 1][1]) / span]
		return { p: [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t], d }
	}
	const [mx, my] = along(length / 2).p
	const a = new Art(mx, my)
	const DECK = 4 // the tunnel's floor, in metres above the apron
	const ROOF = DECK + 2.7
	const SKIN = '#e8ecee'
	const HEAD = 2.8 // where the turning head stands, from the wall
	// A length of tunnel from `from` to `to` metres along the line, `half` its half width, bending where the line does.
	const tube = (from, to, half) => {
		const stops = [from, ...cum.filter((s) => s > from + 0.5 && s < to - 0.5), to]
		const left = []
		const right = []
		stops.forEach((s, k) => {
			const here = along(Math.min(length, Math.max(0, s)))
			// At a bend the wall follows the line before it and after it alike.
			const next = along(Math.min(length, s + 0.3)).d
			const prev = along(Math.max(0, s - 0.3)).d
			const d = k === 0 ? next : k === stops.length - 1 ? prev : [(next[0] + prev[0]) / 2, (next[1] + prev[1]) / 2]
			const len = Math.hypot(d[0], d[1]) || 1
			const p = [here.p[0] + (here.d[0] * (s - Math.min(length, Math.max(0, s)))), here.p[1] + (here.d[1] * (s - Math.min(length, Math.max(0, s))))]
			left.push([p[0] - (d[1] / len) * half, p[1] + (d[0] / len) * half])
			right.push([p[0] + (d[1] / len) * half, p[1] - (d[0] / len) * half])
		})
		return clockwise([...left, ...right.reverse()])
	}
	const glazed = (ring, extra = {}) =>
		a.block(ring, DECK, ROOF, SKIN, {
			roof: '#f5f7f7',
			bands: { from: DECK + 0.9, to: DECK + 2, colour: '#7fa5b9', glow: GLOW },
			posts: { from: DECK + 0.9, to: DECK + 2, every: 2.4, colour: SKIN, width: 0.3 },
			rows: { at: [ROOF], colour: '#ffffff', width: 0.25 },
			...extra,
		})
	const drum = ([x, y], r, colour) => {
		a.turned(x, y, [[r, DECK - 0.3], [r, ROOF + 0.3]], colour, { cap: '#f5f7f7' })
		a.line([a.circle(x, y, r, DECK + 1.5).slice(0, 21)], '#7fa5b9', 0.9)
		a.cast(polygon(8, r, x, y), DECK - 0.3, ROOF + 0.3)
	}
	const split = HEAD + (length - HEAD) * 0.5
	const leg = along(length * 0.76)
	const end = along(length)
	const parts = [
		{ at: along(HEAD / 2).p, draw: () => glazed(tube(0, HEAD, 1.3)) },
		{
			at: along(HEAD).p,
			draw: () => {
				const [x, y] = along(HEAD).p
				a.turned(x, y, [[0.8, 0], [0.8, DECK]], '#c3c9cd')
				a.cast(polygon(6, 0.8, x, y), 0, DECK)
				drum([x, y], 2.4, SKIN)
			},
		},
		{ at: along((HEAD + split) / 2).p, draw: () => glazed(tube(HEAD + 1.6, split + 0.6, 1.25)) },
		{
			// The wheeled leg stands under the outer length, and is painted before it.
			at: along((split + length) / 2).p,
			draw: () => {
				const across = [-leg.d[1], leg.d[0]]
				const foot = clockwise([-1, 1].flatMap((su) => [-1, 1].map((sv) => [leg.p[0] + leg.d[0] * 0.5 * su + across[0] * 1.9 * sv * su, leg.p[1] + leg.d[1] * 0.5 * su + across[1] * 1.9 * sv * su])))
				a.block(foot, 0, 1, '#3c434a', { roof: '#4a5259' })
				for (const sv of [-1, 1]) {
					const post = polygon(4, 0.35, leg.p[0] + across[0] * 1.4 * sv, leg.p[1] + across[1] * 1.4 * sv, Math.PI / 4)
					a.block(post, 1, DECK, '#aab2b8')
				}
				glazed(tube(split, length - 1.4, 1.5))
			},
		},
		{
			at: end.p,
			draw: () => {
				drum(end.p, 2, SKIN)
				// The hood that closes on the aircraft's door: a dark box on the cab's far side.
				const hood = tube(length + 0.9, length + 2.6, 1.5)
				a.block(hood, DECK + 0.1, ROOF - 0.1, '#3c434a', { roof: '#4a5259' })
			},
		},
	]
	for (const part of farFirst(parts, (part) => part.at)) part.draw()
	a.stand(tube(0, length + 2.6, 1.6))
	a.against()
	return a
}

// The other buildings of the airport that are drawn: a point inside each, and how it is drawn.
const OTHERS = []

// Takes the airport's buildings out of the map, adds the tower's label, and returns their drawings.
export function placeAirport(map) {
	const drawings = []
	const attempt = (what, make) => {
		try {
			return make()
		} catch (e) {
			console.warn(`airport: ${what} could not be drawn`, e)
			return null
		}
	}
	const keep = (list, what, make) =>
		list.filter((item) => {
			const art = attempt(what, () => make(item))
			if (art) drawings.push(art.done())
			return !art
		})
	// The bridges first: they need the walls of every terminal, built or not.
	const walls = map.terminals.map((t) => pairs(t.rings[0]))
	map.jetBridges = keep(map.jetBridges || [], 'a jet bridge', (line) => jetBridge(line, walls))
	map.terminals = keep(map.terminals, 'a terminal', (t) => (t.works ? null : terminal(t)))
	const aprons = map.apron.map((rings) => pairs(rings[0]))
	map.hangars = keep(map.hangars, 'a hangar', (h) => {
		const rings = h.rings.map(pairs)
		return shed(rings, h.h, { doors: hangarDoors(rings[0], aprons) })
	})
	if (map.tower) {
		const made = attempt('the tower', () => tower(map.tower))
		if (made) {
			drawings.push(made.art.done())
			// The map may name the tower too: that name gives way to this one, at the tower's top.
			map.labels = map.labels.filter((l) => !(l.kind === 'building' && Math.hypot(l.x - made.label.x, l.y - made.label.y) < 10))
			map.labels.push(made.label)
			map.tower = null
		}
	}
	const gone = new Set()
	for (const { at, draw } of OTHERS) {
		const hits = buildingsAt(map, at)
		if (!hits.length) continue
		const art = attempt('a building', () => draw(footprint(map.buildings[hits[0]])))
		if (!art) continue
		drawings.push(art.done())
		for (const i of hits) gone.add(i)
	}
	map.buildings = map.buildings.filter((_, i) => !gone.has(i))
	return drawings
}
