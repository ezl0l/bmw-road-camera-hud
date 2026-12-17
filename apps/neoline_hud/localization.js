'use strict';

const words = require('./locales');
const LANGUAGES = ['en', 'de', 'fr', 'es'];
const HMI_LANGUAGES = {
    RUSSISCH: 'ru', DEUTSCH: 'de', FRANZOESISCH: 'fr', FRANZOESISCH__CA: 'fr',
    SPANISCH: 'es', SPANISCH__US: 'es',
};
const HMI_CONTEXT = 'de.bmw.infotainment.hmi.hmicontext.HMIContext';
const CAMERA_MODELS = {
    'Стрелка': 'Strelka', 'Поток': 'Potok', 'Робот': 'Robot', 'Крис': 'Kris', 'Арена': 'Arena',
    'Птолемей': 'Ptolemy', 'Полискан': 'PoliScan', 'Орлан': 'Orlan', 'Платон': 'Platon',
    'Кречет': 'Krechet', 'Форсаж': 'Forsazh', 'Дозор': 'Dozor', 'Сергек': 'Sergek', 'Места': 'Mesta',
    'Оскон': 'Oskon', 'Вокорд': 'Vocord', 'Одиссей': 'Odyssey', 'Пульсар': 'Pulsar',
    'Автоураган': 'AutoUragan', 'Кордон': 'Cordon', 'Азимут': 'Azimut', 'Автодория': 'Avtodoria',
    'Интегра': 'Integra', 'Автопатруль': 'Avtopatrul', 'Скат': 'Skat',
};

let current = 'ru';

function setDisplayLanguage(value) {
    if (typeof value !== 'string' || !value) return false;
    const tag = value.toLowerCase().split(/[-_]/)[0];
    const next = HMI_LANGUAGES[value.toUpperCase()] || (tag === 'ru' || LANGUAGES.includes(tag) ? tag : 'en');
    if (next === current) return false;
    current = next;
    return true;
}

function language() { return current; }

function t(key, ...args) {
    const row = Object.prototype.hasOwnProperty.call(words, key) ? words[key] : null;
    let label = row && current !== 'ru' ? row[LANGUAGES.indexOf(current)] : key;
    if (!row && current !== 'ru' && typeof key === 'string') {
        label = key.replace(/^(\d+ )([с]|км\/ч)$/, (_, number, unit) => number + t(unit));
        label = label.replace(/^(\d+) км\/ч \/ (\d+(?:,\d+)?) ми\/ч$/, (_, kmh, mph) =>
            kmh + ' ' + t('км/ч') + ' / ' + decimal(mph.replace(',', '.')) + ' ' + t('ми/ч'));
        if (key.startsWith('Version ')) label = t('Version') + key.slice(7);
    }
    return args.length ? label.replace(/\{(\d+)\}/g, (match, i) => i in args ? String(args[i]) : match) : label;
}

function cameraLabel(label) {
    return current !== 'ru' && Object.prototype.hasOwnProperty.call(CAMERA_MODELS, label) ? CAMERA_MODELS[label] : t(label);
}

function decimal(value) { return current === 'en' ? String(value) : String(value).replace('.', ','); }

module.exports = { HMI_CONTEXT, LANGUAGES, setDisplayLanguage, language, t, cameraLabel, decimal };
