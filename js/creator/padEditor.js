/**
 * PAD EDITOR (creator/padEditor.js)
 *
 * Page tabs, the pad grid and the pad inspector (steps, sample, light timing).
 */

import { audioEngine } from '../audio.js';
import {
    LAUNCHPAD_PADS,
    MAX_PAD_STEPS,
    MAX_PROJECT_PAGES,
    MIN_LIGHT_DURATION_SEC
} from '../constants.js';
import { getNaturalDurationMs, getShortestFrameMs, MIN_VISIBLE_FRAME_MS, parseCustomLightName } from '../customAnimationModel.js';
import { confirmDialog } from '../dialog.js';
import { getTranslation, translate } from '../i18n.js';
import { animations } from '../lights.js';
import { showNotification } from '../notifications.js';
import { countPresses, removePerformancePage } from '../performanceModel.js';
import { getActiveDeviceProfile } from '../physicalInterface.js';
import { checkDraftDeviceConsistency, getPadSteps } from '../projectCreatorModel.js';
import { creatorSession } from '../projectCreatorState.js';
import { hasStepContent } from '../projectModel.js';
import { getPadElement } from '../webInterface.js';
import { bindNumberInput, listen, setProps } from './dom.js';
import {
    getAnimationColor,
    getAnimationDisplayName,
    getAnimationSwatchColors,
    paintLightSwatch,
    renderLightPresets
} from './lightPicker.js';
import { stopPreview } from './preview.js';

export function renderPageTabs() {
    const draft = creatorSession.getDraft();
    if (!draft) return;
    const tabs = document.getElementById('creator-page-tabs');
    if (!tabs) return;
    tabs.replaceChildren();

    const activePageIndex = creatorSession.getActivePageIndex();
    draft.pages.forEach((_page, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'creator-page-tab';
        button.classList.toggle('selected', index === activePageIndex);
        button.textContent = String(index + 1);
        button.setAttribute('role', 'tab');
        button.setAttribute('aria-selected', String(index === activePageIndex));
        button.setAttribute('aria-label', translate('creator.page', { page: index + 1 }));
        button.addEventListener('click', () => {
            selectProjectPage(index);
        });
        tabs.appendChild(button);
    });

    setProps('creator-remove-page', { disabled: draft.pages.length <= 1 });
}

export function renderPadGrid() {
    const page = creatorSession.getCurrentPage();
    if (!page) return;

    const activePadIndex = creatorSession.getActivePadIndex();
    for (let index = 0; index < LAUNCHPAD_PADS; index++) {
        const pad = getPadElement(index);
        if (!pad) continue;

        const steps = getPadSteps(page, index);
        const hasContent = steps.some(hasStepContent);
        const step0 = steps[0] || {};
        const sample = step0.sample;
        const led = step0.light || '';

        pad.classList.toggle('creator-pad-assigned', hasContent);
        pad.classList.toggle('creator-pad-selected', index === activePadIndex);
        pad.setAttribute('aria-pressed', String(index === activePadIndex));

        if (steps.length > 1) {
            pad.dataset.steps = String(steps.length);
        } else {
            delete pad.dataset.steps;
        }

        const labels = [sample
            ? translate('creator.padAssigned', { pad: index + 1, file: sample.name })
            : translate('creator.padEmpty', { pad: index + 1 })];
        if (led) labels.push(translate('creator.padLightAssigned'));
        new Set(steps.map(step => step.pageChange).filter(target => target !== null))
            .forEach(target => labels.push(translate('creator.padPageChange', { page: target + 1 })));
        pad.setAttribute('aria-label', labels.join(', '));

        const ledColor = led ? getAnimationColor(led) : null;
        if (led) {
            pad.dataset.creatorLed = led;
        } else {
            delete pad.dataset.creatorLed;
        }
        // A light without colours gets a dashed ring, never a stand-in colour.
        pad.classList.toggle('creator-pad-colorless', Boolean(led) && !ledColor);
        if (ledColor) {
            pad.style.setProperty('--creator-led-color', ledColor);
        } else {
            pad.style.removeProperty('--creator-led-color');
        }
    }
}

/**
 * Removes the per-pad decorations renderPadGrid adds, restoring the performance
 * view without duplicating the list of classes and data attributes.
 */
