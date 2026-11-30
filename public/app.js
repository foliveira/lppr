// Live LPPR: a live, illustrated Porto and its airport.
//
// Five layers, bottom to top (see index.html): #base is the map; #night is a multiply tint that follows the sun;
// #cars is redrawn every frame with the trains and the cars; #over holds what the night must not dim (lights,
// labels); #live is redrawn every frame with the aircraft and takes the pointer. #base and #over are slow to draw,
// so they are kept as square tiles, drawn one or a few in a frame and copied onto the two canvases, which follow the
// camera with a CSS transform (see the tiles, below).
//
// The map is seen at an angle, as a model on a table (iso.js has the projection). Ground layers stay in world metres
// and are drawn through the projection matrix; the buildings are prepared once in iso space (buildings.js). The
// ground has its real relief (terrain.js): every ground point is moved up the screen by its elevation once, when
// the paths are built, so drawing is the same as on flat ground.
import { nightLevel } from './sky.js'
import { modelFor, livery, drawModel, dimensions, PLANE_LIFT } from './planes.js'
import { M, LIFT, TERRAIN_LIFT, TILT, SHADOW, VIEWER, SUN, isoU, isoV, ground } from './iso.js'
import { prepareBuildings, drawBuildings, lightBuildings, walls } from './buildings.js'
import { placeLandmarks } from './landmarks.js'
import { placeAirport } from './airport.js'
import { plantTrees, prepareTrees, drawTrees, drawTreeDots, NEAR } from './trees.js'
import { busyness, buildNetwork, createTraffic, locate, coveredBy, isHidden } from './cars.js'
import { isGroundVehicle, vehicleKind, KINDS } from './vehicles.js'
import { DELAY as VESSEL_DELAY, buildModel, placeAt, addSample, easeTo, serverOffset, hullCentre, headingOf, makingWay, statusKey, typeKey, hullOf, flagName, deckPieces } from './vessels.js'
import { placeStations } from './stations.js'
import { placeBridges } from './bridges.js'
import { planTrains, trainsAt, carsOf, pointAt, inTunnel, trainLabel, KINDS as TRAIN_KINDS } from './trains.js'
import { setTerrain, elevation, warp, unwarp, densify, groundPath, hillshade, UP, highest } from './terrain.js'
import { t, locale, translatePage } from './i18n.js'

// The panel is written in English; in Portuguese it is translated before the map is shown (the welcome screen
// covers it until then).
translatePage(document)

const $ = (id) => document.getElementById(id)
const params = new URLSearchParams(location.search)
const rad = Math.PI / 180
const KT = 0.5144
const DELAY = 4500 // aircraft are shown this far behind the feed, so there are two reports to move between
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

const base = $('base')
const over = $('over')
const live = $('live')
const ctxBase = base.getContext('2d', { alpha: false })
const ctxOver = over.getContext('2d')
const carsCanvas = $('cars')
const ctxCars = carsCanvas.getContext('2d')
const ctx = live.getContext('2d')

let W = 0
let H = 0
let dpr = 1
let map = null
let paths = null
let night = 0
const cam = { x: 0, y: 0, z: 0.2 }

// The names on the map (places, buildings, stations) are off until asked for: with the button in the panel, the L
// key, or `?labels=on` in the address. The choice is kept for the next visit, where the browser allows it. What
// moves is always named: the callsigns beside the aircraft and the trains' labels. So is what the airfield itself
// is signed with: the runway's numbers, the taxiways' letters, and the numbers of the stands and gates.
const remembered = (key) => {
	try {
		return localStorage.getItem(key)
	} catch {
		return null
	}
}
let labels = (params.get('labels') || remembered('labels')) === 'on'
function setLabels(on) {
	labels = on
	$('labels').setAttribute('aria-pressed', String(on))
	try {
		localStorage.setItem('labels', on ? 'on' : 'off')
	} catch {
		// Not remembered, then.
	}
	redraw(true)
}

// ---------------------------------------------------------------- map geometry

// Every ground path is lifted onto the relief as it is built. Rings repeat their first point at the end, so they
// need no closePath, which in Chrome costs time in proportion to the path so far.
function ringsPath(path, rings) {
	for (const r of rings) groundPath(path, r)
}
const linePath = groundPath
const polys = (features) => {
	const path = new Path2D()
	for (const f of features) ringsPath(path, f)
	return path
}
const lines = (features) => {
	const path = new Path2D()
	for (const f of features) linePath(path, f.p || f)
	return path
}

// The big city layers are cut into square cells, each one path, so that only the cells in view are drawn. A cell
// keeps the box around what is in it, on the flat map. A feature larger than a cell is a cell by itself: it would
// make the box of the others it was put with as large as its own, and have them drawn where they are not seen.
const CELL = 600
function chunked(features, add) {
	const cells = new Map()
	features.forEach((f, n) => {
		const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
		for (const r of Array.isArray(f[0]) ? f : [f]) {
			for (let i = 0; i < r.length; i += 2) {
				box.x0 = Math.min(box.x0, r[i])
				box.x1 = Math.max(box.x1, r[i])
				box.y0 = Math.min(box.y0, r[i + 1])
				box.y1 = Math.max(box.y1, r[i + 1])
			}
		}
		const key = box.x1 - box.x0 > CELL || box.y1 - box.y0 > CELL ? n : Math.floor((box.x0 + box.x1) / 2 / CELL) + ',' + Math.floor((box.y0 + box.y1) / 2 / CELL)
		let cell = cells.get(key)
		if (!cell) cells.set(key, (cell = { ...box, path: new Path2D() }))
		cell.x0 = Math.min(cell.x0, box.x0)
		cell.x1 = Math.max(cell.x1, box.x1)
		cell.y0 = Math.min(cell.y0, box.y0)
		cell.y1 = Math.max(cell.y1, box.y1)
		add(cell.path, f)
	})
	return [...cells.values()]
}
function visible(cells, view) {
	// A line is drawn beyond the box around its points by half its width: a road's 15 metres, or the two or three
	// pixels that the thinnest lines are kept at from far away.
	const pad = 15 + 2 / cam.z
	return cells.filter((c) => c.x1 + pad > view.x0 && c.x0 - pad < view.x1 && c.y1 + pad > view.y0 && c.y0 - pad < view.y1)
}
// The shadows come in cells by where each building or tree stands (buildings.js, trees.js): their box is the cell
// and as far beyond it as the largest building and its shadow reach.
const SHADOW_REACH = 500
const boxed = (cells) => cells.map((c) => ({ path: c.path, x0: c.x - SHADOW_REACH, y0: c.y - SHADOW_REACH, x1: c.x + CELL + SHADOW_REACH, y1: c.y + CELL + SHADOW_REACH }))

// The map is a slab standing on a table: a rectangle with rounded corners, cut out of the ground. Its outline is kept
// as a polygon, so that the slab's front sides can be built from it, showing the ground in section down to a flat
// underside.
const SLAB_BASE = 60 // metres below sea level
const ROUND = 320 // the corners' radius, in metres
function islandOutline(b) {
	const pts = []
	const corners = [
		[b.maxX - ROUND, b.minY + ROUND],
		[b.maxX - ROUND, b.maxY - ROUND],
		[b.minX + ROUND, b.maxY - ROUND],
		[b.minX + ROUND, b.minY + ROUND],
	]
	corners.forEach(([cx, cy], k) => {
		for (let a = 0; a <= 90; a += 7.5) pts.push(cx + ROUND * Math.cos((k * 90 - 90 + a) * rad), cy + ROUND * Math.sin((k * 90 - 90 + a) * rad))
	})
	pts.push(pts[0], pts[1]) // clockwise on the y-down map, like the baked rings
	return pts
}
function onIsland(x, y) {
	const b = map.bounds
	const cx = clamp(x, b.minX + ROUND, b.maxX - ROUND)
	const cy = clamp(y, b.minY + ROUND, b.maxY - ROUND)
	return x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY && Math.hypot(x - cx, y - cy) <= ROUND
}
function slabPaths(outline) {
	const ring = densify(outline)
	const n = ring.length / 2 - 1
	const U = [] // iso space: across
	const V = [] // down, on flat ground
	const T = [] // down, on the ground's surface
	for (let i = 0; i < n; i++) {
		U.push(isoU(ring[2 * i], ring[2 * i + 1]))
		V.push(isoV(ring[2 * i], ring[2 * i + 1]))
		T.push(V[i] - elevation(ring[2 * i], ring[2 * i + 1]) * TERRAIN_LIFT)
	}
	let left = 0
	let right = 0
	for (let i = 0; i < n; i++) {
		if (U[i] < U[left]) left = i
		if (U[i] > U[right]) right = i
	}
	// Clockwise from the leftmost point runs along the back edge, from the rightmost one along the front edge. The
	// relief moves points only up the screen and never folds over, so the back edge is still the top of the slab's
	// outline and the underside's front edge its bottom.
	const drop = SLAB_BASE * TERRAIN_LIFT
	const body = new Path2D() // the slab seen whole, for its shadow on the table
	for (let i = left, first = true; ; i = (i + 1) % n, first = false) {
		if (first) body.moveTo(U[i], T[i])
		else body.lineTo(U[i], T[i])
		if (i === right) break
	}
	let front = 0 // the highest ground along the front edge, in iso units
	const rim = new Path2D() // the front edge of the ground, outlined
	for (let i = right; ; i = (i + 1) % n) {
		body.lineTo(U[i], V[i] + drop)
		front = Math.max(front, V[i] - T[i])
		if (i === right) rim.moveTo(U[i], T[i])
		else rim.lineTo(U[i], T[i])
		if (i === left) break
	}
	body.closePath()
	// The front sides, in a darker shade and then lighter where they face the light, with a darker band of rock along
	// the bottom.
	const side = new Path2D()
	const sideLit = new Path2D()
	const rock = new Path2D()
	const surface = (x, y) => [isoU(x, y), isoV(x, y) - elevation(x, y) * TERRAIN_LIFT]
	const under = (up) => (x, y) => [isoU(x, y), isoV(x, y) + drop - up]
	walls(ring, under(0), surface, () => side, false)
	walls(ring, under(0), surface, (lit) => (lit ? sideLit : null))
	walls(ring, under(0), under(14 * TERRAIN_LIFT), () => rock, false)
	// Whether the top of the slab fills a rectangle in iso space, so that no table shows. Flat, the top is convex, so
	// it is enough that it holds the four corners; lifted, its front edge comes up the screen by as much as the
	// ground along it is high, so the rectangle must fit that much above the flat front edge.
	const holds = (u, v) => U.every((_, i) => {
		const j = (i + 1) % n
		return (U[j] - U[i]) * (v - V[i]) - (V[j] - V[i]) * (u - U[i]) >= 0
	})
	const covers = (r) => holds(r.u0, r.v0) && holds(r.u1, r.v0) && holds(r.u0, r.v1 + front) && holds(r.u1, r.v1 + front)
	return { body, side, sideLit, rock, rim, covers, u0: U[left], u1: U[right], v0: Math.min(...T), v1: Math.max(...V) + drop }
}

// A box around a set of rings in iso space, lifted onto the ground, for framing.
function isoBox(features) {
	const box = { u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity }
	for (const f of features) {
		for (const r of f) {
			for (let i = 0; i < r.length; i += 2) {
				const u = isoU(r[i], r[i + 1])
				const v = isoV(r[i], r[i + 1]) - elevation(r[i], r[i + 1]) * TERRAIN_LIFT
				box.u0 = Math.min(box.u0, u)
				box.u1 = Math.max(box.u1, u)
				box.v0 = Math.min(box.v0, v)
				box.v1 = Math.max(box.v1, v)
			}
		}
	}
	return box
}

function buildPaths(landmarks, trees) {
	const outline = islandOutline(map.bounds)
	const island = new Path2D()
	ringsPath(island, [outline])
	const runway = new Path2D()
	linePath(runway, [...map.runway.paved[0], ...map.runway.paved[1]])
	// The airfield's lights as points lifted onto the ground, each list keeping its extra fields after x and y.
	const raise = (data, step) => {
		const out = data.slice()
		for (let i = 0; i < out.length; i += step) [out[i], out[i + 1]] = warp(data[i], data[i + 1])
		return out
	}
	const L = map.lights
	// The roads and tracks on a bridge are drawn with it (bridges.js), not on the ground under it; the tracks in a
	// tunnel are only hinted at.
	const onDeck = (c) => new Set((map.decks || []).filter((d) => d.c === c).map((d) => d.i))
	const open = (list, c, under) => {
		const skip = new Set([...onDeck(c), ...(under || [])])
		return (list || []).filter((_, i) => !skip.has(i))
	}
	const hidden = (list, under) => (under || []).map((i) => list[i]).filter(Boolean)
	const buildings = prepareBuildings(map, onIsland, landmarks)
	const planted = prepareTrees(trees)
	return {
		island,
		slab: slabPaths(outline),
		shade: hillshade(),
		lights: { taxi: raise(L.taxi, 3), edge: raise(L.edge, 2), rwy: raise(L.rwy, 2), approach: raise(L.approach, 3), papi: raise(L.papi, 2) },
		helipads: map.helipads.map(([x, y]) => warp(x, y)),
		fieldBox: isoBox(map.airfield),
		water: polys(map.water),
		sand: polys(map.sand || []),
		quay: polys(map.quay || []),
		quayLines: (map.quayLines || []).map((q) => ({ w: q.w, path: lines([q.p]) })),
		airfield: polys(map.airfield),
		field: chunked(map.field || [], ringsPath),
		green: chunked(map.green, ringsPath),
		park: chunked(map.park || [], ringsPath),
		wood: chunked(map.wood, ringsPath),
		scrub: chunked(map.scrub || [], ringsPath),
		pitch: chunked(map.pitch, ringsPath),
		walks: chunked(map.paths || [], linePath),
		apron: polys(map.apron),
		works: polys(map.works),
		roads: map.roads.map((r, c) => chunked(open(r, c), linePath)),
		rail: lines(open(map.rail, 4, map.railTunnel)),
		railTunnel: lines(hidden(map.rail, map.railTunnel)),
		metro: lines(open(map.metro, 5, map.metroTunnel)),
		metroTunnel: lines(hidden(map.metro, map.metroTunnel)),
		tram: lines(map.tram || []),
		taxi: lines(map.taxiways.filter((t) => !t.works)),
		taxiWorks: lines(map.taxiways.filter((t) => t.works)),
		runway,
		paintWhite: polys(map.paintWhite),
		paintYellow: polys(map.paintYellow),
		holds: lines(map.holds),
		standLines: lines(map.standLines),
		jetBridges: lines(map.jetBridges),
		buildings,
		trees: planted,
		// From far away, from nearer, and with the trees' shadows.
		shadows: [buildings.wideShadows, buildings.shadows, together(buildings.shadows, planted.shadows)].map(boxed),
	}
}
// The buildings' shadows and the trees', cell by cell, each cell one path: filled as one shape, the ground is not
// darkened twice where a tree stands in a building's shadow.
function together(cells, more) {
	const extra = new Map(more.map((c) => [c.x + ',' + c.y, c]))
	const out = cells.map((c) => {
		const k = c.x + ',' + c.y
		const t = extra.get(k)
		if (!t) return c
		extra.delete(k)
		const path = new Path2D(c.path)
		path.addPath(t.path)
		return { ...c, path }
	})
	return [...out, ...extra.values()]
}

// ---------------------------------------------------------------- camera

// cam.x and cam.y are the point in the middle of the screen as a point of the flat map, in world metres (the ground
// drawn there lies a little nearer the viewer, by as much as it is lifted); cam.z is pixels per iso unit.
// A point of the flat map moved `up` iso units up the screen:
const lifted = (x, y, up = 0) => [isoU(x - cam.x, y - cam.y) * cam.z + W / 2, (isoV(x - cam.x, y - cam.y) - up) * cam.z + H / 2]
// A point `h` metres above the ground, on screen:
const toScreen = (x, y, h = 0) => lifted(x, y, elevation(x, y) * TERRAIN_LIFT + h * LIFT)
// A point `h` metres above a bridge's deck that runs `deck` metres above the sea there (-1 where there is none, and
// the point is on the ground):
const raised = (x, y, deck, h = 0) => lifted(x, y, Math.max(elevation(x, y), deck) * TERRAIN_LIFT + h * LIFT)
// The point of the flat map at a screen point, and the ground point drawn there.
function toFlat(sx, sy) {
	const [dx, dy] = ground((sx - W / 2) / cam.z, (sy - H / 2) / cam.z)
	return [cam.x + dx, cam.y + dy]
}
const toWorld = (sx, sy) => unwarp(...toFlat(sx, sy))
// The whole projection, from world metres at height `h` to CSS pixels, as a canvas matrix.
function matrix(h = 0) {
	const z = cam.z
	return [z * M[0], z * M[1], z * M[2], z * M[3], W / 2 - z * isoU(cam.x, cam.y), H / 2 - z * isoV(cam.x, cam.y, -h)]
}
const world = (c, h = 0) => c.setTransform(...matrix(h).map((n) => n * dpr))
// Iso space (for the prepared buildings and the slab): only the zoom and the shift.
const iso = (c) => c.setTransform(dpr * cam.z, 0, 0, dpr * cam.z, dpr * (W / 2 - cam.z * isoU(cam.x, cam.y)), dpr * (H / 2 - cam.z * isoV(cam.x, cam.y)))
const screen = (c) => c.setTransform(dpr, 0, 0, dpr, 0, 0)
// The screen as a rectangle in iso space, and the box around it on the ground (the screen covers a slanted
// parallelogram of the ground, so the box is larger than what is seen). Ground drawn on screen may lie nearer the
// viewer by as much as the highest ground is lifted, so the box reaches that much further.
function isoView() {
	const u = isoU(cam.x, cam.y)
	const v = isoV(cam.x, cam.y)
	return { u0: u - W / 2 / cam.z, u1: u + W / 2 / cam.z, v0: v - H / 2 / cam.z, v1: v + H / 2 / cam.z }
}
function worldView() {
	const reach = highest * TERRAIN_LIFT
	const corners = [toFlat(0, 0), toFlat(W, 0), toFlat(0, H), toFlat(W, H)]
	const xs = corners.flatMap((p) => [p[0], p[0] - reach * UP[0]])
	const ys = corners.flatMap((p) => [p[1], p[1] - reach * UP[1]])
	return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
}
// At the widest zoom the whole slab fits on screen, with a little table around it.
const zoomMin = () => (paths ? Math.min(W / ((paths.slab.u1 - paths.slab.u0) * 1.06), H / ((paths.slab.v1 - paths.slab.v0) * 1.1)) : 0.1)
const ZOOM_MAX = 8

