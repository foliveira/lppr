// scripts/dem.mjs: the PNG decoder for terrain tiles, and the elevations read from them. The PNGs are built here
// with node:zlib, so every byte is known.
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { crc32, deflateSync } from 'node:zlib'
import { decodePng, mosaic, tiles } from '../scripts/dem.mjs'

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function chunk(type, data = Buffer.alloc(0)) {
	const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
	const out = Buffer.alloc(body.length + 8)
	out.writeUInt32BE(data.length, 0)
	body.copy(out, 4)
	out.writeUInt32BE(crc32(body), body.length + 4)
	return out
}

// The filters as the PNG specification defines them: each byte is stored as its difference from a prediction made
// from its left (a), upper (b) and upper-left (c) neighbours.
function paeth(a, b, c) {
	const p = a + b - c
	const pa = Math.abs(p - a)
	const pb = Math.abs(p - b)
	const pc = Math.abs(p - c)
	if (pa <= pb && pa <= pc) return a
	if (pb <= pc) return b
	return c
}
const predict = [() => 0, (a) => a, (a, b) => b, (a, b) => Math.floor((a + b) / 2), paeth]

function filterRow(type, pixels, y, stride, bpp) {
	// A filter type the specification does not have stores the bytes as they are, for the decoder to refuse.
	const guess = predict[type] || predict[0]
	const out = Buffer.alloc(stride)
	for (let i = 0; i < stride; i++) {
		const a = i >= bpp ? pixels[y * stride + i - bpp] : 0
		const b = y > 0 ? pixels[(y - 1) * stride + i] : 0
		const c = y > 0 && i >= bpp ? pixels[(y - 1) * stride + i - bpp] : 0
		out[i] = (pixels[y * stride + i] - guess(a, b, c)) & 255
	}
	return out
}

// A PNG of `pixels` (width * height * channels bytes). `filter` is a filter type or a function of the row.
// `idatParts` splits the image data over that many IDAT chunks; `before` and `after` are chunks put around them.
function png({ width, height, channels = 3, pixels, filter = 0, depth = 8, colour = channels === 3 ? 2 : 6, interlace = 0, idatParts = 1, before = [], after = [] }) {
	const ihdr = Buffer.alloc(13)
	ihdr.writeUInt32BE(width, 0)
	ihdr.writeUInt32BE(height, 4)
	ihdr.set([depth, colour, 0, 0, interlace], 8)
	const stride = width * channels
	const rows = []
	for (let y = 0; y < height; y++) {
		const type = typeof filter === 'function' ? filter(y) : filter
		rows.push(Buffer.from([type]), filterRow(type, pixels, y, stride, channels))
	}
	const zipped = deflateSync(Buffer.concat(rows))
	const size = Math.ceil(zipped.length / idatParts)
	const idat = []
	for (let at = 0; at < zipped.length; at += size) idat.push(chunk('IDAT', zipped.subarray(at, at + size)))
	return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), ...before, ...idat, ...after, chunk('IEND')])
}

// Pseudo-random bytes from a fixed seed, so a failure can be reproduced.
function noise(length, seed = 1) {
	const out = new Uint8Array(length)
	let s = seed
	for (let i = 0; i < length; i++) {
		s ^= s << 13
		s ^= s >>> 17
		s ^= s << 5
		out[i] = s & 255
	}
	return out
}

