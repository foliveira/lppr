// public/campus.js: the hospital and the schools, built against the map as it is shipped. Nothing is painted here;
// the tests check that every building is found and that what is made of it can be painted.
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { CAMPUSES } from '../public/campus.js'
import { buildingsAt, footprint } from '../public/landmarks.js'
import { isoV, LIFT } from '../public/iso.js'
import { shippedMap, assertPaintable } from './drawings.mjs'

// How far a drawing rises above its own ground, in iso units: from the far edge of its outline up to its top.
const rise = (a) => {
	const d = a.done()
	let top = Infinity
	for (const op of d.ops) for (const p of op.polys) for (let i = 1; i < p.length; i += 2) top = Math.min(top, p[i])
	let far = Infinity
	for (let i = 0; i < d.hull.length; i += 2) far = Math.min(far, isoV(d.hull[i], d.hull[i + 1]))
	return far - a.level - top
}
const found = (map, lm) => Object.fromEntries([...Object.entries(lm.claims), ...Object.entries(lm.extras)].map(([key, point]) => [key, buildingsAt(map, point).map((i) => footprint(map.buildings[i]))]))

describe('campuses', () => {
	let map

	before(async () => {
		map = await shippedMap()
	})

	const NOT_ONE = {}

	test('every building of every campus is on the map, and none is claimed twice', () => {
		const taken = new Map()
		let points = 0
		for (const lm of CAMPUSES) {
			assert.equal(Object.keys(lm.claims).length, 1, `${lm.name}: one building that must be there`)
			for (const [key, point] of [...Object.entries(lm.claims), ...Object.entries(lm.extras)]) {
				points++
				const hits = buildingsAt(map, point)
				if (hits.length !== 1) assert.equal(hits.length, NOT_ONE[`${lm.name} ${key}`], `${lm.name} ${key} at ${point}`)
				for (const hit of hits) {
					assert.equal(taken.get(hit), undefined, `${lm.name} ${key} is also ${taken.get(hit)}`)
					taken.set(hit, `${lm.name} ${key}`)
				}
			}
		}
		// The hospital's five, the Alfândega's three, and one each for the Bolsa, the Bolhão, Serralves and IKEA.
		assert.equal(points, 12)
		assert.equal(taken.size, points)
	})

	test('every point of a campus is in one building', () => {
		for (const lm of CAMPUSES) {
			for (const [key, point] of [...Object.entries(lm.claims), ...Object.entries(lm.extras)]) assert.equal(buildingsAt(map, point).length, 1, `${lm.name} ${key} at ${point}`)
		}
	})

	test('each building becomes one drawing that can be painted and throws a shadow', () => {
		for (const lm of CAMPUSES) {
			const out = lm.build(found(map, lm))
			const missing = Object.keys(lm.extras).filter((key) => NOT_ONE[`${lm.name} ${key}`] === 0).length
			assert.equal(out.drawings.length, 1 + Object.keys(lm.extras).length - missing, lm.name)
			for (const a of out.drawings) {
				const d = a.done()
				assertPaintable(d)
				assert.ok(d.shadows.length > 0)
			}
		}
	})

	test('the name stands over the main building, above its roof', () => {
		for (const lm of CAMPUSES) {
			const { label } = lm.build(found(map, lm))
			const main = buildingsAt(map, lm.claims.b0).map((i) => map.buildings[i][1])[0]
			const xs = main.filter((_, i) => i % 2 === 0)
			const ys = main.filter((_, i) => i % 2 === 1)
			assert.ok(label.x > Math.min(...xs) && label.x < Math.max(...xs) && label.y > Math.min(...ys) && label.y < Math.max(...ys), lm.name)
			assert.ok(label.h > 8, lm.name)
		}
	})

	test('the two blocks of wards of the hospital stand above the rest of it', () => {
		const lm = CAMPUSES.find((c) => c.name === 'Hospital de São João')
		const tall = lm.build(found(map, lm)).drawings.map(rise)
		const [south, north, ...rest] = tall
		// 32 m to the roof, drawn LIFT units to the metre.
		assert.ok(south > 31.9 * LIFT && north > 31.9 * LIFT, `${south} and ${north}`)
		assert.ok(rest.length >= 3)
		assert.ok(Math.min(south, north) > 1.4 * Math.max(...rest), `${Math.min(south, north)} over ${Math.max(...rest)}`)
	})

	test('a campus whose main building is gone gives nothing to draw', () => {
		const lm = CAMPUSES[0]
		assert.throws(() => lm.build({ ...found(map, lm), b0: [] }))
	})
})
