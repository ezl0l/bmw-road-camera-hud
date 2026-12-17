'use strict';

const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const { Canvas } = require('./kit/canvas');
const { button, frame } = require('./kit/gauges');
const pack = require('./kit/pack');
const { CameraDatabase, CameraSources, CameraWarnings, MAX_GAP } = require('./cameras');
const { BmwRoute } = require('./bmw-route');
const { BmwHorizon } = require('./bmw-horizon');
const { TripJournal } = require('./trip-journal');
const { drawJournal, drawPass } = require('./journal-view');
const { drawOverview } = require('./app-view');
const { drawSettings } = require('./settings-view');
const { conditionOf } = require('./kit/car');
const { HMI_CONTEXT, setDisplayLanguage, language, t } = require('./localization');
const { bmwUnit, displayUnits } = require('./units');
const { ClusterRender } = require('./cluster_render_client');
const { cardText, drawCard, hudPosition } = require('./hud-card');

const NAV = 'de.bmw.infotainment.navigation.positioning.Positioning';
const VEHICLE = 'de.bmw.infotainment.vehicle.Vehicle2';
const VEHICLE_UNITS = 'de.bmw.infotainment.vehicle.Vehicle';
const ENVIRONMENT = 'de.bmw.infrastructure.EnvironmentalInformation';
const CONDITION = 'de.bmw.infrastructure.VehicleCondition';
const SPEED_MAX_AGE = 2000;
const FLASH_HALF_PERIOD = 500;
const DEMOS = [
    { label: 'Стрелка', limit: 60, distance: 420, average: null, flags: 0x87, speed: 72 },
    { label: 'До конца участка', limit: 60, distance: 1200, average: 64, speed: 64 },
];

function mono() {
    const time = process.hrtime();
    return time[0] * 1000 + time[1] / 1e6;
}

function field(object, name, depth) {
    if (!object || typeof object !== 'object' || depth < 0) return undefined;
    if (Object.prototype.hasOwnProperty.call(object, name)) return object[name];
    for (const key of Object.keys(object)) {
        const value = field(object[key], name, depth - 1);
        if (value !== undefined) return value;
    }
}

function position(payload, at) {
    const coordinate = payload && (payload.position || payload);
    if (field(coordinate, 'coordinatesValid', 5) !== true) return null;
    const lat = field(coordinate, 'latitude', 5), lon = field(coordinate, 'longitude', 5);
    const heading = field(payload, 'heading', 2);
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) return null;
    return {
        lat, lon, at,
        heading: Number.isFinite(heading) && heading >= 0 && heading <= 360 ? heading % 360 : null,
    };
}

function loadPack(name, folders, log) {
    for (const folder of folders) {
        const base = path.join(folder, name);
        if (!fs.existsSync(base + '.pack') && !fs.existsSync(path.join(base, 'database.json'))) continue;
        try {
            return new CameraDatabase(pack.open(base).json('database.json'));
        } catch (error) {
            log.warn(name + ': ' + error.message);
        }
    }
    return null;
}

