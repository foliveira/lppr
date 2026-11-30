// Aircraft drawings: small models built from each type's real wingspan and length, painted in a simple version of
// the operator's colours.
import { TILT, VIEWER, SUN } from './iso.js'

// ICAO type designator: [wingspan m, length m, kind]
const N = 'narrow'
const W = 'wide'
const Q = 'quad'
const R = 'rear'
const P = 'prop'
const L = 'light'
const H = 'heli'
const TYPES = {
	A318: [34.1, 31.4, N], A319: [35.8, 33.8, N], A320: [35.8, 37.6, N], A321: [35.8, 44.5, N],
	A19N: [35.8, 33.8, N], A20N: [35.8, 37.6, N], A21N: [35.8, 44.5, N],
	A306: [44.8, 54.1, W], A310: [43.9, 46.7, W],
	A332: [60.3, 58.8, W], A333: [60.3, 63.7, W], A338: [64, 58.8, W], A339: [64, 63.7, W],
	A342: [60.3, 59.4, Q], A343: [60.3, 63.7, Q], A345: [63.5, 67.9, Q], A346: [63.5, 75.4, Q],
	A359: [64.8, 66.8, W], A35K: [64.8, 73.8, W], A388: [79.8, 72.7, Q],
	B733: [28.9, 33.4, N], B734: [28.9, 36.4, N], B735: [28.9, 31, N], B736: [34.3, 31.2, N],
	B737: [35.8, 33.6, N], B738: [35.8, 39.5, N], B739: [35.8, 42.1, N],
	B37M: [35.9, 35.6, N], B38M: [35.9, 39.5, N], B39M: [35.9, 42.2, N], B3XM: [35.9, 43.8, N],
	B752: [38, 47.3, N], B753: [38, 54.4, N],
	B762: [47.6, 48.5, W], B763: [47.6, 54.9, W], B764: [51.9, 61.4, W],
	B772: [60.9, 63.7, W], B77L: [64.8, 63.7, W], B77W: [64.8, 73.9, W],
	B788: [60.1, 56.7, W], B789: [60.1, 62.8, W], B78X: [60.1, 68.3, W],
	B744: [64.4, 70.7, Q], B748: [68.4, 76.3, Q], MD11: [51.7, 61.6, W],
	BCS1: [35.1, 35, N], BCS3: [35.1, 38.7, N],
	E170: [26, 29.9, N], E75L: [28.7, 31.7, N], E75S: [26, 31.7, N], E190: [28.7, 36.2, N], E195: [28.7, 38.7, N],
	E290: [33.7, 36.2, N], E295: [35.1, 41.5, N], SU95: [27.8, 29.9, N], KC39: [35, 35.2, N],
	CRJ2: [21.2, 26.8, R], CRJ7: [23.2, 32.5, R], CRJ9: [24.9, 36.2, R], CRJX: [26.2, 39.1, R],
	E135: [20, 26.3, R], E145: [20, 29.9, R], F100: [28.1, 35.5, R], F70: [28.1, 30.9, R],
	AT43: [24.6, 22.7, P], AT45: [24.6, 22.7, P], AT72: [27.1, 27.2, P], AT75: [27.1, 27.2, P], AT76: [27.1, 27.2, P],
	DH8D: [28.4, 32.8, P], DH8C: [27.4, 25.7, P], SF34: [21.4, 19.7, P], C295: [25.8, 24.5, P], C130: [40.4, 29.8, P],
	C30J: [40.4, 29.8, P], A400: [42.4, 45.1, P], BE20: [16.6, 13.3, P], B350: [17.7, 14.2, P], P180: [14, 14.4, P],
	F900: [19.3, 20.2, R], FA7X: [26.2, 23.4, R], FA8X: [26.3, 24.5, R], F2TH: [19.3, 20.2, R], FA50: [18.9, 18.5, R],
	GLF4: [23.7, 26.9, R], GLF5: [28.5, 29.4, R], GLF6: [30.4, 30.4, R], GL5T: [28.7, 29.5, R], GL7T: [31.7, 33.9, R],
	GLEX: [28.7, 30.3, R], CL30: [19.5, 20.9, R], CL35: [21, 20.9, R], CL60: [19.6, 20.9, R],
	C25A: [14.3, 14.4, R], C25B: [16.3, 15.6, R], C25C: [15.5, 16.3, R], C510: [13.2, 12.4, R], C525: [14.3, 13, R],
	C560: [16.5, 14.9, R], C56X: [17.2, 16, R], C680: [19.2, 19.4, R], C68A: [22, 19, R], C700: [21, 22.3, R],
	E50P: [12.3, 12.8, R], E55P: [15.9, 15.6, R], E545: [20.3, 20.7, R], E550: [20.3, 20.7, R],
	LJ35: [12, 14.8, R], LJ45: [14.6, 17.7, R], LJ60: [13.4, 17.9, R], H25B: [15.7, 15.6, R], PC24: [17, 16.8, R],
	PC12: [16.3, 14.4, L], C172: [11, 8.3, L], C152: [10.2, 7.3, L], C182: [11, 8.8, L], C208: [15.9, 11.5, L],
	P28A: [10.7, 7.3, L], DA40: [11.9, 8.1, L], DA42: [13.4, 8.6, L], SR20: [11.7, 7.9, L], SR22: [11.7, 7.9, L],
	TBM7: [12.7, 10.7, L], TBM8: [12.7, 10.7, L], TBM9: [12.8, 10.7, L],
	EC35: [10.2, 10.2, H], EC45: [11, 11, H], A139: [13.8, 13.8, H], A109: [11, 11.4, H], AS50: [10.7, 10.9, H],
	AS65: [11.9, 11.6, H], EH10: [18.6, 19.5, H], R44: [10.1, 9, H], H60: [16.4, 15.3, H], B06: [10.2, 9.5, H],
}
// When the type is unknown, the ADS-B emitter category still says roughly how big the aircraft is.
const BY_CATEGORY = { A1: [11, 8.5, L], A2: [16, 15, R], A3: [35.8, 37.6, N], A4: [38, 47.3, N], A5: [60.3, 63.7, W], A6: [14, 15, R], A7: [11, 11, H] }

