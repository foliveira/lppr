# The live data

The browser never talks to the data services. It talks only to our server. The server asks each service once and sends the answer to every open page. So ten visitors cost the data services the same as one.

When nobody is looking at the site, the server asks for nothing.

| Address | What it gives |
|---|---|
| `/api/stream` | A live stream: planes every 2 seconds, weather when it changes, vessels when they change (at most every 5 seconds) |
| `/api/aircraft`, `/api/weather`, `/api/vessels` | The same data as plain JSON. The page uses these only if the stream does not work |
| `/api/flight?hex=&callsign=` | Route and plane details, for planes that are on the map now |
| `/api/ingest` | Where the [feeder](feeder.md) pushes the planes and the vessels, on Cloudflare only |

The code for this is in `src/upstream.mjs`, `src/ais.mjs`, `src/hub.mjs`, `server.mjs` and `src/worker.mjs` (see [How the code is laid out](architecture.md)).

## The services

- Plane positions come from [adsb.fi](https://adsb.fi), with [adsb.lol](https://adsb.lol) as the backup. On Cloudflare they come through the [feeder](feeder.md).
- Routes and plane details come from [adsbdb](https://www.adsbdb.com).
- Weather and METAR come from [aviationweather.gov](https://aviationweather.gov).
- Boats and ships come from [aisstream.io](https://aisstream.io), if the server has a key for it (see [The vessels](#the-vessels)).

Nothing is fetched for the cars, the trains or the Metro. See [The cars](cars.md) and [The trains and the Metro](trains.md).

## The airport's vehicles

An airport's own vehicles that carry a transponder come in the plane feed: apron buses, the yellow operations cars and baggage tractors. `public/vehicles.js` tells them from the planes, so they are not in the list of planes. They are drawn on the apron where the feed puts them. The feed does not say what kind of vehicle each one is, so the page picks one from its address.

A vehicle is known by its ADS-B category (C1 or C2), by `GND` as its registration or type, or, on the ground, by a callsign of FM and a number. The last two are what Lisbon's vehicles send, where the rule was written for [Live LPPT](https://lppt.live). Porto's vehicles have not been watched in the feed yet. One that sends none of these marks would still be drawn as a plane.

## The vessels

Boats and ships send their position, name and size by radio, in messages called AIS. aisstream.io gathers them through its network of AIS stations. The server keeps one WebSocket open to aisstream.io while someone is watching, and shares what comes in with every open page. It asks only for the map's area plus about 1 km on each side, and keeps only the vessels inside it. It asks only for positions, names, types and sizes.

When the last visitor leaves, an open connection is kept for one more minute, so reloading the page does not open a new one. That minute never opens a connection.

If the connection fails, the server waits about 5 seconds before it tries again, and twice as long after each failure in a row, up to 10 minutes. A connection that has not opened after 90 seconds counts as failed. The waits start again from 5 seconds only after a connection has brought vessels and stayed open for a minute. A connection that brings no vessel for 15 minutes is closed and counts as a failure, so where nothing is heard the server connects every 15 minutes at first, slowing to about every 25. If aisstream.io refuses the key, the server waits about 10 minutes before it tries again.

aisstream.io needs a key. It is free: sign in on [aisstream.io](https://aisstream.io) with a GitHub account. The server reads it from `AISSTREAM_KEY`. On Cloudflare it is a secret: `npx wrangler secret put AISSTREAM_KEY`. The key stays on the server. Browsers never see it.

Without a key the vessels are off, unless the [feeder](feeder.md) pushes them in. With vessels off, the stream sends no `vessels` event, and `/api/vessels` answers `{ now, source: '', vessels: [], off: true }`. If vessels go off while a page is open, because the feeder has stopped pushing them, the stream sends that answer once as a `vessels` event, so the page stops showing them.

The `vessels` event and `/api/vessels` both send `{ now, source, vessels: [...] }`. `source` says where the vessels came from: `aisstream.io`, or the name the feeder gives. A page that opens the stream while vessels are on gets this at once, even when the list is empty. Each vessel has these fields:

| Field | What it is |
|---|---|
| `mmsi` | The vessel's radio number: nine digits, as a string |
| `name`, `callsign`, `dest` | Its name, radio call sign and destination as it sends them, or `''` |
| `type` | The AIS ship type, from 1 to 99 (for example 52 is a tug, 70 to 79 cargo), or `null` until the vessel has sent it |
| `lat`, `lon` | Where it was last heard |
| `sog`, `cog`, `heading` | Speed in knots, course and heading in degrees, or `null` if not sent |
| `nav` | The AIS navigational status, from 0 to 15 (0 under way, 1 at anchor, 5 moored), or `null`. Small boats never send it |
| `dim` | Metres from the radio to the bow, the stern, the port side and the starboard side, or `null` |
| `draught` | How deep it sits in the water, in metres, or `null` |
| `imo` | Its IMO number, or `null` |
| `seen` | How many seconds before `now` the server heard this position |

A vessel not heard for 15 minutes is taken off the list. Events go out at most every 5 seconds, and only when something has changed. When something has gone wrong with the source that should be bringing the vessels, the snapshot also has `stale: true`, even when the list is empty. That source is the feeder while it pushes vessels (it says itself when its own source is quiet), and the connection to aisstream.io otherwise. The connection counts as gone wrong after it has failed, until a new one opens, and while the vessels held still came from the feeder. A first connection that is still opening is not gone wrong.

## What to expect from the data

- Plane positions come from volunteers with radio receivers. A plane on the ground can go quiet for half a minute.
- Routes come from a public list made by volunteers. Sometimes it is wrong. If a route does not include Porto, the page hides it.
- aisstream.io can take half a minute to accept a connection. So the first visitor after a quiet spell waits that long before any ship appears.
- A moored ship sends its position only every 3 minutes, and its name and size every 6. So once the server is connected, the list of vessels fills over the next few minutes. A vessel can show for a while without its name or size.
- Vessel coverage near Porto depends on whether aisstream.io's network of AIS stations has a receiver in range. That has not been checked yet. If none is listening, no vessels show, even with a key.
