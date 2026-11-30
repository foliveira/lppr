// Terrain tiles (Mapzen's Terrain Tiles on AWS, "terrarium" PNGs): which tiles cover the map, a small PNG decoder
// for them, and elevation lookups. Shared by fetch-dem.mjs, which downloads the tiles, and build-map.mjs, which
// reads them. The tiles are only ever decoded as image data.
import { inflateSync, crc32 } from 'node:zlib'

export const ZOOM = 13 // about 15 m per pixel here; the elevation data underneath is about 30 m
// The map's box (as in fetch-osm.mjs) with about a kilometre to spare, so the baked grid's margin is covered.
export const BOX = { s: 41.12, w: -8.758, n: 41.285, e: -8.562 }
export const DIR = '.cache/dem'
export const url = (x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${ZOOM}/${x}/${y}.png`
export const file = (x, y) => `${DIR}/${ZOOM}-${x}-${y}.png`

// Web Mercator tile coordinates, with the fraction kept.
const tileX = (lon) => ((lon + 180) / 360) * 2 ** ZOOM
const tileY = (lat) => {
	const r = (lat * Math.PI) / 180
	return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** ZOOM
}

export function tiles() {
	const x0 = Math.floor(tileX(BOX.w))
	const x1 = Math.floor(tileX(BOX.e))
	const y0 = Math.floor(tileY(BOX.n))
	const y1 = Math.floor(tileY(BOX.s))
	const list = []
	for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) list.push([x, y])
	return { x0, x1, y0, y1, list }
}

// A PNG decoder for what terrain tiles use: 8-bit RGB or RGBA, not interlaced. Anything else is refused rather than
// misread, since a wrong decode would quietly bend the whole map.
const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
export function decodePng(buf) {
	if (buf.length < 8 || SIGNATURE.some((b, i) => buf[i] !== b)) throw new Error('not a PNG file')
	let pos = 8
	let width = 0
	let height = 0
	let channels = 0
	const idat = []
	for (;;) {
		if (pos + 12 > buf.length) throw new Error('PNG ends before its IEND chunk')
		const length = buf.readUInt32BE(pos)
		const type = buf.toString('latin1', pos + 4, pos + 8)
		const end = pos + 8 + length
		if (end + 4 > buf.length) throw new Error(`PNG chunk ${type} runs past the end of the file`)
		if (crc32(buf.subarray(pos + 4, end)) !== buf.readUInt32BE(end)) throw new Error(`PNG chunk ${type} fails its CRC`)
		const data = buf.subarray(pos + 8, end)
		pos = end + 4
		if (type === 'IHDR') {
			width = data.readUInt32BE(0)
			height = data.readUInt32BE(4)
			const [depth, colour, compression, filter, interlace] = data.subarray(8, 13)
			if (depth !== 8 || (colour !== 2 && colour !== 6) || compression !== 0 || filter !== 0 || interlace !== 0) {
				throw new Error(`unsupported PNG: bit depth ${depth}, colour type ${colour}, interlace ${interlace} (only 8-bit RGB or RGBA, not interlaced)`)
			}
			channels = colour === 2 ? 3 : 4
		} else if (type === 'IDAT') idat.push(data)
		else if (type === 'IEND') break
		// A palette may come with RGB images as a hint and can be ignored; any other chunk the decoder does not know
		// is safe to skip only if it is ancillary (lower-case first letter).
		else if (type !== 'PLTE' && type.charCodeAt(0) < 97) throw new Error(`unsupported PNG chunk ${type}`)
	}
	if (!channels) throw new Error('PNG has no IHDR chunk')
	const raw = inflateSync(Buffer.concat(idat))
	const stride = width * channels
	if (raw.length !== (stride + 1) * height) throw new Error(`PNG image data is ${raw.length} bytes, expected ${(stride + 1) * height}`)
	// Undo the per-row filters: each byte was stored as a difference from its left (a), upper (b) or upper-left (c)
	// neighbour, or from the average of a and b, or from the Paeth predictor of the three.
	const out = new Uint8Array(stride * height)
	for (let y = 0; y < height; y++) {
		const type = raw[y * (stride + 1)]
		const src = y * (stride + 1) + 1
		const row = y * stride
		for (let i = 0; i < stride; i++) {
			const a = i >= channels ? out[row + i - channels] : 0
			const b = y ? out[row - stride + i] : 0
			const c = y && i >= channels ? out[row - stride + i - channels] : 0
			let p
			if (type === 0) p = 0
			else if (type === 1) p = a
			else if (type === 2) p = b
			else if (type === 3) p = (a + b) >> 1
			else if (type === 4) {
				const q = a + b - c
				const pa = Math.abs(q - a)
				const pb = Math.abs(q - b)
				const pc = Math.abs(q - c)
				p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
			} else throw new Error(`PNG row ${y} has unknown filter type ${type}`)
			out[row + i] = (raw[src + i] + p) & 255
		}
	}
	return { width, height, channels, data: out }
}

// Elevation in metres from a terrarium pixel.
const metres = (r, g, b) => r * 256 + g + b / 256 - 32768

// The tiles as one mosaic, read with `load(x, y)` (a PNG buffer), sampled bilinearly at a longitude and latitude.
export function mosaic(load) {
	const { x0, x1, y0, y1, list } = tiles()
	const w = (x1 - x0 + 1) * 256
	const h = (y1 - y0 + 1) * 256
	const e = new Float32Array(w * h)
	for (const [x, y] of list) {
		const img = decodePng(load(x, y))
		if (img.width !== 256 || img.height !== 256) throw new Error(`tile ${x},${y} is ${img.width}x${img.height}, expected 256x256`)
		for (let j = 0; j < 256; j++) {
			for (let i = 0; i < 256; i++) {
				const k = (j * 256 + i) * img.channels
				e[((y - y0) * 256 + j) * w + (x - x0) * 256 + i] = metres(img.data[k], img.data[k + 1], img.data[k + 2])
			}
		}
	}
	return (lon, lat) => {
		// Pixel centres sit half a pixel in from the tile's corner.
		const px = Math.min(w - 1.001, Math.max(0, (tileX(lon) - x0) * 256 - 0.5))
		const py = Math.min(h - 1.001, Math.max(0, (tileY(lat) - y0) * 256 - 0.5))
		const i = Math.floor(px)
		const j = Math.floor(py)
		const fx = px - i
		const fy = py - j
		const at = (a, b) => e[b * w + a]
		return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy
	}
}
