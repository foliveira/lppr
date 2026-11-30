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

## The page's options

Useful keys: `+` and `-` zoom, the arrow keys move the map, `0` goes back to the start view, `L` shows or hides the names, `Esc` closes the plane panel.

The map starts without the names of places. The tag button in the panel, or the `L` key, shows the names of places, buildings and stations, and the page remembers the choice. The planes' callsigns and the trains' labels are always shown. So are the airfield's own signs: the runway's numbers, the taxiways' letters, and the numbers of the stands and gates.

The address takes these options:

| Option | What it does |
|---|---|
| `?sky=night`, `?sky=day` | Force night or day |
| `?cars=off` | Hide the cars |
| `?trains=off` | Hide CP's trains |
| `?metro=off` | Hide the Metro's trams |
| `?labels=on` | Start with the names showing |
| `?lang=pt`, `?lang=en` | Show the page in Portuguese or in English, whatever the browser prefers |
| `?view=41.1405,-8.6094,1.5` | Start somewhere else (latitude, longitude, zoom), here at Ponte Luiz I |
