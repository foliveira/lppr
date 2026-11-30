// The sun's elevation above the horizon in degrees, from the low-precision formulas of the Astronomical Almanac
// (good to about a hundredth of a degree, far finer than a dusk tint needs).
const rad = Math.PI / 180

export function sunElevation(date, lat, lon) {
	const d = date / 86400000 + 2440587.5 - 2451545.0
	const g = (357.529 + 0.98560028 * d) * rad
	const q = 280.459 + 0.98564736 * d
	const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad
	const e = (23.439 - 0.00000036 * d) * rad
	const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L))
	const dec = Math.asin(Math.sin(e) * Math.sin(L))
	const gmst = (18.697374558 + 24.06570982441908 * d) * 15 * rad
	const ha = gmst + lon * rad - ra
	return Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha)) / rad
}

// 0 in daylight, 1 once the sun is six degrees under the horizon, eased across civil twilight.
export function nightLevel(date, lat, lon) {
	const t = Math.min(1, Math.max(0, (2 - sunElevation(date, lat, lon)) / 8))
	return t * t * (3 - 2 * t)
}
