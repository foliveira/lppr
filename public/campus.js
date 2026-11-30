// The large buildings that are known by name more than by shape: Hospital de São João, the Palácio da Bolsa, the
// Alfândega, the Mercado do Bolhão, the Museu de Serralves and IKEA.
//
// They are landmarks of another kind (see landmarks.js): every building keeps the footprint the map has for it and
// is dressed by rule, in the stone, render or glass of the real one and at its real height, which the map seldom
// knows. `s.more` can add parts made by hand on top of that.
import { Art, frame, box, inset, within, spans, chance, shade, farFirst, range } from './art.js'

const LIT = 'rgb(255 214 150 / 0.22)' // lit glass at night
const PANE = '#7a8690' // a window in a pale wall
const GLASS = '#86a3b1'

// ---------------------------------------------------------------- how a building is dressed

// Each of these gives the height of the roof in metres, and `o` changes the rest.
//
// Pale stone or render with a window in every bay of every floor: the buildings of the 1930s to the 1960s.
const stone = (top, o = {}) => ({ top, wall: '#ebe6d9', roof: '#e7e2d6', edge: '#f8f5ee', storey: 3.7, plinth: { to: 1.2, colour: '#d2ccbd' }, windows: { every: 3.4, width: 1.1, tall: 1.8, colour: PANE }, ...o })
// A band of glass along every floor, between bands of wall: the buildings from the 1970s on.
const banded = (top, wall, o = {}) => ({ top, wall, roof: '#e5e3dc', edge: '#f8f7f2', storey: 3.5, ribbon: { tall: 1.5, colour: GLASS, bay: 7 }, ...o })
// A wall of glass in a grid of mullions.
const glazed = (top, glass, o = {}) => ({ top, wall: glass, lit: true, roof: '#d5d7d6', edge: '#eef0ef', storey: 3.6, grid: { colour: '#c9d6dc', bay: 3 }, house: '#dcdad3', ...o })
// A low hall, canteen or workshop: plain walls under a strip of glass, and a bare roof.
const hall = (top, wall, o = {}) => ({ top, wall, roof: '#cfd2d1', edge: '#eceeed', clerestory: { tall: 1.2, colour: GLASS }, plant: 0, houses: false, ...o })

// What is on the walls of a building dressed as `s`, from `from` metres up to `to`: what Art.wall takes.
function facade(s, from, to) {
	const o = { bands: [], rows: [], posts: [] }
	if (s.lit) o.glow = s.lit === true ? LIT : s.lit
	const storey = s.storey || 3.5
	const crown = s.crown ? s.crown.tall : 0
	let foot = from
	if (s.plinth && from === 0) {
		foot = s.plinth.to
		o.bands.push({ from: 0, to: foot, colour: s.plinth.colour, ...(s.plinth.glass ? { glow: LIT } : {}) })
		if (s.plinth.piers) o.posts.push({ from: 0, to: foot, every: s.plinth.piers, colour: shade(s.wall, 0.88), width: 0.7 })
	}
	if (s.windows) {
		// One row of windows for each floor that fits under the roof.
		const sills = range(foot + 1, to - crown - s.windows.tall - 0.5, storey)
		if (sills.length) o.posts.push({ at: sills, ...s.windows })
	}
	if (s.ribbon) {
		const sills = range(foot + 1, to - crown - s.ribbon.tall - 0.4, storey)
		for (const h of sills) o.bands.push({ from: h, to: h + s.ribbon.tall, colour: s.ribbon.colour, glow: LIT })
		// The piers that cut the bands into bays.
		if (s.ribbon.bay && sills.length) o.posts.push({ at: sills, tall: s.ribbon.tall, every: s.ribbon.bay, colour: shade(s.wall, 0.88), width: 0.5 })
	}
	if (s.grid) {
		o.rows.push({ at: range(foot + storey, to - crown - 0.5, storey), colour: s.grid.colour, width: 0.3, alpha: 0.8 })
		o.posts.push({ from: foot, to: to - crown, every: s.grid.bay, colour: s.grid.colour, width: 0.22, alpha: 0.7 })
		if (s.grid.fins) o.posts.push({ from: foot, to: to - crown, every: s.grid.fins, colour: s.grid.fin, width: 0.9 })
	}
	if (s.clerestory) o.bands.push({ from: to - crown - 0.6 - s.clerestory.tall, to: to - crown - 0.6, colour: s.clerestory.colour, glow: LIT })
	if (s.joints) o.posts.push({ from: foot, to: to - crown, every: s.joints, colour: shade(s.wall, 0.9), width: 0.25 })
	if (s.crown) o.bands.push({ from: to - crown, to, colour: s.crown.colour })
	return o
}

// What stands on a flat roof, set out along the building's own lines: the houses over the lifts and stairs, and
// plant in low grey casings, each where a number made from its place says. `s.plant` is how much of the roof
// carries plant; `s.houses` false leaves the houses out.
function rooftop(a, f, rings, s) {
	const share = s.plant ?? 0.4
	if (!share && s.houses === false) return
	const on = (x, y) => within(rings[0], x, y) && !rings.slice(1).some((r) => within(r, x, y))
	// Whether something `hu` by `hv` metres each way from (u, v), and a walk round it, is on the roof.
	const SPOTS = [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]
	const fits = (u, v, hu, hv) => SPOTS.every(([p, q]) => on(...f.at(u + p * (hu + 1.6), v + q * (hv + 1.6))))
	const seed = Math.round(Math.abs(f.cx) + Math.abs(f.cy))
	const houses = []
	const plant = []
	let i = 0
	for (const u of range(-f.L / 2 + 6, f.L / 2 - 6, 12)) {
		i++
		let j = 0
		for (const [v0, v1] of spans(f, rings, u)) {
			j++
			if (v1 - v0 < 9) continue
			const v = (v0 + v1) / 2
			const c = chance(seed + i, j)
			if (s.houses !== false && c > 0.8 && fits(u, v, 3.4, 2.4)) houses.push(box(f, u - 3.4, u + 3.4, v - 2.4, v + 2.4))
			else if (c < share && fits(u, v, 2.6, 1.5)) plant.push(box(f, u - 2.6, u + 2.6, v - 1.5, v + 1.5))
		}
	}
	a.shadowOn(plant, s.top, 1.8)
	a.shadowOn(houses, s.top, 3)
	a.blocks(plant, s.top, s.top + 1.8, '#c3c6c5', { roof: '#d8dad8' })
	for (const r of farFirst(houses, (r) => r[0])) a.block(r, s.top, s.top + 3, s.house || s.wall, { roof: s.roof })
}

