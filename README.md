<p align="center"><img src="public/logo.svg" alt="" width="96" /></p>

# Live LPPR

A small live model of Porto and its airport, Francisco Sá Carneiro (LPPR). You see real planes land, taxi, park and take off on a drawn map that reaches from the airport down to the Douro. The weather and the time of day are real too. It runs at [lppr.live](https://lppr.live).

It is a sister of [Live LPPT](https://lppt.live), the same model for Lisbon. The idea comes from [TinySFO](https://tinysfo.com).

## What you see

- The airport in the north, Leixões and the sea in the west, and Porto, Matosinhos, Maia and Gaia's riverside around them, drawn at an angle, with hills and buildings that have height.
- Live planes, drawn to scale in their airline's colours. Click one to see its flight, route, type and speed, and to follow it.
- The airport's own vehicles that carry a transponder, on the apron where the feed puts them.
- Live boats and ships at sea, in the port of Leixões and on the Douro, from their AIS radio messages, drawn as small models of their kind and size. Click one to see what it is, where it is going and how fast. A vessel shows only while an AIS receiving station is in range of it. This needs a free key for aisstream.io (see [Running it](docs/running.md#the-vessels)).
- The current wind, weather and the runway in use (17 or 35). At night the map gets dark and the runway and taxiway lights come on.
- The Douro's bridges and the motorway viaducts, standing on their arches and piers, with the traffic up on the deck.
- Drawings of Porto's landmarks, the hospital and other large buildings, and the airport's terminal, hangar and tower.
- Beaches, the port's breakwaters and piers, and trees in the streets, parks and woods.
- Made-up cars on the main roads, busier at Porto's rush hours.
- CP's trains and Metro do Porto's six lines, estimated from the timetables.

The `L` key shows the names of places, buildings and stations. The page is in English, or in European Portuguese when the browser lists Portuguese before English. Do not use this for navigation.

## Quick start

You need Node 22 or newer. The app has no dependencies.

```
npm start
```

Then open http://localhost:8020. Run the tests with `npm test`.

## Docs

- [Running it](docs/running.md): on your computer, the tests, deploying to Cloudflare at lppr.live, keys and address options
- [How the code is laid out](docs/architecture.md)
- [The live data](docs/api.md): the server's API, the data services and the airport's vehicles
- [The feeder](docs/feeder.md): how the planes reach the site on Cloudflare
- [The map](docs/map.md): building the map, landmarks, airport buildings, bridges and stations
- [The trees](docs/trees.md)
- [The cars](docs/cars.md)
- [The trains and the Metro](docs/trains.md)
- [The vessels](docs/vessels.md)

## Acknowledgements

The page has the same list, under "Acknowledgements" in the side panel.

### Live data

- Plane positions: [adsb.fi](https://adsb.fi). It allows its data for personal, non-commercial use. [adsb.lol](https://adsb.lol) (ODbL) is the backup.
- Routes and plane details: [adsbdb](https://www.adsbdb.com).
- Vessel positions: [aisstream.io](https://aisstream.io), received by its network of AIS stations.
- Weather and METAR: [aviationweather.gov](https://aviationweather.gov), from the Aviation Weather Center of NOAA in the United States.
- Day and night: the page works out where the sun is. It uses the short formulas of the Astronomical Almanac.

### The map

- Map: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, under the ODbL. The script downloads it through the Overpass API. The buildings, the roads with their lanes and speed limits, the railways, the stations, the airfield and the mapped trees all come from it.
- Ground heights: Mapzen Terrain Tiles on AWS ([full credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)). For this area: Europe terrain data produced using Copernicus data and information funded by the European Union (EU-DEM layers); SRTM and GMTED2010 terrain data courtesy of the U.S. Geological Survey; global ETOPO1 terrain data from the U.S. National Oceanic and Atmospheric Administration.
- Plane sizes: the real wingspan and length of each type of plane.

### Estimated or made up

- The trains and the Metro's trams are estimated from the usual timetables of CP and Metro do Porto. Nobody tracks them, so a late or cancelled train still shows on time.
- The cars on the roads are made up. How many there are and how fast they go follow the usual traffic in Porto for the hour, not today's traffic.
- Most trees in parks and woods are made up. So is the equipment on the terminal's roof.
- If OpenStreetMap has no height for a building, the height is a guess from the kind of building and its size.
- The landmarks, the airport buildings and the stations are drawings made for this site. They stand where the real buildings stand, but the details are not exact.
- The planes have a few simple shapes. Their colours are a simple version of their airline's colours.
- The vessels are simple models. Their kind, size, draught, lights, sails and fishing gear follow what they report. Their shapes, colours and cargo are guessed, and between reports they move in a straight line. See [The vessels](docs/vessels.md).
- The hills are drawn 1.3 times taller than they are, so you can see them. The banks of the Douro are a little gentler than the real ones.
- The logo is a simple drawing after the coat of arms of Porto: a castle with two towers above the sea.

### Inspiration

The idea comes from [TinySFO](https://tinysfo.com), which does the same for San Francisco. Live LPPR shares its code with [Live LPPT](https://lppt.live), which was built from scratch.

## Licence

Live LPPR is made by [Fabio Oliveira](https://github.com/foliveira). The code is on [GitHub](https://github.com/foliveira/lppr). It is under the [European Union Public Licence 1.2](LICENSE) (EUPL-1.2).

The map file `public/data/airport.json` is made from OpenStreetMap data, so it stays under the ODbL.
