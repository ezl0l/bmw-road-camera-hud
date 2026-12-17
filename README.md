# Road Cameras for BMW iDrive 7

English · [Русский](README.ru.md)

Road Cameras shows traffic camera alerts on the BMW head-up display. It works offline and can alert you even when navigation is inactive.

## Install with MGU Store

1. In the Store’s source settings, add `ezl0l/bmw-road-camera-hud` and select the **Releases** channel. To add the source by URL, use the [direct catalog](https://raw.githubusercontent.com/ezl0l/bmw-road-camera-hud/main/catalog.json).
2. Refresh the app list and install **Road Cameras**. The app requires `mgu-deploy` 0.7.11 or later. The catalog also includes `cluster-render` for HUD output.
3. Open **Road Cameras → Show demo**. The HUD demo appears once the car confirms it is stationary.

The Store prepares the BMW SDK from a built-in app on the head unit. The package includes the [original camera database dated November 2, 2026](data/camera_data.pack) with 97,186 records, including 216 average-speed sections, and the [MapAtlas database](data/MAPATLAS.md) with 42,745 points across 40 European countries and 8,067 in the United States. The app searches both databases offline using the car’s position. To replace the original database, put your `camera_data.pack` in the app’s persistent `data/` directory and restart the app.

## iDrive display

The full-screen renderer puts **Overview**, **History**, and **Settings** in tabs across the top. In the standard view, use the bottom button to switch between Overview and History.

One package supports English, Russian, German, French, and Spanish. The interface and HUD cards follow the iDrive display language.

Starting in 0.6.5, **Speed units** and **Distance units** follow iDrive by default. You can also choose km/h or mph for speed, and km/m, mi/ft, or mi/yd for distance. The setting applies to the HUD, the iDrive display, and the History speed chart. Automatic mode uses metric units until it receives a unit preference from the car. The flashing threshold picker shows each choice in both km/h and mph.

![Road camera warning demo on the iDrive display](docs/screenshots/en/camera.png)

[Overview](docs/screenshots/en/overview.png) · [Average speed](docs/screenshots/en/average.png) · [Camera history](docs/screenshots/en/journal.png) · [Pass details](docs/screenshots/en/pass.png) · [Settings](docs/screenshots/en/settings.png)

The screenshots show demo scenarios in the 0.6.6 instrument-style interface, captured in the offline renderer. The database dates and matching mode are available under **Camera data and diagnostics**.

## Head-up display

Offline HUD screenshots at the default card size of 130%.

**Strelka speed camera.** The camera is 420 m ahead and the limit is 60 km/h. The ring is shown during the red phase of the speeding alert.

![Speed camera warning on the BMW head-up display](docs/screenshots/en/hud-camera.png)

**Average-speed section.** The section ends in 1.2 km, the limit is 60 km/h, and the measured average is 64 km/h.

![Average speed and distance to the end of the section on the BMW head-up display](docs/screenshots/en/hud-average.png)

[HUD example with miles and mph](docs/screenshots/en/hud-mph.png)

## How it works

The app runs in the background on the BMW head unit. It reads the car’s position and draws alerts on the right, above the standard navigation prompt. The HUD overlay stays hidden until there’s a camera ahead. You can turn off alerts or adjust their position in Settings. **Show demo** cycles through a fixed camera and an average-speed section on the iDrive display. On the HUD, the demo appears when the car confirms it is stationary.

**HUD card size** defaults to 130%. Settings offers 100%, 115%, 130%, and 140%. Resizing keeps the bottom and right edges anchored.

When available, the center display lists camera details such as bus lane, intersection, crosswalk, shoulder, parking, lane markings, and rear capture. The HUD shows the distance and limit, plus the measured average speed in an average-speed section.

The limit ring flashes red once a second when the car reaches the selected threshold above the limit. **Flashing threshold above the limit** ranges from 0 to 30 km/h and defaults to +10 km/h. At zero, any speed above the limit triggers flashing. The ring stops flashing if vehicle speed or the camera limit is unavailable.

When BMW navigation provides the active route geometry, the app checks the camera’s direction against the road segment near it and measures distance along the route. Without an active route, it uses BMW’s most probable path (`MapData.mpp`) and segment coordinates from attribute 7. The app requests coordinates in batches, follows each segment’s direction, and stops at missing or disconnected segments. If geometry is unavailable, the app matches cameras using position and heading and measures straight-line distance. The Overview screen shows which matching mode is active.

**Speed-based alert distance** is on by default. **Time to camera** ranges from 8 to 30 seconds and defaults to 15. The app multiplies current speed by that time and clamps the distance to 100–2,000 m. It uses the database’s distance if speed is unavailable or the setting is off. Slowing down after a card appears keeps it visible while the camera remains ahead.

For an average-speed section, the app calculates the average from vehicle speed after crossing the start. If both endpoints match the road, it measures the remaining distance along the road. Closely spaced parallel lanes can produce false matches because camera coordinates have limited precision. BMW’s predicted path can change after a turn, and alert distance depends on how much road geometry is available.

## Camera history

**History** groups entries by trip and shows the time, camera type, coordinates, estimated speed at the camera, the limit, and the amount above the limit. Use the arrows to browse. The app estimates speed from vehicle readings near the camera position. For average-speed sections, it saves the average for a complete measured pass. The flashing threshold controls the HUD only. History records passes that exceed the limit after rounding to 0.1 km/h.

Select an entry or choose **Details** to see a speed chart covering eight seconds before and after the pass. A map shows the camera position, the recorded track, and BMW road geometry when available. The chart marks the pass time and the speed limit. For average-speed sections, the pass time is measured at the end of the section. Older entries have summaries. The app keeps up to 300 detailed entries.

**Log speeding events** is on by default. A trip starts when the car moves and ends when drive readiness is switched off or after 15 minutes without movement. The app stores up to 20 trips locally in `camera-trips.json` in its OAP data directory. Entries are estimates based on vehicle sensors and the camera database.

## Build the package or use your own database

Run `python3 tools/build_store.py` to build a USB package with the bundled databases. Copy `dist/mgu-repo` to the root of a USB drive and select the app from the Store’s USB source. Install `cluster-render` before installing from USB. To build the package and catalog for GitHub Releases, run `python3 tools/build_store.py --public-release`. The output is in `dist/store/`.

To build with your own database or run the offline tests, set up a working copy of the [pinned iDrive 7 App Kit](https://github.com/cauliflowermossgrape/idrive7-apps/tree/3ec77496db8683bb3d24ad3ac6facb05022625c4). You’ll need Python 3 and Node.js.

```sh
git clone --filter=blob:none --no-checkout https://github.com/cauliflowermossgrape/idrive7-apps.git
git -C idrive7-apps checkout --detach 3ec77496db8683bb3d24ad3ac6facb05022625c4
cp -R apps/neoline_hud idrive7-apps/apps/
cp kit/tools/test_neoline* idrive7-apps/kit/tools/
cd idrive7-apps
```

Convert your database from the App Kit directory, then return to the project root to build the package.

```sh
python3 apps/neoline_hud/prepare_data.py /path/to/cameras.csv --date YYYY-MM-DD
cd ..
python3 tools/build_store.py --app-kit idrive7-apps \
  --camera-pack idrive7-apps/apps/neoline_hud/camera_data.pack
```

The converter accepts UTF-8 CSV files, including `.csv.gz` or `.csv.xz`. The [test CSV](testdata/cameras.csv) contains the header and two synthetic records. Leave `end_latitude` and `end_longitude` empty for a point camera. For an average-speed section, fill in both fields and set `type_code` to 4. Set `direction_mode_raw` to 0 for any direction, 1 for the specified direction, or 2 for both directions along the specified heading.

### MapAtlas for Europe and the United States

`data/mapatlas_data.pack` uses the May 21, 2024 snapshot and excludes 17 points reported inactive. The app identifies red-light cameras, average-speed points, and variable-limit cameras in the warning. MapAtlas supplies a single point for each average-speed location, so the warning shows the distance to that point. Calculating average speed through a section requires both endpoints. The app shows numerical limits for eligible fixed speed cameras with a constant limit. US and UK entries show camera alerts without numerical limits because the source units are uncertain. [MapAtlas / MapMetrics, CC BY 4.0](data/MAPATLAS.md).

To rebuild the dataset, download `catalog.json`, the GeoJSON files from the table of 40 European countries, and `US.geojson` into one directory. [MapAtlas downloads](https://mapatlas.eu/camera-index#download-the-data).

```sh
python3 tools/build_mapatlas.py /path/to/mapatlas-downloads --app-kit idrive7-apps
```

## Test without a car

From the App Kit checkout, build the offline preview with the test data. These tests run without the BMW SDK.

```sh
python3 apps/neoline_hud/prepare_data.py ../testdata/cameras.csv --date 2000-01-01
python3 kit/tools/build.py --language ru --preview-only neoline_hud
node kit/tools/test_neoline_hud.js
node kit/tools/test_neoline_horizon_hud.js
```

The `cluster_render_client.js` client comes from the iDrive 7 App Kit and is covered by its MIT license. [Client source](https://github.com/cauliflowermossgrape/idrive7-apps/blob/3ec77496db8683bb3d24ad3ac6facb05022625c4/apps/redline/cluster_render_client.js) · [App Kit license](LICENSE-App-Kit).
