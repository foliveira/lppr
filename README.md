<p align="center"><img src="public/logo.svg" alt="" width="96" /></p>

# Live LPPR

A small live model of Porto and its airport, Francisco Sá Carneiro (LPPR). You see real planes land, taxi, park and take off on a drawn map that reaches from the airport down to the Douro. The weather and the time of day are real too.

It is a sister of [Live LPPT](https://lppt.live), the same model for Lisbon. The idea comes from [tinysfo.com](https://tinysfo.com), which does the same for San Francisco.

## What you see

- The airport in the north, Leixões and the sea in the west, and Porto, Matosinhos, Maia and Gaia's riverside around them, drawn at an angle, with hills and buildings that have height.
- Live planes, drawn to scale in their airline's colours.
- Click a plane to see its flight, route, type and speed. You can follow it or search for it.
- The current wind, weather and the runway in use (17 or 35).
- The Douro's bridges, standing on their arches and piers above the river: Arrábida, Luiz I with the Metro on its upper deck, Infante, Maria Pia and São João. The motorway viaducts are drawn the same way, as decks on piers. Cars, trains and trams cross them up on the deck.
- Cars on the main roads. They are not real cars. There are more of them, and they go slower, at the hours when Porto's roads are busy.
- Trains on the railways: CP's Urbanos to Aveiro, Braga, Guimarães, Marco de Canaveses and Leça do Balio, the Alfa Pendular and Intercidades to Lisbon, regional trains to the Minho and the Douro, and freight to the port of Leixões. They are estimated from the timetables, not tracked live (see [The trains and the Metro](#the-trains-and-the-metro)).
- Metro do Porto's six lines, A to F, estimated the same way. The trams run on the surface outside the centre and out of sight in the tunnels under it.
- At night the map gets dark and the runway and taxiway lights come on.
- Famous places have their own drawings: Torre dos Clérigos, the Sé, the Câmara Municipal with its clock tower, Casa da Música, Estádio do Dragão, Super Bock Arena, the round church of Serra do Pilar, the cruise terminal at Leixões, the Leça lighthouse, Castelo do Queijo and the fort at Foz, the Lapa, Trindade and Santo Ildefonso churches, and the red net of She Changes over its roundabout in Matosinhos.
- Hospital de São João, the Palácio da Bolsa, the Alfândega, the Mercado do Bolhão, the Museu de Serralves and IKEA, each on its own footprint.
- The airport's buildings in detail: the terminal with its glass, roof lights and roof plant, the hangar, and the control tower.
- Beaches, the port's breakwaters and piers, trees in the streets, parks and woods, and the footpaths in the parks.
- Every station has a model of its kind. A railway halt has platforms with glass shelters. A railway station has platforms under canopies and a footbridge with lift towers. A Metro stop on the surface has two low platforms with a shelter each. A Metro station under the ground shows its entrance, a stair behind a low parapet with the blue M on a post. Trindade and Aeroporto, mapped as the buildings over them, are glazed halls under a vault.

The map starts without the names of places. The tag button in the panel, or the `L` key, shows the names of places, buildings and stations. The page remembers the choice. The planes' callsigns and the trains' labels are always shown, and so are the airfield's own signs: the runway's numbers, the taxiways' letters, and the numbers of the stands and gates.

Useful keys: `+` and `-` zoom, the arrow keys move the map, `0` goes back to the start view, `L` shows or hides the names, `Esc` closes the plane panel.

Add `?sky=night` or `?sky=day` to the address to force night or day. Add `?cars=off` to hide the cars, or `?trains=off` to hide the trains and the Metro. Add `?labels=on` to start with the names showing. Add `?view=41.1405,-8.6094,1.5` (latitude, longitude, zoom) to start somewhere else, here at Ponte Luiz I.

## Run it on your computer

You need Node 22 or newer. The app has no dependencies.

```
npm start
```

Then open http://localhost:8020. Set `PORT` to use another port.

## Run the tests

```
npm test
```

The tests use Node's own test runner. They do not use the network.

## Put it online (Cloudflare Workers)

```
npm install
npx wrangler login
npm run deploy
```

`npm install` is only needed for `wrangler`, the Cloudflare tool.

The settings are in `wrangler.jsonc`. No domain is set there yet, so the site is served at the Worker's `workers.dev` address. The file says how to put it on a domain of your own.

`npm run dev:worker` runs the Cloudflare version on your computer, on port 8787.

## How it works

### The page

Everything the browser needs is in `public/`. It draws on canvases and loads nothing from other sites.

| File | What it does |
|---|---|
| `app.js` | The map, the planes, the side panel, the mouse and keyboard |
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
| `trains.js` | The trains and the Metro: the tracks as networks, the lines and their usual timetables, and where each train is at a given time |
| `stations.js` | The models of the railway and Metro stations |
| `sky.js` | Where the sun is, for day and night |
| `data/airport.json` | The map itself |

### The live data

The browser never talks to the data services. It talks only to our server. The server asks each service once and sends the answer to every open page. So ten visitors cost the data services the same as one.

When nobody is looking at the site, the server asks for nothing.

| Address | What it gives |
|---|---|
| `/api/stream` | A live stream: planes every 2 seconds, weather when it changes |
| `/api/aircraft`, `/api/weather` | The same data as plain JSON. The page uses these only if the stream does not work |
| `/api/flight?hex=&callsign=` | Route and plane details, for planes that are on the map now |

The code for this is in three files:

- `src/upstream.mjs` asks the data services.
- `src/hub.mjs` shares each answer with all open pages.
- `server.mjs` runs it on your computer. `src/worker.mjs` runs it on Cloudflare, inside one Durable Object that serves the whole world.

### The feeder

There is one problem on Cloudflare. adsb.fi, the service with the plane positions, does not answer requests that come from Cloudflare. The other free service, adsb.lol, allows only 500 requests a day.

So on Cloudflare the site does not fetch the planes itself. A small program called the feeder runs on another machine. It fetches the planes and pushes them to the site. The feeder is not part of this repository.

How the two talk:

1. The feeder opens a WebSocket to `/api/ingest`. It sends a secret token in the `Authorization` header.
2. The site sends `start` when someone opens the map, and `stop` when the last visitor leaves.
3. Between `start` and `stop`, the feeder sends the planes every 2 seconds as JSON: `{ now, source, ac: [...] }`.
4. The feeder sends `ping` every 30 seconds and the site answers `pong`.

To turn this on, give the Worker the token:

```
npx wrangler secret put FEED_TOKEN
```

Without this secret, `/api/ingest` does not exist.

The site checks every field of what the feeder sends. If the token leaks, someone could show wrong planes until you change it. They could not do anything else.

If the feeder stops, the site waits 8 seconds and then tries the data services itself. On Cloudflare that means slow updates from adsb.lol.

### The map

The map is built once and saved in `public/data/airport.json`. To build it again:

```
npm run map
```

This downloads the map data from OpenStreetMap and the ground heights from Mapzen's Terrain Tiles. It saves them in `.cache/`. Then it turns them into one file. The area is large, so the map data is downloaded in parts; `node scripts/fetch-osm.mjs --missing` downloads only the parts that are not there yet, which helps when a server gives up halfway.

To rebuild from the last download, without downloading again:

```
node scripts/build-map.mjs
```

Building heights come from OpenStreetMap when they are there. If not, the script guesses from the kind of building and its size.

The landmark drawings replace the OpenStreetMap buildings they stand on. If a rebuild of the map no longer has those buildings, the drawing is left out, the plain buildings stay, and the browser console shows a warning.

A landmark is a flat drawing, not a 3D model. The map is always seen from the same angle and lit from the same side, so each landmark is drawn once for that view: walls in a lit or a shaded tone, round parts as one shape with a blend of light across it, and lines for floors, ribs and cables. Its shadow and its place among the other buildings come from simple blocks on its real footprint.

The airport's buildings are drawn the same way, but by rule instead of by hand. A terminal gets glass walls and a roof with roof lights and plant on it. A jet bridge follows the line the map has for it, from a round head at the terminal to the cab at the plane's door. A hangar gets doors on the walls that face an apron. A terminal that is still being built stays a plain box.

### The ground and the water

The sea and the Douro lie at sea level, and the map script holds the banks to a slope the angled view can show. So the gorge under the bridges is a little gentler than the real one. The hills are drawn 1.3 times taller than they are.

### The bridges

On a flat map a bridge is a road like any other, and it would be drawn down in the valley it crosses. The map script joins the bridge's pieces end to end and takes its deck as a straight grade between the ground at its two ends. Where that deck stands more than 6 m clear of the ground under it, the bridge is drawn as a deck on piers, and its road or track is left off the ground. Lower bridges stay as roads.

The five bridges over the Douro are found by their names and get their own structure under the deck. The view looks almost along them, from the south, so most of an arch is hidden under its own deck. Its shadow on the river is what shows its shape.

### The trees

OpenStreetMap has about 80,000 trees in this area, mapped one by one or as rows along streets. The page draws each of them where it is mapped.

Most parks and woods are mapped only as an area, without their trees. The page plants those itself: many trees in a wood, fewer in a park or garden, bushes in scrub. It leaves out roads, paths, water, sports pitches, buildings and the airfield. A park that already has its trees mapped gets no more. The made-up trees stand in the same places every time you open the page.

From far away a tree is a dot. Zoom in and it has a crown, a shadow and a trunk. Pines, cypresses and palms look different from the other trees where the map says what a tree is.

### The cars

No free service gives the positions of real cars, so the page makes them up. It does not ask any server for them.

The map file says, for each main road, whether it is one-way, how many lanes it has and its speed limit. These come from OpenStreetMap. Where a road has no lane count or no limit, the page uses a usual value for that kind of road.

The number of cars and their speed follow the clock in Porto. Working days have a peak around 08:30 and another around 18:00. Nights and weekends are quieter. A car drives on the right, follows its road, and at the end picks one of the roads that continue from there. Where the road leaves the map or enters a tunnel, the car fades out and a new one appears somewhere else.

Cars do not stop at lights or for each other. They appear only when you zoom in a little.

### The trains and the Metro

No open service gives the positions of CP's trains or of Metro do Porto's trams, so the page estimates them from the timetables. Nothing is fetched for them. They are a stand-in until real positions can be had.

`trains.js` holds each line's usual pattern: where its trains come from and go to, where they stop, and how often they run in the morning and evening peaks, the rest of the day, the evening and at weekends. From that it works out each day's trains. A train is drawn where that timetable puts it: it speeds up and slows down like a train, runs at its line's speed between stations, and waits at each stop. The clock is the same for everyone, so every visitor sees the same trains.

The railway's lines are the Urbanos do Porto (Aveiro, Braga, Guimarães, Marco de Canaveses, and the Linha de Leixões to Leça do Balio), the Alfa Pendular and Intercidades to Lisbon, the regional trains to the Minho and the Douro, and freight between Contumil and Leixões. The Metro's are its six lines. The patterns are approximations of the published timetables, not the timetables themselves, so a train on the map may be some minutes off the real one. Late and cancelled trains are not known.

The routes follow the tracks of the map. Tracks in tunnels are in the map file and marked as such: a train runs through them out of sight, and the map only hints at them with a dashed line. Trains going opposite ways keep to separate tracks wherever there are two.

Two things are simplified. The Aveiro trains start from São Bento and turn round at Campanhã; here they are shown from Campanhã on. The trains to Leça do Balio leave the map east of Campanhã and come back onto it at São Gemil, so they are shown only on the Linha de Leixões.

## Good to know

- Routes come from a public list made by volunteers. Sometimes it is wrong. If a route does not include Porto, the page hides it.
- Plane positions come from volunteers with radio receivers. A plane on the ground can go quiet for half a minute.
- adsb.fi allows its data for personal, non-commercial use.
- The cars are made up. They show the usual traffic for the hour, not today's traffic.
- The trains and the Metro are estimated from the timetables. A late or cancelled train still shows on time.
- Most trees in parks and woods are made up too. So is the equipment on the terminal's roof.
- Metro stations on lines that are still being built are left out.
- Do not use this for navigation.

## Where the data comes from

- Map: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, under the ODbL.
- Plane positions: [adsb.fi](https://adsb.fi), and [adsb.lol](https://adsb.lol) (ODbL) as a backup.
- Routes and plane details: [adsbdb](https://www.adsbdb.com).
- Weather: [aviationweather.gov](https://aviationweather.gov).
- Ground heights: Mapzen Terrain Tiles on AWS ([full credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)). For this area: Europe terrain data produced using Copernicus data and information funded by the European Union (EU-DEM layers); SRTM and GMTED2010 terrain data courtesy of the U.S. Geological Survey; global ETOPO1 terrain data from the U.S. National Oceanic and Atmospheric Administration.
- The logo is a simple drawing after the coat of arms of Porto: a castle with two towers above the sea.

## Licence

The code is under the [European Union Public Licence 1.2](LICENSE) (EUPL-1.2).

The map file `public/data/airport.json` is made from OpenStreetMap data, so it stays under the ODbL.
