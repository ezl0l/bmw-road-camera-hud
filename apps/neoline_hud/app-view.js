'use strict';

const { cardText } = require('./hud-card');
const { t } = require('./localization');
const { colors, text, cameraIcon, limitColor } = require('./instrument-ui');

function hudStatus(state, hud) {
    return state.paused ? 'На паузе' : !hud ? 'Проекция выключена' :
        state.renderer ? 'Проекция включена' : 'Ожидание HUD';
}

function drawOverview(ctx, state, db, hud, units) {
    const cv = ctx.canvas(1600, 520).clear(colors.bg);
    const warning = state.demo || state.warning;
    if (warning) {
        const card = cardText(warning, state.flash, units);
        const section = warning.label === 'До конца участка' || warning.label === 'Начало участка';
        const heading = section ? t('Контроль средней скорости') : t('Камера впереди');
        const size = 116;
        const number = { font: 'num', literal: true };
        const width = cv.textWidth(card.distance, size, number);
        const reading = width + 15 + cv.textWidth(card.unit, 30, { literal: true });
        const leftWidth = Math.max(reading, 39 + cv.textWidth(heading, 32, { literal: true }));
        const signWidth = card.limit ? 175 : 0;
        const left = (cv.w - leftWidth - signWidth) / 2;
        cameraIcon(cv, left, 131, 1.2, colors.text);
        text(cv, heading, left + 40, 154, 32, colors.text);
        text(cv, card.distance, left, 267, size, colors.text, number);
        text(cv, card.unit, left + width + 15, 266, 30, colors.dim);
        const detail = card.average ? card.label + '  ·  ' + card.average : card.label;
        text(cv, detail, left, 320, 25, colors.dim, { width: Math.max(450, leftWidth + signWidth + 100) });

        if (card.limit) {
            const divider = left + leftWidth + 34, cx = divider + 87;
            cv.line(divider, 172, divider, 292, 1, colors.line);
            cv.arc(cx, 217, 46, 51, 0, 360, limitColor(card.flash));
            text(cv, card.limit, cx, 235, card.limit.length > 2 ? 40 : 52, colors.text, { font: 'num', align: 'center' });
            text(cv, card.speedUnit, cx, 294, 22, colors.dim, { align: 'center' });
        }
        if (card.flags.length) {
            text(cv, card.flags.join('  ·  '), 800, 389, 21, colors.dim, { align: 'center', width: 1370 });
        }
    } else {
        const idle = !db ? 'База недоступна' : state.paused ? 'Мониторинг на паузе' :
            !hud ? 'Оповещения выключены' : !state.fix ? 'Ожидание позиции' : 'Камер впереди нет';
        text(cv, t(idle), 800, 260, 41, colors.dim, { align: 'center', width: 1280 });
        if (!db) {
            text(cv, t('Добавьте camera_data.pack') + ' ' + t('в каталог данных приложения'),
                800, 313, 24, colors.dim, { align: 'center', width: 1310 });
        }
    }
    cv.line(52, 453, 1548, 453, 1, colors.line);
    cv.circle(59, 483, 3, hud && state.renderer && !state.paused ? '#99b1a1' : colors.dim);
    text(cv, t(hudStatus(state, hud)), 72, 490, 21, colors.dim, { width: 700 });
    if (state.demo) text(cv, t('Демо HUD'), 1548, 490, 21, colors.dim, { align: 'right' });
    return cv;
}

module.exports = { drawOverview };
