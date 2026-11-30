// Vessels: the boats and ships on the water, from what their AIS transponders send. The server listens to
// aisstream.io and passes on what it hears (see docs/vessels.md). This file says what each vessel is, builds the small
// model it is drawn as, works out where it is between two reports, and has the words for what it is doing.
//
// Nothing here draws or touches the page, so the tests can run it. app.js projects and paints the models built here.
import { course, HALF as DECK_HALF } from './bridges.js'
import { LIFT, TERRAIN_LIFT, ground } from './iso.js'

const rad = Math.PI / 180
const KT = 0.5144 // metres per second in a knot
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const turn = (from, to) => ((to - from + 540) % 360) - 180 // the short way round, in degrees
const angle = (n) => Number.isFinite(n) && n >= 0 && n < 360

// Vessels are shown this far behind the feed, in milliseconds. A ship under way reports every 2 to 10 seconds at best
// and the server passes reports on every 5 seconds, so most of the time there are two reports to move between.
export const DELAY = 20000
// Past its last report a vessel that is making way goes on along its course for this long, in seconds, and then stays
// where that left it until the next report. Not longer: carried on blindly, it would soon be drawn on the land.
export const CARRY = 60
// Slower than this, in knots, a vessel is still. A ship at anchor swings round it at a few tenths of a knot.
export const MAKING_WAY = 0.5

// ---------------------------------------------------------------- what it is

// The kinds drawn. Each has the size it is given until its AIS says (length and beam in metres); the shape of its
// hull (how long and how full the bow is, the stern); its freeboard light and laden, and its draught light and at full
// load, as shares of its length; whether red anti-fouling shows above the water when it rides light; and whether it
// has a fender round it.
export const KINDS = {
	cargo: { len: 140, beam: 22, bow: 0.15, full: 0.45, stern: 'square', free: [0.065, 0.035], draught: [0.018, 0.048], antifouling: true },
	tanker: { len: 130, beam: 21, bow: 0.11, full: 0.75, stern: 'square', free: [0.065, 0.026], draught: [0.024, 0.062], antifouling: true },
	passenger: { len: 40, beam: 9, bow: 0.16, full: 0.35, stern: 'round', free: [0.04, 0.034], draught: [0.024, 0.03], antifouling: true },
	fishing: { len: 20, beam: 6, bow: 0.3, full: 0.5, stern: 'square', free: [0.075, 0.06], draught: [0.1, 0.13] },
	tug: { len: 28, beam: 10, bow: 0.32, full: 0.8, stern: 'round', free: [0.07, 0.06], draught: [0.14, 0.17], fender: true },
	launch: { len: 15, beam: 4.6, bow: 0.36, full: 0.3, stern: 'square', free: [0.08, 0.07], draught: [0.07, 0.1], fender: true },
	harbour: { len: 20, beam: 6.5, bow: 0.3, full: 0.5, stern: 'square', free: [0.075, 0.06], draught: [0.08, 0.11] },
	sailing: { len: 11, beam: 3.6, bow: 0.45, full: 0.35, stern: 'square', transom: 0.72, free: [0.09, 0.085], draught: [0.15, 0.18] },
	pleasure: { len: 9, beam: 3, bow: 0.38, full: 0.45, stern: 'square', free: [0.1, 0.09], draught: [0.07, 0.09] },
	fast: { len: 30, beam: 8, bow: 0.3, full: 0.25, stern: 'square', free: [0.055, 0.05], draught: [0.04, 0.05] },
	dredger: { len: 60, beam: 12, bow: 0.16, full: 0.6, stern: 'square', free: [0.07, 0.03], draught: [0.03, 0.08], antifouling: true },
	military: { len: 60, beam: 10, bow: 0.25, full: 0.2, stern: 'square', free: [0.07, 0.065], draught: [0.045, 0.055] },
	other: { len: 16, beam: 5, bow: 0.28, full: 0.5, stern: 'square', free: [0.07, 0.055], draught: [0.06, 0.09] },
}
// The Douro's river cruise ships are long, narrow and low, with a blunt stern and a shallow draught.
const RIVER = { ...KINDS.passenger, stern: 'square', free: [0.022, 0.018], draught: [0.016, 0.022], antifouling: false }

// Which kind a vessel is drawn as, from its AIS ship type (1 to 99). Until the type has been heard, a vessel that says
// it is fishing or sailing is drawn as such, and anything else as a plain boat.
export function kindOf(type, nav = null) {
	if (!Number.isInteger(type) || type < 1 || type > 99) return nav === 7 ? 'fishing' : nav === 8 ? 'sailing' : 'other'
	if (type === 30) return 'fishing'
	if (type === 31 || type === 32 || type === 52) return 'tug'
	if (type === 33) return 'dredger'
	if (type === 35) return 'military'
	if (type === 36) return 'sailing'
	if (type === 37) return 'pleasure'
	if (type === 50 || type === 51 || type === 55) return 'launch'
	if (type === 34 || type === 53 || type === 54 || type === 58) return 'harbour'
	if (type >= 40 && type <= 49) return 'fast'
	if (type >= 60 && type <= 69) return 'passenger'
	if (type >= 70 && type <= 79) return 'cargo'
	if (type >= 80 && type <= 89) return 'tanker'
	return 'other'
}

// The word for its AIS ship type, as a key of the page's words (i18n.js), or null when the type is not known.
const TYPE_WORDS = { 30: 'vtFishing', 31: 'vtTowing', 32: 'vtTowing', 33: 'vtDredging', 34: 'vtDiving', 35: 'vtMilitary', 36: 'vtSailing', 37: 'vtPleasure', 50: 'vtPilot', 51: 'vtRescue', 52: 'vtTug', 53: 'vtTender', 54: 'vtAntiPollution', 55: 'vtLaw', 58: 'vtMedical' }
export function typeKey(type) {
	if (!Number.isInteger(type) || type < 1 || type > 99) return null
	if (TYPE_WORDS[type]) return TYPE_WORDS[type]
	if (type >= 40 && type <= 49) return 'vtFast'
	if (type >= 60 && type <= 69) return 'vtPassenger'
	if (type >= 70 && type <= 79) return 'vtCargo'
	if (type >= 80 && type <= 89) return 'vtTanker'
	return 'vtOther'
}

// The size of the hull and where its middle lies from the reported position, which is the GPS antenna's. AIS gives
// the antenna's distance to the bow (A), the stern (B), port (C) and starboard (D). Where A and C are both 0 the
// antenna's place is not known, and the hull is put on the position. Without a size, or with one that cannot be
// right, the hull has its kind's usual size (`known` false).
export function hullOf(dim, kind = 'other') {
	const d = Array.isArray(dim) && dim.length === 4 && dim.every((n) => Number.isFinite(n) && n >= 0) ? dim : null
	const len = d ? d[0] + d[1] : 0
	const beam = d ? d[2] + d[3] : 0
	if (!d || len < 2 || beam < 1 || len > 460) return { len: KINDS[kind].len, beam: KINDS[kind].beam, ahead: 0, right: 0, known: false }
	const placed = d[0] > 0 || d[2] > 0
	return { len, beam: Math.min(beam, len * 0.6), ahead: placed ? (d[0] - d[1]) / 2 : 0, right: placed ? (d[3] - d[2]) / 2 : 0, known: true }
}

// How high the hull stands out of the water. The draught is set against the draughts a vessel of this kind and
// length has light and at full load: laden it sits deep, light it rides high and shows its red anti-fouling. Without a
// draught it is drawn half laden. Returns the freeboard and the height of the red band above the water, in metres,
// and how laden it is, from 0 to 1.
export function freeboardOf(kind, len, draught = null) {
	const k = typeof kind === 'string' ? KINDS[kind] : kind
	const [light, full] = k.draught.map((s) => s * len)
	const laden = Number.isFinite(draught) && draught > 0 ? clamp((draught - light) / (full - light), 0, 1) : 0.5
	const [high, low] = k.free.map((s) => s * len)
	return { free: Math.max(0.4, high - (high - low) * laden), band: k.antifouling ? (high - low) * (1 - laden) : 0, laden }
}

