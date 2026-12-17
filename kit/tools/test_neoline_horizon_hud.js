'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const app = path.resolve(__dirname, '../../dist/neoline_hud/source/javascript');
const { BmwHorizon, decodeShape, id, readLinks, stitch } = require(path.join(app, 'bmw-horizon'));
const { CameraDatabase, CameraWarnings, alertDistance } = require(path.join(app, 'cameras'));
const { RoutePath } = require(path.join(app, 'route-path'));
const { TripJournal } = require(path.join(app, 'trip-journal'));
const pack = require(path.join(app, 'kit/pack'));

function point(east, north, heading = 0, at = 0, speed = 72) {
    return { lat: 56 + north / 111195, lon: 60 + east / 62180, heading, at, speed };
}

function descriptor(value) {
    const [productId, updateRegionId, tileId, linkId] = value.split(':').map(Number);
    return { tileDescriptor: { productId, updateRegionId, tileId }, linkId };
}

function makeLink(key, length, positive) {
    return { linkDescriptor: descriptor(key), length: Math.round(length * 100), isPositiveDirection: positive };
}

function shapeRow(link, entries) {
    return { linkDescriptor: link.linkDescriptor, attributeMap: new Map([[7, entries.map((entry) => ({
        range: entry.range,
        value: { coordinateListValue: entry.points.map((p) => ({
            coordinatesValid: true, latitude: p.lat, longitude: p.lon,
        })) },
    }))]]) };
}

function endpoints(link, a, b) {
    return shapeRow(link, [
        { range: { start: 0, end: 0 }, points: [a] },
        { range: { start: link.length, end: link.length }, points: [b] },
    ]);
}

function camera(a, fields) {
    return Object.assign({ id: 1, type: 1, heading: 0, mode: 1, tolerance: 20,
        radius: 400, label: 'Стрелка', limit: 60, flags: 4 }, a, fields);
}

async function nativeGeometry(links, shapes, here) {
    let now = 1000, watch, requests = 0;
    const available = { available: true, proxy: {} };
    const byId = new Map(shapes.map((row) => [id(row.linkDescriptor), row]));
    const signals = {
        watch: async (service, instance, handlers) => {
            assert.strictEqual(service, 'de.bmw.infotainment.navigation.mapdata.MapData');
            assert.strictEqual(instance, 'Main_Instance');
            watch = handlers;
            return available;
        },
        call: async (proxy, method, params) => {
            assert.strictEqual(proxy, available.proxy);
            assert.strictEqual(method, 'getDataAttributesForLinks');
            assert.deepStrictEqual(params.attributeFilter, [{ attributeId: 7, liveLayerProductIds: [] }]);
            assert(params.linkFilter.length <= 32 && params.linkFilter.every((x) => x.isPositiveDirection));
            requests++;
            return { LinkRequestError: 'NO_ERROR', linksAttributes: params.linkFilter.map((f) =>
                byId.get(id(f.linkDescriptor))).filter(Boolean) };
        },
    };
    const bmw = new BmwHorizon(signals, { warn: () => {} }, () => now);
    bmw.start();
    await Promise.resolve();
    watch.mpp({ mainPathLinks: links });
    const first = Object.assign({}, here, { at: now });
    assert.strictEqual(bmw.locate(first, now), null);
    await Promise.resolve();
    await Promise.resolve();
    const road = bmw.locate(first, now);
    assert(road && road.source === 'horizon');
    assert.strictEqual(requests, 1);
    return { road, bmw, next(at) { now = at; }, watch, requests: () => requests };
}

async function syntheticHorizon() {
    const a = point(0, 0), b = point(0, 130), c = point(150, 130), d = point(150, 10);
    const links = [makeLink('1:1:1:11', 130, true), makeLink('1:1:1:12', 150, false),
        makeLink('1:1:1:13', 120, true)];
    const rows = [endpoints(links[0], a, b), endpoints(links[1], c, b), endpoints(links[2], c, d)];
    const { road, bmw, watch, next, requests } = await nativeGeometry(links, rows, point(0, 20));
    const trap = camera(point(150, 40), { heading: 180 });
    const otherRoad = camera(point(45, 93), { id: 2 });
    assert(Math.abs(road.approach(trap).distance - 350) < 2);
    assert.strictEqual(road.approach(otherRoad), null);

    next(2000);
    watch.mpp({ mainPathLinks: links.slice(1) });
    const advanced = bmw.locate(point(150, 90, 180, 2000), 2000);
    // An unrealistically large jump must not move the cursor ahead.
    assert.strictEqual(advanced, null);
    next(6500);
    const updated = bmw.locate(point(32, 130, 90, 6500), 6500);
    assert(updated && updated.track === road.track);
    assert(Math.abs(updated.approach(trap).distance - 208) < 2);
    assert.strictEqual(requests(), 1);
    next(10000);
    assert.strictEqual(bmw.locate(point(65, 130, 90, 10000), 10000), null);

    const normalized = readLinks({ mainPathLinks: links });
    const bad = endpoints(links[0], a, point(0, 45));
    assert.strictEqual(decodeShape(bad, normalized[0].length), null);
    const gap = new Map([[normalized[0].id, decodeShape(rows[0], 130)], [normalized[2].id, decodeShape(rows[2], 120)]]);
    assert.strictEqual(stitch(normalized, gap).parts.length, 1);
}

