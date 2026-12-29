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
    assert.equal(tr('Tasks made before joining: 3'), 'Задачи, созданные до подключения: 3');
    assert.equal(tr('On this device: 3'), 'На этом устройстве: 3');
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

test('the onboarding words are the shared ones, in Russian', () => {
    const words = [['Hub', 'Хаб'], ['Set up a new hub', 'Настроить новый хаб'], ['Join a hub', 'Подключиться к хабу'],
        ['Use on this device only', 'Только на этом устройстве'], ['Setup code', 'Код настройки'],
        ['Code from another device', 'Код с другого устройства'], ['Code by e-mail', 'Код по e-mail'],
        ['Your name', 'Ваше имя'], ['E-mail (optional)', 'E-mail (необязательно)'], ['Hub name', 'Имя хаба'],
        ['Workspace', 'Рабочее пространство'], ['Profile', 'Профиль'], ['Allow', 'Разрешить'], ['Deny', 'Отклонить']];
    for (const [english, russian] of words)
        assert.equal(tr(english), russian);
    assert.equal(tr('Welcome to Ondaero'), 'Добро пожаловать в Ondaero');
    assert.equal(tr('Sign in with Google'), 'Sign in with Google');
});

test('onboarding lines with a name or a number keep them as given', () => {
    assert.equal(tr('Laptop wants to join'), 'Laptop хочет подключиться');
    assert.equal(tr('It shows 123 456. Allow it only if the number on it is the same.'),
        'На нём показано 123 456. Разрешайте, только если число совпадает.');
    assert.equal(tr('Confirm on your other device: it shows 123 456'),
        'Подтвердите на другом устройстве: на нём показано 123 456');
    assert.equal(tr('Move 4 tasks from this device to the hub?'), 'Перенести на хаб задачи с этого устройства (4)?');
    assert.equal(tr('Sent to %s'), 'Отправлено на %s');
    assert.equal(tr('Signed in to %h as %n'), 'Вход в %h выполнен как %n');
});

test('a device signed in by e-mail or invite is told in Russian, its names kept', () => {
    assert.equal(tr('New device: Phone'), 'Новое устройство: Phone');
    assert.equal(tr('As Anna, with a code by e-mail'), 'Как Anna, по коду из e-mail');
    assert.equal(tr('As Anna, with an invite'), 'Как Anna, по приглашению');
    assert.equal(tr('This hub is already set up — sign in instead'), 'Этот хаб уже настроен — войдите в него');
});

test('the onboarding screen of its own is Russian', () => {
    assert.equal(tr('Your tasks and notes on every device.'), 'Ваши задачи и заметки — на всех устройствах.');
    assert.equal(tr('Open guide'), 'Открыть инструкцию');
    assert.equal(tr('Confirm on your other device'), 'Подтвердите на другом устройстве');
    assert.equal(tr('Waiting for the other device…'), 'Жду другое устройство…');
    assert.equal(tr('How do you want to sign in?'), 'Как вы хотите войти?');
    assert.equal(tr('Move'), 'Перенести');
});

test('Welcome v2 (three ways to start, the Ondaero account, your own server) is Russian; Self-host stays', () => {
    assert.equal(tr('Only on this device'), 'Только на этом устройстве');
    assert.equal(tr('Ondaero account'), 'Аккаунт Ondaero');
    assert.equal(tr('Your own server'), 'Свой сервер');
    assert.equal(tr('Soon'), 'Скоро');
    assert.equal(tr('Self-host'), 'Self-host');
    assert.equal(tr('Use on this device'), 'Использовать на этом устройстве');
    assert.equal(tr('Connect to my server'), 'Подключиться к своему серверу');
    assert.equal(tr('Install a new server'), 'Установить новый сервер');
    assert.equal(tr('Step-by-step guide: Docker, Raspberry Pi or NAS.'),
        'Пошаговая инструкция: Docker, Raspberry Pi или NAS.');
});

test('signing in to an Ondaero account is Russian, every problem too; the e-mail and numbers stay as given', async () => {
    const {CLOUD_PROBLEMS, signedInNotice} = await import('../../gnome-extension/src/cloudRules.js');
    for (const words of Object.values(CLOUD_PROBLEMS))
        assert.notEqual(tr(words), words, words);
    for (const via of ['email', 'approved', 'recovery']) {
        const {title, body} = signedInNotice({device: {name: 'Phone'}, via}, true);
        assert.equal(tr(title), 'Новое устройство: Phone');
        assert.notEqual(tr(body), body, body);
    }
    assert.equal(tr('Type the 6-digit code from the e-mail'), 'Введите код из 6 цифр из письма');
    assert.equal(tr('After 5 h you can sign in with a new e-mail code alone'),
        'Через 5 ч можно будет войти только по новому коду из e-mail');
    assert.equal(tr('Move 3 tasks from this device to your account?'),
        'Перенести в аккаунт задачи с этого устройства (3)?');
    assert.equal(tr('Moved to your account: 2'), 'Перенесено в аккаунт: 2');
    assert.equal(tr('Signed in as %s'), 'Вход выполнен: %s');
    assert.equal(tr('Sign out of this device'), 'Выйти на этом устройстве');
    assert.equal(tr('anna@example.com'), 'anna@example.com');
});

test('who wrote a comment and what the assistant asks are Russian, the names left alone', () => {
    assert.equal(tr('Claude (AI) · Me'), 'Claude (ИИ) · Я');
    assert.equal(tr('Night script (API key) · Анна'), 'Night script (ключ API) · Анна');
    assert.equal(tr('Open example.com?'), 'Открыть example.com?');
    assert.equal(tr('Delete this to-do?'), 'Удалить это дело?');
    assert.equal(tr('No'), 'Нет');
});
