// Listens to aisstream.io for a few minutes and says what it heard, to find out whether its stations reach Porto.
// It opens one connection, as the site does, and closes it at the end.
//
// Run: AISSTREAM_KEY=... node scripts/ais-probe.mjs [minutes] [--wide]
//
// Eight minutes is the default: a ship at its berth reports its position every 3 minutes and its name and size every
// 6, so that is long enough to hear each of them. `--wide` asks for the coast from Aveiro to Viana do Castelo
// instead of the map's own area, which shows how far away the nearest station that hears anything is.
import { AIS_URL, BOX, MESSAGE_TYPES, readMessage, subscription } from '../src/ais.mjs'

const key = process.env.AISSTREAM_KEY
if (!key) {
	console.error('Set AISSTREAM_KEY first. The key is free, from aisstream.io.')
	process.exit(1)
}
const wide = process.argv.includes('--wide')
const minutes = Number(process.argv.slice(2).find((a) => /^\d+(\.\d+)?$/.test(a))) || 8
const box = wide ? { south: 40.6, west: -9.3, north: 41.75, east: -8.5 } : BOX
const LEIXOES = { lat: 41.185, lon: -8.7 }
const km = (lat, lon) => Math.hypot((lat - LEIXOES.lat) * 111.06, (lon - LEIXOES.lon) * 83.82)
const inMap = (lat, lon) => lat >= BOX.south && lat <= BOX.north && lon >= BOX.west && lon <= BOX.east

const kinds = {}
const ships = new Map()
let frames = 0
let read = 0
let confirmed = false

const ws = new WebSocket(AIS_URL)
ws.binaryType = 'arraybuffer'
ws.onopen = () => {
	ws.send(JSON.stringify({ ...subscription(key), BoundingBoxes: [[[box.south, box.west], [box.north, box.east]]] }))
	console.log(`Connected. Listening for ${minutes} minutes to ${wide ? 'the coast from Aveiro to Viana do Castelo' : "the map's area"}.`)
}
ws.onmessage = (event) => {
	let message
	try {
		message = JSON.parse(typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data))
	} catch {
		return
	}
	if (typeof message.error === 'string') return console.log(`aisstream.io refused: ${message.error.replaceAll(key, '(the key)')}`)
	if (message.MessageType === 'SubscriptionConfirmation') {
		confirmed = true
		return console.log(`Subscription accepted${message.Message?.CompressionEnabled ? ', compressed' : ''}.`)
	}
	if (!MESSAGE_TYPES.includes(message.MessageType)) return
	frames++
	kinds[message.MessageType] = (kinds[message.MessageType] || 0) + 1
	// What the site's own reader makes of it. Outside the map's area it takes no position, so with --wide only the
	// count of messages it could read at all means anything.
	const heard = readMessage(message)
	if (heard) read++
	const body = message.Message?.[message.MessageType] || {}
	const meta = message.MetaData || {}
	const mmsi = String(body.UserID ?? meta.MMSI ?? '?')
	const ship = ships.get(mmsi) || { name: '', lat: null, lon: null, positions: 0, about: false }
	ship.name = heard?.about?.name || heard?.alias || ship.name
	if (heard?.about) ship.about = true
	if (message.MessageType.endsWith('PositionReport')) {
		ship.lat = body.Latitude ?? meta.Latitude ?? meta.latitude
		ship.lon = body.Longitude ?? meta.Longitude ?? meta.longitude
		ship.positions++
	}
	ships.set(mmsi, ship)
}
ws.onerror = () => console.log('The connection failed.')
ws.onclose = (event) => {
	console.log(`Connection closed (${event.code}).`)
	report()
	process.exit(0)
}
setTimeout(() => ws.close(), minutes * 60000)
process.on('SIGINT', () => ws.close())

function report() {
	const placed = [...ships.entries()].filter(([, s]) => typeof s.lat === 'number' && typeof s.lon === 'number')
	const onMap = placed.filter(([, s]) => inMap(s.lat, s.lon))
	console.log(`\n${frames} messages from ${ships.size} vessels. The site's reader took ${read} of them.`)
	for (const [kind, n] of Object.entries(kinds)) console.log(`  ${kind}: ${n}`)
	console.log(`${placed.length} vessels with a position, ${onMap.length} of them in the map's area.`)
	for (const [mmsi, s] of placed.sort((a, b) => km(a[1].lat, a[1].lon) - km(b[1].lat, b[1].lon))) {
		const where = `${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}`
		console.log(`  ${mmsi}  ${(s.name || '(no name yet)').padEnd(20)}  ${where}  ${km(s.lat, s.lon).toFixed(1).padStart(5)} km from Leixões  ${s.positions} positions${s.about ? '' : ', no details yet'}`)
	}
	if (!confirmed) console.log('The subscription was never accepted: check the key, and that no more than three connections are open with it.')
	else if (!frames) console.log(wide ? 'Nothing was heard on this whole stretch of coast: no station of aisstream.io reaches it.' : "Nothing was heard in the map's area. Try --wide to see whether any station is near.")
}
