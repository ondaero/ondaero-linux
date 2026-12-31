// SPDX-License-Identifier: GPL-3.0-or-later

// The tasks shared by Sync (sync.js) between an isled and a hub made up here: nothing is deleted for everyone but what
// the person removed. The Shell's own modules are stood in for.

import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {test} from 'node:test';

const STAND_IN = `const any = new Proxy(function () {}, {
    get: (_t, key) => key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : any,
    apply: () => any, construct: () => any,
});
export default any;
export const getMixerControl = any, PACKAGE_VERSION = '0';`;

registerHooks({
    resolve(name, context, next) {
        return /^(gi|resource):/.test(name) ? {url: 'stand-in:gi', shortCircuit: true} : next(name, context);
    },
    load(url, context, next) {
        return url === 'stand-in:gi' ? {format: 'module', source: STAND_IN, shortCircuit: true} : next(url, context);
    },
});
const {Sync} = await import('../../gnome-extension/src/sync.js');

const turn = async () => {
    for (let i = 0; i < 50; i++)
        await null;
};

/** A Sync on the line with `there` at the hub and an isled that refuses long titles, as the real one does. */
function made(there) {
    const hub = new Map(there.map(task => [task.id, task]));
    let next = 0;
    const list = [];
    const daemon = {
        state: {tasks: []},
        tell() {
            this.state.tasks = list.map(item => ({...item}));
            sync._tasksHere();
        },
        async call(_name, method, id, value) {
            const at = list.findIndex(item => item.id === id);
            if (method === 'Add') {
                if (id.length > 200 || list.length >= 3)
                    return null;
                list.push({id: ++next, title: id, done: false, done_at_ms: null});
            } else if (at < 0) {
                return null;
            } else if (method === 'Remove') {
                list.splice(at, 1);
            } else if (method === 'Rename') {
                list[at].title = value;
            } else {
                list[at].done = value;
                list[at].done_at_ms = value ? Date.now() : null;
            }
            this.tell();
            return method === 'Add' ? [next] : [];
        },
    };
    const sent = [];
    const sync = Object.assign(Object.create(Sync.prototype), {
        _daemon: daemon, _book: {shared: {}, known: {}}, _seenTasks: new Set(), _tasksMissed: false,
        _taskTurn: Promise.resolve(), _applying: 0, _settles: new Set(), _offset: 0, _me: 'pc',
        _saveBook() {},
        async _apply(name, actions) {
            this._applying++;
            const results = [];
            for (const [method, ...args] of actions)
                results.push(await daemon.call(name, method, ...args));
            this._applying--;
            return results;
        },
        _send(message) {
            sent.push(message);
            if (message.op === 'delete')
                hub.delete(message.id);
            else
                hub.set(message.task.id, {...hub.get(message.task.id), ...message.task});
        },
    });
    const line = {closed: 0, close() { this.closed++; }};
    sync._connection = line;
    const welcome = async () => {
        sync._connection = line;
        sync._tasksThere([...hub.values()], true);
        await turn();
    };
    return {sync, daemon, hub, list, sent, line, welcome};
}

const task = (id, title = id) => ({id, title, done: false, done_at_ms: null});

test('isled stopping, or coming back with an empty list, deletes nothing', async () => {
    const {sync, daemon, hub, list, line, welcome} = made([task('a'), task('b')]);
    await welcome();
    assert.equal(list.length, 2);
    daemon.state.tasks = null;
    sync._tasksHere();
    sync._tasksThere([task('c')], false);
    await turn();
    assert.equal(hub.size, 2);
    // Its file was damaged: it starts empty. All is asked for anew.
    list.length = 0;
    daemon.tell();
    assert.equal(line.closed, 1);
    await welcome();
    assert.deepEqual([...hub.keys()], ['a', 'b']);
    assert.deepEqual(list.map(item => item.title), ['a', 'b']);
});

test('what isled refuses stays at the hub', async () => {
    const {daemon, hub, welcome} = made([task('a'), task('b'), task('c'), task('d'), task('long', 'x'.repeat(300))]);
    await welcome();
    daemon.tell();
    await welcome();
    daemon.tell();
    assert.equal(hub.size, 5);
    assert.equal(hub.get('long').title.length, 300);
});

test('what was done without a connection is not undone by it', async () => {
    const {sync, daemon, hub, list, welcome} = made([task('a'), task('b'), task('c')]);
    await welcome();
    sync._connection = null;
    Object.assign(list[0], {done: true, done_at_ms: Date.now()});
    list[1].title = 'renamed';
    list.splice(2, 1);
    daemon.tell();
    await welcome();
    assert.equal(hub.get('a').done, true);
    assert.equal(hub.get('b').title, 'renamed');
    assert.equal(hub.has('c'), false);
    assert.deepEqual(list.map(item => [item.title, item.done]), [['a', true], ['renamed', false]]);
});

test('two changes of a new task at once add it once', async () => {
    const {sync, list, sent} = made([]);
    sync._tasksThere([task('a', 'Milk')], false);
    sync._tasksThere([task('a', 'Milk and bread')], false);
    await turn();
    assert.deepEqual(list.map(item => item.title), ['Milk and bread']);
    assert.deepEqual(sent, []);
});
