/**
 * DIALOG HELPERS (dialog.js)
 *
 * Shared open/close for native <dialog> modals. Older browsers (and the test
 * stubs) may not implement showModal()/close(), so the helpers fall back to
 * the `open` attribute. Keeping this in one place avoids each component
 * repeating the same feature detection.
 */

/**
 * @param {HTMLDialogElement|null} dialog
 * @returns {boolean} Whether the dialog is open (native, or through the fallback attribute).
 */
export function isDialogOpen(dialog) {
    return Boolean(dialog && (dialog.open || dialog.getAttribute('open') !== null));
}

/**
 * Opens a dialog as a modal. Does nothing if it is already open.
 * @param {HTMLDialogElement|null} dialog
 */
export function openDialog(dialog) {
    if (!dialog || isDialogOpen(dialog)) return;
    if (typeof dialog.showModal === 'function') {
        dialog.showModal();
    } else {
        dialog.setAttribute('open', '');
    }
}

/**
 * Closes a dialog, using the native close() when available. Either way the
 * dialog gets its 'close' event (the fallback sends it like the browser would),
 * so a component can keep all its closing cleanup in one 'close' listener.
 * @param {HTMLDialogElement|null} dialog
 */
export function closeDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.close === 'function') {
        dialog.close();
    } else if (isDialogOpen(dialog)) {
        dialog.removeAttribute('open');
        dialog.dispatchEvent?.(new Event('close'));
    }
}

/** The question currently waiting for an answer, if any. */
let pendingConfirmation = null;

/** Dialogs whose buttons are already wired (each is wired once). */
const boundConfirmationDialogs = new WeakSet();

/**
 * Answers an open question with false without closing the dialog, so a newer
 * question can reuse it. Closing here would fire a late `close` event that
 * could cancel the new question instead.
 */
function supersedeConfirmation() {
    if (!pendingConfirmation) return;
    const { resolve } = pendingConfirmation;
    pendingConfirmation = null;
    resolve(false);
}

/**
 * @param {boolean} confirmed
 */
function settleConfirmation(confirmed) {
    if (!pendingConfirmation) return;
    const { resolve, dialog } = pendingConfirmation;
    pendingConfirmation = null;
    closeDialog(dialog);
    resolve(confirmed);
}

/**
 * Wires the shared confirmation dialog's buttons and dismissal paths.
 * @param {HTMLDialogElement} dialog
 * @param {Document} documentRef
 */
function bindConfirmationDialog(dialog, documentRef) {
    if (boundConfirmationDialogs.has(dialog)) return;
    boundConfirmationDialogs.add(dialog);

    documentRef.getElementById('confirm-dialog-cancel')?.addEventListener('click', () => settleConfirmation(false));
    documentRef.getElementById('confirm-dialog-confirm')?.addEventListener('click', () => settleConfirmation(true));
    // Escape (and native close) and a backdrop click both mean "no".
    dialog.addEventListener('close', () => settleConfirmation(false));
    dialog.addEventListener('click', event => {
        if (event.target === dialog) settleConfirmation(false);
    });
}

/**
 * Writes a confirmation dialog's text, hiding the title when it has none.
 * @param {Document} documentRef
 * @param {{title: string, message: string, confirmLabel: string, cancelLabel: string}} texts
 */
function fillConfirmationDialog(documentRef, { title, message, confirmLabel, cancelLabel }) {
    const titleElement = documentRef.getElementById('confirm-dialog-title');
    if (titleElement) {
        titleElement.textContent = title;
        titleElement.hidden = !title;
    }
    const messageElement = documentRef.getElementById('confirm-dialog-message');
    if (messageElement) messageElement.textContent = message;
    const confirmButton = documentRef.getElementById('confirm-dialog-confirm');
    if (confirmButton) confirmButton.textContent = confirmLabel;
    const cancelButton = documentRef.getElementById('confirm-dialog-cancel');
    if (cancelButton) cancelButton.textContent = cancelLabel;
}

/**
 * Asks a yes/no question in the shared confirmation dialog.
 *
 * Resolves true only if the user confirms; cancelling, pressing Escape or
 * clicking the backdrop resolves false. Asking a new question while one is
 * open answers the previous one with false. Without the dialog markup (e.g.
 * stripped-down pages) it falls back to the native confirm().
 *
 * @param {object} options
 * @param {string} options.message - The question.
 * @param {string} [options.title] - Dialog heading; omitted when empty.
 * @param {string} options.confirmLabel - Action button text, e.g. "Delete".
 * @param {string} options.cancelLabel - Dismiss button text.
 * @returns {Promise<boolean>}
 */
export function confirmDialog({ message, title = '', confirmLabel, cancelLabel } = {}) {
    const documentRef = globalThis.document;
    const dialog = documentRef?.getElementById?.('confirm-dialog');
    if (!dialog) {
        return Promise.resolve(typeof globalThis.confirm === 'function' ? globalThis.confirm(message) : false);
    }

    supersedeConfirmation();
    bindConfirmationDialog(dialog, documentRef);
    fillConfirmationDialog(documentRef, { title, message, confirmLabel, cancelLabel });

    return new Promise(resolve => {
        pendingConfirmation = { resolve, dialog };
        openDialog(dialog);
        documentRef.getElementById('confirm-dialog-cancel')?.focus();
    });
}
