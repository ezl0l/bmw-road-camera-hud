'use strict';

const { local } = require('./cameras');
const { CLIP_MS } = require('./trip-journal');
const { withAlpha } = require('./kit/canvas');
const { panel } = require('./app-view');
const { t: translate, cameraLabel, decimal } = require('./localization');
const { speedValue, speedUnit, formatSpeed } = require('./units');

const ROWS = 3;

function stamp(ms, full) {
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, '0');
    const time = pad(d.getHours()) + ':' + pad(d.getMinutes());
    return full ? pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear() + '  ' + time : time;
}

function drawJournal(ctx, journal, page, openPass, units) {
    const theme = ctx.theme();
    const cv = ctx.canvas(1600, 520).clear(theme.bg);
    const pages = [];
    for (const trip of journal ? journal.trips : []) {
        const events = trip.events.slice().reverse();
        if (!events.length) pages.push({ trip, events });
        for (let i = 0; i < events.length; i += ROWS)
            pages.push({ trip, events: events.slice(i, i + ROWS) });
    }
    const index = Math.max(0, Math.min(page, pages.length - 1));
    const selected = pages[index];
    const label = (value, x, y, size, colour, align) => cv.text(translate(value), x, y, size, colour,
        { align: align || 'left', literal: true });
    if (!selected) {
        panel(cv, theme, 44, 50, 1512, 438);
        label('Записей пока нет', 800, 247, 47, theme.text, 'center');
        label('Здесь появятся проезды, при которых приложение зафиксировало вероятное превышение.',
            800, 306, 26, theme.dim, 'center');
    } else {
        const { trip, events } = selected;
        const name = journal.active === trip ? 'Текущая поездка' : 'Поездка';
        label(translate(name) + '  ·  ' + stamp(trip.started, true), 68, 96, 38, theme.text);
        if (pages.length > 1) label((index + 1) + ' / ' + pages.length, cv.own ? 1368 : 1514, 109, 26, theme.dim, 'right');
        label('Проезды с вероятным превышением', 68, 132, 25, theme.dim);
        if (!events.length) {
            panel(cv, theme, 44, 151, 1512, 337);
            label('За эту поездку записей нет', 800, 319, 36, theme.text, 'center');
        }
        events.forEach((entry, row) => {
            const y = 211 + row * 108;
            const source = entry.source === 'route' || entry.source === 'horizon' ? 'дорога BMW' : 'по курсу';
            const excess = entry.speed - entry.limit;
            panel(cv, theme, 44, y - 59, 1512, 98);
            label(stamp(entry.time, false), 74, y - 5, 28, '#82d7ef');
            label(cameraLabel(entry.type), 203, y - 7, 33, theme.text);
            label(entry.lat.toFixed(5) + ', ' + entry.lon.toFixed(5) + '  ·  ' + translate(source), 203, y + 22, 23, theme.dim);
            const speed = formatSpeed(entry.speed, units, 1);
            const measured = entry.average ? translate('Средняя {0}', speed) : speed;
            label(measured, 1252, y - 7, 32, theme.text, 'right');
            label(translate('Лимит {0}', formatSpeed(entry.limit, units)), 1252, y + 22, 23, theme.dim, 'right');
            cv.roundRect(1280, y - 36, 216, 53, 12, '#382b21');
            const difference = speedValue(excess, units) < 0.05 ?
                '<' + decimal(0.1) + ' ' + speedUnit(units) : '+' + formatSpeed(excess, units, 1);
            label(difference, 1388, y - 2, 28, '#ffc383', 'center');
            if (openPass && typeof cv.target === 'function') {
                cv.polyline([[1517, y - 20], [1528, y - 9], [1517, y + 2]], 2, theme.dim);
                cv.target(44, y - 59, 1512, 98, () => openPass(entry), 'camera-pass-' + entry.time + '-' + row, 22);
            }
        });
    }
    return { canvas: cv, page: index, pages: pages.length, entries: selected ? selected.events : [] };
}

