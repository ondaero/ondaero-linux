// SPDX-License-Identifier: GPL-3.0-or-later

// The pieces Tasks and Settings share, so both pages look like one app: libadwaita's own widgets and style classes
// only (the accent is the system's), an empty page said the same way, and one look for taking a thing off a list and
// for deleting it.

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import {patched, verbatim} from './ruPatch.js';
import {tr} from './ruRules.js';

/** Widgets made or set inside `run` keep their text as given: names people typed, never translated. */
export const asTyped = verbatim;

/** Text a GTK model, a menu or a tooltip holds (the Russian patch reaches labels only). */
export const say = text => patched() ? tr(text) : text;

/** A page or a group with nothing in it yet: libadwaita's status page, compact. */
export function emptyState(title, description = '', iconName = '') {
    return new Adw.StatusPage({title, description, icon_name: iconName || null, css_classes: ['compact']});
}

/** One line of nothing in a group of rows (a day with nothing due). */
export function emptyRow(title) {
    return new Adw.ActionRow({title, css_classes: ['dim-label'], activatable: false});
}

function rowButton(iconName, tooltip) {
    return new Gtk.Button({icon_name: iconName, valign: Gtk.Align.CENTER, css_classes: ['flat', 'circular'],
        tooltip_text: say(tooltip)});
}

/** Takes a thing off a list (a step, a tag, a file, a city, an app): nothing is lost but the line. */
export function removeButton(tooltip) {
    return rowButton('list-remove-symbolic', tooltip);
}

/** Deletes a thing for good (a task, a comment). */
export function deleteButton(tooltip) {
    return rowButton('user-trash-symbolic', tooltip);
}
