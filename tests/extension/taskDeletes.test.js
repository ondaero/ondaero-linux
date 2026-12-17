// SPDX-License-Identifier: GPL-3.0-or-later

import assert from 'node:assert/strict';
import {test} from 'node:test';

import * as R from '../../gnome-extension/src/taskRules.js';
import {UndoQueue} from '../../gnome-extension/src/undoQueue.js';

/** A hub's welcome: one space of each role, a default list and two more, a task or two in each. */
function welcomed({listDelete = true} = {}) {
    const state = R.emptyState();
    R.heardWelcome(state, {
        me: {person_id: 'p1'},
        team_capabilities: listDelete ? {list_delete: true} : {},
        spaces: [{id: 'mine', name: 'Personal', role: 'owner'}, {id: 'team', name: 'Team', role: 'editor'},
            {id: 'seen', name: 'Shared with me', role: 'viewer'}],
        members: [],
        lists: [
            {id: 'inbox', space_id: 'mine', name: 'Inbox', position: 0, default: true},
            {id: 'home', space_id: 'mine', name: 'Home', position: 1, updated_ms: 10},
            {id: 'work', space_id: 'team', name: 'Work', position: 2},
            {id: 'news', space_id: 'seen', name: 'News', position: 3},
        ],
        tasks: [
            {id: 't1', title: 'Milk', list_id: 'home', done: true, updated_ms: 5},
            {id: 't2', title: 'Bread', list_id: 'home', done: false, updated_ms: 5},
            {id: 't3', title: 'Old', list_id: 'home', done: true, updated_ms: 5},
            {id: 't4', title: 'Report', list_id: 'work', done: true, updated_ms: 5},
            {id: 't5', title: 'Read', list_id: 'news', done: true, updated_ms: 5},
            {id: 't6', title: 'No list', list_id: null, done: true, updated_ms: 5},
        ],
    });
    return state;
}

const list = (state, id) => state.lists.find(l => l.id === id);

test('only a writable list other than the default one, on a hub that deletes lists, can be deleted', () => {
    const state = welcomed();
    assert.equal(R.canDeleteList(state, list(state, 'home')), true);
    assert.equal(R.canDeleteList(state, list(state, 'work')), true);
    assert.equal(R.canDeleteList(state, list(state, 'inbox')), false);
    assert.equal(R.canDeleteList(state, list(state, 'news')), false);
    assert.equal(R.canDeleteList(state, null), false);
    const older = welcomed({listDelete: false});
    assert.equal(R.canDeleteList(older, list(older, 'home')), false);
    // This computer's own lists need no hub; its Inbox stays.
    const local = R.localState({lists: [{id: 'errands', space_id: 'local', name: 'Errands', position: 1}]});
    assert.equal(R.canDeleteList(local, list(local, 'errands'), true), true);
    assert.equal(R.canDeleteList(local, list(local, 'local-inbox'), true), false);
});

test('Clear completed takes a list\'s done tasks, never a viewer\'s; the default list has the tasks with none', () => {
    const state = welcomed();
    assert.deepEqual(R.completedIn(state, 'home').sort(), ['t1', 't3']);
    assert.deepEqual(R.completedIn(state, 'work'), ['t4']);
    assert.deepEqual(R.completedIn(state, 'news'), []);
    assert.deepEqual(R.completedIn(state, 'inbox'), ['t6']);
});

test('tasks held for an Undo leave the views, the state itself untouched', () => {
    const state = welcomed();
    const shown = R.withoutTasks(state, new Set(['t1', 't2']));
    assert.deepEqual(Object.keys(shown.tasks).sort(), ['t3', 't4', 't5', 't6']);
    assert.equal(Object.keys(state.tasks).length, 6);
    assert.equal(R.withoutTasks(state, new Set()), state);
});

test('the undo queue sends a delete once, after its toast, and never one undone', () => {
    const sent = [];
    const queue = new UndoQueue(ids => sent.push(ids));
    const one = queue.hold(['t1']);
    const two = queue.hold(['t2', 't3', 't3']);
    assert.deepEqual([...queue.hidden()].sort(), ['t1', 't2', 't3']);
    // Held already, or nothing: no second toast.
    assert.equal(queue.hold(['t1']), 0);
    assert.equal(queue.hold([]), 0);
    assert.deepEqual(queue.undo(one), ['t1']);
    assert.equal(queue.commit(one), false);
    assert.equal(queue.undo(one), null);
    assert.equal(queue.commit(two), true);
    assert.equal(queue.commit(two), false);
    assert.deepEqual(sent, [['t2', 't3']]);
    assert.equal(queue.hidden().size, 0);
    // The window closing sends what is still held.
    queue.hold(['t4']);
    queue.hold(['t5']);
    queue.commitAll();
    assert.deepEqual(sent, [['t2', 't3'], ['t4'], ['t5']]);
});

