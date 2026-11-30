// Shared by the tests of the drawn buildings: the map as it is shipped, and the check that what a drawing hands to
// buildings.js can be painted. Nothing is painted here.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setTerrain } from '../public/terrain.js'

const COLOUR = /^(#[0-9a-f]{6}|rgb\(\d+ \d+ \d+( \/ [\d.]+)?\))$/
const finite = (list) => list.every(Number.isFinite)

// A fresh copy of the shipped map, with the terrain set from it.
export async function shippedMap() {
	const map = JSON.parse(await readFile(new URL('../public/data/airport.json', import.meta.url), 'utf8'))
	setTerrain(map.terrain)
	return map
}

// Runs `fn` and returns what it sent to console.warn meanwhile, with its result.
export function warnings(fn) {
	const said = []
	const warn = console.warn
	console.warn = (...args) => said.push(args.join(' '))
	try {
		return { result: fn(), said }
	} finally {
		console.warn = warn
	}
}

// A drawing as Art.done() gives it: an outline on the ground, shadows, and shapes that are fills or lines.
export function assertPaintable(d) {
	assert.ok(d.hull.length >= 8, 'an outline of at least three points, the first repeated')
	assert.deepEqual(d.hull.slice(0, 2), d.hull.slice(-2))
	assert.ok(finite(d.hull))
	for (const s of d.shadows) assert.ok(s.length >= 6 && finite(s))
	assert.ok(d.ops.length > 0)
	for (const op of d.ops) {
		assert.ok(op.polys.length > 0)
		for (const p of op.polys) assert.ok(p.length >= 4 && p.length % 2 === 0 && finite(p))
		if (op.alpha !== undefined) assert.ok(op.alpha > 0 && op.alpha < 1)
		if (op.glow) assert.match(op.glow, COLOUR)
		if (op.stroke) {
			assert.match(op.stroke, COLOUR)
			assert.ok(op.width > 0)
			assert.equal(op.fill, undefined)
		} else if (typeof op.fill === 'string') {
			assert.match(op.fill, COLOUR)
			for (const p of op.polys) assert.ok(p.length >= 6)
		} else {
			// A blend between two points of the drawing.
			const { x0, y0, x1, y1, stops } = op.fill
			assert.ok(finite([x0, y0, x1, y1]) && (x0 !== x1 || y0 !== y1))
			assert.ok(stops.length >= 2)
			for (const [at, colour] of stops) {
				assert.ok(at >= 0 && at <= 1)
				assert.match(colour, COLOUR)
			}
		}
	}
}
