import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from './helpers/browserStubs.js';
import { openDialog, closeDialog, confirmDialog, isDialogOpen } from '../js/dialog.js';

test('opens a dialog as a modal, once, and closes it', () => {
    const dialog = createElement('dialog');
    let modals = 0;
    const showModal = dialog.showModal;
    dialog.showModal = () => { modals += 1; showModal(); };

    openDialog(dialog);
    openDialog(dialog); // already open: the browser would throw
    assert.equal(modals, 1);
    assert.equal(isDialogOpen(dialog), true);

    closeDialog(dialog);
    assert.equal(isDialogOpen(dialog), false);
});

test('closing reports the close event only if the dialog was open', () => {
    const dialog = createElement('dialog');
    let closeEvents = 0;
    dialog.addEventListener('close', () => { closeEvents += 1; });
    closeDialog(dialog);
    assert.equal(closeEvents, 0, 'already closed: nothing to report');
    openDialog(dialog);
    closeDialog(dialog);
    assert.equal(closeEvents, 1);
});

test('ignores a missing dialog', () => {
    assert.doesNotThrow(() => openDialog(null));
    assert.doesNotThrow(() => closeDialog(null));
});

/** Installs a fake document with the confirmation dialog's elements. */
async function withConfirmMarkup(run) {
    const parts = new Map();
    const previousDocument = globalThis.document;
    globalThis.document = {
        getElementById: id => {
            if (!parts.has(id)) parts.set(id, createElement('div', { id }));
            return parts.get(id);
        }
    };
    try {
        await run(parts);
    } finally {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
}

test('confirmDialog resolves true only on confirm and closes the dialog', async () => {
    await withConfirmMarkup(async parts => {
        const dialog = parts.get('confirm-dialog') ?? globalThis.document.getElementById('confirm-dialog');
        const answer = confirmDialog({
            title: 'Delete?',
            message: 'This cannot be undone.',
            confirmLabel: 'Delete',
            cancelLabel: 'Cancel'
        });

        assert.equal(dialog.getAttribute('open'), '', 'the dialog opens');
        assert.equal(parts.get('confirm-dialog-title').textContent, 'Delete?');
        assert.equal(parts.get('confirm-dialog-title').hidden, false);
        assert.equal(parts.get('confirm-dialog-message').textContent, 'This cannot be undone.');
        assert.equal(parts.get('confirm-dialog-confirm').textContent, 'Delete');

        parts.get('confirm-dialog-confirm').dispatch('click');
        assert.equal(await answer, true);
        assert.equal(dialog.getAttribute('open'), null, 'the dialog closes');
    });
});

test('confirmDialog resolves false when cancelled, dismissed or replaced', async () => {
    await withConfirmMarkup(async parts => {
        const dialog = parts.get('confirm-dialog') ?? globalThis.document.getElementById('confirm-dialog');
        const ask = () => confirmDialog({ message: 'Sure?', confirmLabel: 'Yes', cancelLabel: 'No' });

        const cancelled = ask();
        parts.get('confirm-dialog-cancel').dispatch('click');
        assert.equal(await cancelled, false);
        assert.equal(parts.get('confirm-dialog-title').hidden, true, 'no title means no heading');

        const dismissed = ask();
        dialog.dispatch('close'); // Escape
        assert.equal(await dismissed, false);

        const backdrop = ask();
        dialog.dispatch('click', { target: dialog });
        assert.equal(await backdrop, false, 'a backdrop click dismisses it');

        const first = ask();
        const second = ask(); // a second question replaces the first
        assert.equal(await first, false);
        parts.get('confirm-dialog-confirm').dispatch('click');
        assert.equal(await second, true);
    });
});