export function dimensions(type, category) {
	const [span, length, kind] = TYPES[type] || BY_CATEGORY[category] || BY_CATEGORY.A3
	return { span, length, kind }
}

// Callsign prefix: [name, fuselage, tail, engines]
const WHITE = '#fbfbf8'
const AIRLINES = {
	TAP: ['TAP Air Portugal', WHITE, '#d7262e', '#3f9c4b'],
	PGA: ['Portugália (TAP Express)', WHITE, '#d7262e', '#3f9c4b'],
	RYR: ['Ryanair', WHITE, '#1b3a8c', '#1b3a8c'],
	RUK: ['Ryanair UK', WHITE, '#1b3a8c', '#1b3a8c'],
	MAY: ['Malta Air', WHITE, '#1b3a8c', '#1b3a8c'],
	EZY: ['easyJet', WHITE, '#f26a1b', '#f26a1b'],
	EJU: ['easyJet Europe', WHITE, '#f26a1b', '#f26a1b'],
	EZS: ['easyJet Switzerland', WHITE, '#f26a1b', '#f26a1b'],
	VLG: ['Vueling', WHITE, '#f5c400', '#8a8f96'],
	IBE: ['Iberia', WHITE, '#c8102e', '#f2b705'],
	IBS: ['Iberia Express', WHITE, '#c8102e', '#f2b705'],
	ANE: ['Air Nostrum', WHITE, '#c8102e', '#f2b705'],
	AEA: ['Air Europa', WHITE, '#1f5fae', '#d7262e'],
	DLH: ['Lufthansa', WHITE, '#0b1f4d', WHITE],
	EWG: ['Eurowings', WHITE, '#8c1d5a', '#56b6e4'],
	SWR: ['Swiss', WHITE, '#d7262e', WHITE],
	EDW: ['Edelweiss', WHITE, '#d7262e', WHITE],
	AUA: ['Austrian', WHITE, '#d7262e', '#d7262e'],
	BEL: ['Brussels Airlines', WHITE, '#1b2a6b', '#d7262e'],
	AFR: ['Air France', WHITE, '#1b2a6b', WHITE],
	TVF: ['Transavia France', WHITE, '#2fb457', '#2fb457'],
	TRA: ['Transavia', WHITE, '#2fb457', '#2fb457'],
	KLM: ['KLM', '#3aa0de', '#3aa0de', '#e9eef2'],
	BAW: ['British Airways', WHITE, '#1b2a6b', '#1b2a6b'],
	SHT: ['British Airways', WHITE, '#1b2a6b', '#1b2a6b'],
	EXS: ['Jet2', WHITE, '#d7262e', '#d7262e'],
	TOM: ['TUI Airways', '#8fd0ec', '#8fd0ec', '#d7262e'],
	EIN: ['Aer Lingus', WHITE, '#0d7a6f', '#0d7a6f'],
	WZZ: ['Wizz Air', WHITE, '#c6168d', '#c6168d'],
	WMT: ['Wizz Air Malta', WHITE, '#c6168d', '#c6168d'],
	WUK: ['Wizz Air UK', WHITE, '#c6168d', '#c6168d'],
	VOE: ['Volotea', WHITE, '#d7262e', '#8a8f96'],
	NOZ: ['Norwegian', WHITE, '#d7262e', '#d7262e'],
	NSZ: ['Norwegian', WHITE, '#d7262e', '#d7262e'],
	SAS: ['SAS', '#e6e6e2', '#1b2a6b', '#e2572b'],
	FIN: ['Finnair', WHITE, WHITE, '#1b2a6b'],
	LOT: ['LOT Polish Airlines', WHITE, '#1b2a6b', WHITE],
	THY: ['Turkish Airlines', WHITE, '#c8102e', WHITE],
	PGT: ['Pegasus', WHITE, '#f5a800', '#f5a800'],
	AEE: ['Aegean', WHITE, '#1b2a6b', WHITE],
	ITY: ['ITA Airways', '#1e4fa8', '#1e4fa8', WHITE],
	LGL: ['Luxair', WHITE, '#4fb3d9', WHITE],
	UAE: ['Emirates', WHITE, '#c8102e', WHITE],
	QTR: ['Qatar Airways', '#e9e6e3', '#6b1238', '#e9e6e3'],
	ETD: ['Etihad', '#efe6d2', '#b8975a', '#efe6d2'],
	RAM: ['Royal Air Maroc', WHITE, '#c8102e', '#1c7a3e'],
	TAR: ['Tunisair', WHITE, '#c8102e', WHITE],
	DAH: ['Air Algérie', WHITE, '#c8102e', WHITE],
	MSR: ['EgyptAir', WHITE, '#1b2a6b', WHITE],
	ELY: ['El Al', WHITE, '#1e4fa8', WHITE],
	DTA: ['TAAG Angola', WHITE, '#c8102e', '#e8892b'],
	LAM: ['LAM Mozambique', WHITE, '#c8102e', WHITE],
	TCV: ['Cabo Verde Airlines', WHITE, '#1e4fa8', WHITE],
	STP: ['STP Airways', WHITE, '#2fb457', WHITE],
	EWL: ['EuroAtlantic', WHITE, '#1b2a6b', WHITE],
	MMZ: ['EuroAtlantic', WHITE, '#1b2a6b', WHITE],
	HFY: ['Hi Fly', WHITE, '#1b2a6b', WHITE],
	HFM: ['Hi Fly Malta', WHITE, '#1b2a6b', WHITE],
	RZO: ['Azores Airlines', WHITE, '#1f6fb5', '#1f6fb5'],
	SAT: ['SATA Air Açores', WHITE, '#1f6fb5', '#1f6fb5'],
	AZU: ['Azul', WHITE, '#1e4fa8', '#1e4fa8'],
	TAM: ['LATAM', WHITE, '#2a2f8f', '#e4185b'],
	UAL: ['United', WHITE, '#1b3a8c', '#8a8f96'],
	DAL: ['Delta', WHITE, '#1b2a6b', '#c8102e'],
	AAL: ['American', '#dfe2e4', '#1e4fa8', '#dfe2e4'],
	ACA: ['Air Canada', WHITE, '#1a1a1a', '#1a1a1a'],
	TSC: ['Air Transat', WHITE, '#1e4fa8', '#1e4fa8'],
	CSN: ['China Southern', WHITE, '#3aa0de', WHITE],
	BCS: ['DHL (European Air Transport)', '#f7cf2b', '#f7cf2b', '#c8102e'],
	DHK: ['DHL', '#f7cf2b', '#f7cf2b', '#c8102e'],
	DHL: ['DHL', '#f7cf2b', '#f7cf2b', '#c8102e'],
	FDX: ['FedEx', WHITE, '#4d148c', '#4d148c'],
	UPS: ['UPS', WHITE, '#4a2c14', '#4a2c14'],
	SWT: ['Swiftair', WHITE, '#1e4fa8', WHITE],
	NJE: ['NetJets Europe', WHITE, '#1a1a1a', WHITE],
	VJT: ['VistaJet', '#c9ccce', '#b1232a', '#c9ccce'],
	AFP: ['Portuguese Air Force', '#8b9399', '#8b9399', '#6f777d'],
}
const PRIVATE = ['', '#f3f1ec', '#59626d', '#c9ccd0']
const MILITARY = ['Military', '#8b9399', '#7c858b', '#6f777d']

