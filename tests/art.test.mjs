// public/art.js: the drawing kit the landmarks and the airport's buildings are made with. Nothing is painted here;
// the tests check the geometry and what a drawing hands to buildings.js.
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { Art, area, frame, box, inset, within, spans, across, chance, slopeTone, wallTone } from '../public/art.js'
import { VIEWER, SUN } from '../public/iso.js'
import { setTerrain } from '../public/terrain.js'
import { assertPaintable } from './drawings.mjs'

const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
const close = (a, b, eps = 1e-6) => Math.abs(a - b) < eps

describe('geometry', () => {
	test('inset moves a ring inwards by a distance, or outwards', () => {
		const inner = inset(rect(0, 0, 40, 20), 2)
		assert.ok(close(Math.abs(area(inner)), 36 * 16))
		assert.ok(inner.every(([x, y]) => x >= 2 - 1e-9 && x <= 38 + 1e-9 && y >= 2 - 1e-9 && y <= 18 + 1e-9))
		assert.ok(close(Math.abs(area(inset(rect(0, 0, 40, 20), -1))), 42 * 22))
		// Whichever way round the ring is given.
		assert.ok(close(Math.abs(area(inset(rect(0, 0, 40, 20).reverse(), 2))), 36 * 16))
	})

	test('a box in a frame is a rectangle along the ring it was made from', () => {
		const f = frame(rect(10, 10, 110, 40), [1, 0])
		assert.ok(close(f.L, 100) && close(f.W, 30))
		const b = box(f, -10, 10, -5, 5)
		assert.ok(close(Math.abs(area(b)), 200))
		assert.ok(b.every((p) => within(rect(10, 10, 110, 40), ...p)))
		assert.ok(!within(rect(10, 10, 110, 40), 5, 20))
	})

	test('spans finds the stretches of a line on a footprint with a courtyard', () => {
		const outer = rect(0, 0, 100, 60)
		const yard = rect(40, 20, 60, 40)
		const f = frame(outer, [1, 0])
		const sorted = (list) => list.map(([a, b]) => [Math.round(a), Math.round(b)])
		assert.deepEqual(sorted(spans(f, [outer, yard], 0)), [[-30, -10], [10, 30]])
		assert.deepEqual(sorted(spans(f, [outer, yard], -30)), [[-30, 30]])
		assert.deepEqual(spans(f, [outer, yard], 80), [])
		assert.deepEqual(across(f, outer, 0).map(Math.round), [-30, 30])
		assert.equal(across(f, outer, 80), null)
	})

	test('chance gives the same number from 0 to 1 for the same place', () => {
		const seen = new Set()
		for (let i = 0; i < 40; i++) {
			for (let j = 0; j < 40; j++) {
				const c = chance(i, j)
				assert.ok(c >= 0 && c < 1)
				assert.equal(c, chance(i, j))
				seen.add(Math.floor(c * 10))
			}
		}
		assert.equal(seen.size, 10, 'spread over the whole range')
	})

	test('a slope is as bright as a wall where it is upright and as a roof where it is flat', () => {
		assert.equal(slopeTone(0, 0, 1), 1)
		assert.equal(slopeTone(SUN[0], SUN[1], 0), wallTone(SUN[0], SUN[1]))
		const towards = slopeTone(SUN[0], SUN[1], 1)
		const away = slopeTone(-SUN[0], -SUN[1], 1)
		assert.ok(towards > away)
		assert.ok(away > wallTone(-SUN[0], -SUN[1]) && away < 1)
	})
})

