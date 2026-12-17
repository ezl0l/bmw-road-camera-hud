'use strict';

const colors = {
    bg: '#17191c', text: '#f0f0eb', dim: '#aeb2b8', line: '#373a40',
    surface: '#1e2125', trace: '#a6c4c6', road: '#626970', warning: '#efb6a2',
    limit: '#ee6156', bright: '#ff382f', dimFlash: '#a8463d',
};

function theme(base) {
    return Object.assign({}, base, colors, { sel: '#4e6d65', accent: colors.text, selText: colors.text, instrument: true });
}

function text(cv, value, x, y, size, color, options = {}) {
    const { width, ...style } = options;
    style.literal = true;
    if (width) {
        const measured = cv.textWidth(value, size, style);
        if (measured > width) size *= width / measured;
    }
    cv.text(value, x, y, size, color, style);
}

function cameraIcon(cv, x, y, scale, color) {
    cv.polyline([[0, 15], [0, 3], [6, 3], [8, 0], [15, 0], [17, 3], [23, 3], [23, 15], [0, 15]]
        .map(([dx, dy]) => [x + dx * scale, y + dy * scale]), 1.5 * scale, color);
    cv.arc(x + 11.5 * scale, y + 9 * scale, 2.4 * scale, 3.5 * scale, 0, 360, color);
}

function chevron(cv, x, y, color) {
    cv.polyline([[x - 5, y - 6], [x + 1, y], [x - 5, y + 6]], 1.6, color);
}

function limitColor(flash) {
    return flash === 'bright' ? colors.bright : flash === 'dim' ? colors.dimFlash : colors.limit;
}

module.exports = { colors, theme, text, cameraIcon, chevron, limitColor };