// The camera stays over the map, as drawn: the map's box, and that box moved up by the highest ground's lift.
function constrain() {
	cam.z = clamp(cam.z, zoomMin(), ZOOM_MAX)
	if (!map) return
	const b = map.bounds
	const reach = highest * TERRAIN_LIFT
	cam.x = clamp(cam.x, Math.min(b.minX, b.minX + reach * UP[0]), Math.max(b.maxX, b.maxX + reach * UP[0]))
	cam.y = clamp(cam.y, Math.min(b.minY, b.minY + reach * UP[1]), Math.max(b.maxY, b.maxY + reach * UP[1]))
}
// Moves the camera by a distance on screen, in pixels.
function pan(dx, dy) {
	const [gx, gy] = ground(dx / cam.z, dy / cam.z)
	cam.x += gx
	cam.y += gy
}
// Keeps the point under (sx, sy) where it is. The view is a plain scale and shift of the flat map, so holding that
// map's point there holds the ground drawn on it too.
function zoomAt(sx, sy, factor) {
	const [wx, wy] = toFlat(sx, sy)
	cam.z = clamp(cam.z * factor, zoomMin(), ZOOM_MAX)
	const [dx, dy] = ground((sx - W / 2) / cam.z, (sy - H / 2) / cam.z)
	cam.x = wx - dx
	cam.y = wy - dy
	constrain()
}
function resize() {
	W = innerWidth
	H = innerHeight
	const scale = Math.min(devicePixelRatio || 1, 2)
	// The tiles are made of the screen's pixels: with pixels of another size they are all drawn again.
	if (scale !== dpr) forget()
	dpr = scale
	live.width = carsCanvas.width = Math.round(W * dpr)
	live.height = carsCanvas.height = Math.round(H * dpr)
	// #base and #over reach beyond the screen's edges (see the tiles).
	base.width = over.width = live.width + 2 * RING
	base.height = over.height = live.height + 2 * RING
	for (const c of [base, over]) Object.assign(c.style, { width: `${base.width / dpr}px`, height: `${base.height / dpr}px` })
	constrain()
	// The two are empty again: they are filled from the tiles at the next frame.
	pic = null
	urgent = true
}
function home() {
	// The whole airfield beside the panel: right of it on wide screens, above it on phones, where it sits at the
	// bottom and can grow to 46% of the height.
	const left = W > 760 ? 300 : 0
	const below = W <= 520 ? H * 0.46 + 12 : 0
	const f = paths.fieldBox
	cam.z = clamp(Math.min((W - left - 30) / (f.u1 - f.u0), (H - below - 40) / (f.v1 - f.v0)), zoomMin(), ZOOM_MAX)
	const u = (f.u0 + f.u1) / 2 - left / 2 / cam.z
	const v = (f.v0 + f.v1) / 2 + below / 2 / cam.z
	;[cam.x, cam.y] = ground(u, v)
	constrain()
	urgent = true
}

// ---------------------------------------------------------------- the map

const C = {
	table: '#cfe1e3',
	land: '#efe7d6',
	water: '#a5cfdc',
	sand: '#f0e0b4',
	quay: '#d9d5cb',
	airfield: '#d5e0b3',
	field: '#e2e8c6',
	green: '#c3d9a2',
	park: '#c7dba6',
	wood: '#a8ca8d',
	scrub: '#b6cf98',
	walk: '#efe8d6',
	pitch: '#b4d391',
	apron: '#dddcd5',
	works: '#e8dcc0',
	taxi: '#c5c6c1',
	runway: '#646a70',
	shoulder: '#b4b6b1',
	yellow: '#e8c33a',
	shadow: 'rgb(70 52 40 / 0.22)',
	earth: '#a98a66', // the slab's side, turned away from the light
	earthLit: '#c4a47c',
	rock: 'rgb(80 58 38 / 0.22)', // darkens the bottom of the slab's side
	rim: 'rgb(110 84 56 / 0.6)',
	bridge: '#e6eaec',
	bridgeEdge: '#8f989f',
}

function drawBase(c) {
	const z = cam.z
	// A width in metres that never gets thinner than about `min` pixels (the ground is squashed, so a little more).
	const px = (metres, min) => Math.max(metres, min / (z * 0.8))
	const view = worldView()
	const fillCells = (cells, style) => {
		c.fillStyle = style
		for (const cell of visible(cells, view)) c.fill(cell.path)
	}

	// The slab: its shadow on the table, its front side, then the map on top. Once zoomed in far enough that the slab
	// fills the screen, none of that shows, and the blurred shadow and the clip are the slowest things to draw.
	const covered = paths.slab.covers(isoView())
	screen(c)
	c.fillStyle = covered ? C.land : C.table
	c.fillRect(0, 0, W, H)
	c.save()
	if (!covered) {
		iso(c)
		c.save()
		c.shadowColor = 'rgb(40 70 80 / 0.35)'
		c.shadowBlur = 40 * dpr
		c.shadowOffsetY = 12 * dpr
		c.fillStyle = C.land
		c.fill(paths.slab.body)
		c.restore()
		c.fillStyle = C.earth
		c.fill(paths.slab.side)
		c.fillStyle = C.earthLit
		c.fill(paths.slab.sideLit)
		c.fillStyle = C.rock
		c.fill(paths.slab.rock)
	}
	world(c)
	if (!covered) c.clip(paths.island)

	c.fillStyle = C.water
	c.fill(paths.water)
	c.fillStyle = C.sand
	c.fill(paths.sand)
	// Piers and breakwaters, out in the water.
	c.fillStyle = C.quay
	c.fill(paths.quay)
	c.strokeStyle = C.quay
	c.lineCap = 'butt'
	c.lineJoin = 'round'
	for (const q of paths.quayLines) {
		c.lineWidth = Math.max(q.w, 1.2 / z)
		c.stroke(q.path)
	}
	c.fillStyle = C.airfield
	c.fill(paths.airfield)
	fillCells(paths.field, C.field)
	fillCells(paths.park, C.park)
	fillCells(paths.green, C.green)
	fillCells(paths.wood, C.wood)
	fillCells(paths.scrub, C.scrub)
	fillCells(paths.pitch, C.pitch)
	// Hillshading over the land and parks, under the streets and the pavement.
	const shade = paths.shade
	c.drawImage(shade.image, shade.x, shade.y, shade.w, shade.h)
	c.fillStyle = C.apron
	c.fill(paths.apron)
	c.fillStyle = C.works
	c.fill(paths.works)

	c.lineCap = c.lineJoin = 'round'
	// The footpaths in the parks: too fine to show from far away.
	if (z > 0.35) {
		c.strokeStyle = C.walk
		c.lineWidth = px(2.4, 0.7)
		for (const cell of visible(paths.walks, view)) c.stroke(cell.path)
	}
	const roadStyles = [
		{ w: 15, min: 2.2, fill: '#f4cf86', edge: '#d7a955' },
		{ w: 10, min: 1.4, fill: '#fffdf7', edge: '#d9d0bd' },
		{ w: 7, min: 0.9, fill: '#fbf8f0', edge: '#ddd5c4' },
		{ w: 5, min: 0.6, fill: '#f6f2e8', edge: null, from: 0.22 },
	]
	for (let i = 3; i >= 0; i--) {
		const s = roadStyles[i]
		if (s.from && z < s.from) continue
		const cells = visible(paths.roads[i], view)
		if (s.edge && z > 0.25) {
			c.strokeStyle = s.edge
			c.lineWidth = px(s.w, s.min) + 1.6 / z
			for (const cell of cells) c.stroke(cell.path)
		}
		c.strokeStyle = s.fill
		c.lineWidth = px(s.w, s.min)
		for (const cell of cells) c.stroke(cell.path)
	}
	// Railways: a dark line with sleepers. The Metro runs on the surface outside the centre, as a slimmer line in
	// its blue; where either runs in a tunnel it is only hinted at. The old trams' tracks lie in the streets.
	if (z > 0.3) {
		c.strokeStyle = 'rgb(120 110 100 / 0.55)'
		c.lineWidth = px(1, 0.5)
		c.stroke(paths.tram)
	}
	c.strokeStyle = '#8d8f95'
	c.lineWidth = px(3, 1)
	c.stroke(paths.rail)
	c.strokeStyle = '#6f87a6'
	c.lineWidth = px(2.6, 0.9)
	c.stroke(paths.metro)
	if (z > 0.3) {
		c.strokeStyle = '#f3f0ea'
		c.lineWidth = px(1.6, 0.5)
		c.setLineDash([8, 8])
		c.stroke(paths.rail)
		c.lineWidth = px(1.2, 0.4)
		c.setLineDash([5, 7])
		c.stroke(paths.metro)
	}
	c.lineWidth = px(4, 1.2)
	c.setLineDash([px(14, 5), px(10, 4)])
	c.strokeStyle = 'rgb(90 96 104 / 0.4)'
	c.stroke(paths.railTunnel)
	c.strokeStyle = 'rgb(40 96 170 / 0.4)'
	c.stroke(paths.metroTunnel)
	c.setLineDash([])

	// Airfield pavement.
	c.strokeStyle = C.works
	c.lineWidth = 23
	c.stroke(paths.taxiWorks)
	c.strokeStyle = C.taxi
	c.lineWidth = 24
	c.stroke(paths.taxi)
	c.lineCap = 'butt'
	c.strokeStyle = C.shoulder
	c.lineWidth = map.runway.width + 15
	c.stroke(paths.runway)
	c.strokeStyle = C.runway
	c.lineWidth = map.runway.width
	c.stroke(paths.runway)
	c.lineCap = 'round'
	if (z > 0.3) {
		c.strokeStyle = C.yellow
		c.lineWidth = px(0.5, 0.8)
		c.globalAlpha = clamp((z - 0.3) * 4, 0, 1)
		c.stroke(paths.taxi)
		c.stroke(paths.standLines)
		c.lineWidth = px(0.9, 1.2)
		c.stroke(paths.holds)
		c.globalAlpha = 1
	}
	c.fillStyle = '#f6f6f2'
	c.fill(paths.paintWhite)
	c.fillStyle = C.yellow
	c.fill(paths.paintYellow)

	if (z > 0.5) {
		c.strokeStyle = '#f6f6f2'
		c.lineWidth = px(0.8, 1)
		for (const [x, y] of paths.helipads) {
			c.beginPath()
			c.arc(x, y, 9, 0, Math.PI * 2)
			c.stroke()
		}
	}

	// The buildings' shadows, one path for each cell, so that where two overlap the ground is not darkened twice.
	// The trees' shadows join them once the trees are drawn as trees: from further away they are too small to see
	// and, being so many, slow to fill.
	fillCells(paths.shadows[z < 0.2 ? 0 : z < NEAR ? 1 : 2], C.shadow)

	// Jet bridges are walkways about 4 m up: their shadow on the apron, then the bridge itself.
	const BRIDGE = 4
	c.lineCap = 'butt'
	c.lineJoin = 'round'
	c.translate(SHADOW[0] * BRIDGE, SHADOW[1] * BRIDGE)
	c.strokeStyle = C.shadow
	c.lineWidth = 3.4
	c.stroke(paths.jetBridges)
	world(c, BRIDGE)
	c.strokeStyle = C.bridgeEdge
	c.lineWidth = 4.4
	c.stroke(paths.jetBridges)
	c.strokeStyle = C.bridge
	c.lineWidth = 3
	c.stroke(paths.jetBridges)
	c.restore()

	// A fine line along the front edge of the ground, then the buildings, which may stand up above the slab's back
	// edge.
	iso(c)
	if (!covered) {
		c.strokeStyle = C.rim
		c.lineWidth = 1 / z
		c.stroke(paths.slab.rim)
	}
	// The trees go before the buildings, which then hide the ones behind them. A tree with a building right behind
	// it goes after them, as that building's wall would be painted over its crown. From far away they are all dots,
	// too small for that to matter.
	if (z < NEAR) drawTreeDots(c, paths.trees.far, isoView())
	else drawTrees(c, paths.trees.back, isoView(), z)
	drawBuildings(c, paths.buildings.blocks, isoView(), z)
	if (z >= NEAR) drawTrees(c, paths.trees.front, isoView(), z)
}

// ---------------------------------------------------------------- lights and labels

let painted = 0 // how much the last drawOver() painted

function dots(c, data, step, colour, radius) {
	c.fillStyle = typeof colour === 'string' ? colour : '#fff'
	const r = Math.max(radius * cam.z, 0.9)
	const [a, b, cc, d, e, f] = matrix()
	for (let i = 0; i < data.length; i += step) {
		if (typeof colour === 'function') c.fillStyle = colour(i / step, data[i + 2])
		const sx = a * data[i] + cc * data[i + 1] + e
		const sy = b * data[i] + d * data[i + 1] + f
		if (sx < -r - 1 || sy < -r - 1 || sx > W + r + 1 || sy > H + r + 1) continue
		painted++
		if (r < 1.6) c.fillRect(sx - r, sy - r, r * 2, r * 2)
		else {
			c.beginPath()
			c.arc(sx, sy, r, 0, Math.PI * 2)
			c.fill()
		}
	}
}

// Text centred on a point of the screen. It is left out where none of it would show: a tile draws only the names
// that reach into it, and a name across the edge of two tiles is drawn on both.
const widths = new Map()
function label(c, text, sx, sy, { size = 11, weight = 600, fill = '#22303a', halo = 'rgb(255 255 255 / 0.85)' } = {}) {
	if (sy < -size || sy > H + size) return
	c.font = `${weight} ${size}px system-ui, sans-serif`
	const key = `${weight} ${size} ${text}`
	let half = widths.get(key)
	if (half === undefined) widths.set(key, (half = c.measureText(text).width / 2 + 3))
	if (sx + half < 0 || sx - half > W) return
	painted++
	c.textAlign = 'center'
	c.textBaseline = 'middle'
	if (halo) {
		c.strokeStyle = halo
		c.lineWidth = 3
		c.lineJoin = 'round'
		c.strokeText(text, sx, sy)
	}
	c.fillStyle = fill
	c.fillText(text, sx, sy)
}

// Sets `painted` to whether anything was painted, for the tiles.
function drawOver(c) {
	const z = cam.z
	screen(c)
	c.clearRect(0, 0, W, H)
	const view = worldView()
	painted = 0

	if (night > 0.12) {
		painted++
		c.save()
		c.globalAlpha = night
		world(c)
		if (!paths.slab.covers(isoView())) c.clip(paths.island)
		// Street lighting along the roads, floodlit aprons and the airfield's lights, at the positions mapped in
		// OpenStreetMap.
		c.lineCap = c.lineJoin = 'round'
		c.globalCompositeOperation = 'lighter'
		const glow = ['rgb(255 186 96 / 0.55)', 'rgb(255 196 120 / 0.4)', 'rgb(255 200 130 / 0.25)']
		for (let i = 0; i < 3; i++) {
			c.strokeStyle = glow[i]
			c.lineWidth = Math.max(4, [1.6, 1.1, 0.8][i] / z)
			for (const cell of visible(paths.roads[i], view)) c.stroke(cell.path)
		}
		c.fillStyle = 'rgb(255 222 160 / 0.13)'
		c.fill(paths.apron)
		screen(c)
		const L = paths.lights
		dots(c, L.taxi, 3, (_, edge) => (edge ? '#5a9dff' : '#55f08f'), 0.9)
		dots(c, L.edge, 2, '#fff1cf', 1.4)
		dots(c, L.rwy, 2, '#ffffff', 1)
		dots(c, L.approach, 3, '#fff6e0', 1.5)
		dots(c, L.papi, 2, (i) => (i % 4 < 2 ? '#ff4a3a' : '#ffffff'), 1.6)
		c.restore()
		// Lit terminals and windows. Close up, the buildings also cut the light of what stands behind them; from
		// further out that costs as much as drawing the buildings, for a few pixels.
		iso(c)
		lightBuildings(c, paths.buildings.blocks, isoView(), night, z >= 0.5)
	}

	screen(c)
	const NAME = 400 // further than half the longest name reaches from its point, in pixels; label() does the rest
	const on = (x, y, pad = 40, h = 0) => {
		const [sx, sy] = toScreen(x, y, h)
		return sx > -pad && sy > -pad && sx < W + pad && sy < H + pad ? [sx, sy] : null
	}
	const dark = night > 0.5
	const ink = dark ? '#eef2f5' : '#22303a'
	const halo = dark ? 'rgb(14 22 44 / 0.8)' : 'rgb(255 255 255 / 0.85)'

	if (z > 0.45) {
		// Taxiway names, the way the airfield signs show them: yellow on black.
		c.font = '700 10px system-ui, sans-serif'
		c.textAlign = 'center'
		c.textBaseline = 'middle'
		for (const t of map.taxiLabels) {
			const p = on(t.x, t.y)
			if (!p) continue
			const w = c.measureText(t.ref).width + 7
			painted++
			c.fillStyle = '#23272b'
			c.beginPath()
			c.roundRect(p[0] - w / 2, p[1] - 7, w, 14, 3)
			c.fill()
			c.fillStyle = '#f2cf45'
			c.fillText(t.ref, p[0], p[1] + 0.5)
		}
	}
	if (z > 1.1) {
		for (const s of map.stands) {
			const p = on(s.x, s.y)
			if (p) label(c, s.ref, p[0], p[1], { size: 10, weight: 600, fill: dark ? '#cfd6dc' : '#6a7480', halo })
		}
	}
	if (z > 2.2) {
		for (const g of map.gates) {
			const p = on(g.x, g.y)
			if (p) label(c, g.ref, p[0], p[1], { size: 10, weight: 700, fill: '#c8452f', halo })
		}
	}
	for (const l of labels ? map.labels : []) {
		if (l.kind === 'apron' ? z < 0.6 || z > 2.5 : l.kind === 'building' ? z < 0.5 : l.kind === 'landmark' ? z < 0.3 : z < 0.14) continue
		// Names of buildings sit on their roofs.
		const p = on(l.x, l.y, NAME, l.h || 0)
		if (!p) continue
		if (l.kind === 'terminal') label(c, l.text, p[0], p[1], { size: z > 0.5 ? 13 : 11, weight: 700, fill: ink, halo })
		else if (l.kind === 'landmark') label(c, l.text, p[0], p[1] - 10, { size: 11, weight: 600, fill: dark ? '#d5dce2' : '#4f5a64', halo })
		else label(c, l.text, p[0], p[1], { size: 10, weight: 500, fill: dark ? '#b9c2ca' : '#7a838c', halo })
	}
	if (z > 0.11) {
		// The stations' markers stay when the names are off.
		const stop = (s, colour, letter) => {
			const p = on(s.x, s.y, NAME)
			if (!p) return
			if (p[0] > -8 && p[1] > -8 && p[0] < W + 8 && p[1] < H + 8) {
				painted++
				c.fillStyle = colour
				c.beginPath()
				c.arc(p[0], p[1], 6, 0, Math.PI * 2)
				c.fill()
				label(c, letter, p[0], p[1] + 0.5, { size: 8, weight: 700, fill: '#fff', halo: null })
			}
			if (labels && z > 0.2) label(c, s.name, p[0], p[1] + 14, { size: 10, weight: 500, fill: ink, halo })
		}
		for (const s of map.metroStations) stop(s, '#1f5fa8', 'M')
		for (const s of map.railStations) stop(s, '#4a5661', 'R')
	}
	if (z > 0.11 && z < 0.5) {
		const [a, b] = map.runway.paved
		const names = map.runway.names
		for (const [end, name, away] of [
			[a, names[0], 1],
			[b, names[1], -1],
		]) {
			// Just beyond each end of the runway, on its line.
			const d = 170 * away
			const p = on(end[0] - Math.sin(map.runway.bearing * rad) * d, end[1] + Math.cos(map.runway.bearing * rad) * d)
			if (p) label(c, name, p[0], p[1], { size: 12, weight: 700, fill: ink, halo })
		}
	}
}