// ---------------------------------------------------------------- what it is doing

// Whether it is making way through the water. A ship that says it is at anchor, moored or aground but reports a
// knot or so is only swinging or drifting; at two knots or more its crew has forgotten to change the status.
export function makingWay(sog, nav = null) {
	if (!Number.isFinite(sog) || sog <= MAKING_WAY) return false
	return sog >= 2 || !(nav === 1 || nav === 5 || nav === 6)
}

// What it is doing, as a key of the page's words, or null when nothing is known.
const STATUS_WORDS = { 1: 'vsAnchor', 2: 'vsNotUnderCommand', 3: 'vsRestricted', 4: 'vsConstrained', 5: 'vsMoored', 6: 'vsAground', 7: 'vsFishing', 8: 'vsSailing' }
export function statusKey(nav, sog) {
	const moving = makingWay(sog, nav)
	if (moving && (nav === 1 || nav === 5 || nav === 6)) return 'vsUnderWay'
	if (STATUS_WORDS[nav]) return STATUS_WORDS[nav]
	if (moving) return 'vsUnderWay'
	if (Number.isFinite(sog)) return 'vsStopped'
	return nav === 0 ? 'vsUnderWay' : null
}

// Which way the model points: the heading if it is sent, the course while it makes way (a ship goes where it points,
// near enough), the heading it had before, the course, or north.
export function headingOf(heading, cog, moving, last = null) {
	if (angle(heading)) return heading
	if (moving && angle(cog)) return cog
	if (angle(last)) return last
	if (angle(cog)) return cog
	return 0
}

// Where a vessel is at time T (ms), from its reports, oldest first: each { t, x, y, hdg, cog, sog, moving, ... }.
// Between two reports it moves in a straight line from one to the next. Past the last one it goes on along its course
// at its speed for `carry` seconds if it is making way, and then stays where that left it. Before the first one it is
// as far back along its course as it would have come since, up to `carry` seconds, or there if it is still. `i` is the
// report the place is worked out from: what the vessel is doing (its lights, its wake) is taken from that one, so
// that it changes when the drawn vessel gets there, not up to DELAY earlier.
export function placeAt(samples, T, carry = CARRY) {
	let i = samples.length - 1
	while (i > 0 && samples[i].t > T) i--
	const a = samples[i]
	const b = samples[i + 1]
	if (b && T >= a.t) {
		const k = (T - a.t) / (b.t - a.t || 1)
		return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, hdg: (a.hdg + turn(a.hdg, b.hdg) * k + 360) % 360, i }
	}
	if (!a.moving || !Number.isFinite(a.sog)) return { x: a.x, y: a.y, hdg: a.hdg, i }
	const go = (clamp(T - a.t, -carry * 1000, carry * 1000) / 1000) * a.sog * KT
	const dir = (angle(a.cog) ? a.cog : a.hdg) * rad
	return { x: a.x + Math.sin(dir) * go, y: a.y - Math.cos(dir) * go, hdg: a.hdg, i }
}

// Adds a report to a vessel's reports, oldest first, keeping the last `keep`, and says what became of it. The server
// sends a vessel's last report again in every snapshot until it hears a new one, and through the feeder each push can
// give that report a new time; so a report within half a second of the last, or at the same place (to a metre) with
// the same speed, course, heading and status, is the same report: 'same', and not added. One heard more than `carry`
// seconds after the last cannot be joined to it with a straight line, which might run across the land, so the older
// reports are forgotten: 'gap', and the vessel is to be put at its new place at once. Otherwise 'added'.
export function addSample(samples, s, carry = CARRY, keep = 8) {
	const last = samples.at(-1)
	if (last && (s.t < last.t + 500 || sameReport(last, s))) return 'same'
	if (last && s.t - last.t > carry * 1000) {
		samples.length = 0
		samples.push(s)
		return 'gap'
	}
	samples.push(s)
	if (samples.length > keep) samples.shift()
	return 'added'
}
const sameReport = (p, q) => Math.abs(p.x - q.x) < 1 && Math.abs(p.y - q.y) < 1 && p.sog === q.sog && p.cog === q.cog && p.heading === q.heading && p.nav === q.nav

// Moves where a vessel is drawn (`v`: x, y, hdg) towards the place `at` worked out for it, over about half a second,
// so that a late report does not make it jump. Straight there when it has no place yet, when told to (`snap`, after a
// gap in its reports), or after more than a second with no frame drawn (a tab that was in the background): gliding
// there would take it across whatever lies between, the land included.
export function easeTo(v, at, dt, { snap = false, idle = 0 } = {}) {
	if (snap || v.hdg === null || v.hdg === undefined || idle > 1000) {
		v.x = at.x
		v.y = at.y
		v.hdg = at.hdg
		return
	}
	const k = 1 - Math.exp(-dt / 0.6)
	v.x += (at.x - v.x) * k
	v.y += (at.y - v.y) * k
	v.hdg = (v.hdg + turn(v.hdg, at.hdg) * k + 360) % 360
}

// The server's clock against the browser's, in milliseconds, from the vessel snapshots' `now` (`list` keeps what has
// been seen). It is the largest of the offsets of the last `keep` milliseconds. A snapshot can come late but never
// early: one kept a few seconds in a cache, or slow on the way, gives an offset smaller than the true one. So one late
// answer does not pull a good offset back, and offsets older than that are let go, so that a change to the browser's
// clock is followed within a minute. The aircraft's offset is no use here: when their source fails, the server sends
// the last aircraft again with their old time.
export function serverOffset(list, serverNow, localNow, keep = 60000) {
	if (Number.isFinite(serverNow)) list.push({ at: localNow, d: serverNow - localNow })
	while (list.length > 1 && list[0].at < localNow - keep) list.shift()
	return list.length ? Math.max(...list.map((o) => o.d)) : 0
}

// The middle of the hull, from the reported position (where the antenna is) and the way the vessel points: `ahead`
// metres forward and `right` to starboard (hullOf).
export function hullCentre(x, y, hdg, ahead = 0, right = 0) {
	const ux = Math.sin(hdg * rad)
	const uy = -Math.cos(hdg * rad)
	return [x + ux * ahead - uy * right, y + uy * ahead + ux * right]
}

// ---------------------------------------------------------------- the flag

// The Maritime Identification Digits that begin a ship's MMSI, by the country whose flag it flies (from the ITU's
// table), as ISO country codes. Only the ones that are certain: a ship from anywhere else shows no flag. Portugal has
// three, one for the mainland and one for each of the two island registers.
const COUNTRIES = {
	AL: [201], AT: [203], BE: [205], BY: [206], BG: [207], CY: [209, 210, 212], DE: [211, 218], GE: [213], MD: [214], MT: [215, 229, 248, 249, 256], AM: [216],
	DK: [219, 220], ES: [224, 225], FR: [226, 227, 228], FI: [230], FO: [231], GB: [232, 233, 234, 235], GI: [236], GR: [237, 239, 240, 241], HR: [238],
	MA: [242], HU: [243], NL: [244, 245, 246], IT: [247], IE: [250], IS: [251], LI: [252], LU: [253], MC: [254], PT: [204, 255, 263], NO: [257, 258, 259],
	PL: [261], ME: [262], RO: [264], SE: [265, 266], SK: [267], SM: [268], CH: [269], CZ: [270], TR: [271], UA: [272], RU: [273], MK: [274], LV: [275],
	EE: [276], LT: [277], SI: [278], RS: [279],
	US: [303, 338, 366, 367, 368, 369], AG: [304, 305], BS: [308, 309, 311], BM: [310], BZ: [312], BB: [314], CA: [316], KY: [319],
	PA: [351, 352, 353, 354, 355, 356, 357, 370, 371, 372, 373, 374], VC: [375, 376, 377],
	CN: [412, 413, 414], IN: [419], JP: [431, 432], KR: [440, 441], AE: [470], HK: [477],
	AU: [503], NZ: [512], MH: [538], SG: [563, 564, 565, 566], CV: [617], LR: [636, 637], BR: [710],
}
const BY_MID = new Map(Object.entries(COUNTRIES).flatMap(([code, mids]) => mids.map((mid) => [mid, code])))
const PART = { 204: 'azores', 255: 'madeira' }

