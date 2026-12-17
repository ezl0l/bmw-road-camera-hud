'use strict';

const RECORD_BYTES = { 1: 24, 2: 25 };
const COORD_SCALE = 10000;
const METRES_PER_DEGREE = 111195;
const RAD = Math.PI / 180;
const MAX_ALERT = 2000;
const MAX_GAP = 5000;
const SECTION = 4;
const MAPATLAS_SPOT = 240;
const MAPATLAS_CORRIDOR = 242;
const TURN_BACK = 105;
const PASS_GAP = 3500;
const PASS_SIDE = 18;
const OTHER_CONTROLS = new Set([7, 11, 48, 74, 76]); // posts, dummies, Platon, ambushes, parking
const MIN_ALERT = 100;

function angleDifference(a, b) { return Math.abs(((a - b + 540) % 360) - 180); }

function local(from, to) {
    const deltaLongitude = ((to.lon - from.lon + 540) % 360) - 180;
    return {
        x: deltaLongitude * METRES_PER_DEGREE * Math.cos((from.lat + to.lat) * RAD / 2),
        y: (to.lat - from.lat) * METRES_PER_DEGREE,
    };
}

function headingMatches(camera, heading) {
    if (camera.mode === 0) return true;
    const diff = angleDifference(camera.heading, heading);
    const tolerance = Math.max(12, Math.min(45, camera.tolerance || 20));
    return diff <= tolerance || (camera.mode === 2 && 180 - diff <= tolerance);
}

class CameraDatabase {
    constructor(data) {
        this.records = Buffer.from(data.records || '', 'base64');
        this.recordBytes = RECORD_BYTES[data.version];
        this.size = data.count;
        this.labels = data.labels || {};
        this.date = data.date;
        if (!this.recordBytes || !Number.isSafeInteger(this.size) || this.size <= 0 ||
            this.records.length !== this.size * this.recordBytes) throw new Error('invalid camera database');
    }

    read(i) {
        const b = this.records, p = i * this.recordBytes;
        const lat = b.readInt32LE(p) / COORD_SCALE, lon = b.readInt32LE(p + 4) / COORD_SCALE;
        const endLat = b.readInt32LE(p + 8) / COORD_SCALE, endLon = b.readInt32LE(p + 12) / COORD_SCALE;
        const type = b[p + 18];
        return {
            id: i, lat, lon, type, label: this.labels[type] || 'Камера',
            end: type === SECTION && (endLat || endLon) ? { lat: endLat, lon: endLon } : null,
            heading: b.readUInt16LE(p + 16), limit: b[p + 19], mode: b[p + 20],
            tolerance: b[p + 21], radius: b.readUInt16LE(p + 22),
            flags: this.recordBytes === RECORD_BYTES[2] ? b[p + 24] : 0,
        };
    }

    nearby(fix, radius) {
        const min = Math.floor((fix.lat - radius / METRES_PER_DEGREE) * COORD_SCALE);
        const max = Math.ceil((fix.lat + radius / METRES_PER_DEGREE) * COORD_SCALE);
        const lonMetres = METRES_PER_DEGREE * Math.max(0.001, Math.cos(fix.lat * RAD));
        const lonDelta = (radius + 12) / lonMetres;
        const lonMin = fix.lon - lonDelta, lonMax = fix.lon + lonDelta;
        const crossesDateline = lonMin < -180 || lonMax > 180;
        let lo = 0, hi = this.size;
        while (lo < hi) {
            const mid = Math.floor((lo + hi) / 2);
            if (this.records.readInt32LE(mid * this.recordBytes) < min) lo = mid + 1;
            else hi = mid;
        }
        const nearby = [];
        for (let i = lo; i < this.size && this.records.readInt32LE(i * this.recordBytes) <= max; i++) {
            const lon = this.records.readInt32LE(i * this.recordBytes + 4) / COORD_SCALE;
            if (crossesDateline || (lon >= lonMin && lon <= lonMax)) nearby.push(this.read(i));
        }
        return nearby;
    }
}

class CameraSources {
    constructor(primary, mapatlas) {
        this.primary = primary;
        this.mapatlas = mapatlas;
        this.offset = primary ? primary.size : 0;
        this.size = this.offset + mapatlas.size;
    }

    nearby(fix, radius) {
        const primary = this.primary ? this.primary.nearby(fix, radius) : [];
        const supplemental = [];
        for (const point of this.mapatlas.nearby(fix, radius)) {
            // Keep the original record when both sources locate the same type at the same coordinate.
            if (primary.some(camera => camera.lat === point.lat && camera.lon === point.lon && (
                (point.type === MAPATLAS_SPOT && camera.type !== SECTION && !OTHER_CONTROLS.has(camera.type)) ||
                (point.type === MAPATLAS_CORRIDOR && camera.end)
            ))) continue;
            point.id += this.offset;
            supplemental.push(point);
        }
        return primary.concat(supplemental);
    }
}

function alertDistance(radius, speed, seconds) {
    return Number.isFinite(speed) && speed >= 0 && Number.isFinite(seconds) && seconds > 0 ?
        Math.max(MIN_ALERT, Math.min(MAX_ALERT, speed * seconds / 3.6)) : radius;
}