// ---------------------------------------------------------------- weather and daylight

let weather = null
const clouds = []

function setClouds() {
	const cover = { FEW: 3, SCT: 6, BKN: 10, OVC: 14 }
	const want = Math.max(0, ...(weather?.clouds || []).map((c) => cover[c.cover] || 0))
	const b = map.bounds
	while (clouds.length < want) clouds.push({ x: b.minX + Math.random() * (b.maxX - b.minX), y: b.minY + Math.random() * (b.maxY - b.minY), r: 500 + Math.random() * 700, sx: 0.8 + Math.random() * 0.7 })
	clouds.length = Math.min(clouds.length, want)
}

function moveClouds(dt) {
	if (!weather || !clouds.length) return
	const dir = (typeof weather.wdir === 'number' ? weather.wdir : 0) * rad
	const speed = Math.max(2, (weather.wspd || 0) * KT) * 4 // faster than life, so the drift can be seen
	const b = map.bounds
	for (const c of clouds) {
		c.x -= Math.sin(dir) * speed * dt
		c.y += Math.cos(dir) * speed * dt
		if (c.x < b.minX - c.r * 1.5) c.x = b.maxX + c.r * 1.5
		if (c.x > b.maxX + c.r * 1.5) c.x = b.minX - c.r * 1.5
		if (c.y < b.minY - c.r) c.y = b.maxY + c.r
		if (c.y > b.maxY + c.r) c.y = b.minY - c.r
	}
}

function drawClouds() {
	if (!clouds.length) return
	world(ctx)
	for (const c of clouds) {
		// The shadow lies on the ground at its middle; it is soft and wide, so its edges need not follow the hills.
		ctx.save()
		ctx.translate(...warp(c.x, c.y))
		ctx.scale(c.sx * 1.5, 1)
		const g = ctx.createRadialGradient(0, 0, 0, 0, 0, c.r)
		g.addColorStop(0, 'rgb(30 45 70 / 0.13)')
		g.addColorStop(0.6, 'rgb(30 45 70 / 0.08)')
		g.addColorStop(1, 'rgb(30 45 70 / 0)')
		ctx.fillStyle = g
		ctx.fillRect(-c.r, -c.r, c.r * 2, c.r * 2)
		ctx.restore()
	}
}

function updateNight() {
	const forced = params.get('sky')
	const next = forced === 'night' ? 1 : forced === 'day' ? 0 : nightLevel(Date.now(), map.origin.lat, map.origin.lon)
	if (Math.abs(next - night) < 0.004 && next !== 0 && next !== 1) return
	if (next === night) return
	night = next
	$('night').style.opacity = String(0.8 * night)
	redraw()
}

const POINTS = t('compass').split(' ')
const compass = (deg) => POINTS[Math.round(deg / 45) % 8]
const SKY = ['FEW', 'SCT', 'BKN', 'OVC']

function applyWeather(data) {
	try {
		if (!data || !data.raw) throw new Error('no weather')
		weather = data
		const calm = !weather.wspd
		const variable = typeof weather.wdir !== 'number'
		$('wind').textContent = calm ? t('calm') : `${variable ? t('variable') : `${String(weather.wdir).padStart(3, '0')}° ${compass(weather.wdir)}`} · ${weather.wspd} kt${weather.wgst ? t('gusts', { n: weather.wgst }) : ''}`
		const top = (weather.clouds || []).reduce((best, c) => (SKY.indexOf(c.cover) > SKY.indexOf(best) ? c.cover : best), '')
		$('wx').textContent = `${Math.round(weather.temp)}°C · ${weather.wx || (top ? t(top) : t('clear'))} · ${weather.qnh} hPa`
		$('metar').textContent = weather.raw
		setClouds()
		updateRunwayInUse()
	} catch {
		$('wx').textContent = t('unavailable')
	}
}

// ---------------------------------------------------------------- cars

// The cars are made up (cars.js): how many and how fast follows the hour in Porto, not the real roads. They are
// drawn above the night's tint, so they are darkened here and carry their own lights.
let traffic = null
let covered = null
let busy = 0
const carAt = {}

function startCars(hidden) {
	covered = hidden
	if (params.get('cars') === 'off' || !map.roadInfo) return
	const net = buildNetwork(map.roads, map.roadInfo)
	// A road on a bridge carries its deck's heights, so that its cars are drawn up on the deck.
	const byPoints = new Map(net.ways.map((w) => [w.p, w]))
	for (const d of map.decks || []) {
		const way = d.c < 3 && byPoints.get(map.roads[d.c][d.i])
		if (way) way.z = Float32Array.from(d.z, (v) => v / 10)
	}
	traffic = createTraffic(net)
	busy = busyness()
	traffic.fill(busy)
}

// Heights in metres, for the models below and their shadows.
const VEHICLE_HEIGHT = { car: 1.45, taxi: 1.65, lorry: 3.8, bus: 3.1, 'apron-bus': KINDS['apron-bus'].tall, ops: KINDS.ops.tall, tug: KINDS.tug.tall }
const TAXI_SIGN = '#f3f0e2'
const GLASS = '#39454f'
const LORRY_CAB = '#3d5a78'
// A colour mixed towards a dark blue-grey by `k`, for the sides in shade, and further by the night's `dark`.
const shades = new Map()
function shade(hex, k, dark) {
	const key = `${hex}${k}${Math.round(dark * 20)}`
	let out = shades.get(key)
	if (!out) {
		const n = parseInt(hex.slice(1), 16)
		const t = k + (Math.round(dark * 20) / 20) * (1 - k)
		const ch = (v, to) => Math.round(v + (to - v) * t)
		out = `rgb(${ch(n >> 16, 22)} ${ch((n >> 8) & 255, 28)} ${ch(n & 255, 48)})`
		shades.set(key, out)
	}
	return out
}

// Boxes standing on the ground, seen as the buildings are: the sides that face the viewer, lit or in shade by where
// the sun is, and the top. `v` holds the place on screen of the box's middle (sx, sy), one metre forwards (fx, fy)
// and to the right (rx, ry) on screen, the pixels per metre of height (up) and its direction on the map (ux, uy).
function boxes(c, v, dark) {
	const { sx, sy, fx, fy, rx, ry, up, ux, uy } = v
	const X = (a, r) => sx + fx * a + rx * r
	const Y = (a, r, zh) => sy + fy * a + ry * r - zh * up
	const face = (pts, fill) => {
		c.fillStyle = fill
		c.beginPath()
		c.moveTo(X(pts[0], pts[1]), Y(pts[0], pts[1], pts[2]))
		for (let i = 3; i < pts.length; i += 3) c.lineTo(X(pts[i], pts[i + 1]), Y(pts[i], pts[i + 1], pts[i + 2]))
		c.fill()
	}
	// A box from a0 to a1 along, `half` wide each side, from z0 to z1 metres up. `ends` and `sides` replace the
	// colour of the front and back, and of the two long sides; `band` paints a strip [from, to] metres up across the
	// long sides and the front (the windows of a bus), in `bandColour` if given (lit windows, which the night does
	// not darken), and only on the long sides with `sidesOnly`; `stripe` [from, to, colour] is another strip, of
	// paint. `roof` is the top's colour.
	return (a0, a1, half, z0, z1, colour, { ends, sides, band, bandColour, stripe, sidesOnly, roof } = {}) => {
		const walls = [
			// [normal on the map, the face's two bottom corners as (a, r)]
			[ux, uy, a1, half, a1, -half, ends],
			[-ux, -uy, a0, -half, a0, half, ends],
			[-uy, ux, a0, half, a1, half, sides],
			[uy, -ux, a1, -half, a0, -half, sides],
		]
		walls.forEach(([nx, ny, pa, pr, qa, qr, paint], i) => {
			if (nx * VIEWER[0] + ny * VIEWER[1] <= 0) return
			const k = nx * SUN[0] + ny * SUN[1] > 0 ? 0.1 : 0.32
			face([pa, pr, z0, qa, qr, z0, qa, qr, z1, pa, pr, z1], shade(paint || colour, k, dark))
			if (i === 1 || (sidesOnly && i < 2)) return
			if (stripe) face([pa, pr, stripe[0], qa, qr, stripe[0], qa, qr, stripe[1], pa, pr, stripe[1]], shade(stripe[2], k, dark))
			if (band) {
				// Inset a little from the face's ends so the strip reads as windows set in the side.
				const ia = pa + (qa - pa) * 0.06
				const ir = pr + (qr - pr) * 0.06
				const ja = qa + (pa - qa) * 0.06
				const jr = qr + (pr - qr) * 0.06
				face([ia, ir, band[0], ja, jr, band[0], ja, jr, band[1], ia, ir, band[1]], bandColour || shade(GLASS, k * 0.5, dark))
			}
		})
		face([a0, half, z1, a1, half, z1, a1, -half, z1, a0, -half, z1], shade(roof || colour, 0, dark))
	}
}

// Draws a vehicle as boxes standing on the road (see boxes).
function drawVehicle(c, car, v, dark) {
	const { ux, uy } = v
	const h = car.len / 2
	const w = car.wid / 2
	const box = boxes(c, v, dark)
	const nearFront = ux * VIEWER[0] + uy * VIEWER[1] > 0
	if (car.kind === 'lorry') {
		// A cab at the front and a taller cargo box behind it, the farther one drawn first.
		const cab = () => box(h - 2.4, h, w, 0, 2.9, LORRY_CAB, { band: [1.6, 2.6] })
		const cargo = () => box(-h, h - 2.7, w, 0, VEHICLE_HEIGHT.lorry, car.colour)
		if (nearFront) {
			cargo()
			cab()
		} else {
			cab()
			cargo()
		}
		return
	}
	if (car.kind === 'bus') {
		box(-h, h, w, 0, VEHICLE_HEIGHT.bus, car.colour, { band: [1.35, 2.55] })
		return
	}
	if (car.kind === 'apron-bus') {
		// Low floor, glass from knee height nearly to the roof, a stripe of colour under the glass.
		box(-h, h, w, 0, car.tall, car.colour, { band: [0.75, 2.6], stripe: [0.35, 0.6, car.stripe], roof: '#d6d9d8' })
		return
	}
	if (car.kind === 'ops') {
		// A small van: the body, the cabin with glass all round, and the light bar across the roof.
		box(-h, h, w, 0, 0.85, car.colour)
		box(-h * 0.7, h * 0.45, w * 0.9, 0.85, car.tall - 0.12, car.colour, { ends: GLASS, sides: GLASS })
		box(-h * 0.05, h * 0.15, w * 0.7, car.tall - 0.12, car.tall, '#e8862a')
		return
	}
	if (car.kind === 'tug') {
		// A low bonnet in front, and at the back the driver's seat under a thin canopy held up by the seat's back.
		const body = () => box(-h * 0.1, h, w, 0, 0.9, car.colour)
		const cab = () => {
			box(-h, -h * 0.1, w, 0, 0.55, '#4d5358')
			box(-h * 0.95, -h * 0.82, w * 0.45, 0.55, car.tall - 0.1, '#3a3f44')
			box(-h, h * 0.05, w, car.tall - 0.1, car.tall, '#e8862a')
		}
		if (nearFront) {
			cab()
			body()
		} else {
			body()
			cab()
		}
		return
	}
	// A car: the body, and the cabin on it with glass all round and the roof (green on a taxi) on top. A taxi also
	// carries its sign on the roof.
	box(-h, h, w, 0, 0.8, car.colour)
	box(-h * 0.55, h * 0.3, w * 0.86, 0.8, VEHICLE_HEIGHT.car, car.roof || car.colour, { ends: GLASS, sides: GLASS })
	if (car.kind === 'taxi') box(-h * 0.2, h * 0.02, w * 0.4, VEHICLE_HEIGHT.car, VEHICLE_HEIGHT.taxi, TAXI_SIGN)
}

// One vehicle at (x, y), going along (ux, uy): a dot from far away; close up, boxes with a shadow, and at night its
// lamps. `deck` is the height of the bridge's deck it is on, or -1 on the ground.
function drawOneVehicle(c, car, x, y, deck, ux, uy, alpha, time) {
	const z = cam.z
	const [ma, mb, mc, md] = M
	const dark = night * 0.7
	const lit = night > 0.35
	const [sx, sy] = raised(x, y, deck)
	// One metre forwards and one metre to the right, on screen.
	const fx = (ma * ux + mc * uy) * z
	const fy = (mb * ux + md * uy) * z
	const rx = (-ma * uy + mc * ux) * z
	const ry = (-mb * uy + md * ux) * z
	const long = car.len * z
	c.globalAlpha = alpha
	if (long < 5) {
		// A dot. At night it is the car's lights: white coming towards the viewer, red going away.
		const r = Math.max(0.75, car.wid * z * 0.5)
		c.fillStyle = lit ? (car.beacon ? '#ffab3a' : fy > 0 ? '#fff0c2' : '#ff5b47') : car.colour
		c.fillRect(sx - r, sy - r, 2 * r, 2 * r)
		if (!lit && dark) {
			c.fillStyle = `rgb(14 20 44 / ${dark})`
			c.fillRect(sx - r, sy - r, 2 * r, 2 * r)
		}
		return
	}
	const h = car.len / 2
	const w = car.wid / 2
	const up = LIFT * z
	const tall = VEHICLE_HEIGHT[car.kind]
	// Its shadow, a little to the east as every shadow on the map: the footprint swept along the shadow of the
	// vehicle's height.
	c.fillStyle = `rgb(40 30 24 / ${0.22 * (1 - night)})`
	const ox = (ma * SHADOW[0] + mc * SHADOW[1]) * z * tall
	const oy = (mb * SHADOW[0] + md * SHADOW[1]) * z * tall
	c.beginPath()
	for (let i = 0; i <= 4; i++) {
		const px = sx + (ox * i) / 4
		const py = sy + (oy * i) / 4
		c.moveTo(px - fx * h + rx * w, py - fy * h + ry * w)
		c.lineTo(px + fx * h + rx * w, py + fy * h + ry * w)
		c.lineTo(px + fx * h - rx * w, py + fy * h - ry * w)
		c.lineTo(px - fx * h - rx * w, py - fy * h - ry * w)
	}
	c.fill()
	drawVehicle(c, car, { sx, sy, fx, fy, rx, ry, up, ux, uy }, dark)
	if (lit) {
		c.globalAlpha = alpha * night
		// The beam on the road ahead, the headlights and the tail lights.
		c.fillStyle = 'rgb(255 236 180 / 0.16)'
		c.beginPath()
		c.moveTo(sx + fx * h, sy + fy * h)
		c.lineTo(sx + fx * (h + 16) + rx * 3.2, sy + fy * (h + 16) + ry * 3.2)
		c.lineTo(sx + fx * (h + 16) - rx * 3.2, sy + fy * (h + 16) - ry * 3.2)
		c.fill()
		// The lamps, on whichever end of the vehicle faces the viewer, at the height of its bumper.
		const r = Math.max(0.7, 0.22 * z)
		const ahead = ux * VIEWER[0] + uy * VIEWER[1] > 0 ? 1 : -1
		const lamp = 0.65 * up
		c.fillStyle = ahead > 0 ? '#fff3cf' : '#ff4a38'
		for (const side of [-0.7, 0.7]) c.fillRect(sx + fx * h * ahead + rx * w * side - r, sy + fy * h * ahead + ry * w * side - lamp - r, 2 * r, 2 * r)
		if (car.kind === 'taxi') {
			// The roof sign, lit.
			const ay = sy - fy * h * 0.09 - VEHICLE_HEIGHT.taxi * up
			c.fillStyle = '#fff6d8'
			c.fillRect(sx - fx * h * 0.09 - 1.4 * r, ay - r, 2.8 * r, 1.6 * r)
		}
	}
	if (car.beacon && z > 0.4) {
		// The amber light on the roof, turning: it flashes day and night.
		if ((time + car.phase) % 900 < 160) {
			c.globalAlpha = alpha
			const r = Math.max(1.2, 0.35 * z)
			const by = sy - (car.tall + 0.15) * up
			c.fillStyle = 'rgb(255 170 50 / 0.35)'
			c.beginPath()
			c.arc(sx, by, r * 3, 0, Math.PI * 2)
			c.fill()
			c.fillStyle = '#ffc14d'
			c.fillRect(sx - r, by - r, 2 * r, 2 * r)
		}
	}
}

function drawCars(dt, time) {
	const c = ctxCars
	screen(c)
	c.clearRect(0, 0, W, H)
	drawTrains(c)
	if (traffic) traffic.step(dt, busy)
	// Too small to see from far away: they fade in as the view comes closer.
	const near = clamp((cam.z - 0.13) / 0.09, 0, 1)
	if (!near) return
	const view = worldView()
	const inView = (x, y) => x >= view.x0 - 20 && x <= view.x1 + 20 && y >= view.y0 - 20 && y <= view.y1 + 20 && onIsland(x, y)
	// The airport's own vehicles, where the feed puts them, turned to where they last went.
	for (const v of vehicles.values()) {
		if (v.hdg === null) continue
		v.shown = clamp(v.shown + (covered?.(v.x, v.y) ? -1 : 1) * dt * 6, 0, 1)
		if (!inView(v.x, v.y) || v.shown * near < 0.03) continue
		drawOneVehicle(c, v, v.x, v.y, -1, Math.sin(v.hdg * rad), -Math.cos(v.hdg * rad), v.shown * near, time)
	}
	c.globalAlpha = 1
	if (!traffic) return
	for (const car of traffic.cars) {
		locate(car, carAt)
		const { x, y, ux, uy, z: deck } = carAt
		// Behind a building the car is still there, but must not be drawn over the wall.
		car.shown = clamp(car.shown + (isHidden(car, covered) ? -1 : 1) * dt * 6, 0, 1)
		if (!inView(x, y)) continue
		const alpha = car.fade * car.shown * near
		if (alpha < 0.03) continue
		drawOneVehicle(c, car, x, y, deck, ux, uy, alpha, time)
	}
	c.globalAlpha = 1
}

