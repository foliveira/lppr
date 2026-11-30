// src/ais.mjs: the area asked of aisstream.io, the reading of its messages into a table of vessels, how long that
// table holds them, and the one connection with its waits after a failure. The connection is a stand-in socket and
// time is mocked, so every count of connections below is exact.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { AIS_URL, AisFeed, BOX, MESSAGE_TYPES, expireVessels, foldMessage, listVessels, newTable, readMessage, replaceVessels, subscription } from '../src/ais.mjs'
import { ais, fakeSockets, leixoes, mockClock, refuseNetwork } from './helpers.mjs'

refuseNetwork()

const MINUTE = 60_000
const HOUR = 60 * MINUTE

// A table that has been given `messages`, all heard at time `at`.
function tableOf(messages, at = 0) {
	const table = newTable()
	for (const message of messages) foldMessage(table, message, at)
	return table
}
const only = (messages, at = 0) => listVessels(tableOf(messages, at), at)

describe('the area asked for', () => {
	test('holds the whole drawn map with about a kilometre to spare on each side, and not much more', async () => {
		const map = JSON.parse(await readFile(new URL('../public/data/airport.json', import.meta.url), 'utf8'))
		const { origin, metres, bounds } = map
		// y grows southwards on the map.
		const edges = {
			north: origin.lat - bounds.minY / metres.lat,
			south: origin.lat - bounds.maxY / metres.lat,
			west: origin.lon + bounds.minX / metres.lon,
			east: origin.lon + bounds.maxX / metres.lon,
		}
		const spare = {
			north: (BOX.north - edges.north) * metres.lat,
			south: (edges.south - BOX.south) * metres.lat,
			west: (edges.west - BOX.west) * metres.lon,
			east: (BOX.east - edges.east) * metres.lon,
		}
		for (const [side, m] of Object.entries(spare)) assert.ok(m >= 800 && m <= 1500, `${side}: ${Math.round(m)} m to spare`)
	})

	test('is what the subscription asks for, with the five message types and nothing else', () => {
		assert.deepEqual(subscription('test-key'), {
			APIKey: 'test-key',
			BoundingBoxes: [[[BOX.south, BOX.west], [BOX.north, BOX.east]]],
			FilterMessageTypes: ['PositionReport', 'StandardClassBPositionReport', 'ExtendedClassBPositionReport', 'ShipStaticData', 'StaticDataReport'],
		})
		assert.deepEqual(MESSAGE_TYPES, subscription('test-key').FilterMessageTypes)
	})
})

