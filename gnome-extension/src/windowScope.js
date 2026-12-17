// SPDX-License-Identifier: GPL-3.0-or-later

// What Settings' pages leave behind them (a signal on the settings, a socket, a timer), taken down together: when the
// window closes, or when its pages are built again (another language). Pages say it with `onClose` rather than the
// window's close-request, which a page built again would answer twice.

const scopes = new WeakMap();

function handlersOf(window) {
    let handlers = scopes.get(window);
    if (!handlers) {
        handlers = [];
        scopes.set(window, handlers);
    }
    return handlers;
}

/** `handler` run once, when `window` closes or its pages go. */
export function onClose(window, handler) {
    handlersOf(window).push(handler);
}

/** Runs every handler `window`'s pages left, the last first, each once. */
export function closeAll(window) {
    const handlers = handlersOf(window).splice(0);
    for (const handler of handlers.reverse()) {
        try {
            handler();
        } catch (e) {
            console.warn(`Ondaero settings: closing: ${e.message}`);
        }
    }
}
