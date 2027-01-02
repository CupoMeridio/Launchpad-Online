/**
 * FORM CONTROLS MODULE (formControls.js)
 * 
 * Centralizes reusable form control patterns like synchronized
 * slider + number input pairs, and the switches of the Options menu.
 */

import { getSwitchSetting, setSwitchSetting } from './settings.js';

/**
 * Binds the checkbox of an Options switch: it starts as saved, and is saved on change.
 * @param {string} toggleId
 * @param {string} key - One of SETTINGS_KEYS.
 * @param {function(): void} [onChange] - Called after each change.
 */
export function bindSwitch(toggleId, key, onChange) {
    const toggle = document.getElementById(toggleId);
    if (!toggle) return;
    toggle.checked = getSwitchSetting(key);
    toggle.addEventListener('change', () => {
        setSwitchSetting(key, toggle.checked);
        onChange?.();
    });
}

/**
 * Keeps a range slider and its number input in sync and reports valid values.
 * The slider always reports (clamped); the input reports only in-range values
 * while typing and is clamped when it loses focus.
 * @param {object} options
 * @param {string} options.sliderId
 * @param {string} options.inputId
 * @param {number} options.min
 * @param {number} options.max
 * @param {boolean} [options.isFloat=false] - Parse values as floats instead of integers.
 * @param {function(number): void} options.onChange - Called with each accepted value.
 */
export function syncInputSlider({ sliderId, inputId, min, max, isFloat = false, onChange }) {
    const slider = document.getElementById(sliderId);
    const input = document.getElementById(inputId);

    if (!slider || !input) return;

    const updateValue = (val, source) => {
        let value = isFloat ? parseFloat(val) : parseInt(val, 10);

        if (isNaN(value)) return;

        const clampedValue = Math.max(min, Math.min(max, value));

        if (source === 'slider') {
            input.value = String(clampedValue);
            onChange(clampedValue);
        } else if (source === 'input') {
            if (value >= min && value <= max) {
                slider.value = String(value);
                onChange(value);
            }
        }
    };

    slider.addEventListener('input', function () {
        updateValue(this.value, 'slider');
    });

    input.addEventListener('input', function () {
        updateValue(this.value, 'input');
    });

    input.addEventListener('blur', function () {
        let value = isFloat ? parseFloat(this.value) : parseInt(this.value, 10);
        if (isNaN(value)) value = min;
        const clampedValue = Math.max(min, Math.min(max, value));
        this.value = String(clampedValue);
        slider.value = String(clampedValue);
        onChange(clampedValue);
    });
}