describe('reading the messages', () => {
	test('puts a position and the static data together, whichever arrives first', () => {
		assert.deepEqual(only([ais.position(), ais.statics()]), [leixoes(0)])
		assert.deepEqual(only([ais.statics(), ais.position()]), [leixoes(0)])
	})

	test('a vessel known only by its position has blanks where the static data would go', () => {
		const [v] = only([ais.position(263622000, {})])
		// aisstream.io's own name for it is used meanwhile.
		assert.deepEqual(v, { ...leixoes(0), callsign: '', type: null, dim: null, draught: null, dest: '', imo: null })
		const [nameless] = only([{ ...ais.position(), MetaData: { MMSI: 263622000 } }])
		assert.equal(nameless.name, '')
	})

	test('static data alone puts nothing on the map', () => {
		assert.deepEqual(only([ais.statics(), ais.partA(), ais.partB()]), [])
	})

	test('reads class B positions and both parts of their static reports, and the extended class B report', () => {
		const vessels = only([ais.classB(), ais.partA(), ais.partB(), ais.extendedB()])
		assert.deepEqual(vessels, [
			{ mmsi: '263000111', name: 'SEA BIRD', callsign: 'CSB1234', type: 37, lat: 41.145, lon: -8.68, sog: 6.2, cog: 270, heading: null, nav: null, dim: [8, 4, 2, 2], draught: null, dest: '', imo: null, seen: 0 },
			{ mmsi: '263000222', name: 'DOURO AZUL', callsign: '', type: 60, lat: 41.14, lon: -8.66, sog: 3, cog: 90.5, heading: 92, nav: null, dim: [20, 10, 4, 4], draught: null, dest: '', imo: null, seen: 0 },
		])
	})

	test('takes nothing from an extended class B report marked not valid', () => {
		assert.equal(readMessage(ais.extendedB(263000222, { Valid: false })), null)
		assert.deepEqual(only([ais.extendedB(263000222, { Valid: false })]), [])
	})

	test("reads a static report's part from its Valid flags, or from PartNumber when they are missing", () => {
		const partB = ais.partB()
		delete partB.Message.StaticDataReport.ReportA.Valid
		delete partB.Message.StaticDataReport.ReportB.Valid
		assert.deepEqual(readMessage(partB).about, { type: 37, callsign: 'CSB1234', dim: [8, 4, 2, 2] })
		const partA = ais.partA()
		delete partA.Message.StaticDataReport.ReportA.Valid
		delete partA.Message.StaticDataReport.ReportB.Valid
		assert.deepEqual(readMessage(partA).about, { name: 'SEA BIRD' })
	})

	test("turns AIS's not-available values into null", () => {
		const vessels = only([
			ais.position(263622000, { Sog: 102.3, Cog: 360, TrueHeading: 511, NavigationalStatus: 16 }),
			ais.statics(263622000, { ImoNumber: 0, CallSign: '@@@@@@@', Name: '@@@@@@@@@@@@@@@@@@@@', Type: 0, Dimension: { A: 0, B: 0, C: 0, D: 0 }, MaximumStaticDraught: 0, Destination: '@@@@@@@@@@@@@@@@@@@@' }),
		])
		const { sog, cog, heading, nav, imo, callsign, type, dim, draught, dest } = vessels[0]
		assert.deepEqual({ sog, cog, heading, nav, imo, callsign, type, dim, draught, dest }, { sog: null, cog: null, heading: null, nav: null, imo: null, callsign: '', type: null, dim: null, draught: null, dest: '' })
		// Name '@'s are blanks too, so the name aisstream.io gave stays.
		assert.equal(vessels[0].name, 'PORTUGS LEIXOES')
		for (const Sog of [102.4, 200, -1]) assert.equal(only([ais.position(263622000, { Sog })])[0].sog, null)
		for (const Cog of [360.5, -0.1]) assert.equal(only([ais.position(263622000, { Cog })])[0].cog, null)
		assert.equal(only([ais.position(263622000, { Sog: 102.2, Cog: 359.9, TrueHeading: 0, NavigationalStatus: 15 })])[0].sog, 102.2)
	})

	test('checks every field for its kind and range', () => {
		const odd = { NavigationalStatus: 2.5, Sog: '5', Cog: null, TrueHeading: NaN }
		const [v] = only([ais.position(263622000, odd), ais.statics(263622000, { ImoNumber: 123, CallSign: 42, Name: ['X'], Type: 120, Dimension: { A: 10, B: 600, C: 1, D: 1 }, MaximumStaticDraught: 30, Destination: { x: 1 } })])
		const { sog, cog, heading, nav, imo, callsign, type, dim, draught, dest } = v
		assert.deepEqual({ sog, cog, heading, nav, imo, callsign, type, dim, draught, dest }, { sog: null, cog: null, heading: null, nav: null, imo: null, callsign: '', type: null, dim: null, draught: null, dest: '' })
		assert.deepEqual(only([ais.extendedB(263000222, { Dimension: { A: 1, B: 1, C: 1 } })])[0].dim, null)
		assert.deepEqual(only([ais.extendedB(263000222, { Dimension: 'big' })])[0].dim, null)
	})

	test('trims names, takes out padding and control characters, and keeps them to AIS lengths', () => {
		const [v] = only([ais.position(), ais.statics(263622000, { Name: ' \u0007NAVIO‮  \tDO\nPORTO@@@', CallSign: 'CS\u0000XYZ@@@@@@', Destination: 'A VERY LONG DESTINATION NAME' })])
		assert.deepEqual([v.name, v.callsign, v.dest], ['NAVIO DO PORTO', 'CSXYZ', 'A VERY LONG DESTINAT'])
		const [long] = only([ais.position(), ais.statics(263622000, { Name: 'N'.repeat(100), CallSign: 'C'.repeat(100) })])
		assert.deepEqual([long.name.length, long.callsign.length], [20, 7])
	})

	test('ignores positions outside the area, allowing a little slack, and positions not available', () => {
		// The metadata's position is left out, as it would otherwise stand in for one of the wrong kind.
		const at = (Latitude, Longitude) => only([{ ...ais.position(263622000, { Latitude, Longitude }), MetaData: { MMSI: 263622000 } }]).length
		assert.equal(at(BOX.north + 0.004, BOX.east + 0.004), 1)
		assert.equal(at(BOX.south - 0.004, BOX.west - 0.004), 1)
		for (const [lat, lon] of [[BOX.north + 0.01, -8.7], [BOX.south - 0.01, -8.7], [41.2, BOX.west - 0.01], [41.2, BOX.east + 0.01], [91, 181], [91, -8.7], [41.2, 181], [0, 0], [38.7, -9.1], ['41.2', -8.7], [41.2, null], [NaN, -8.7], [Infinity, -8.7]]) {
			assert.equal(at(lat, lon), 0, `${lat}, ${lon}`)
		}
		// A position that is there but out of the area is not swapped for the metadata's.
		assert.equal(only([ais.position(263622000, { Latitude: 91, Longitude: 181 })]).length, 0)
		assert.equal(only([ais.position(263622000, { Valid: false })]).length, 0)
	})

	test('takes the MMSI from the message or its metadata, and only with nine digits', () => {
		const { UserID, ...body } = ais.position().Message.PositionReport
		assert.equal(only([{ ...ais.position(), Message: { PositionReport: body } }])[0].mmsi, '263622000')
		assert.equal(only([{ ...ais.position(), Message: { PositionReport: body }, MetaData: { MMSI_String: '263622000' } }])[0].mmsi, '263622000')
		for (const mmsi of [0, 12345678, 1_000_000_000, 263622000.5, -263622000, null, [263622000]]) {
			assert.equal(only([{ ...ais.position(mmsi), MetaData: { MMSI: mmsi } }]).length, 0, JSON.stringify(mmsi))
		}
		for (const mmsi of ['26362200', '2636220001', '26362200a', ' 263622000', '２63622000']) assert.equal(only([{ ...ais.position(0), MetaData: { MMSI_String: mmsi } }]).length, 0, mmsi)
	})

	test("reads the older metadata's lowercase position when the message has none", () => {
		const { Latitude, Longitude, ...body } = ais.position().Message.PositionReport
		const [v] = only([{ ...ais.position(), Message: { PositionReport: body } }])
		assert.deepEqual([v.lat, v.lon], [41.185, -8.7])
	})

	test('never throws, and changes nothing, on messages it cannot use', () => {
		const odd = [
			undefined,
			null,
			0,
			'PositionReport',
			[],
			{},
			{ MessageType: 'PositionReport' },
			{ MessageType: 'PositionReport', Message: null },
			{ MessageType: 'PositionReport', Message: 'x' },
			{ MessageType: 'PositionReport', Message: { PositionReport: [] } },
			{ MessageType: 'PositionReport', Message: { PositionReport: { UserID: 263622000 } } },
			{ MessageType: 'PositionReport', Message: { ShipStaticData: ais.statics().Message.ShipStaticData } },
			{ MessageType: 'SubscriptionConfirmation', Message: { CompressionEnabled: true } },
			{ MessageType: 'UnknownMessage', MetaData: { MMSI: 263622000, ShipName: 'X' }, Message: { UnknownMessage: {} } },
			{ MessageType: 'toString', Message: {} },
			{ MessageType: '__proto__', Message: {} },
			{ error: 'Api Key Is Not Valid' },
			{ ...ais.statics(), MetaData: 'x', Message: { ShipStaticData: { ...ais.statics().Message.ShipStaticData, UserID: 'x' } } },
			{ ...ais.statics(), Message: { ShipStaticData: { ...ais.statics().Message.ShipStaticData, Valid: false } }, MetaData: { MMSI: 263622000 } },
		]
		const table = newTable()
		for (const message of odd) assert.equal(foldMessage(table, message, 0), false, JSON.stringify(message))
		assert.deepEqual([table.positions.size, table.about.size], [0, 0])
	})

	test('says the map changed for a position heard (again), and for new facts about a vessel on it, but not otherwise', () => {
		const table = newTable()
		assert.equal(foldMessage(table, ais.statics(), 0), false) // not on the map yet
		assert.equal(foldMessage(table, ais.position(), 1000), true)
		assert.equal(foldMessage(table, ais.position(), 2000), true) // the same again: it was heard again
		assert.equal(foldMessage(table, ais.statics(), 3000), false) // nothing new
		assert.equal(foldMessage(table, ais.statics(263622000, { Destination: 'LISBOA' }), 4000), true)
		assert.equal(foldMessage(table, ais.statics(263622000, { Destination: 'LISBOA', Dimension: { A: 120, B: 20, C: 8, D: 10 } }), 5000), false)
	})

	test('keeps the navigational status from earlier when a report does not carry one', () => {
		const classB = { ...ais.classB(263622000), MetaData: { MMSI: 263622000 } }
		const [v] = only([ais.position(), classB])
		assert.deepEqual([v.nav, v.lat, v.sog], [5, 41.145, 6.2])
	})

	test("uses aisstream.io's name until the vessel sends its own, and never wipes a known value with a blank", () => {
		const table = newTable()
		foldMessage(table, ais.position(263622000), 0)
		assert.equal(listVessels(table, 0)[0].name, 'PORTUGS LEIXOES')
		foldMessage(table, ais.statics(263622000, { Name: 'REAL NAME' }), 0)
		foldMessage(table, ais.position(263622000), 0)
		assert.equal(listVessels(table, 0)[0].name, 'REAL NAME')
		foldMessage(table, ais.statics(263622000, { Name: '', Destination: '', Type: 0 }), 0)
		const [v] = listVessels(table, 0)
		assert.deepEqual([v.name, v.dest, v.type], ['REAL NAME', 'LEIXOES', 52])
	})
})

