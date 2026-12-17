// SPDX-License-Identifier: GPL-3.0-or-later

// Which language Ondaero speaks, with nothing of GNOME around it: Settings → General → Language says "system"
// (the default), "english" or "russian". English is the base; Russian is the one other language there is.

export const LANGUAGES = ['system', 'english', 'russian'];

/**
 * Whether Ondaero speaks Russian: as `choice` says; for "system" (or anything unknown), as ISLE_LANG (`forced`) says
 * when set, else as the session's languages (`languageNames`, GLib.get_language_names()) do.
 */
export function speaksRussian(choice, forced = '', languageNames = []) {
    if (choice === 'english')
        return false;
    if (choice === 'russian')
        return true;
    if (forced)
        return forced.toLowerCase() === 'ru';
    return languageNames.some(name => /^ru(_|$|\.)/i.test(name));
}

/** The choice as stored: one of LANGUAGES, "system" for anything else. */
export function languageChoice(value) {
    return LANGUAGES.includes(value) ? value : 'system';
}