// ---------------------------------------------------------------- trains

// The trains are estimated from the timetables (trains.js): where each train of each line should be now. They are
// drawn on #cars, under the cars, as a row of boxes along the track, and named on #live. The railway's trains and
// the Metro's are counted apart, and `?trains=off` and `?metro=off` hide one or the other.
let rails = null
let trainCover = null
const trainCount = { rail: -1, metro: -1 }
const netOf = (line) => line.net || 'rail'
const trainLabels = []
const TRAIN_WIDTH = 2.9
const CONTAINERS = ['#d9662b', '#3c6fa8', '#8c2f2a', '#2f6d55', '#c9a43a', '#5d6b78', '#e9e9e4']
const LABEL_PAINT = { urbano: '#2e7d3c', alfa: '#4a5258', ic: '#a63a28', regional: '#b8611f', freight: '#5d6b78' }
const at0 = {}
const at1 = {}

function startTrains(cover) {
	const plan = map.rail ? planTrains(map) : { lines: [] }
	const off = { rail: params.get('trains') === 'off', metro: params.get('metro') === 'off' }
	plan.lines = plan.lines.filter((l) => !off[netOf(l.line)])
	const has = (net) => plan.lines.some((l) => netOf(l.line) === net)
	for (const id of ['count-trains-label', 'count-trains', 'trains-note']) $(id).hidden = !has('rail')
	for (const id of ['count-metro-label', 'count-metro', 'metro-note']) $(id).hidden = !has('metro')
	if (!plan.lines.length) return
	rails = plan
	trainCover = cover
	showTrainKey()
	$('trains-section').hidden = false
}

// The key to the letters on the trains' labels, in the panel: the kinds of train the railway has here, and the
// Metro's lines, which are known by their letters.
function showTrainKey() {
	const disc = (letter, paint) => {
		const b = document.createElement('b')
		b.textContent = letter
		b.style.setProperty('--paint', paint)
		return b
	}
	const running = new Set(rails.lines.filter((l) => netOf(l.line) === 'rail').map((l) => l.line.kind))
	const items = Object.entries(TRAIN_KINDS)
		.filter(([id]) => running.has(id))
		.map(([id, kind]) => {
			const item = document.createElement('span')
			item.append(disc(kind.letter, LABEL_PAINT[id] || '#4a5661'), id === 'freight' ? t('freight') : kind.name)
			return item
		})
	const metro = rails.lines.filter((l) => netOf(l.line) === 'metro')
	if (metro.length) {
		const item = document.createElement('span')
		item.append(...metro.map((l) => disc(l.line.id, l.line.colour)), TRAIN_KINDS.metro.name)
		items.push(item)
	}
	$('trains-key').replaceChildren(...items)
	$('trains-key').hidden = !items.length
}

// Whether the point s metres along a way is behind a building, worked out every 5 m along it when first asked.
function trainHidden(way, s) {
	if (!way.hidden) {
		way.hidden = new Uint8Array(Math.floor(way.track.len / 5) + 2)
		const at = {}
		for (let i = 0; i < way.hidden.length; i++) {
			pointAt(way.track, i * 5, at)
			way.hidden[i] = trainCover(at.x, at.y) ? 1 : 0
		}
	}
	return way.hidden[Math.round(s / 5)] === 1
}

function drawTrains(c) {
	trainLabels.length = 0
	if (!rails) return
	const trains = trainsAt(rails, Date.now())
	const metro = trains.reduce((n, train) => n + (netOf(train.line) === 'metro'), 0)
	const rail = trains.length - metro
	if (rail !== trainCount.rail || metro !== trainCount.metro) {
		Object.assign(trainCount, { rail, metro })
		$('count-trains').textContent = String(rail)
		$('count-metro').textContent = String(metro)
		$('trains-count').textContent = String(trains.length)
	}
	const z = cam.z
	const view = worldView()
	const [ma, mb, mc, md] = M
	const dark = night * 0.7
	const lit = night > 0.35
	const parts = []
	for (const train of trains) {
		let head = null
		for (const part of carsOf(train)) {
			const mid = (part.front + part.back) / 2
			if (inTunnel(train.way.track, mid)) continue
			pointAt(train.way.track, part.front, at0)
			pointAt(train.way.track, part.back, at1)
			// On a bridge a train is above the roofs beside it.
			const deck = at0.z >= 0 && at1.z >= 0 ? (at0.z + at1.z) / 2 : -1
			if (deck < 0 && trainHidden(train.way, mid)) continue
			const x = (at0.x + at1.x) / 2
			const y = (at0.y + at1.y) / 2
			if (x < view.x0 - 40 || x > view.x1 + 40 || y < view.y0 - 40 || y > view.y1 + 40 || !onIsland(x, y)) continue
			const len = Math.hypot(at0.x - at1.x, at0.y - at1.y)
			if (len < 1) continue
			parts.push({ train, part, x, y, deck, ux: (at0.x - at1.x) / len, uy: (at0.y - at1.y) / len, len })
			if (!head) head = parts.at(-1)
		}
		if (head) {
			const [sx, sy] = raised(head.x, head.y, head.deck, train.kind.tall + 2)
			trainLabels.push({ sx, sy, ...trainLabel(train), paint: train.line.colour || LABEL_PAINT[train.line.kind] || '#4a5661' })
		}
	}
	// The farthest first, so that nearer cars cover them.
	parts.sort((a, b) => isoV(a.x, a.y) - isoV(b.x, b.y))
	for (const { train, part, x, y, deck, ux, uy, len } of parts) {
		const kind = train.kind
		const [sx, sy] = raised(x, y, deck)
		const fx = (ma * ux + mc * uy) * z
		const fy = (mb * ux + md * uy) * z
		const rx = (-ma * uy + mc * ux) * z
		const ry = (-mb * uy + md * ux) * z
		const h = len / 2
		const w = (kind.wide || TRAIN_WIDTH) / 2
		const body = part.loco ? kind.loco.body : kind.body
		if (len * z < 6) {
			// From far away a car is a short thick line in its colour; at night a line of lit windows. A Metro car
			// is a bar in its line's colour with a pale edge under it, so that the lines can be told apart.
			const width = Math.max(1.4, (kind.wide || TRAIN_WIDTH) * z)
			const bar = (paint, wide) => {
				c.strokeStyle = paint
				c.lineWidth = wide
				c.beginPath()
				c.moveTo(sx - fx * h, sy - fy * h)
				c.lineTo(sx + fx * h, sy + fy * h)
				c.stroke()
			}
			c.lineCap = 'butt'
			if (train.line.colour) {
				bar(lit ? '#1d2126' : '#fbfaf7', Math.max(2.2, width) + 2)
				bar(train.line.colour, Math.max(2.2, width))
			} else bar(lit && !kind.wagons ? '#f4d79a' : shade(body, 0.1, dark), width)
			continue
		}
		const up = LIFT * z
		// The shadow, a little to the east, as every shadow on the map.
		const ox = (ma * SHADOW[0] + mc * SHADOW[1]) * z * kind.tall
		const oy = (mb * SHADOW[0] + md * SHADOW[1]) * z * kind.tall
		c.fillStyle = `rgb(40 30 24 / ${0.22 * (1 - night)})`
		c.beginPath()
		for (let i = 0; i <= 4; i++) {
			const px = sx + (ox * i) / 4
			const py = sy + (oy * i) / 4
			c.moveTo(px - fx * h + rx * w, py - fy * h + ry * w)
			c.lineTo(px + fx * h + rx * w, py + fy * h + ry * w)
			c.lineTo(px + fx * h - rx * w, py + fy * h - ry * w)
			c.lineTo(px - fx * h - rx * w, py - fy * h - ry * w)
		}
		c.fill()
		const box = boxes(c, { sx, sy, fx, fy, rx, ry, up, ux, uy }, dark)
		const windows = lit ? '#f4d79a' : null
		// The bogies and the frame under the body, dark.
		box(-h + 0.6, h - 0.6, w * 0.8, 0, 1.1, '#3a3d40')
		if (kind.wagons && !part.loco) {
			// A container wagon: the flat frame, and one long container or two short ones.
			// Chosen by the wagon's place in its train, so that a wagon keeps its containers as the train moves.
			const n = part.n + train.seed
			const colour = CONTAINERS[(n * 7 + train.dir * 3) % CONTAINERS.length]
			box(-h, h, w * 0.92, 1.1, 1.4, '#55595d')
			if ((n + train.dir) % 3) box(-h + 0.4, h - 0.4, w * 0.86, 1.4, kind.tall, colour)
			else {
				box(-h + 0.4, -0.3, w * 0.86, 1.4, kind.tall, colour)
				box(0.3, h - 0.4, w * 0.86, 1.4, kind.tall, CONTAINERS[(n * 3 + 1) % CONTAINERS.length])
			}
			continue
		}
		if (part.loco) {
			// A locomotive: its body with the cab's windows across the end it is heading towards.
			box(-h, h, w, 1.1, kind.tall, body, { band: [2.5, 3.3], bandColour: windows, roof: '#5f6468' })
			continue
		}
		// A coach or a unit's car: the body, the band of windows along it and the line's stripe under them.
		box(-h, h, w, 1.1, kind.tall, body, { band: [2.1, 3.1], bandColour: windows || shade(kind.band || GLASS, 0.15, dark), stripe: kind.stripe && [1.4, 1.75, kind.stripe], sidesOnly: !part.cab, roof: '#b9bec2' })
		if (part.cab && lit) {
			// The lamps at the cab's end facing the viewer.
			const ahead = ux * VIEWER[0] + uy * VIEWER[1] > 0 ? 1 : -1
			const r = Math.max(0.7, 0.25 * z)
			c.fillStyle = ahead > 0 ? '#fff3cf' : '#ff4a38'
			for (const side of [-0.6, 0.6]) c.fillRect(sx + fx * h * ahead + rx * w * side - r, sy + fy * h * ahead + ry * w * side - 1.6 * up - r, 2 * r, 2 * r)
		}
	}
}

// The trains' labels, on #live, above everything. They are always shown, like the aircraft's callsigns: a small
// pill in the colour of the train's kind or of its Metro line, with the letter of the kind, or of the Metro line, in a white disc and
// where the train is going.
const LABEL_FONT = '600 10px system-ui, sans-serif'
// Where the labels drawn on #live in this frame are, as [x, y, width, height], so that the vessels' names keep clear.
const labelBoxes = []
const overlaps = (a, b) => a[0] < b[0] + b[2] + 2 && b[0] < a[0] + a[2] + 2 && a[1] < b[1] + b[3] + 1 && b[1] < a[1] + a[3] + 1
const LETTER_FONT = '700 8px system-ui, sans-serif'
function drawTrainLabels(c) {
	c.textBaseline = 'middle'
	for (const l of trainLabels) {
		if (l.sx < -200 || l.sx > W + 20 || l.sy < -20 || l.sy > H + 20) continue
		c.font = LABEL_FONT
		const x = l.sx + 4
		const y = l.sy - 7
		const textX = x + (l.letter ? 15 : 6)
		const w = l.text ? textX - x + c.measureText(l.text).width + 6 : 14
		c.fillStyle = l.paint
		c.beginPath()
		c.roundRect(x, y - 7, w, 14, 7)
		c.fill()
		labelBoxes.push([x, y - 7, w, 14])
		if (l.text) {
			c.textAlign = 'left'
			c.fillStyle = '#fff'
			c.fillText(l.text, textX, y + 0.5)
		}
		if (l.letter) {
			c.fillStyle = '#fff'
			c.beginPath()
			c.arc(x + 7, y, 5, 0, Math.PI * 2)
			c.fill()
			c.font = LETTER_FONT
			c.textAlign = 'center'
			c.fillStyle = l.paint
			c.fillText(l.letter, x + 7, y + 0.5)
		}
	}
}

// ---------------------------------------------------------------- aircraft

const planes = new Map()
// The airport's vehicles that carry a transponder (vehicles.js). They are placed like the aircraft but drawn with the
// cars, and are not listed.
const vehicles = new Map()
let clockOffset = null
let selected = null
let hovered = null
let following = false
let feedOk = true
let feedNote = ''
const project = (lat, lon) => [(lon - map.origin.lon) * map.metres.lon, -(lat - map.origin.lat) * map.metres.lat]
const turn = (from, to) => ((to - from + 540) % 360) - 180 // the short way round, in degrees

function applyAircraft(data) {
	try {
		if (!data || !Array.isArray(data.ac)) throw new Error('no aircraft')
		feedOk = !data.stale
		feedNote = t('feedStale')
		if (data.source) $('p-source').textContent = data.source
		const offset = data.now - Date.now()
		clockOffset = clockOffset === null ? offset : clockOffset * 0.8 + offset * 0.2
		for (let a of data.ac) {
			const vehicle = isGroundVehicle(a)
			const into = vehicle ? vehicles : planes
			// Moved over if it was first taken for the other (its category can arrive late).
			const other = vehicle ? planes : vehicles
			if (other.has(a.hex)) {
				other.delete(a.hex)
				if (selected === a.hex) select(null)
			}
			let p = into.get(a.hex)
			const [x, y] = project(a.lat, a.lon)
			if (!p) {
				p = { hex: a.hex, samples: [], trail: [], x, y, hdg: null, alt: 0, lift: 0, up: 0, gs: 0, flight: null, details: null }
				if (vehicle) {
					const kind = vehicleKind(a.hex, a.cat)
					// `phase` keeps the beacons of several vehicles from flashing together.
					Object.assign(p, KINDS[kind], { kind, shown: 1, phase: parseInt(a.hex.slice(-3), 16) || 0 })
				}
				into.set(a.hex, p)
			}
			if (vehicle) a = { ...a, ground: true, alt: 0 }
			Object.assign(p, { callsign: a.flight, reg: a.reg, type: a.type, desc: a.desc, cat: a.cat, squawk: a.squawk, ground: a.ground, vs: a.vs })
			// Remembered so a take-off is not mistaken for an arrival in the seconds after lift-off, and the other way round.
			if (a.ground) p.wasOnGround = true
			else p.wasAirborne = true
			const t = data.now - a.seen * 1000
			const last = p.samples.at(-1)
			if (last && t < last.t + 300) continue
			// A stopped aircraft's track is noise, so it keeps the heading it had unless the transponder sends one.
			let hdg = a.ground ? (a.heading ?? (a.gs > 3 ? a.track : null)) : (a.track ?? a.heading)
			hdg ??= last?.hdg ?? standHeading(x, y)
			p.samples.push({ t, x, y, hdg, alt: Math.max(0, a.alt ?? last?.alt ?? 0), gs: a.gs ?? 0, track: a.track ?? hdg })
			if (p.samples.length > 14) p.samples.shift()
		}
		const now = Date.now() + clockOffset
		for (const [hex, p] of planes) {
			const age = now - p.samples.at(-1).t
			if (age > (p.ground ? 150000 : 40000)) {
				planes.delete(hex)
				if (selected === hex) select(null)
			}
		}
		for (const [hex, v] of vehicles) if (now - v.samples.at(-1).t > 150000) vehicles.delete(hex)
		updateRunwayInUse()
		updateLists()
	} catch {
		feedOk = false
		feedNote = t('feedDown')
	}
	const notice = $('notice')
	notice.hidden = feedOk
	if (!feedOk) notice.textContent = feedNote
}

// Where each aircraft is drawn: between the two reports either side of the display time, or carried forward on its
// last track for a few seconds when the next report is late.
function place(p, T, dt) {
	const s = p.samples
	let i = s.length - 1
	while (i > 0 && s[i].t > T) i--
	const a = s[i]
	const b = s[i + 1]
	let x, y, hdg, alt, gs
	if (b && T >= a.t) {
		const k = (T - a.t) / (b.t - a.t)
		x = a.x + (b.x - a.x) * k
		y = a.y + (b.y - a.y) * k
		hdg = a.hdg + turn(a.hdg, b.hdg) * k
		alt = a.alt + (b.alt - a.alt) * k
		gs = a.gs + (b.gs - a.gs) * k
	} else {
		const ahead = clamp((T - a.t) / 1000, 0, 8)
		const speed = a.gs > 2 ? a.gs * KT : 0
		x = a.x + Math.sin(a.track * rad) * speed * ahead
		y = a.y - Math.cos(a.track * rad) * speed * ahead
		hdg = a.hdg
		alt = a.alt
		gs = a.gs
	}
	if (p.hdg === null) Object.assign(p, { x, y, hdg, alt, gs, lift: liftOf(p.ground, alt) })
	// Eased towards the target, which hides the small corrections between reports.
	const k = 1 - Math.exp(-dt / 0.18)
	p.x += (x - p.x) * k
	p.y += (y - p.y) * k
	p.hdg = (p.hdg + turn(p.hdg, hdg) * k + 360) % 360
	p.alt = alt
	p.gs = gs
	p.lift += (liftOf(p.ground, alt) - p.lift) * (1 - Math.exp(-dt / 0.6))
	p.up = upOf(p)
	const last = p.trail.at(-1)
	if (gs > 3 && (!last || Math.hypot(last[0] - p.x, last[1] - p.y) > 25)) {
		p.trail.push([p.x, p.y, p.up])
		if (p.trail.length > 260) p.trail.shift()
	}
}

// How high an aircraft is drawn above the runway, in metres: its height above it, squeezed so that one passing over
// at a few thousand feet stays near the map while one on final still comes visibly down to the ground.
const FIELD_FT = 228 // the airport's elevation
const SQUEEZE = 0.35
function liftOf(onGround, alt) {
	if (onGround) return 0
	// The feed's altitude is barometric, against the standard 1013 hPa; on the field it reads the elevation only
	// when the local pressure is standard, and about 27 ft less for every hPa above it.
	const field = FIELD_FT - ((weather?.qnh ?? 1013.25) - 1013.25) * 27.3
	return Math.min(Math.max(0, alt - field) * 0.3048 * SQUEEZE, 320)
}
// How far up the screen an aircraft is drawn, in iso units. On the ground it sits on the ground. In the air it is
// at the runway's level plus its squeezed height, measured from the nearest point of the runway so that it comes
// down onto the runway wherever that is lower or higher; over hills it keeps its squeezed height above them instead,
// so it never sinks into them. Close to the ground the level eases over to the ground under the aircraft, so that
// landing anywhere (a helicopter on a pad) puts it down without a jump.
function upOf(p) {
	const e = elevation(p.x, p.y)
	const { a, b } = map.runway
	const dx = b[0] - a[0]
	const dy = b[1] - a[1]
	const k = clamp(((p.x - a[0]) * dx + (p.y - a[1]) * dy) / (dx * dx + dy * dy), 0, 1)
	const field = elevation(a[0] + dx * k, a[1] + dy * k)
	const level = e + (field - e) * clamp(p.lift / 15, 0, 1)
	return Math.max(level * TERRAIN_LIFT + p.lift * LIFT, e * TERRAIN_LIFT + Math.max(0, p.lift - (e - field) * SQUEEZE) * LIFT)
}
// The point of the flat map to put in the middle of the screen so that an aircraft is there.
function aim(p) {
	const [dx, dy] = ground(0, -p.up)
	return [p.x + dx, p.y + dy]
}