export function clearPadDecorations() {
    for (let index = 0; index < LAUNCHPAD_PADS; index++) {
        const pad = getPadElement(index);
        if (!pad) continue;
        pad.classList.remove('creator-pad-assigned', 'creator-pad-selected', 'creator-pad-colorless', 'pressed');
        delete pad.dataset.creatorLed;
        delete pad.dataset.steps;
        pad.style.removeProperty('--creator-led-color');
        pad.removeAttribute('aria-pressed');
        pad.removeAttribute('aria-label');
    }
}

export function updateTargetDeviceWarnings() {
    const warningEl = document.getElementById('creator-target-warning');
    const draft = creatorSession.getDraft();
    if (!warningEl || !draft) return;
    setProps('creator-target-legacy-note', { hidden: draft.targetDevice !== 'legacy' });
    const messages = [];
    const rgbLightCount = checkDraftDeviceConsistency(draft);
    if (rgbLightCount > 0) {
        messages.push(translate('creator.warning.legacyWithRgb', { count: rgbLightCount }));
    }
    // The opposite case needs no warning: RGB models show every legacy colour.
    if (draft.targetDevice === 'rgb' && getActiveDeviceProfile()?.type === 'legacy') {
        messages.push(translate('creator.warning.rgbOnLegacy'));
    }
    if (messages.length > 0) {
        warningEl.hidden = false;
        warningEl.textContent = messages.join(' ');
    } else {
        warningEl.hidden = true;
        warningEl.textContent = '';
    }
}

function updateInspectorProjectHeader(draft, page) {
    let sampleCount = 0;
    if (page) {
        for (let i = 0; i < LAUNCHPAD_PADS; i++) {
            const padSteps = getPadSteps(page, i);
            if (padSteps.some(st => st.sample)) {
                sampleCount++;
            }
        }
    }
    setProps('project-creator-name', { value: draft.name });
    setProps('creator-target-device', { value: draft.targetDevice });
    setProps('creator-artist', { value: draft.artist || '' });
    setProps('creator-title', { value: draft.title || '' });
    setProps('creator-creator', { value: draft.creator || '' });
    setProps('creator-difficulty', { value: draft.difficulty || '' });
    setProps('creator-origin', { value: draft.origin || '' });
    setProps('creator-description', { value: draft.description || '' });
    setProps('creator-video', { value: draft.video || '' });
    setProps('creator-page-count', { textContent: `${creatorSession.getActivePageIndex() + 1} / ${draft.pages.length}` });
    setProps('creator-sample-count', { textContent: translate('creator.sampleCount', { count: sampleCount }) });
}

function renderStepPills(steps, activeStepIndex) {
    const stepIndicator = document.getElementById('creator-step-indicator');
    const stepPillsContainer = document.getElementById('creator-step-pills');
    const removeStepBtn = document.getElementById('creator-remove-step');

    if (stepIndicator) {
        stepIndicator.textContent = translate('creator.stepIndicator', {
            step: activeStepIndex + 1,
            total: steps.length
        });
    }

    if (removeStepBtn) {
        removeStepBtn.disabled = steps.length <= 1;
    }

    if (stepPillsContainer) {
        stepPillsContainer.replaceChildren(
            ...steps.map((_st, idx) => {
                const pill = document.createElement('button');
                pill.type = 'button';
                pill.className = 'creator-step-pill';
                pill.classList.toggle('selected', idx === activeStepIndex);
                pill.dataset.step = String(idx);
                pill.textContent = String(idx + 1);
                pill.setAttribute('role', 'tab');
                pill.setAttribute('aria-selected', String(idx === activeStepIndex));
                pill.addEventListener('click', () => {
                    creatorSession.setActiveStepIndex(idx);
                });
                return pill;
            })
        );
    }
}

function renderPadSampleControls(sample, animation, isMomentary) {
    const activePadIndex = creatorSession.getActivePadIndex();
    setProps('creator-selected-pad', { textContent: translate('creator.pad', { pad: activePadIndex + 1 }) });
    const sampleNameEl = document.getElementById('creator-sample-name');
    if (sampleNameEl) {
        sampleNameEl.textContent = sample
            ? translate('creator.sampleAssigned', { file: sample.name })
            : getTranslation('creator.sampleEmpty');
    }

    const previewBtn = document.getElementById('creator-preview-pad');
    if (previewBtn) {
        previewBtn.disabled = !sample && !animation;
        if (isMomentary) {
            previewBtn.textContent = translate('creator.playPadHold');
            previewBtn.title = translate('creator.playPadHoldHint');
        } else {
            previewBtn.textContent = getTranslation('creator.playPad');
            previewBtn.removeAttribute('title');
        }
    }
    setProps('creator-hold-hint', { hidden: !isMomentary });

    setProps('creator-remove-sample', { disabled: !sample });
}