test('a list deleted offline goes at once with its tasks and is sent at the next welcome', () => {
    const state = welcomed();
    const message = R.deleteListHere(state, 'home', 100);
    assert.deepEqual(message, {t: 'list', op: 'delete', id: 'home', updated_ms: 100});
    assert.equal(list(state, 'home'), undefined);
    assert.deepEqual(Object.keys(state.tasks).sort(), ['t4', 't5', 't6']);
    assert.equal(R.deleteListHere(state, 'nope', 100), null);
    // The hub, not reached at the time, still has it: hidden again, then sent once.
    const again = {me: {person_id: 'p1'}, team_capabilities: {list_delete: true}, spaces: state.spaces, members: [],
        lists: [...state.lists, {id: 'home', space_id: 'mine', name: 'Home', position: 1}],
        tasks: [{id: 't1', title: 'Milk', list_id: 'home', done: true, updated_ms: 5}]};
    R.heardWelcome(state, again);
    assert.deepEqual(R.settleListDeletes(state), []);
    assert.equal(list(state, 'home'), undefined);
    assert.equal(state.tasks.t1, undefined);
    assert.deepEqual(R.listDeleteMessages(state), [{t: 'list', op: 'delete', id: 'home', updated_ms: 100}]);
    assert.deepEqual(R.listDeleteMessages(state), []);
    // A put of one of its tasks, heard before the hub deletes it, does not bring it back.
    R.heardPut(state, {id: 't2', title: 'Bread', list_id: 'home', updated_ms: 50});
    assert.equal(state.tasks.t2, undefined);
    // The hub's delete settles it; its tasks' deletes follow.
    R.heardListDelete(state, 'home');
    assert.deepEqual(state.listDeletes, {});
    R.heardDelete(state, 't1', 100);
    assert.equal(state.tasks.t1, undefined);
});

test('a list delete refused, or kept by the hub after hearing it, comes back with its tasks', () => {
    const state = welcomed();
    R.deleteListHere(state, 'home', 100);
    R.listDeleteMessages(state);
    assert.equal(R.heardListRefused(state, 'home'), 'Home');
    assert.ok(list(state, 'home'));
    assert.deepEqual(R.inList(state, 'home').map(t => t.id).sort(), ['t1', 't2', 't3']);
    assert.equal(R.heardListRefused(state, 'home'), null);

    // Heard but still there at the next welcome: refused without a word.
    const kept = welcomed();
    R.deleteListHere(kept, 'work', 100);
    R.listDeleteMessages(kept);
    R.heardWelcome(kept, {lists: [...kept.lists, {id: 'work', space_id: 'team', name: 'Work', position: 2}],
        team_capabilities: {list_delete: true}, tasks: []});
    assert.deepEqual(R.settleListDeletes(kept), ['Work']);
    assert.ok(list(kept, 'work'));

    // A hub that no longer deletes lists: back too, and nothing is sent to it.
    const older = welcomed();
    R.deleteListHere(older, 'home', 100);
    R.heardWelcome(older, {lists: [...older.lists, {id: 'home', space_id: 'mine', name: 'Home', position: 1}],
        tasks: []});
    assert.deepEqual(R.listDeleteMessages(older), []);
    assert.deepEqual(R.settleListDeletes(older), ['Home']);

    // Gone from the hub's welcome: settled.
    const gone = welcomed();
    R.deleteListHere(gone, 'home', 100);
    R.heardWelcome(gone, {lists: gone.lists, team_capabilities: {list_delete: true}, tasks: []});
    assert.deepEqual(R.settleListDeletes(gone), []);
    assert.deepEqual(gone.listDeletes, {});
});

test('a state kept before list deletes reads back with none waiting', () => {
    assert.deepEqual(R.stateOf({tasks: {}}).listDeletes, {});
    assert.deepEqual(R.stateOf({listDeletes: []}).listDeletes, {});
});

test('a shared space\'s first list can be deleted; Personal\'s default list cannot', () => {
    const state = welcomed();
    R.heardMember(state, {space_id: 'team', person_id: 'p1', role: 'editor'});
    R.heardMember(state, {space_id: 'team', person_id: 'p2', role: 'owner'});
    R.heardList(state, {id: 'first', space_id: 'team', name: 'Team tasks', position: 0, default: true});
    assert.equal(R.canDeleteList(state, list(state, 'first')), true);
    assert.equal(R.canDeleteList(state, list(state, 'inbox')), false);
});

test('each list delete sent carries a request id for its list_result', () => {
    const state = welcomed();
    R.deleteListHere(state, 'home', 100);
    assert.deepEqual(R.listDeleteMessages(state, () => 'r1'),
        [{t: 'list', op: 'delete', id: 'home', updated_ms: 100, request_id: 'r1'}]);
});