// ---- what each aircraft is doing ----

function alongRunway(x, y) {
	const { a, b } = map.runway
	const dx = b[0] - a[0]
	const dy = b[1] - a[1]
	const len = Math.hypot(dx, dy)
	const along = ((x - a[0]) * dx + (y - a[1]) * dy) / len // metres past the southern threshold, towards the north
	const across = ((x - a[0]) * dy - (y - a[1]) * dx) / len
	return { along, across, len }
}
function nearestTaxiway(x, y) {
	let best = null
	let bestD = 30
	for (const t of map.taxiways) {
		if (!t.ref) continue
		const p = t.p
		for (let i = 0; i + 3 < p.length; i += 2) {
			const dx = p[i + 2] - p[i]
			const dy = p[i + 3] - p[i + 1]
			const k = clamp(((x - p[i]) * dx + (y - p[i + 1]) * dy) / (dx * dx + dy * dy || 1), 0, 1)
			const d = Math.hypot(x - p[i] - dx * k, y - p[i + 1] - dy * k)
			if (d < bestD) {
				bestD = d
				best = t.ref
			}
		}
	}
	return best
}
function nearestStand(x, y, reach = 70) {
	let best = null
	for (const s of map.stands) {
		const d = Math.hypot(s.x - x, s.y - y)
		if (d < reach) {
			reach = d
			best = s
		}
	}
	return best
}
// A parked aircraft whose transponder sends no heading is turned along its stand's lead-in line.
function standHeading(x, y) {
	let best = 0
	let bestD = 60
	for (const l of map.standLines) {
		const mx = (l[0] + l.at(-2)) / 2
		const my = (l[1] + l.at(-1)) / 2
		const d = Math.hypot(mx - x, my - y)
		if (d < bestD) {
			bestD = d
			best = (Math.atan2(l.at(-2) - l[0], -(l.at(-1) - l[1])) / rad + 360) % 360
		}
	}
	return best
}
// Which runway direction an aircraft is lined up with, or null.
function linedUp(p) {
	const off = turn(map.runway.bearing, p.hdg)
	if (Math.abs(off) < 20) return 0
	if (Math.abs(off) > 160) return 1
	return null
}

// What an aircraft is doing, in words (`text`, and `short` for the list, where the runway is only its number), with
// the phase it is in and the runway direction it is using, if any.
function status(p) {
	const say = (key, phase, vars = {}) => ({ text: t(key, vars), short: t(key, vars), phase })
	const onRunway = (key, phase, dir) => {
		const name = map.runway.names[dir]
		return { text: t(key, { rwy: t('runway', { name }) }), short: t(key, { rwy: name }), phase }
	}
	const r = alongRunway(p.x, p.y)
	const paved = r.along > -120 && r.along < r.len + 620 && Math.abs(r.across) < 32
	if (p.ground) {
		if (paved) {
			const dir = linedUp(p)
			if (p.gs > 40 && dir !== null) return onRunway(p.wasAirborne ? 'landed' : 'takingOff', 'runway', dir)
			return say('onRunway', 'runway')
		}
		const taxiway = nearestTaxiway(p.x, p.y)
		if (p.gs < 1.5) {
			const stand = nearestStand(p.x, p.y)
			if (stand) return say('parkedAt', 'parked', { stand: stand.ref })
			return taxiway ? say('holding', 'taxi', { taxiway }) : say('parked', 'parked')
		}
		return taxiway ? say('taxiingOn', 'taxi', { taxiway }) : say('taxiing', 'taxi')
	}
	const dir = linedUp(p)
	if (dir !== null && p.alt < 5000 && Math.abs(r.across) < 500 + Math.abs(r.along) * 0.08) {
		// The first runway name is landed on from the south, so an arrival for it is south of the far end and still descending.
		const before = dir === 0 ? r.along < r.len * 0.5 : r.along > r.len * 0.5
		if (p.wasOnGround) return { ...onRunway('departing', 'departing', dir), dir }
		if ((p.vs ?? 0) < 150 && before) return { ...onRunway('final', 'arriving', dir), dir }
		if ((p.vs ?? 0) > 150) return { ...onRunway('departing', 'departing', dir), dir }
	}
	if ((p.vs ?? 0) > 400) return say('climbing', 'air')
	if ((p.vs ?? 0) < -400) return say('descending', 'air')
	return say('passing', 'air')
}

// The runway in use: what the traffic is doing when there is any to see, the wind otherwise.
let seenDirection = null
function updateRunwayInUse() {
	if (!map) return
	for (const p of planes.values()) {
		if (p.hdg === null) continue
		const s = status(p)
		if (s.dir !== undefined) seenDirection = { dir: s.dir, at: Date.now() }
		else if (s.phase === 'runway' && p.gs > 40) seenDirection = { dir: linedUp(p), at: Date.now() }
	}
	let text = map.runway.names.slice().reverse().join(' / ')
	if (seenDirection && seenDirection.dir !== null && Date.now() - seenDirection.at < 20 * 60000) text = map.runway.names[seenDirection.dir]
	else if (weather && typeof weather.wdir === 'number' && weather.wspd > 2) text = t('byWind', { rwy: map.runway.names[Math.cos((weather.wdir - map.runway.bearing) * rad) >= 0 ? 0 : 1] })
	$('runway').textContent = text
}

// ---------------------------------------------------------------- drawing aircraft

const screenPos = new Map()
// An aircraft that sends no callsign is shown as such; its registration is in the panel.
const name = (p) => p.callsign || t('noCallsign')

// Pixels per metre for an aircraft. In the air it grows a little with height, as if nearer the eye; `inAir` false
// gives the size of its shadow on the ground.
function planeScale(p, inAir = true) {
	const { length } = dimensions(p.type, p.cat)
	// True to scale once zoomed in; never smaller than a size that can be seen and clicked.
	const min = clamp(17 + length * 0.2, 18, 34) / length
	const lift = p.ground || !inAir ? 1 : 1 + (clamp(p.alt, 0, 8000) / 8000) * 0.45
	return Math.max(cam.z, min) * lift
}

function drawLive(time) {
	screen(ctx)
	ctx.clearRect(0, 0, W, H)
	drawClouds()
	screen(ctx)
	screenPos.clear()
	labelBoxes.length = 0
	drawVesselRings(ctx)
	// Aircraft on the ground from the back of the scene to the front, so nearer ones cover farther ones, then those in
	// the air from the lowest up.
	const depth = (p) => (p.ground ? isoV(p.x, p.y) : 1e6 + p.alt)
	const list = [...planes.values()].filter((p) => p.hdg !== null).sort((a, b) => depth(a) - depth(b))
	const [ma, mb, mc, md] = M

	// Trails: the path flown or taxied since the aircraft came into view, at the height it was drawn.
	for (const p of list) {
		const chosen = p.hex === selected
		if (p.trail.length < 2 || (!chosen && p.ground)) continue
		const n = p.trail.length
		const from = chosen ? 0 : Math.max(0, n - 40)
		ctx.lineWidth = chosen ? 2.5 : 1.5
		ctx.lineCap = 'round'
		for (let i = from + 1; i <= n; i++) {
			const a = lifted(...p.trail[i - 1])
			const b = i === n ? lifted(p.x, p.y, p.up) : lifted(...p.trail[i])
			const fade = (i - from) / (n - from)
			ctx.strokeStyle = chosen ? `rgb(200 69 47 / ${0.15 + fade * 0.6})` : night > 0.5 ? `rgb(255 255 255 / ${fade * 0.3})` : `rgb(34 48 58 / ${fade * 0.25})`
			ctx.beginPath()
			ctx.moveTo(a[0], a[1])
			ctx.lineTo(b[0], b[1])
			ctx.stroke()
		}
	}

	// Every aircraft is a small model standing on the ground, turned to its heading. One in the air is drawn straight
	// above its shadow.
	for (const pass of ['shadow', 'plane']) {
		for (const p of list) {
			const [gx, gy] = toScreen(p.x, p.y)
			const [sx, sy] = lifted(p.x, p.y, p.up)
			const model = modelFor(p.type, p.cat)
			const scale = planeScale(p)
			const size = model.length * scale
			if (sx < -200 || sx > W + 200 || Math.max(sy, gy) < -200 || Math.min(sy, gy) > H + 200) continue
			if (pass === 'shadow') {
				// On the ground the wings stand a few metres up, so the shadow falls a little to the side, like the
				// buildings' shadows. In the air it falls straight below, unless that is off the edge of the map.
				if (!onIsland(p.x, p.y)) continue
				const flat = planeScale(p, false)
				const up = p.ground ? 3 * flat : 0
				const metres = p.lift / SQUEEZE
				ctx.save()
				ctx.transform(ma, mb, mc, md, gx + (ma * SHADOW[0] + mc * SHADOW[1]) * up, gy + (mb * SHADOW[0] + md * SHADOW[1]) * up)
				ctx.rotate(p.hdg * rad)
				ctx.scale(flat, flat)
				ctx.fillStyle = `rgb(30 36 48 / ${p.ground ? 0.28 : clamp(0.24 - metres / 3000, 0.08, 0.24)})`
				ctx.fill(model.outline)
				ctx.restore()
				if (gy - sy > 6) {
					// A faint line from the shadow up to the aircraft, which shows how high it is.
					ctx.strokeStyle = night > 0.5 ? 'rgb(255 255 255 / 0.16)' : 'rgb(34 48 58 / 0.14)'
					ctx.lineWidth = 1
					ctx.beginPath()
					ctx.moveTo(gx, gy)
					ctx.lineTo(sx, sy)
					ctx.stroke()
				}
				continue
			}
			// From the model's metres to the screen: turned to the heading, seen through the view, scaled.
			const cos = Math.cos(p.hdg * rad)
			const sin = Math.sin(p.hdg * rad)
			const at = { x: sx, y: sy, s: scale, cos, sin, a: scale * (ma * cos + mc * sin), b: scale * (mb * cos + md * sin), c: scale * (mc * cos - ma * sin), d: scale * (md * cos - mb * sin) }
			// Navigation lights at night, with the beacon flashing while it moves.
			const lights = night > 0.3 && (p.gs > 1 && time % 1200 < 140 ? 'beacon' : true)
			// The landing gear only on the ground, and only once it is more than a dot.
			drawModel(ctx, model, livery(p.callsign), at, dpr, night, time, lights, p.ground && scale > 2.5)
			// Picked, ringed and labelled at the middle of its body.
			const cy = sy - model.body.zc * PLANE_LIFT * scale
			screenPos.set(p.hex, { sx, sy: cy, size })
			if (p.hex === selected || p.hex === hovered) {
				ctx.strokeStyle = p.hex === selected ? '#c8452f' : 'rgb(34 48 58 / 0.5)'
				ctx.lineWidth = 2
				ctx.setLineDash(p.hex === selected ? [] : [4, 4])
				// A ring lying flat around it, squashed like the ground.
				const r = size * 0.62 + 6
				ctx.beginPath()
				ctx.ellipse(sx, cy, r, r * TILT, 0, 0, Math.PI * 2)
				ctx.stroke()
				ctx.setLineDash([])
			}
		}
	}

	// Callsigns, whether the names are on or off: for whatever is moving, for the aircraft picked out or pointed at,
	// and for parked aircraft once zoomed in.
	drawTrainLabels(ctx)
	ctx.font = '600 11px system-ui, sans-serif'
	ctx.textBaseline = 'middle'
	ctx.textAlign = 'left'
	for (const p of list) {
		const at = screenPos.get(p.hex)
		if (!at) continue
		const moving = !p.ground || p.gs > 2
		if (!(p.hex === selected || p.hex === hovered || moving || cam.z > 0.9)) continue
		const text = name(p)
		const w = ctx.measureText(text).width + 10
		const x = at.sx + at.size * 0.45 + 6
		const y = at.sy - at.size * 0.3 * TILT - 8
		ctx.fillStyle = p.hex === selected ? '#c8452f' : 'rgb(255 255 255 / 0.93)'
		ctx.beginPath()
		ctx.roundRect(x, y - 8, w, 16, 8)
		ctx.fill()
		ctx.fillStyle = p.hex === selected ? '#fff' : '#22303a'
		ctx.fillText(text, x + 5, y + 0.5)
		labelBoxes.push([x, y - 8, w, 16])
	}
	drawVesselLabels(ctx)

	// Windsocks on their poles, pointing downwind and swinging a little.
	if (cam.z > 0.8 && weather) {
		const from = typeof weather.wdir === 'number' ? weather.wdir : 0
		const full = clamp((weather.wspd || 0) / 15, 0.25, 1)
		for (const [x, y] of map.windsocks) {
			const [gx, gy] = toScreen(x, y)
			if (gx < -30 || gy < -30 || gx > W + 30 || gy > H + 60) continue
			const sx = gx
			const sy = gy - Math.max(8, 6 * LIFT * cam.z)
			ctx.strokeStyle = '#4a5661'
			ctx.lineWidth = 1.5
			ctx.beginPath()
			ctx.moveTo(gx, gy)
			ctx.lineTo(sx, sy)
			ctx.stroke()
			ctx.save()
			ctx.transform(ma, mb, mc, md, sx, sy)
			ctx.rotate((from + 180 + Math.sin(time / 700 + x) * 6) * rad)
			const len = Math.max(14, 12 * cam.z) * (0.6 + full * 0.4)
			ctx.fillStyle = '#f08a2c'
			ctx.beginPath()
			ctx.moveTo(-len * 0.16, 0)
			ctx.lineTo(-len * 0.07, -len)
			ctx.lineTo(len * 0.07, -len)
			ctx.lineTo(len * 0.16, 0)
			ctx.fill()
			ctx.fillStyle = '#fff'
			ctx.fillRect(-len * 0.13, -len * 0.5, len * 0.26, len * 0.18)
			ctx.fillStyle = '#4a5661'
			ctx.beginPath()
			ctx.arc(0, 0, 2.2, 0, Math.PI * 2)
			ctx.fill()
			ctx.restore()
		}
	}

	// Mist when the reported visibility is low (the METAR gives it in statute miles).
	const vis = weather ? parseFloat(weather.visib) : NaN
	if (vis < 3) {
		ctx.fillStyle = `rgb(226 232 234 / ${clamp((3 - vis) / 3, 0, 1) * 0.55})`
		ctx.fillRect(0, 0, W, H)
	}
}

// ---------------------------------------------------------------- panel

const number = new Intl.NumberFormat(locale)
const feet = (p) => (p.ground ? t('onGround') : `${number.format(Math.round(p.alt / 25) * 25)} ft`)

// Chooses an aircraft by its hex, or a vessel by SHIP and its MMSI, or nothing. Only one thing is chosen at a time.
function select(hex) {
	const ship = typeof hex === 'string' && hex.startsWith(SHIP) && vessels.has(hex.slice(SHIP.length)) ? hex.slice(SHIP.length) : null
	selected = !ship && hex && planes.has(hex) ? hex : null
	selectedVessel = ship
	if (!selected && !ship) following = false
	$('airport-page').hidden = !!(selected || ship)
	$('plane-page').hidden = !selected
	$('vessel-page').hidden = !ship
	pressFollow()
	if (ship) $('hud').classList.remove('collapsed')
	if (selected) {
		$('hud').classList.remove('collapsed')
		const p = planes.get(selected)
		if (!p.details) {
			p.details = {}
			fetch(`/api/flight?hex=${p.hex}&callsign=${encodeURIComponent(p.callsign || '')}`)
				.then((r) => (r.ok ? r.json() : {}))
				.then((d) => {
					p.details = d || {}
					updatePlanePanel()
				})
				.catch(() => {})
		}
	}
	updatePlanePanel()
	updateVesselPanel()
	// Back on the airport's page, the lists are drawn again: they are left alone while something is chosen.
	if (!selected && !ship) {
		updateLists()
		updateVesselList()
	}
}
// The follow buttons of the plane's page and the vessel's show the same thing.
const pressFollow = () => {
	for (const id of ['follow', 'vessel-follow']) $(id).setAttribute('aria-pressed', String(following))
}

function updatePlanePanel() {
	const p = selected && planes.get(selected)
	if (!p) return
	const d = p.details || {}
	const route = d.route
	// The route database is keyed on callsign and is sometimes out of date. A route that does not touch Porto is
	// wrong for an aircraft seen here, so it is not shown.
	const here = (a) => a && (a.iata === 'OPO' || a.icao === 'LPPR')
	const good = route && (here(route.origin) || here(route.destination))
	$('callsign').textContent = name(p)
	$('airline').textContent = [(good && route.airline) || livery(p.callsign).name || d.aircraft?.owner || '', good && route.iata && route.iata !== p.callsign ? route.iata : ''].filter(Boolean).join(' · ')
	$('route').hidden = !good
	if (good) {
		$('from').textContent = route.origin?.iata || route.origin?.icao || '?'
		$('from-name').textContent = route.origin?.city || ''
		$('to').textContent = route.destination?.iata || route.destination?.icao || '?'
		$('to-name').textContent = route.destination?.city || ''
	}
	$('status').textContent = status(p).text
	$('p-type').textContent = d.aircraft?.type ? `${d.aircraft.manufacturer || ''} ${d.aircraft.type}`.trim() : p.desc || p.type || t('unknown')
	$('p-reg').textContent = p.reg || d.aircraft?.reg || '–'
	$('p-owner').textContent = d.aircraft?.owner || '–'
	$('p-alt').textContent = feet(p)
	$('p-gs').textContent = `${Math.round(p.gs)} kt`
	$('p-vs').textContent = p.ground || p.vs == null ? '–' : `${p.vs > 0 ? '+' : ''}${number.format(Math.round(p.vs / 50) * 50)} ft/min`
	$('p-hdg').textContent = `${String(Math.round(p.hdg) % 360).padStart(3, '0')}°`
	$('p-squawk').textContent = p.squawk || '–'
	const age = Math.max(0, Math.round((Date.now() + (clockOffset || 0) - p.samples.at(-1).t) / 1000))
	$('p-fresh').textContent = age < 8 ? t('live') : t('lastHeard', { n: age })
}