export function livery(callsign, category) {
	const [name, body, tail, engine] = AIRLINES[(callsign || '').slice(0, 3)] || (category === 'mil' ? MILITARY : PRIVATE)
	return { name, body, tail, engine }
}

// ---- models ----
// Each type is a small model in metres: x across (positive to the right wing), y along (the nose towards negative y),
// z up from the ground. Flat parts (wings, stabilisers, the rotor) are Path2Ds drawn through a transform at their
// height; the parts that stand up (fuselage, engines, fin, propellers) are outlines projected point by point each
// frame. Outlines go clockwise seen from above with y pointing down, as the buildings' rings do, so the outside of an
// edge is on its left and its outward normal is (dy, -dx).

// Screen pixels up per metre of height, per pixel of the aircraft's scale: like the buildings, a little less
// exaggerated.
export const PLANE_LIFT = Math.sqrt(1 - TILT * TILT) * 1.2

// High wings over the fuselage: the turboprop airliners and transports, and the high-wing Cessnas.
const HIGH_WING = new Set(['AT43', 'AT45', 'AT72', 'AT75', 'AT76', 'DH8C', 'DH8D', 'C295', 'C130', 'C30J', 'A400', 'C172', 'C152', 'C182', 'C208'])
// Stabiliser on top of the fin: the turboprops that have one, and the rear-engined jets except these.
const T_TAIL_PROPS = new Set(['AT43', 'AT45', 'AT72', 'AT75', 'AT76', 'DH8C', 'DH8D', 'A400', 'BE20', 'B350', 'P180'])
const LOW_TAIL_JETS = new Set(['FA7X', 'FA8X', 'F900', 'F2TH', 'FA50', 'C25A', 'C25B', 'C25C', 'C510', 'C525', 'C560', 'C56X', 'C680', 'H25B'])
// Height of the top of the fin above the ground, where the share of the span below is too far off.
const TAIL_HEIGHT = { A388: 24.1, A345: 17.1, A346: 17.2, B744: 19.4, B748: 19.4, B736: 12.6, B737: 12.6, B738: 12.5, B739: 12.5, B37M: 12.3, B38M: 12.3, B39M: 12.3, B3XM: 12.3 }
const TAIL_SHARE = { narrow: 0.33, wide: 0.28, quad: 0.29, rear: 0.29, prop: 0.29, light: 0.25 }

