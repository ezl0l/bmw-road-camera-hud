'use strict';

// Build the Russian package before running this test.
const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const app = path.resolve(__dirname, '../../dist/neoline_hud/source/javascript');
const { CameraDatabase, CameraSources, CameraWarnings } = require(path.join(app, 'cameras'));
const { RoutePath, routeCandidates } = require(path.join(app, 'route-path'));
const { BmwRoute } = require(path.join(app, 'bmw-route'));
const { WIDTH, HEIGHT, cardText, drawCard, hudPosition } = require(path.join(app, 'hud-card'));
const { Canvas } = require(path.join(app, 'kit/canvas'));
const { HMI_CONTEXT, language } = require(path.join(app, 'localization'));
const { formatDistance, formatSpeed } = require(path.join(app, 'units'));
const fonts = require(path.join(app, 'kit/fonts'));
const pack = require(path.join(app, 'kit/pack'));

const stored = pack.open(path.join(app, 'camera_data')).json('database.json');
const catalog = new CameraDatabase(stored);
assert.strictEqual(catalog.date, '2000-01-01');
assert.strictEqual(catalog.size, 2);
assert.strictEqual(catalog.read(0).flags, 0x87);
assert.deepStrictEqual(catalog.read(1).end, { lat: 56.105, lon: 0.1 });
assert.strictEqual(catalog.read(1).flags, 0x58);
const old = new CameraDatabase(Object.assign({}, stored, {
    version: 1, count: 1, records: catalog.records.slice(0, 24).toString('base64'),
}));
assert.strictEqual(old.read(0).flags, 0);
assert.strictEqual(formatSpeed(100, { speed: 'mph' }, 1), '62,1 ми/ч');
assert.deepStrictEqual(formatDistance(420, { distance: 'feet' }), { distance: '0,26', unit: 'ми' });
assert.deepStrictEqual(formatDistance(300, { distance: 'feet' }), { distance: '980', unit: 'фут' });
assert.deepStrictEqual(formatDistance(300, { distance: 'yards' }), { distance: '330', unit: 'ярд' });

function fix(metres, seconds, heading, speed, side) {
    return { lat: 56 + metres / 111195, lon: 60 + (side || 0) / 62180, heading, at: seconds * 1000, speed };
}
function camera(values) {
    return Object.assign({ id: 1, lat: 56, lon: 60, mode: 1, heading: 0, tolerance: 20, limit: 60,
        radius: 500, label: 'Стрелка' }, values);
}
function warningsFor(cameras) { return new CameraWarnings({ nearby: () => cameras }); }

const duplicate = catalog.read(0);
const originalSection = catalog.read(1);
const sources = new CameraSources(catalog, {
    size: 3,
    nearby: () => [
        Object.assign({}, duplicate, { type: 240 }),
        Object.assign({}, originalSection, { type: 242, end: null }),
        { id: 2, lat: 56, lon: 60, type: 242, label: 'Контроль средней скорости',
            mode: 0, end: null, radius: 400, limit: 0 },
    ],
});
assert.strictEqual(sources.size, 5);
assert.deepStrictEqual(sources.nearby(duplicate, 30000).map(camera => camera.id), [0, 1, 4]);
const mapatlasWarnings = new CameraWarnings(sources, () => assert.fail('point has no speed limit'));
assert.strictEqual(mapatlasWarnings.update(fix(-20, 1, 0, 72)).label, 'Контроль средней скорости');
assert.strictEqual(mapatlasWarnings.update(fix(20, 3, 0, 72)), null);
assert.strictEqual(mapatlasWarnings.section, null);