describe('decodePng', () => {
	const width = 13
	const height = 7

	for (const channels of [3, 4]) {
		for (const filter of [0, 1, 2, 3, 4]) {
			test(`reads 8-bit ${channels === 3 ? 'RGB' : 'RGBA'} with filter type ${filter}`, () => {
				const pixels = noise(width * height * channels, 7 + filter + channels)
				// A decoder that skipped the filter would read the stored differences; make sure they are not the pixels.
				if (filter) assert.notDeepEqual(filterRow(filter, pixels, 3, width * channels, channels), Buffer.from(pixels.subarray(3 * width * channels, 4 * width * channels)))
				const image = decodePng(png({ width, height, channels, pixels, filter }))
				assert.deepEqual({ ...image, data: Buffer.from(image.data) }, { width, height, channels, data: Buffer.from(pixels) })
			})
		}
	}

	test('reads a different filter on each row, image data split over several IDAT chunks, and chunks it can skip', () => {
		const pixels = noise(width * height * 4, 99)
		const text = chunk('tEXt', Buffer.from('Comment\0made in a test'))
		const palette = chunk('PLTE', Buffer.from([0, 0, 0, 255, 255, 255]))
		const image = decodePng(png({ width, height, channels: 4, pixels, filter: (y) => (y * 3) % 5, idatParts: 4, before: [text, palette], after: [chunk('zzZz', Buffer.from('x'))] }))
		assert.deepEqual(Buffer.from(image.data), Buffer.from(pixels))
	})

	test('reads a smooth image, where the filters predict exactly', () => {
		const pixels = new Uint8Array(width * height * 3).map((_, i) => (i % (width * 3)) + Math.floor(i / (width * 3)) * 2)
		for (const filter of [1, 2, 3, 4]) assert.deepEqual(Buffer.from(decodePng(png({ width, height, pixels, filter })).data), Buffer.from(pixels))
	})

	const good = () => png({ width: 4, height: 3, pixels: noise(36) })

	test('refuses a file without the PNG signature', () => {
		const buf = good()
		buf[1] = 81 // 'Q'
		assert.throws(() => decodePng(buf), { message: 'not a PNG file' })
		assert.throws(() => decodePng(SIGNATURE.subarray(0, 7)), { message: 'not a PNG file' })
		assert.throws(() => decodePng(Buffer.alloc(0)), { message: 'not a PNG file' })
	})

	test('refuses a chunk whose CRC does not match', () => {
		const header = good()
		header[8 + 8 + 2] ^= 1 // inside IHDR's data
		assert.throws(() => decodePng(header), { message: 'PNG chunk IHDR fails its CRC' })
		const data = good()
		data[8 + 25 + 8] ^= 1 // the first byte of IDAT's data
		assert.throws(() => decodePng(data), { message: 'PNG chunk IDAT fails its CRC' })
		const sum = good()
		sum[8 + 21] ^= 1 // IHDR's CRC itself
		assert.throws(() => decodePng(sum), { message: 'PNG chunk IHDR fails its CRC' })
	})

	test('refuses a file cut short', () => {
		const buf = good()
		assert.throws(() => decodePng(buf.subarray(0, buf.length - 12)), { message: 'PNG ends before its IEND chunk' })
		// Enough left for IDAT's length and type, not for its data.
		assert.throws(() => decodePng(buf.subarray(0, 8 + 25 + 17)), { message: 'PNG chunk IDAT runs past the end of the file' })
	})

	for (const [what, options] of [
		['16-bit', { depth: 16 }],
		['palette', { colour: 3 }],
		['greyscale', { colour: 0 }],
		['greyscale with alpha', { colour: 4 }],
		['interlaced', { interlace: 1 }],
	]) {
		test(`refuses ${what} images`, () => {
			assert.throws(() => decodePng(png({ width: 4, height: 3, pixels: noise(36), ...options })), { message: /^unsupported PNG: bit depth/ })
		})
	}

	test('refuses an unknown chunk it would need to understand', () => {
		assert.throws(() => decodePng(png({ width: 4, height: 3, pixels: noise(36), before: [chunk('XYZW', Buffer.from('?'))] })), { message: 'unsupported PNG chunk XYZW' })
	})

	test('refuses image data of the wrong size, an unknown filter, or a missing header', () => {
		const pixels = noise(36)
		const short = png({ width: 4, height: 3, pixels })
		// The same image data under a header that claims one row more.
		short.writeUInt32BE(4, 8 + 12)
		short.writeUInt32BE(crc32(short.subarray(8 + 4, 8 + 21)), 8 + 21)
		assert.throws(() => decodePng(short), { message: 'PNG image data is 39 bytes, expected 52' })

		assert.throws(() => decodePng(png({ width: 4, height: 3, pixels, filter: (y) => (y === 2 ? 5 : 0) })), { message: 'PNG row 2 has unknown filter type 5' })

		const headless = Buffer.concat([SIGNATURE, chunk('IDAT', deflateSync(Buffer.alloc(13))), chunk('IEND')])
		assert.throws(() => decodePng(headless), { message: 'PNG has no IHDR chunk' })
	})
})

// Web Mercator tile coordinates, written here independently of dem.mjs (asinh(tan) rather than log(tan + sec)).
const ZOOM = 13
const tileX = (lon) => ((lon + 180) / 360) * 2 ** ZOOM
const tileY = (lat) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** ZOOM
const lonAt = (x) => (x / 2 ** ZOOM) * 360 - 180
const latAt = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** ZOOM))) * 180) / Math.PI

// A terrarium pixel for an elevation in metres: (r * 256 + g + b / 256) - 32768.
function terrarium(metres) {
	const v = metres + 32768
	return [Math.floor(v / 256), Math.floor(v) % 256, Math.round((v % 1) * 256)]
}