const models = new Map()

// The fuselage's outline: a rounded nose, straight sides, and a cone narrowing to the tail. `k` narrows it across and
// `back` moves the nose's tip back, for the copies above and below the widest one that round the tube off.
function fuselage(r, nose, cone, tail, k, back) {
	const right = []
	for (let a = 0; a <= 90; a += 18) right.push([r * k * Math.sin((a * Math.PI) / 180), nose + back + (2.6 * r - back) * (1 - Math.cos((a * Math.PI) / 180))])
	right.push([r * k, cone], [r * k * 0.7, cone + (tail - cone) * 0.55], [r * k * 0.22, tail])
	const pts = right.flat()
	for (let i = right.length - 1; i >= 1; i--) pts.push(-right[i][0], right[i][1])
	return pts
}

// A rounded box seen from above (an engine), clockwise.
function pod(x, y, w, len) {
	const h = w / 2
	const e = w * 0.3
	return [x - h + e, y, x + h - e, y, x + h, y + e, x + h, y + len - e, x + h - e, y + len, x - h + e, y + len, x - h, y + len - e, x - h, y + e]
}

function addPoly(path, pts) {
	path.moveTo(pts[0], pts[1])
	for (let i = 2; i < pts.length; i += 2) path.lineTo(pts[i], pts[i + 1])
	path.closePath()
}

function mirror(path, points) {
	for (const side of [1, -1]) {
		path.moveTo(points[0][0] * side, points[0][1])
		for (let i = 1; i < points.length; i++) path.lineTo(points[i][0] * side, points[i][1])
		path.closePath()
	}
}

