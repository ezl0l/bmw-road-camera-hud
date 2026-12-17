'use strict';

const { listSheet } = require('./kit/sheet');
const { colors, text, chevron } = require('./instrument-ui');
const { t } = require('./localization');

const columns = [
    ['Проекция', ['hud', 'hudSize', 'overspeedKmh', 'hudX', 'hudY']],
    ['Единицы и журнал', ['speedUnit', 'distanceUnit', 'adaptiveAlert', 'alertSeconds', 'tripLog']],
];

function openSetting(ctx, item, redraw) {
    const settings = ctx.settings;
    if (item.type === 'bool') {
        settings.set(item.key, !settings.get(item.key), 'user');
        return redraw();
    }
    const picker = listSheet(settings);
    picker.settings = true;
    picker.open = item;
    const values = item.type === 'choice' ? item.options.map(([value]) => value) : item.steps;
    picker.sub = Math.max(0, values.indexOf(settings.get(item.key)));
    const choose = picker.choose.bind(picker);
    picker.choose = () => { choose(); return 'close'; };
    picker.back = () => 'close';
    return ctx.sheet(picker);
}

function drawSettings(ctx, showDiagnostics, redraw, toggleDiagnostics, state, db) {
    const cv = ctx.canvas(1600, 520).clear(colors.bg);
    const { settings } = ctx;
    const label = (value, x, y, size, color, options) => text(cv, t(value), x, y, size, color, options);
    label(showDiagnostics ? 'База камер и диагностика' : 'Настройки', 56, 106, 43, colors.text, { width: 1400 });
    if (showDiagnostics) {
        const total = db ? String(db.size).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : t('База недоступна');
        const road = state.roadMode === 'matched' ? 'Маршрут BMW' :
            state.roadMode === 'horizon' ? 'Дорога BMW' : 'По курсу';
        const rows = [
            ['База камер', total],
            ['Позиция', state.fix ? 'Получена' : 'Ожидание'],
            ['Привязка', state.fix ? road : '—'],
        ];
        const primary = db && (db.mapatlas ? db.primary : db);
        if (primary && primary.date) rows.push(['Снимок основной базы', primary.date]);
        if (db && db.mapatlas) rows.push(['MapAtlas / MapMetrics', db.mapatlas.date || '—']);
        rows.forEach(([name, value], i) => {
            const y = 132 + i * 57;
            cv.line(56, y, 1544, y, 1, colors.line);
            label(name, 56, y + 36, 27, colors.dim);
            label(value, 1544, y + 36, 27, colors.text, { align: 'right' });
        });
    } else {
        columns.forEach(([title, keys], col) => {
            const x = col ? 830 : 56, right = x + 714;
            label(title, x, 159, 26, colors.text);
            const items = keys.map(key => settings.item(key)).filter(item => item && settings.shown(item));
            items.forEach((item, index) => {
                const y = 177 + index * 51;
                cv.line(x, y, right, y, 1, colors.line);
                label(item.label, x, y + 33, 25, colors.text, { width: item.type === 'bool' ? 630 : 435 });
                if (item.type === 'bool') {
                    const on = settings.get(item.key);
                    cv.roundRect(right - 55, y + 14, 53, 23, 11, on ? '#44594f' : colors.line);
                    cv.circle(right - (on ? 14 : 43), y + 25.5, 6, colors.text);
                } else {
                    label(settings.display(item.key), right - 29, y + 33, 23, colors.dim, { align: 'right', width: 248 });
                    chevron(cv, right - 4, y + 25, colors.dim);
                }
                if (typeof cv.target === 'function')
                    cv.target(x, y + 2, 714, 47, () => openSetting(ctx, item, redraw), 'setting-' + item.key, 3);
            });
            cv.line(x, 177 + items.length * 51, right, 177 + items.length * 51, 1, colors.line);
        });
    }
    cv.line(56, 455, 1544, 455, 1, colors.line);
    label(showDiagnostics ? 'Назад' : 'База камер и диагностика', 56, 492, 23, colors.dim, { width: 720 });
    if (ctx.openKitSettings) label('Все настройки', 1544, 492, 23, colors.dim, { align: 'right', width: 680 });
    if (typeof cv.target === 'function') {
        cv.target(52, 460, 725, 51, toggleDiagnostics, 'settings-diagnostics', 3);
        if (ctx.openKitSettings) cv.target(824, 460, 724, 51, ctx.openKitSettings, 'settings-all', 3);
    }
    return cv;
}

module.exports = { drawSettings };