// The flag a ship flies, from its MMSI: { code } with an ISO country code, and `part`, a key of the page's words,
// for the registers of Madeira and the Azores. Null when not known. A ship's own MMSI begins with its MID; other
// stations (on the coast, aids to navigation, a ship's boats) put other digits in front.
export function flagOf(mmsi) {
	const s = String(mmsi ?? '')
	if (!/^[2-7]\d{8}$/.test(s)) return null
	const mid = Number(s.slice(0, 3))
	const code = BY_MID.get(mid)
	if (!code) return null
	return PART[mid] ? { code, part: PART[mid] } : { code }
}

// The flag's name in the page's language: "Portugal", "Portugal (Madeira)". `say` gives the page's words.
const regions = new Map()
export function flagName(mmsi, locale = 'en-GB', say = (key) => key) {
	const flag = flagOf(mmsi)
	if (!flag) return null
	let country = flag.code
	try {
		if (!regions.has(locale)) regions.set(locale, new Intl.DisplayNames([locale], { type: 'region' }))
		country = regions.get(locale).of(flag.code) || flag.code
	} catch {
		// A browser without the names shows the code.
	}
	return flag.part ? `${country} (${say(flag.part)})` : country
}

// ---------------------------------------------------------------- what hides it

// What the bridges' decks hide, as "buildings" for coveredBy (cars.js). A deck stands clear of the water, so it hides
// only what lies where it is drawn on the screen. A deck is drawn up the screen by its height, and moving up the
// screen is moving across the map along UP, so each short piece of deck is given as a slab: its outline moved back
// along UP by the height of its underside, and only as tall as the deck is deep. The water under a deck and just
// behind it shows below the deck, as it does between the arches. A deck is drawn at TERRAIN_LIFT a metre, where
// coveredBy counts a building's height at LIFT a metre, hence the ratio.
const UP = ground(0, -1)
const DECK_DEEP = 2.5 // metres: about as deep as the decks are drawn
export function deckPieces(bridges = [], step = 10) {
	const pieces = []
	for (const b of bridges) {
		const line = course(b)
		const half = DECK_HALF[b.c] ?? 5
		for (let s = 0; s < line.len; s += step) {
			const p = line.at(s)
			const q = line.at(Math.min(line.len, s + step))
			const len = Math.hypot(q.x - p.x, q.y - p.y)
			if (len < 0.5) continue
			const nx = (-(q.y - p.y) / len) * half
			const ny = ((q.x - p.x) / len) * half
			const under = Math.max(0, Math.min(p.z, q.z) - DECK_DEEP) * TERRAIN_LIFT
			const top = Math.max(p.z, q.z) * TERRAIN_LIFT
			const ring = [p.x + nx, p.y + ny, q.x + nx, q.y + ny, q.x - nx, q.y - ny, p.x - nx, p.y - ny, p.x + nx, p.y + ny].map((v, i) => v + UP[i % 2] * under)
			pieces.push([(top - under) / LIFT, ring])
		}
	}
	return pieces
}

// ---------------------------------------------------------------- the model

// A vessel is drawn as a small model, in metres, in its own frame: `a` along it (forwards from the middle of the
// hull), `r` across it (to starboard), `z` up from the waterline. The model is a list of blocks, each a group of parts
// standing on one patch of deck and painted from the bottom up; app.js paints the hull's block first and the others
// from the farthest to the nearest, which is enough for parts that do not stand on each other's patch. A part is:
// - a solid: an outline `lo` at height z0 and one `hi` at z1 with as many points (a box, a hull, a funnel), with walls
//   between them and a top. `windows` are strips of glass along its walls, `stripe` a strip of paint;
// - a line: points [a, r, z, ...] joined, `width` metres wide (a mast, a crane's jib, rigging);
// - a flat: a flat shape in the air [a, r, z, ...] (a sail, a flag).
// A part with `from` is left out until the map is zoomed in that far (cam.z, pixels per metre), and one with `to`
// from then on: the fine parts appear as they come to be big enough to see.
//
// What comes from the data: the kind of model and its layout (from the type), the length and beam and where the hull
// lies around the reported position (dim), how deep it sits (draught), and the state of its sails, anchor chain,
// fishing gear and lights (nav and speed). What is guessed: everything else, from the usual look of such a vessel,
// with the colours, the containers and the like picked from the MMSI so that one ship always looks the same.

const ANTIFOULING = '#a33a2e'
const GLASS = '#39454f'
const WHITE_LIGHT = '#fff6e0'
const RED_LIGHT = '#ff3b30'
const GREEN_LIGHT = '#3dff6e'
const PALE = '#d6d0c2' // the pipes on a tanker's deck
const CONTAINERS = ['#d9662b', '#3c6fa8', '#8c2f2a', '#2f6d55', '#c9a43a', '#5d6b78', '#e9e9e4', '#b83b5e', '#2a4f7a', '#7a8a3a', '#e8c33a']

// The usual colours of each kind, which one is picked from by the MMSI.
const PAINT = {
	cargo: { hull: ['#2c4a66', '#7b2b26', '#22303a', '#3f6b4f', '#4f6475'], deck: ['#7a4a3a', '#5d6b60', '#6c6f70'], house: ['#f2f0e8', '#f2f0e8', '#e9e2cf'], funnel: ['#22303a', '#f2f0e8', '#c8452f', '#2c4a66'], trim: ['#c8452f', '#2f6db5', '#e8c33a', '#2e7d3c', '#f2f0e8'], hatch: ['#4f6b4a', '#8a3b2e', '#3d5568', '#b8862f'], crane: ['#e8c33a', '#c8452f', '#f2f0e8', '#3c6fa8'] },
	tanker: { hull: ['#22303a', '#7b2b26', '#2c4a66', '#3c4a40'], deck: ['#a8452f', '#a8452f', '#96503f', '#55704f'], house: ['#f2f0e8', '#f2f0e8', '#e9e2cf'], funnel: ['#22303a', '#f2f0e8', '#c8452f', '#e8c33a'], trim: ['#c8452f', '#2f6db5', '#e8c33a', '#f2f0e8'] },
	passenger: { hull: ['#f6f6f2', '#f6f6f2', '#f6f6f2', '#24456b'], deck: ['#d9d6cc'], house: ['#fbfbf7'], funnel: ['#f6f6f2', '#24456b', '#c8452f', '#e8c33a'], trim: ['#2f6db5', '#c8452f', '#e8c33a', '#22303a'] },
	fishing: { hull: ['#2f6aa8', '#b8352b', '#2e7d4f', '#f2f0e8', '#e2b12f', '#24456b'], deck: ['#c9c2b2', '#9aa1a5'], house: ['#f3f1ea', '#f3f1ea', '#e9e2cf'], trim: ['#e8c33a', '#f2f0e8', '#e2622b'] },
	tug: { hull: ['#9e2b25', '#1f2a33', '#2c5e8f', '#e2622b'], deck: ['#5a5f63'], house: ['#f2efe6', '#f2efe6', '#e8c33a'], trim: ['#22303a', '#c8452f'] },
	launch: { hull: ['#1f262b', '#2c4a66'], deck: ['#4a5056'], house: ['#f2f2ee'], trim: ['#e8742a'] },
	harbour: { hull: ['#c94f2c', '#2c5e8f', '#e2b12f', '#4f6475'], deck: ['#6c7175'], house: ['#f2efe6'], trim: ['#e8c33a', '#22303a'] },
	sailing: { hull: ['#f6f6f1', '#f6f6f1', '#f6f6f1', '#24456b', '#b8352b', '#e9e4d6'], deck: ['#c9a77a', '#e8e4da'], house: ['#f6f6f1', '#e9e4d6'], trim: ['#24456b'] },
	pleasure: { hull: ['#f6f6f1', '#f6f6f1', '#e9e4d6', '#24456b'], deck: ['#e8e4da', '#c9a77a'], house: ['#fbfbf7'], trim: ['#39454f'] },
	fast: { hull: ['#e8ebec', '#f6f6f2', '#2c4a66', '#c8452f'], deck: ['#c9ced1'], house: ['#f4f6f6', '#e8ebec'], trim: ['#2f6db5', '#c8452f'] },
	dredger: { hull: ['#c94f2c', '#2c4a66', '#e2b12f', '#3f6b4f'], deck: ['#7a6a55'], house: ['#f2efe6'], funnel: ['#22303a', '#c94f2c'], trim: ['#e8c33a', '#f2efe6'] },
	military: { hull: ['#7f888e'], deck: ['#6c7479'], house: ['#8d969b'], funnel: ['#5c656b'], trim: ['#5c656b'] },
	other: { hull: ['#4f6475', '#2c4a66', '#7b2b26', '#3f6b4f', '#5c6670'], deck: ['#8f9599', '#7a6a55'], house: ['#f2efe6', '#e9e2cf'], funnel: ['#22303a'], trim: ['#e8c33a', '#c8452f'], crane: ['#e8c33a', '#f2efe6'] },
}
// Pilot boats in Portugal have a black or dark hull and an orange or white house; rescue boats are orange; those of
// the maritime police are dark grey.
const LAUNCHES = { 50: { hull: ['#1f262b', '#22303a'], house: ['#e8742a', '#e8742a', '#f2f2ee'] }, 51: { hull: ['#e2622b'], house: ['#f2f2ee', '#e2622b'] }, 55: { hull: ['#3a4656', '#4f5a66'], house: ['#f2f2ee'] } }

