# The trains and the Metro

No open service gives the positions of CP's trains or of Metro do Porto's trams, so the page estimates them from the timetables. Nothing is fetched for them. They are a stand-in until real positions can be had.

`public/trains.js` holds each line's usual pattern: where its trains come from and go to, where they stop, and how often they run in the morning and evening peaks, the rest of the day, the evening and at weekends. From that it works out each day's trains. A train is drawn where that timetable puts it: it speeds up and slows down like a train, runs at its line's speed between stations, and waits at each stop. The clock is the same for everyone, so every visitor sees the same trains.

## The railway

The lines are the Urbanos do Porto (Aveiro, Braga, Guimarães, Marco de Canaveses, and the Linha de Leixões to Leça do Balio), the Alfa Pendular and Intercidades to Lisbon, the regional trains to the Minho and the Douro, and freight between Contumil and Leixões. The patterns are approximations of the published timetables, not the timetables themselves, so a train on the map may be some minutes off the real one. Late and cancelled trains are not known.

The routes follow the tracks of the map. Tracks in tunnels are in the map file and marked as such: a train runs through them out of sight, and the map only hints at them with a dashed line. Trains going opposite ways keep to separate tracks wherever there are two.

Two things are simplified. The Aveiro trains start from São Bento and turn round at Campanhã; here they are shown from Campanhã on. The trains to Leça do Balio leave the map east of Campanhã and come back onto it at São Gemil, so they are shown only on the Linha de Leixões.

## The Metro

Metro do Porto's six lines, A to F, are estimated the same way, each from its usual interval. The trams run on the surface outside the centre and out of sight in the tunnels under it. Close up a tram is drawn as it looks, pale grey with yellow ends. From further away each car is a short bar in its line's colour.

[Live LPPT](https://lppt.live) places Lisbon's Metro from the waiting times that Metropolitano de Lisboa publishes. No such open service was found for Metro do Porto, so here the Metro stays an estimate.

## The labels

A train's label is a small tag with a letter in a white disc and the place the train is going to. On the railway the tag is in the colour of the kind of train and the letter stands for the kind: U for Urbano, A for Alfa Pendular, I for Intercidades, R for Regional and C for cargo. A freight train shows only its letter. On the Metro the tag is in the line's colour and the letter is the line's, A to F.

The Trains section of the side panel has the key to the letters, how many trains and trams are on the map, and how their places are worked out.