describe('drawings', () => {
	before(() => setTerrain({ x0: -500, y0: -500, cell: 500, cols: 3, rows: 3, dm: new Array(9).fill(0) }))

	test('a block with a courtyard cuts its roof open and paints the walls seen across it', () => {
		const a = new Art(50, 30)
		a.block([rect(0, 0, 100, 60), rect(40, 20, 60, 40).reverse()], 0, 10, '#cccccc', { roof: '#eeeeee', edge: '#ffffff' })
		const d = a.done()
		assertPaintable(d)
		const roof = d.ops.find((op) => op.fill === '#eeeeee' && op.polys.length === 2)
		assert.ok(roof, 'one fill of the outer ring and the courtyard')
		const turn = (flat) => Math.sign(area(flat.reduce((pts, v, i) => (i % 2 ? pts : [...pts, [v, flat[i + 1]]]), [])))
		assert.equal(turn(roof.polys[0]), -turn(roof.polys[1]), 'turned opposite ways, so that the second is a hole')
		assert.ok(d.shadows.length > 0)
		// The floor of the courtyard comes before everything else, the rim's line last.
		assert.equal(d.ops[0].fill, '#d8d3c6')
		assert.equal(d.ops.at(-1).stroke, '#ffffff')
	})

	test('bands, rows and posts are drawn on each run of walls before the next', () => {
		const a = new Art(0, 0)
		a.wall(rect(0, 0, 30, 20), 0, 12, '#cccccc', { bands: { from: 2, to: 6, colour: '#336699', glow: 'rgb(255 220 160 / 0.3)' }, rows: { at: [8], colour: '#ffffff', width: 0.3 }, posts: { from: 0, to: 12, every: 5, colour: '#999999', width: 0.2, alpha: 0.5 } })
		const ops = a.ops
		assert.ok(ops.some((op) => op.glow))
		assert.ok(ops.some((op) => op.stroke === '#ffffff'))
		assert.equal(ops.find((op) => op.stroke === '#999999').alpha, 0.5)
		// The band comes after the wall it lies on.
		assert.ok(ops.findIndex((op) => op.glow) > 0)
	})

	test('posts given heights stand at each of them, narrower on a wall seen from the side', () => {
		const a = new Art(0, 0)
		a.wall(rect(0, 0, 30, 20), 0, 12, '#cccccc', { posts: { at: [1, 5, 9], tall: 2, every: 5, colour: '#445566', width: 1 } })
		const windows = a.ops.filter((op) => op.stroke === '#445566')
		// The south wall is 30 m long and the east wall 20 m: six and four windows on each of three floors.
		assert.equal(windows.reduce((n, op) => n + op.polys.length, 0), (6 + 4) * 3)
		for (const op of windows) for (const p of op.polys) assert.ok(close(p[0], p[2]) && p[1] > p[3], 'upright, from the sill up')
		const widths = windows.map((op) => op.width).sort()
		assert.equal(widths.length, 2, 'one width for each way the walls face')
		assert.ok(widths[0] < 0.5 && widths[1] > 0.8 && widths[1] <= 1)
	})

	test('an outline given by hand replaces the one round everything the drawing stands on', () => {
		const ell = [[0, 0], [60, 0], [60, 20], [20, 20], [20, 60], [0, 60]]
		const a = new Art(10, 10)
		a.block(ell, 0, 8, '#cccccc')
		assert.equal(a.done().hull.length, 2 * 6, 'the hull: five corners, the first repeated')
		a.outline(ell)
		assert.equal(a.done().hull.length, 2 * 7, 'the footprint itself: six corners')
		assert.equal(a.done().against, false)
		a.against()
		assert.equal(a.done().against, true)
	})

	test('a vault is closed towards the viewer and leaves out its far side', () => {
		const ring = rect(0, 0, 80, 30)
		const f = frame(ring, [1, 0])
		const a = new Art(40, 15)
		a.stand(ring)
		a.vault(f, [-40, 40], [-15, 15], 6, 5, '#aabbcc', { steps: 8, arcs: 8, ribs: 2 })
		const d = a.done()
		assertPaintable(d)
		const patches = d.ops.filter((op) => !op.stroke).reduce((n, op) => n + op.polys.length, 0)
		assert.ok(patches > 8 * 8 * 0.5 && patches < 8 * 8 + 1, `${patches} patches and one gable`)
		assert.ok(d.ops.some((op) => op.stroke), 'the ribs')
		assert.ok(d.shadows.length > 8 * 8 * 0.8, 'the far side throws its shadow too')
	})

	test('a hanging sheet shows its underside in another colour where it is seen from below', () => {
		// A sheet standing almost on edge, its top leaning towards the viewer: only its underside is seen.
		const a = new Art(0, 0)
		const grid = [0, 5, 10].map((h) => [0, 10, 20].map((k) => [k * VIEWER[1] + h * VIEWER[0] * 0.05, -k * VIEWER[0] + h * VIEWER[1] * 0.05, h]))
		a.sheet(grid, '#dddddd', { under: '#777777' })
		assert.ok(a.ops.every((op) => op.fill === '#777777'))
		const b = new Art(0, 0)
		b.sheet(grid, '#dddddd', { under: false })
		assert.equal(b.ops.length, 0)
	})

	test('many small blocks are painted in a few shapes, with their shadows on the roof they stand on', () => {
		const a = new Art(0, 0)
		const units = [0, 1, 2, 3, 4].map((k) => rect(k * 12, 0, k * 12 + 5, 3))
		a.shadowOn(units, 10, 2)
		a.blocks(units, 10, 12, '#bbbbbb', { roof: '#dddddd' })
		assert.equal(a.ops[0].alpha, 0.2)
		assert.equal(a.ops[0].polys.length, 5)
		assert.ok(a.ops.length <= 4, 'the shadows, a shape for each tone of wall, and the roofs')
		assert.equal(a.ops.at(-1).polys.length, 5)
		assert.equal(a.shadows.length, 0, 'nothing thrown on the ground')
	})
})
