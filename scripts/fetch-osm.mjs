// Downloads the OpenStreetMap data the map is built from, into .cache/osm/. Run: node scripts/fetch-osm.mjs
// The area holds Porto, Matosinhos, Maia and Gaia's riverside, which is too much for one answer from a busy server,
// so it is asked for in parts, each saved as its own file. With --missing, only the parts not yet there are asked for.
import { writeFile, mkdir, access } from 'node:fs/promises'

const S = 41.13
const W = -8.735
const N = 41.275
const E = -8.575
const AIRPORT = '41.215,-8.705,41.275,-8.655'
const PARTS = {
	airfield: `
  way[aeroway];
  relation[aeroway];
  node[aeroway~"^(gate|parking_position|holding_position|windsock|navigationaid)$"];`,
	roads: `
  way[highway~"^(motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link|primary_link)$"];
  way[highway~"^(residential|unclassified|service)$"](${AIRPORT});`,
	rail: `
  way[railway~"^(rail|subway|light_rail|tram)$"];
  node[railway~"^(station|halt|tram_stop)$"];
  node[station~"^(subway|light_rail)$"];
  way[railway=station];
  way[bridge][railway~"^(disused|abandoned)$"];
  way[man_made=bridge];
  relation[man_made=bridge];`,
	land: `
  way[landuse~"^(grass|forest|meadow|cemetery|recreation_ground|allotments|farmland|vineyard|orchard|village_green)$"];
  relation[landuse~"^(grass|forest|meadow|cemetery|farmland)$"];
  way[leisure~"^(park|pitch|golf_course|garden)$"];
  relation[leisure~"^(park|golf_course|garden)$"];
  way[natural~"^(wood|water|scrub|grassland|coastline|beach|sand|bare_rock)$"];
  relation[natural~"^(wood|water|beach)$"];
  way[man_made~"^(pier|breakwater|groyne|storage_tank|silo|lighthouse)$"];
  node[man_made=lighthouse];`,
	trees: `
  node[natural=tree];
  way[natural=tree_row];`,
	paths: `
  way[highway~"^(footway|path|pedestrian|steps)$"];`,
}
// The buildings, in tiles.
const COLS = 3
const ROWS = 3
for (let j = 0; j < ROWS; j++) {
	for (let i = 0; i < COLS; i++) {
		const box = [S + ((N - S) * j) / ROWS, W + ((E - W) * i) / COLS, S + ((N - S) * (j + 1)) / ROWS, W + ((E - W) * (i + 1)) / COLS].map((v) => v.toFixed(5)).join(',')
		PARTS[`buildings-${j}${i}`] = `
  way[building](${box});
  relation[building](${box});`
	}
}

// Tried in turn. Each gets four minutes: a server that is busy may accept the request and then never answer.
const endpoints = ['https://overpass.openstreetmap.fr/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']
async function ask(part) {
	const query = `[out:json][timeout:240][maxsize:1073741824][bbox:${S},${W},${N},${E}];(${part});out geom;`
	for (let round = 0; round < 3; round++) {
		for (const url of endpoints) {
			try {
				const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(query), headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'airport-map-builder/1.0' }, signal: AbortSignal.timeout(240000) })
				if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 80).replace(/\s+/g, ' ')}`)
				const text = await res.text()
				const json = JSON.parse(text)
				if (json.remark) throw new Error(json.remark)
				return { text, json, url }
			} catch (e) {
				console.error(`${url} failed: ${e.message}`)
			}
		}
		await new Promise((done) => setTimeout(done, 20000))
	}
	throw new Error('no server answered')
}

await mkdir('.cache/osm', { recursive: true })
const onlyMissing = process.argv.includes('--missing')
for (const [name, part] of Object.entries(PARTS)) {
	const file = `.cache/osm/${name}.json`
	if (onlyMissing && (await access(file).then(() => true, () => false))) continue
	const { text, json, url } = await ask(part)
	await writeFile(file, text)
	console.log(`${file}: ${json.elements.length} elements, ${(text.length / 1e6).toFixed(1)} MB, osm_base ${json.osm3s?.timestamp_osm_base} (${new URL(url).host})`)
}