describe('holding the vessels', () => {
	test("gives each vessel's age in seconds from when it was heard here", () => {
		const table = tableOf([ais.position()], 1000)
		assert.equal(listVessels(table, 13_340)[0].seen, 12.3)
	})

	test('drops a position not heard for 15 minutes', () => {
		const table = tableOf([ais.position(), ais.classB()], 0)
		foldMessage(table, ais.classB(), 10 * MINUTE)
		assert.equal(expireVessels(table, 15 * MINUTE - 1), false)
		assert.equal(listVessels(table, 0).length, 2)
		assert.equal(expireVessels(table, 15 * MINUTE), true)
		assert.deepEqual(
			listVessels(table, 15 * MINUTE).map((v) => v.mmsi),
			['263000111'],
		)
	})

	test('remembers the static data for a day, so a vessel that comes back is known at once', () => {
		const table = tableOf([ais.position(), ais.statics()], 0)
		expireVessels(table, 20 * MINUTE)
		assert.equal(listVessels(table, 20 * MINUTE).length, 0)
		const bare = { ...ais.position(), MetaData: { MMSI: 263622000 } }
		foldMessage(table, bare, 23 * HOUR)
		assert.deepEqual(listVessels(table, 23 * HOUR), [leixoes(0)])
		// Heard again then, it is kept for another day from then; not heard for a day, it is forgotten.
		expireVessels(table, 46 * HOUR)
		foldMessage(table, bare, 46 * HOUR)
		assert.equal(listVessels(table, 46 * HOUR)[0].type, 52)
		expireVessels(table, 70 * HOUR)
		foldMessage(table, bare, 70 * HOUR)
		assert.deepEqual(listVessels(table, 70 * HOUR)[0], { ...leixoes(0), name: '', callsign: '', type: null, dim: null, draught: null, dest: '', imo: null })
	})

	test('holds at most 500 vessels, letting go of the one heard from longest ago', () => {
		const table = newTable()
		for (let i = 0; i < 501; i++) foldMessage(table, ais.position(263000000 + i), i)
		const vessels = listVessels(table, 501)
		assert.equal(vessels.length, 500)
		assert.equal(vessels[0].mmsi, '263000001')
		assert.equal(vessels.at(-1).mmsi, '263000500')
	})

	test('remembers static data for at most 2000 vessels', () => {
		const table = newTable()
		for (let i = 0; i < 2001; i++) foldMessage(table, ais.statics(263000000 + i), i)
		assert.equal(table.about.size, 2000)
		assert.equal(table.about.has('263000000'), false)
		assert.equal(table.about.has('263002000'), true)
	})

	test('pushed vessels take the place of every position held, keep their age, and add to what is known', () => {
		const table = tableOf([ais.classB(), ais.statics()], 0)
		const pushed = { ...leixoes(4), name: '', dest: '' }
		replaceVessels(table, [pushed], 10_000)
		assert.deepEqual(listVessels(table, 10_000), [leixoes(4)])
		assert.equal(expireVessels(table, 10_000 - 4000 + 15 * MINUTE), true)
	})
})

