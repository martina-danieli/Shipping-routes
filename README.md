# Shipping routes

A web page that shows where a ship is likely to be over the next five days, when it should reach each port, and the wind and waves it will meet on the way.

It currently follows the heavy load carrier **Topaz Danube** (IMO 9812262) from London Gateway to Gibraltar, Port Said and the Strait of Hormuz.

## What is live and what is not

- **Weather is live.** The page asks [Open-Meteo](https://open-meteo.com/) for a new forecast every time it opens. No account or key is needed for non-commercial use.
- **The ship's position is not live.** It is the last report saved in `data/voyage.json`. The page works out where the ship should be now and says how old the report is.
- **Only Gibraltar is a destination declared by the ship.** Port Said and Hormuz are assumed.

## Update the position

Edit `fix` in `data/voyage.json` with the latest report and commit. Times are in UTC, speed is in knots, and west and south are negative.

```json
"fix": { "lat": 50.35169, "lon": -1.06022, "speed": 4.1, "course": 259, "time": "2026-12-24T07:34:00Z", "source": "MyShipTracking (AIS)" }
```

## Follow another ship

Change `vessel`, `departure`, `fix`, `declared` and `route` in the same file. `route` is a list of `[latitude, longitude]` points; give a point a `port` name to get an arrival time there, and `delayHours` for a stop such as a canal transit. Then run the tests, which check that the route does not cross land.

## Run it

```sh
npm start   # http://localhost:8000
npm test    # needs Node 20 or later
```

There is nothing to install or build.

## How the estimates work

- Speed defaults to the average since departure, because the reported speed can drop for a few hours in bad weather. You can change it on the page.
- Arrivals assume that speed all the way, plus 24 hours for the Suez Canal and no other stops. They do not allow for weather slowing the ship.
- Wind within 60° of the bow counts as a headwind, and within 60° of the stern as a tailwind.
- The route is simplified. **Do not use it for navigation.**

## Credits

Weather data by [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Coastlines from [Natural Earth](https://www.naturalearthdata.com/) (public domain), prepared by `scripts/build-land.mjs`.
