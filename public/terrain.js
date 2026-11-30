// The ground's relief: elevations from the grid baked into airport.json, and the warp that lifts the flat map onto it.
//
// A point at elevation e is drawn e * TERRAIN_LIFT higher on screen. Moving straight up the screen is the same as
// moving across the flat map along UP, so the relief is applied by shifting every ground point once, when the paths
// are built. The canvas transform, line widths, dashes and the squash of the view all stay as they were.
import { TERRAIN_LIFT, TILT, VIEWER, SUN, ground } from './iso.js'

export const UP = ground(0, -1) // the shift across the map that moves a point one iso unit up the screen
const STEP = 40 // metres: longer segments are cut so that lines follow the ground instead of cutting through hills

let grid = null
export let highest = 0 // metres

export function setTerrain(t) {
	grid = { x0: t.x0, y0: t.y0, cell: t.cell, cols: t.cols, rows: t.rows, e: Float32Array.from(t.dm, (v) => v / 10) }
	highest = grid.e.reduce((a, b) => Math.max(a, b), 0)
	// build-map.mjs checks this too, but the exaggeration lives here and may have changed since the map was baked.
	const fold = steepest()
	if (fold >= 1) console.warn(`terrain: slopes facing away from the viewer fold over at this exaggeration (${Math.round(fold * 100)}% of the limit)`)
}

// The steepest slope rising towards the viewer, as a share of the one at which the lifted ground folds over itself.
function steepest() {
	const { e, cols, rows, cell } = grid
	let worst = 0
	for (let j = 0; j + 1 < rows; j++) {
		for (let i = 0; i + 1 < cols; i++) {
			const dx = (e[j * cols + i + 1] - e[j * cols + i]) / cell
			const dy = (e[(j + 1) * cols + i] - e[j * cols + i]) / cell
			worst = Math.max(worst, ((dx * VIEWER[0] + dy * VIEWER[1]) * TERRAIN_LIFT) / TILT)
		}
	}
	return worst
}

// Metres above sea level, interpolated between the grid's points and held at its edge beyond them.
export const elevation = (x, y) => (grid ? sample(grid.e, x, y) : 0)
// A value given at the grid's points, at any point.
function sample(e, x, y) {
	const { cols, rows, cell } = grid
	const fx = Math.min(cols - 1.0001, Math.max(0, (x - grid.x0) / cell))
	const fy = Math.min(rows - 1.0001, Math.max(0, (y - grid.y0) / cell))
	const i = Math.floor(fx)
	const j = Math.floor(fy)
	const a = fx - i
	const b = fy - j
	const k = j * cols + i
	return (e[k] * (1 - a) + e[k + 1] * a) * (1 - b) + (e[k + cols] * (1 - a) + e[k + cols + 1] * a) * b
}

// Where a ground point is drawn, as a point on the flat map.
export function warp(x, y) {
	const s = elevation(x, y) * TERRAIN_LIFT
	return [x + s * UP[0], y + s * UP[1]]
}
// The ground point drawn at a point q of the flat map: p = q - s UP, where s is the lift of the ground at p. The
// miss g(s) = s - lift(q - s UP) only grows with s, since the ground never folds over, and it is negative at 0 and
// positive at the highest lift, so the answer is narrowed down between those two (regula falsi, Illinois variant).
// Simply repeating p = q - lift(p) UP settles too slowly on the steepest slopes.
export function unwarp(qx, qy) {
	const miss = (s) => s - elevation(qx - s * UP[0], qy - s * UP[1]) * TERRAIN_LIFT
	let a = 0
	let b = highest * TERRAIN_LIFT
	let fa = miss(a)
	let fb = miss(b)
	let s = a
	let side = 0
	for (let n = 0; n < 40 && fb - fa > 1e-9; n++) {
		s = (a * fb - b * fa) / (fb - fa)
		const fs = miss(s)
		if (Math.abs(fs) < 1e-4) break
		// When the same end moves twice running, the other end's miss is halved so that it moves next.
		if (fs > 0) {
			b = s
			fb = fs
			if (side === -1) fa /= 2
			side = -1
		} else {
			a = s
			fa = fs
			if (side === 1) fb /= 2
			side = 1
		}
	}
	return [qx - s * UP[0], qy - s * UP[1]]
}

// A line or ring (flat [x, y, ...]) with points added so that no segment is longer than STEP.
export function densify(p) {
	const out = [p[0], p[1]]
	for (let i = 2; i < p.length; i += 2) {
		const n = Math.ceil(Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]) / STEP)
		for (let k = 1; k <= n; k++) out.push(p[i - 2] + ((p[i] - p[i - 2]) * k) / n, p[i - 1] + ((p[i + 1] - p[i - 1]) * k) / n)
	}
	return out
}

