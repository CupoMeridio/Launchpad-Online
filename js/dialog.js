/**
 * DIALOG HELPERS (dialog.js)
 *
 * Shared open/close for native <dialog> modals. Older browsers (and the test
 * stubs) may not implement showModal()/close(), so the helpers fall back to
 * the `open` attribute. Keeping this in one place avoids each component
 * repeating the same feature detection.
 */

/**
 * Opens a dialog as a modal. Does nothing if it is already open.
 * @param {HTMLDialogElement|null} dialog
 */
export function openDialog(dialog) {
    if (!dialog || dialog.open) return;
    if (typeof dialog.showModal === 'function') {
        dialog.showModal();
    } else {
        dialog.setAttribute('open', '');
    }
}

/**
 * Closes a dialog, using the native close() when available.
 * @param {HTMLDialogElement|null} dialog
 */
export function closeDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.close === 'function') {
        dialog.close();
    } else {
        dialog.removeAttribute('open');
    }
}
