# The vessels

Boats and ships send their position, name, size and what they are doing by radio, in AIS messages. [aisstream.io](https://aisstream.io) receives them through its network of AIS stations, and our server passes them on to the page. The server needs a free key for aisstream.io (see [Running it](running.md#the-vessels)). Without one there are no vessels, and the rest of the site works as before. What the server sends is in [The live data](api.md#the-vessels).

## Where they are drawn

The page shows the vessels 20 seconds behind the feed, so that most of the time it has two reports to move between. Between two reports a vessel moves in a straight line. Past its last report, one that is making way (faster than half a knot) goes on along its course for up to a minute, then waits there for the next report. One heard again after more than a minute is put at its new place at once, since a straight line from the old one might cross the land. What a vessel is doing, its lights and its wake change when the drawn vessel reaches the report that says so. A vessel the server no longer lists is taken off. The server sends the vessels in about 1 km round the map; the page draws and lists only those on the map itself.

The model points the way the vessel says it is heading. If it does not say, the model points along its course while it moves, and otherwise keeps the way it pointed before.

A vessel fades out while a third of it is behind a building, or behind a bridge's deck as the deck is drawn on the screen, and comes back on the other side. From far away a vessel is a short stroke in its hull's colour, and at night a light.

## What comes from the data and what is guessed

Each vessel is a small model, drawn and shaded like the cars and buildings. These parts follow what it reports:

- The AIS ship type picks the kind of model: cargo ship, tanker, passenger ship, fishing boat, tug, pilot, rescue or police launch, harbour craft, sailing boat, pleasure boat, fast craft, dredger, warship or plain boat. A passenger ship at least 45 m long and no more than 13.5 m wide is drawn as a river cruise ship, long and low like those on the Douro. A cargo ship or tanker whose type says it carries dangerous goods flies a small red flag for it.
- The size it sends gives the length, the beam and where the hull lies around the reported position. The number of container bays, hatches and tanks follows the length.
- The draught, set against the usual draughts of a vessel of that kind and length, says how high the hull stands out of the water. A ship that rides light shows a red band of anti-fouling paint.
- The navigational status and the speed set the anchor chain, a fishing boat's gear and a sailing boat's sails, and the lights at night. A vessel making way shows a white masthead light, red to port, green to starboard and a white stern light, without the masthead light under sail. One that is not making way, as at anchor or moored, shows a white light all round. A boat engaged in fishing shows green over white. The lights of the other states, such as not under command or aground, are not drawn.
- A vessel at anchor or moored has no wake. The speed sets the length of the wake and the bow wave.

The rest is guessed from how such vessels usually look: the shapes, the layout of the deck, the colours, whether a cargo ship carries containers or bulk, and the colours of the containers. The guesses are picked from the vessel's MMSI, its radio number, so a ship looks the same to everyone and every time. Until a vessel has sent its type and size it is drawn as a plain boat of the usual size, and when they come it grows to its own size over a second.

## The side panel

The Vessels section sits between Aircraft and Trains and appears once the server has sent its first list. It lists the vessels on the map, those making way first, with their kind and their speed, or whether they are moored or at anchor. The search box finds them by name, MMSI or call sign, and opens the section when it finds one. A click on one, in the list or on the map, opens its page: its type, flag, destination, speed, course, heading, size, draught, call sign, MMSI and IMO number, and when it was last heard. The flag comes from the first three digits of the MMSI, and is shown only for the countries whose digits are certain. `Esc` or the back button closes the page, and `?vessels=off` hides the vessels.

## What to expect

A moored ship reports its position only every 3 minutes, and its name and size every 6. So after the server connects, the vessels in port appear over a few minutes, and some show for a while as a plain boat with only their MMSI.

How many vessels near Porto are heard depends on whether one of aisstream.io's stations is in range, and this has not been checked yet. If none is, no vessels show, even with a key.

The page's code is in `public/vessels.js` (what each vessel is, its model, where it is between reports, its flag) and `public/app.js` (drawing them and the panel). On the server, `src/ais.mjs` holds the connection to aisstream.io and the table of vessels, and `src/hub.mjs` shares it with the open pages.