// A part that stands on the roof of a building dressed as `s`, or rises above the rest of it: a block on `ring`
// from the roof up to `top`, dressed the same way unless `o` changes it.
function raised(a, ring, s, top, o = {}) {
	const style = { ...s, ...o }
	a.block(ring, s.top, top, style.wall, { roof: style.roof, edge: style.edge, ...facade(style, s.top, top) })
}

// One building of the map (`b`: its rings and the height the map has) as a drawing, dressed as `s` says. `s.more`
// adds the parts made by hand, and `s.towards` turns the building's frame for them.
function dress(b, s) {
	const rings = b.rings
	const f = frame(rings[0], s.towards)
	const a = new Art(f.cx, f.cy)
	a.outline(rings[0])
	a.block(rings, 0, s.top, s.wall, { roof: s.roof, edge: s.edge, ...(s.yard ? { floor: s.yard } : {}), ...facade(s, 0, s.top) })
	// The inner edge of the parapet round the roof, and round the patios.
	const parapet = [inset(rings[0], 1.1), ...rings.slice(1).map((r) => inset(r, -1.1))]
	a.line(parapet.map((r) => [...r, r[0]].map((p) => a.at(...p, s.top))), shade(s.roof, 0.9), 0.25)
	rooftop(a, f, rings, s)
	if (s.more) s.more(a, b, f, s)
	return a
}

// A landmark of several buildings. `parts` lists them as [latitude, longitude, how it is dressed], the main one
// first: that one must be on the map and carries the name, and the others are drawn where the map has them.
function school(name, parts) {
	const claims = {}
	const extras = {}
	parts.forEach(([lat, lon], i) => ((i ? extras : claims)['b' + i] = [lat, lon]))
	return {
		name,
		claims,
		extras,
		build(found) {
			const drawings = []
			parts.forEach(([, , s], i) => {
				// A building mapped twice is drawn once.
				const b = found['b' + i][0]
				if (b) drawings.push(dress(b, s))
			})
			const main = parts[0][2]
			const f = frame(found.b0[0].rings[0])
			return { drawings, label: { x: f.cx, y: f.cy, h: (main.peak || main.top) + 6 } }
		},
	}
}

// ---------------------------------------------------------------- the buildings

const GRANITE = '#d3ccbc'
// The wards are lit all night, more faintly than glass.
const ward = (top, o = {}) => stone(top, { wall: '#e6dfcf', roof: '#dcd6c8', storey: 3.6, lit: 'rgb(255 214 150 / 0.12)', ...o })
// Granite with tall windows under a tiled roof: the public buildings of the nineteenth century.
const palace = (top, o = {}) => stone(top, { wall: GRANITE, roof: '#c98a68', edge: '#e9c9b4', storey: 4.6, plinth: { to: 1.6, colour: '#bdb5a3' }, windows: { every: 3.8, width: 1.2, tall: 2.6, colour: PANE }, plant: 0, houses: false, ...o })

export const CAMPUSES = [
	// The city's main hospital, at the end of Metro line D: two long blocks of wards and the lower buildings round them.
	school('Hospital de São João', [
		[41.180707, -8.601312, ward(32)],
		[41.181212, -8.601042, ward(32)],
		[41.181532, -8.602164, ward(16)],
		[41.180292, -8.602839, banded(10, '#e4e0d6', { yard: '#cfd5c0' })],
		[41.181063, -8.603222, banded(8, '#e9e6de', { houses: false })],
	]),
	// The stock exchange palace, round its glazed Pátio das Nações.
	school('Palácio da Bolsa', [[41.141316, -8.616003, palace(19, { yard: '#9fc3cf', peak: 24 })]]),
	// The old customs house on the river, now a congress centre: three long granite ranges.
	school('Alfândega', [
		[41.143016, -8.621651, palace(15)],
		[41.142633, -8.621072, palace(13)],
		[41.143441, -8.622379, palace(13)],
	]),
	// The market hall of 1914, round its open courts.
	school('Mercado do Bolhão', [[41.148719, -8.607171, palace(12, { wall: '#e3d9c4', yard: '#d9d3c3', storey: 5 })]]),
	// Siza's museum in its park: long, low and white.
	school('Museu de Serralves', [[41.15905, -8.659286, hall(10, '#f4f3ee', { roof: '#e6e5df', clerestory: { tall: 1, colour: GLASS } })]]),
	// The blue box beside the motorway north of Leixões.
	school('IKEA', [[41.210301, -8.688187, { top: 14, wall: '#2a5ea8', roof: '#cfd3d5', edge: '#f2cf3a', crown: { tall: 1.2, colour: '#f2cf3a' }, plant: 0.3, houses: false }]]),
]