// A number from the MMSI and a word, the same every time, so that a ship looks the same to everyone.
function seed(id, salt) {
	let n = 2166136261
	const s = `${id}/${salt}`
	for (let i = 0; i < s.length; i++) n = Math.imul(n ^ s.charCodeAt(i), 16777619)
	return n >>> 0
}
const pick = (id, salt, list) => list[seed(id, salt) % list.length]

// Outlines, as [a, r, a, r, ...], all going the same way round: from the front, down the starboard side, across the
// back and up the port side.
const rect = (a0, a1, r0, r1) => [a1, r0, a1, r1, a0, r1, a0, r0]
function oval(ac, rc, ra, rr, n = 8) {
	const pts = []
	for (let k = 0; k < n; k++) pts.push(ac + ra * Math.cos((2 * Math.PI * k) / n), rc + rr * Math.sin((2 * Math.PI * k) / n))
	return pts
}
const mix = (p, q, t) => p.map((v, i) => v + (q[i] - v) * t)

// The hull's outline at one height, from `front` to `back`, `w` each side of the middle. `bow` is how long the bow
// tapers to its point and `full` (0 to 1) how full it is; `stern` is 'square', a transom `tw` of the beam wide, or
// 'round'.
function hullLine(front, back, w, bow, full, stern, tw = 0.88) {
	const p = 1.5 + full * 2
	const side = []
	for (const k of [0.2, 0.45, 0.72, 1]) side.push(front - bow * k, w * (1 - (1 - k) ** p))
	if (stern === 'round') {
		const rr = Math.min(w, (front - back) * 0.2)
		for (const phi of [90, 125, 155]) side.push(back + rr + rr * Math.cos(phi * rad), w * Math.sin(phi * rad))
	} else side.push(back + Math.min(w * 0.12, (front - back) * 0.05), w, back, w * tw)
	const pts = [front, 0, ...side]
	if (stern === 'round') pts.push(back, 0)
	for (let i = side.length - 2; i >= 0; i -= 2) pts.push(side[i], -side[i + 1])
	return pts
}

// For each edge of an outline, which way its outside faces, in the vessel's frame.
function normals(pts) {
	const n = pts.length / 2
	let ca = 0
	let cr = 0
	for (let i = 0; i < pts.length; i += 2) {
		ca += pts[i] / n
		cr += pts[i + 1] / n
	}
	const out = []
	for (let i = 0; i < pts.length; i += 2) {
		const j = (i + 2) % pts.length
		let na = pts[j + 1] - pts[i + 1]
		let nr = pts[i] - pts[j]
		if (na * ((pts[i] + pts[j]) / 2 - ca) + nr * ((pts[i + 1] + pts[j + 1]) / 2 - cr) < 0) {
			na = -na
			nr = -nr
		}
		out.push(na, nr)
	}
	return out
}

// Collects the parts of one model.
class Build {
	constructor(len, beam) {
		this.m = { len, beam, blocks: [], casters: [], lights: [], height: 0, body: 0, sections: 0 }
		this.parts = null
	}
	block(a, r = 0) {
		this.parts = []
		this.m.blocks.push({ a, r, parts: this.parts })
	}
	// Back to the hull's block, for what lies flat on the deck and must be painted before anything stands on it.
	deck() {
		this.parts = this.m.blocks[0].parts
	}
	solid(lo, z0, z1, colour, o = {}) {
		const part = { type: 'solid', lo, hi: o.hi || lo, z0, z1, colour, top: o.top === undefined ? colour : o.top, normals: normals(lo) }
		for (const key of ['stripe', 'windows', 'glow', 'from', 'to', 'role']) if (o[key] !== undefined) part[key] = o[key]
		this.parts.push(part)
		this.m.height = Math.max(this.m.height, z1)
		this.m.body = Math.max(this.m.body, z1) // the top of its solid parts, without masts and sails
		// What stands tall throws a shadow on the water; the small parts that come with zooming in do not need to.
		if (o.cast ?? (!o.from && z1 - z0 > 0.8)) this.m.casters.push({ pts: lo, z0, z1 })
		return part
	}
	box(a0, a1, half, z0, z1, colour, o = {}) {
		const lo = rect(a0, a1, -half, half)
		// `taper` pulls the top back from the front (a raked front of glass), `narrow` makes it narrower.
		const k = o.narrow || 1
		const hi = o.taper || o.narrow ? rect(a0 + (o.back || 0), a1 - (o.taper || 0), -half * k, half * k) : lo
		return this.solid(lo, z0, z1, colour, { ...o, hi })
	}
	beside(a0, a1, r0, r1, z0, z1, colour, o = {}) {
		return this.solid(rect(a0, a1, Math.min(r0, r1), Math.max(r0, r1)), z0, z1, colour, o)
	}
	round(a, r, ra, rr, z0, z1, colour, o = {}) {
		return this.solid(oval(a, r, ra, rr), z0, z1, colour, o)
	}
	line(pts, colour, width, o = {}) {
		const part = { type: 'line', pts, colour, width, min: o.min ?? 0.6 }
		for (const key of ['from', 'to', 'outboard']) if (o[key] !== undefined) part[key] = o[key]
		this.parts.push(part)
		for (let i = 2; i < pts.length; i += 3) if (!o.outboard) this.m.height = Math.max(this.m.height, pts[i])
	}
	// A flat shape standing upright: its outside is worked out from its first point and the first one beside it.
	flat(pts, colour, o = {}) {
		let n = [0, 1]
		for (let i = 3; i < pts.length; i += 3) {
			const da = pts[i] - pts[0]
			const dr = pts[i + 1] - pts[1]
			if (Math.hypot(da, dr) > 1e-6) {
				n = [dr, -da]
				break
			}
		}
		const part = { type: 'flat', pts, colour, n }
		for (const key of ['from', 'to']) if (o[key] !== undefined) part[key] = o[key]
		this.parts.push(part)
		for (let i = 2; i < pts.length; i += 3) this.m.height = Math.max(this.m.height, pts[i])
	}
	light(a, r, z, colour) {
		this.m.lights.push({ a, r, z, colour })
	}
}

// Rows of windows, one to each storey from z0.
const rows = (z0, n, storey = 2.8) => Array.from({ length: Math.max(0, n) }, (_, i) => [z0 + storey * i + 1.0, z0 + storey * i + 2.0])

