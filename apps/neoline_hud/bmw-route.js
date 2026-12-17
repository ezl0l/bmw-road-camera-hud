'use strict';

const { routeCandidates } = require('./route-path');

const GUIDANCE = 'de.bmw.infotainment.navigation.guiding.Guidance';
const ROUTING = 'de.bmw.infotainment.navigation.routing.Routing';
const INSTANCE = 'Main_Instance';
const RETRY_MS = 15000;

function enumIs(value, name, number) {
    return value === number || value === name || (typeof value === 'string' && value.split('.').pop() === name);
}

function routeKey(value) {
    if (!value) return null;
    const { sessionID, routeHandle } = value;
    if (!Number.isSafeInteger(sessionID) || !Number.isSafeInteger(routeHandle)) return null;
    return sessionID + ':' + routeHandle;
}

class BmwRoute {
    constructor(signals, log) {
        this.signals = signals;
        this.log = log;
        this.guidance = null;
        this.routing = null;
        this.active = false;
        this.stock = true;
        this.key = null;
        this.attempt = null;
        this.nextAt = 0;
        this.paths = [];
        this.path = null;
        this.outsideSince = null;
        this.result = 'waiting';
    }

    start() {
        this.signals.watch(GUIDANCE, INSTANCE, {
            guidanceState: (value) => {
                const active = enumIs(value, 'ACTIVE', 2);
                if (active !== this.active) this.reset();
                this.active = active;
            },
            guidingProvider: (value) => {
                const stock = enumIs(value, 'NONE', 0);
                if (stock !== this.stock) this.reset();
                this.stock = stock;
            },
            currentRoute: (value) => {
                const key = routeKey(value);
                if (key !== this.key) this.reset();
                this.key = key;
            },
        }, this.log).then((feed) => { this.guidance = feed; }).catch(() => this.log.warn('BMW guidance unavailable'));
        this.signals.watch(ROUTING, INSTANCE, {
            routeExported: (response) => this.exported(response),
        }, this.log).then((feed) => { this.routing = feed; }).catch(() => this.log.warn('BMW route export unavailable'));
    }

    reset() {
        this.attempt = null;
        this.nextAt = 0;
        this.paths = [];
        this.path = null;
        this.outsideSince = null;
        this.result = 'waiting';
    }

    exported(response) {
        if (!response || !this.active || !this.stock || !this.attempt ||
            this.attempt.key !== this.key || routeKey(response.routeIdentifier) !== this.key ||
            !enumIs(response.referencingMethod, 'POLYLINE', 3)) return;
        this.attempt = null;
        this.paths = response.exportSuccess === true ? routeCandidates(response.encodedRoute) : [];
        this.result = this.paths.length ? 'received' : 'unsupported';
    }

    request(now) {
        if (now < this.nextAt || !this.routing || !this.routing.available || !this.routing.proxy) return;
        const attempt = { key: this.key };
        this.attempt = attempt;
        this.nextAt = now + RETRY_MS;
        this.signals.call(this.routing.proxy, 'exportActiveRoute', { referencingMethod: 'POLYLINE' }, 2500).then((reply) => {
            if (this.attempt !== attempt) return;
            const result = reply && typeof reply === 'object' ? reply.ExportRouteError : reply;
            if (!enumIs(result, 'NO_ERROR', 0)) {
                this.attempt = null;
                this.result = 'unsupported';
            }
        }).catch(() => {
            if (this.attempt !== attempt) return;
            this.attempt = null;
            this.result = 'unsupported';
        });
    }

    locate(fix, now) {
        if (!this.guidance || !this.guidance.available || !this.active || !this.stock || !this.key) {
            if (this.attempt || this.paths.length || this.path) this.reset();
            return null;
        }
        if (!this.paths.length) {
            this.request(now);
            return null;
        }
        if (!fix) return null;
        if (this.path) {
            const position = this.path.locate(fix);
            if (position) {
                this.outsideSince = null;
                return position;
            }
        } else {
            let best = null;
            for (const path of this.paths) {
                const position = path.locate(fix);
                if (position && (!best || position.side < best.side)) best = position;
            }
            if (best) {
                this.path = best.path;
                this.outsideSince = null;
                return best;
            }
        }
        if (this.outsideSince === null) this.outsideSince = now;
        if (now - this.outsideSince >= 4000) this.request(now);
        return null;
    }

    status(matched) {
        if (matched) return 'matched';
        if (!this.guidance || !this.guidance.available || !this.active || !this.stock) return 'inactive';
        return this.result;
    }
}

module.exports = { BmwRoute };
