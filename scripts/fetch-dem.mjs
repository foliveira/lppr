// Downloads the terrain tiles covering the map into .cache/dem/, for build-map.mjs. Run: node scripts/fetch-dem.mjs
// Each tile is decoded before it is saved, so a bad download fails here and not halfway through a build. Tiles
// already in the cache that decode are kept.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { DIR, decodePng, file, tiles, url } from './dem.mjs'

await mkdir(DIR, { recursive: true })
const { list } = tiles()
let fetched = 0
for (const [x, y] of list) {
	try {
		decodePng(await readFile(file(x, y)))
		continue
	} catch {}
	const res = await fetch(url(x, y), { headers: { 'user-agent': 'airport-map-builder/1.0' } })
	if (!res.ok) throw new Error(`${url(x, y)}: ${res.status}`)
	const buf = Buffer.from(await res.arrayBuffer())
	decodePng(buf)
	await writeFile(file(x, y), buf)
	fetched++
}
console.log(`${DIR}: ${list.length} tiles, ${fetched} downloaded`)
