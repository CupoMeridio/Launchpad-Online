/**
 * BACKGROUND MEDIA MODULE (background.js)
 * Manages background video and image selection, effect controls visibility,
 * and applies visual effects (overlay opacity, blur, brightness).
 */

import { syncInputSlider } from './formControls.js';
import { CATALOG_VIDEOS_PATH, getMediaKind, toCatalogName } from './constants.js';
import { logger } from './logger.js';

let currentBackgroundEl = null;
/** The background asked for last, on screen or not (see setVideoBackgroundsAllowed). */
let requestedMedia = null;
let videosAllowed = true;
/**
 * Blob URL created here for an uploaded file. Only this one is revoked: a blob
 * URL received as a string (e.g. an imported project's background) belongs to
 * whoever created it, which may apply it again later.
 */
let ownedBackgroundUrl = null;

const MEDIA_EFFECT_DEFAULTS = {
    opacity: 0,
    blur: 0,
    brightness: 100
};

// Whether the panel hosting the media effect controls is on screen. Pushed by
// the UI layer (ui.js), which owns menu and tab state, so this module never
// needs to import the UI.
let mediaControlsPanelVisible = false;

/**
 * Informs the module whether the Background customization panel is visible.
 * @param {boolean} isVisible
 */
export function setMediaControlsPanelVisible(isVisible) {
    mediaControlsPanelVisible = Boolean(isVisible);
    updateVideoControlsVisibility();
}

/**
 * Shows the media effect controls only when a background is active AND the
 * Background panel of the Customization menu is visible.
 */
function updateVideoControlsVisibility() {
    const videoControls = document.querySelector('.media-controls');
    if (!videoControls) return;

    const isMediaActive = currentBackgroundEl !== null;
    videoControls.classList.toggle('visible', isMediaActive && mediaControlsPanelVisible);
}

/**
 * Allows or forbids background videos (Options). A forbidden video is neither
 * shown nor downloaded; it stays the chosen background and comes back when
 * videos are allowed again.
 * @param {boolean} allowed
 */
export function setVideoBackgroundsAllowed(allowed) {
    if (videosAllowed === allowed) return;
    videosAllowed = allowed;
    if (requestedMedia && getMediaKind(requestedMedia) !== 'image') setBackgroundMedia(requestedMedia);
}

/**
 * Sets a background video or image.
 * @param {string|File|Blob|null} mediaFile - The media file name, path, Blob, or `null` to remove it.
 * @returns {Promise<void>} A promise that resolves when the media is ready to display.
 */
export function setBackgroundMedia(mediaFile) {
    const overlay = document.querySelector('.media-overlay');
    const backgroundMenu = document.getElementById('background-menu');
    if (backgroundMenu) {
        const buttons = backgroundMenu.querySelectorAll('.menu-option');
        buttons.forEach(b => b.classList.remove('selected'));
        if (typeof mediaFile === 'string') {
            const selector = mediaFile
                ? `[data-background="${CSS.escape(toCatalogName(mediaFile, CATALOG_VIDEOS_PATH))}"]`
                : '[data-background="none"]';
            const active = backgroundMenu.querySelector(selector);
            if (active) active.classList.add('selected');
        }
    }

    removeExistingBackground();
    requestedMedia = mediaFile || null;

    // Anything not recognisably an image is played as a video.
    const isImage = Boolean(mediaFile) && getMediaKind(mediaFile) === 'image';

    if (!mediaFile || (!isImage && !videosAllowed)) {
        if (overlay) overlay.classList.remove('active');
        currentBackgroundEl = null;
        // A video that is only held back keeps its effects for when it returns.
        if (!mediaFile) resetMediaControls();
        updateVideoControlsVisibility();
        return Promise.resolve();
    }

    return new Promise((resolve) => {
        let mediaSrc = '';

        if (typeof mediaFile === 'object' && mediaFile !== null) {
            mediaSrc = URL.createObjectURL(mediaFile);
            ownedBackgroundUrl = mediaSrc;
        } else if (typeof mediaFile === 'string') {
            mediaSrc = (mediaFile.includes('/') || mediaFile.startsWith('blob:') || mediaFile.startsWith('data:'))
                ? mediaFile
                : `${CATALOG_VIDEOS_PATH}${mediaFile}`;
        }

        let mediaEl;
        if (isImage) {
            mediaEl = document.createElement('img');
            mediaEl.onload = () => resolve();
            mediaEl.onerror = () => {
                logger.error(`Error loading background image: ${mediaSrc}`);
                resolve();
            };
        } else {
            mediaEl = document.createElement('video');
            mediaEl.autoplay = true;
            mediaEl.loop = true;
            mediaEl.muted = true;
            mediaEl.oncanplaythrough = () => resolve();
            mediaEl.onerror = () => {
                logger.error(`Error loading background video: ${mediaSrc}`);
                resolve();
            };
        }

        mediaEl.className = 'background-media';
        mediaEl.src = mediaSrc;

        document.body.appendChild(mediaEl);
        if (overlay) overlay.classList.add('active');
        currentBackgroundEl = mediaEl;

        applyVideoEffects();
        updateVideoControlsVisibility();
    });
}

