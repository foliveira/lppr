// public/trees.js: where trees may stand and which trees are planted. Drawing them needs a canvas and is not
// tested here.
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { groundMask, plantTrees, BUILT, PAVED, BROADLEAF, PINE, PALM, BUSH } from '../public/trees.js'
import { setTerrain, UP } from '../public/terrain.js'
import { shippedMap } from './drawings.mjs'

// A small flat map, 400 m square. Rings are flat [x, y, ...] lists with the first point repeated, as in the map file.
const square = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1, x0, y0]
const tiny = (more = {}) => ({
	bounds: { minX: 0, maxX: 400, minY: 0, maxY: 400 },
	buildings: [],
	terminals: [],
	hangars: [],
	water: [],
	pitch: [],
	airfield: [],
	apron: [],
	roads: [[], [], [], []],
	rail: [],
	paths: [],
	wood: [],
	park: [],
	scrub: [],
	trees: [],
	...more,
})
const flat = () => setTerrain({ x0: -100, y0: -100, cell: 100, cols: 7, rows: 7, dm: new Array(49).fill(0) })

describe('the ground mask', () => {
	before(flat)

	test('marks buildings, without their courtyards', () => {
		const ground = groundMask(tiny({ buildings: [[10, square(100, 100, 200, 200), square(140, 140, 160, 160)]] }))
		assert.equal(ground(120, 120), BUILT)
		assert.equal(ground(150, 150), 0)
		assert.equal(ground(250, 250), 0)
	})

	test('marks roads by their width, and water, pitches and the airfield', () => {
		const map = tiny({ roads: [[[0, 50, 400, 50]], [], [], [[0, 300, 400, 300]]], water: [[square(300, 100, 380, 180)]], airfield: [[square(0, 350, 100, 400)]] })
		const ground = groundMask(map)
		assert.equal(ground(200, 50), PAVED)
		assert.equal(ground(200, 57), PAVED, 'a motorway is wide')
		assert.equal(ground(200, 307), 0, 'a service road is not')
		assert.equal(ground(200, 300), PAVED)
		assert.equal(ground(340, 140), PAVED)
		assert.equal(ground(50, 380), PAVED)
		assert.equal(ground(200, 200), 0)
	})

	test('counts everything off the map as taken', () => {
		const ground = groundMask(tiny())
		assert.equal(ground(-10, 200), PAVED)
		assert.equal(ground(200, 500), PAVED)
	})
})

