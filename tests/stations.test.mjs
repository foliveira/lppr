// public/stations.js: the stations' models. The platforms are checked on tracks drawn by hand, and the models
// against the map as it is shipped. Nothing is painted here.
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { trackFrame, platforms, entranceSpot, railStation, placeStations } from '../public/stations.js'
import { pairs, area, within } from '../public/art.js'
import { shippedMap, assertPaintable, warnings } from './drawings.mjs'

const straight = (...vs) => vs.map((v) => [-300, v, 300, v])
const widths = (p) => [...p.inner.keys()].map((u) => Math.abs(p.outer.get(u) - p.inner.get(u)))

describe('platforms', () => {
	test('two tracks get a side platform each, along the outside of each track', () => {
		const tf = trackFrame(straight(-2, 2), 0, 0)
		const list = platforms(tf)
		assert.deepEqual(list.map((p) => p.side), [-1, 1])
		assert.equal(list[0].inner.get(0), -2 - 1.75)
		assert.equal(list[1].inner.get(0), 2 + 1.75)
		for (const p of list) assert.ok(widths(p).every((w) => w === 5))
	})

	test('tracks far enough apart get an island between them', () => {
		const list = platforms(trackFrame(straight(-10, -6, 6, 10), 0, 0))
		assert.deepEqual(list.map((p) => p.side), [-1, 0, 1])
		const island = list[1]
		assert.equal(island.inner.get(0), -6 + 1.75)
		assert.equal(island.outer.get(0), 6 - 1.75)
	})

	test('a platform ends where its track turns away', () => {
		// The lower track bends off 60 m east of the station.
		const tf = trackFrame([[-300, 0, 60, 0, 300, 120], [-300, 8, 300, 8]], 0, 4)
		const [low] = platforms(tf)
		const us = [...low.inner.keys()]
		assert.ok(Math.max(...us) <= 60 && Math.min(...us) === -110)
	})

	test('no tracks, no frame', () => {
		assert.equal(trackFrame(straight(0), 0, 500), null)
	})
})

