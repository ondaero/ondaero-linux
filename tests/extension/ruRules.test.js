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

test('deleting tasks and lists, and the language row, are Russian', () => {
    assert.equal(tr('Task deleted'), 'Задача удалена');
    assert.equal(tr('Tasks deleted: 3'), 'Удалено задач: 3');
    assert.equal(tr('Tasks deleted with it: 4'), 'Вместе с ним удалятся задачи: 4');
    assert.equal(tr('Delete the list “Home”?'), 'Удалить список “Home”?');
    assert.equal(tr('Clear completed'), 'Удалить выполненные');
    assert.equal(tr('The default list cannot be deleted'), 'Список по умолчанию нельзя удалить');
    assert.equal(tr('General'), 'Общие');
});

test('the settings of the Tasks page are Russian', () => {
    assert.equal(tr('Settings'), 'Настройки');
    assert.equal(tr('Opens on'), 'Открывать сначала');
    assert.equal(tr('Show completed tasks'), 'Показывать выполненные задачи');
    assert.equal(tr('Off: the Done group is hidden'), 'Если выключено, группа «Готово» скрыта');
});

test('board columns are Russian', () => {
    assert.equal(tr('Add column…'), 'Добавить столбец…');
    assert.equal(tr('Rename column…'), 'Переименовать столбец…');
    assert.equal(tr('Delete column…'), 'Удалить столбец…');
    assert.equal(tr('Move to column'), 'Переместить в столбец');
    assert.equal(tr('Delete the column “Doing”?'), 'Удалить столбец “Doing”?');
    assert.equal(tr('Its 3 tasks move to “To do”'), 'Задачи из него (3) перейдут в «To do»');
    assert.equal(tr('Its 1 task moves to “To do”'), 'Задачи из него (1) перейдут в «To do»');
});