describe('planting', () => {
	before(flat)

	test('a wood is planted thickly, and the same way every time', () => {
		const map = tiny({ wood: [[square(50, 50, 350, 350)]] })
		const trees = plantTrees(map)
		// One spot for every 9 m square of its 9 ha, less those too near another tree.
		assert.ok(trees.length > 700 && trees.length < 1150, `${trees.length} trees`)
		assert.ok(trees.every((t) => t.x >= 50 && t.x <= 350 && t.y >= 50 && t.y <= 350))
		assert.ok(trees.every((t) => t.kind === BROADLEAF || t.kind === PINE))
		assert.ok(trees.some((t) => t.kind === PINE) && trees.some((t) => t.kind === BROADLEAF))
		assert.deepEqual(plantTrees(map), trees)
	})

	test('no made-up tree stands on a building, a road or a path, or right beside another', () => {
		const map = tiny({
			wood: [[square(0, 0, 400, 400)]],
			buildings: [[12, square(150, 150, 250, 250)]],
			roads: [[], [[0, 100, 400, 100]], [], []],
			paths: [[0, 320, 400, 320]],
		})
		const ground = groundMask(map)
		const trees = plantTrees(map)
		assert.ok(trees.length > 500)
		for (const t of trees) assert.equal(ground(t.x, t.y), 0)
		for (const t of trees) assert.ok(!(t.x > 150 && t.x < 250 && t.y > 150 && t.y < 250))
		let nearest = Infinity
		for (let i = 0; i < trees.length; i++) for (let j = 0; j < i; j++) nearest = Math.min(nearest, Math.hypot(trees[i].x - trees[j].x, trees[i].y - trees[j].y))
		assert.ok(nearest >= 4.5, `two trees ${nearest.toFixed(1)} m apart`)
	})

	test('a park is planted loosely, and scrub with bushes', () => {
		const park = plantTrees(tiny({ park: [[square(0, 0, 400, 400)]] }))
		const wood = plantTrees(tiny({ wood: [[square(0, 0, 400, 400)]] }))
		assert.ok(park.length > 100 && park.length < wood.length / 3, `${park.length} in the park, ${wood.length} in the wood`)
		const scrub = plantTrees(tiny({ scrub: [[square(0, 0, 400, 400)]] }))
		assert.ok(scrub.filter((t) => t.kind === BUSH).length > scrub.length * 0.85)
		assert.ok(scrub.filter((t) => t.kind === BUSH).every((t) => t.h < 3))
	})

	test('mapped trees stand where they are mapped, and a park with its trees mapped gets no more', () => {
		const mapped = []
		for (let x = 20; x < 400; x += 20) for (let y = 20; y < 400; y += 20) mapped.push(x, y, (x + y) % 80 === 0 ? PALM : BROADLEAF)
		const trees = plantTrees(tiny({ park: [[square(0, 0, 400, 400)]], trees: mapped }))
		assert.equal(trees.length, mapped.length / 3)
		assert.deepEqual(trees.slice(0, 2).map((t) => [t.x, t.y, t.kind]), [[20, 20, BROADLEAF], [20, 40, BROADLEAF]])
		assert.ok(trees.some((t) => t.kind === PALM))
		// A few mapped trees are not enough to leave the rest of a park bare.
		const few = plantTrees(tiny({ park: [[square(0, 0, 400, 400)]], trees: [100, 100, 0, 200, 200, 0] }))
		assert.ok(few.length > 100)
	})

	test('a mapped tree inside a building or off the map is left out', () => {
		const map = tiny({ buildings: [[9, square(100, 100, 200, 200)]], trees: [150, 150, 0, 300, 300, 0, 50, 50, 0] })
		assert.deepEqual(plantTrees(map).map((t) => [t.x, t.y]), [[300, 300], [50, 50]])
		assert.deepEqual(plantTrees(map, { inside: (x) => x > 100 }).map((t) => [t.x, t.y]), [[300, 300]])
	})

	test('a tree with a building right behind it is marked to be painted after the buildings', () => {
		// "Behind" is up the screen: along UP on the ground.
		const at = (d) => [200 - UP[0] * d, 200 - UP[1] * d]
		const map = tiny({ buildings: [[12, square(180, 180, 220, 220)]], trees: [...at(16).map(Math.round), 0, ...at(90).map(Math.round), 0] })
		const [near, far] = plantTrees(map)
		assert.equal(near.front, 1)
		assert.equal(far.front, 0)
		// One that a building in front hides is painted before them, so that it is hidden.
		const [hidden] = plantTrees(map, { covered: () => true })
		assert.equal(hidden.front, 0)
	})

	test('every tree has a size that fits its kind', () => {
		const trees = plantTrees(tiny({ wood: [[square(0, 0, 200, 400)]], scrub: [[square(200, 0, 400, 400)]] }))
		for (const t of trees) {
			assert.ok(t.r > 0.8 && t.r < 6 && t.h > 1 && t.h < 14)
			assert.ok(t.tint >= 0 && t.tint <= 2 && Number.isInteger(t.tint))
			if (t.kind === PINE) assert.ok(t.h >= 9)
		}
	})
})

describe('the trees of the shipped map', () => {
	let map
	let trees

	before(async () => {
		map = await shippedMap()
		trees = plantTrees(map)
	})

	test('the map has mapped trees, parks, paths and scrub', () => {
		assert.ok(map.trees.length % 3 === 0 && map.trees.length / 3 > 5000)
		assert.ok(map.trees.every(Number.isInteger))
		assert.ok(map.park.length > 100 && map.scrub.length > 50 && map.paths.length > 500)
	})

	test('hundreds of thousands of trees are planted, none on the airfield or in a building', () => {
		// About 250,000 on a map of 14 km by 16 km: three times Lisbon's map, with the woods of Maia and Gaia.
		assert.ok(trees.length > 150000 && trees.length < 400000, `${trees.length} trees`)
		const ground = groundMask(map)
		const b = map.bounds
		for (const t of trees) {
			assert.ok(t.x >= b.minX && t.x <= b.maxX && t.y >= b.minY && t.y <= b.maxY)
			assert.equal(ground(t.x, t.y) & BUILT, 0)
		}
		// The runway's middle, and 60 m to each side of it.
		const [a, c] = [map.runway.a, map.runway.b]
		const mid = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2]
		assert.ok(!trees.some((t) => Math.hypot(t.x - mid[0], t.y - mid[1]) < 60))
	})

	test('most trees are painted before the buildings', () => {
		const front = trees.filter((t) => t.front).length
		assert.ok(front > 0 && front < trees.length / 5, `${front} of ${trees.length}`)
	})
})