const point = camera({ flags: 0x87 });
let engine = warningsFor([point]);
assert.strictEqual(engine.update(fix(-420, 1, 180, 60)), null);
assert.strictEqual(engine.update(fix(-420, 2, 0, 60, 120)), null);
assert.strictEqual(engine.update(fix(-550, 3, 0, 60)), null);
let notice = engine.update(fix(-420, 4, 0, 60));
assert.strictEqual(notice.label, 'Стрелка');
assert.deepStrictEqual(cardText(notice).flags, ['Автобусная полоса', 'Перекрёсток', 'Разметка', 'Съёмка в спину']);
assert(Math.abs(notice.distance - 420) < 1);
assert.strictEqual(engine.update(fix(10, 5, 0, 60)), null);
assert.strictEqual(engine.update(fix(-10, 6, 0, 60)), null); // GPS jitter after passing a camera
engine = warningsFor([camera({ mode: 2 })]);
assert(engine.update(fix(120, 1, 180, 50)));

const section = camera({ end: fix(500, 0, 0, 0) });
engine = warningsFor([Object.assign({}, section, { flags: 0x08 })]);
assert.strictEqual(engine.update(fix(-20, 1, 0, 72)).label, 'Начало участка');
notice = engine.update(fix(20, 3, 0, 72));
assert.strictEqual(notice.label, 'До конца участка');
assert.deepStrictEqual(cardText(notice).flags, ['Переход']);
assert.strictEqual(notice.average, null);
notice = engine.update(fix(100, 7, 0, 72));
assert(Math.abs(notice.distance - 400) < 1);
assert.strictEqual(Math.round(notice.average), 72);
notice = engine.update(fix(150, 9.5, 0, null));
assert.strictEqual(notice.average, null);
assert.strictEqual(engine.update(fix(515, 13, 0, 50)), null);
engine = warningsFor([section]);
engine.update(fix(-15, 1, 0, 60));
assert.strictEqual(engine.update(fix(10, 10, 0, 60)), null); // stale positioning resets section entry
engine = warningsFor([section]);
assert.strictEqual(engine.update(fix(210, 1, 0, 60)), null); // starts in the middle

function bend(east, north, heading, at) { return fix(north, at, heading, 60, east); }
const polyline = [bend(0, 0), bend(0, 140), bend(250, 140), bend(250, -20)];
const afterBend = camera(Object.assign(bend(250, 30, 180, 0), { radius: 480 }));
const otherRoad = camera(Object.assign(bend(90, 75, 0, 0), { id: 2 }));
const pathOnBend = new RoutePath(polyline);
engine = warningsFor([afterBend, otherRoad]);
assert.strictEqual(warningsFor([afterBend]).update(bend(0, 30, 0, 1)), null);
let onRoad = bend(0, 0, 0, 1);
assert.strictEqual(engine.update(onRoad, pathOnBend.locate(onRoad)), null); // 500 m along the road, outside 480 m
onRoad = bend(0, 30, 0, 3);
notice = engine.update(onRoad, pathOnBend.locate(onRoad));
assert(notice && Math.abs(notice.distance - 470) < 2); // still facing north; the camera faces south
assert.strictEqual(pathOnBend.locate(bend(85, 140, 90, 2)), null); // stale fix cannot move the cursor backwards

const curvedSection = camera(Object.assign(bend(105, 140, 90, 0), { end: bend(250, 30) }));
const sectionPath = new RoutePath(polyline);
engine = warningsFor([curvedSection]);
onRoad = bend(95, 140, 90, 1);
assert.strictEqual(engine.update(onRoad, sectionPath.locate(onRoad)).label, 'Начало участка');
onRoad = bend(115, 140, 90, 3);
notice = engine.update(onRoad, sectionPath.locate(onRoad));
assert.strictEqual(notice.label, 'До конца участка');
assert(Math.abs(notice.distance - 245) < 2);
onRoad = bend(250, 100, 180, 7);
notice = engine.update(onRoad, sectionPath.locate(onRoad));
assert(Math.abs(notice.distance - 70) < 2);
assert.strictEqual(Math.round(notice.average), 60);
onRoad = bend(250, 20, 180, 10);
assert.strictEqual(engine.update(onRoad, sectionPath.locate(onRoad)), null);