function background(bg, preview) {
    const { log, settings, signals } = bg;
    const folders = !preview && bg.dataDir ? [bg.dataDir, __dirname] : [__dirname];
    const primary = loadPack('camera_data', folders, log);
    const mapatlas = loadPack('mapatlas_data', [__dirname], log);
    const database = mapatlas ? new CameraSources(primary, mapatlas) : primary;
    const journal = new TripJournal(!preview && bg.dataDir ? bg.dataDir : null, log);
    const tracker = database && new CameraWarnings(database, (event, geometry) => {
        if (settings.get('tripLog') === true)
            journal.record(event, Date.now() - Math.max(0, mono() - event.at), geometry);
    });
    const bmw = !preview && tracker ? new BmwRoute(signals, log) : null;
    const horizon = !preview && tracker ? new BmwHorizon(signals, log, mono) : null;
    const cr = new ClusterRender('neoline_hud');
    let canvas = null;
    let match = null, raw = null, speed = null, speedAt = -Infinity, lastFix = null;
    let paused = false, demoUntil = 0, demoIndex = -1, warning = null, demo = null, speedFeed = null, positionFeed = null;
    let layer = 0, lastPlace = null, lastKey = '', retryAt = 0, sentAt = 0;
    let flashStarted = null, flash = null;
    let roadMode = 'inactive';
    let condition, conditionAt = -Infinity;
    let bmwSpeed, bmwDistance;
    const units = () => displayUnits(settings, bmwSpeed, bmwDistance);

    function drop() {
        const ref = layer;
        layer = 0;
        lastPlace = null;
        lastKey = '';
        if (ref) cr.drop(ref);
    }

    function retry(ref, reason) {
        if (ref !== layer || !layer) return;
        log.warn('HUD camera layer: ' + reason);
        retryAt = mono() + 5000;
        drop();
    }

    cr.on('ready', () => { lastKey = ''; sentAt = 0; });
    cr.on('refused', (op, ref, reason) => retry(ref, op + ': ' + reason));
    cr.on('layer', (ref, state, reason) => {
        if (ref !== layer) return;
        if (state === 'error') retry(ref, reason || state);
    });

    function draw(card, at) {
        if (!card || paused || settings.get('hud') !== true) { drop(); return; }
        if (!cr.ready || at < retryAt) return;
        // The iDrive 7 HUD is an 800 × 480 scene. This slot is above the default navigation card.
        if (typeof cr.targets === 'string' && !/(?:^|,)\s*hud:800x480(?:\s*,|\s*$)/.test(cr.targets) && cr.targets.indexOf('hud:') !== -1) return;
        const place = hudPosition(settings.get('hudX'), settings.get('hudY'), settings.get('hudSize'));
        const { x, y, w, h, scale } = place;
        if (!canvas || canvas.w !== w || canvas.h !== h) {
            drop();
            canvas = new Canvas(w, h);
        }
        if (!layer) {
            layer = cr.image({
                target: 'hud', klass: 'overlay', x, y, w, h,
                iw: w, ih: h, fps: 4, sampling: 'bilinear',
            });
            if (!layer) { retryAt = at + 5000; return; }
        }
        if (!lastPlace || lastPlace.x !== place.x || lastPlace.y !== place.y) {
            cr.set(layer, { x, y });
            lastPlace = place;
        }
        const key = JSON.stringify(card);
        if (key === lastKey && at - sentAt < 1000) return;
        if (key !== lastKey) {
            canvas.clear();
            drawCard(canvas, card, 0, 0, scale, true);
        }
        if (cr.pixels(layer, null, Buffer.from(canvas.d.buffer))) {
            sentAt = at;
            lastKey = key;
        }
    }

    const readSpeed = (data) => {
        const value = data && data.speedVehicleCentreOfGravity;
        speed = Number.isFinite(value) && value >= 0 && value < 65535 ? value / 64 : null;
        speedAt = mono();
    };
    const watch = (iface, instance, handlers, options) => signals.watch(iface, instance, handlers, log, options);

    if (!preview) {
        watch(HMI_CONTEXT, 'HMI_CID', {
            currentDisplayLanguage: setDisplayLanguage,
        }).catch((error) => log.warn('display language: ' + error));
        watch(VEHICLE_UNITS, '1', {
            statusNewCurrentUnitsStatusExt(data) {
                const unit = bmwUnit(field(data, 'unitOfMeasurementSpeedometerDigital', 2));
                if (unit !== undefined) bmwSpeed = unit;
            },
        }).catch((error) => log.warn('speed units: ' + error));
        watch(ENVIRONMENT, '1', {
            UnitBN2020(data) {
                const unit = bmwUnit(field(data, 'unitOfMeasurementMileage', 2));
                if (unit !== undefined) bmwDistance = unit;
            },
        }).catch((error) => log.warn('distance units: ' + error));
        watch(NAV, 'Main_Instance', {
            currentLocation: (data) => { match = position(data, mono()); },
            rawPositionData: (data) => { raw = position(data, mono()); },
        }, { pollMs: 1200 }).then((feed) => { positionFeed = feed; }).catch((error) => log.warn('position: ' + error));
        watch(VEHICLE, '1', { statusCarSpeed2: readSpeed }, { pollMs: 1200 })
            .then((feed) => { speedFeed = feed; }).catch((error) => log.warn('speed: ' + error));
        watch(CONDITION, '1', {
            VehicleCondition: (data) => { condition = conditionOf(data && data.statusConditionVehicle); conditionAt = mono(); },
        }).catch((error) => log.warn('vehicle state: ' + error));
        if (bmw) bmw.start();
        if (horizon) horizon.start();
        cr.connect();
    }

    function tick() {
        const at = mono();
        const drivingSpeed = (speedFeed && !speedFeed.available) || at - speedAt > SPEED_MAX_AGE ? null : speed;
        if (drivingSpeed !== null && drivingSpeed > 2) demoUntil = 0;
        demo = at < demoUntil ? DEMOS[demoIndex] : null;
        const usable = (fix) => fix && fix.heading !== null && at - fix.at <= MAX_GAP;
        const fix = positionFeed && !positionFeed.available ? null : usable(match) ? match : usable(raw) ? raw : null;
        const enabled = !paused && settings.get('hud') === true;
        const recording = !!tracker && !paused && !preview && settings.get('tripLog') === true;
        const needed = enabled || recording;
        const route = bmw && needed ? bmw.locate(fix, at) : null;
        const road = route || (horizon && needed ? horizon.locate(fix, at) : null);
        roadMode = route ? 'matched' : road ? 'horizon' : bmw ? bmw.status(null) : 'inactive';
        const wall = Date.now();
        if (recording) {
            const ended = at - conditionAt < 5000 && (condition <= 7 || condition === 12) && !(drivingSpeed > 3);
            journal.observe(drivingSpeed, at, wall, ended);
            journal.trace(at, drivingSpeed, speedAt, fix);
        } else journal.finish(wall);
        if (!fix || !needed) {
            if (tracker && lastFix) tracker.clear();
            warning = null;
            lastFix = null;
        } else if (tracker && fix !== lastFix) {
            const seconds = settings.get('adaptiveAlert') === true ? settings.get('alertSeconds') : null;
            const detected = tracker.update(Object.assign({}, fix, { speed: drivingSpeed }), road, seconds);
            warning = enabled ? detected : null;
            lastFix = fix;
        }
        const displayed = demo || warning;
        const measuredSpeed = demo ? demo.speed : drivingSpeed;
        const limit = displayed && displayed.limit;
        const excess = Number.isFinite(measuredSpeed) && limit > 0 ? measuredSpeed - limit : 0;
        const threshold = settings.get('overspeedKmh');
        if (excess > 0 && excess >= threshold) {
            if (flashStarted === null) flashStarted = at;
            flash = Math.floor((at - flashStarted) / FLASH_HALF_PERIOD) % 2 === 0 ? 'bright' : 'dim';
        } else {
            flashStarted = null;
            flash = null;
        }
        const output = demo && drivingSpeed !== null && drivingSpeed <= 2 ? demo : warning;
        draw(output && cardText(output, output === displayed ? flash : null, units()), at);
    }

    settings.onChange((key) => {
        if (['hud', 'hudSize', 'hudX', 'hudY', 'adaptiveAlert', 'alertSeconds', 'overspeedKmh', 'tripLog',
            'speedUnit', 'distanceUnit'].includes(key)) tick();
    });
    if (bg.onPanic) bg.onPanic((on) => {
        paused = on;
        if (on) demoUntil = 0;
        tick();
    });
    const timer = setInterval(tick, 250);
    timer.unref();
    return {
        database,
        journal,
        units,
        view: () => ({ warning, demo, flash, roadMode, renderer: cr.ready, fix: !!lastFix, paused }),
        demo() {
            if (speed !== null && mono() - speedAt < SPEED_MAX_AGE && speed > 2) return;
            demoIndex = (demoIndex + 1) % DEMOS.length;
            demoUntil = mono() + 10000;
            flashStarted = null;
            tick();
        },
    };
}

