/**
 * A built-in project changes page by itself everywhere or nowhere: mixing the
 * two would confuse whoever plays it. Where it does, playing the recorded
 * performance must bring on every page with the pads alone.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { CHORD_WINDOW_MS } from '../js/constants.js';
import { hasPageChanges, readPagePads } from '../js/projectModel.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = file => JSON.parse(readFileSync(path.join(root, file), 'utf8'));

/** The pages that come on when only the pads are pressed, as "page@press number". */
function playPads({ pages, performance }) {
    const pads = pages.map(page => readPagePads(page));
    const presses = new Map();
    const changes = [];
    let page = 0;
    let pending = null;
    performance.filter(event => event.pad !== undefined).forEach(({ time, pad }, index) => {
        if (pending && time - pending.time >= CHORD_WINDOW_MS) {
            page = pending.page;
            pending = null;
            changes.push(`${page}@${index}`);
        }
        const key = `${page}:${pad}`;
        const count = presses.get(key) ?? 0;
        presses.set(key, count + 1);
        const steps = pads[page][pad];
        const target = steps[count % steps.length]?.pageChange ?? null;
        if (target !== null) pending = { page: target, time: pending?.time ?? time };
    });
    return changes;
}

/** The pages of the recording, in the same form. */
function recordedChanges({ performance }) {
    const changes = [];
    let presses = 0;
    for (const { page } of performance) {
        if (page === undefined) presses++;
        else changes.push(`${page}@${presses}`);
    }
    return changes;
}

for (const { name, configPath } of readJson('js/static-data.json').projects) {
    const project = readJson(configPath);
    if (!hasPageChanges(project)) continue;
    test(`${name} changes every page by itself, at the right moment`, () => {
        assert.deepEqual(playPads(project), recordedChanges(project));
    });
}