function approaching(camera, fix, radius) {
    if (!headingMatches(camera, fix.heading)) return null;
    const { x, y } = local(fix, camera);
    const course = fix.heading * RAD, sin = Math.sin(course), cos = Math.cos(course);
    const ahead = x * sin + y * cos;
    const side = Math.abs(x * cos - y * sin);
    const distance = Math.hypot(x, y);
    if (ahead <= 0 || distance > radius || side > Math.min(95, 22 + ahead * 0.21)) return null;
    return { camera, distance, score: distance + side * 2.5 };
}

function sectionPosition(camera, fix) {
    const route = local(camera, camera.end);
    const here = local(camera, fix);
    const length = Math.hypot(route.x, route.y);
    if (length < 60) return null;
    return {
        along: (here.x * route.x + here.y * route.y) / length,
        side: Math.abs(here.x * route.y - here.y * route.x) / length,
        length,
        course: (Math.atan2(route.x, route.y) / RAD + 360) % 360,
    };
}

function coursePass(camera, previous, fix) {
    if (!headingMatches(camera, previous.heading) || !headingMatches(camera, fix.heading) ||
        angleDifference(previous.heading, fix.heading) > 40) return null;
    const course = fix.heading * RAD, sin = Math.sin(course), cos = Math.cos(course);
    const before = local(camera, previous), after = local(camera, fix);
    const from = before.x * sin + before.y * cos, to = after.x * sin + after.y * cos;
    if (from >= 0 || to < 0) return null;
    const part = -from / (to - from);
    const x = before.x + (after.x - before.x) * part, y = before.y + (after.y - before.y) * part;
    return Math.abs(x * cos - y * sin) <= PASS_SIDE ? part : null;
}

class CameraWarnings {
    constructor(db, onPass) {
        this.db = db;
        this.onPass = onPass;
        this.clear();
    }

    clear() {
        this.previous = null;
        this.previousRoad = null;
        this.chosen = null;
        this.chosenRadius = 0;
        this.section = null;
        this.passed = new Map();
        this.crossed = new Map();
    }

    emitPass(camera, speed, at, source, average, road, station) {
        const rounded = Math.round(speed * 10) / 10;
        if (this.onPass && rounded > camera.limit && camera.limit > 0) {
            const place = average ? camera.end : camera;
            this.onPass({ type: average ? 'Контроль средней скорости' : camera.label,
                lat: place.lat, lon: place.lon, speed: rounded, limit: camera.limit,
                at, source, average }, road && Number.isFinite(station) ? road.path.pointsAround(station, 120) : null);
        }
    }

    pointPasses(previous, fix, beforeRoad, road) {
        if (!this.onPass || !previous || fix.at - previous.at > PASS_GAP ||
            !Number.isFinite(previous.speed) || !Number.isFinite(fix.speed)) return;
        const dt = fix.at - previous.at;
        const vector = local(previous, fix), step = Math.hypot(vector.x, vector.y);
        const plausible = Math.max(12, Math.max(previous.speed, fix.speed) * dt / 3600 * 1.65 + 12);
        if (step < 1 || step > plausible) return;
        const routed = beforeRoad && road && beforeRoad.track === road.track;
        if ((beforeRoad || road) && !routed) return;
        if (routed && (road.progress <= beforeRoad.progress || road.progress - beforeRoad.progress > plausible)) return;
        for (const [key, until] of this.crossed) if (until <= fix.at) this.crossed.delete(key);
        const radius = Math.max(40, step + 30);
        for (const camera of this.db.nearby(fix, radius)) {
            if (camera.type === SECTION || camera.end || camera.limit <= 0 ||
                OTHER_CONTROLS.has(camera.type) || this.crossed.has(camera.id)) continue;
            let part = null;
            let station;
            if (routed) {
                const hit = beforeRoad.cameraPoint(camera, beforeRoad.progress, road.progress);
                if (hit && hit.progress > beforeRoad.progress && hit.side <= PASS_SIDE) {
                    station = hit.progress;
                    part = (hit.progress - beforeRoad.progress) / (road.progress - beforeRoad.progress);
                }
            } else part = coursePass(camera, previous, fix);
            if (part === null) continue;
            this.crossed.set(camera.id, fix.at + 25000);
            this.emitPass(camera, previous.speed + (fix.speed - previous.speed) * part,
                previous.at + dt * part, routed ? road.source : 'course', false, routed ? beforeRoad : null, station);
        }
    }

