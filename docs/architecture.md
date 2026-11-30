# How the code is laid out

## The page

Everything the browser needs is in `public/`. It draws on canvases and loads nothing from other sites.

| File | What it does |
|---|---|
| `app.js` | The map, the planes and vessels, the side panel, the mouse and keyboard |
| `i18n.js` | The page's words in English and Portuguese, and which of the two to use |
| `iso.js` | The angled view |
| `terrain.js` | The height of the ground and its shading |
| `buildings.js` | Buildings with walls, roofs and shadows |
| `art.js` | The kit the drawn buildings are made with: walls, roofs, vaults, round towers |
| `landmarks.js` | Drawings of famous buildings, in place of plain boxes |
| `campus.js` | The hospital and other large buildings, dressed by rule on their own footprints |
| `bridges.js` | The bridges and viaducts: decks on piers, and the arches of the Douro's bridges |
| `airport.js` | Drawings of the airport's terminal, hangar and tower |
| `trees.js` | Where the trees stand and how they are drawn |
| `planes.js` | Plane shapes, sizes and airline colours |
| `cars.js` | The made-up cars: how many there are, where they drive and what hides them |
| `vehicles.js` | Tells the airport's vehicles in the feed from the planes, and which kind each is drawn as |
| `vessels.js` | The boats and ships: which kind each is, the model it is drawn as, where it is between two reports, and its flag |
| `trains.js` | The trains and the Metro: the tracks as networks, the lines and their usual timetables, and where each train is at a given time |
| `stations.js` | The models of the railway and Metro stations |
| `sky.js` | Where the sun is, for day and night |
| `data/airport.json` | The map itself, built by the scripts in `scripts/` (see [The map](map.md)) |

## The server

- `src/upstream.mjs` asks the data services.
- `src/ais.mjs` holds the one connection to aisstream.io and the table of vessels.
- `src/hub.mjs` shares each answer with all open pages.
- `server.mjs` runs it on your computer. `src/worker.mjs` runs it on Cloudflare, inside one Durable Object that serves the whole world.

See [The live data](api.md) for what the server offers the page.