function captureRows(file) {
    return fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).map(JSON.parse);
}

async function savedReplay(drivingFile, geometryFile) {
    const driving = captureRows(drivingFile);
    const frames = driving.filter((r) => r.topic === 'mapdata.mpp');
    const changes = new Set(frames.map((r) => readLinks(r.data).map((l) => l.directed).join('|')));
    assert(changes.size > 1);
    assert(driving.some((r) => r.topic === 'guidance.state' && r.data === 'INACTIVE') &&
        driving.some((r) => r.topic === 'vehicle.speed' && r.data.speedVehicleCentreOfGravity > 5 * 64));
    const sample = JSON.parse(fs.readFileSync(geometryFile, 'utf8'));
    const links = sample.links.map((link) => makeLink(link.id, link.length / 100, link.positive));
    const byId = new Map(links.map((link) => [id(link.linkDescriptor), link]));
    const rows = sample.entries.map((entry) => shapeRow(byId.get(entry.id), entry.entries));
    const { road } = await nativeGeometry(links, rows, sample.current);
    const reachable = road.path.end - road.progress;
    assert(road.side < 5 && reachable > 300);
    const sampleSegment = road.path.segments.find((seg) => seg.from - road.progress > 180);
    assert(sampleSegment);
    const onSavedRoad = camera(sampleSegment.start, { mode: 0 });
    const fixture = { nearby: () => [onSavedRoad] };
    const fix = Object.assign({}, sample.current, { at: 1000, speed: 40 });
    assert.strictEqual(new CameraWarnings(fixture).update(fix, road, 15), null);
    const notice = new CameraWarnings(fixture).update(Object.assign({}, fix, { speed: 60 }), road, 15);
    assert(notice && Math.abs(notice.distance - (sampleSegment.from - road.progress)) < 2);
    const db = new CameraDatabase(pack.open(path.join(app, 'camera_data')).json('database.json'));
    const real = new CameraWarnings(db).update(Object.assign({}, sample.current, { at: 1000, speed: 40 }), road);
    console.log('Saved BMW trace:', frames.length + ' horizons,', changes.size + ' distinct chains,',
        links.length + ' geometry links,', Math.round(reachable) + ' m confirmed ahead;',
        'test camera shown at ' + Math.round(notice.distance) + ' m;',
        'Database at sample position: ' + (real ? real.label + ' ' + Math.round(real.distance) + ' m' : 'no matched alert'));
}

