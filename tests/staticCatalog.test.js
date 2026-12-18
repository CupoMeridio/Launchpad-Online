import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildCatalog } from '../scripts/build-static-catalog.mjs';

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('static-data.json matches the project files and asset folders', () => {
    const actual = JSON.parse(readFileSync(path.join(workspaceRoot, 'js/static-data.json'), 'utf8'));
    assert.deepEqual(actual, buildCatalog(), 'run npm run catalog after changing a project or an asset');
});

test('every built-in project declares its catalog classification', () => {
    const catalog = buildCatalog();
    for (const project of catalog.projects) {
        assert.ok(project.difficulty, `${project.id} must declare a difficulty`);
        assert.ok(project.origin, `${project.id} must declare an origin`);
        assert.ok(project.targetDevice, `${project.id} must declare a target device`);
    }
});