// A mast: a pole from z0 to z1, with a yard across it near the top once it can be seen.
function mast(b, a, z0, z1, w, colour = '#4a5056', width = 0.3) {
	const tall = z1 - z0
	b.line([a, 0, z0, a, 0, z1], colour, width, { from: 3 / tall })
	const yard = Math.min(w * 0.7, tall * 0.35)
	b.line([a, -yard, z1 - tall * 0.18, a, yard, z1 - tall * 0.18], colour, width * 0.6, { from: 8 / tall })
}

// The lights it carries at night. Making way: a white masthead light, red to port, green to starboard and a white
// stern light; under sail, or fishing, no masthead light. Otherwise, as at anchor or at its berth, a white light all
// round, and one at the stern too on a ship over 50 m; a boat fishing shows only its own green over white (drawn by
// its layout). The lights of the other states (not under command, aground and the like) are not drawn.
function lights(b, o, { top, side, stern, sail = false, fishing = false }) {
	if (o.moving) {
		if (!sail && !fishing) b.light(...top, WHITE_LIGHT)
		b.light(side[0], -side[1], side[2], RED_LIGHT)
		b.light(side[0], side[1], side[2], GREEN_LIGHT)
		b.light(stern[0], 0, stern[1], WHITE_LIGHT)
	} else if (!fishing) {
		b.light(...top, WHITE_LIGHT)
		if (o.L > 50) b.light(stern[0], 0, stern[1], WHITE_LIGHT)
	}
}

// The hull: its sides from the waterline up to the deck, the deck on top, and on a ship riding light the red band of
// anti-fouling at the bottom. The deck's outline is fuller at the bow than the waterline's, so a large ship's bow
// flares out above the water, and its stem rakes forward.
function hull(b, k, o) {
	const { L, B, f, band, c } = o
	const h = L / 2
	const w = B / 2
	const bow = Math.min(k.bow * L, B * 2.2, L * 0.48)
	const big = L > 60
	const hi = hullLine(h, -h, w, bow, Math.min(1, k.full + (big ? 0.25 : 0.1)), k.stern, k.transom)
	const rake = big ? Math.min(L * 0.012, 3) : L * 0.03
	const lo = hullLine(h - rake, -h, w * (big ? 0.985 : 0.93), bow - rake, k.full, k.stern, k.transom)
	b.block(0, 0)
	const fender = k.fender ? { stripe: [Math.max(0, f - 0.45), f, '#26292c'] } : {}
	if (band > 0.05) {
		const mid = mix(lo, hi, band / f)
		b.solid(lo, 0, band, ANTIFOULING, { hi: mid, top: null, cast: false })
		b.solid(mid, band, f, c.hull, { hi, top: c.deck, cast: false, role: 'hull', ...fender })
	} else b.solid(lo, 0, f, c.hull, { hi, top: c.deck, cast: false, role: 'hull', ...fender })
	b.m.casters.push({ pts: hi, z0: 0, z1: f })
	// The edge of the deck, once near enough to see it: pale on a dark hull and darker on a white one.
	const n = parseInt(c.hull.slice(1), 16)
	const light = (n >> 16) + ((n >> 8) & 255) + (n & 255) > 600
	const edge = []
	for (let i = 0; i <= hi.length; i += 2) edge.push(hi[i % hi.length], hi[(i + 1) % hi.length], f)
	b.line(edge, light ? '#9aa1a5' : '#e9e7e0', 0.15, { from: 20 / L, min: 0.5 })
	return bow
}

// A ship's house aft, as on cargo ships and tankers: the accommodation block, a row of windows to each storey, the
// bridge across the whole beam on top with its band of glass, a mast on the bridge and the funnel behind. Returns
// where the house ends forwards and how high the bridge is.
function houseAft(b, o, storeysFor) {
	const { L, B, h, f, c } = o
	const storey = 2.8
	const floors = clamp(Math.round(B / storeysFor), 2, 9)
	const length = clamp(0.075 * L, 5, 24)
	const a0 = -h + clamp(0.06 * L, 3, 18)
	const a1 = a0 + length
	const top = f + (floors - 1) * storey
	const fl = clamp(0.035 * L, 1.6, 9)
	const fa = a0 - fl / 2 - 0.3
	b.block(fa, 0)
	b.round(fa, 0, fl / 2, clamp(0.13 * B, 0.7, 5), f, top + storey * 1.2, c.funnel, { stripe: [top + storey * 0.35, top + storey * 0.8, c.trim], top: '#2a2f33' })
	b.block((a0 + a1) / 2, 0)
	b.box(a0, a1, 0.33 * B, f, top, c.house, { windows: rows(f, floors - 1, storey), glow: true })
	b.box(a1 - length * 0.55, a1, 0.49 * B, top, top + storey, c.house, { windows: [[top + 1.1, top + 2.2]], top: '#dcdcd6' })
	mast(b, a1 - length * 0.3, top + storey, top + storey + clamp(0.03 * L, 2, 9), B * 0.25, '#4a5056', clamp(0.004 * L, 0.2, 0.8))
	return { a0, a1, top: top + storey, wing: [a1 - 1, 0.49 * B, top + storey * 0.6], mastTop: [a1 - length * 0.3, 0, top + storey + clamp(0.03 * L, 2, 9)] }
}

// The flag "B", red, flown by a ship carrying dangerous goods (the second digit of its type, 1 to 4, gives the
// category). A small detail at the top of its mast.
function hazard(b, o, at) {
	const digit = o.type % 10
	if (digit < 1 || digit > 4) return
	const s = clamp(0.04 * o.B, 0.8, 2.5)
	const [a, r, z] = at
	b.flat([a, r, z, a - s, r, z, a - s, r, z - s * 0.7, a, r, z - s * 0.7], '#d23a2a', { from: 3 / s })
}

