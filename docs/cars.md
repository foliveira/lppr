# The cars

No free service gives the positions of real cars, so the page makes them up. It does not ask any server for them.

The map file says, for each main road, whether it is one-way, how many lanes it has and its speed limit. These come from OpenStreetMap. Where a road has no lane count or no limit, the page uses a usual value for that kind of road.

The number of cars and their speed follow the clock in Porto. Working days have a peak around 08:30 and another around 18:00. Nights and weekends are quieter. A car drives on the right, follows its road, and at the end picks one of the roads that continue from there. Where the road leaves the map or enters a tunnel, the car fades out and a new one appears somewhere else. On a bridge the cars are drawn up on its deck.

Cars do not stop at lights or for each other. They appear only when you zoom in a little.

The code is in `public/cars.js`. The airport's own vehicles on the apron are real and come from the plane feed (see [The live data](api.md#the-airports-vehicles)).