describe('the shipped map', () => {
	let map
	let drawings
	let before0

	before(async () => {
		map = await shippedMap()
		before0 = map.buildings.slice()
		const { result, said } = warnings(() => placeStations(map))
		assert.deepEqual(said, [])
		drawings = result
	})

	// How long a drawing's outline on the ground is, corner to corner.
	const reach = (d) => {
		const xs = d.hull.filter((_, i) => i % 2 === 0)
		const ys = d.hull.filter((_, i) => i % 2 === 1)
		return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
	}
	// The Metro stations mapped as the building over them.
	const HALLS = ['Aeroporto', 'Campanhã', 'Casa da Música', 'Estádio do Dragão', 'Trindade']

	test('every station has a model that can be painted', () => {
		// None is left to landmarks.js here.
		const want = map.railStations.length + map.metroStations.length
		assert.equal(drawings.length, want)
		for (const d of drawings) assertPaintable(d)
	})

	test('the Metro stations mapped as buildings above the ground take their building', () => {
		const gone = before0.filter((b) => !map.buildings.includes(b))
		const size = (b) => Math.abs(area(pairs(b[1])))
		const over = (b) => map.metroStations.filter((s) => within(pairs(b[1]), s.x, s.y)).map((s) => s.name)
		const halls = gone.filter((b) => size(b) >= 1500 && over(b).length)
		assert.deepEqual(halls.flatMap(over).sort(), HALLS)
		// Two of them stand high: Trindade's hall and the station at Campanhã.
		assert.deepEqual(gone.filter((b) => b[0] > 8), halls.filter((b) => b[0] > 8))
		assert.equal(gone.filter((b) => b[0] > 8).length, 2)
		// The rest are the low blocks the map has over the platforms, the train shed of São Bento among them.
		assert.ok(gone.length > halls.length)
		assert.ok(gone.filter((b) => !halls.includes(b)).every((b) => b[0] <= 8))
	})

	test('a Metro station under the ground gets an entrance, and one on the surface its platforms', () => {
		// The railway's come first, then the Metro's in the map's order.
		const metro = drawings.slice(map.railStations.length)
		map.metroStations.forEach((s, i) => {
			const d = metro[i]
			if (HALLS.includes(s.name)) assert.ok(reach(d) > 40, s.name)
			// The stair and its sign.
			else if (s.under) assert.ok(reach(d) < 12, `${s.name}: ${reach(d)}`)
			// Platforms for two trams coupled, 76 m at most, and cut short at Carolina Michaelis, where the tracks
			// go under the ground at one end.
			else assert.ok(reach(d) > 40 && reach(d) < 90, `${s.name}: ${reach(d)}`)
		})
		// The railway's are far longer.
		map.railStations.forEach((s, i) => assert.ok(reach(drawings[i]) > 120, `${s.name}: ${reach(drawings[i])}`))
		assert.equal(map.metroStations.filter((s) => s.under && !HALLS.includes(s.name)).length, 10)
		assert.equal(map.metroStations.filter((s) => !s.under).length, 42)
	})

	test('a platform stands beside a track on the surface, and none over a tunnel', async () => {
		const fresh = await shippedMap()
		const under = new Set(fresh.metroTunnel)
		const open = fresh.metro.filter((_, i) => !under.has(i))
		const tunnels = fresh.metro.filter((_, i) => under.has(i))
		// Pedro Hispano, on the street in Matosinhos: a low platform on each side of the two tracks.
		const street = fresh.metroStations.find((s) => s.name === 'Pedro Hispano')
		const made = railStation(open, street, true, true)
		assert.equal(made.rings.length, 2)
		for (const ring of made.rings) {
			const far = Math.max(...ring.map((p) => Math.hypot(p[0] - street.x, p[1] - street.y)))
			assert.ok(far > 30 && far < 45, `${far}`)
		}
		assert.equal(railStation(tunnels, street, true, true), null)
		// The same station as the railway would have it is longer.
		const long = railStation(open, street, true, false)
		assert.ok(Math.max(...long.rings[0].map((p) => Math.hypot(p[0] - street.x, p[1] - street.y))) > 90)
		// Bolhão is deep under its street: the only tracks near it are in the tunnel.
		const deep = fresh.metroStations.find((s) => s.name === 'Bolhão')
		assert.equal(deep.under, 1)
		assert.equal(railStation(open, deep, true, true), null)
		assert.ok(railStation(tunnels, deep, true, true))
	})

	test('the railway stations have platforms under canopies, the halts shelters', async () => {
		const fresh = await shippedMap()
		const under = new Set(fresh.railTunnel)
		const open = fresh.rail.filter((_, i) => !under.has(i))
		const count = Object.fromEntries(fresh.railStations.map((s) => [s.name, railStation(open, s, s.halt === 1).rings.length]))
		// São Bento's tracks fan out between three platforms; the Linha de Leixões is a single track.
		assert.equal(count['Porto - São Bento'], 3)
		assert.ok(count['Porto - Campanhã'] >= 2 && count['General Torres'] === 2)
		for (const name of ['São Gemil', 'São Mamede de Infesta', 'Leça do Balio', 'Guifões', 'Arroteia', 'Hospital São João']) assert.equal(count[name], 1, name)
		// The same platform drawn both ways: a station's long canopy throws more shadow than a halt's shelters,
		// and a halt's lamps and shelters make more lit shapes.
		const drawn = (halt) => railStation(open, fresh.railStations.find((s) => s.name === 'Leça do Balio'), halt).art.done()
		const lit = (d) => d.ops.filter((op) => op.glow).length
		assert.ok(drawn(false).shadows.length > drawn(true).shadows.length)
		assert.ok(lit(drawn(true)) > lit(drawn(false)))
	})

	test('a Metro entrance stands off the road', () => {
		const s = map.metroStations.find((s) => s.name === 'Bolhão')
		const spot = entranceSpot(map, s.x, s.y)
		assert.ok(Math.hypot(spot.x - s.x, spot.y - s.y) <= 60)
		for (const [k, half] of [
			[0, 7.5],
			[1, 5],
			[2, 3.5],
		]) {
			for (const p of map.roads[k]) {
				for (let j = 0; j + 3 < p.length; j += 2) {
					const dx = p[j + 2] - p[j]
					const dy = p[j + 3] - p[j + 1]
					const L = dx * dx + dy * dy || 1
					const t = Math.max(0, Math.min(1, ((spot.x - p[j]) * dx + (spot.y - p[j + 1]) * dy) / L))
					assert.ok(Math.hypot(p[j] + t * dx - spot.x, p[j + 1] + t * dy - spot.y) - half >= 4.5)
				}
			}
		}
	})
})