function updateLists() {
	const all = [...planes.values()].filter((p) => p.hdg !== null)
	$('count-air').textContent = String(all.filter((p) => !p.ground).length)
	$('count-ground').textContent = String(all.filter((p) => p.ground).length)
	if (selected || selectedVessel) return updatePlanePanel()
	const query = $('search').value.trim().toUpperCase()
	const order = { arriving: 0, departing: 1, runway: 2, taxi: 3, air: 4, parked: 5 }
	const rows = all
		.map((p) => ({ p, s: status(p) }))
		.filter(({ p }) => !query || (p.callsign || '').includes(query) || (p.reg || '').replace('-', '').includes(query.replace('-', '')) || p.type.includes(query) || p.hex.toUpperCase().includes(query))
		.sort((a, b) => order[a.s.phase] - order[b.s.phase] || name(a.p).localeCompare(name(b.p)))
	$('flights-count').textContent = rows.length ? String(rows.length) : ''
	$('flights-empty').hidden = rows.length > 0
	$('flights-empty').textContent = query ? t('noMatch', { q: query }) : t('noAircraft')
	const ul = $('flights')
	ul.replaceChildren(
		...rows.slice(0, 80).map(({ p, s }) => {
			const li = document.createElement('li')
			const button = document.createElement('button')
			button.type = 'button'
			button.dataset.hex = p.hex
			const b = document.createElement('b')
			b.textContent = name(p)
			const type = document.createElement('span')
			type.textContent = p.type || ''
			const what = document.createElement('span')
			what.textContent = s.short
			button.append(b, type, what)
			li.append(button)
			return li
		}),
	)
}

function showPlane(hex) {
	const p = planes.get(hex)
	if (!p) return
	select(hex)
	const at = lifted(p.x, p.y, p.up)
	if (at[0] < 300 || at[1] < 60 || at[0] > W - 60 || at[1] > H - 60 || cam.z < 0.25) {
		;[cam.x, cam.y] = aim(p)
		cam.z = Math.max(cam.z, p.ground ? 0.9 : 0.3)
		constrain()
		urgent = true
	}
}

// ---------------------------------------------------------------- vessels

// Boats and ships on the water, from their AIS reports, which the server passes on from aisstream.io (the `vessels`
// event). They are placed like the aircraft but further behind the feed, with their own rule for a late report, and
// drawn on #cars as small models with the cars' shading and shadows (vessels.js builds the models); they are picked,
// ringed and named on #live. A server with no key for aisstream.io and no feeder bringing vessels says they are off,
// and nothing is shown of them; nor with `?vessels=off`.
const vessels = new Map()
const vesselPos = new Map() // where each was drawn on screen, for picking and naming
const SHIP = 'ship ' // a vessel among the things that can be picked, by its MMSI: a plane's hex has no space in it
const vesselsOff = params.get('vessels') === 'off'
let askVessels = !vesselsOff // in the polling fallback, until the server says it has vessels switched off
let selectedVessel = null
let vesselSource = ''
let vesselsStale = false
let vesselEvents = 0 // how many `vessels` events the stream has brought
let deckCover = null // what the bridges' decks hide, set once the map is loaded
// The vessels keep their own clock, from their own snapshots (serverOffset in vessels.js), not the aircraft's.
const vesselOffsets = []
let vesselOffset = 0
const vesselClock = () => Date.now() + vesselOffset
const num = (n) => (Number.isFinite(n) ? n : null)
const str = (s) => (typeof s === 'string' ? s.trim() : '')
const smooth = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k))

// A snapshot from the server: { now, source, vessels: [...], stale }. With `off` the server has its vessels switched
// off: all are let go and the section is hidden; on the stream a later snapshot brings them back, and an answer to
// polling (`polled`) stops the asking for good. One that cannot be read changes nothing. A vessel the server no
// longer lists is let go. What a vessel is (its name, type, size) is taken from the newest report; what it is doing
// goes with each report, and is taken up when the drawn vessel gets to it (placeVessels).
function applyVessels(data, polled = false) {
	try {
		if (vesselsOff || !map || !data || typeof data !== 'object') return
		if (data.off === true) {
			if (polled) askVessels = false
			vessels.clear()
			vesselPos.clear()
			if (selectedVessel) select(null)
			$('vessels-section').hidden = true
			return
		}
		if (!Array.isArray(data.vessels)) return
		vesselOffset = serverOffset(vesselOffsets, data.now, Date.now())
		const now = Number.isFinite(data.now) ? data.now : vesselClock()
		if (typeof data.source === 'string' && data.source) vesselSource = data.source
		vesselsStale = data.stale === true
		const listed = new Set()
		for (const r of data.vessels) {
			if (!r || typeof r !== 'object') continue
			const mmsi = String(r.mmsi ?? '')
			if (!/^\d{9}$/.test(mmsi) || !Number.isFinite(r.lat) || !Number.isFinite(r.lon)) continue
			listed.add(mmsi)
			let v = vessels.get(mmsi)
			if (!v) {
				v = { mmsi, samples: [], state: null, heard: 0, snap: false, x: 0, y: 0, hdg: null, shown: 1, model: null, key: '', grow: null, nav: null, sog: null, cog: null, heading: null, moving: false }
				vessels.set(mmsi, v)
			}
			Object.assign(v, { name: str(r.name), callsign: str(r.callsign), type: Number.isInteger(r.type) ? r.type : null, dim: Array.isArray(r.dim) ? r.dim : null, draught: num(r.draught), dest: str(r.dest), imo: Number.isFinite(r.imo) ? r.imo : null })
			const sog = num(r.sog)
			const cog = num(r.cog)
			const heading = num(r.heading)
			const nav = Number.isInteger(r.nav) ? r.nav : null
			const moving = makingWay(sog, nav)
			const t = now - (num(r.seen) ?? 0) * 1000
			v.heard = Math.max(v.heard, t)
			const [x, y] = project(r.lat, r.lon)
			const s = { t, x, y, hdg: headingOf(heading, cog, moving, v.samples.at(-1)?.hdg), cog, sog, heading, nav, moving }
			if (addSample(v.samples, s) === 'gap') v.snap = true
			if (!v.state) takeState(v, s)
			remodel(v)
		}
		for (const mmsi of vessels.keys()) {
			if (listed.has(mmsi)) continue
			vessels.delete(mmsi)
			if (selectedVessel === mmsi) select(null)
		}
		$('vessels-section').hidden = false
		updateVesselList()
	} catch (err) {
		console.warn('vessels: a snapshot could not be read', err)
	}
}

// What a vessel is doing as it is drawn, from the report its place is worked out from: its status, speed and course,
// and with them its lights, sails, gear and wake.
function takeState(v, s) {
	if (v.state === s) return
	v.state = s
	Object.assign(v, { nav: s.nav, sog: s.sog, cog: s.cog, heading: s.heading, moving: s.moving })
	remodel(v)
}

// The model is built again only when what it is built from changes: what the vessel is, or what it is doing. One
// that changes size (the usual size of its kind giving way to its own, once that is heard) grows or shrinks to it
// over a second instead of jumping.
function remodel(v) {
	const key = `${v.type}|${v.dim}|${v.draught}|${v.nav}|${v.moving}`
	if (key === v.key) return
	v.key = key
	const old = v.model
	v.model = buildModel(v)
	const m = v.model
	if (old && (old.len !== m.len || old.beam !== m.beam || old.ahead !== m.ahead || old.right !== m.right)) v.grow = { len: old.len, beam: old.beam, ahead: old.ahead, right: old.right, t: 0 }
}

// The middle of a vessel's hull as it is drawn, for the camera to aim at.
const shipCentre = (v) => hullCentre(v.x, v.y, v.hdg ?? 0, v.model?.ahead, v.model?.right)

// Where each vessel is drawn: between its reports, or carried on for a while past the last (vessels.js), eased
// towards that place so that a late report does not make it jump, but put there at once after a gap in its reports
// or a while with no frames (`idle`, in milliseconds).
function placeVessels(dt, idle) {
	const T = vesselClock() - VESSEL_DELAY
	for (const v of vessels.values()) {
		if (!v.samples.length) continue
		const at = placeAt(v.samples, T)
		takeState(v, v.samples[at.i])
		easeTo(v, at, dt, { snap: v.snap, idle })
		v.snap = false
		if (v.grow) v.grow.t += dt
	}
}

// Whether a vessel is behind a building or under a bridge's deck, so that it is not painted over them: from points
// along its keel, each looked at twice, at the waterline and halfway up its hull and superstructure. A point halfway
// up is drawn where the ground a little further back is, so it is hidden only if what is in front stands taller than
// that. Hidden where a third of its keel is: a small boat behind a warehouse or under a deck fades, while a cruise
// ship stays in sight behind the low building on its pier. The points are a few metres apart, so that a third is a
// third of the hull and not only its bow. Worked out again only when it has moved or turned, or its model changed.
const SCREEN_UP = ground(0, -1) // the way across the map that is up the screen, a step for each iso unit
function vesselHidden(v, cx, cy, ux, uy) {
	const key = `${v.key}|${Math.round(cx / 2)},${Math.round(cy / 2)},${Math.round(v.hdg / 4)}`
	if (v.coverKey === key) return v.covered
	v.coverKey = key
	const half = v.model.len / 2
	const up = v.model.body * 0.5 * LIFT
	const cover = (x, y) => !!(covered?.(x, y) || deckCover?.(x, y))
	const n = clamp(Math.ceil(v.model.len / 5), 3, 12)
	let count = 0
	for (let i = 0; i <= n; i++) {
		const x = cx + ux * (-half + (2 * half * i) / n)
		const y = cy + uy * (-half + (2 * half * i) / n)
		if (cover(x, y) && cover(x + SCREEN_UP[0] * up, y + SCREEN_UP[1] * up)) count++
	}
	v.covered = count * 3 >= n + 1
	return v.covered
}

// The vessels on the map, from the farthest to the nearest, on #cars after the cars: a ship is larger than the cars
// on the quays around it, and it is worse to see a car drawn across a ship than a car hidden by one.
function drawVessels(dt, time) {
	vesselPos.clear()
	if (!vessels.size) return
	const c = ctxCars
	screen(c)
	const view = worldView()
	const list = []
	for (const v of vessels.values()) {
		if (v.hdg === null || !v.model || !onIsland(v.x, v.y)) continue
		const m = v.model
		const g = v.grow && v.grow.t < 1.2 ? v.grow : null
		const e = g ? smooth(g.t / 1.2) : 1
		const ahead = g ? g.ahead + (m.ahead - g.ahead) * e : m.ahead
		const right = g ? g.right + (m.right - g.right) * e : m.right
		const ux = Math.sin(v.hdg * rad)
		const uy = -Math.cos(v.hdg * rad)
		const [cx, cy] = hullCentre(v.x, v.y, v.hdg, ahead, right)
		const reach = m.len / 2 + m.height
		if (cx < view.x0 - reach || cx > view.x1 + reach || cy < view.y0 - reach || cy > view.y1 + reach) continue
		v.shown = clamp(v.shown + (vesselHidden(v, cx, cy, ux, uy) ? -1 : 1) * dt * 4, 0, 1)
		list.push({ v, cx, cy, ux, uy, sa: g ? (g.len + (m.len - g.len) * e) / m.len : 1, sr: g ? (g.beam + (m.beam - g.beam) * e) / m.beam : 1 })
	}
	list.sort((p, q) => isoV(p.cx, p.cy) - isoV(q.cx, q.cy))
	for (const item of list) drawVessel(c, item, time)
	c.globalAlpha = 1
}

// One vessel: from far away a short stroke in its hull's colour; nearer, its wake and shadow on the water, then its
// model, the hull first and the rest from the farthest block to the nearest, and at night its lights. `sa` and `sr`
// stretch it along and across while it grows to a new size.
function drawVessel(c, { v, cx, cy, ux, uy, sa, sr }) {
	const m = v.model
	const z = cam.z
	const [ma, mb, mc, md] = M
	const dark = night * 0.7
	const lit = night > 0.35
	// On the water, which is at the sea's level everywhere on the map.
	const [sx, sy] = lifted(cx, cy)
	const fx = (ma * ux + mc * uy) * z * sa
	const fy = (mb * ux + md * uy) * z * sa
	const rx = (-ma * uy + mc * ux) * z * sr
	const ry = (-mb * uy + md * ux) * z * sr
	const up = LIFT * z
	const h = m.len / 2
	const w = m.beam / 2
	const X = (a, r) => sx + fx * a + rx * r
	const Y = (a, r, zz) => sy + fy * a + ry * r - zz * up
	vesselPos.set(v.mmsi, { sx, sy, mid: sy - Math.min(m.height * 0.4, m.free + 6) * up, ex: Math.abs(fx * h) + Math.abs(rx * w), ring: h * sa * z, beam: w * z, bow: [X(h, 0), Y(h, 0, 0)], stern: [X(-h, 0), Y(-h, 0, 0)], shown: v.shown })
	const alpha = v.shown
	if (alpha < 0.03) return
	c.globalAlpha = alpha
	if (m.len * z < 6) {
		// A short stroke, never shorter than three pixels nor thinner than two, edged so that a white hull shows on
		// the water. At night it is a light.
		const span = Math.hypot(fx * h, fy * h)
		const k = span < 1.5 ? 1.5 / Math.max(span, 0.01) : 1
		const width = Math.max(2, m.beam * z)
		c.lineCap = 'round'
		c.beginPath()
		c.moveTo(sx - fx * h * k, sy - fy * h * k)
		c.lineTo(sx + fx * h * k, sy + fy * h * k)
		c.strokeStyle = `rgb(24 36 46 / ${0.5 * (1 - night * 0.5)})`
		c.lineWidth = width + 1.6
		c.stroke()
		c.strokeStyle = shade(m.colour, 0.05, dark)
		c.lineWidth = width
		c.stroke()
		if (lit) {
			c.globalAlpha = alpha * night
			c.fillStyle = '#fff6e0'
			c.fillRect(sx - 1.1, sy - 2.1, 2.2, 2.2)
		}
		return
	}
	// The way the viewer and the sun lie in the vessel's own frame, for which walls are seen and which are lit.
	const P = { X, Y, z, up, dark, lit, du: ux * VIEWER[0] + uy * VIEWER[1], dr: -uy * VIEWER[0] + ux * VIEWER[1], su: ux * SUN[0] + uy * SUN[1], sr: -uy * SUN[0] + ux * SUN[1] }
	// Its wake, longer the faster it goes, and close up the bow wave folding back from the stem. Not at anchor nor
	// at its berth, whatever speed it reports.
	if (v.moving && v.nav !== 1 && v.nav !== 5) {
		const speed = v.sog * KT
		const length = Math.min(speed * 6 + m.len * 0.4, m.len * 2.5 + 10)
		const w0 = w * 0.85
		const w1 = w0 + length * 0.25
		const fade = 1 - 0.65 * night
		const g = c.createLinearGradient(X(-h, 0), Y(-h, 0, 0), X(-h - length, 0), Y(-h - length, 0, 0))
		g.addColorStop(0, `rgb(255 255 255 / ${0.34 * fade})`)
		g.addColorStop(1, 'rgb(255 255 255 / 0)')
		c.fillStyle = g
		c.beginPath()
		c.moveTo(X(-h, w0), Y(-h, w0, 0))
		c.lineTo(X(-h - length, w1), Y(-h - length, w1, 0))
		c.lineTo(X(-h - length, -w1), Y(-h - length, -w1, 0))
		c.lineTo(X(-h, -w0), Y(-h, -w0, 0))
		c.fill()
		const bow = Math.min(speed * 1.6, m.len * 0.35)
		if (bow * z > 3) {
			c.strokeStyle = `rgb(255 255 255 / ${0.75 * fade})`
			c.lineWidth = Math.max(0.8, Math.min(2, m.beam * 0.04) * z)
			c.lineCap = 'round'
			c.beginPath()
			for (const s of [-1, 1]) {
				c.moveTo(X(h, 0), Y(h, 0, 0))
				c.quadraticCurveTo(X(h - bow * 0.4, s * w * 0.9), Y(h - bow * 0.4, s * w * 0.9, 0), X(h - bow, s * (w + bow * 0.3)), Y(h - bow, s * (w + bow * 0.3), 0))
			}
			c.stroke()
		}
	}
	// Its shadow on the water, to the east like every shadow on the map: each tall part's outline swept from the
	// height of its foot to that of its top, all filled as one.
	const ox = (ma * SHADOW[0] + mc * SHADOW[1]) * z
	const oy = (mb * SHADOW[0] + md * SHADOW[1]) * z
	c.fillStyle = `rgb(40 30 24 / ${0.22 * (1 - night)})`
	c.beginPath()
	for (const { pts, z0, z1 } of m.casters) {
		for (let i = 0; i <= 3; i++) {
			const hh = z0 + ((z1 - z0) * i) / 3
			for (let j = 0; j < pts.length; j += 2) {
				const px = X(pts[j], pts[j + 1]) + ox * hh
				const py = sy + fy * pts[j] + ry * pts[j + 1] + oy * hh
				if (j) c.lineTo(px, py)
				else c.moveTo(px, py)
			}
			c.closePath()
		}
	}
	c.fill()
	for (const block of blockOrder(m, v.hdg, P)) for (const part of block.parts) paintPart(c, part, P)
	if (lit && m.lights.length) {
		// The lights, each with a faint glow round it so that it shows from further away.
		const r = Math.max(1, 0.3 * z)
		for (const l of m.lights) {
			const lx = X(l.a, l.r)
			const ly = Y(l.a, l.r, l.z)
			c.fillStyle = l.colour
			c.globalAlpha = alpha * night * 0.3
			c.beginPath()
			c.arc(lx, ly, r * 3, 0, Math.PI * 2)
			c.fill()
			c.globalAlpha = alpha * night
			c.fillRect(lx - r, ly - r, 2 * r, 2 * r)
		}
	}
}

// The order the blocks of a model are painted in: the hull's first, then from the farthest to the nearest. Kept until
// the vessel turns.
function blockOrder(m, hdg, P) {
	const turned = Math.round(hdg)
	if (m.order?.hdg === turned) return m.order.list
	const rest = m.blocks.slice(1).sort((p, q) => p.a * P.du + p.r * P.dr - (q.a * P.du + q.r * P.dr))
	m.order = { hdg: turned, list: [m.blocks[0], ...rest] }
	return m.order.list
}

