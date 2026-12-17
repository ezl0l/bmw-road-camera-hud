'use strict';

const { withAlpha } = require('./kit/canvas');
const { cardText } = require('./hud-card');
const { t: translate } = require('./localization');

const BLUE = '#82d7ef';
const AMBER = '#ffc383';
const RED = '#ff382f';

function panel(cv, theme, x, y, w, h, highlight = false) {
    const top = highlight ? '#163041' : theme.panelTop || '#171f29';
    const bottom = highlight ? '#0e1b26' : theme.panelBottom || '#10151c';
    cv.card(x, y, w, h, 22, [[0, top], [1, bottom]]);
    cv.strokeRoundRect(x, y, w, h, 22, 1, highlight ? '#345468' : theme.panelEdge || '#303c49');
}

function cameraIcon(cv, x, y, color) {
    cv.polyline([[x - 30, y + 20], [x - 30, y - 15], [x - 17, y - 15], [x - 10, y - 25],
        [x + 10, y - 25], [x + 17, y - 15], [x + 30, y - 15], [x + 30, y + 20],
        [x - 30, y + 20]], 3, color);
    cv.arc(x, y + 2, 8, 11, 0, 360, color);
}

function drawOverview(ctx, state, db, hud, units) {
    const t = ctx.theme();
    const cv = ctx.canvas(1600, 520).clear(t.bg);
    const label = (value, x, y, size, colour, font = 'label', align = 'left') =>
        cv.text(translate(value), x, y, size, colour, { font, align, literal: true });

    panel(cv, t, 44, 50, 520, 438);
    panel(cv, t, 588, 50, 968, 438, true);
    const status = !db ? 'Нет базы камер' : state.paused ? 'На паузе' :
        !hud ? 'Проекция выключена' : !state.renderer ? 'Ожидание HUD' : 'Проекция включена';
    const hudReady = !!db && !state.paused && hud && state.renderer;
    label('Оповещения', 80, 107, 28, t.dim);
    cv.circle(89, 150, 6, hudReady ? BLUE : AMBER);
    label(status, 110, 161, 35, t.text, 'bold');
    cv.line(80, 188, 528, 188, 1, withAlpha(t.dim, 0.26));

    label('Позиция', 80, 233, 25, t.dim);
    label(state.fix ? 'Получена' : 'Ожидание', 528, 233, 28, state.fix ? t.text : AMBER, 'label', 'right');
    const road = state.roadMode === 'matched' ? 'Маршрут BMW' :
        state.roadMode === 'horizon' ? 'Дорога BMW' : 'По курсу';
    label('Привязка', 80, 280, 25, t.dim);
    label(state.fix ? road : '—', 528, 280, 28, t.text, 'label', 'right');
    cv.line(80, 308, 528, 308, 1, withAlpha(t.dim, 0.26));

    label('База камер', 80, 351, 26, t.dim);
    if (db) {
        const total = String(db.size).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
        const snapshot = (db.mapatlas || db).date;
        const date = snapshot ? snapshot.split('-').reverse().join('.') : '';
        label(total, 80, 415, 57, t.text, 'bold');
        label('записей', 80, 452, 24, t.dim);
        if (date) label(date, 528, db.mapatlas ? 413 : 452, 23, t.dim, 'label', 'right');
        if (db.mapatlas) label('MapAtlas / MapMetrics', 528, 452, 23, t.dim, 'label', 'right');
    } else {
        label('Добавьте camera_data.pack', 80, 405, 28, t.text, 'bold');
        label('в каталог данных приложения', 80, 446, 24, t.dim);
    }

    const warning = state.demo || state.warning;
    if (warning) {
        const card = cardText(warning, state.flash, units);
        label(state.demo ? 'Демо HUD' : 'Камера впереди', 636, 111, 28, BLUE, 'bold');
        label(card.label, 636, 170, 45, t.text, 'bold');
        label(card.distance, 632, 311, 126, t.text, 'num');
        const width = cv.textWidth(card.distance, 126, { font: 'num', literal: true });
        label(card.unit, 649 + width, 310, 39, BLUE);
        label('Расстояние', 638, 355, 26, t.dim);

        if (card.limit) {
            const ring = card.flash === 'bright' ? RED : card.flash === 'dim' ? '#9e211c' : AMBER;
            cv.circle(1380, 243, 81, '#101720');
            cv.arc(1380, 243, 70, 76, 0, 360, ring);
            label(card.limit, 1380, 267, card.limit.length > 2 ? 52 : 70, t.text, 'num', 'center');
            label(translate('Лимит, {0}', card.speedUnit), 1380, 358, 25, t.dim, 'label', 'center');
        }
        const details = card.average ? [card.average].concat(card.flags) : card.flags;
        if (details.length) {
            cv.line(636, 386, 1508, 386, 1, '#345468');
            let line = '', y = 425;
            for (const detail of details) {
                const next = line ? line + '  ·  ' + detail : detail;
                if (line && cv.textWidth(next, 24, { literal: true }) > 872) {
                    label(line, 636, y, 24, card.average ? AMBER : t.text);
                    line = detail;
                    y += 33;
                } else line = next;
            }
            label(line, 636, y, 24, card.average ? AMBER : t.text);
        }
    } else {
        label('Впереди', 636, 111, 28, BLUE, 'bold');
        const idle = !db ? 'База недоступна' : state.paused ? 'Мониторинг на паузе' :
            !hud ? 'Оповещения выключены' : !state.fix ? 'Ожидание позиции' : 'Камер впереди нет';
        const idleWidth = cv.textWidth(translate(idle), 50, { font: 'bold', literal: true });
        label(idle, 636, 243, idleWidth > 570 ? 50 * 570 / idleWidth : 50, t.text, 'bold');
        for (const radius of [67, 94, 122]) {
            cv.arc(1352, 266, radius, radius + 1.5, 0, 360, withAlpha(BLUE, 0.21));
        }
        cv.circle(1352, 266, 47, withAlpha(BLUE, 0.12));
        cameraIcon(cv, 1352, 266, BLUE);
    }
    return cv;
}

module.exports = { drawOverview, panel };