function resetMediaControls() {
    const opacitySlider = document.getElementById('opacity-slider');
    const blurSlider = document.getElementById('blur-slider');
    const brightnessSlider = document.getElementById('brightness-slider');
    const opacityInput = document.getElementById('opacity-input');
    const blurInput = document.getElementById('blur-input');
    const brightnessInput = document.getElementById('brightness-input');

    if (opacitySlider && blurSlider && brightnessSlider) {
        opacitySlider.value = MEDIA_EFFECT_DEFAULTS.opacity;
        blurSlider.value = MEDIA_EFFECT_DEFAULTS.blur;
        brightnessSlider.value = MEDIA_EFFECT_DEFAULTS.brightness;

        if (opacityInput && blurInput && brightnessInput) {
            opacityInput.value = MEDIA_EFFECT_DEFAULTS.opacity;
            blurInput.value = MEDIA_EFFECT_DEFAULTS.blur;
            brightnessInput.value = MEDIA_EFFECT_DEFAULTS.brightness;
        }

        applyVideoEffects();
    }
}

function applyVideoEffects() {
    const overlay = document.querySelector('.media-overlay');
    const opacityInput = document.getElementById('opacity-input');
    const blurInput = document.getElementById('blur-input');
    const brightnessInput = document.getElementById('brightness-input');

    if (overlay && opacityInput && blurInput && brightnessInput) {
        const opacity = opacityInput.value / 100;
        overlay.style.backgroundColor = `rgba(18, 18, 18, ${opacity})`;

        if (currentBackgroundEl) {
            // Convert percentage (0-100) to pixels (0-20px) for blur
            const blurPx = (blurInput.value / 100) * 20;
            const brightness = brightnessInput.value / 100;
            currentBackgroundEl.style.filter = `blur(${blurPx}px) brightness(${brightness})`;
        }
    }
}

/**
 * Initializes background media effect controls.
 */
export function initializeBackgroundControls() {
    const opacitySlider = document.getElementById('opacity-slider');
    const blurSlider = document.getElementById('blur-slider');
    const brightnessSlider = document.getElementById('brightness-slider');

    if (opacitySlider && blurSlider && brightnessSlider) {
        resetMediaControls();

        syncInputSlider({ sliderId: 'opacity-slider', inputId: 'opacity-input', min: 0, max: 100, onChange: applyVideoEffects });
        syncInputSlider({ sliderId: 'blur-slider', inputId: 'blur-input', min: 0, max: 100, onChange: applyVideoEffects });
        syncInputSlider({ sliderId: 'brightness-slider', inputId: 'brightness-input', min: 0, max: 200, onChange: applyVideoEffects });
    }

    const fileInput = document.getElementById('background-file-input');
    const fileTrigger = document.getElementById('background-file-trigger');
    if (fileTrigger && fileInput) {
        fileTrigger.addEventListener('click', function () {
            fileInput.click();
        });
    }
    if (fileInput) {
        fileInput.addEventListener('change', function () {
            const file = this.files && this.files[0];
            if (!file) return;
            setBackgroundMedia(file);
        });
    }
}

/**
 * Removes the current background element and releases the blob URL of an
 * uploaded file, preventing memory leaks from repeated uploads.
 */
function removeExistingBackground() {
    if (ownedBackgroundUrl) URL.revokeObjectURL(ownedBackgroundUrl);
    ownedBackgroundUrl = null;
    const existingMedia = document.querySelectorAll('.background-media');
    existingMedia.forEach(el => el.remove());
}