mgu.run({
    background,
    async start(ctx) {
        const { ui, settings } = ctx;
        // The desktop preview only calls start. The MGU supplies the running background.
        const bg = Object.prototype.hasOwnProperty.call(ctx, 'background') ? ctx.background : background(ctx, true);
        const tabs = ['Обзор', 'Журнал'];
        const actions = { overview: 'Показать пример', journal: 'Разбор', pass: 'К журналу', settings: 'Назад' };
        let page = 'overview', journalPage = 0, journalPages = 0;
        let lastPage = 'overview', diagnostics = false;
        let visibleEntries = [], selectedPass = null, entries = [], passIndex = -1;
        let barState = '', barLanguage;

        const openPass = (entry) => {
            if (!entry) return;
            selectedPass = entry;
            page = 'pass';
            return render();
        };
        const select = (tab) => {
            if (tab === 0) page = 'overview';
            if (tab === 1) {
                if (page === 'overview') journalPage = 0;
                page = 'journal';
            }
            return render();
        };
        const step = (by) => {
            if (!canStep(by)) return;
            if (page === 'journal') journalPage += by;
            else selectedPass = entries[passIndex + by];
            return render();
        };
        const canStep = (by) => page === 'journal'
            ? journalPage + by >= 0 && journalPage + by < journalPages
            : page === 'pass' && passIndex >= 0 && passIndex + by >= 0 && passIndex + by < entries.length;
        function canvasForPage() {
            const units = bg && bg.units ? bg.units() : displayUnits(settings);
            const state = bg ? bg.view() : {};
            if (page === 'settings') {
                return drawSettings(ctx, diagnostics, render, () => {
                    diagnostics = !diagnostics;
                    return render();
                }, state, bg && bg.database);
            }
            if (page === 'journal') {
                const result = drawJournal(ctx, bg && bg.journal, journalPage, openPass, units);
                journalPage = result.page;
                journalPages = result.pages;
                visibleEntries = result.entries;
                return result.canvas;
            }
            if (page === 'pass') {
                entries = [];
                for (const trip of bg && bg.journal ? bg.journal.trips : []) entries.push(...trip.events.slice().reverse());
                passIndex = entries.indexOf(selectedPass);
                return drawPass(ctx, selectedPass, units);
            }
            return drawOverview(ctx, state, bg && bg.database, settings.get('hud') === true, units);
        }

        const render = () => {
            if (page === 'settings' && ctx.display && !ctx.display.ownable()) page = lastPage;
            const cv = canvasForPage();
            const theme = ctx.theme();
            const overview = page === 'overview';
            frame(cv, theme, tabs.map((tab) => t(tab)), overview ? 0 : page === 'settings' ? 2 : 1);
            if (cv.own && (canStep(-1) || canStep(1))) {
                button(cv, theme, 1400, 83, 60, 42, '<', () => step(-1), { busy: !canStep(-1) });
                button(cv, theme, 1472, 83, 60, 42, '>', () => step(1), { busy: !canStep(1) });
            }
            const kitBar = ctx.display ? ctx.display.ownable() : !!cv.own;
            const nextBarState = [page, kitBar, canStep(-1), canStep(1)].join('/');
            if (nextBarState !== barState || barLanguage !== language()) {
                if (barLanguage !== language()) {
                    barLanguage = language();
                    if (ctx.refreshSettings) ctx.refreshSettings().catch((error) => ctx.log.warn('settings language: ' + error));
                }
                barState = nextBarState;
                ui.text('BTN_ACTION', t(actions[page]));
                ui.text('BTN_SECTION', overview ? t('Журнал камер') : t('Обзор'));
                ui.text('BTN_PREV', t('Новее'));
                ui.text('BTN_PAGE', t('Раньше'));
                ui.text('BTN_SETTINGS', t('Настройки'));
                ui.visible('BTN_PREV', !kitBar && canStep(-1));
                ui.visible('BTN_PAGE', !kitBar && canStep(1));
            }
            return ui.image('MAIN_GFX', cv);
        };
        ui.onClick('BTN_ACTION', () => {
            if (page === 'settings') { page = lastPage; return render(); }
            if (page === 'journal') return openPass(visibleEntries[0]);
            if (page === 'pass') return select(1);
            if (bg) bg.demo();
            return render();
        });
        ui.onClick('BTN_SECTION', () => select(page === 'overview' ? 1 : 0));
        ui.onClick('BTN_PREV', () => step(-1));
        ui.onClick('BTN_PAGE', () => step(1));
        ctx.openAppSettings = () => {
            if (page !== 'settings') {
                lastPage = page;
                diagnostics = false;
                page = 'settings';
            }
            return render();
        };
        ctx.onTab(select);
        ctx.hideButton('BTN_SECTION');
        ctx.loop('MAIN', 4, render);
        await render();
    },
});
