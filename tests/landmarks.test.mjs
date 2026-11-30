// public/landmarks.js: the landmarks' drawings, built against the map as it is shipped. Nothing is painted here; the
// tests check that every landmark still finds its buildings and that what it hands to buildings.js can be painted.
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { placeLandmarks, buildingsAt } from '../public/landmarks.js'
import { shippedMap, warnings, assertPaintable } from './drawings.mjs'

const NAMES = [
	'Torre dos Clérigos',
	'Sé do Porto',
	'Igreja da Lapa',
	'Igreja da Trindade',
	'Igreja de Santo Ildefonso',
	'Câmara Municipal do Porto',
	'Casa da Música',
	'Estádio do Dragão',
	'Super Bock Arena',
	'Serra do Pilar',
	'Terminal de Cruzeiros',
	'Farol de Leça',
	'Castelo do Queijo',
	'Forte de São João da Foz',
	'She Changes',
	// The hospital and the other large buildings dressed by rule (campus.js), one landmark each.
	'Hospital de São João',
	'Palácio da Bolsa',
	'Alfândega',
	'Mercado do Bolhão',
	'Museu de Serralves',
	'IKEA',
]
// One landmark for each name, and one more for the Farolim de Felgueiras, which is drawn without a name.
const LANDMARKS = NAMES.length + 1
// The two lighthouses and She Changes replace no building: each stands at a point of its own.
const FREE = 3

describe('landmarks', () => {
	let map
	let drawings
	let said
	let buildings

	before(async () => {
		map = await shippedMap()
		buildings = map.buildings.length
		;({ result: drawings, said } = warnings(() => placeLandmarks(map, () => true)))
	})

	test('every landmark finds its buildings and is drawn', () => {
		assert.deepEqual(said, [])
		assert.deepEqual(
			map.labels.filter((l) => l.kind === 'landmark').map((l) => l.text),
			NAMES,
		)
		// At least one drawing for each landmark; the hospital and the Alfândega have several.
		assert.ok(drawings.length > LANDMARKS)
		// The Farolim de Felgueiras has no name on the map, and no other label was added.
		assert.ok(!map.labels.some((l) => /Felgueiras/.test(l.text)))
	})

	test('the buildings a landmark replaces are taken out of the map', () => {
		assert.ok(map.buildings.length < buildings)
		assert.ok(buildings - map.buildings.length >= LANDMARKS - FREE)
	})

	test('a landmark never hides a road', async () => {
		const fresh = await shippedMap()
		assert.deepEqual(map.roads, fresh.roads)
	})

	test('the parts a landmark can do without are found too', async () => {
		// The lesser buildings of the hospital and the side ranges of the Alfândega go with the main ones. The
		// building mapped in the court of the Mercado do Bolhão is not the market's, and stays.
		const fresh = await shippedMap()
		const court = [41.149103, -8.607246]
		assert.equal(buildingsAt(fresh, court).length, 2)
		assert.equal(buildingsAt(map, court).length, 1)
		for (const part of [[41.181212, -8.601042], [41.181532, -8.602164], [41.142633, -8.621072], [41.143441, -8.622379]]) {
			assert.equal(buildingsAt(fresh, part).length, 1, `${part}`)
			assert.equal(buildingsAt(map, part).length, 0, `${part}`)
		}
	})

	test('a landmark with no building of its own stands where it is told to', () => {
		// The Farol de Leça, north of the port, by the place its label is given.
		const farol = map.labels.find((l) => l.text === 'Farol de Leça')
		const at = [41.201298, -8.712136]
		assert.ok(Math.abs(farol.x - (at[1] - map.origin.lon) * map.metres.lon) < 0.01)
		assert.ok(Math.abs(farol.y + (at[0] - map.origin.lat) * map.metres.lat) < 0.01)
		assert.equal(farol.h, 52)
		// She Changes hangs over the middle of its roundabout, within a few metres of where it is looked for.
		const net = map.labels.find((l) => l.text === 'She Changes')
		assert.ok(Math.hypot(net.x - (-8.68846 - map.origin.lon) * map.metres.lon, net.y + (41.17334 - map.origin.lat) * map.metres.lat) < 25)
	})

	test('a landmark that would stand off the map is left out', async () => {
		const fresh = await shippedMap()
		const { result, said } = warnings(() => placeLandmarks(fresh, () => false))
		assert.equal(result.length, drawings.length - FREE)
		assert.equal(said.length, FREE)
		assert.ok(said.every((line) => line.includes('left out')))
		assert.ok(['Farol de Leça', 'Farolim de Felgueiras', 'She Changes'].every((name, i) => said[i].includes(name)))
	})

	test('each drawing stands on an outline on the ground, throws a shadow and can be painted', () => {
		// She Changes is a net in the air on three thin poles, and is drawn without a shadow: the one drawing that
		// stands over the place of its label.
		const net = map.labels.find((l) => l.text === 'She Changes')
		const over = (d) => {
			let hit = false
			for (let i = 0, j = d.hull.length - 2; i < d.hull.length; j = i, i += 2) {
				if (d.hull[i + 1] > net.y !== d.hull[j + 1] > net.y && net.x < ((d.hull[j] - d.hull[i]) * (net.y - d.hull[i + 1])) / (d.hull[j + 1] - d.hull[i + 1]) + d.hull[i]) hit = !hit
			}
			return hit
		}
		assert.equal(drawings.filter(over).length, 1)
		for (const d of drawings) {
			assertPaintable(d)
			if (!over(d)) assert.ok(d.shadows.length > 0)
		}
	})

	test('a landmark whose buildings are gone is left out with a warning', () => {
		const again = structuredClone(map)
		// The first run took the landmarks' buildings out of this map, so none of them can be found again.
		const { result, said } = warnings(() => placeLandmarks(again, () => true))
		// All that is drawn again is what needs no building.
		assert.equal(result.length, FREE)
		assert.equal(said.length, LANDMARKS - FREE)
		assert.ok(said.every((line) => line.includes('left out') && line.includes('nothing mapped at')))
	})
})
