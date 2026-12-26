# Shipping routes

A web page that shows where a ship is likely to be over the next five days, when it should reach each port, and the wind and waves it will meet on the way.

It currently follows the heavy load carrier **Topaz Danube** (IMO 9812262) from London Gateway to Gibraltar, Port Said and the Strait of Hormuz.

## Where the data comes from

`.github/workflows/update.yml` runs on GitHub four times a day (03:23, 09:23, 15:23 and 21:23 UTC, sometimes a little later). It needs no server or Claude session, and the only key is optional. It stops collecting only when the ship has stopped at the destination it declares, currently Gibraltar. If the ship declares another destination, the updates continue; for a port that is not in `route`, add it there so that the arrival can be recognised.

- **Position:** `scripts/fetch-position.mjs` asks [VesselAPI](https://vesselapi.com/) first, which gives the speed and course the ship itself reports. If that fails or has nothing new, it reads the ship's public ShipNext page. That page gives no speed or course, so the script works out the averages since the previous report, and the page labels them as calculated.
- **Wind, temperature and rain:** `scripts/fetch-weather.mjs` downloads MET Norway forecasts at more than a thousand points: every 1° around the next five days of the voyage, and every 2.5° along the whole route. The page draws the moving wind from them.
- **Gusts and waves:** the page asks [Open-Meteo](https://open-meteo.com/) when it opens, because MET Norway has neither for most of the route.
- **Route:** only Gibraltar is a destination declared by the ship. The path is simplified, and Port Said and Hormuz are assumed.

In open sea there may be no new report; the page then estimates where the ship should be and says how old the last one is. If a source fails, the workflow run is marked as failed and the page keeps the last data. To update at any time, open **Actions > Update ship and weather > Run workflow**.

To turn VesselAPI on, add its key as a repository secret called `VESSELAPI_KEY` (**Settings > Secrets and variables > Actions**). Without it, only ShipNext is used. The free plan allows 150 calls a month and the schedule uses up to 124. VesselAPI asks you to write to them before showing its data to the users of a product, so do that before adding the key.

MET Norway asks users of its service to say how they can be reached. To do so, add a repository variable called `CONTACT` with a web page or address.

## Update the position by hand

```sh
node scripts/update-voyage.mjs --lat=48.83707 --lon=-6.05075 --speed=7.7 --course=246 --time=2026-12-25T14:04Z --eta=2026-12-31T07:00Z
```

Times are in UTC, speed is in knots, and west and south are negative. The script rejects reports that are older than the saved one, in the future, or impossibly far away. If the source gives only a position, replace `--speed` and `--course` with `--calculated --source="ShipNext (AIS)"`: the script works out the averages since the saved report, and the page labels them as calculated. Add `--arrived=Gibraltar` when the ship is in port. Then commit and push.

## Follow another ship

Change `vessel`, `departure`, `fix`, `declared` and `route` in the same file. `route` is a list of `[latitude, longitude]` points; give a point a `port` name to get an arrival time there, and `delayHours` for a stop such as a canal transit. Then run the tests, which check that the route does not cross land.

## Search any ship (private)

`search/` is a separate page that looks up any ship by name, IMO or MMSI number and shows its last position, what the crew declares and the wind around it. It uses [VesselAPI](https://vesselapi.com/), whose terms do not allow showing its data to anyone else without written consent, so searches run only on your own computer. On the public site, `/search/` opens but says that searching is not available there; its Topaz Danube button works in both places.

```sh
npm run search   # http://localhost:8010, needs Node 20 or later
```

The first time, it asks for your VesselAPI key and saves it in `vesselapi-key.txt`, which git ignores. Never commit that file.

- The free plan has 150 calls a month, and the scheduled Topaz Danube updates can use up to 124 of them if they use the same account. A search is one call and a position is another. Searches are remembered for 24 hours and positions for 15 minutes, until you stop the program. Nothing about ships is saved on disk.
- VesselAPI receives ships near the coast best and has no satellite data, so ships in mid-ocean can be missing. It looks back 80 hours at most.
- Do not commit ship data or screenshots of it: this repository is public.
- Everything about VesselAPI is in `search/vesselapi.js`. To use another provider, such as Datalastic, replace that file with one that returns the same fields, and change the key's name and the provider's terms in `search/server.mjs`, `search/index.html` and `search/strings.js`.
- `search/land.json` is made by `scripts/build-land.mjs` with the `world` option.

## Languages

The page is in English and Italian, with a switch at the top. It starts in the browser's language, or English if that is neither, and remembers the choice on that device. All the text is in `lib/i18n.js` (`search/strings.js` for the ship search); to add a language, copy a block there, translate it, and add a button with its code in `index.html`.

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

Wind, temperature and rain based on data from [MET Norway](https://api.met.no/), interpolated; gusts and waves by [Open-Meteo](https://open-meteo.com/) (both CC BY 4.0). Coastlines from [Natural Earth](https://www.naturalearthdata.com/) (public domain), prepared by `scripts/build-land.mjs`.
