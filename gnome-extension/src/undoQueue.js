// SPDX-License-Identifier: GPL-3.0-or-later

// Deletes held back a moment for an Undo (tasksPage.js): the tasks leave the views at once, and the delete goes to
// the hub only once its toast is gone (timed out, dismissed or the window closed). Undo takes them back, and the hub
// never heard of it. No GNOME here.

export class UndoQueue {
    /** `commit(ids)`: the delete itself, run once for what was held and not undone. */
    constructor(commit) {
        this._commit = commit;
        this._held = new Map();
        this._next = 1;
    }

    /** `ids` held (those already held, or empty, not again): a key for undo() and commit(), or 0 for nothing. */
    hold(ids) {
        const hidden = this.hidden();
        const fresh = [...new Set(ids)].filter(id => id && !hidden.has(id));
        if (!fresh.length)
            return 0;
        const key = this._next++;
        this._held.set(key, fresh);
        return key;
    }

    /** Every id held now: what the views leave out. */
    hidden() {
        return new Set([...this._held.values()].flat());
    }

    /** The ids of `key` back (null when already gone). */
    undo(key) {
        const ids = this._held.get(key) ?? null;
        this._held.delete(key);
        return ids;
    }

    /** `key`'s delete sent; whether there was one to send. */
    commit(key) {
        const ids = this._held.get(key);
        if (!ids)
            return false;
        this._held.delete(key);
        this._commit(ids);
        return true;
    }

    /** Every delete held, sent (the window closing). */
    commitAll() {
        for (const key of [...this._held.keys()])
            this.commit(key);
    }
}