assert(routeCandidates(Buffer.from('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).length > 0);
assert.deepStrictEqual(routeCandidates(Buffer.from([0xff, 0x00, 0x37])), []);
const encodedBend = Buffer.from(JSON.stringify({
    type: 'LineString', coordinates: polyline.map((p) => [p.lon, p.lat]),
}));

const hudSetting = require(path.join(app, 'kit/app-spec.json')).settings.find((s) => s.key === 'hudSize');
assert.strictEqual(hudSetting.default, 130);
for (const sizePercent of hudSetting.steps) {
    const place = hudPosition(0, 0, sizePercent);
    assert.strictEqual(place.x + place.w, 632);
    assert.strictEqual(place.y + place.h, 275);
    const canvas = new Canvas(place.w, place.h);
    const lines = [];
    canvas.text = (text, x, y, size, colour, opts) => { lines.push({ text, x, y, size, opts }); };
    for (let flags = 0; flags <= 255; flags++) {
        const card = cardText({ label: 'Стрелка', limit: 60, distance: 420, average: 64, flags });
        lines.length = 0;
        drawCard(canvas, card, 0, 0, place.scale, true);
        assert(lines.some(({ text }) => text === card.distance));
        assert(lines.some(({ text }) => text === card.average));
        assert(lines.every(({ text }) => !card.flags.includes(text)));
        for (const { text, x, y, size, opts } of lines) {
            const font = fonts.get(opts.font || 'label', size, text);
            for (const char of text) {
                const glyph = font.glyphs[char.codePointAt(0)] || font.glyphs[63];
                const top = y + glyph[5] * size / font.size;
                const bottom = top + glyph[3] * size / font.size;
                assert(top >= 0 && bottom <= place.h, text + ' must fit vertically');
            }
            if (opts.align === 'right') assert(canvas.textWidth(text, size, opts) <= x, text);
        }
    }
}

const source = path.join(app, 'app.js'), runtime = path.join(app, 'kit/mgu.js');
const client = path.join(app, 'cluster_render_client.js');
let impl, timer, overlay, now = 100;
class Renderer extends EventEmitter {
    connect() { this.ready = true; this.targets = 'panel:1920x720,hud:800x480'; overlay = this; }
    image(options) { this.options = options; return 1; }
    set() {}
    drop() { this.pixelsSent = null; }
    pixels(ref, rects, bytes) { this.pixelsSent = Buffer.from(bytes); return true; }
}
function hasPixel(frame, red, green, blue) {
    for (let i = 0; i < frame.length; i += 4) {
        if (frame[i] === red && frame[i + 1] === green && frame[i + 2] === blue && frame[i + 3] === 255) return true;
    }
    return false;
}
require.cache[runtime] = { exports: { run: (spec) => { impl = spec; } } };
require.cache[client] = { exports: { ClusterRender: Renderer } };
require(source);

async function integration() {
    const watches = new Map(), handlers = {};
    const values = { hud: true, overspeedKmh: 10, hudSize: 100, tripLog: true, adaptiveAlert: true, alertSeconds: 15 };
    let pause, screen, selectTab, render;
    const buttons = {};
    const setInterval = global.setInterval, hrtime = process.hrtime;
    process.hrtime = () => [Math.floor(now), (now % 1) * 1e9];
    const bg = {
        log: { warn: (message) => { throw new Error(message); } },
        settings: { get: (name) => values[name], onChange: (listener) => { handlers.settings = listener; } },
        signals: {
            watch: async (name, instance, events) => { watches.set(name, events); return { available: true, proxy: name }; },
            call: async () => ({ ExportRouteError: 0 }),
        },
        onPanic: (fn) => { pause = fn; },
    };
    try {
        global.setInterval = (callback) => { timer = callback; return { unref() {} }; };
        const state = impl.background(bg);
        global.setInterval = setInterval;
        await Promise.resolve();
        const nav = watches.get('de.bmw.infotainment.navigation.positioning.Positioning');
        const car = watches.get('de.bmw.infotainment.vehicle.Vehicle2');
        const guidance = watches.get('de.bmw.infotainment.navigation.guiding.Guidance');
        const routing = watches.get('de.bmw.infotainment.navigation.routing.Routing');
        let actual, approach, target;
        const real = new CameraWarnings(catalog);
        for (let i = 0; i < catalog.size; i++) {
            const item = catalog.read(i);
            if (item.type !== 1 || item.lat < 56 || item.lat > 58 || item.radius < 180) continue;
            const angle = item.heading * Math.PI / 180;
            const lat = item.lat - 150 * Math.cos(angle) / 111195;
            const lon = item.lon - 150 * Math.sin(angle) / (111195 * Math.cos(item.lat * Math.PI / 180));
            approach = { lat, lon, heading: item.heading, at: now * 1000, speed: 50 };
            real.clear();
            actual = real.update(approach);
            if (actual && actual.label === 'Стрелка' && actual.limit > 0) { target = item; break; }
        }
        assert(target);
        const driving = (kmh) => { car.statusCarSpeed2({ speedVehicleCentreOfGravity: kmh * 64 }); timer(); };
        car.statusCarSpeed2({ speedVehicleCentreOfGravity: 20 * 64 });
        nav.currentLocation({ coordinatesValid: true, latitude: approach.lat, longitude: approach.lon, heading: approach.heading });
        timer();
        assert.strictEqual(state.view().warning, null);
        now += 0.25;
        car.statusCarSpeed2({ speedVehicleCentreOfGravity: actual.limit * 64 });
        nav.currentLocation({ coordinatesValid: true, latitude: approach.lat, longitude: approach.lon, heading: approach.heading });
        timer();
        assert(state.view().warning && state.view().fix);
        assert.strictEqual(overlay.options.target, 'hud');
        assert(overlay.options.x > 340 && overlay.options.y + overlay.options.h < 280);
        assert(overlay.pixelsSent.some((value, i) => i % 4 === 3 && value > 0));
        assert.strictEqual(overlay.pixelsSent[3], 0);
        const routeIdentifier = { sessionID: 2, routeHandle: 4 };
        guidance.currentRoute(routeIdentifier);
        guidance.guidanceState('ACTIVE');
        guidance.guidingProvider('NONE');
        timer();
        const geojson = { type: 'LineString', coordinates: [[approach.lon, approach.lat], [target.lon, target.lat]] };
        routing.routeExported({ exportSuccess: true, routeIdentifier, referencingMethod: 'POLYLINE',
            encodedRoute: Buffer.from(JSON.stringify(geojson)) });
        now += 0.25;
        nav.currentLocation({ coordinatesValid: true, latitude: approach.lat, longitude: approach.lon, heading: approach.heading });
        timer();
        assert.strictEqual(state.view().roadMode, 'matched');
        assert(state.view().warning && Math.abs(state.view().warning.distance - 150) < 2);
        guidance.guidanceState('INACTIVE');
        now += 0.25;
        nav.currentLocation({ coordinatesValid: true, latitude: approach.lat, longitude: approach.lon, heading: approach.heading });
        timer();
        assert.strictEqual(state.view().roadMode, 'inactive');
        driving(actual.limit + 10 - 1 / 64);
        assert.strictEqual(state.view().flash, null);
        driving(actual.limit + 10);
        assert.strictEqual(state.view().flash, 'bright');
        const bright = overlay.pixelsSent;
        assert(hasPixel(bright, 255, 56, 47));
        now += 0.5;
        timer();
        const dim = overlay.pixelsSent;
        assert.strictEqual(state.view().flash, 'dim');
        assert(hasPixel(dim, 168, 70, 61));
        let changed = 0;
        for (let i = 0; i < bright.length; i += 4) {
            if (bright[i] === dim[i] && bright[i + 1] === dim[i + 1] && bright[i + 2] === dim[i + 2]) continue;
            const x = (i / 4) % WIDTH;
            const y = Math.floor(i / 4 / WIDTH);
            assert(x >= 164 && x <= 196 && y <= 82, 'only the limit ring should change');
            changed++;
        }
        assert(changed > 0);
        values.overspeedKmh = 13;
        handlers.settings('overspeedKmh');
        assert.strictEqual(state.view().flash, null);
        values.overspeedKmh = 0;
        handlers.settings('overspeedKmh');
        assert.strictEqual(state.view().flash, 'bright');
        driving(actual.limit);
        assert.strictEqual(state.view().flash, null);
        driving(actual.limit + 1 / 64);
        assert.strictEqual(state.view().flash, 'bright');
        now += 2.25;
        timer();
        assert.strictEqual(state.view().flash, null);
        assert(state.view().warning && overlay.pixelsSent);
        values.overspeedKmh = 10;
        now += 6;
        timer();
        assert.strictEqual(overlay.pixelsSent, null);
        assert.strictEqual(state.view().warning, null);

        car.statusCarSpeed2({ speedVehicleCentreOfGravity: 0 });
        const labels = {}, visible = {};
        let screenText = [], targets = [], picker;
        const settingsSpec = require(path.join(app, 'kit/app-spec.json')).settings;
        bg.settings.item = (key) => settingsSpec.find(item => item.key === key);
        bg.settings.shown = () => true;
        bg.settings.display = (key) => String(values[key] || bg.settings.item(key).default);
        bg.settings.set = (key, value) => { values[key] = value; handlers.settings(key); };
        const context = {
            background: state, settings: bg.settings,
            canvas(w, h) {
                screenText = [];
                targets = [];
                const cv = new Canvas(w, h), text = cv.text.bind(cv);
                cv.text = (value, ...args) => { screenText.push(value); return text(value, ...args); };
                cv.target = (_x, _y, _w, _h, run, key) => targets.push({ run, key });
                return cv;
            },
            sheet: (value) => { picker = value; },
            theme: () => ({ bg: '#141a21', text: '#ffffff', dim: '#bbc8d6' }),
            loop(_screen, _fps, callback) { render = callback; },
            onTab: (callback) => { selectTab = callback; },
            hideButton: (key) => assert.strictEqual(key, 'BTN_SECTION'),
            ui: {
                image: (key, cv) => { assert.strictEqual(key, 'MAIN_GFX'); screen = cv; },
                onClick: (key, fn) => { buttons[key] = fn; },
                text: (key, value) => { labels[key] = value; },
                visible: (key, value) => { visible[key] = value; },
            },
        };
        await impl.start(context);
        const pass = {
            time: 200000, type: 'Стрелка', lat: 56, lon: 60, limit: 60, speed: 73, source: 'horizon',
            analysis: { speed: [[-7000, 83], [0, 73], [1000, 65], [8000, 61]],
                track: [[-1000, 55.9999, 60], [1000, 56.0001, 60]],
                road: [[55.9995, 59.9998], [56, 60], [56.0005, 60]], complete: true },
        };
        state.journal.trips.unshift({ started: 100000, events: [
            Object.assign({}, pass, { time: 150000, analysis: undefined }), pass,
        ] });
        await selectTab(1);
        assert.strictEqual(labels.BTN_ACTION, 'Разбор');
        await buttons.BTN_ACTION();
        assert.strictEqual(labels.BTN_ACTION, 'К журналу');
        assert.strictEqual(visible.BTN_PAGE, true);
        assert(hasPixel(screen.d, 166, 196, 198), 'the detailed pass should draw the track');
        await buttons.BTN_PAGE();
        assert(!hasPixel(screen.d, 166, 196, 198), 'a legacy entry should show its summary');
        assert.strictEqual(visible.BTN_PAGE, false);
        await buttons.BTN_PREV();
        assert(hasPixel(screen.d, 166, 196, 198));
        const speedUnits = watches.get('de.bmw.infotainment.vehicle.Vehicle').statusNewCurrentUnitsStatusExt;
        const distanceUnits = watches.get('de.bmw.infrastructure.EnvironmentalInformation').UnitBN2020;
        speedUnits({ unitOfMeasurementSpeedometerDigital: 'MEILEN' });
        distanceUnits({ unitOfMeasurementMileage: 'KILOMETER' });
        assert.deepStrictEqual(state.units(), { speed: 'mph', distance: 'metric' });
        await render();
        assert(screenText.includes('Скорость, ми/ч'));
        assert(screenText.some(text => text.includes('Оценка 45,4 ми/ч · Лимит 37 ми/ч')));
        await selectTab(1);
        assert(screenText.includes('45,4 ми/ч') && screenText.includes('+8,1 ми/ч'));
        distanceUnits({ unitOfMeasurementMileage: 'MEILEN' });
        assert.deepStrictEqual(state.units(), { speed: 'mph', distance: 'feet' });
        speedUnits({ unitOfMeasurementSpeedometerDigital: 'SIGNAL_UNGUELTIG' });
        assert.deepStrictEqual(state.units(), { speed: 'mph', distance: 'feet' });
        speedUnits({ unitOfMeasurementSpeedometerDigital: 'DEFAULT' });
        distanceUnits({ unitOfMeasurementMileage: 'DEFAULT' });
        assert.deepStrictEqual(state.units(), { speed: 'kmh', distance: 'metric' });
        speedUnits({ unitOfMeasurementSpeedometerDigital: 'MEILEN' });
        distanceUnits({ unitOfMeasurementMileage: 'MEILEN' });
        values.speedUnit = 'kmh';
        values.distanceUnit = 'yards';
        assert.deepStrictEqual(state.units(), { speed: 'kmh', distance: 'yards' });
        values.distanceUnit = 'metric';
        assert.deepStrictEqual(state.units(), { speed: 'kmh', distance: 'metric' });
        await context.openAppSettings();
        assert(screenText.includes('Единицы и журнал'));
        targets.find(target => target.key === 'setting-speedUnit').run();
        assert.strictEqual(picker.open.key, 'speedUnit');
        picker.sub = 2;
        assert.strictEqual(picker.choose(), 'close');
        assert.strictEqual(values.speedUnit, 'mph');
        await targets.find(target => target.key === 'settings-diagnostics').run();
        assert(screenText.includes('База камер и диагностика'));
        values.speedUnit = 'kmh';
        await selectTab(1);
        assert.strictEqual(labels.BTN_ACTION, 'Разбор');
        await buttons.BTN_SECTION();
        assert.strictEqual(labels.BTN_ACTION, 'Показать пример');
        assert.strictEqual(visible.BTN_PREV, false);
        buttons.BTN_ACTION();
        assert(state.view().demo && overlay.pixelsSent);
        assert.strictEqual(state.view().demo.flags, 0x87);
        assert.strictEqual(state.view().flash, 'bright');
        values.hudSize = 130;
        handlers.settings('hudSize');
        assert.strictEqual(overlay.options.iw, 260);
        assert.strictEqual(overlay.options.w, overlay.options.iw);
        assert.strictEqual(overlay.options.x + overlay.options.w, 632);
        assert.strictEqual(overlay.pixelsSent.length, overlay.options.iw * overlay.options.ih * 4);
        values.hudSize = 100;
        handlers.settings('hudSize');
        assert.strictEqual(overlay.options.iw, WIDTH);
        buttons.BTN_ACTION();
        assert.strictEqual(state.view().demo.average, 64);
        assert.strictEqual(state.view().flash, null);
        const metricHud = overlay.pixelsSent;
        values.speedUnit = 'auto';
        values.distanceUnit = 'auto';
        handlers.settings('speedUnit');
        assert(!overlay.pixelsSent.equals(metricHud));
        assert.strictEqual(state.view().demo.limit, 60);
        assert.strictEqual(state.view().demo.average, 64);
        const { currentDisplayLanguage } = watches.get(HMI_CONTEXT);
        for (const [hmi, code, action, distance] of [
            ['ENGLISCH__US', 'en', 'Show demo', '1.2'],
            ['DEUTSCH', 'de', 'Demo anzeigen', '1,2'],
            ['FRANZOESISCH__CA', 'fr', 'Voir la démo', '1,2'],
            ['SPANISCH__US', 'es', 'Ver demostración', '1,2'],
            ['RUSSISCH', 'ru', 'Показать пример', '1,2'],
        ]) {
            currentDisplayLanguage(hmi);
            await render();
            assert.strictEqual(language(), code);
            assert.strictEqual(labels.BTN_ACTION, action);
            assert.strictEqual(cardText(state.view().demo).distance, distance);
            const imperial = cardText(state.view().demo, null, state.units());
            assert.strictEqual(imperial.limit, '37');
            assert.strictEqual(imperial.distance, code === 'en' ? '0.75' : '0,75');
            assert.strictEqual(imperial.speedUnit, code === 'ru' ? 'ми/ч' : 'mph');
        }
        if (process.env.NEOLINE_HUD_PREVIEW) fs.writeFileSync(process.env.NEOLINE_HUD_PREVIEW, screen.png());
        pause(true);
        assert.strictEqual(overlay.pixelsSent, null);
        pause(false);
        values.hud = false;
        handlers.settings('hud');
        assert.strictEqual(overlay.pixelsSent, null);
    } finally {
        process.hrtime = hrtime;
        global.setInterval = setInterval;
    }
}

async function nativeRoute() {
    const watchers = new Map(), calls = [];
    const signals = {
        watch: async (name, instance, handlers) => {
            assert.strictEqual(instance, 'Main_Instance');
            watchers.set(name.split('.').pop(), handlers);
            return { available: true, proxy: name };
        },
        call: async (proxy, method, params) => {
            calls.push([proxy.split('.').pop(), method, params]);
            return { ExportRouteError: 'NO_ERROR' };
        },
    };
    const bmw = new BmwRoute(signals, { warn: () => {} });
    bmw.start();
    await Promise.resolve();
    const guidance = watchers.get('Guidance'), routing = watchers.get('Routing');
    const key = { sessionID: 1, routeHandle: 2 };
    const fix = bend(0, 30, 0, 5);
    assert.strictEqual(bmw.locate(fix, 5000), null);
    assert.strictEqual(calls.length, 0);
    guidance.guidanceState('ACTIVE');
    guidance.guidingProvider('NONE');
    guidance.currentRoute(key);
    assert.strictEqual(bmw.locate(fix, 5250), null);
    assert.deepStrictEqual(calls, [['Routing', 'exportActiveRoute', { referencingMethod: 'POLYLINE' }]]);
    const response = { exportSuccess: true, routeIdentifier: key, referencingMethod: 3, encodedRoute: encodedBend };
    routing.routeExported(Object.assign({}, response, { routeIdentifier: { sessionID: 1, routeHandle: 1 } }));
    assert.strictEqual(bmw.locate(fix, 5500), null);
    routing.routeExported(response);
    const road = bmw.locate(fix, 5700);
    assert(road && Math.abs(road.approach(afterBend).distance - 470) < 2);
    guidance.guidanceState(1);
    assert.strictEqual(bmw.locate(fix, 6000), null);
    guidance.guidanceState('ACTIVE');
    guidance.guidingProvider('CAR_PLAY');
    assert.strictEqual(bmw.locate(fix, 7000), null);
    assert.strictEqual(calls.length, 1);
}

integration().then(nativeRoute).then(() => console.log('Road camera HUD: units, camera data, HUD alerts and BMW route matching passed'))
    .catch((error) => { console.error(error); process.exitCode = 1; });