const LAYOUTS = {
	// Cargo: the house and funnel aft, and forward either stacked containers in several colours, a bay to every 40
	// feet of deck, or the hold covers of a bulk carrier or general cargo ship, some with cranes between them.
	cargo(b, o) {
		const { L, B, h, f, c, id, laden, bow } = o
		const house = houseAft(b, o, 5)
		const fore = h - bow * 0.7
		const aft = house.a1 + 1.5
		// Which trade is a guess: the larger the ship, the likelier it carries containers.
		const containers = seed(id, 'trade') % 10 < (L >= 250 ? 8 : L >= 90 ? 6 : 3)
		if (containers) {
			const bay = L >= 80 ? 12.9 : 6.6
			const bays = Math.max(1, Math.floor((fore - aft) / bay))
			const across = clamp(Math.round(B / 8), 1, 6)
			const most = clamp(Math.round(B / 7), 2, 8) // tiers on deck at the most
			const half = 0.47 * B
			b.m.sections = bays
			for (let i = 0; i < bays; i++) {
				const a1 = fore - i * bay
				const a0 = a1 - bay + 0.7
				const stacks = []
				for (let j = 0; j < across; j++) {
					const s = seed(id, `bay ${i} ${j}`)
					// A ship riding light carries fewer boxes, and some of its stacks are empty.
					const tiers = laden < 0.2 && s % 3 === 0 ? 0 : Math.max(1, Math.round(most * (0.3 + 0.7 * laden) * (0.55 + (s % 100) / 220)))
					stacks.push({ tiers, colour: CONTAINERS[(s >>> 8) % CONTAINERS.length] })
				}
				// From further away a bay is one block; close up, each stack across it has its own height and colour. The
				// boxes stand on the hatch cover, a dark strip at their foot.
				const width = (2 * half) / across
				const split = 6 / width
				const tall = Math.round(stacks.reduce((n, s) => n + s.tiers, 0) / across)
				const cover = [f, f + 1.2, '#4b5257']
				b.block((a0 + a1) / 2, 0)
				b.box(a0, a1, half, f, f + 1.2 + tall * 2.6, tall ? stacks[Math.floor(across / 2)].colour : '#4b5257', { to: split, stripe: cover, role: 'bay' })
				stacks.forEach((s, j) => {
					const r0 = -half + j * width
					b.block((a0 + a1) / 2, r0 + width / 2)
					b.beside(a0, a1, r0 + 0.15, r0 + width - 0.15, f, f + 1.2 + s.tiers * 2.6, s.tiers ? s.colour : '#4b5257', { from: split, stripe: cover, cast: false })
				})
			}
		} else {
			const holds = clamp(Math.round((fore - aft) / 22), 2, 9)
			const span = (fore - aft) / holds
			const hatch = pick(id, 'hatch', PAINT.cargo.hatch)
			const cranes = L < 200 && seed(id, 'cranes') % 3 > 0
			const crane = pick(id, 'crane', PAINT.cargo.crane)
			const post = clamp(B * 0.45, 5, 14)
			b.m.sections = holds
			for (let i = 0; i < holds; i++) {
				const a0 = aft + i * span + span * 0.15
				b.block(a0 + span * 0.35, 0)
				b.box(a0, a0 + span * 0.7, 0.33 * B, f, f + clamp(B * 0.07, 0.8, 2.2), hatch, { role: 'hatch' })
				b.line([a0 + span * 0.12, -0.33 * B, f + clamp(B * 0.07, 0.8, 2.2) + 0.05, a0 + span * 0.12, 0.33 * B, f + clamp(B * 0.07, 0.8, 2.2) + 0.05], '#2a2f33', 0.12, { from: 25 / B, min: 0.4 })
				if (cranes && i % 2 === 1) {
					// A crane on the centreline between two holds, its jib stowed along the deck.
					const a = a0 - span * 0.15
					b.block(a, 0)
					b.box(a - 1, a + 1, 1, f, f + post, crane)
					b.line([a, 0, f + post * 0.85, a + span * 0.75, 0, f + post * 0.45], crane, clamp(B * 0.03, 0.4, 1), { from: 5 / post })
				}
			}
		}
		b.block(h - bow * 0.75, 0)
		const foremast = f + clamp(0.035 * L + 3, 4, 14)
		mast(b, h - bow * 0.75, f, foremast, B * 0.2, '#4a5056', clamp(0.004 * L, 0.2, 0.8))
		hazard(b, o, house.mastTop)
		lights(b, o, { top: [h - bow * 0.75, 0, foremast], side: house.wing, stern: [-h + 0.5, f + 1] })
	},
	// Tanker: the house aft and a low flat deck, with a pipe run down the middle, tank hatches beside it, a manifold
	// with its hose crane amidships and the divisions between the tanks.
	tanker(b, o) {
		const { L, B, h, f, bow } = o
		const house = houseAft(b, o, 5.5)
		const fore = h - bow * 0.9
		const aft = house.a1 + 2
		const tanks = clamp(Math.round((fore - aft) / 20), 3, 12)
		const span = (fore - aft) / tanks
		const mid = (aft + fore) / 2
		const ml = clamp(0.03 * L, 1.5, 6)
		const pipe = clamp(B * 0.04, 0.4, 1.6)
		const ph = clamp(B * 0.045, 0.5, 1.8)
		b.m.sections = tanks
		b.block((aft + mid - ml / 2) / 2, 0)
		b.box(aft, mid - ml / 2, pipe, f, f + ph, PALE, { role: 'pipe' })
		b.block((mid + ml / 2 + fore) / 2, 0)
		b.box(mid + ml / 2, fore, pipe, f, f + ph, PALE, { role: 'pipe' })
		b.block(mid, 0)
		b.box(mid - ml / 2, mid + ml / 2, 0.36 * B, f, f + clamp(0.06 * B, 0.8, 2.6), PALE, { role: 'manifold' })
		b.block(mid, -0.3 * B)
		const crane = f + clamp(0.3 * B, 3, 12)
		b.line([mid, -0.3 * B, f, mid, -0.3 * B, crane, mid + span * 0.5, -0.1 * B, crane - 1], '#e8c33a', clamp(B * 0.02, 0.25, 0.8), { from: 4 / (crane - f) })
		b.deck()
		for (let i = 1; i < tanks; i++) b.line([aft + i * span, -0.44 * B, f + 0.02, aft + i * span, 0.44 * B, f + 0.02], '#7c3a2c', 0.15, { from: 20 / B, min: 0.4 })
		for (let i = 0; i < tanks; i++) {
			const a = aft + (i + 0.5) * span
			if (Math.abs(a - mid) < ml) continue
			for (const side of [-1, 1]) {
				b.block(a, side * 0.27 * B)
				b.round(a, side * 0.27 * B, clamp(0.025 * B, 0.4, 1.2), clamp(0.025 * B, 0.4, 1.2), f, f + 0.8, PALE, { from: 3 / clamp(0.05 * B, 0.8, 2.4) })
			}
		}
		b.block(h - bow * 0.8, 0)
		const foremast = f + clamp(0.03 * L + 3, 4, 12)
		mast(b, h - bow * 0.8, f, foremast, B * 0.2, '#4a5056', clamp(0.004 * L, 0.2, 0.8))
		hazard(b, o, house.mastTop)
		lights(b, o, { top: [h - bow * 0.8, 0, foremast], side: house.wing, stern: [-h + 0.5, f + 1] })
	},
	// Passenger: white decks stacked along most of the length, glazed, lit at night. A sea-going ship is as tall as
	// its beam allows, terraced at the ends, with lifeboats along its sides and a funnel; a Douro river cruise ship is
	// long and low, two decks with a wheelhouse on the sun deck; a small tour boat has one cabin.
	passenger(b, o) {
		const { L, B, h, f, c, river } = o
		const storey = 2.8
		if (river || L < 35) {
			const levels = river ? 2 : 1
			const front = h - (river ? 0.13 : 0.26) * L
			const back = -h + (river ? 0.05 : 0.12) * L
			b.block((front + back) / 2, 0)
			for (let i = 0; i < levels; i++) {
				const z0 = f + i * 2.5
				b.box(back + i * 0.04 * L, front - i * 0.04 * L, 0.46 * B, z0, z0 + 2.5, c.house, { windows: [[z0 + 0.8, z0 + 1.9]], glow: true, top: i === levels - 1 ? '#c9cfd2' : c.house })
			}
			const deck = f + levels * 2.5
			const wa1 = front - (levels - 1) * 0.04 * L - 0.5
			b.box(wa1 - clamp(0.05 * L, 2, 4), wa1, 0.25 * B, deck, deck + 1.9, c.house, { windows: [[deck + 0.8, deck + 1.6]], taper: 0.3 })
			mast(b, wa1 - 1, deck + 1.9, deck + 3.4, B * 0.2, '#4a5056', 0.12)
			lights(b, o, { top: [wa1 - 1, 0, deck + 3.4], side: [wa1 - 1, 0.25 * B, deck + 1.2], stern: [-h + 0.3, f + 0.8] })
			return
		}
		const decks = clamp(Math.round(B / 2.9) - 1, 3, 14)
		const lower = Math.round(decks * 0.55)
		const middle = Math.round(decks * 0.3)
		const upper = decks - lower - middle
		const z1 = f + lower * storey
		const z2 = z1 + middle * storey
		const z3 = z2 + upper * storey
		const front = h - 0.18 * L
		b.block(0, 0)
		b.box(-h + 0.05 * L, front, 0.42 * B, f, z1, c.house, { windows: rows(f, lower, storey), glow: true })
		b.box(-h + 0.1 * L, front - 0.03 * L, 0.42 * B, z1, z2, c.house, { windows: rows(z1, middle, storey), glow: true })
		if (upper > 0) b.box(-h + 0.2 * L, front - 0.07 * L, 0.38 * B, z2, z3, c.house, { windows: rows(z2, upper, storey), glow: true, top: '#c9cfd2' })
		const fa = -h + 0.28 * L
		b.round(fa, 0, clamp(0.035 * L, 2, 10), clamp(0.09 * B, 1, 4), Math.max(z2, z3), Math.max(z2, z3) + clamp(0.2 * B, 3, 9), c.funnel, { stripe: [Math.max(z2, z3) + 1, Math.max(z2, z3) + 2.5, c.trim], top: '#2a2f33' })
		const boats = clamp(Math.round(L / 30), 2, 10)
		for (let i = 0; i < boats; i++) {
			const a = -h + 0.25 * L + ((i + 0.5) * (0.5 * L)) / boats
			for (const side of [-1, 1]) {
				b.block(a, side * 0.455 * B)
				b.beside(a - clamp(0.012 * L, 3, 6), a + clamp(0.012 * L, 3, 6), side * 0.43 * B, side * 0.48 * B, z1 - 4, z1 - 1.5, '#e8742a', { from: 1.2 / clamp(0.025 * B, 0.5, 2), cast: false })
			}
		}
		const bridge = front - 0.07 * L
		lights(b, o, { top: [bridge - 2, 0, Math.max(z2, z3) + 2], side: [bridge, 0.42 * B, z1], stern: [-h + 1, f + 1] })
	},
	// Fishing: the wheelhouse forward or amidships, a mast, and the gantry over the stern; with its gear out, the
	// warps run from the gantry into the water astern.
	fishing(b, o) {
		const { L, B, h, f, c, id, nav } = o
		const forward = seed(id, 'layout') % 5 < 3
		const wa1 = forward ? h - 0.24 * L : 0.12 * L
		const wa0 = wa1 - clamp(0.22 * L, 2.5, 9)
		b.block((wa0 + wa1) / 2, 0)
		b.box(wa0, wa1, 0.33 * B, f, f + 2.3, c.house, { windows: [[f + 1.3, f + 2.0]], top: '#dcdcd6' })
		let top = f + 2.3
		if (L > 22) {
			b.box(wa0 + 0.2 * (wa1 - wa0), wa1 - 0.1 * (wa1 - wa0), 0.25 * B, top, top + 2, c.house, { windows: [[top + 0.9, top + 1.7]], top: '#dcdcd6' })
			top += 2
		}
		const ma = (wa0 + wa1) / 2
		const tip = top + clamp(0.3 * L, 3, 10)
		mast(b, ma, top, tip, B * 0.35, '#4a5056', 0.2)
		const ga = -h + 0.07 * L
		const gh = f + clamp(0.22 * L, 2.5, 6)
		b.block(ga, 0)
		b.line([ga, -0.4 * B, f, ga, -0.4 * B, gh, ga, 0.4 * B, gh, ga, 0.4 * B, f], c.trim, clamp(0.02 * L, 0.2, 0.5), { from: 3 / (gh - f) })
		if (nav === 7) {
			for (const side of [-1, 1]) b.line([ga, side * 0.4 * B, gh, -h - 0.9 * L, side * 0.6 * B, 0], '#3a3f44', 0.08, { from: 1, outboard: true, min: 0.5 })
			// Engaged in fishing: green over white, all round, at the masthead.
			b.light(ma, 0, tip, GREEN_LIGHT)
			b.light(ma, 0, tip - 1.2, WHITE_LIGHT)
		}
		lights(b, o, { top: [ma, 0, tip - 2], side: [wa1 - 0.5, 0.33 * B, f + 1.5], stern: [-h + 0.2, f + 0.6], fishing: nav === 7 })
	},
	// Tug: short and wide, the wheelhouse tall and forward with glass all round, the afterdeck low and clear but for
	// the towing winch and the arch over it.
	tug(b, o) {
		const { L, B, h, f, c } = o
		const d0 = h - 0.52 * L
		const d1 = h - 0.2 * L
		b.block((d0 + d1) / 2, 0)
		b.box(d0, d1, 0.3 * B, f, f + 2.4, c.house, { top: '#dcdcd6' })
		b.box(h - 0.44 * L, h - 0.24 * L, 0.4 * B, f + 2.4, f + 4.8, c.house, { windows: [[f + 3.4, f + 4.5]], top: c.trim, taper: 0.25 })
		mast(b, h - 0.34 * L, f + 4.8, f + 8, B * 0.3, '#4a5056', 0.2)
		b.block(-h + 0.27 * L, 0)
		b.box(-h + 0.22 * L, -h + 0.32 * L, 0.18 * B, f, f + 1.2, '#4a4f54', { from: 3 / B })
		b.block(-h + 0.12 * L, 0)
		b.line([-h + 0.12 * L, -0.4 * B, f, -h + 0.12 * L, -0.4 * B, f + 1.8, -h + 0.12 * L, 0.4 * B, f + 1.8, -h + 0.12 * L, 0.4 * B, f], '#3a3f44', 0.2, { from: 6 / B })
		lights(b, o, { top: [h - 0.34 * L, 0, f + 8], side: [h - 0.3 * L, 0.4 * B, f + 3.4], stern: [-h + 0.3, f + 0.8] })
	},
	// Pilot, rescue and police launches: small and fast, the cabin with a raked windscreen, a radar mast on its roof.
	launch(b, o) {
		const { L, B, h, f, c } = o
		const a0 = -0.18 * L
		const a1 = h - 0.3 * L
		b.block((a0 + a1) / 2, 0)
		b.box(a0, a1, 0.35 * B, f, f + 2, c.house, { windows: [[f + 1.0, f + 1.8]], taper: 0.15 * (a1 - a0), top: c.house })
		mast(b, a0 + 0.3 * (a1 - a0), f + 2, f + 3.6, B * 0.3, '#3a3f44', 0.12)
		lights(b, o, { top: [a0 + 0.3 * (a1 - a0), 0, f + 3.6], side: [a1 - 0.5, 0.35 * B, f + 1.2], stern: [-h + 0.2, f + 0.6] })
	},
	// A port tender, a diving or anti-pollution boat: a work boat with its house forward and a small crane aft.
	harbour(b, o) {
		const { L, B, h, f, c } = o
		const a1 = h - 0.18 * L
		const a0 = h - 0.45 * L
		b.block((a0 + a1) / 2, 0)
		b.box(a0, a1, 0.32 * B, f, f + 2.3, c.house, { windows: [[f + 1.2, f + 2.0]], top: '#dcdcd6' })
		mast(b, (a0 + a1) / 2, f + 2.3, f + 5, B * 0.3, '#4a5056', 0.15)
		const ca = -h + 0.25 * L
		b.block(ca, 0)
		b.line([ca, 0, f, ca, 0, f + 2.5, ca - 0.15 * L, 0, f + 1.5], c.trim, 0.2, { from: 2 })
		lights(b, o, { top: [(a0 + a1) / 2, 0, f + 5], side: [a1 - 0.5, 0.32 * B, f + 1.2], stern: [-h + 0.2, f + 0.6] })
	},
	// Sailing: a slim hull, a low coachroof, the mast and its rigging. Under sail (or making way while saying
	// nothing of it) the mainsail and the jib are up; otherwise the mainsail lies furled on the boom under its cover.
	sailing(b, o) {
		const { L, B, h, f, c, id, nav, moving } = o
		const w = B / 2
		b.block(-0.05 * L, 0)
		b.box(-0.2 * L, 0.1 * L, 0.27 * B, f, f + 0.6, c.house, { taper: 0.04 * L, windows: [[f + 0.25, f + 0.45]] })
		const up = nav === 8 || ((nav === null || nav === 15) && moving)
		const side = seed(id, 'tack') % 2 ? 1 : -1
		const masts = L > 35 ? [0.22 * L, -0.12 * L] : [0.12 * L]
		masts.forEach((aM, n) => {
			const top = f + clamp(1.35 * L, 6, 42) * (n ? 0.75 : 1)
			const boom = Math.min(0.38 * L * (n ? 0.6 : 1), aM + h - 0.3)
			const low = f + clamp(0.12 * L, 1, 3)
			const swing = 14 * rad
			const end = [aM - boom * Math.cos(swing), side * Math.min(boom * Math.sin(swing), 0.9 * w)]
			b.block(aM, 0)
			b.line([aM, 0, f, aM, 0, top], '#5a6066', clamp(0.012 * L, 0.12, 0.5), { from: 2 / (top - f) })
			if (up) {
				b.flat([aM, 0, low, aM, 0, top * 0.97, end[0], end[1], low], '#fbfaf4', { from: 1 / (top - f) })
				if (!n) b.flat([aM + 0.02 * L, 0, top * 0.82, h - 0.04 * L, 0, f + 0.5, aM - 0.05 * L, side * 0.3 * w, f + 0.9], '#f3f1e8', { from: 1 / (top - f) })
			} else b.box(aM - boom, aM - 0.2, clamp(0.015 * L, 0.12, 0.4), low - 0.15, low + 0.25, c.trim, { from: 6 / L, cast: false })
			const tip = up ? end : [aM - boom, 0]
			b.line([aM, 0, low, tip[0], tip[1], low], '#5a6066', clamp(0.008 * L, 0.08, 0.3), { from: 6 / L })
			if (!n) {
				// The stays fore and aft and the shrouds to each side, once it is near enough to see them.
				const rig = { from: 12 / L, min: 0.4 }
				b.line([h - 0.03 * L, 0, f, aM, 0, top, -h + 0.05 * L, 0, f], '#6a7076', 0.03, rig)
				b.line([aM - 0.04 * L, -0.9 * w, f, aM, 0, top * 0.9, aM - 0.04 * L, 0.9 * w, f], '#6a7076', 0.03, rig)
			}
		})
		const top = f + clamp(1.35 * L, 6, 42)
		lights(b, o, { top: [masts[0], 0, o.moving ? top * 0.7 : top], side: [h - 0.2 * L, 0.8 * w, f + 0.4], stern: [-h + 0.1, f + 0.4], sail: up })
	},
	// Pleasure craft: a small white motor boat, its cabin with a raked windscreen, and on a larger one a flybridge.
	pleasure(b, o) {
		const { L, B, h, f, c } = o
		b.block(0, 0)
		b.box(-0.2 * L, 0.18 * L, 0.36 * B, f, f + 1.1, c.house, { taper: 0.1 * L, windows: [[f + 0.45, f + 1.0]] })
		if (L > 12) {
			b.box(-0.15 * L, 0.03 * L, 0.3 * B, f + 1.1, f + 1.9, c.house, { top: '#dcdcd6' })
			b.line([-0.12 * L, -0.28 * B, f + 1.9, -0.08 * L, 0, f + 3, -0.12 * L, 0.28 * B, f + 1.9], '#c9ced1', 0.08, { from: 2 })
		}
		lights(b, o, { top: [0.05 * L, 0, f + (L > 12 ? 3 : 1.8)], side: [h - 0.25 * L, 0.4 * B, f + 0.3], stern: [-h + 0.1, f + 0.5] })
	},
	// High-speed craft: a low sleek hull with a long low cabin, glazed along its sides, its front raked back.
	fast(b, o) {
		const { L, B, h, f, c } = o
		const a0 = -h + 0.12 * L
		const a1 = h - 0.28 * L
		b.block((a0 + a1) / 2, 0)
		b.box(a0, a1, 0.43 * B, f, f + 2.4, c.house, { taper: 0.06 * L, windows: [[f + 0.9, f + 2.0]], glow: true, top: '#c9cfd2' })
		let top = f + 2.4
		if (L > 25) {
			b.box(a1 - 0.06 * L - 5, a1 - 0.06 * L - 1.5, 0.2 * B, top, top + 1.6, c.house, { taper: 0.5, windows: [[top + 0.6, top + 1.4]] })
			top += 1.6
		}
		mast(b, a1 - 0.06 * L - 3, top, top + 2, B * 0.2, '#4a5056', 0.12)
		lights(b, o, { top: [a1 - 0.06 * L - 3, 0, top + 2], side: [a1, 0.43 * B, f + 1], stern: [-h + 0.2, f + 0.6] })
	},
	// Dredger: the house aft, the hopper amidships where the spoil lies, and a mast forward.
	dredger(b, o) {
		const { L, B, h, f, c, bow } = o
		const house = houseAft(b, o, 6)
		const a0 = house.a1 + 2
		const a1 = h - bow * 1.1
		b.block((a0 + a1) / 2, 0)
		b.box(a0, a1, 0.42 * B, f, f + clamp(0.08 * B, 0.8, 2), c.deck, { top: '#5d4b36', role: 'hopper' })
		b.block(h - bow * 0.7, 0)
		mast(b, h - bow * 0.7, f, f + clamp(0.1 * L, 4, 10), B * 0.2, '#4a5056', 0.25)
		lights(b, o, { top: [h - bow * 0.7, 0, f + clamp(0.1 * L, 4, 10)], side: house.wing, stern: [-h + 0.5, f + 1] })
	},
	// A naval ship, in grey: the superstructure amidships, a tapering mast on it.
	military(b, o) {
		const { L, B, h, f, c } = o
		const tall = clamp(0.07 * L, 2.5, 10)
		b.block(-0.05 * L, 0)
		b.box(-0.22 * L, 0.12 * L, 0.34 * B, f, f + tall, c.house, { taper: 0.03 * L, windows: [[f + tall - 1.4, f + tall - 0.6]] })
		b.box(-0.08 * L, 0.02 * L, 0.12 * B, f + tall, f + tall + clamp(0.08 * L, 2, 10), c.house, { narrow: 0.3, taper: 0.03 * L })
		const top = f + tall + clamp(0.08 * L, 2, 10)
		lights(b, o, { top: [-0.03 * L, 0, top], side: [0.1 * L, 0.34 * B, f + tall - 1], stern: [-h + 0.5, f + 1] })
	},
	// Anything else, and a vessel whose type is not known yet: a plain boat with a house a little aft of the middle,
	// a storey to every 6 m of beam, and a mast.
	other(b, o) {
		const { L, B, h, f, c } = o
		const floors = clamp(Math.round(B / 6), 1, 4)
		const top = f + floors * 2.6
		b.block(-0.13 * L, 0)
		b.box(-0.32 * L, 0.05 * L, 0.32 * B, f, top, c.house, { windows: rows(f, floors, 2.6), top: '#dcdcd6' })
		mast(b, -0.1 * L, top, top + clamp(0.15 * L, 2, 10), B * 0.3, '#4a5056', 0.15)
		lights(b, o, { top: [-0.1 * L, 0, top + clamp(0.15 * L, 2, 10)], side: [0.05 * L, 0.32 * B, f + 1.5], stern: [-h + 0.3, f + 0.6] })
	},
}