export function modelFor(type, category) {
	const { span, length, kind } = dimensions(type, category)
	const key = TYPES[type] ? type : `${category}`
	if (models.has(key)) return models.get(key)
	const half = span / 2
	const nose = -length / 2
	const tail = length / 2
	const m = { kind, span, length, outline: new Path2D(), wings: new Path2D(), stab: new Path2D(), engines: [], props: [], fin: null, rotor: null }
	models.set(key, m)

	if (kind === H) {
		// A cabin, a tail boom with a small fin and stabiliser, and the rotor on its mast above.
		const r = length * 0.14
		const cy = -length * 0.12
		const cabin = (k, back) => {
			const pts = []
			for (let a = 0; a < 360; a += 15) pts.push(Math.sin((a * Math.PI) / 180) * r * k, cy - Math.cos((a * Math.PI) / 180) * (r * 1.7 - back))
			return pts
		}
		const z0 = 0.5
		m.body = { low: cabin(0.75, r * 0.3), mid: cabin(1, 0), roof: cabin(0.7, r * 0.4), z0, zc: z0 + r * 0.9, z1: z0 + r * 1.8 }
		const boom = r * 0.22
		const zb = z0 + r * 1.1
		m.engines.push({ pts: [-boom, 0, boom, 0, boom * 0.7, tail, -boom * 0.7, tail], z0: zb - boom, z1: zb + boom, rear: false })
		m.stab.rect(-r * 0.9, length * 0.4, r * 1.8, r * 0.35)
		m.stabZ = zb
		m.fin = [length * 0.4, zb, tail, zb + r * 0.2, tail, zb + r * 1.1, length * 0.44, zb + r * 1.1]
		m.rotor = { y: cy, z: m.body.z1 + 0.5, r: span / 2 }
		addPoly(m.outline, m.body.mid)
		m.outline.rect(-boom, 0, boom * 2, tail)
		return m
	}

	// Fuselage half-width, as a share of length, differs most between the families. The tube's bottom stands about
	// its own half-width off the ground on the jets, lower on the turboprops, higher on the light aircraft.
	const r = length * (kind === W || kind === Q ? 0.046 : kind === L ? 0.062 : kind === P ? 0.05 : 0.052)
	const cone = tail - length * 0.2
	const z0 = r * (kind === L ? 1.2 : kind === P ? 0.5 : kind === R ? 0.6 : 0.9)
	m.body = { low: fuselage(r, nose, cone, tail, 0.72, r * 0.6), mid: fuselage(r, nose, cone, tail, 1, 0), roof: fuselage(r, nose, cone, tail, 0.72, r * 0.8), z0, zc: z0 + r, z1: z0 + 2 * r }
	m.windows = { y: nose + r * 1.25, z: z0 + r * 1.55, rx: r * 0.55, ry: r * 0.3 }

	const straight = kind === P || kind === L
	const sweep = straight ? 0.04 : kind === R ? 0.42 : 0.5
	const rootChord = length * (straight ? 0.11 : kind === W || kind === Q ? 0.2 : 0.17)
	const tipChord = length * (straight ? 0.06 : 0.04)
	const wingY = straight ? nose + length * (kind === L ? 0.26 : 0.4) : kind === R ? -length * 0.02 : -length * 0.1
	m.high = HIGH_WING.has(type)
	m.wingZ = m.high ? m.body.z1 + r * 0.1 : z0 + r * 0.3
	mirror(m.wings, [
		[r * 0.7, wingY],
		[half, wingY + sweep * half],
		[half, wingY + sweep * half + tipChord],
		[r * 0.7, wingY + rootChord],
	])
	m.tip = { y: wingY + sweep * half + tipChord / 2, z: m.wingZ }

	// The fin stands on the top of the tail cone and sweeps back to the height of the tail.
	const top = TAIL_HEIGHT[type] || span * TAIL_SHARE[kind]
	const finRoot = length * (straight ? 0.22 : 0.2)
	const finFront = tail - finRoot - length * 0.02
	const finTip = finFront + (top - m.body.z1) * (straight ? 0.5 : 0.8)
	const finTipChord = finRoot * (straight ? 0.55 : 0.45)
	m.fin = [finFront, m.body.z1 - r * 0.15, tail - length * 0.01, m.body.z1 - r * 0.15, Math.min(tail + length * 0.02, finTip + finTipChord), top, finTip, top]

	// Horizontal stabiliser: on top of the fin on T-tails, low on the tail cone otherwise.
	m.tTail = kind === R ? !LOW_TAIL_JETS.has(type) : T_TAIL_PROPS.has(type)
	const stabHalf = half * (kind === L ? 0.36 : 0.37)
	const stabChord = length * 0.075
	const stabY = m.tTail ? finTip + finTipChord - stabChord * 0.85 : tail - length * 0.13
	const stabSweep = straight ? 0.1 : 0.55
	mirror(m.stab, [
		[m.tTail ? 0 : r * 0.2, stabY],
		[stabHalf, stabY + stabSweep * stabHalf],
		[stabHalf, stabY + stabSweep * stabHalf + length * 0.035],
		[m.tTail ? 0 : r * 0.2, stabY + stabChord],
	])
	m.stabZ = m.tTail ? top : m.body.zc

	// Engines: slung under the wing, on the sides of the tail, or turboprop nacelles on the wing; a light aircraft's
	// propeller turns at its nose.
	const leading = (x) => wingY + sweep * x
	const slung = (at, w, len) => {
		for (const side of [1, -1]) {
			const x = side * half * at
			const z1 = m.wingZ - r * 0.05
			m.engines.push({ pts: pod(x, leading(half * at) - len * 0.62, w, len), z0: Math.max(0.3, z1 - w), z1, rear: false })
		}
	}
	if (kind === N) slung(0.34, length * 0.055, length * 0.115)
	else if (kind === W) slung(0.34, length * 0.052, length * 0.1)
	else if (kind === Q) {
		slung(0.3, length * 0.04, length * 0.085)
		slung(0.58, length * 0.04, length * 0.085)
	} else if (kind === R) {
		const w = length * 0.05
		const len = length * 0.14
		for (const side of [1, -1]) m.engines.push({ pts: pod(side * (r + w * 0.55), tail - length * 0.34, w, len), z0: m.body.zc - w * 0.3, z1: m.body.zc + w * 0.7, rear: true })
	} else if (kind === P) {
		const w = length * 0.05
		const len = length * 0.15
		for (const side of [1, -1]) {
			const x = side * half * 0.32
			const y = wingY - len * 0.55
			// Under a high wing the nacelle hangs below it; on a low wing it sits on top.
			const z0 = m.high ? m.wingZ - w * 1.1 : m.wingZ - w * 0.2
			m.engines.push({ pts: pod(x, y, w, len), z0, z1: z0 + w * 1.1, rear: false })
			m.props.push({ x, y: y - length * 0.005, z: z0 + w * 0.55, r: span * 0.075 })
		}
	} else if (kind === L) m.props.push({ x: 0, y: nose - length * 0.01, z: m.body.zc, r: span * 0.085 })

	// Landing gear, [x, y, height it reaches up to]: a nose leg, and main legs under the wings, or in the fairings on
	// the fuselage's sides of the high-wing turboprops.
	const mainX = m.high && kind === P ? r * 1.15 : Math.max(r * 1.5, span * (kind === W || kind === Q ? 0.09 : 0.105))
	const mainZ = m.high ? z0 + r * 0.4 : m.wingZ
	m.gear = [
		[0, nose + length * (kind === N || kind === W || kind === Q ? 0.12 : 0.1), z0],
		[mainX, wingY + rootChord * 0.65, mainZ],
		[-mainX, wingY + rootChord * 0.65, mainZ],
	]
	m.wheel = Math.min(0.55, length * 0.035)

	m.outline.addPath(m.wings)
	m.outline.addPath(m.stab)
	for (const e of m.engines) addPoly(m.outline, e.pts)
	addPoly(m.outline, m.body.mid)
	return m
}

