// The airport's own vehicles. Some of the cars and buses that drive about the apron carry a transponder too, so they
// come in with the aircraft. They are told apart here, kept out of the aircraft list and drawn as vehicles.

// What marks a vehicle in the feed:
// - ADS-B's emitter categories C1 (emergency vehicle) and C2 (service vehicle) are vehicles on the surface.
// - Those seen at Lisbon, where this was first written, send 'GND' as their registration and type.
// - Their callsigns there are FM and a number (FM003). No airline has a two-letter callsign, so on the ground that
//   is enough on its own. Porto's vehicles have not been watched in the feed yet: any that send none of these
//   marks would still be taken for aircraft.
export function isGroundVehicle(a) {
	if (a.cat === 'C1' || a.cat === 'C2') return true
	if (a.type === 'GND' || a.reg === 'GND') return true
	return a.ground === true && /^FM\d+$/.test(a.flight || '')
}

// The kinds drawn, with their size in metres (length, width, height):
// - an apron bus, long and low with glass all round, which takes people between the terminal and the aircraft;
// - an operations car in yellow with a light bar, which leads aircraft and checks the airfield;
// - a small tractor of the kind that tows the baggage carts.
export const KINDS = {
	'apron-bus': { len: 13.5, wid: 3, tall: 3.1, colour: '#f2f3f0', stripe: '#2f6db5' },
	ops: { len: 4.6, wid: 1.9, tall: 1.6, colour: '#f2c230', beacon: true },
	tug: { len: 3, wid: 1.5, tall: 1.9, colour: '#e9e7e1', beacon: true },
}

// Which kind a vehicle is drawn as. The feed does not say, so it is chosen from its address: the same vehicle is
// always the same kind, for every visitor. An emergency vehicle is always the operations car.
export function vehicleKind(hex, cat = '') {
	if (cat === 'C1') return 'ops'
	let n = 0
	for (const ch of hex) n = (n * 31 + ch.charCodeAt(0)) >>> 0
	return ['apron-bus', 'ops', 'tug'][n % 3]
}