function findDraftAnimation(lightName) {
    const id = parseCustomLightName(lightName);
    return id === null ? null : creatorSession.getAnimations().find(animation => animation.id === id) ?? null;
}

/**
 * A custom light plays at its own speed, or stretched to the sample when synced;
 * compressed too much, its shortest frames may not be seen at all.
 */
function describeCustomLightTiming(step, sample, animation) {
    const syncedMs = sample && step.syncToSound && step.buffer?.duration > 0 ? step.buffer.duration * 1000 : 0;
    if (!syncedMs) {
        return translate('creator.customLightOwnSpeed', { seconds: (getNaturalDurationMs(animation) / 1000).toFixed(2) });
    }
    const shortest = getShortestFrameMs(animation, syncedMs);
    return shortest < MIN_VISIBLE_FRAME_MS
        ? translate('creator.customLightTooFast', { ms: Math.round(shortest) })
        : translate('creator.customLightSynced', { seconds: (syncedMs / 1000).toFixed(2) });
}

/**
 * Light timing: "sync to sound" needs a sample; the manual duration is shown
 * whenever the light is not synced to one. Custom lights have no manual
 * duration (their frames set it): a note explains their timing instead.
 */
function renderLightTiming(step, sample) {
    const custom = findDraftAnimation(step.light);
    setProps('creator-light-sync', { checked: step.syncToSound, disabled: !sample });
    setProps('creator-light-duration', { value: step.duration });
    setProps('creator-manual-light-duration', { hidden: Boolean(custom || (sample && step.syncToSound)) });
    setProps('creator-custom-light-timing', custom
        ? { hidden: false, textContent: describeCustomLightTiming(step, sample, custom) }
        : { hidden: true });
}

function renderPadLightControls(currentStep, sample, animation, isMomentary) {
    setProps('creator-assigned-light', { hidden: !animation });
    setProps('creator-remove-light', { disabled: !animation });

    // Momentary lights last as long as the pad is held: no timing to set.
    const showTiming = Boolean(animation) && !isMomentary;
    setProps('creator-light-timing', { hidden: !showTiming });

    if (!animation) return;
    setProps('creator-assigned-name', { textContent: getAnimationDisplayName(animation) });
    const assignedSwatch = document.getElementById('creator-assigned-swatch');
    if (assignedSwatch) {
        const colors = getAnimationSwatchColors(animation);
        paintLightSwatch(assignedSwatch, colors);
        assignedSwatch.title = colors.length ? '' : getTranslation('creator.lightNoColor');
    }
    if (showTiming) renderLightTiming(currentStep, sample);
}

/** The page the step leads to: any other page of the project. Nothing to choose with a single page. */
function renderPageChange(step, pages) {
    const select = document.getElementById('creator-page-change');
    if (!select) return;
    const activePageIndex = creatorSession.getActivePageIndex();
    const option = (value, text) => Object.assign(document.createElement('option'), { value, textContent: text });
    select.replaceChildren(
        option('', getTranslation('creator.pageChangeNone')),
        ...pages.flatMap((_page, index) => (index === activePageIndex
            ? []
            : [option(String(index), translate('creator.page', { page: index + 1 }))]))
    );
    select.value = String(step.pageChange ?? '');
    setProps('creator-page-change-box', { hidden: pages.length < 2 });
}

export function renderSelectedPad() {
    const draft = creatorSession.getDraft();
    const page = creatorSession.getCurrentPage();
    const padInspector = document.getElementById('creator-pad-inspector');
    if (!draft || !padInspector) return;

    updateInspectorProjectHeader(draft, page);

    const activePadIndex = creatorSession.getActivePadIndex();
    padInspector.hidden = activePadIndex === null;
    setProps('creator-text-animation', { hidden: !creatorSession.getPendingTextAnimation() });
    if (activePadIndex === null || !page) return;

    const steps = getPadSteps(page, activePadIndex);
    // Render only: clamping is local. Writing the session here would emit a
    // re-entrant 'selection' notification from inside a render.
    const activeStepIndex = Math.min(creatorSession.getActiveStepIndex(), Math.max(0, steps.length - 1));
    const currentStep = steps[activeStepIndex] || steps[0] || {};
    const sample = currentStep.sample || null;
    const animation = currentStep.light || '';
    const isMomentary = !!(animation && animations[animation]?.type === 'momentary');

    renderStepPills(steps, activeStepIndex);
    renderPadSampleControls(sample, animation, isMomentary);
    renderPadLightControls(currentStep, sample, animation, isMomentary);
    renderPageChange(currentStep, draft.pages);

    renderLightPresets();
}