function journalTest() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'road-camera-journal-'));
    const log = { warn: (msg) => { throw Error(msg); } };
    try {
        const journal = new TripJournal(dir, log);
        const wp = new RoutePath([point(0, -180), point(0, 200)]);
        const tracked = camera(point(0, 0));
        const other = camera(point(35, 0), { id: 2 });
        const oncoming = camera(point(0, 0), { id: 3, heading: 180 });
        const dummy = camera(point(0, 0), { id: 4, type: 11 });
        const engine = new CameraWarnings({ nearby: () => [tracked, other, oncoming, dummy] },
            (event) => journal.record(event, 100000 + event.at));
        journal.observe(0, 500, 100500, false);
        assert.strictEqual(journal.trips.length, 0);
        journal.observe(68, 1000, 101000, false);
        let fix = point(0, -12, 0, 1000, 68);
        engine.update(fix, wp.locate(fix));
        assert.strictEqual(journal.active.events.length, 0);
        fix = point(0, 8, 0, 2000, 72);
        engine.update(fix, wp.locate(fix));
        assert.strictEqual(journal.active.events.length, 1);
        assert.deepStrictEqual(journal.active.events[0], {
            type: 'Стрелка', lat: 56, lon: 60, limit: 60, speed: 70.4, source: 'route', average: false, time: 101600,
        });

        const avg = camera(point(0, 0), { id: 9, type: 4, limit: 50, end: point(0, 100) });
        const sec = new CameraWarnings({ nearby: () => [avg] }, (event) => journal.record(event, 100000 + event.at));
        for (const [t, metres] of [[4000,-20],[6000,20],[8000,60],[10000,100],[11000,120]]) {
            const f = point(0, metres, 0, t, 72);
            sec.update(f, wp.locate(f));
        }
        assert.strictEqual(journal.active.events.length, 2);
        assert.strictEqual(journal.active.events[1].average, true);
        assert.strictEqual(journal.active.events[1].speed, 72);

        journal.observe(0, 15000, 115000, true);
        assert.strictEqual(journal.active, null);
        const loaded = new TripJournal(dir, log);
        assert.strictEqual(loaded.trips[0].events.length, 2);
        loaded.observe(30, 20000, 120000, false);
        assert.strictEqual(loaded.trips.length, 2);

        const estimates = [];
        const course = new CameraWarnings({ nearby: () => [tracked, other, oncoming] }, (e) => estimates.push(e));
        course.update(point(0, -15, 0, 1000, 75));
        course.update(point(0, 15, 0, 2500, 77));
        assert.strictEqual(estimates.length, 1);
        assert.strictEqual(estimates[0].source, 'course');
        course.update(point(0, -20, 0, 4000, 72));
        course.update(point(0, 20, 0, 9000, 72));
        assert.strictEqual(estimates.length, 1);

        const trace = new TripJournal(dir, log);
        trace.observe(65, 1000, 201000, false);
        const crossing = 10000;
        const shape = wp.pointsAround(180, 120);
        for (let at = 1000; at <= crossing; at += 500) {
            trace.trace(at, 66 + at / 1000, at, point(0, (at - crossing) / 50, 0, at));
        }
        trace.record({ type: 'Стрелка', lat: 56, lon: 60, limit: 60, speed: 76,
            source: 'horizon', average: false, at: crossing }, 200000 + crossing, shape);
        let detail = new TripJournal(dir, log).trips[0].events[0].analysis;
        assert.strictEqual(detail.complete, false);
        assert.strictEqual(detail.speed[0][0], -8000);
        assert.strictEqual(detail.speed[detail.speed.length - 1][0], 0);
        assert(detail.road.length >= 2 && detail.track.length > 1);
        for (let at = crossing + 500; at <= crossing + 8000; at += 500) {
            trace.trace(at, 76 - (at - crossing) / 1000, at, point(0, (at - crossing) / 50, 0, at));
        }
        const afterReplay = new TripJournal(dir, log);
        detail = afterReplay.trips[0].events[0].analysis;
        assert.strictEqual(detail.complete, true);
        assert.deepStrictEqual(detail.speed[detail.speed.length - 1], [8000, 68]);
        assert(detail.track.some((sample) => sample[0] > 0));
        const legacyTrip = afterReplay.trips.find((trip) => trip.started === 101000);
        assert.strictEqual(legacyTrip.events[0].analysis, undefined);
    } finally {
        for (const file of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, file));
        fs.rmdirSync(dir);
    }
}

function adaptiveTest() {
    assert.strictEqual(alertDistance(400, 60, 15), 250);
    assert.strictEqual(alertDistance(130, 120, 15), 500);
    assert.strictEqual(alertDistance(500, 0, 15), 100);
    assert.strictEqual(alertDistance(400, 300, 30), 2000);
    assert.strictEqual(alertDistance(400, null, 15), 400);
    assert.strictEqual(alertDistance(400, 60, null), 400);
    const tracked = camera(point(0, 0), { radius: 400 });
    const db = { nearby: () => [tracked] };
    const fallback = new CameraWarnings(db);
    assert(fallback.update(point(0, -250, 0, 1000, null), null, 15));
    for (const useRoad of [false, true]) {
        const road = new RoutePath([point(0, -510), point(0, 80)]);
        const engine = new CameraWarnings(db);
        function advance(distance, speed, at) {
            const fix = point(0, -distance, 0, at, speed);
            return engine.update(fix, useRoad ? road.locate(fix) : null, 15);
        }
        assert.strictEqual(advance(250, 40, 1000), null);
        assert(advance(245, 90, 2000));
        assert(advance(200, 20, 3000));
        assert(advance(65, 20, 4000));
        assert(advance(10, 20, 5000));
        assert.strictEqual(advance(-12, 20, 6000), null);
    }
}

syntheticHorizon().then(() => {
    journalTest();
    adaptiveTest();
    if (process.argv[2] && process.argv[3]) return savedReplay(process.argv[2], process.argv[3]);
}).then(() => console.log('Road camera HUD: horizon, adaptive distance, camera passes and journal trace passed'))
    .catch((error) => { console.error(error); process.exitCode = 1; });
