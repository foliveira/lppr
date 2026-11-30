// public/vehicles.js: telling the airport's vehicles from the aircraft in the feed.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { isGroundVehicle, vehicleKind, KINDS } from '../public/vehicles.js'

// As the feed sent them at Lisbon (LPPT), where the rule was first written: a vehicle with its callsign, one without, and aircraft on the ground and in the air.
const FM003 = { hex: '496c25', flight: 'FM003', reg: 'GND', type: 'GND', cat: 'C2', ground: true }
const NAMELESS = { hex: '496c28', flight: '', reg: 'GND', type: 'GND', cat: 'C2', ground: true }
const TAP = { hex: '4951d9', flight: 'TAP89WT', reg: 'CS-TNY', type: 'A320', cat: 'A3', ground: true }
const AFR = { hex: '39bdaa', flight: 'AFR11JR', reg: 'F-HPNK', type: 'BCS3', cat: 'A3', ground: false }

describe('isGroundVehicle', () => {
	test('takes the vehicles the feed sends, with or without a callsign', () => {
		assert.equal(isGroundVehicle(FM003), true)
		assert.equal(isGroundVehicle(NAMELESS), true)
	})

	test('leaves the aircraft alone', () => {
		assert.equal(isGroundVehicle(TAP), false)
		assert.equal(isGroundVehicle(AFR), false)
	})

	test('knows a vehicle by any one of its marks', () => {
		const bare = { hex: '496c30', flight: '', reg: '', type: '', cat: '', ground: true }
		assert.equal(isGroundVehicle({ ...bare, cat: 'C1' }), true)
		assert.equal(isGroundVehicle({ ...bare, cat: 'C2' }), true)
		assert.equal(isGroundVehicle({ ...bare, type: 'GND' }), true)
		assert.equal(isGroundVehicle({ ...bare, reg: 'GND' }), true)
		assert.equal(isGroundVehicle({ ...bare, flight: 'FM12' }), true)
		assert.equal(isGroundVehicle(bare), false)
	})

	test('an FM callsign alone does not make something in the air a vehicle', () => {
		assert.equal(isGroundVehicle({ ...AFR, flight: 'FM12' }), false)
		assert.equal(isGroundVehicle({ ...TAP, flight: 'FMX123' }), false)
	})
})

describe('vehicleKind', () => {
	test('is always the same for the same vehicle, and one of the kinds drawn', () => {
		for (const hex of ['496c25', '496c28', '496c29', '~1a2b3c']) {
			assert.equal(vehicleKind(hex), vehicleKind(hex))
			assert.ok(KINDS[vehicleKind(hex)], hex)
		}
	})

	test('gives each kind to some of the vehicles', () => {
		const seen = new Set()
		for (let n = 0; n < 60; n++) seen.add(vehicleKind((0x496c00 + n).toString(16)))
		assert.deepEqual([...seen].sort(), Object.keys(KINDS).sort())
	})

	test('an emergency vehicle is the operations car', () => {
		assert.equal(vehicleKind('496c25', 'C1'), 'ops')
	})
})
