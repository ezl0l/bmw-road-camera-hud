'use strict';

const { t, cameraLabel } = require('./localization');
const { speedValue, speedUnit, formatSpeed, formatDistance } = require('./units');
const { colors, cameraIcon, limitColor } = require('./instrument-ui');

const WIDTH = 200, HEIGHT = 57;
const SPECIAL = new Set([
    'Камера на красный свет', 'Переменный лимит', 'Контроль средней скорости', 'Начало участка', 'До конца участка',
]);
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
        cue: SPECIAL.has(warning.label) ? cameraLabel(warning.label) : '',
        flags: CONTROL_FLAGS.filter(([bit]) => warning.flags & bit).map(([, label]) => t(label)),
    };
}

function drawCard(cv, card, x, y, scale, alignBottom) {
    const right = WIDTH - 5;
    const measure = (value, size, opts) => cv.textWidth(value, size * scale, opts) / scale;
    const detail = card.average || card.cue;
    const top = alignBottom && !detail ? y + 15 * scale : y;
    const px = (value) => x + value * scale, py = (value) => top + value * scale;
    const text = (value, at, baseline, size, colour, opts) => cv.text(value, px(at), py(baseline), size * scale, colour, opts);
    const unitRight = card.limit ? right - 39 : right, unitSize = 15;
    const numberRight = unitRight - measure(card.unit, unitSize, RIGHT) - 5;
    const numberSize = Math.min(33, 33 * (numberRight - 23) / Math.max(1, measure(card.distance, 33, NUMBER)));
    cameraIcon(cv, px(numberRight - measure(card.distance, numberSize, NUMBER) - 21), py(15), 0.62 * scale, colors.text);
    text(card.unit, unitRight, 31, unitSize, colors.text, RIGHT);
    text(card.distance, numberRight, 31, numberSize, colors.text, NUMBER);
    if (card.limit) {
        const cx = right - 15;
        cv.arc(px(cx), py(21), 14 * scale, 16 * scale, 0, 360, limitColor(card.flash));
        text(card.limit, cx, 22, card.limit.length > 2 ? 13 : 16, colors.text, CENTER);
        text(card.speedUnit, cx, 30, 8, colors.text, CENTER);
    }
    if (detail) text(detail, right, 52, Math.min(13, 13 * (right - 4) / measure(detail, 13, RIGHT)), colors.text, RIGHT);
}

function hudPosition(xOffset, yOffset, size) {
    const scale = Math.max(100, Math.min(140, Number(size) || 130)) / 100;
    const w = Math.ceil(WIDTH * scale), h = Math.ceil(HEIGHT * scale);
    const x = Math.max(120, Math.min(670 - w, 632 - w + (Number(xOffset) || 0)));
    const y = Math.max(120, Math.min(320 - h, 275 - h + (Number(yOffset) || 0)));
    return { x, y, w, h, scale };
}

module.exports = { WIDTH, HEIGHT, cardText, drawCard, hudPosition };
