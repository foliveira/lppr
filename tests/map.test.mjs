// public/data/airport.json: the map as it is shipped. scripts/build-map.mjs makes it from OpenStreetMap; these
// tests check what a rebuild could lose without anything else failing.
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { shippedMap } from './drawings.mjs'

// The stations of the Metro inside the map, line by line: all of line A, from Senhor de Matosinhos to Estádio do
// Dragão; line B from Fonte do Cuco as far north as Vilar do Pinheiro; line C from Cândido dos Reis to ISMAI; the
// two of line E's own branch to the airport; line D from Hospital São João to General Torres; and the first two
// of line F past Estádio do Dragão. (Trindade, where the lines cross, is counted once. Câmara de Gaia, Modivas Sul
// and Nau Vitória lie just off the map's south, north and east edges, and the Linha Rosa is still being built.)
const METRO = [
	['Senhor de Matosinhos', 'Mercado', 'Brito Capelo', 'Matosinhos Sul', 'Câmara de Matosinhos', 'Parque Real', 'Pedro Hispano', 'Estádio do Mar', 'Vasco da Gama', 'Senhora da Hora', 'NorteShopping / Sete Bicas', 'Viso', 'Ramalde', 'Francos', 'Casa da Música', 'Carolina Michaelis', 'Lapa', 'Trindade', 'Bolhão', 'Campo 24 de Agosto', 'Heroísmo', 'Campanhã', 'Estádio do Dragão'],
	['Fonte do Cuco', 'Custóias', 'Esposade', 'Crestins', 'Verdes', 'Pedras Rubras', 'Lidador', 'Vilar do Pinheiro'],
	['Cândido dos Reis', 'Pias', 'Araújo', 'Custió', 'Parque Maia', 'Fórum Maia', 'Zona Industrial', 'Mandim', 'Castêlo da Maia', 'ISMAI'],
	['Botica', 'Aeroporto'],
	['Hospital São João', 'IPO', 'Pólo Universitário', 'Salgueiros', 'Combatentes', 'Marquês', 'Faria Guimarães', 'Aliados', 'São Bento', 'Jardim do Morro', 'General Torres'],
	['Contumil', 'Nasoni'],
].flat()

// The Metro stations under the ground: line D's tunnel under the city from Pólo Universitário to São Bento, and
// line A's from Trindade to Campanhã and on to Estádio do Dragão, with Casa da Música under its bus station.
const UNDER = ['Pólo Universitário', 'Salgueiros', 'Combatentes', 'Marquês', 'Faria Guimarães', 'Trindade', 'Aliados', 'São Bento', 'Bolhão', 'Campo 24 de Agosto', 'Heroísmo', 'Campanhã', 'Estádio do Dragão', 'Casa da Música']

// The railway's stations and halts inside the map: the two termini, General Torres across the river on the Norte
// line, and the six of the Linha de Leixões from São Gemil round to Guifões.
const RAIL = ['Porto - São Bento', 'Porto - Campanhã', 'General Torres', 'São Gemil', 'Hospital São João', 'São Mamede de Infesta', 'Arroteia', 'Leça do Balio', 'Guifões']
const HALTS = ['Hospital São João', 'Arroteia', 'Guifões']

describe('the shipped map', () => {
	let map

	before(async () => {
		map = await shippedMap()
	})

	test('has every Metro station inside it, once', () => {
		const names = map.metroStations.map((s) => s.name)
		assert.deepEqual(names.slice().sort(), METRO.slice().sort())
	})

	test('has every railway station and halt inside it', () => {
		assert.deepEqual(map.railStations.map((s) => s.name).sort(), RAIL.slice().sort())
		assert.deepEqual(map.railStations.filter((s) => s.halt).map((s) => s.name).sort(), HALTS.slice().sort())
	})

	test('says which Metro stations are under the ground', () => {
		assert.deepEqual(map.metroStations.filter((s) => s.under).map((s) => s.name).sort(), UNDER.slice().sort())
		assert.ok(map.metroStations.every((s) => s.under === undefined || s.under === 1))
		assert.ok(map.railStations.every((s) => !s.under))
	})

	test('says which tracks run in tunnels, each once', () => {
		for (const [tracks, tunnels] of [[map.rail, map.railTunnel], [map.metro, map.metroTunnel]]) {
			assert.ok(tunnels.length > 0 && tunnels.length < tracks.length)
			assert.equal(new Set(tunnels).size, tunnels.length)
			assert.ok(tunnels.every((i) => Number.isInteger(i) && i >= 0 && i < tracks.length))
		}
	})

	test('has the runway as 17/35, named for the way flown towards the north first', () => {
		assert.deepEqual(map.runway.names, ['35', '17'])
		assert.ok(Math.abs(map.runway.bearing - 348.8) < 0.5)
		// From `a` to `b` is the way the bearing says: north is up the map, where y is less.
		const { a, b } = map.runway
		const flown = ((Math.atan2(b[0] - a[0], a[1] - b[1]) * 180) / Math.PI + 360) % 360
		assert.ok(Math.abs(flown - map.runway.bearing) < 0.5, `${flown}`)
		assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) > 3000)
	})

	test('has the airport at its origin', () => {
		assert.deepEqual(map.origin, { lat: 41.2481, lon: -8.6814 })
		const b = map.bounds
		assert.ok(b.minX < 0 && b.maxX > 0 && b.minY < 0 && b.maxY > 0)
	})

	test('puts each station on the map', () => {
		const b = map.bounds
		for (const s of [...map.metroStations, ...map.railStations]) {
			assert.ok(s.name && s.x > b.minX && s.x < b.maxX && s.y > b.minY && s.y < b.maxY, s.name)
		}
	})
})