// One part of a model (see vessels.js), left out until the map is zoomed in far enough to see it if it is a fine one.
function paintPart(c, p, P) {
	if ((p.from && P.z < p.from) || (p.to && P.z >= p.to)) return
	if (p.type === 'solid') return paintSolid(c, p, P)
	const pts = p.pts
	c.beginPath()
	for (let i = 0; i < pts.length; i += 3) {
		const x = P.X(pts[i], pts[i + 1])
		const y = P.Y(pts[i], pts[i + 1], pts[i + 2])
		if (i) c.lineTo(x, y)
		else c.moveTo(x, y)
	}
	if (p.type === 'line') {
		c.strokeStyle = shade(p.colour, 0.15, P.dark)
		c.lineWidth = Math.max(p.min, p.width * P.z)
		c.lineCap = c.lineJoin = 'round'
		c.stroke()
		return
	}
	// A flat shape, a sail: lit if the side turned to the viewer is turned to the sun too. Sailcloth lets the light
	// through, so its side in shade is not much darker.
	const [na, nr] = p.n
	const facing = na * P.du + nr * P.dr >= 0 ? 1 : -1
	c.fillStyle = shade(p.colour, (na * P.su + nr * P.sr) * facing > 0 ? 0.03 : 0.13, P.dark)
	c.fill()
}

// A solid, as the buildings and the cars are drawn: the walls turned to the viewer, lighter where the sun falls on
// them and darker where it does not, the strips of paint and glass along them, then the top.
function paintSolid(c, s, P) {
	const { lo, hi, z0, z1, normals } = s
	const n = lo.length
	const { X, Y } = P
	for (const sunlit of [true, false]) {
		c.beginPath()
		let any = false
		for (let i = 0; i < n; i += 2) {
			if (normals[i] * P.du + normals[i + 1] * P.dr <= 0 || normals[i] * P.su + normals[i + 1] * P.sr > 0 !== sunlit) continue
			const j = (i + 2) % n
			c.moveTo(X(lo[i], lo[i + 1]), Y(lo[i], lo[i + 1], z0))
			c.lineTo(X(lo[j], lo[j + 1]), Y(lo[j], lo[j + 1], z0))
			c.lineTo(X(hi[j], hi[j + 1]), Y(hi[j], hi[j + 1], z1))
			c.lineTo(X(hi[i], hi[i + 1]), Y(hi[i], hi[i + 1], z1))
			any = true
		}
		if (!any) continue
		c.fillStyle = shade(s.colour, sunlit ? 0.1 : 0.32, P.dark)
		c.fill()
	}
	const glass = s.windows && s.windows[0][1] - s.windows[0][0] >= 0.9 / P.up
	if (s.stripe || glass) {
		// A strip from zz0 to zz1 up a wall, taken in from the wall's ends by `inset` of its length.
		const strip = (i, j, zz0, zz1, inset, fill) => {
			const t0 = (zz0 - z0) / (z1 - z0)
			const t1 = (zz1 - z0) / (z1 - z0)
			const at = (k, t) => [lo[k] + (hi[k] - lo[k]) * t, lo[k + 1] + (hi[k + 1] - lo[k + 1]) * t]
			const [a0, r0] = at(i, t0)
			const [b0, q0] = at(j, t0)
			const [a1, r1] = at(i, t1)
			const [b1, q1] = at(j, t1)
			const e = inset
			c.fillStyle = fill
			c.beginPath()
			c.moveTo(X(a0 + (b0 - a0) * e, r0 + (q0 - r0) * e), Y(a0 + (b0 - a0) * e, r0 + (q0 - r0) * e, zz0))
			c.lineTo(X(b0 + (a0 - b0) * e, q0 + (r0 - q0) * e), Y(b0 + (a0 - b0) * e, q0 + (r0 - q0) * e, zz0))
			c.lineTo(X(b1 + (a1 - b1) * e, q1 + (r1 - q1) * e), Y(b1 + (a1 - b1) * e, q1 + (r1 - q1) * e, zz1))
			c.lineTo(X(a1 + (b1 - a1) * e, r1 + (q1 - r1) * e), Y(a1 + (b1 - a1) * e, r1 + (q1 - r1) * e, zz1))
			c.fill()
		}
		for (let i = 0; i < n; i += 2) {
			if (normals[i] * P.du + normals[i + 1] * P.dr <= 0) continue
			const j = (i + 2) % n
			const k = normals[i] * P.su + normals[i + 1] * P.sr > 0 ? 0.1 : 0.32
			if (s.stripe) strip(i, j, s.stripe[0], s.stripe[1], 0, shade(s.stripe[2], k, P.dark))
			if (glass) for (const [g0, g1] of s.windows) strip(i, j, g0, g1, 0.06, P.lit && s.glow ? '#f4d79a' : shade(GLASS, k * 0.5, P.dark))
		}
	}
	if (s.top === null) return
	c.beginPath()
	for (let i = 0; i < n; i += 2) {
		if (i) c.lineTo(X(hi[i], hi[i + 1]), Y(hi[i], hi[i + 1], z1))
		else c.moveTo(X(hi[i], hi[i + 1]), Y(hi[i], hi[i + 1], z1))
	}
	c.fillStyle = shade(s.top, 0, P.dark)
	c.fill()
}

// The rings on #live, under the aircraft: a ring lying flat on the water round the vessel chosen or pointed at.
function drawVesselRings(c) {
	for (const [mmsi, at] of vesselPos) {
		const chosen = mmsi === selectedVessel
		if (!chosen && SHIP + mmsi !== hovered) continue
		const r = at.ring + 7
		c.strokeStyle = chosen ? '#c8452f' : 'rgb(34 48 58 / 0.5)'
		c.lineWidth = 2
		c.setLineDash(chosen ? [] : [4, 4])
		c.beginPath()
		c.ellipse(at.sx, at.sy, r, r * TILT, 0, 0, Math.PI * 2)
		c.stroke()
		c.setLineDash([])
	}
}

// The vessels' names on #live, after the aircraft's and the trains', which keep their places (`labelBoxes`). As for
// the aircraft: the vessel chosen or pointed at, those making way, and the rest once zoomed in; one behind a building
// only when chosen or pointed at. The chosen and the pointed-at are always named and come first, then those making
// way, then the rest, larger ones first; any other name that would overlap one already placed is left out, so that a
// crowd of ships seen from far away does not make a heap of names.
function drawVesselLabels(c) {
	if (!vesselPos.size) return
	const list = []
	for (const [mmsi, at] of vesselPos) {
		const v = vessels.get(mmsi)
		if (!v) continue
		const chosen = mmsi === selectedVessel
		const rank = chosen ? 0 : SHIP + mmsi === hovered ? 1 : v.moving ? 2 : 3
		if (rank > 1 && !((v.moving || cam.z > 0.9) && at.shown > 0.3)) continue
		list.push({ v, at, chosen, rank })
	}
	list.sort((p, q) => p.rank - q.rank || q.v.model.len - p.v.model.len)
	c.font = '600 11px system-ui, sans-serif'
	c.textBaseline = 'middle'
	c.textAlign = 'left'
	for (const { v, at, chosen, rank } of list) {
		const label = vesselName(v)
		const width = c.measureText(label).width + 10
		const x = at.sx + Math.min(at.ex, 200) + 6
		const y = at.mid - 8
		if (x > W + 20 || x + width < -20 || y < -20 || y > H + 20) continue
		const box = [x, y - 8, width, 16]
		if (rank > 1 && labelBoxes.some((b) => overlaps(b, box))) continue
		labelBoxes.push(box)
		c.fillStyle = chosen ? '#c8452f' : 'rgb(255 255 255 / 0.93)'
		c.beginPath()
		c.roundRect(x, y - 8, width, 16, 8)
		c.fill()
		c.fillStyle = chosen ? '#fff' : '#22303a'
		c.fillText(label, x + 5, y + 0.5)
	}
}

// The vessel under a point of the screen, and how far from it: near its keel, at the waterline or halfway up.
function pickVessel(sx, sy) {
	let best = null
	let bestD = Infinity
	const toSegment = (px, py, a, b) => {
		const dx = b[0] - a[0]
		const dy = b[1] - a[1]
		const k = clamp(((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1)
		return Math.hypot(px - a[0] - dx * k, py - a[1] - dy * k)
	}
	for (const [mmsi, at] of vesselPos) {
		const lift = at.mid - at.sy
		const d = Math.min(toSegment(sx, sy, at.bow, at.stern), toSegment(sx, sy - lift, at.bow, at.stern))
		if (d < Math.max(14, at.beam + 6) && d < bestD) {
			bestD = d
			best = SHIP + mmsi
		}
	}
	return { key: best, d: bestD }
}

const vesselName = (v) => v.name || v.mmsi
const knots = (sog) => t('knots', { n: number.format(Math.round(sog * 10) / 10) })
// What it is doing, for the list: moored, at anchor, or its speed.
function doing(v) {
	const key = statusKey(v.nav, v.sog)
	if (key === 'vsMoored' || key === 'vsAnchor') return t(key)
	if (v.sog !== null) return knots(v.sog)
	return key ? t(key) : ''
}

// The Vessels section of the panel: those on the map, the ones making way first, then those at anchor, then the
// rest, each by name. The search box filters it by name, MMSI or call sign.
function updateVesselList() {
	if (vesselsOff) return
	if (selected || selectedVessel) return updateVesselPanel()
	const query = $('search').value.trim().toUpperCase()
	const order = (v) => (v.moving ? 0 : v.nav === 1 ? 1 : 2)
	const rows = [...vessels.values()]
		.filter((v) => {
			const s = v.samples.at(-1)
			return s && onIsland(s.x, s.y)
		})
		.filter((v) => !query || v.name.toUpperCase().includes(query) || v.mmsi.includes(query) || v.callsign.toUpperCase().includes(query))
		.sort((a, b) => order(a) - order(b) || vesselName(a).localeCompare(vesselName(b)))
	$('vessels-count').textContent = rows.length ? String(rows.length) : ''
	$('vessels-empty').hidden = rows.length > 0
	// With its link to aisstream.io down, a server that lists nothing is not listening, which is not the same.
	$('vessels-empty').textContent = query ? t('noMatch', { q: query }) : vesselsStale && !vessels.size ? t('vesselsDown') : t('noVessels')
	$('vessels').replaceChildren(
		...rows.slice(0, 80).map((v) => {
			const li = document.createElement('li')
			const button = document.createElement('button')
			button.type = 'button'
			button.dataset.mmsi = v.mmsi
			const b = document.createElement('b')
			b.textContent = vesselName(v)
			const kind = document.createElement('span')
			kind.textContent = t(typeKey(v.type) ?? 'vessel')
			const what = document.createElement('span')
			what.textContent = doing(v)
			button.append(b, kind, what)
			li.append(button)
			return li
		}),
	)
}

// The vessel's page: what AIS says of it. What it does not say shows as a dash. What it is doing is what the drawn
// vessel is doing (takeState); when it was last heard is from its newest report.
function updateVesselPanel() {
	const v = selectedVessel && vessels.get(selectedVessel)
	if (!v) return
	const none = '–'
	const degrees = (n) => (n === null ? none : `${String(Math.round(n) % 360).padStart(3, '0')}°`)
	const status = statusKey(v.nav, v.sog)
	$('v-name').textContent = vesselName(v)
	$('v-status').textContent = status ? t(status) : t('unknown')
	$('v-type').textContent = typeKey(v.type) ? t(typeKey(v.type)) : none
	$('v-flag').textContent = flagName(v.mmsi, locale, t) || none
	$('v-dest').textContent = v.dest || none
	$('v-sog').textContent = v.sog === null ? none : knots(v.sog)
	$('v-cog').textContent = degrees(v.cog)
	$('v-hdg').textContent = degrees(v.heading)
	$('v-size').textContent = hullOf(v.dim).known ? `${number.format(v.dim[0] + v.dim[1])} × ${number.format(v.dim[2] + v.dim[3])} m` : none
	$('v-draught').textContent = v.draught > 0 ? `${number.format(v.draught)} m` : none
	$('v-callsign').textContent = v.callsign || none
	$('v-mmsi').textContent = v.mmsi
	$('v-imo').textContent = v.imo ? String(v.imo) : none
	// A ship at its berth reports every few minutes, so "last heard" is often minutes, not seconds.
	const age = Math.max(0, Math.round((vesselClock() - v.heard) / 1000))
	$('v-fresh').textContent = age < 30 ? t('live') : age <= 90 ? t('lastHeard', { n: age }) : t('lastHeardMin', { n: Math.round(age / 60) })
	// The server's link to aisstream.io is down: said here, quietly, and not on the page-wide notice.
	const source = vesselSource || 'aisstream.io'
	$('v-source').textContent = vesselsStale ? t('aisStale', { source }) : source
}

// Chooses a vessel and brings it into view, near enough to see it as a model.
function showVessel(mmsi) {
	const v = vessels.get(mmsi)
	if (!v || !v.samples.length) return
	if (v.hdg === null) easeTo(v, placeAt(v.samples, vesselClock() - VESSEL_DELAY), 0)
	select(SHIP + mmsi)
	const [hx, hy] = shipCentre(v)
	const at = lifted(hx, hy)
	if (at[0] < 300 || at[1] < 60 || at[0] > W - 60 || at[1] > H - 60 || cam.z < 0.25) {
		cam.x = hx
		cam.y = hy
		cam.z = Math.max(cam.z, clamp(120 / v.model.len, 0.6, 2.5))
		constrain()
		urgent = true
	}
}

// ---------------------------------------------------------------- input

function pick(sx, sy) {
	let best = null
	let bestD = Infinity
	for (const [hex, at] of screenPos) {
		const d = Math.hypot(at.sx - sx, at.sy - sy)
		if (d < Math.max(16, at.size * 0.55) && d < bestD) {
			bestD = d
			best = hex
		}
	}
	// An aircraft within its own reach wins, even over a large ship, whose reach runs the length of its keel.
	return best || pickVessel(sx, sy).key
}

const pointers = new Map()
let moved = 0
let pinch = 0
live.addEventListener('pointerdown', (e) => {
	try {
		live.setPointerCapture(e.pointerId)
	} catch {}
	pointers.set(e.pointerId, [e.clientX, e.clientY])
	moved = 0
	if (pointers.size === 2) {
		const [a, b] = [...pointers.values()]
		pinch = Math.hypot(a[0] - b[0], a[1] - b[1])
	}
})
live.addEventListener('pointermove', (e) => {
	const before = pointers.get(e.pointerId)
	if (!before) {
		const hit = pick(e.clientX, e.clientY)
		hovered = hit
		live.classList.toggle('clickable', !!hit)
		return
	}
	pointers.set(e.pointerId, [e.clientX, e.clientY])
	if (pointers.size === 2) {
		const [a, b] = [...pointers.values()]
		const d = Math.hypot(a[0] - b[0], a[1] - b[1])
		if (pinch) zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d / pinch)
		pinch = d
		moved = 99
		return
	}
	const dx = e.clientX - before[0]
	const dy = e.clientY - before[1]
	moved += Math.abs(dx) + Math.abs(dy)
	if (moved > 4) {
		live.classList.add('dragging')
		following = false
		pressFollow()
		pan(-dx, -dy)
		constrain()
	}
})
const release = (e) => {
	if (!pointers.delete(e.pointerId)) return
	live.classList.remove('dragging')
	pinch = 0
	if (e.type === 'pointerup' && moved <= 4 && pointers.size === 0) select(pick(e.clientX, e.clientY))
}
live.addEventListener('pointerup', release)
live.addEventListener('pointercancel', release)
live.addEventListener('pointerleave', () => {
	hovered = null
})
live.addEventListener(
	'wheel',
	(e) => {
		e.preventDefault()
		zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)))
	},
	{ passive: false },
)
live.addEventListener('dblclick', (e) => zoomAt(e.clientX, e.clientY, 1.8))
addEventListener('keydown', (e) => {
	if (e.target instanceof HTMLInputElement) {
		if (e.key === 'Enter') {
			const first = $('flights').querySelector('button') || $('vessels').querySelector('button')
			if (first?.dataset.hex) showPlane(first.dataset.hex)
			else if (first) showVessel(first.dataset.mmsi)
		}
		return
	}
	if (e.key === '+' || e.key === '=') zoomAt(W / 2, H / 2, 1.3)
	else if (e.key === '-') zoomAt(W / 2, H / 2, 1 / 1.3)
	else if (e.key === 'ArrowLeft') pan(-80, 0)
	else if (e.key === 'ArrowRight') pan(80, 0)
	else if (e.key === 'ArrowUp') pan(0, -80)
	else if (e.key === 'ArrowDown') pan(0, 80)
	else if (e.key === 'Escape') select(null)
	else if (e.key === '0') home()
	else if ((e.key === 'l' || e.key === 'L') && !e.ctrlKey && !e.metaKey && !e.altKey) setLabels(!labels)
	else return
	constrain()
})
addEventListener('resize', resize)

$('back').addEventListener('click', () => select(null))
$('vessel-back').addEventListener('click', () => select(null))
for (const id of ['follow', 'vessel-follow']) {
	$(id).addEventListener('click', () => {
		following = !following
		pressFollow()
	})
}
$('labels').setAttribute('aria-pressed', String(labels))
$('labels').addEventListener('click', () => setLabels(!labels))
$('collapse').addEventListener('click', () => {
	const collapsed = $('hud').classList.toggle('collapsed')
	$('collapse').setAttribute('aria-expanded', String(!collapsed))
	$('collapse').style.transform = collapsed ? 'rotate(180deg)' : ''
})
$('flights').addEventListener('click', (e) => {
	const button = e.target.closest('button')
	if (button) showPlane(button.dataset.hex)
})
$('search').addEventListener('input', updateLists)
$('vessels').addEventListener('click', (e) => {
	const button = e.target.closest('button')
	if (button) showVessel(button.dataset.mmsi)
})
$('search').addEventListener('input', () => {
	updateVesselList()
	// A search that finds vessels opens their section, so that what it found can be seen.
	if ($('search').value.trim() && $('vessels').childElementCount) $('vessels-section').open = true
})

// ---------------------------------------------------------------- live data

// The server asks the upstream services once for everybody and pushes the answers down one stream per browser
// (/api/stream, server-sent events). The stream is open only while the page is in view, so a server with nobody
// looking asks for nothing. If the stream cannot be had, the same data is fetched every two seconds instead.
let stream = null
let polling = null
let streamFailures = 0

const getJson = (url) => fetch(url).then((r) => (r.ok ? r.json() : null), () => null)

function startPolling() {
	if (polling) return
	let weatherAt = 0
	let vesselsAt = 0
	const tick = async () => {
		if (document.hidden) return
		applyAircraft(await getJson('/api/aircraft'))
		if (Date.now() - weatherAt > 5 * 60000) {
			weatherAt = Date.now()
			applyWeather(await getJson('/api/weather'))
		}
		// The vessels every ten seconds, until the server says it has them switched off.
		if (askVessels && Date.now() - vesselsAt > 10000) {
			vesselsAt = Date.now()
			applyVessels(await getJson('/api/vessels').catch(() => null), true)
		}
	}
	tick()
	polling = setInterval(tick, 2000)
}