    update(fix, road, alertSeconds) {
        let previous = this.previous;
        let previousRoad = this.previousRoad;
        this.previous = fix;
        this.previousRoad = road;
        if (previous && (fix.at <= previous.at || fix.at - previous.at > MAX_GAP)) {
            this.chosen = null;
            this.section = null;
            previous = null;
            previousRoad = null;
        }
        this.pointPasses(previous, fix, previousRoad, road);
        for (const [id, until] of this.passed) if (until <= fix.at) this.passed.delete(id);
        const ahead = (camera) => {
            const distance = alertDistance(camera.radius, fix.speed, alertSeconds);
            const radius = this.chosen && this.chosen.id === camera.id ? Math.max(distance, this.chosenRadius) : distance;
            const candidate = road ? road.approach(camera, radius) : approaching(camera, fix, radius);
            return candidate && Object.assign(candidate, { radius });
        };

        if (!this.section && previous && this.chosen && this.chosen.end) {
            const camera = this.chosen;
            const sameRoad = road && previousRoad && road.track === previousRoad.track;
            const range = sameRoad ? road.section(camera) : null;
            const before = range ? previousRoad.positionIn(range) : sectionPosition(camera, previous);
            const after = range ? road.positionIn(range) : sectionPosition(camera, fix);
            if (before && after && before.along <= 0 && after.along > 0 && after.along < 140 &&
                before.side <= 45 && after.side <= 45 && (range || headingMatches(camera, fix.heading))) {
                const partBefore = -before.along / (after.along - before.along);
                const elapsed = (fix.at - previous.at) * (1 - partBefore);
                const measured = Number.isFinite(previous.speed) && Number.isFinite(fix.speed);
                const startSpeed = measured ? previous.speed + (fix.speed - previous.speed) * partBefore : 0;
                this.section = {
                    camera, start: fix.at - elapsed, at: fix.at, speed: fix.speed,
                    measured, distance: (startSpeed + (fix.speed || 0)) * elapsed / 7200,
                    range, along: after.along, awaySince: null,
                };
            }
        }

        if (this.section) {
            const active = this.section;
            const camera = active.camera;
            const routed = road && active.range && road.track === active.range.track;
            const q = routed ? road.positionIn(active.range) : sectionPosition(camera, fix);
            const toEnd = local(fix, camera.end);
            const distance = routed ? Math.max(0, q.length - q.along) : Math.hypot(toEnd.x, toEnd.y);
            const corridor = Math.min(250, Math.max(65, q.length * 0.18));
            const passed = q.along >= q.length && distance <= 125;
            const away = q.along < -50 || q.along > q.length + 125 || q.side > corridor ||
                ((fix.speed === null || fix.speed > 5) && angleDifference(q.course, fix.heading) > TURN_BACK);
            active.awaySince = away ? (active.awaySince === null ? fix.at : active.awaySince) : null;
            if (passed || (active.awaySince !== null && fix.at - active.awaySince >= 4000)) {
                const dt = fix.at - active.at;
                if (passed && active.measured && (routed || !active.range) && Number.isFinite(fix.speed) &&
                    dt > 0 && dt <= PASS_GAP && active.along < q.length && q.along > active.along) {
                    const part = (q.length - active.along) / (q.along - active.along);
                    const exitAt = active.at + dt * part;
                    const exitSpeed = active.speed + (fix.speed - active.speed) * part;
                    const distanceAtExit = active.distance + (active.speed + exitSpeed) * dt * part / 7200;
                    const elapsed = exitAt - active.start;
                    if (elapsed >= 2000) this.emitPass(camera, distanceAtExit * 3600 / elapsed, exitAt,
                        routed ? road.source : 'course', true, routed ? road : null, routed ? active.range.end : null);
                }
                this.passed.set(camera.id, fix.at + 60000);
                this.section = null;
                this.chosen = null;
            } else {
                const delta = fix.at - active.at;
                active.measured = active.measured && Number.isFinite(fix.speed) && Number.isFinite(active.speed);
                if (active.measured) active.distance += (active.speed + fix.speed) * delta / 7200;
                active.at = fix.at;
                active.speed = fix.speed;
                active.along = q.along;
                const elapsed = fix.at - active.start;
                return {
                    label: 'До конца участка', limit: camera.limit, distance, flags: camera.flags,
                    average: active.measured && elapsed >= 2000 ? active.distance * 3600 / elapsed : null,
                };
            }
        }

        if (this.chosen && !ahead(this.chosen)) {
            const delta = local(fix, this.chosen);
            if (Math.hypot(delta.x, delta.y) < 70) this.passed.set(this.chosen.id, fix.at + 30000);
        }
        // A camera's original coordinate can be a few metres off the road centreline.
        const candidates = this.db.nearby(fix, road ? MAX_ALERT + 60 : MAX_ALERT);
        let best = null, held = null;
        for (const camera of candidates) {
            if (this.passed.has(camera.id)) continue;
            const candidate = ahead(camera);
            if (!candidate) continue;
            if (this.chosen && this.chosen.id === camera.id) held = candidate;
            if (!best || candidate.score < best.score) best = candidate;
        }
        const chosen = held && best && held.score <= best.score + 50 ? held : best;
        this.chosen = chosen ? chosen.camera : null;
        this.chosenRadius = chosen ? chosen.radius : 0;
        if (!chosen) return null;
        return {
            label: chosen.camera.end ? 'Начало участка' : chosen.camera.label,
            limit: chosen.camera.limit, distance: chosen.distance, average: null, flags: chosen.camera.flags,
        };
    }
}

module.exports = { CameraDatabase, CameraSources, CameraWarnings, MAX_ALERT, MAX_GAP, RAD, alertDistance, angleDifference, headingMatches, local };