// ---- drawing ----

// A colour mixed towards a dark blue-grey, for shaded sides and for the night.
function mix(hex, amount) {
	const n = parseInt(hex.slice(1), 16)
	const ch = (v, to) => Math.round(v + (to - v) * amount)
	return `rgb(${ch(n >> 16, 28)} ${ch((n >> 8) & 255, 36)} ${ch(n & 255, 52)})`
}
const WING = '#d5d8da'
const OUTLINE = 'rgb(34 48 58 / 0.5)'
// Every colour an aircraft is painted in, from its livery and how dark the night is, made once for each.
const palettes = new Map()
function palette(colours, dim) {
	const key = `${colours.body}${colours.tail}${colours.engine}${Math.round(dim * 50)}`
	let p = palettes.get(key)
	if (!p) {
		const shade = (hex, k) => mix(hex, Math.min(1, k + Math.round(dim * 50) / 50 * 0.35 * (1 - k)))
		p = {
			wing: shade(WING, 0),
			roof: shade(colours.body, 0),
			upper: [shade(colours.body, 0.05), shade(colours.body, 0.18)],
			lower: [shade(colours.body, 0.26), shade(colours.body, 0.4)],
			engine: shade(colours.engine, 0),
			nacelle: [shade(colours.engine, 0.12), shade(colours.engine, 0.32)],
			fin: [shade(colours.tail, 0), shade(colours.tail, 0.2)],
			strut: shade('#5d656c', 0),
			wheel: shade('#2f353b', 0),
		}
		palettes.set(key, p)
	}
	return p
}

