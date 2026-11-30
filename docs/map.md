# The map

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

## The ground and the water

The sea and the Douro lie at sea level, and the map script holds the banks to a slope the angled view can show. So the gorge under the bridges is a little gentler than the real one. The hills are drawn 1.3 times taller than they are, so you can see them.

## Landmarks

The landmark drawings (`public/landmarks.js`) replace the OpenStreetMap buildings they stand on. If a rebuild of the map no longer has those buildings, the drawing is left out, the plain buildings stay, and the browser console shows a warning.

A landmark is a flat drawing, not a 3D model. The map is always seen from the same angle and lit from the same side, so each landmark is drawn once for that view: walls in a lit or a shaded tone, round parts as one shape with a blend of light across it, and lines for floors, ribs and cables. Its shadow and its place among the other buildings come from simple blocks on its real footprint.

The landmarks are Torre dos Clérigos, the Sé, the Câmara Municipal with its clock tower, Casa da Música, Estádio do Dragão, Super Bock Arena, the round church of Serra do Pilar, the cruise terminal at Leixões, the Leça lighthouse, Castelo do Queijo and the fort at Foz, the Lapa, Trindade and Santo Ildefonso churches, and the red net of She Changes over its roundabout in Matosinhos.

Hospital de São João, the Palácio da Bolsa, the Alfândega, the Mercado do Bolhão, the Museu de Serralves and IKEA are dressed by rule on their own footprints (`public/campus.js`).

## The airport's buildings

The airport's buildings (`public/airport.js`) are drawn the same way, but by rule instead of by hand. A terminal gets glass walls and a roof with roof lights and plant on it. A jet bridge follows the line the map has for it, from a round head at the terminal to the cab at the plane's door. A hangar gets doors on the walls that face an apron. A terminal that is still being built stays a plain box.

## The bridges

On a flat map a bridge is a road like any other, and it would be drawn down in the valley it crosses. The map script joins the bridge's pieces end to end and takes its deck as a straight grade between the ground at its two ends. Where that deck stands more than 6 m clear of the ground under it, the bridge is drawn as a deck on piers (`public/bridges.js`), and its road or track is left off the ground. Lower bridges stay as roads. Cars, trains and trams cross up on the deck.

The five bridges over the Douro are found by their names and get their own structure under the deck: Arrábida, Luiz I with the Metro on its upper deck, Infante, Maria Pia and São João. The view looks almost along them, from the south, so most of an arch is hidden under its own deck. Its shadow on the river is what shows its shape.

## The stations

Every station has a model of its kind (`public/stations.js`). A railway halt has platforms with glass shelters. A railway station has platforms under canopies and a footbridge with lift towers. A Metro stop on the surface has two low platforms with a shelter each. A Metro station under the ground shows its entrance, a stair behind a low parapet with the blue M on a post. Trindade and Aeroporto, mapped as the buildings over them, are glazed halls under a vault.

Metro stations on lines that are still being built are left out.