// A feed with a stand-in socket, whose waits have no randomness unless `random` is given.
function feed({ key = 'test-key', random = () => 0.5, onMessage, onDown } = {}) {
	const sockets = fakeSockets()
	return { ...sockets, feed: new AisFeed({ key, openSocket: sockets.openSocket, onMessage, onDown, random }) }
}

// Moves the clock on a second at a time until a new connection is made, and gives the seconds it took.
function secondsUntilConnected(t, opened) {
	const before = opened.length
	let seconds = 0
	while (opened.length === before && seconds < 3600) {
		t.mock.timers.tick(1000)
		seconds++
	}
	return seconds
}

describe('the connection', () => {
	test('is never made without a key', (t) => {
		mockClock(t)
		for (const key of ['', '   ', undefined, null, 42]) {
			const { opened, openSocket } = fakeSockets()
			const f = new AisFeed({ key, openSocket })
			f.want(true)
			t.mock.timers.tick(HOUR)
			assert.equal(opened.length, 0, JSON.stringify(key))
			assert.equal(f.enabled, false)
			assert.equal(f.wanted, false)
		}
	})

	test('is made only when vessels are wanted, and sends the subscription as soon as it opens', (t) => {
		mockClock(t)
		const { feed: f, opened, last } = feed({ key: ' test-key\n' })
		t.mock.timers.tick(MINUTE)
		assert.equal(opened.length, 0)
		f.want(true)
		f.want(true)
		assert.equal(opened.length, 1)
		assert.equal(last().url, AIS_URL)
		assert.equal(last().binaryType, 'arraybuffer')
		assert.deepEqual(last().sent, [])
		assert.equal(f.connected, false)
		last().open()
		assert.deepEqual(last().sent.map(JSON.parse), [subscription('test-key')])
		assert.equal(f.connected, true)
		t.mock.timers.tick(HOUR)
		assert.equal(opened.length, 1)
		assert.equal(last().sent.length, 1)
	})

	test('says it is down from a failed connection until one opens again, and not while the first is opening', (t) => {
		mockClock(t)
		const { feed: f, opened, last } = feed()
		assert.equal(f.down, false)
		f.want(true)
		assert.equal(f.down, false)
		last().open()
		assert.equal(f.down, false)
		last().drop()
		assert.equal(f.down, true)
		secondsUntilConnected(t, opened)
		assert.equal(f.down, true) // the retry is still opening
		last().open()
		assert.equal(f.down, false)
		// A close on purpose is no fault; a connection given up for not opening is.
		f.want(false)
		assert.equal(f.down, false)
		t.mock.timers.tick(MINUTE)
		f.want(true)
		t.mock.timers.tick(89_999)
		assert.equal(f.down, false)
		t.mock.timers.tick(1)
		assert.equal(f.down, true)
	})

	test('is closed when vessels are no longer wanted, and the close event that follows books no retry', (t) => {
		mockClock(t)
		const { feed: f, opened, last } = feed()
		f.want(true)
		last().open()
		f.want(false)
		assert.equal(last().closed, true)
		assert.equal(f.connected, false)
		last().drop(1000)
		t.mock.timers.tick(HOUR)
		assert.equal(opened.length, 1)
		f.want(true)
		assert.equal(opened.length, 2)

		// Closed while it was still connecting, too.
		f.want(false)
		assert.equal(last().closed, true)
		last().open()
		assert.deepEqual(last().sent, [])
		assert.equal(f.connected, false)
	})

	test('hands on each AIS message, from binary or text frames, and nothing else', (t) => {
		mockClock(t)
		const got = []
		const { feed: f, last } = feed({ onMessage: (message) => got.push(message.MessageType) })
		f.want(true)
		last().open()
		const text = JSON.stringify(ais.position())
		last().receive(new TextEncoder().encode(text).buffer)
		last().receive(new TextEncoder().encode(JSON.stringify(ais.statics())))
		last().receive(JSON.stringify(ais.classB()))
		for (const odd of [
			JSON.stringify({ MessageType: 'SubscriptionConfirmation', Message: { CompressionEnabled: true } }),
			JSON.stringify({ error: { message: 'not a string' } }),
			'not json',
			'',
			'null',
			'[1,2]',
			undefined,
			null,
			42,
			{ MessageType: 'PositionReport' },
			new Blob([text]),
			new TextEncoder().encode(text.padEnd(70_000)).buffer,
			text.padEnd(70_000),
			new Uint8Array([0xff, 0xfe, 0x00]),
		]) {
			last().receive(odd)
		}
		assert.deepEqual(got, ['PositionReport', 'ShipStaticData', 'StandardClassBPositionReport'])
	})

	test('after a failure waits about 5 s, twice as long after each failure in a row, but never more than 10 minutes', (t) => {
		mockClock(t)
		const { feed: f, opened, last } = feed()
		f.want(true)
		last().open()
		last().drop()
		t.mock.timers.tick(4999)
		assert.equal(opened.length, 1)
		t.mock.timers.tick(1)
		assert.equal(opened.length, 2)
		const waits = []
		for (let i = 0; i < 8; i++) {
			last().open()
			last().drop()
			waits.push(secondsUntilConnected(t, opened))
		}
		assert.deepEqual(waits, [10, 20, 40, 80, 160, 320, 600, 600])
		assert.equal(opened.length, 10)
	})

	test('starts the waits from 5 s again only after a connection has delivered vessels and stayed open a minute', (t) => {
		mockClock(t)
		const { feed: f, opened, last } = feed()
		f.want(true)
		last().fail()
		assert.equal(secondsUntilConnected(t, opened), 5)
		// A server that accepts, sends one vessel and closes is not a working connection, however often it does it.
		const waits = []
		for (let i = 0; i < 8; i++) {
			last().open()
			last().receive(JSON.stringify(ais.position()))
			last().drop()
			waits.push(secondsUntilConnected(t, opened))
		}
		assert.deepEqual(waits, [10, 20, 40, 80, 160, 320, 600, 600])
		// Nor is one confirmed and open a minute without a vessel, or one that delivers but closes within the minute.
		last().open()
		last().receive(JSON.stringify({ MessageType: 'SubscriptionConfirmation', Message: { CompressionEnabled: true } }))
		t.mock.timers.tick(MINUTE)
		last().drop()
		assert.equal(secondsUntilConnected(t, opened), 600)
		last().open()
		last().receive(JSON.stringify(ais.position()))
		t.mock.timers.tick(MINUTE - 1)
		last().drop()
		assert.equal(secondsUntilConnected(t, opened), 600)
		// Vessels and a minute open: that one worked.
		last().open()
		last().receive(JSON.stringify(ais.position()))
		t.mock.timers.tick(MINUTE)
		last().drop()
		assert.equal(secondsUntilConnected(t, opened), 5)
		last().drop()
		assert.equal(secondsUntilConnected(t, opened), 10)
		assert.equal(opened.length, 14)
	})

	test('counts a connection closed on purpose within a minute of being made as a failure', (t) => {
		mockClock(t)
		const { feed: f, opened, last } = feed()
		f.want(true)
		last().open()
		t.mock.timers.tick(MINUTE - 1)
		f.want(false)
		f.want(true)
		assert.equal(opened.length, 1)
		assert.equal(secondsUntilConnected(t, opened), 5)
		// Wanted and not wanted in quick turns: each new connection waits twice as long as the one before.
		const waits = []
		for (let i = 0; i < 4; i++) {
			f.want(false)
			f.want(true)
			waits.push(secondsUntilConnected(t, opened))
		}
		assert.deepEqual(waits, [10, 20, 40, 80])
		// Closed on purpose after a minute open, it is no failure, and the next connection is made at once.
		last().open()
		t.mock.timers.tick(MINUTE)
		f.want(false)
		f.want(true)
		assert.equal(opened.length, 7)
	})

	test('tells onDown when a connection fails, after the wait is set and before a retry is booked', (t) => {
		mockClock(t)
		let downs = 0
		let keep = true
		const { feed: f, opened, last } = feed({
			onDown: () => {
				downs++
				// As the Hub does: it says again whether a connection is wanted.
				f.want(keep)
			},
		})
		f.want(true)
		last().open()
		last().drop()
		assert.equal(downs, 1)
		// Still wanted, but the wait was set before onDown was called, so nothing connects until it is over.
		assert.equal(opened.length, 1)
		t.mock.timers.tick(4999)
		assert.equal(opened.length, 1)
		t.mock.timers.tick(1)
		assert.equal(opened.length, 2)
		// No longer wanted: no retry at all.
		keep = false
		last().fail()
		assert.equal(downs, 2)
		t.mock.timers.tick(HOUR)
		assert.equal(opened.length, 2)
		// A close on purpose is not a failure to tell about.
		f.want(true)
		f.want(false)
		assert.equal(downs, 2)
		assert.equal(opened.length, 3)
	})

	test('keeps each wait within a fifth of its length either way', (t) => {
		mockClock(t)
		const low = feed({ random: () => 0 })
		low.feed.want(true)
		low.last().drop()
		t.mock.timers.tick(3999)
		assert.equal(low.opened.length, 1)
		t.mock.timers.tick(1)
		assert.equal(low.opened.length, 2)

		const high = feed({ random: () => 0.9999 })
		high.feed.want(true)
		high.last().drop()
		t.mock.timers.tick(5999)
		assert.equal(high.opened.length, 1)
		t.mock.timers.tick(1)
		assert.equal(high.opened.length, 2)
		// The ceiling holds, randomness and all.
		for (let i = 0; i < 9; i++) {
			high.last().drop()
			secondsUntilConnected(t, high.opened)
		}
		high.last().drop()
		assert.equal(secondsUntilConnected(t, high.opened), 600)
	})

	test('does not connect again before the wait is over, however often it is wanted and not', (t) => {
		mockClock(t)
		const { feed: f, opened, last } = feed()
		f.want(true)
		last().drop()
		t.mock.timers.tick(1000)
		f.want(false)
		f.want(true)
		assert.equal(opened.length, 1)
		t.mock.timers.tick(3999)
		assert.equal(opened.length, 1)
		t.mock.timers.tick(1)
		assert.equal(opened.length, 2)
		// Not wanted when the wait ends: no connection at all.
		last().drop()
		f.want(false)
		t.mock.timers.tick(HOUR)
		assert.equal(opened.length, 2)
	})

	test('gives up on a connection that has not opened within 90 seconds', (t) => {
		mockClock(t)
		const { feed: f, opened, last } = feed()
		f.want(true)
		t.mock.timers.tick(89_999)
		assert.equal(last().closed, false)
		t.mock.timers.tick(1)
		assert.equal(last().closed, true)
		assert.equal(f.down, true)
		assert.equal(secondsUntilConnected(t, opened), 5)
	})

	test('waits for a connection that takes over half a minute to open, as aisstream.io has been seen to', (t) => {
		mockClock(t)
		const { feed: f, opened, last } = feed()
		f.want(true)
		t.mock.timers.tick(33_000)
		assert.equal(last().closed, false)
		last().open()
		assert.equal(f.connected, true)
		assert.deepEqual(last().sent.map(JSON.parse), [subscription('test-key')])
		t.mock.timers.tick(HOUR)
		assert.equal(opened.length, 1)
	})

	test('closes a connection that has delivered no vessel for 15 minutes, and counts it as a failure', (t) => {
		mockClock(t)
		const { feed: f, opened, last } = feed()
		f.want(true)
		last().open()
		t.mock.timers.tick(15 * MINUTE - 1)
		assert.equal(last().closed, false)
		t.mock.timers.tick(1)
		assert.equal(last().closed, true)
		assert.equal(f.connected, false)
		assert.equal(secondsUntilConnected(t, opened), 5)
		// Each vessel heard puts it off for another 15 minutes from then.
		last().open()
		t.mock.timers.tick(10 * MINUTE)
		last().receive(JSON.stringify(ais.position()))
		t.mock.timers.tick(15 * MINUTE - 1)
		assert.equal(last().closed, false)
		t.mock.timers.tick(1)
		assert.equal(last().closed, true)
		// That one had worked, so the waits start again from 5 s.
		assert.equal(secondsUntilConnected(t, opened), 5)
		// Where nothing is heard at all, a connection is made every 15 minutes at first, slowing to about every 25.
		const gaps = []
		for (let i = 0; i < 8; i++) {
			last().open()
			gaps.push(secondsUntilConnected(t, opened))
		}
		assert.deepEqual(gaps, [910, 920, 940, 980, 1060, 1220, 1500, 1500])
	})

	test('waits about 10 minutes after aisstream.io refuses the connection with an error', (t) => {
		mockClock(t)
		const { feed: f, opened, last } = feed()
		f.want(true)
		last().open()
		last().receive(JSON.stringify({ error: 'Api Key Is Not Valid' }))
		assert.equal(last().closed, true)
		assert.equal(f.connected, false)
		assert.equal(secondsUntilConnected(t, opened), 600)
		// Even after a connection that delivered vessels for a minute.
		last().open()
		last().receive(JSON.stringify(ais.position()))
		t.mock.timers.tick(MINUTE)
		last().receive(new TextEncoder().encode(JSON.stringify({ error: 'Api Key Is Not Valid' })))
		assert.equal(secondsUntilConnected(t, opened), 600)
		// An error of another kind is ignored.
		last().open()
		last().receive(JSON.stringify({ error: { message: 'x' } }))
		assert.equal(last().closed, false)
		// With the randomness, the wait is between 8 and 10 minutes.
		const low = feed({ random: () => 0 })
		low.feed.want(true)
		low.last().open()
		low.last().receive(JSON.stringify({ error: 'Api Key Is Not Valid' }))
		assert.equal(secondsUntilConnected(t, low.opened), 480)
	})

	test('never throws, whatever the socket or the server does', (t) => {
		mockClock(t)
		// A socket that cannot be made at all, as in a runtime without WebSocket.
		let tries = 0
		const broken = new AisFeed({
			key: 'test-key',
			random: () => 0.5,
			openSocket: () => {
				tries++
				throw new ReferenceError('WebSocket is not defined')
			},
		})
		broken.want(true)
		assert.equal(tries, 1)
		t.mock.timers.tick(5000)
		assert.equal(tries, 2)
		broken.want(false)

		// One whose send throws when it opens.
		const { feed: f, opened, last } = feed({
			onMessage: () => {
				throw new Error('a bug downstream')
			},
		})
		f.want(true)
		last().send = () => {
			throw new Error('not open after all')
		}
		last().open()
		assert.equal(f.connected, false)
		assert.equal(last().closed, true)
		t.mock.timers.tick(5000)
		assert.equal(opened.length, 2)
		// An error, and a close before it ever opened, then events on a socket already let go of.
		last().fail()
		last().open()
		last().receive(JSON.stringify(ais.position()))
		last().drop()
		t.mock.timers.tick(10_000)
		assert.equal(opened.length, 3)
		// A message that the receiver chokes on.
		last().open()
		last().receive(JSON.stringify(ais.position()))
		assert.equal(f.connected, true)
		// A socket whose close throws.
		last().close = () => {
			throw new Error('already closed')
		}
		f.want(false)
		assert.equal(f.connected, false)
	})
})