export function selectProjectPad(index) {
    if (!creatorSession.isEditorActive() || !Number.isInteger(index) || index < 0 || index >= LAUNCHPAD_PADS) return false;
    const alreadySelected = creatorSession.getActivePadIndex() === index;
    return creatorSession.batch(() => {
        creatorSession.setCreatorView('pads');
        if (!alreadySelected) creatorSession.setActivePadIndex(index);
        return true;
    });
}

/**
 * Selects a draft page. In edit mode a pad is always selected afterwards.
 * @param {number} index
 * @returns {boolean} False if the page does not exist.
 */
export function selectProjectPage(index) {
    return creatorSession.batch(() => {
        if (!creatorSession.setActivePageIndex(index)) return false;
        if (creatorSession.getStudioSubMode() === 'edit' && creatorSession.getActivePadIndex() === null) {
            creatorSession.setActivePadIndex(0);
        }
        return true;
    });
}

/** Removes the active page, asking first if the recorded performance is played on it too. */
async function removeProjectPage() {
    const { performance } = creatorSession.getDraft();
    const page = creatorSession.getActivePageIndex();
    const presses = countPresses(performance) - countPresses(removePerformancePage(performance, page));
    if (presses > 0 && !(await confirmDialog({
        message: translate('creator.performance.confirmRemovePage', { page: page + 1, presses }),
        confirmLabel: getTranslation('creator.removePage'),
        cancelLabel: getTranslation('creator.cancel')
    }))) return;
    creatorSession.removePage(page);
}

async function assignSample(file) {
    if (!file) return;
    stopPreview();
    const result = await creatorSession.assignStepSample(file, (f) => audioEngine.decodeAudioFile(f));
    // 'superseded' / 'stale' are silent: the user already moved on.
    if (result === 'failed') {
        showNotification(getTranslation('creator.errorDecode'), 'error');
    }
}

function chooseSample() {
    const fileInput = document.getElementById('creator-sample-file');
    if (fileInput) fileInput.click();
}

export function initPadEditorListeners() {
    listen('creator-add-page', 'click', () => {
        if (!creatorSession.addPage()) {
            showNotification(translate('creator.maxPagesReached', { max: MAX_PROJECT_PAGES }), 'warning', 6000);
        }
    });
    listen('creator-remove-page', 'click', removeProjectPage);

    listen('creator-import-sound', 'click', chooseSample);
    listen('creator-sample-file', 'change', event => {
        const file = event.target.files?.[0];
        if (!file) return;
        assignSample(file);
        event.target.value = '';
    });
    listen('creator-remove-sample', 'click', () => {
        if (creatorSession.getActivePadIndex() === null || !creatorSession.getCurrentPage()) return;
        stopPreview();
        creatorSession.removeStepSample();
    });

    listen('creator-add-step', 'click', () => {
        if (creatorSession.getActivePadIndex() === null || !creatorSession.getCurrentPage()) return;
        if (creatorSession.addStep() === -1) {
            showNotification(translate('creator.maxStepsReached', { max: MAX_PAD_STEPS }), 'warning');
        }
    });
    listen('creator-remove-step', 'click', () => {
        creatorSession.removeStep();
    });

    listen('creator-page-change', 'change', event => {
        const { value } = event.target;
        creatorSession.setStepPageChange(value === '' ? null : Number(value));
    });

    listen('creator-remove-light', 'click', () => {
        if (creatorSession.getActivePadIndex() === null) return;
        stopPreview();
        creatorSession.removeStepLight();
    });
    listen('creator-light-sync', 'change', event => {
        creatorSession.setStepLightSync(
            creatorSession.getActivePadIndex(),
            creatorSession.getActiveStepIndex(),
            event.target.checked
        );
    });

    bindNumberInput('creator-light-duration', {
        set: value => creatorSession.setStepLightDuration(undefined, undefined, value),
        target: () => creatorSession.getCurrentStep(),
        field: 'duration',
        min: MIN_LIGHT_DURATION_SEC
    });
}
