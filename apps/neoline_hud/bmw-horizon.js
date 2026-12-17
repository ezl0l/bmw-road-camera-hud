'use strict';

const { MAX_ALERT, MAX_GAP, local } = require('./cameras');
const { RoutePath } = require('./route-path');

const MAP = 'de.bmw.infotainment.navigation.mapdata.MapData';
const SHAPE = 7; // Observed on the G22: POINT_SCOPE, WGS84 coordinates, cm offsets.
const MAX_LINKS = 100;
const CACHE_LIMIT = 500;
const BATCH = 32;
const JOIN_METRES = 7;
const KEEP_BEHIND = 160;

function id(descriptor) {
    if (!descriptor || !descriptor.tileDescriptor) return null;
    const t = descriptor.tileDescriptor;
    const parts = [t.productId, t.updateRegionId, t.tileId, descriptor.linkId];
    return parts.every(Number.isSafeInteger) ? parts.join(':') : null;
}

function readLinks(frame) {
    const links = [];
    let metres = 0;
    for (const raw of frame && Array.isArray(frame.mainPathLinks) ? frame.mainPathLinks : []) {
        const key = raw && id(raw.linkDescriptor);
        if (!key || !Number.isSafeInteger(raw.length) || raw.length <= 0 ||
            typeof raw.isPositiveDirection !== 'boolean') break;
        const length = raw.length / 100;
        links.push({ id: key, directed: key + (raw.isPositiveDirection ? '+' : '-'),
            descriptor: raw.linkDescriptor, positive: raw.isPositiveDirection, length });
        metres += length;
        if (links.length >= MAX_LINKS || metres >= MAX_ALERT + 250) break;
    }
    return links;
}

function metresBetween(a, b) {
    const d = local(a, b);
    return Math.hypot(d.x, d.y);
}

function decodeShape(row, expectedLength) {
    const attributes = row && row.attributeMap;
    const entries = attributes instanceof Map ? attributes.get(SHAPE) || attributes.get(String(SHAPE)) :
        attributes && attributes[SHAPE];
    if (!Array.isArray(entries)) return null;
    const chunks = entries.filter((a) => a && a.range && Number.isFinite(a.range.start) && Number.isFinite(a.range.end))
        .sort((a, b) => a.range.start - b.range.start);
    if (!chunks.length || Math.abs(chunks[0].range.start) > 50 ||
        Math.abs(chunks[chunks.length - 1].range.end - expectedLength * 100) > 100) return null;
    const points = [];
    for (const chunk of chunks) {
        const coords = chunk.value && chunk.value.coordinateListValue;
        if (!Array.isArray(coords)) continue;
        for (const c of coords) {
            if (!c || c.coordinatesValid !== true || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude) ||
                Math.abs(c.latitude) > 90 || Math.abs(c.longitude) > 180) return null;
            const point = { lat: c.latitude, lon: c.longitude };
            if (!points.length || metresBetween(points[points.length - 1], point) >= 0.1) points.push(point);
        }
    }
    const distance = points.slice(1).reduce((sum, p, i) => sum + metresBetween(points[i], p), 0);
    // Endpoints alone can be misleading on a curved link. Keep only shapes that account for its mapped length.
    if (points.length < 2 || Math.abs(distance - expectedLength) > Math.max(2, expectedLength * 0.20)) return null;
    return { points, stretch: expectedLength / distance };
}