// Adds a line or a ring (flat [x, y, ...]) to `path`, lifted onto the ground.
export function groundPath(path, p) {
	let px = p[0]
	let py = p[1]
	let s = elevation(px, py) * TERRAIN_LIFT
	path.moveTo(px + s * UP[0], py + s * UP[1])
	for (let i = 2; i < p.length; i += 2) {
		const x = p[i]
		const y = p[i + 1]
		const n = Math.ceil(Math.hypot(x - px, y - py) / STEP)
		for (let k = 1; k <= n; k++) {
			const ax = px + ((x - px) * k) / n
			const ay = py + ((y - py) * k) / n
			s = elevation(ax, ay) * TERRAIN_LIFT
			path.lineTo(ax + s * UP[0], ay + s * UP[1])
		}
		px = x
		py = y
	}
}

// Hillshading, prepared once as an image of the ground as drawn (lifted, on the flat map), so that a redraw is a
// single drawImage. The slope at each point of the grid is lit from the side the buildings are lit from, and the
// change from flat ground darkens or lightens it a little. Filled shapes for a few steps of shade took 37 ms to fill
// at the widest view; the image is smooth instead of stepped and costs a few milliseconds.
export function hillshade(res = 20) {
	const { e, cols, rows, cell } = grid
	const STEEPEN = 3 // slopes are shaded as if this much steeper, or the gentle hills here would hardly show
	const PER_LAYER = 0.07 // the change in light that adds one layer of shade
	const DARK = [84, 66, 46, 0.06, 5] // colour, opacity per layer, layers at most
	const LIGHT = [255, 252, 240, 0.08, 3]
	const up = Math.SQRT1_2 // the sun 45° up
	const L = [SUN[0] * up, SUN[1] * up, up]
	// The change in light at each point of the grid, in layers: below zero darker than flat ground, above it lighter.
	const f = new Float32Array(cols * rows)
	const at = (a, b) => e[Math.min(rows - 1, Math.max(0, b)) * cols + Math.min(cols - 1, Math.max(0, a))]
	for (let j = 0; j < rows; j++) {
		for (let i = 0; i < cols; i++) {
			const dx = ((at(i + 1, j) - at(i - 1, j)) / (2 * cell)) * STEEPEN
			const dy = ((at(i, j + 1) - at(i, j - 1)) / (2 * cell)) * STEEPEN
			f[j * cols + i] = ((-dx * L[0] - dy * L[1] + L[2]) / Math.hypot(dx, dy, 1) / L[2] - 1) / PER_LAYER
		}
	}
	// The image covers the grid as drawn: lifting moves the ground along UP by up to the highest ground's lift.
	const reach = highest * TERRAIN_LIFT
	const x0 = grid.x0 + Math.min(0, reach * UP[0])
	const y0 = grid.y0 + Math.min(0, reach * UP[1])
	const w = Math.ceil((grid.x0 + (cols - 1) * cell + Math.max(0, reach * UP[0]) - x0) / res)
	const h = Math.ceil((grid.y0 + (rows - 1) * cell + Math.max(0, reach * UP[1]) - y0) / res)
	const img = new ImageData(w, h)
	let [rx, ry] = unwarp(x0 + res / 2, y0 + res / 2)
	for (let j = 0; j < h; j++) {
		const qy = y0 + (j + 0.5) * res
		let px = rx
		let py = ry + (j ? res : 0)
		for (let i = 0; i < w; i++) {
			// The ground point drawn here, found as in unwarp but starting from its neighbour's, so that a few
			// rounds are enough.
			const qx = x0 + (i + 0.5) * res
			for (let n = 0; n < 3; n++) {
				const s = elevation(px, py) * TERRAIN_LIFT
				px = qx - s * UP[0]
				py = qy - s * UP[1]
			}
			if (i === 0) {
				rx = px
				ry = py
			}
			const layers = sample(f, px, py)
			const [r, g, b, alpha, most] = layers < 0 ? DARK : LIGHT
			const k = (j * w + i) * 4
			img.data[k] = r
			img.data[k + 1] = g
			img.data[k + 2] = b
			img.data[k + 3] = 255 * (1 - (1 - alpha) ** Math.min(most, Math.abs(layers)))
			px += res
		}
	}
	const canvas = document.createElement('canvas')
	canvas.width = w
	canvas.height = h
	canvas.getContext('2d').putImageData(img, 0, 0)
	return { image: canvas, x: x0, y: y0, w: w * res, h: h * res }
}
