// SPDX-License-Identifier: GPL-3.0-or-later

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {LANGUAGES, languageChoice, speaksRussian} from '../../gnome-extension/src/languageRules.js';

test('English and Russian are what was chosen, whatever the session speaks', () => {
    assert.equal(speaksRussian('english', 'ru', ['ru_RU.UTF-8', 'ru']), false);
    assert.equal(speaksRussian('russian', '', ['en_US.UTF-8', 'C']), true);
    assert.equal(speaksRussian('russian', 'en', []), true);
});

test('System follows ISLE_LANG when set, else the session', () => {
    assert.equal(speaksRussian('system', '', ['ru_RU.UTF-8', 'ru_RU', 'ru', 'C']), true);
    assert.equal(speaksRussian('system', '', ['ru']), true);
    assert.equal(speaksRussian('system', '', ['en_US.UTF-8', 'en', 'C']), false);
    assert.equal(speaksRussian('system', '', ['rw_RW', 'run']), false);
    assert.equal(speaksRussian('system', 'RU', ['en_US']), true);
    assert.equal(speaksRussian('system', 'en', ['ru_RU']), false);
    assert.equal(speaksRussian('system'), false);
});

test('an unknown choice is System', () => {
    assert.deepEqual(LANGUAGES, ['system', 'english', 'russian']);
    assert.equal(languageChoice('russian'), 'russian');
    assert.equal(languageChoice('klingon'), 'system');
    assert.equal(languageChoice(undefined), 'system');
    assert.equal(speaksRussian('klingon', '', ['ru_RU']), true);
});