// Draws one aircraft. `at` is where its wheels are on screen and how it is turned and scaled: { x, y, s } with `s`
// pixels per metre, and the 2x2 matrix { a, b, c, d } from model metres to screen pixels (iso view, heading and
// scale together); `cos` and `sin` are of its heading. `dim` darkens it for the night; `lights` adds the navigation
// lights ('beacon' with the beacon lit), and `gear` the landing gear.
export function drawModel(ctx, m, colours, at, dpr, dim, time, lights, gear) {
	const { a, b, c, d, s } = at
	const up = PLANE_LIFT * s
	const X = (x, y) => at.x + a * x + c * y
	const Y = (x, y, z) => at.y + b * x + d * y - z * up
	const paint = palette(colours, dim)
	const flat = (z) => ctx.setTransform(dpr * a, dpr * b, dpr * c, dpr * d, dpr * at.x, dpr * (at.y - z * up))
	const screen = () => ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
	ctx.lineJoin = 'round'
	// Which way an outline edge with outward normal (nx, ny) in the model faces, on the ground: 0 away from the
	// viewer, 1 towards the viewer and the light, 2 towards the viewer in shade.
	const facing = (nx, ny) => {
		const wx = at.cos * nx - at.sin * ny
		const wy = at.sin * nx + at.cos * ny
		return wx * VIEWER[0] + wy * VIEWER[1] <= 0 ? 0 : wx * SUN[0] + wy * SUN[1] > 0 ? 1 : 2
	}
	// The sides between an outline at z0 and one at z1 (same number of points): the edges facing the viewer, lit or
	// in shade (`fills`, two colours).
	const sides = (lo, z0, hi, z1, fills) => {
		const n = lo.length
		for (const want of [1, 2]) {
			ctx.beginPath()
			let any = false
			for (let i = 0; i < n; i += 2) {
				const j = (i + 2) % n
				if (facing(lo[j + 1] - lo[i + 1], lo[i] - lo[j]) !== want) continue
				ctx.moveTo(X(lo[i], lo[i + 1]), Y(lo[i], lo[i + 1], z0))
				ctx.lineTo(X(lo[j], lo[j + 1]), Y(lo[j], lo[j + 1], z0))
				ctx.lineTo(X(hi[j], hi[j + 1]), Y(hi[j], hi[j + 1], z1))
				ctx.lineTo(X(hi[i], hi[i + 1]), Y(hi[i], hi[i + 1], z1))
				any = true
			}
			if (!any) continue
			ctx.fillStyle = fills[want - 1]
			ctx.fill()
		}
	}
	const top = (pts, z, fill, edge = OUTLINE) => {
		ctx.beginPath()
		ctx.moveTo(X(pts[0], pts[1]), Y(pts[0], pts[1], z))
		for (let i = 2; i < pts.length; i += 2) ctx.lineTo(X(pts[i], pts[i + 1]), Y(pts[i], pts[i + 1], z))
		ctx.closePath()
		if (edge) {
			ctx.strokeStyle = edge
			ctx.lineWidth = 1
			ctx.stroke()
		}
		ctx.fillStyle = fill
		ctx.fill()
	}
	const flatPart = (path, z, fill) => {
		flat(z)
		ctx.strokeStyle = OUTLINE
		ctx.lineWidth = 1 / s
		ctx.stroke(path)
		ctx.fillStyle = fill
		ctx.fill(path)
		screen()
	}
	const engine = (e) => {
		sides(e.pts, e.z0, e.pts, e.z1, paint.nacelle)
		top(e.pts, e.z1, paint.engine)
	}
	// The near one of a pair is the one further down the screen.
	const near = (e) => b * e.pts[0] + d * e.pts[1]
	const rear = m.engines.filter((e) => e.rear).sort((p, q) => near(p) - near(q))
	const wingEngines = m.engines.filter((e) => !e.rear)
	const body = m.body

	if (gear && m.gear) {
		// The legs and wheels, under everything else.
		ctx.strokeStyle = paint.strut
		ctx.fillStyle = paint.wheel
		ctx.lineWidth = Math.max(1, m.wheel * 0.5 * s)
		for (const [x, y, z] of m.gear) {
			ctx.beginPath()
			ctx.moveTo(X(x, y), Y(x, y, m.wheel))
			ctx.lineTo(X(x, y), Y(x, y, z))
			ctx.stroke()
			ctx.beginPath()
			ctx.arc(X(x, y), Y(x, y, m.wheel), m.wheel * s, 0, Math.PI * 2)
			ctx.fill()
		}
	}

	if (rear.length) engine(rear[0]) // the far one, which the fuselage hides in part
	if (!m.high) {
		for (const e of wingEngines) if (m.kind !== 'prop') engine(e)
		flatPart(m.wings, m.wingZ, paint.wing)
		for (const e of wingEngines) if (m.kind === 'prop') engine(e)
	}
	if (!m.tTail) flatPart(m.stab, m.stabZ, paint.wing)

	// The fuselage: below its widest in shade, above it in the livery's colour, then the roof.
	sides(body.low, body.z0, body.mid, body.zc, paint.lower)
	sides(body.mid, body.zc, body.roof, body.z1, paint.upper)
	top(body.roof, body.z1, paint.roof, null)
	if (m.windows) {
		flat(m.windows.z)
		ctx.fillStyle = '#39424d'
		ctx.beginPath()
		ctx.ellipse(0, m.windows.y, m.windows.rx, m.windows.ry, 0, Math.PI, 0)
		ctx.fill()
		screen()
	}

	if (m.high) {
		for (const e of wingEngines) engine(e)
		flatPart(m.wings, m.wingZ, paint.wing)
	}
	for (const p of m.props) {
		// The propeller's disc, standing across the direction of flight.
		ctx.beginPath()
		for (let k = 0; k < 12; k++) {
			const t = (k / 12) * Math.PI * 2
			const x = p.x + Math.cos(t) * p.r
			const z = p.z + Math.sin(t) * p.r
			if (k) ctx.lineTo(X(x, p.y), Y(x, p.y, z))
			else ctx.moveTo(X(x, p.y), Y(x, p.y, z))
		}
		ctx.closePath()
		ctx.fillStyle = 'rgb(60 70 80 / 0.22)'
		ctx.fill()
	}

	// The fin, in the middle plane, in the tail's colour on the side that is seen. Edge on it is still a few pixels
	// wide.
	const f = m.fin
	const side = facing(1, 0) || facing(-1, 0) || 1
	ctx.beginPath()
	ctx.moveTo(X(0, f[0]), Y(0, f[0], f[1]))
	for (let i = 2; i < f.length; i += 2) ctx.lineTo(X(0, f[i]), Y(0, f[i], f[i + 1]))
	ctx.closePath()
	const fin = paint.fin[side - 1]
	const thick = Math.max(1.6, 0.5 * s)
	ctx.strokeStyle = OUTLINE
	ctx.lineWidth = thick + 1.2
	ctx.stroke()
	ctx.strokeStyle = fin
	ctx.lineWidth = thick
	ctx.stroke()
	ctx.fillStyle = fin
	ctx.fill()
	if (m.tTail) flatPart(m.stab, m.stabZ, paint.wing)
	if (rear.length) engine(rear[1])

	if (m.rotor) {
		const { y, z, r } = m.rotor
		flat(z)
		ctx.fillStyle = 'rgb(60 70 80 / 0.14)'
		ctx.beginPath()
		ctx.arc(0, y, r, 0, Math.PI * 2)
		ctx.fill()
		ctx.translate(0, y)
		ctx.rotate((time / 90) % (Math.PI * 2))
		ctx.fillStyle = 'rgb(40 48 56 / 0.6)'
		ctx.fillRect(-r, -0.12, r * 2, 0.24)
		ctx.fillRect(-0.12, -r, 0.24, r * 2)
		screen()
	}

	if (lights && m.tip) {
		// Navigation lights at the wingtips, red on the left and green on the right, and a beacon on the roof that
		// flashes while the aircraft moves.
		const r = 1.6 + s * 0.15
		ctx.globalAlpha = dim
		for (const [x, colour] of [
			[-m.span / 2, '#ff4a3a'],
			[m.span / 2, '#4dff88'],
		]) {
			ctx.fillStyle = colour
			ctx.beginPath()
			ctx.arc(X(x, m.tip.y), Y(x, m.tip.y, m.tip.z), r, 0, Math.PI * 2)
			ctx.fill()
		}
		if (lights === 'beacon') {
			ctx.fillStyle = '#ff6a5a'
			ctx.beginPath()
			ctx.arc(X(0, 0), Y(0, 0, body.z1), r * 1.6, 0, Math.PI * 2)
			ctx.fill()
		}
		ctx.globalAlpha = 1
	}
}
