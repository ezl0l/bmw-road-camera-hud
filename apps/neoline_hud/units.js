'use strict';

const { t, decimal } = require('./localization');

const METRES_PER_MILE = 1609.344;
const METRIC = { speed: 'kmh', distance: 'metric' };
const IMPERIAL_DISTANCE = {
    feet: { ratio: 0.3048, label: 'фут' },
    yards: { ratio: 0.9144, label: 'ярд' },
};

function bmwUnit(value) {
    if (value === 'MEILEN') return 'imperial';
    if (value === 'KILOMETER') return 'metric';
    return value === 'DEFAULT' ? null : undefined;
}

function displayUnits(settings, bmwSpeed, bmwDistance) {
    const speed = settings.get('speedUnit');
    const distance = settings.get('distanceUnit');
    return {
        speed: speed === 'mph' || (speed !== 'kmh' && (bmwSpeed || bmwDistance) === 'imperial') ? 'mph' : 'kmh',
        distance: distance === 'metric' || distance === 'feet' || distance === 'yards' ? distance :
            (bmwDistance || bmwSpeed) === 'imperial' ? 'feet' : 'metric',
    };
}

function speedValue(kmh, units = METRIC) {
    return units.speed === 'mph' ? kmh * 1000 / METRES_PER_MILE : kmh;
}

function speedUnit(units = METRIC) {
    return t(units.speed === 'mph' ? 'ми/ч' : 'км/ч');
}

function formatSpeed(kmh, units, digits = 0) {
    const scale = 10 ** digits;
    return decimal(Math.round(speedValue(kmh, units) * scale) / scale) + ' ' + speedUnit(units);
}

function formatDistance(metres, units = METRIC) {
    const imperial = IMPERIAL_DISTANCE[units.distance];
    if (imperial) {
        if (metres >= METRES_PER_MILE / 4) {
            const miles = metres / METRES_PER_MILE;
            return { distance: decimal(miles.toFixed(miles < 1 ? 2 : 1)), unit: t('ми') };
        }
        const rounded = Math.max(10, Math.round(metres / imperial.ratio / 10) * 10);
        return { distance: String(rounded), unit: t(imperial.label) };
    }
    const rounded = Math.max(10, Math.round(metres / 10) * 10);
    return rounded < 1000 ? { distance: String(rounded), unit: t('м') } :
        { distance: decimal((rounded / 1000).toFixed(1)), unit: t('км') };
}

module.exports = { bmwUnit, displayUnits, speedValue, speedUnit, formatSpeed, formatDistance };
