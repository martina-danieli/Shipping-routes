# Shipping routes

A web page that shows where a ship is likely to be over the next five days, when it should reach each port, and the wind and waves it will meet on the way.

It currently follows the heavy load carrier **Topaz Danube** (IMO 9812262) from London Gateway to Gibraltar, Port Said and the Strait of Hormuz.

## What is live and what is not

- **Weather is live.** The page asks [Open-Meteo](https://open-meteo.com/) for a new forecast every time it opens. No account or key is needed for non-commercial use.
- **The ship's position is updated once a day.** A scheduled Claude task runs every morning before 8:00 Dubai time, follows `ISTRUZIONI.md`, saves the latest report in `data/voyage.json` and pushes it, until the ship arrives in Gibraltar. In open sea there may be no new report; the page then estimates where the ship should be and says how old the last one is.
- **Only Gibraltar is a destination declared by the ship.** Port Said and Hormuz are assumed.

## Update the position

```sh
node scripts/update-voyage.mjs --lat=48.83707 --lon=-6.05075 --speed=7.7 --course=246 --time=2026-12-25T14:04Z --eta=2026-12-31T07:00Z
```

Times are in UTC, speed is in knots, and west and south are negative. The script rejects reports that are older than the saved one, in the future, or impossibly far away. If the source gives only a position, replace `--speed` and `--course` with `--calculated --source="ShipNext (AIS)"`: the script works out the averages since the saved report, and the page labels them as calculated. Add `--arrived=Gibraltar` when the ship is in port. Then commit and push.

## Follow another ship

Change `vessel`, `departure`, `fix`, `declared` and `route` in the same file. `route` is a list of `[latitude, longitude]` points; give a point a `port` name to get an arrival time there, and `delayHours` for a stop such as a canal transit. Then run the tests, which check that the route does not cross land.

## Languages

The page is in English and Italian, with a switch at the top. It starts in the browser's language, or English if that is neither, and remembers the choice on that device. All the text is in `lib/i18n.js`; to add a language, copy a block there, translate it, and add a button with its code in `index.html`.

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