function connect() {
	if (document.hidden) {
		stream?.close()
		stream = null
		return
	}
	if (stream || polling) return
	if (!('EventSource' in window)) return startPolling()
	stream = new EventSource('/api/stream')
	const parsed = (handle) => (e) => {
		streamFailures = 0
		try {
			handle(JSON.parse(e.data))
		} catch {}
	}
	stream.addEventListener('aircraft', parsed(applyAircraft))
	stream.addEventListener('weather', parsed(applyWeather))
	if (!vesselsOff) {
		const opened = stream
		stream.addEventListener('vessels', (e) => {
			vesselEvents++
			parsed(applyVessels)(e)
		})
		// A server with vessels on sends a newcomer its vessels at once, even when it has none, and one with them off
		// sends nothing. So each time the stream opens, a page that hears nothing for 3 seconds takes the vessels to be
		// off: one whose server came back without them, or that was hidden when it said so, does not keep showing the
		// vessels it had.
		stream.addEventListener('open', () => {
			const before = vesselEvents
			setTimeout(() => {
				if (stream === opened && vesselEvents === before) applyVessels({ off: true })
			}, 3000)
		})
	}
	// The browser reconnects by itself after an error. A stream that keeps failing without ever delivering (a proxy
	// that will not pass it, say) is given up on.
	stream.onerror = () => {
		applyAircraft(null)
		if (++streamFailures < 4) return
		stream.close()
		stream = null
		startPolling()
	}
}

// ---------------------------------------------------------------- loop

const clock = new Intl.DateTimeFormat(locale, { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit' })
let lastFrame = 0
let lastSlow = 0

function frame(time) {
	requestAnimationFrame(frame)
	const took = time - lastFrame
	const dt = Math.min(0.1, took / 1000 || 0.016)
	lastFrame = time
	if (clockOffset !== null) {
		const T = Date.now() + clockOffset - DELAY
		for (const p of planes.values()) place(p, T, dt)
		for (const v of vehicles.values()) place(v, T, dt)
	}
	placeVessels(dt, took)
	if (following && selected && planes.has(selected)) {
		const [x, y] = aim(planes.get(selected))
		if (Math.hypot(x - cam.x, y - cam.y) * cam.z > 0.5) {
			cam.x = x
			cam.y = y
			constrain()
		}
	}
	// A vessel is on the water, at the sea's level, so the point to aim at is the middle of its hull.
	const ship = following && selectedVessel && vessels.get(selectedVessel)
	if (ship && ship.hdg !== null) {
		const [x, y] = shipCentre(ship)
		if (Math.hypot(x - cam.x, y - cam.y) * cam.z > 0.5) {
			cam.x = x
			cam.y = y
			constrain()
		}
	}
	if (time - lastSlow > 1000) {
		lastSlow = time
		$('clock').textContent = clock.format(new Date())
		updateNight()
		busy = busyness()
		if (selected) updatePlanePanel()
		if (selectedVessel) updateVesselPanel()
	}
	moveClouds(dt)
	const moved = cam.x !== seen.x || cam.y !== seen.y || cam.z !== seen.z
	if (moved) {
		// Which way the camera is going on screen, in pixels per frame, smoothed.
		motion[0] = motion[0] * 0.6 + (isoU(cam.x, cam.y) - isoU(seen.x, seen.y)) * cam.z * 0.4
		motion[1] = motion[1] * 0.6 + (isoV(cam.x, cam.y) - isoV(seen.x, seen.y)) * cam.z * 0.4
		lastMove = time
		Object.assign(seen, cam)
	}
	// At rest once the camera has not moved for a moment (and not in this frame, however long the last one took).
	tiles(time, !moved && time - lastMove > 150, took)
	drawCars(dt, time)
	drawVessels(dt, time)
	drawLive(time)
}

// ---------------------------------------------------------------- tiles

// #base and #over are put together from square tiles. A tile is drawn once, with drawBase() and drawOver() and the
// camera over its middle, and then only copied onto the two canvases, so the camera can move without anything being
// drawn again but the tiles that come into view, one or two in a frame. (The whole screen used to be drawn again
// every so often, and a drag stopped while it was.) The tiles of one zoom make a sheet: its pixels are the screen's
// at that zoom, counted from the origin of iso space, and tile (i, j) holds the pixels from TILE * i and TILE * j on.
//
// The two canvases reach a little beyond the screen's edges and follow the camera with a CSS transform, which costs
// nothing to draw. The tiles are copied onto them again when a drag has used that margin up. While the zoom changes
// the transform scales them; a new sheet is begun when that no longer looks right, and what the canvases show is
// then scaled to the new zoom, once, to stay under the new sheet's tiles until they are drawn.
const TILE = 512 // device pixels on a side
const RING = TILE / 2 // how far beyond the screen's edges tiles are made ahead of a drag, and the canvases reach
const idle = [] // tiles no longer kept, their canvases to be used again
const clear = [] // canvases for #over's part of a tile, likewise: most tiles have nothing there by day
let sheet = null // { z, at, tiles }: the tiles by 'i,j', each { i, j, base, over, fresh }
let pic = null // where the sheet's pixel (0, 0) lies on #base and #over, in their pixels
let had = null // the part of the sheet, in its pixels, for which they have something to show under a missing tile
let urgent = true // the camera has jumped, or the map has changed under it: the screen's tiles are drawn at once
let shown = '' // the CSS transform on #base and #over
let buffer = null // a canvas to copy #base or #over through when what it shows is moved
let pace = 4 // how many tiles are drawn in a frame while the camera rests or the screen has a hole
let drawing = false // the last frame drew tiles
const seen = { x: 0, y: 0, z: 0 } // the camera at the last frame
const motion = [0, 0]
let lastMove = 0

// The map has changed (the night, the names): every tile is drawn again, in place, and at once if asked.
function redraw(now = false) {
	for (const t of sheet?.tiles.values() ?? []) t.fresh = false
	urgent ||= now
}

// A phone's browser has little memory for canvases, and gives it back only when they are emptied.
const empty = (c) => c && (c.canvas.width = 0)
function drop(list, keep = 24) {
	idle.push(...list)
	for (const t of idle.splice(keep)) {
		empty(t.base)
		empty(t.over)
	}
	clear.splice(4).forEach(empty)
}
function forget() {
	if (sheet) idle.push(...sheet.tiles.values())
	drop([], 0)
	sheet = pic = null
	urgent = true
}

// Where a sheet lies on the screen now: its pixel n is at o + n * k, in device pixels. Shown at its own zoom it
// lies on whole pixels, as sharp as it was drawn.
function placed(z) {
	const k = cam.z / z
	const x = dpr * (W / 2 - cam.z * isoU(cam.x, cam.y))
	const y = dpr * (H / 2 - cam.z * isoV(cam.x, cam.y))
	return k === 1 ? { k, x: Math.round(x), y: Math.round(y) } : { k, x, y }
}
// The tiles of the sheet that reach within `pad` device pixels of the screen.
function reach(pad = 0) {
	const { k, x, y } = placed(sheet.z)
	const size = TILE * k
	return { i0: Math.floor((-pad - x) / size), i1: Math.ceil((live.width + pad - x) / size) - 1, j0: Math.floor((-pad - y) / size), j1: Math.ceil((live.height + pad - y) / size) - 1 }
}
const within = (r, i, j) => i >= r.i0 && i <= r.i1 && j >= r.j0 && j <= r.j1
const holds = (a, b) => a && a.x0 <= b.x0 && a.y0 <= b.y0 && a.x1 >= b.x1 && a.y1 >= b.y1

function drawTile(t) {
	const at = { ...cam }
	const [w, h] = [W, H]
	const size = TILE / dpr
	const part = t.over || clear.pop() || document.createElement('canvas').getContext('2d')
	if (part.canvas.width !== TILE) part.canvas.width = part.canvas.height = TILE
	;[cam.x, cam.y] = ground(((t.i + 0.5) * size) / sheet.z, ((t.j + 0.5) * size) / sheet.z)
	cam.z = sheet.z
	W = H = size
	try {
		drawBase(t.base)
		drawOver(part)
	} finally {
		Object.assign(cam, at)
		W = w
		H = h
	}
	// With no light or name on it, the tile needs no canvas for them.
	t.over = painted ? part : null
	if (!painted) clear.push(part)
	t.fresh = true
}

// What #base and #over show, moved to (x, y) and made w by h, with the table around it on #base and nothing on
// #over. Without the size, nothing is kept.
function move(x, y, w, h) {
	if (w && (!buffer || buffer.canvas.width !== base.width || buffer.canvas.height !== base.height)) {
		buffer ||= document.createElement('canvas').getContext('2d')
		buffer.canvas.width = base.width
		buffer.canvas.height = base.height
	}
	for (const c of [ctxBase, ctxOver]) {
		if (w) {
			buffer.clearRect(0, 0, base.width, base.height)
			buffer.drawImage(c.canvas, 0, 0)
		}
		if (c === ctxBase) c.fillRect(0, 0, base.width, base.height)
		else c.clearRect(0, 0, base.width, base.height)
		if (w) c.drawImage(buffer.canvas, x, y, w, h)
	}
}
// A tile onto the canvases, or the bare table where there is none.
function copy(i, j, t) {
	const x = pic.x + i * TILE
	const y = pic.y + j * TILE
	if (t) ctxBase.drawImage(t.base.canvas, x, y)
	else ctxBase.fillRect(x, y, TILE, TILE)
	ctxOver.clearRect(x, y, TILE, TILE)
	if (t?.over) ctxOver.drawImage(t.over.canvas, x, y)
}
// The canvases as a part of the sheet, in its pixels, and the part of `had` that they still hold.
const spread = () => ({ x0: -pic.x, y0: -pic.y, x1: base.width - pic.x, y1: base.height - pic.y })
function held() {
	const f = spread()
	return had && { x0: Math.max(had.x0, f.x0), y0: Math.max(had.y0, f.y0), x1: Math.min(had.x1, f.x1), y1: Math.min(had.y1, f.y1) }
}

// Once in every frame: begins a new sheet if one is wanted, draws some of the tiles that are missing or out of date,
// lets go of those left behind, and brings #base and #over up to date. `took` is how long the last frame took.
function tiles(time, resting, took) {
	// Fewer tiles in a frame where the last ones made theirs long, more again where they did not.
	if (drawing) pace = took > 34 ? Math.max(1, pace - 1) : took < 20 ? Math.min(4, pace + 1) : pace
	ctxBase.setTransform(1, 0, 0, 1, 0, 0)
	ctxOver.setTransform(1, 0, 0, 1, 0, 0)
	ctxBase.fillStyle = C.table
	// A new sheet when this one would be blurred by being scaled up, or leave too much of the screen empty scaled
	// down, or is scaled and the camera rests (every second, too, during a long zoom).
	const k = sheet ? cam.z / sheet.z : 0
	if (!sheet || (k !== 1 && (urgent || resting || k > 1.5 || k < 0.7 || time - sheet.at > 1000))) {
		const to = placed(cam.z)
		const next = { x: to.x + RING, y: to.y + RING }
		if (sheet && pic) {
			move(next.x - pic.x * k, next.y - pic.y * k, base.width * k, base.height * k)
			const h = held()
			had = h && { x0: h.x0 * k, y0: h.y0 * k, x1: h.x1 * k, y1: h.y1 * k }
		} else {
			move()
			had = null
		}
		pic = next
		if (sheet) drop(sheet.tiles.values())
		sheet = { z: cam.z, at: time, tiles: new Map() }
	}
	const steady = cam.z === sheet.z
	const on = reach()
	const near = reach(steady ? RING : 0)
	const at = placed(sheet.z)
	// The middle of the screen as a tile's number, moved a tile ahead of the camera for the tiles beyond the edges.
	const speed = Math.hypot(motion[0], motion[1])
	const mi = (live.width / 2 - at.x) / (TILE * at.k) - 0.5
	const mj = (live.height / 2 - at.y) / (TILE * at.k) - 0.5
	const ai = mi + (speed > 0.5 ? motion[0] / speed : 0)
	const aj = mj + (speed > 0.5 ? motion[1] / speed : 0)
	// What to draw, the most wanted first: where the screen has nothing to show, where it shows what is left of the
	// sheet before, where the tile is out of date, and then the same beyond the screen. While the zoom changes, only
	// what is missing from the canvases as they lie: the sheet will not last, and its tiles are drawn for what they
	// fill in until then.
	const wanted = []
	for (let j = near.j0; j <= near.j1; j++) {
		for (let i = near.i0; i <= near.i1; i++) {
			const t = sheet.tiles.get(i + ',' + j)
			if (t?.fresh) continue
			if (!steady && (t || !pic || pic.x + (i + 1) * TILE <= 0 || pic.x + i * TILE >= base.width || pic.y + (j + 1) * TILE <= 0 || pic.y + j * TILE >= base.height)) continue
			const inside = within(on, i, j)
			const hole = !t && !holds(had, { x0: i * TILE, y0: j * TILE, x1: (i + 1) * TILE, y1: (j + 1) * TILE })
			wanted.push({ i, j, t, inside, hole, rank: (inside ? 0 : 4e6) + (t ? 2e6 : 0) + (hole ? 0 : 1e6) + (inside ? (i - mi) ** 2 + (j - mj) ** 2 : (i - ai) ** 2 + (j - aj) ** 2) })
		}
	}
	wanted.sort((a, b) => a.rank - b.rank)
	// All of the screen at once after a jump. Otherwise no frame is kept waiting for long: one tile in a frame while
	// the camera moves, and a few while it rests or there is a hole on the screen.
	const began = performance.now()
	const most = resting || (wanted.length && wanted[0].inside && wanted[0].hole) ? pace : 1
	const drew = []
	for (const w of wanted) {
		if (urgent ? !w.inside : drew.length >= most || (drew.length && performance.now() - began > 12)) break
		let t = w.t
		if (!t) {
			t = idle.pop() || { base: document.createElement('canvas').getContext('2d', { alpha: false }), over: null }
			if (t.base.canvas.width !== TILE) t.base.canvas.width = t.base.canvas.height = TILE
			t.i = w.i
			t.j = w.j
			sheet.tiles.set(w.i + ',' + w.j, t)
		}
		drawTile(t)
		drew.push(t)
	}
	urgent = false
	drawing = drew.length > 0
	// Tiles more than a tile beyond the screen are let go.
	const kept = reach(TILE)
	const gone = []
	for (const [key, t] of sheet.tiles) {
		if (within(kept, t.i, t.j)) continue
		sheet.tiles.delete(key)
		gone.push(t)
	}
	drop(gone)

	// Whether there is a tile, of whatever age, for every part of the screen.
	let whole = true
	for (let j = on.j0; j <= on.j1 && whole; j++) for (let i = on.i0; i <= on.i1 && whole; i++) whole = sheet.tiles.has(i + ',' + j)
	// How far the canvases reach beyond the screen on the side where that is least: RING all round when the screen
	// is in their middle.
	const dx = pic ? pic.x - at.x : -1
	const dy = pic ? pic.y - at.y : -1
	const margin = Math.min(dx, 2 * RING - dx, dy, 2 * RING - dy)
	if (steady && (margin < 0 || (resting && margin < RING / 2))) {
		// The screen back to the middle of the canvases, and every tile to its place there. Where one is missing on
		// the screen, what the canvases showed there before moves along with the rest.
		const next = { x: at.x + RING, y: at.y + RING }
		if (!whole) {
			had = pic && held()
			if (pic) move(next.x - pic.x, next.y - pic.y, base.width, base.height)
			else move()
		}
		pic = next
		const f = spread()
		let full = true
		for (let j = Math.floor(f.y0 / TILE); j * TILE < f.y1; j++) {
			for (let i = Math.floor(f.x0 / TILE); i * TILE < f.x1; i++) {
				const t = sheet.tiles.get(i + ',' + j)
				if (!t) full = false
				if (t || whole) copy(i, j, t)
			}
		}
		if (full) had = f
	} else for (const t of drew) copy(t.i, t.j, t)
	if (steady && whole) {
		const view = { x0: -at.x, y0: -at.y, x1: live.width - at.x, y1: live.height - at.y }
		if (!holds(had, view)) had = view
		// Nothing is left to move along: the canvas for that can go until the next zoom.
		if (resting && buffer) {
			empty(buffer)
			buffer = null
		}
	}
	const transform = `translate(${(at.x - at.k * pic.x) / dpr}px, ${(at.y - at.k * pic.y) / dpr}px)` + (steady ? '' : ` scale(${at.k})`)
	if (transform !== shown) base.style.transform = over.style.transform = shown = transform
}

async function start() {
	resize()
	const res = await fetch('/data/airport.json')
	map = await res.json()
	setTerrain(map.terrain)
	// What the buildings hide, for the cars and the trees: all of them as the map file has them, since a landmark's
	// drawing hides what is behind it as its buildings did.
	const original = map.buildings
	const hidden = coveredBy(original)
	const trees = plantTrees(map, { inside: onIsland, covered: hidden })
	// Before the paths: the landmarks, the airport's drawn buildings and the stations take their buildings, and the
	// roads under the bridge, out of the map.
	const drawn = [...placeLandmarks(map, onIsland), ...placeAirport(map)]
	const before = new Set(map.buildings)
	drawn.push(...placeStations(map, onIsland))
	const bridges = placeBridges(map, onIsland)
	drawn.push(...bridges.drawings)
	// What hides the vessels besides the buildings: the bridges' decks over the water.
	deckCover = coveredBy(deckPieces(map.bridges || []))
	map.labels.push(...bridges.labels)
	paths = buildPaths(drawn, trees)
	startCars(hidden)
	// What hides the trains: the same, but for the canopies over the platforms, which the stations' models replace.
	const kept = new Set(map.buildings)
	startTrains(coveredBy(original.filter((b) => kept.has(b) || !before.has(b))))
	home()
	// `?view=lat,lon,zoom` starts the map somewhere else.
	const view = (params.get('view') || '').split(',').map(Number)
	if (view.length === 3 && view.every(Number.isFinite)) {
		;[cam.x, cam.y] = project(view[0], view[1])
		cam.z = view[2]
		constrain()
		urgent = true
	}
	updateNight()
	requestAnimationFrame(frame)
	$('welcome').classList.add('open')
	setTimeout(() => $('welcome').remove(), 1200)

	connect()
	document.addEventListener('visibilitychange', connect)
}

start().catch((err) => {
	console.error(err)
	$('welcome').querySelector('p').textContent = t('mapFailed')
})

// A handle for poking at the model from the console.
// `feedVessels` takes a snapshot as the server sends it, to try the vessels without a key for aisstream.io.
window.lppr = { cam, planes, vehicles, vessels, select: showPlane, showVessel, feedVessels: applyVessels, toScreen, toWorld, get map() { return map } }
