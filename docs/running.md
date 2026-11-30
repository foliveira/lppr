# Running Live LPPR

## On your computer

You need Node 22 or newer. The app has no dependencies.

```
npm start
```

Then open http://localhost:8020. Set `PORT` to use another port.

## The tests

```
npm test
```

The tests use Node's own test runner. They do not use the network.

## Online, on Cloudflare Workers

```
npm install
npx wrangler login
npm run deploy
```

`npm install` is only needed for `wrangler`, the Cloudflare tool.

The settings are in `wrangler.jsonc`. The site is served at `lppr.live`. For this to work, the domain must be in the same Cloudflare account. Change the `routes` line to use your own domain.

`npm run dev:worker` runs the Cloudflare version on your computer, on port 8787.

On Cloudflare the planes come from the [feeder](feeder.md), which needs the `FEED_TOKEN` secret.

## The vessels

The boats and ships come from [aisstream.io](https://aisstream.io), which needs a key. The key is free: sign in on aisstream.io with a GitHub account. On your computer, give it to the server when you start it:

```
AISSTREAM_KEY=... npm start
```

On Cloudflare, store it as a secret:

```
npx wrangler secret put AISSTREAM_KEY
```

The key stays on the server. Without it, and without a feeder that brings vessels, the site runs as before, with no vessels. See [The vessels](vessels.md) and [The live data](api.md#the-vessels).

## The page's options

Useful keys: `+` and `-` zoom, the arrow keys move the map, `0` goes back to the start view, `L` shows or hides the names, `Esc` closes the plane's or the vessel's panel.

The map starts without the names of places. The tag button in the panel, or the `L` key, shows the names of places, buildings and stations, and the page remembers the choice. The planes' callsigns and the trains' labels are always shown. So are the airfield's own signs: the runway's numbers, the taxiways' letters, and the numbers of the stands and gates.

The address takes these options:

| Option | What it does |
|---|---|
| `?sky=night`, `?sky=day` | Force night or day |
| `?cars=off` | Hide the cars |
| `?trains=off` | Hide CP's trains |
| `?metro=off` | Hide the Metro's trams |
| `?vessels=off` | Hide the boats and ships |
| `?labels=on` | Start with the names showing |
| `?lang=pt`, `?lang=en` | Show the page in Portuguese or in English, whatever the browser prefers |
| `?view=41.1405,-8.6094,1.5` | Start somewhere else (latitude, longitude, zoom), here at Ponte Luiz I |
