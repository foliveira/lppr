// The view: the flat map seen at an angle, like a model on a table looked at from the south-south-east.
//
// The world stays in metres, x east and y south. The ground is turned clockwise by ROT and its depth squashed by
// TILT, which gives "iso space"; a height above the ground is a straight move up the screen. Pan and zoom are only a
// scale and a shift on top of that, so anything can be prepared once in iso space and drawn at any camera.
const rad = Math.PI / 180

export const ROT = 22 * rad // the sea on the left, the Douro across the front, and runway 17/35 running up the screen
export const TILT = 0.58 // how much the ground's depth is squashed: the sine of the angle the model is seen from
export const EXAGGERATION = 1.4 // buildings stand this much taller than true, so a low city still reads in relief
export const LIFT = Math.sqrt(1 - TILT * TILT) * EXAGGERATION // iso units up the screen per metre of height
// The ground's own relief gets its own exaggeration. More would show the hills better, but from about 1.45 the
// steepest slopes facing away from the viewer, Gaia's bank of the Douro, would fold over themselves (build-map.mjs
// prints how close they come).
export const TERRAIN_EXAGGERATION = 1.3
export const TERRAIN_LIFT = Math.sqrt(1 - TILT * TILT) * TERRAIN_EXAGGERATION

const cos = Math.cos(ROT)
const sin = Math.sin(ROT)

// The ground part of the projection as a canvas matrix (a, b, c, d): u = a x + c y, v = b x + d y.
export const M = [cos, sin * TILT, -sin, cos * TILT]
export const isoU = (x, y) => x * cos - y * sin
export const isoV = (x, y, h = 0) => (x * sin + y * cos) * TILT - h * LIFT
// From iso space back to the ground (height 0). Linear, so it also turns a screen move into a ground move.
export function ground(u, v) {
	const w = v / TILT
	return [u * cos + w * sin, w * cos - u * sin]
}

// Towards the viewer, on the ground: a wall whose outside faces this way can be seen.
export const VIEWER = [sin, cos]

// The light comes from the west-south-west, as on a late afternoon. Walls turned towards it are lit and the others
// shaded; shadows fall to the east, which on screen is to the right and a little towards the viewer, where they
// can be seen.
const SUN_AZIMUTH = 255 * rad
export const SUN = [Math.sin(SUN_AZIMUTH), -Math.cos(SUN_AZIMUTH)] // towards the sun, on the ground
const SHADOW_LENGTH = 0.75 // metres of shadow per metre of height
export const SHADOW = [-SUN[0] * SHADOW_LENGTH, -SUN[1] * SHADOW_LENGTH] // where the top of a 1 m post falls