// One 256 x 256 tile whose elevation at mosaic pixel (X, Y) is `at(X, Y)`.
function tile(x, y, at, { channels = 3 } = {}) {
	const { x0, y0 } = tiles()
	const pixels = new Uint8Array(256 * 256 * channels)
	for (let j = 0; j < 256; j++) {
		for (let i = 0; i < 256; i++) {
			const k = (j * 256 + i) * channels
			pixels.set(terrarium(at((x - x0) * 256 + i, (y - y0) * 256 + j)), k)
			if (channels === 4) pixels[k + 3] = 255
		}
	}
	return png({ width: 256, height: 256, channels, pixels, filter: 4 })
}

describe('tiles', () => {
	test('cover the map box', () => {
		const { x0, x1, y0, y1, list } = tiles()
		assert.equal(list.length, (x1 - x0 + 1) * (y1 - y0 + 1))
		// The map's box, as in dem.mjs: south 41.12, west -8.758, north 41.285, east -8.562.
		for (const [lon, lat] of [[-8.758, 41.285], [-8.562, 41.12], [-8.758, 41.12], [-8.562, 41.285], [-8.6814, 41.2481]]) {
			const at = [Math.floor(tileX(lon)), Math.floor(tileY(lat))]
			assert.ok(list.some(([x, y]) => x === at[0] && y === at[1]), `no tile for ${lon},${lat}`)
		}
	})
})

describe('mosaic', () => {
	// Elevation rising 1 m per pixel eastwards and 16 m per pixel southwards, with a half metre to exercise the blue
	// channel and an offset that makes part of it negative. Bilinear sampling of a plane gives the plane back exactly,
	// so any point can be checked.
	const plane = (X, Y) => X + 16 * Y - 1000.5
	let sample
	let loads
	before(() => {
		loads = []
		sample = mosaic((x, y) => {
			loads.push(`${x},${y}`)
			return tile(x, y, plane)
		})
	})

	test('reads every tile once', () => {
		assert.deepEqual(
			loads.sort(),
			tiles()
				.list.map(([x, y]) => `${x},${y}`)
				.sort(),
		)
	})

	test('samples the right place, the right way up', () => {
		const { x0, y0 } = tiles()
		// Mosaic pixel (X, Y) has its centre half a pixel in from its corner.
		const at = (X, Y) => sample(lonAt(x0 + (X + 0.5) / 256), latAt(y0 + (Y + 0.5) / 256))
		for (const [X, Y] of [[10, 10], [300, 20], [20, 700], [512, 512], [700.25, 333.75], [255.5, 256.5], [1000, 1000]]) {
			assert.ok(Math.abs(at(X, Y) - plane(X, Y)) < 1e-6, `at ${X},${Y}: ${at(X, Y)}, expected ${plane(X, Y)}`)
		}
		// Porto airport's reference point, with the tile coordinates worked out here.
		const X = (tileX(-8.6814) - x0) * 256 - 0.5
		const Y = (tileY(41.2481) - y0) * 256 - 0.5
		assert.ok(Math.abs(sample(-8.6814, 41.2481) - plane(X, Y)) < 1e-6)
		// East is higher, south is higher.
		assert.ok(sample(-8.67, 41.25) > sample(-8.68, 41.25))
		assert.ok(sample(-8.67, 41.24) > sample(-8.67, 41.25))
	})

	test('holds the edge value beyond the tiles', () => {
		const { x0, y0 } = tiles()
		const lat = latAt(y0 + 100.5 / 256)
		assert.ok(Math.abs(sample(-20, lat) - plane(0, 100)) < 1e-6)
		const lon = lonAt(x0 + 50.5 / 256)
		assert.ok(Math.abs(sample(lon, 60) - plane(50, 0)) < 1e-6)
	})

	test('decodes terrarium colours to metres, from RGB and RGBA tiles alike', () => {
		const { x0, y0 } = tiles()
		for (const [metres, channels] of [[0, 3], [100.5, 3], [-10, 4], [2345.25, 4]]) {
			const level = tile(x0, y0, () => metres, { channels }) // the same for every tile
			assert.equal(mosaic(() => level)(-8.6814, 41.2481), metres)
		}
		// The formula on known colours rather than on this file's own encoder.
		const known = (r, g, b) => {
			const pixels = new Uint8Array(256 * 256 * 3)
			for (let k = 0; k < pixels.length; k += 3) pixels.set([r, g, b], k)
			const buf = png({ width: 256, height: 256, pixels })
			return mosaic(() => buf)(-8.6814, 41.2481)
		}
		assert.equal(known(128, 0, 0), 0)
		assert.equal(known(128, 100, 128), 100.5)
		assert.equal(known(127, 246, 0), -10)
	})

	test('refuses a tile that is not 256 x 256', () => {
		const small = png({ width: 255, height: 256, pixels: new Uint8Array(255 * 256 * 3) })
		assert.throws(() => mosaic(() => small), { message: /is 255x256, expected 256x256$/ })
	})
})
