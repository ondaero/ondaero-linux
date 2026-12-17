// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {parseHubEndpoint} from '../../gnome-extension/src/hubEndpoint.js';
import {localState, newTaskForView} from '../../gnome-extension/src/taskRules.js';

test('self-host endpoint respects protocol and port without accepting URL ambiguity', () => {
    for (const [input, host, port] of [
        [' HTTPS://Hub.Example/ ', 'hub.example', 47801],
        ['https://hub.example:443', 'hub.example', 443],
        ['hub.lan', 'hub.lan', 47801],
        ['hub.lan:49181', 'hub.lan', 49181],
        ['https://[fd00::1]:4443/', 'fd00::1', 4443],
        ['https://[::ffff:192.0.2.1]', '::ffff:192.0.2.1', 47801],
        ['fd00::1', 'fd00::1', 47801],
        ['https://FD00::1/', 'fd00::1', 47801],
        ['[fd00::1]', 'fd00::1', 47801],
        ['192.168.1.5', '192.168.1.5', 47801],
    ])
        assert.deepEqual(parseHubEndpoint(input), {host, port});
    for (const input of ['http://hub.example', 'https://u@hub.example', 'https://hub.example/v1', 'hub.lan?x',
        'hub.lan#foo', 'hub.lan:0', 'hub.lan:65536', '456.0.0.1', '[::1::2]', '[::ffff:456.0.0.1]', 'hub..lan',
        'fd00::1::2', 'fd00::g', 'https://', '', 'ftp://hub.lan', '[fd00::1]:0']) {
        assert.equal(parseHubEndpoint(input), null, input);
    }
});

test('local-only task list is writable and old unsent data never becomes a sync queue', () => {
    const state = localState({unsent: {old: 10}});
    assert.deepEqual(state.unsent, {});
    const task = newTaskForView(state, 'all', null, 'save offline', '2026-12-17', () => 'fixture');
    assert.equal(task.list_id, 'local-inbox');
    assert.equal(state.online, false);
});