function drawPass(ctx, entry, units) {
    const t = ctx.theme();
    const cv = ctx.canvas(1600, 520).clear(t.bg);
    const label = (value, x, y, size, colour, align = 'left') =>
        cv.text(translate(value), x, y, size, colour, { align, literal: true });
    if (!entry) {
        panel(cv, t, 44, 50, 1512, 438);
        label('Выберите проезд камеры в журнале', 800, 270, 36, t.text, 'center');
        return cv;
    }

    label(cameraLabel(entry.type), 70, 69, 40, t.text);
    label(stamp(entry.time, true) + ' · ' + translate(entry.average ? 'Средняя {0}' : 'Оценка {0}',
        formatSpeed(entry.speed, units, 1)) + ' · ' + translate('Лимит {0}', formatSpeed(entry.limit, units)), 70, 111, 27, t.dim);
    label(entry.lat.toFixed(5) + ', ' + entry.lon.toFixed(5), 1520, 69, 24, t.dim, 'right');
    const detail = entry.analysis;
    if (!detail) {
        panel(cv, t, 44, 143, 1512, 345);
        label('Для этой записи доступна только сводка', 70, 202, 34, t.text);
        label('График и схема сохраняются для новых проездов с телеметрией.', 70, 249, 26, t.dim);
        return cv;
    }

    panel(cv, t, 44, 133, 893, 367);
    panel(cv, t, 956, 133, 600, 367);
    const plot = { x: 130, y: 202, w: 775, h: 205 };
    const data = (Array.isArray(detail.speed) ? detail.speed : []).filter((p) => Array.isArray(p) &&
        Number.isFinite(p[0]) && Math.abs(p[0]) <= CLIP_MS && Number.isFinite(p[1]) && p[1] >= 0)
        .map(([at, speed]) => [at, speedValue(speed, units)]);
    const grid = withAlpha(t.dim, 0.26);
    const accent = '#82d7ef', warning = '#ffc383';
    const x = (ms) => plot.x + (ms + CLIP_MS) * plot.w / (2 * CLIP_MS);
    label(translate('Скорость, {0}', speedUnit(units)), 70, 177, 29, t.text);
    if (!detail.complete) label('Неполное окно записи', plot.x + plot.w, 177, 22, t.dim, 'right');

    if (data.length) {
        const limit = speedValue(entry.limit, units);
        const values = [limit].concat(data.map((p) => p[1]));
        const low = Math.min(...values), high = Math.max(...values);
        const step = Math.max(5, 5 * Math.ceil((high - low + 4) / 20));
        const bottom = Math.max(0, Math.floor((low - 2) / step) * step);
        const top = Math.max(bottom + 2 * step, Math.ceil((high + 2) / step) * step);
        const y = (v) => plot.y + (top - v) * plot.h / (top - bottom);
        for (let v = bottom; v <= top; v += step) {
            cv.line(plot.x, y(v), plot.x + plot.w, y(v), 1, grid);
            label(String(v), plot.x - 12, y(v) + 7, 18, t.dim, 'right');
        }
        cv.line(plot.x, y(limit), plot.x + plot.w, y(limit), 2, warning);
        cv.line(x(0), plot.y, x(0), plot.y + plot.h, 2, withAlpha(t.text, 0.55));
        const [[firstT, firstV]] = data;
        cv.circle(x(firstT), y(firstV), 3.5, accent);
        for (let i = 1; i < data.length; i++) {
            const [a, va] = data[i - 1], [b, vb] = data[i];
            if (b - a <= 1600) cv.line(x(a), y(va), x(b), y(vb), 3, accent);
            cv.circle(x(b), y(vb), 3.5, accent);
        }
        label('−8 с', x(-CLIP_MS), 440, 20, t.dim, 'center');
        label('Проезд', x(0), 440, 20, t.text, 'center');
        label('+8 с', x(CLIP_MS), 440, 20, t.dim, 'center');
        cv.line(130, 474, 152, 474, 3, accent);
        label('Скорость', 164, 481, 21, t.dim);
        cv.line(300, 474, 322, 474, 2, warning);
        label('Лимит', 334, 481, 21, t.dim);
    } else label('Нет сохранённых отсчётов скорости', 70, 240, 26, t.dim);

    const map = { x: 985, y: 198, w: 542, h: 246 };
    label('Схема проезда', map.x, 177, 29, t.text);
    cv.roundRect(map.x, map.y, map.w, map.h, 12, withAlpha(t.dim, 0.09));
    const validCoordinates = (p, index) => Array.isArray(p) &&
        Number.isFinite(p[index]) && Number.isFinite(p[index + 1]);
    const road = (Array.isArray(detail.road) ? detail.road : []).filter((p) => validCoordinates(p, 0))
        .map(([lat, lon]) => local(entry, { lat, lon }));
    const positions = (Array.isArray(detail.track) ? detail.track : []).filter((p) =>
        validCoordinates(p, 1) && Number.isFinite(p[0]) && Math.abs(p[0]) <= CLIP_MS);
    const track = positions.map(([, lat, lon]) => local(entry, { lat, lon }));
    const all = [{ x: 0, y: 0 }].concat(road, track);
    const minX = Math.min(...all.map((p) => p.x)), maxX = Math.max(...all.map((p) => p.x));
    const minY = Math.min(...all.map((p) => p.y)), maxY = Math.max(...all.map((p) => p.y));
    const scale = Math.min((map.w - 58) / Math.max(35, maxX - minX), (map.h - 58) / Math.max(35, maxY - minY));
    const move = (p) => [
        map.x + map.w / 2 + (p.x - (minX + maxX) / 2) * scale,
        map.y + map.h / 2 - (p.y - (minY + maxY) / 2) * scale,
    ];
    if (road.length > 1) cv.polyline(road.map(move), 6, '#526b82');
    const trackPixels = track.map(move);
    for (let i = 0; i < trackPixels.length; i++) {
        const [px, py] = trackPixels[i];
        if (i > 0 && positions[i][0] - positions[i - 1][0] <= 2500) {
            const [prevX, prevY] = trackPixels[i - 1];
            cv.line(prevX, prevY, px, py, 3.5, accent);
        }
        cv.circle(px, py, i === trackPixels.length - 1 ? 4 : 2, accent);
    }
    const marker = move({ x: 0, y: 0 });
    cv.arc(marker[0], marker[1], 6.5, 9.5, 0, 360, warning);
    const legends = [['Камера', warning]];
    if (track.length) legends.push(['Запись GPS', accent]);
    if (road.length > 1) legends.push(['Дорога BMW', '#728aa1']);
    legends.forEach(([text, color], i) => {
        const left = map.x + i * 165;
        cv.circle(left + 6, 472, 4, color);
        label(text, left + 18, 480, 20, t.dim);
    });
    return cv;
}

module.exports = { drawJournal, drawPass };