function stitch(links, shapes, previous) {
    const ahead = [];
    let last = null;
    for (const link of links) {
        const shape = shapes.get(link.id);
        if (!shape) break;
        const points = link.positive ? shape.points : shape.points.slice().reverse();
        if (last && metresBetween(last, points[0]) > JOIN_METRES) break;
        last = points[points.length - 1];
        ahead.push({ link, points, stretch: shape.stretch });
    }
    if (!ahead.length) return null;
    const old = previous && previous.parts;
    const start = old ? old.findIndex((part) => part.link.directed === ahead[0].link.directed) : -1;
    const compatible = start >= 0 && ahead.every((part, index) =>
        !old[start + index] || part.link.directed === old[start + index].link.directed);
    let origin = 0;
    let parts = ahead;
    if (compatible) {
        let back = start;
        while (back > 0 && old[start].from - old[back - 1].from <= KEEP_BEHIND) back--;
        origin = old[back].from;
        parts = old.slice(back, start).concat(ahead);
    }
    const joints = [], lengths = [];
    let progress = origin;
    const refreshed = parts.map((part) => {
        const from = progress;
        const first = part.points[0];
        const gap = joints.length ? metresBetween(joints[joints.length - 1], first) : 0;
        if (!joints.length || gap >= 0.1) {
            if (joints.length) { lengths.push(gap); progress += gap; }
            joints.push(first);
        }
        for (let i = 1; i < part.points.length; i++) {
            const point = part.points[i], length = metresBetween(part.points[i - 1], point) * part.stretch;
            lengths.push(length);
            joints.push(point);
            progress += length;
        }
        return Object.assign({}, part, { from });
    });
    const path = new RoutePath(joints, { lengths, origin, track: compatible ? previous.path.track : null, source: 'horizon' });
    if (compatible) path.cursor = previous.path.cursor;
    return { path, parts: refreshed };
}

class BmwHorizon {
    constructor(signals, log, now) {
        this.signals = signals;
        this.log = log;
        this.now = now;
        this.feed = null;
        this.links = [];
        this.lastFrameAt = -Infinity;
        this.signature = '';
        this.cache = new Map();
        this.retry = new Map();
        this.window = null;
        this.dirty = false;
        this.waiting = false;
        this.nextRequestAt = 0;
    }

    start() {
        this.signals.watch(MAP, 'Main_Instance', {
            mpp: (value) => {
                const links = readLinks(value);
                const signature = links.map((l) => l.directed).join('|');
                if (signature !== this.signature) {
                    this.links = links;
                    this.signature = signature;
                    this.dirty = true;
                }
                this.lastFrameAt = this.now();
            },
        }, this.log, { pollMs: 1800 }).then((feed) => { this.feed = feed; })
            .catch(() => this.log.warn('BMW road horizon unavailable'));
    }

    fill(at) {
        if (this.waiting || at < this.nextRequestAt || !this.feed.proxy) return;
        const missing = this.links.filter((l) => !this.cache.has(l.id) && (this.retry.get(l.id) || 0) <= at).slice(0, BATCH);
        if (!missing.length) return;
        this.waiting = true;
        this.nextRequestAt = at + 750;
        // The POINT_SCOPE offsets are read in canonical direction, then reversed if MPP travels the other way.
        const params = {
            linkFilter: missing.map((l) => ({ linkDescriptor: l.descriptor, hasRange: false,
                range: { start: 0, end: 0 }, isPositiveDirection: true })),
            attributeFilter: [{ attributeId: SHAPE, liveLayerProductIds: [] }],
        };
        this.signals.call(this.feed.proxy, 'getDataAttributesForLinks', params, 2200).then((value) => {
            if (!value || (value.LinkRequestError !== 'NO_ERROR' && value.LinkRequestError !== 0) ||
                !Array.isArray(value.linksAttributes)) return;
            const expected = new Map(missing.map((l) => [l.id, l.length]));
            for (const row of value.linksAttributes) {
                const key = row && id(row.linkDescriptor);
                if (!expected.has(key)) continue;
                const shape = decodeShape(row, expected.get(key));
                if (!shape) continue;
                this.cache.set(key, shape);
                if (this.cache.size > CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value);
                this.dirty = true;
            }
        }).catch(() => { this.nextRequestAt = this.now() + 4000; }).then(() => {
            const retryAt = this.now() + 6000;
            for (const l of missing) if (!this.cache.has(l.id)) this.retry.set(l.id, retryAt);
            for (const [k, until] of this.retry) if (until <= retryAt - 6000) this.retry.delete(k);
            this.waiting = false;
        });
    }

    locate(fix, at) {
        if (!fix || !this.feed || !this.feed.available || at - this.lastFrameAt > MAX_GAP) return null;
        this.fill(at);
        if (this.dirty) {
            this.window = stitch(this.links, this.cache, this.window);
            this.dirty = false;
        }
        const road = this.window && this.window.path.locate(fix);
        return road && road.path.end - road.progress >= 55 ? road : null;
    }
}

module.exports = { BmwHorizon, decodeShape, id, readLinks, stitch };