// Builds a vessel's model from what is known of it: { mmsi, type, nav, dim, draught, moving }. The model has the
// hull's size and where its middle lies from the reported position (`ahead`, `right`), its freeboard, its colour from
// far away, its height (and `body`, the height of its solid parts), its blocks of parts, the outlines that throw its
// shadow (`casters`) and its lights at night.
export function buildModel({ mmsi = '', type = null, nav = null, dim = null, draught = null, moving = false } = {}) {
	const kind = kindOf(type, nav)
	const size = hullOf(dim, kind)
	const L = size.len
	const B = size.beam
	const river = kind === 'passenger' && B <= 13.5 && L >= 45
	const k = river ? RIVER : KINDS[kind]
	const form = freeboardOf(k, L, draught)
	const id = String(mmsi)
	const paints = { ...PAINT.other, ...PAINT[kind], ...(kind === 'launch' ? LAUNCHES[type] : null) }
	const c = Object.fromEntries(Object.keys(paints).map((slot) => [slot, pick(id, slot, paints[slot])]))
	const b = new Build(L, B)
	const o = { L, B, h: L / 2, f: form.free, band: form.band, laden: form.laden, c, id, type, nav, moving, river }
	o.bow = hull(b, k, o)
	LAYOUTS[kind](b, o)
	if (nav === 1) {
		// At anchor: the chain runs from the bow down into the water ahead.
		b.deck()
		const reach = Math.max(3, form.free * 1.4)
		b.line([L / 2 - o.bow * 0.2, B * 0.12, form.free, L / 2 + reach, B * 0.1, 0], '#3a3f44', clamp(0.005 * L, 0.06, 0.6), { from: 3 / reach, outboard: true, min: 0.5 })
	}
	return Object.assign(b.m, { kind, ahead: size.ahead, right: size.right, known: size.known, free: form.free, band: form.band, laden: form.laden, colour: c.hull })
}
