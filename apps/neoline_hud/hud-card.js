'use strict';

const { t, cameraLabel } = require('./localization');
const { speedValue, speedUnit, formatSpeed, formatDistance } = require('./units');

const WIDTH = 200, BASE_HEIGHT = 82;
const FLAG_SIZE = 13, FLAG_STEP = 15, MAX_FLAG_LINES = 3;
const HEIGHT = BASE_HEIGHT + FLAG_STEP * MAX_FLAG_LINES;
const WHITE = '#f5fbff', AMBER = '#ffc383', FLAG_TEXT = '#c9e6f4';
const FLASH_RED = { bright: '#ff382f', dim: '#9e211c' };
// Camera database flags_raw. Bit 5 has no confirmed meaning.
const CONTROL_FLAGS = [
    [0x01, 'Автобусная полоса'],
    [0x02, 'Перекрёсток'],
    [0x08, 'Переход'],
    [0x10, 'Обочина'],
    [0x40, 'Парковка'],
    [0x80, 'Разметка'],
    [0x04, 'Съёмка в спину'],
];
const NUMBER = { font: 'num', align: 'right', literal: true };
const RIGHT = { align: 'right', literal: true };
const CENTER = { align: 'center', literal: true };

function cardText(warning, flash, units) {
    const distance = formatDistance(warning.distance, units);
    return {
        label: cameraLabel(warning.label),
        limit: warning.limit > 0 ? String(Math.round(speedValue(warning.limit, units))) : '',
        speedUnit: speedUnit(units),
        flash,
        distance: distance.distance,
        unit: distance.unit,
        average: Number.isFinite(warning.average) ? t('Средняя {0}', formatSpeed(warning.average, units)) : '',
        flags: CONTROL_FLAGS.filter(([bit]) => warning.flags & bit).map(([, label]) => t(label)),
    };
}

function wrapFlags(flags, fits) {
    const lines = [];
    let line = '';
    for (const flag of flags) {
        const joined = line ? line + ' · ' + flag : flag;
        if (line && !fits(joined)) { lines.push(line); line = flag; }
        else line = joined;
    }
    if (line) lines.push(line);
    return lines;
}

function drawCard(cv, card, x, y, scale, alignBottom) {
    const right = WIDTH - 5;
    const measure = (value, size, opts) => cv.textWidth(value, size * scale, opts) / scale;
    let flagSize = FLAG_SIZE;
    const fits = (line) => measure(line, flagSize, RIGHT) <= right - 5;
    let flags = wrapFlags(card.flags, fits);
    while (flags.length > MAX_FLAG_LINES && flagSize > 10) {
        flagSize--;
        flags = wrapFlags(card.flags, fits);
    }
    const flagHeight = flags.length * FLAG_STEP;
    const top = alignBottom ? y + (HEIGHT - BASE_HEIGHT - flagHeight) * scale : y;
    const px = (value) => x + value * scale, py = (value) => top + value * scale;
    const text = (value, at, baseline, size, colour, opts) => cv.text(value, px(at), py(baseline), size * scale, colour, opts);
    const unitRight = card.limit ? right - 39 : right;
    text(card.unit, unitRight, 33, 17, WHITE, RIGHT);
    text(card.distance, unitRight - measure(card.unit, 17, RIGHT) - 6, 33, 37, WHITE, NUMBER);
    if (card.limit) {
        const cx = right - 15;
        cv.arc(px(cx), py(21), 14 * scale, 16 * scale, 0, 360, FLASH_RED[card.flash] || AMBER);
        text(card.limit, cx, 22, card.limit.length > 2 ? 13 : 16, AMBER, CENTER);
        text(card.speedUnit, cx, 30, 8, AMBER, CENTER);
    }
    const labelWidth = measure(card.label, 14, RIGHT);
    const labelSize = labelWidth > right - 26 ? Math.max(11, 14 * (right - 26) / labelWidth) : 14;
    const label = measure(card.label, labelSize, RIGHT) > right - 24 ? t('Камера') : card.label;
    const icon = right - measure(label, labelSize, RIGHT) - 19;
    cv.polyline([
        [px(icon + 1), py(53)], [px(icon + 1), py(45)], [px(icon + 5), py(45)],
        [px(icon + 6), py(43)], [px(icon + 10), py(43)], [px(icon + 11), py(45)],
        [px(icon + 15), py(45)], [px(icon + 15), py(53)], [px(icon + 1), py(53)],
    ], scale, WHITE);
    cv.arc(px(icon + 8), py(49), 1.5 * scale, 2.5 * scale, 0, 360, WHITE);
    text(label, right, 54, labelSize, WHITE, RIGHT);
    flags.forEach((line, index) => text(line, right, 70 + index * FLAG_STEP, flagSize, FLAG_TEXT, RIGHT));
    if (card.average) text(card.average, right, 74 + flagHeight, 13, AMBER, RIGHT);
}

function hudPosition(xOffset, yOffset, size) {
    const scale = Math.max(100, Math.min(140, Number(size) || 130)) / 100;
    const w = Math.ceil(WIDTH * scale), h = Math.ceil(HEIGHT * scale);
    const x = Math.max(120, Math.min(670 - w, 632 - w + (Number(xOffset) || 0)));
    const y = Math.max(120 - (h - Math.ceil(BASE_HEIGHT * scale)), Math.min(320 - h, 275 - h + (Number(yOffset) || 0)));
    return { x, y, w, h, scale };
}

module.exports = { WIDTH, HEIGHT, cardText, drawCard, hudPosition };
