'use strict';

const fs = require('fs');
const path = require('path');

const TRIPS = 20;
const EVENTS = 200;
const IDLE_MS = 15 * 60 * 1000;
const CLIP_MS = 8000;
const BUFFER_MS = 2 * CLIP_MS + 4500;
const CLIPS = 300;
const MAX_ROAD_POINTS = 36;

function coordinate(value) { return Math.round(value * 100000) / 100000; }

function roadClip(road) {
    if (!Array.isArray(road)) return [];
    const points = road.filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon));
    const step = Math.max(1, Math.ceil((points.length - 1) / (MAX_ROAD_POINTS - 1)));
    return points.filter((p, index) => index % step === 0 || index === points.length - 1)
        .map((p) => [coordinate(p.lat), coordinate(p.lon)]);
}

function read(file, log) {
    if (!file) return [];
    try {
        const db = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (db.version === 1 && Array.isArray(db.trips)) {
            return db.trips.filter((trip) => trip && Number.isFinite(trip.started) && Array.isArray(trip.events))
                .slice(0, TRIPS).map((trip) => ({
                    started: trip.started, ended: trip.ended,
                    events: trip.events.filter((e) => e && typeof e.type === 'string' &&
                        [e.lat, e.lon, e.speed, e.limit, e.time].every(Number.isFinite)).slice(-EVENTS),
                }));
        }
        log.warn('camera journal: unknown file format');
    } catch (error) {
        if (error.code !== 'ENOENT') log.warn('camera journal: ' + (error.code || error.name));
    }
    return [];
}

class TripJournal {
    constructor(dir, log) {
        this.file = dir ? path.join(dir, 'camera-trips.json') : null;
        this.log = log;
        this.trips = read(this.file, log);
        this.active = null;
        this.lastMoving = -Infinity;
        this.writeFailed = false;
        this.speeds = [];
        this.positions = [];
        this.pending = [];
    }

    save() {
        if (!this.file) return;
        const temporary = this.file + '.tmp';
        try {
            fs.writeFileSync(temporary, JSON.stringify({ version: 1, trips: this.trips }), { mode: 0o600 });
            fs.renameSync(temporary, this.file);
            this.writeFailed = false;
        } catch (error) {
            if (!this.writeFailed) this.log.warn('camera journal write: ' + (error.code || error.name));
            this.writeFailed = true;
        }
    }

    observe(speed, at, wall, ended) {
        if (ended || at - this.lastMoving >= IDLE_MS) this.finish(wall);
        if (!ended && Number.isFinite(speed) && speed > 3) {
            this.lastMoving = at;
            if (!this.active) {
                this.active = { started: wall, ended: null, events: [] };
                this.trips.unshift(this.active);
                this.trips.length = Math.min(this.trips.length, TRIPS);
                this.save();
            }
        }
    }

    finish(wall) {
        if (!this.active) return;
        for (const clip of this.pending) this.updateClip(clip, false);
        this.trimClips();
        this.pending = [];
        this.speeds = [];
        this.positions = [];
        this.active.ended = wall;
        this.active = null;
        this.lastMoving = -Infinity;
        this.save();
    }

    trace(now, speed, speedAt, fix) {
        if (!this.active) return;
        const lastSpeed = this.speeds[this.speeds.length - 1], lastPosition = this.positions[this.positions.length - 1];
        if (Number.isFinite(speed) && Number.isFinite(speedAt) && speedAt <= now &&
            (!lastSpeed || speedAt - lastSpeed[0] >= 240)) {
            this.speeds.push([speedAt, Math.round(speed * 10) / 10]);
        }
        if (fix && Number.isFinite(fix.at) && Number.isFinite(fix.lat) && Number.isFinite(fix.lon) &&
            (!lastPosition || fix.at - lastPosition[0] >= 400)) {
            this.positions.push([fix.at, coordinate(fix.lat), coordinate(fix.lon)]);
        }
        const keepAfter = now - BUFFER_MS;
        while (this.speeds.length && this.speeds[0][0] < keepAfter) this.speeds.shift();
        while (this.positions.length && this.positions[0][0] < keepAfter) this.positions.shift();
        const complete = this.pending.filter((clip) => now >= clip.at + CLIP_MS);
        if (!complete.length) return;
        for (const clip of complete) this.updateClip(clip, true);
        this.pending = this.pending.filter((clip) => now < clip.at + CLIP_MS);
        this.trimClips();
        this.save();
    }

    updateClip(clip, complete) {
        const cut = (samples) => samples.filter(([at]) => Math.abs(at - clip.at) <= CLIP_MS)
            .map(([at, ...values]) => [Math.round(at - clip.at), ...values]);
        const speed = cut(this.speeds), track = cut(this.positions);
        if (speed.length || track.length || clip.road.length) {
            clip.event.analysis = { speed, track, road: clip.road, complete };
        }
    }

    trimClips() {
        let kept = 0;
        for (const trip of this.trips) {
            for (let i = trip.events.length - 1; i >= 0; i--) {
                const event = trip.events[i];
                if (event.analysis && ++kept > CLIPS) delete event.analysis;
            }
        }
    }

    record(event, time, road) {
        if (!this.active || !Number.isFinite(time)) return;
        const e = Object.assign({}, event, { time: Math.round(time) });
        delete e.at;
        this.active.events.push(e);
        if (this.active.events.length > EVENTS) this.active.events.shift();
        if (Number.isFinite(event.at)) {
            const clip = { event: e, at: event.at, road: roadClip(road) };
            this.updateClip(clip, false);
            this.pending.push(clip);
            this.trimClips();
        }
        this.save();
    }
}

module.exports = { TripJournal, CLIP_MS };
