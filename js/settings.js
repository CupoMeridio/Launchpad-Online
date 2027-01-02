/**
 * APPLICATION SETTINGS & PERSISTENCE (settings.js)
 * 
 * Centralized, safe access to user settings and localStorage.
 * Handles storage unavailability (private browsing, quotas, disabled cookies, headless tests)
 * with robust defaults and value validation.
 */

import {
    LAUNCHPAD_ROTATION_MIN,
    LAUNCHPAD_ROTATION_MAX,
    LAUNCHPAD_SIZE_MIN,
    LAUNCHPAD_SIZE_MAX
} from './constants.js';

export const SETTINGS_KEYS = {
    LANGUAGE: 'ui.language',
    ACCENT_COLOR: 'ui.accentColor',
    ROTATION: 'launchpad.rotation',
    SCALE: 'launchpad.scale',
    MODEL_PREFERENCE: 'launchpad_model_preference',
    SIDEBAR_WIDTH: 'ui.sidebarWidth',
    INSPECTOR_WIDTH: 'ui.inspectorWidth',
    AUTO_PAGE_CHANGE: 'launchpad.autoPageChange',
    VIDEO_BACKGROUNDS: 'effects.videoBackgrounds',
    PAD_GLOW: 'effects.padGlow',
    VISUALIZER: 'effects.visualizer',
    DEBUG: 'launchpad.debug'
};

export const DEFAULT_UI_ACCENT = '#00aaff';

/**
 * Language used until the user picks one (then their choice is remembered),
 * and the fallback when a locale file cannot be loaded.
 */
export const DEFAULT_LANGUAGE = 'en';

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

/**
 * Safely retrieve a raw string from localStorage.
 * @param {string} key
 * @param {*} [defaultValue=null]
 * @returns {*}
 */
export function getStorageItem(key, defaultValue = null) {
    try {
        if (typeof localStorage === 'undefined' || !localStorage) return defaultValue;
        const value = localStorage.getItem(key);
        return value !== null ? value : defaultValue;
    } catch {
        return defaultValue;
    }
}

/**
 * Safely store a value in localStorage.
 * @param {string} key
 * @param {*} value
 * @returns {boolean} True if successfully stored.
 */
function setStorageItem(key, value) {
    try {
        if (typeof localStorage === 'undefined' || !localStorage) return false;
        localStorage.setItem(key, String(value));
        return true;
    } catch {
        return false;
    }
}

/**
 * Safely remove an item from localStorage.
 * @param {string} key
 * @returns {boolean} True if successfully removed.
 */
function removeStorageItem(key) {
    try {
        if (typeof localStorage === 'undefined' || !localStorage) return false;
        localStorage.removeItem(key);
        return true;
    } catch {
        return false;
    }
}

// ============================================================================
// TYPED GETTERS & SETTERS
// ============================================================================

export function getLanguageSetting(defaultValue = DEFAULT_LANGUAGE) {
    const val = getStorageItem(SETTINGS_KEYS.LANGUAGE, defaultValue);
    return (typeof val === 'string' && val.length >= 2) ? val : defaultValue;
}

export function setLanguageSetting(lang) {
    if (typeof lang === 'string' && lang.length >= 2) {
        return setStorageItem(SETTINGS_KEYS.LANGUAGE, lang);
    }
    return false;
}

export function getAccentColorSetting() {
    const val = getStorageItem(SETTINGS_KEYS.ACCENT_COLOR, DEFAULT_UI_ACCENT).trim();
    return HEX_COLOR_REGEX.test(val) ? val : DEFAULT_UI_ACCENT;
}

export function setAccentColorSetting(hex) {
    if (hex === null || hex === DEFAULT_UI_ACCENT) {
        return removeStorageItem(SETTINGS_KEYS.ACCENT_COLOR);
    }
    if (typeof hex === 'string' && HEX_COLOR_REGEX.test(hex.trim())) {
        return setStorageItem(SETTINGS_KEYS.ACCENT_COLOR, hex.trim());
    }
    return false;
}

/** Allowed range of each numeric setting (scale is a ratio, the size controls a percentage). */
const NUMBER_RANGES = {
    [SETTINGS_KEYS.ROTATION]: [LAUNCHPAD_ROTATION_MIN, LAUNCHPAD_ROTATION_MAX],
    [SETTINGS_KEYS.SCALE]: [LAUNCHPAD_SIZE_MIN / 100, LAUNCHPAD_SIZE_MAX / 100]
};

/** The number in `value`, brought within the key's range; null if it is not a number. */
function clampToRange(key, value) {
    const parsed = Number.parseFloat(value);
    if (!Number.isFinite(parsed)) return null;
    const [min, max] = NUMBER_RANGES[key];
    return Math.max(min, Math.min(max, parsed));
}

/** Reads a numeric setting, within its range; `defaultValue` when unset or invalid. */
function getNumberSetting(key, defaultValue) {
    return clampToRange(key, getStorageItem(key, null)) ?? defaultValue;
}

/** Saves a numeric setting within its range; null forgets it. Invalid values are ignored. */
function setNumberSetting(key, value) {
    if (value === null) return removeStorageItem(key);
    const clamped = clampToRange(key, value);
    return clamped !== null && setStorageItem(key, clamped);
}

export function getRotationSetting() {
    return getNumberSetting(SETTINGS_KEYS.ROTATION, 0);
}

export function setRotationSetting(angle) {
    return setNumberSetting(SETTINGS_KEYS.ROTATION, angle);
}

export function getScaleSetting() {
    return getNumberSetting(SETTINGS_KEYS.SCALE, 1);
}

export function setScaleSetting(scaleRatio) {
    return setNumberSetting(SETTINGS_KEYS.SCALE, scaleRatio);
}

export function getModelPreferenceSetting(allowedModels) {
    const raw = getStorageItem(SETTINGS_KEYS.MODEL_PREFERENCE, 'auto');
    return allowedModels.includes(raw) ? raw : 'auto';
}

export function setModelPreferenceSetting(model) {
    return setStorageItem(SETTINGS_KEYS.MODEL_PREFERENCE, model);
}

/** Switches the browser refused to save: they hold until the page is closed. */
const unsavedSwitches = new Map();

/**
 * A switch of the Options menu: on unless the user turned it off.
 * @param {string} key - One of SETTINGS_KEYS.
 * @returns {boolean}
 */
export function getSwitchSetting(key) {
    return unsavedSwitches.get(key) ?? getStorageItem(key, '1') !== '0';
}

/**
 * @param {string} key - One of SETTINGS_KEYS.
 * @param {boolean} enabled
 */
export function setSwitchSetting(key, enabled) {
    if (setStorageItem(key, enabled ? '1' : '0')) unsavedSwitches.delete(key);
    else unsavedSwitches.set(key, enabled);
}

export function getPanelWidthSetting(storageKey, defaultWidth, minWidth, maxWidth) {
    const raw = getStorageItem(storageKey, null);
    if (raw === null || raw === '') return defaultWidth;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return defaultWidth;
    return (parsed >= minWidth && parsed <= maxWidth) ? parsed : defaultWidth;
}

export function setPanelWidthSetting(storageKey, width) {
    const parsed = Number.parseInt(width, 10);
    if (Number.isFinite(parsed)) {
        return setStorageItem(storageKey, parsed);
    }
    return false;
}

export function isDebugSettingEnabled() {
    try {
        if (typeof window !== 'undefined') {
            const search = window.location?.search || '';
            if (new URLSearchParams(search).has('debug')) return true;
        }
        return getStorageItem(SETTINGS_KEYS.DEBUG, '0') === '1';
    } catch {
        return false;
    }
}
