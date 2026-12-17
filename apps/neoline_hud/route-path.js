'use strict';

const { MAX_ALERT, MAX_GAP, RAD, angleDifference, headingMatches, local } = require('./cameras');

const CAMERA_OFFSET = 20;
const CAR_OFFSET = 28;
const MAX_VERTICES = 80000;
const MAX_ENCODED = 1024 * 1024;

function valid(point) {
    return point && Number.isFinite(point.lat) && Number.isFinite(point.lon) &&
        Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180;
}

function routeText(data) {
    if (typeof data === 'string') return data.length <= MAX_ENCODED ? data.trim() : '';
    if (data && data.type === 'Buffer') data = data.data;
    const array = Array.isArray(data);
    if ((!array && !(data instanceof Uint8Array)) || data.length > MAX_ENCODED ||
        (array && !data.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255))) return '';
    return Buffer.from(data).toString('utf8').trim();
}

function decodePolyline(encoded, precision) {
    let i = 0, lat = 0, lon = 0;
    const points = [], factor = Math.pow(10, precision);
    function delta() {
        let value = 0;
        for (let shift = 0; i < encoded.length && shift <= 30; shift += 5) {
            const part = encoded.charCodeAt(i++) - 63;
            if (part < 0 || part > 63) return NaN;
            value += (part & 31) * Math.pow(2, shift);
            if (part < 32) return value % 2 ? -(value + 1) / 2 : value / 2;
        }
        return NaN;
    }
    while (i < encoded.length && points.length < MAX_VERTICES) {
        lat += delta();
        lon += delta();
        const point = { lat: lat / factor, lon: lon / factor };
        if (!valid(point)) return null;
        points.push(point);
    }
    return i === encoded.length && points.length > 1 ? points : null;
}

function routeCandidates(data) {
    const encoded = routeText(data);
    if (!encoded) return [];
    if (encoded[0] === '{') {
        try {
            const json = JSON.parse(encoded);
            const geometry = json.type === 'Feature' ? json.geometry : json;
            if (!geometry || geometry.type !== 'LineString' || !Array.isArray(geometry.coordinates) ||
                geometry.coordinates.length < 2 || geometry.coordinates.length > MAX_VERTICES) return [];
            const points = geometry.coordinates.map((p) => Array.isArray(p) && { lat: p[1], lon: p[0] });
            return points.every(valid) ? [new RoutePath(points)] : [];
        } catch (error) {
            return [];
        }
    }
    // A provider may export an ASCII polyline at either precision. Pick one only if it matches the car.
    return [5, 6].map((p) => decodePolyline(encoded, p)).filter(Boolean).map((points) => new RoutePath(points));
}

class RoutePath {
    constructor(points, options = {}) {
        this.segments = [];
        this.origin = options.origin || 0;
        this.end = this.origin;
        this.track = options.track || this;
        this.source = options.source || 'route';
        this.cursor = null;
        for (let i = 1; i < points.length; i++) {
            const start = points[i - 1];
            const finish = points[i];
            const { x, y } = local(start, finish);
            const span = Math.hypot(x, y);
            if (span < 0.1) continue;
            const metres = options.lengths ? options.lengths[i - 1] : span;
            const heading = (Math.atan2(x, y) / RAD + 360) % 360;
            this.segments.push({ start, finish, x, y, span, metres, heading, from: this.end, end: this.end + metres });
            this.end += metres;
        }
    }

    pointsAround(station, radius) {
        const from = Math.max(this.origin, station - radius), to = Math.min(this.end, station + radius);
        const points = [];
        if (to <= from) return points;
        for (const segment of this.segments) {
            if (segment.end <= from) continue;
            if (segment.from >= to) break;
            const a = segment.start, b = segment.finish;
            const longitude = ((b.lon - a.lon + 540) % 360) - 180;
            const point = (at) => {
                const part = (at - segment.from) / segment.metres;
                return { lat: a.lat + (b.lat - a.lat) * part, lon: ((a.lon + longitude * part + 540) % 360) - 180 };
            };
            if (!points.length) points.push(point(Math.max(from, segment.from)));
            points.push(point(Math.min(to, segment.end)));
        }
        return points;
    }

    project(point, from, to, maxSide, accepts) {
        let lo = 0, hi = this.segments.length;
        while (lo < hi) {
            const mid = Math.floor((lo + hi) / 2);
            if (this.segments[mid].end < from) lo = mid + 1;
            else hi = mid;
        }
        let best = null;
        for (let i = lo; i < this.segments.length; i++) {
            const s = this.segments[i];
            if (s.from > to) break;
            if (accepts && !accepts(s.heading)) continue;
            const p = local(s.start, point);
            if (Math.abs(p.x) > s.span + maxSide || Math.abs(p.y) > s.span + maxSide) continue;
            const t = Math.max(0, Math.min(1, (p.x * s.x + p.y * s.y) / (s.span * s.span)));
            const progress = s.from + t * s.metres;
            if (progress < from || progress > to) continue;
            const side = Math.hypot(p.x - s.x * t, p.y - s.y * t);
            if (side <= maxSide && (!best || side < best.side - 0.3)) best = { progress, side, heading: s.heading };
        }
        return best;
    }

    locate(fix) {
        const previous = this.cursor;
        const age = previous ? fix.at - previous.at : Infinity;
        if (age < 0) return null;
        const fresh = age <= MAX_GAP;
        const from = fresh ? previous.progress - 45 : this.origin;
        const to = fresh ? previous.progress + 100 + 0.065 * age : this.end;
        const position = this.project(fix, from, to, CAR_OFFSET, (heading) => angleDifference(fix.heading, heading) <= 60);
        if (!position) return null;
        this.cursor = { at: fix.at, progress: position.progress };
        return new RoadPosition(this, position);
    }
}

class RoadPosition {
    constructor(path, position) {
        this.path = path;
        this.track = path.track;
        this.source = path.source;
        this.progress = position.progress;
        this.side = position.side;
        this.heading = position.heading;
    }

    approach(camera, radius = camera.radius) {
        const near = this.cameraPoint(camera, this.progress - 35, this.progress + MAX_ALERT + CAMERA_OFFSET);
        const distance = near && near.progress - this.progress;
        if (!near || distance <= 0 || distance > radius) return null;
        return { camera, distance, score: distance + near.side * 2.5 };
    }

    cameraPoint(camera, from, to) {
        return this.path.project(camera, from, to, CAMERA_OFFSET, (heading) => headingMatches(camera, heading));
    }

    section(camera) {
        const start = this.path.project(camera, this.progress - 170, this.progress + 40, CAMERA_OFFSET,
            (heading) => headingMatches(camera, heading));
        if (!start) return null;
        const vector = local(camera, camera.end);
        const direct = Math.hypot(vector.x, vector.y);
        if (direct < 60) return null;
        const far = start.progress + Math.min(30000, Math.max(2500, direct * 3 + 1000));
        const end = this.path.project(camera.end, start.progress + Math.max(60, direct - 2 * CAMERA_OFFSET), far, CAMERA_OFFSET);
        return end && { track: this.track, start: start.progress, end: end.progress };
    }

    positionIn(range) {
        return { along: this.progress - range.start, length: range.end - range.start, side: this.side, course: this.heading };
    }
}

module.exports = { RoutePath, routeCandidates };
