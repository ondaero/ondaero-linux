// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 zickrian

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {tr} from '../../gnome-extension/src/ruRules.js';

test('whole lines, known starts, parts joined by a dot and dates are Russian; the rest stays', () => {
    assert.equal(tr('Devices'), 'Устройства');
    assert.equal(tr('Do Not Disturb'), 'Не беспокоить');
    assert.equal(tr('Updated 14:32'), 'Обновлено 14:32');
    assert.equal(tr('From your phone · on the Shelf'), 'С телефона · на Полке');
    assert.equal(tr('Wed 16 Dec'), 'Ср 16 дек');
    assert.equal(tr('Some song title'), 'Some song title');
    assert.equal(tr(''), '');
    assert.equal(tr(undefined), undefined);
});

test('the workspace, onboarding and moving lines of Tasks and Devices are Russian', () => {
    assert.equal(tr('Workspace'), 'Рабочее пространство');
    assert.equal(tr('All workspaces'), 'Все рабочие пространства');
    assert.equal(tr('All tasks'), 'Все задачи');
    assert.equal(tr('Find a hub nearby'), 'Найти хаб поблизости');
    assert.equal(tr('Use this computer only'), 'Только этот компьютер');
    assert.equal(tr('Tasks made before joining: 3'), 'Задачи, созданные до подключения: 3');
    assert.equal(tr('Moved to the hub: 2'), 'Перенесено на хаб: 2');
    assert.equal(tr('Could not save My day'), 'Не удалось сохранить «Мой день»');
});
