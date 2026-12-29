// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import {test} from 'node:test';

import * as R from '../../gnome-extension/src/taskRules.js';

/** A hub as far as tasks go: the newer put wins, a key left out keeps its value, every device hears it back. */
class FakeHub {
    constructor() {
        this.tasks = {};
        this.devices = [];
        this.viewers = new Set();
    }

    join(state) {
        const device = {state, online: true};
        this.devices.push(device);
        return device;
    }

    welcome(device) {
        R.heardWelcome(device.state, {me: {person_id: 'p1'}, spaces: [{id: 's1', name: 'Personal', role: 'owner'}],
            members: [], lists: [{id: 'l1', space_id: 's1', name: 'Tasks', position: 0, default: true}],
            tasks: Object.values(this.tasks)});
        for (const message of R.unsentMessages(device.state))
            this.take(device, message);
    }

    take(from, message) {
        if (!from.online || this.viewers.has(from))
            return;
        const old = this.tasks[message.task?.id ?? message.id];
        if (message.op === 'delete') {
            if (old && old.updated_ms > message.updated_ms)
                return;
            delete this.tasks[message.id];
        } else {
            if (old && old.updated_ms > message.task.updated_ms)
                return;
            this.tasks[message.task.id] = {...old, ...message.task, attachments: old?.attachments ?? []};
        }
        for (const device of this.devices.filter(d => d.online)) {
            if (message.op === 'delete')
                R.heardDelete(device.state, message.id, message.updated_ms);
            else
                R.heardPut(device.state, this.tasks[message.task.id]);
        }
    }
}

const task = (id, more = {}) => ({id, title: id, done: false, list_id: 'l1', ...more});

test('a change here reaches the other device with every field, and the echo settles it', () => {
    const hub = new FakeHub();
    const a = hub.join(R.emptyState());
    const b = hub.join(R.emptyState());
    hub.welcome(a);
    hub.welcome(b);
    hub.take(a, R.changeHere(a.state, task('t1', {pinned: true, tags: ['home'], plan_day: '2026-12-17',
        due_date: '2026-12-18', due_time: '10:00', remind_at_ms: 5, remind_repeat: 'weekly',
        subtasks: [{id: 's', title: 'step', done: false, position: 0}], assignee_ids: ['p1']}), 1000));
    const there = b.state.tasks.t1;
    assert.equal(there.pinned, true);
    assert.deepEqual(there.tags, ['home']);
    assert.equal(there.due_date, '2026-12-18');
    assert.equal(there.remind_repeat, 'weekly');
    assert.equal(there.subtasks[0].title, 'step');
    assert.deepEqual(a.state.unsent, {});
});

test('offline changes wait, then win over older ones and lose to newer ones', () => {
    const hub = new FakeHub();
    const a = hub.join(R.emptyState());
    const b = hub.join(R.emptyState());
    hub.welcome(a);
    hub.welcome(b);
    hub.take(a, R.changeHere(a.state, task('t1'), 1000));
    hub.take(a, R.changeHere(a.state, task('t2'), 1000));
    a.online = false;
    R.changeHere(a.state, {...a.state.tasks.t1, done: true}, 2000);
    R.changeHere(a.state, {...a.state.tasks.t2, title: 'mine'}, 2000);
    hub.take(b, R.changeHere(b.state, {...b.state.tasks.t2, title: 'theirs'}, 3000));
    R.deleteHere(a.state, 'gone-before', 2000);
    assert.equal(Object.keys(a.state.unsent).length, 3);
    a.online = true;
    hub.welcome(a);
    assert.equal(hub.tasks.t1.done, true);
    assert.equal(b.state.tasks.t1.done, true);
    assert.equal(a.state.tasks.t2.title, 'theirs');
    assert.equal(hub.tasks.t2.title, 'theirs');
    assert.deepEqual(a.state.unsent, {});
});

test('an old echo never undoes a newer change waiting here', () => {
    const state = R.emptyState();
    R.changeHere(state, task('t1', {title: 'new'}), 5000);
    R.heardPut(state, {...task('t1', {title: 'old'}), updated_ms: 4000});
    assert.equal(state.tasks.t1.title, 'new');
    assert.ok('t1' in state.unsent);
    R.heardPut(state, {...task('t1', {title: 'new'}), updated_ms: 5000});
    assert.ok(!('t1' in state.unsent));
});

test('a deletion waiting here is not undone by an older put', () => {
    const state = R.emptyState();
    R.heardPut(state, {...task('t1'), updated_ms: 100});
    R.deleteHere(state, 't1', 200);
    R.heardPut(state, {...task('t1'), updated_ms: 150});
    assert.equal(state.tasks.t1, undefined);
});

test('a put that leaves a key out keeps it; files are the hub\'s', () => {
    const state = R.emptyState();
    R.heardPut(state, {...task('t1', {tags: ['a'], pinned: true}), updated_ms: 1,
        attachments: [{id: 'f', name: 'x.pdf', size: 3}]});
    R.heardPut(state, {id: 't1', title: 't1', done: true, updated_ms: 2});
    assert.deepEqual(state.tasks.t1.tags, ['a']);
    assert.equal(state.tasks.t1.pinned, true);
    assert.equal(state.tasks.t1.attachments[0].name, 'x.pdf');
    assert.equal(R.putOf(state.tasks.t1).task.attachments, undefined);
});

test('a viewer\'s changes do not stick at the hub, and the window knows it may only look', () => {
    const hub = new FakeHub();
    const owner = hub.join(R.emptyState());
    const viewer = hub.join(R.emptyState());
    hub.welcome(owner);
    hub.welcome(viewer);
    hub.viewers.add(viewer);
    hub.take(owner, R.changeHere(owner.state, task('t1'), 10));
    hub.take(viewer, R.changeHere(viewer.state, {...viewer.state.tasks.t1, title: 'changed'}, 20));
    assert.equal(hub.tasks.t1.title, 't1');
    viewer.state.spaces = [{id: 's1', name: 'Shared', role: 'viewer'}];
    assert.equal(R.viewOnly(viewer.state, viewer.state.tasks.t1), true);
    assert.equal(R.viewOnly(owner.state, owner.state.tasks.t1), false);
});

test('My day: today\'s and pinned ones from before, pinned first; the week puts late ones on today', () => {
    const state = R.emptyState();
    for (const t of [task('a', {plan_day: '2026-12-17'}), task('b', {plan_day: '2026-12-10', pinned: true}),
        task('c', {plan_day: '2026-12-10'}), task('d', {plan_day: '2026-12-17', done: true}),
        task('e', {due_date: '2026-12-01'}), task('f', {due_date: '2026-12-20'}), task('g', {due_date: '2027-01-30'})])
        R.heardPut(state, {...t, updated_ms: 1});
    assert.deepEqual(R.myDay(state, '2026-12-17').map(t => t.id), ['b', 'a']);
    assert.deepEqual(R.myDay(state, '2026-12-17', true).map(t => t.id).sort(), ['a', 'b', 'd']);
    const week = R.week(state, '2026-12-17');
    assert.equal(week.length, 7);
    assert.deepEqual(week[0][1].map(t => t.id), ['e']);
    assert.deepEqual(week.find(([day]) => day === '2026-12-20')[1].map(t => t.id), ['f']);
});

test('who may be given a task, whether comments show, and leaving a space', () => {
    const state = R.emptyState();
    R.heardWelcome(state, {me: {person_id: 'p1', name: 'Me'},
        spaces: [{id: 's1', role: 'owner'}, {id: 's2', role: 'editor'}],
        members: [{space_id: 's1', person_id: 'p1', role: 'owner'}, {space_id: 's2', person_id: 'p1', role: 'editor'},
            {space_id: 's2', person_id: 'p2', name: 'Anna', role: 'owner'},
            {space_id: 's2', person_id: 'p3', name: 'Guest', role: 'viewer'}],
        lists: [{id: 'l1', space_id: 's1', default: true}, {id: 'l2', space_id: 's2'}],
        tasks: [{...task('t1'), updated_ms: 1}, {...task('t2', {list_id: 'l2'}), updated_ms: 1}]});
    assert.equal(R.shared(state, state.tasks.t1), false);
    assert.equal(R.shared(state, state.tasks.t2), true);
    assert.deepEqual(R.assignable(state, state.tasks.t2).map(m => m.person_id), ['p1', 'p2']);
    R.heardComment(state, {id: 'c2', task_id: 't2', text: 'later', created_ms: 2});
    R.heardComment(state, {id: 'c1', task_id: 't2', text: 'first', created_ms: 1});
    assert.deepEqual(state.comments.t2.map(c => c.id), ['c1', 'c2']);
    R.heardUncomment(state, 'c1', 't2');
    assert.deepEqual(state.comments.t2.map(c => c.id), ['c2']);
    R.heardLeave(state, 's2', 'p1');
    assert.equal(state.tasks.t2, undefined);
    assert.deepEqual(state.lists.map(l => l.id), ['l1']);
});

test('typed tags, steps, times and dates', () => {
    assert.deepEqual(R.withTag(['Home'], ' #home '), ['Home']);
    assert.deepEqual(R.withTag(['Home'], '#work'), ['Home', 'work']);
    assert.equal(R.withTag([], 'x'.repeat(40))[0].length, 32);
    let n = 0;
    const steps = R.withSubtask([{id: 'a', title: 'a', done: false, position: 4}], ' b ', () => `id${n++}`);
    assert.deepEqual(steps[1], {id: 'id0', title: 'b', done: false, position: 5});
    assert.equal(R.withSubtask([], '  ', () => 'x').length, 0);
    assert.equal(R.timeOf('9'), '09:00');
    assert.equal(R.timeOf('930'), null);
    assert.equal(R.timeOf('9:5'), '09:05');
    assert.equal(R.timeOf('24:00'), null);
    assert.equal(R.dateOf('17.12.2026'), '2026-12-17');
    assert.equal(R.dateOf('12/17/2026'), '2026-12-17');
    assert.equal(R.dateOf('2026-02-30'), null);
    assert.equal(R.addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(R.sizeText(2048), '2 KB');
});

test('a kept state read back fills what is missing', () => {
    const state = R.stateOf({tasks: {t: {id: 't'}}, lists: 'bad'});
    assert.deepEqual(state.lists, []);
    assert.deepEqual(state.unsent, {});
    assert.ok(state.tasks.t);
});

test('quick add goes into an explicit writable list and never crosses workspace boundaries', () => {
    const state = R.emptyState();
    state.spaces = [{id: 'personal', role: 'owner'}, {id: 'team', role: 'editor'}, {id: 'readonly', role: 'viewer'}];
    state.lists = [{id: 'inbox', space_id: 'personal', default: true},
        {id: 'team-list', space_id: 'team'}, {id: 'view-list', space_id: 'readonly', default: true}];
    const day = '2026-12-17';
    const add = (view, space) => R.newTaskForView(state, view, space, ' Demo ', day, () => 'new-task');
    const planned = add('myday', 'team');
    assert.equal(planned.list_id, 'team-list');
    assert.equal(planned.plan_day, day);
    assert.equal(planned.due_date, null);
    assert.equal(add('week', null).due_date, day);
    assert.equal(add('all', null).list_id, 'inbox');
    assert.equal(add('list:view-list', null), null);
    assert.equal(add('list:inbox', 'team'), null);
    assert.equal(add('myday', 'readonly'), null);
    const outbound = R.changeHere(state, planned, 100);
    assert.equal(outbound.task.list_id, 'team-list');
    assert.equal(outbound.task.title, 'Demo');
    assert.deepEqual(Object.keys(R.inSpace(state, 'team').tasks), ['new-task']);
    assert.deepEqual(Object.keys(R.inSpace(state, 'personal').tasks), []);
    assert.equal(state.tasks['new-task'].list_id, 'team-list');
});

test('private My day uses the authoritative snapshot and never falls back to a team date', () => {
    const day = '2026-12-17';
    const task = id => ({id, list_id: id, plan_day: day, title: id, done: false, pinned: false});
    const state = R.emptyState();
    state.spaces = [{id: 'mine', role: 'owner'}, {id: 'team', role: 'viewer'}];
    state.members = [{space_id: 'mine', person_id: 'me'}, {space_id: 'team', person_id: 'me'},
        {space_id: 'team', person_id: 'other'}];
    state.lists = [{id: 'mine', space_id: 'mine', default: true}, {id: 'team', space_id: 'team'}];
    state.tasks = {mine: task('mine'), team: task('team')};
    const planned = () => R.myDay(state, day).map(t => t.id);
    state.caps = {team: true, personal_plan: true};
    state.personalPlan = null;
    assert.deepEqual(planned(), ['mine']);
    state.personalPlan = {};
    assert.deepEqual(planned(), []);
    state.personalPlan = {mine: null, team: day};
    assert.deepEqual(planned(), ['team']);
    assert.equal(state.tasks.team.plan_day, day);
});

test('a task typed before the first welcome waits unsent with no list instead of being refused', () => {
    const state = R.emptyState();
    const day = '2026-12-17';
    const task = R.newTaskForView(state, 'myday', null, ' First ', day, () => 'fresh');
    assert.deepEqual(task, {id: 'fresh', title: 'First', done: false, list_id: null, plan_day: day, due_date: null});
    assert.equal(R.newTaskForView(state, 'all', null, '   ', day, () => 'x'), null);
    R.changeHere(state, task, 100);
    assert.deepEqual(R.unsentMessages(state).map(m => m.task.id), ['fresh']);
    // Spaces known and none writable: refused.
    state.spaces = [{id: 'ro', role: 'viewer'}];
    state.lists = [{id: 'l', space_id: 'ro', default: true}];
    assert.equal(R.newTaskForView(state, 'all', null, 'No', day, () => 'y'), null);
});

test('a task with no list counts in the default list\'s workspace, as in its list', () => {
    const state = R.emptyState();
    state.spaces = [{id: 'personal', role: 'owner'}, {id: 'team', role: 'editor'}];
    state.lists = [{id: 'inbox', space_id: 'personal', default: true}, {id: 'team-list', space_id: 'team'}];
    state.tasks = {loose: {id: 'loose', list_id: null}, there: {id: 'there', list_id: 'team-list'}};
    assert.deepEqual(Object.keys(R.inSpace(state, 'personal').tasks), ['loose']);
    assert.deepEqual(Object.keys(R.inSpace(state, 'team').tasks), ['there']);
    assert.deepEqual(R.inList(R.inSpace(state, 'personal'), 'inbox').map(t => t.id), ['loose']);
});

const teamDay = () => {
    const state = R.emptyState();
    state.spaces = [{id: 'mine', role: 'owner'}, {id: 'team', role: 'editor'}];
    state.members = [{space_id: 'mine', person_id: 'me'}, {space_id: 'team', person_id: 'me'},
        {space_id: 'team', person_id: 'other'}];
    state.lists = [{id: 'mine', space_id: 'mine', default: true}, {id: 'team', space_id: 'team'}];
    return state;
};

test('a hub that does not say it keeps personal plans keeps My day on the shared plan_day', () => {
    const day = '2026-12-17';
    const state = teamDay();
    R.heardWelcome(state, {me: {person_id: 'me'}, tasks: [{id: 't', list_id: 'team', plan_day: day, title: 't'}]});
    assert.equal(R.personalPlans(state), false);
    assert.deepEqual(R.myDay(state, day).map(t => t.id), ['t']);
    R.heardWelcome(state, {team_capabilities: {team: true, personal_plan: true}, tasks: []});
    assert.equal(R.personalPlans(state), true);
    // Kept with the cache, so the next start offline knows it too.
    assert.equal(R.personalPlans(R.stateOf(JSON.parse(JSON.stringify(state)))), true);
});

test('a My day choice made offline shows at once and goes as plan_set once the hub has the task', () => {
    const day = '2026-12-17';
    const state = teamDay();
    state.caps = {team: true, personal_plan: true};
    R.changeHere(state, {id: 'new', title: 'new', list_id: 'team', plan_day: null}, 100);
    R.planHere(state, 'new', day);
    assert.deepEqual(R.myDay(state, day).map(t => t.id), ['new']);
    assert.equal(state.tasks.new.plan_day, null);
    let n = 0;
    const ids = () => `r${n++}`;
    // Not yet confirmed by the hub: the plan waits, and survives a restart.
    assert.deepEqual(R.planMessages(state, ids), []);
    const again = R.stateOf(JSON.parse(JSON.stringify(state)));
    assert.deepEqual(again.planPending, {new: day});
    R.heardPut(again, {...again.tasks.new});
    const [[id, message]] = R.planMessages(again, ids);
    assert.equal(id, 'new');
    assert.deepEqual(message, {t: 'team', op: 'plan_set', request_id: 'r0', task_id: 'new', day});
    assert.deepEqual(R.planMessages(again, ids, new Set(['new'])), []);
    // The plan_list snapshot does not undo a choice still waiting; the answer settles it.
    R.heardPlanList(again, [{task_id: 'new', day: null}, {task_id: 'gone', day}]);
    assert.deepEqual(again.personalPlan, {new: null});
    assert.equal(R.personalDayOf(again, again.tasks.new), day);
    R.heardPlanSet(again, 'new', day, true);
    assert.deepEqual(again.planPending, {});
    assert.equal(again.personalPlan.new, day);
    // Taken out again and refused: the choice goes, the snapshot stays.
    R.planHere(again, 'new', null);
    R.heardPlanSet(again, 'new', null, false);
    assert.deepEqual(again.planPending, {});
    assert.equal(R.personalDayOf(again, again.tasks.new), day);
    // A task deleted takes its plans with it.
    R.planHere(again, 'new', null);
    R.heardDelete(again, 'new', 1e15);
    R.evictPlans(again);
    assert.deepEqual([again.planPending, again.personalPlan], [{}, {}]);
});

test('a plan answer for an older choice does not settle a newer one made since', () => {
    const state = teamDay();
    state.caps = {personal_plan: true};
    state.personalPlan = {};
    state.tasks.t = R.taskOf({id: 't', list_id: 'team'});
    R.planHere(state, 't', '2026-12-17');
    R.planHere(state, 't', null);
    R.heardPlanSet(state, 't', '2026-12-17', true);
    assert.deepEqual(state.planPending, {t: null});
});

test('Tasks opens on the view Settings names, My day for one it does not know', () => {
    assert.equal(R.openingView('myday'), 'myday');
    assert.equal(R.openingView('next7'), 'week');
    assert.equal(R.openingView('all'), 'all');
    assert.equal(R.openingView('someday'), 'myday');
});

/** A hub that keeps board columns, with a list of three columns and one without. */
function board() {
    const state = R.emptyState();
    R.heardWelcome(state, {me: {person_id: 'p1'}, team_capabilities: {board_columns: true},
        spaces: [{id: 's1', name: 'Personal', role: 'owner'}, {id: 's2', name: 'Shared', role: 'viewer'}],
        members: [{space_id: 's1', person_id: 'p1'}],
        lists: [
            {id: 'l1', space_id: 's1', name: 'Tasks', position: 0, default: true,
                columns: [{id: 'todo', name: 'To do'}, {id: 'doing', name: 'Doing'}, {id: 'done', name: 'Done'}]},
            {id: 'l2', space_id: 's1', name: 'Plain', position: 1, columns: []},
            {id: 'l3', space_id: 's2', name: 'Theirs', position: 2, columns: [{id: 'a', name: 'A'}]},
        ],
        tasks: [
            {id: 't1', title: 'one', list_id: 'l1', column_id: 'doing', updated_ms: 1},
            {id: 't2', title: 'two', list_id: 'l1', column_id: null, updated_ms: 1},
            {id: 't3', title: 'three', list_id: 'l1', column_id: 'gone', updated_ms: 1},
            {id: 't4', title: 'four', list_id: 'l2', updated_ms: 1},
        ]});
    return state;
}

const list = (state, id) => state.lists.find(l => l.id === id);

test('board columns come with the hub\'s word, and tasks show under them (none or unknown: the first)', () => {
    const state = board();
    assert.equal(R.boardColumns(state), true);
    assert.equal(state.tasks.t1.column_id, 'doing');
    assert.equal(state.tasks.t2.column_id, null);
    const groups = R.byColumn(state, list(state, 'l1'), R.inList(state, 'l1'));
    assert.deepEqual(groups.map(([c, tasks]) => [c.id, tasks.map(t => t.id).sort()]),
        [['todo', ['t2', 't3']], ['doing', ['t1']], ['done', []]]);
    // A list with no columns, or a hub that keeps none: no column view.
    assert.deepEqual(R.byColumn(state, list(state, 'l2'), R.inList(state, 'l2')), []);
    state.caps = {};
    assert.deepEqual(R.byColumn(state, list(state, 'l1'), R.inList(state, 'l1')), []);
});

test('odd columns from the hub are left out, a repeated id kept once', () => {
    assert.deepEqual(R.columnsOf({columns: [{id: 'a', name: ' A '}, {id: 'a', name: 'again'}, {id: '', name: 'x'},
        {id: 'b', name: '  '}, null, {id: 'c', name: 'C'.repeat(50)}]}),
    [{id: 'a', name: 'A'}, {id: 'c', name: 'C'.repeat(40)}]);
    assert.deepEqual(R.columnsOf({}), []);
    assert.deepEqual(R.columnsOf(null), []);
});

test('a task put keeps its column; a put omits it to a hub without columns', () => {
    const state = board();
    // A later put that leaves column_id out keeps it.
    R.heardPut(state, {id: 't1', title: 'renamed', updated_ms: 2});
    assert.equal(state.tasks.t1.column_id, 'doing');
    const put = R.changeHere(state, {...state.tasks.t1, done: true}, 10);
    assert.equal(put.task.column_id, 'doing');
    assert.ok(Object.hasOwn(R.changeHere(state, {...state.tasks.t2, title: 'x'}, 10).task, 'column_id'));
    assert.equal(R.unsentMessages(state).find(m => m.task.id === 't1').task.column_id, 'doing');
    state.caps = null;
    const older = R.changeHere(state, {...state.tasks.t1, title: 'y'}, 20);
    assert.ok(!Object.hasOwn(older.task, 'column_id'));
    assert.equal(state.tasks.t1.column_id, 'doing');
});

test('a task moved to a column, or to another list, has a column of its list or none', () => {
    const state = board();
    assert.equal(R.changeHere(state, {...state.tasks.t2, column_id: 'done'}, 10).task.column_id, 'done');
    assert.equal(R.changeHere(state, {...state.tasks.t2, column_id: 'nope'}, 20).task.column_id, null);
    assert.equal(R.changeHere(state, {...state.tasks.t1, list_id: 'l2'}, 30).task.column_id, null);
    assert.equal(R.validColumn(list(state, 'l1'), 'todo'), 'todo');
    assert.equal(R.validColumn(list(state, 'l1'), 'a'), null);
    assert.equal(R.validColumn(list(state, 'l2'), null), null);
});

test('columns are added and renamed by name: trimmed, cut, never empty, at most twelve', () => {
    let columns = [];
    let n = 0;
    const makeId = () => `c${n++}`;
    columns = R.withColumn(columns, '  Backlog ', makeId);
    assert.deepEqual(columns, [{id: 'c0', name: 'Backlog'}]);
    assert.equal(R.withColumn(columns, '   ', makeId), columns);
    assert.equal(R.withColumn(columns, 'x'.repeat(60), makeId)[1].name.length, R.MAX_COLUMN);
    for (let i = 0; i < 20; i++)
        columns = R.withColumn(columns, `C${i}`, makeId);
    assert.equal(columns.length, R.MAX_COLUMNS);
    const renamed = R.renamedColumn(columns, 'c0', ' Later ');
    assert.equal(renamed[0].name, 'Later');
    assert.equal(R.renamedColumn(renamed, 'c0', 'Later'), renamed);
    assert.equal(R.renamedColumn(renamed, 'c0', ''), renamed);
    assert.equal(R.renamedColumn(renamed, 'none', 'x'), renamed);
});

test('a column deleted moves its tasks to the first other column; the last one cannot go', () => {
    const state = board();
    const columns = R.columnsOf(list(state, 'l1'));
    assert.equal(R.canDeleteColumn(columns, 'doing'), true);
    assert.equal(R.canDeleteColumn([columns[0]], 'todo'), false);
    assert.equal(R.columnAfterDelete(columns, 'todo').id, 'doing');
    assert.equal(R.columnAfterDelete(columns, 'doing').id, 'todo');
    const done = R.deleteColumnHere(state, 'l1', 'doing');
    assert.deepEqual(done.columns.map(c => c.id), ['todo', 'done']);
    assert.deepEqual(done.moved, ['t1']);
    assert.equal(state.tasks.t1.column_id, 'todo');
    assert.deepEqual(R.columnsOf(list(state, 'l1')).map(c => c.id), ['todo', 'done']);
    // The first deleted: the unknown column's task moves, one with none stays so and shows in the new first.
    const first = R.deleteColumnHere(state, 'l1', 'todo');
    assert.deepEqual(first.moved.sort(), ['t1', 't3']);
    assert.equal(state.tasks.t2.column_id, null);
    assert.equal(R.columnOfTask(list(state, 'l1'), state.tasks.t2), 'done');
    assert.equal(R.deleteColumnHere(state, 'l1', 'done'), null);
});

test('only owners and editors change columns, and only on a hub that keeps them', () => {
    const state = board();
    assert.equal(R.canChangeColumns(state, list(state, 'l1')), true);
    assert.equal(R.canChangeColumns(state, list(state, 'l3')), false);
    assert.equal(R.canChangeColumns(state, null), false);
    state.caps = {list_delete: true};
    assert.equal(R.canChangeColumns(state, list(state, 'l1')), false);
});

test('a comment names the assistant that wrote it with the account', () => {
    const words = {by: 'p1', by_name: 'Anna'};
    assert.equal(R.commentAuthor(words, 'p1'), 'Me');
    assert.equal(R.commentAuthor({...words, agent: null}, 'p2'), 'Anna');
    assert.equal(R.commentAuthor({...words, agent: {name: 'Claude', kind: 'oauth'}}, 'p1'), 'Claude (AI) · Me');
    assert.equal(R.commentAuthor({...words, agent: {name: 'Script', kind: 'token'}}, 'p2'), 'Script (API key) · Anna');
});

test('an open task shows the agent on it, until it lets go or its time is over', () => {
    const state = R.emptyState();
    const task = {id: 't1', done: false};
    // An older hub says nothing of it.
    R.heardHolders(state, undefined);
    assert.equal(R.holderOf(state, task, 0), null);
    R.heardHolders(state, [{task_id: 't1', agent: {id: 'a', name: 'Claude'}, until_ms: 1000}]);
    assert.deepEqual(R.holderOf(state, task, 999), {name: 'Claude', until: 1000});
    assert.equal(R.holderOf(state, task, 1000), null);
    assert.equal(R.nextRelease(state, 999), 1000);
    assert.equal(R.nextRelease(state, 1000), null);
    // Handed over by a person, with no end; a done task shows nobody.
    R.heardHolder(state, {task_id: 't1', agent: {id: 'b', name: 'Codex'}, until_ms: null});
    assert.deepEqual(R.holderOf(state, task, 5000), {name: 'Codex', until: null});
    assert.equal(R.holderOf(state, {...task, done: true}, 0), null);
    R.heardHolder(state, {task_id: 't1', agent: null, until_ms: null});
    assert.equal(R.holderOf(state, task, 0), null);
});

test('My day puts what matters first, and knows what is blocked', () => {
    const state = R.emptyState();
    const at = (id, more = {}) => state.tasks[id] = {id, done: false, pinned: false, plan_day: '2026-12-29', due_date: null, title: id, ...more};
    ['low', 'plain', 'urgent'].forEach(id => at(id));
    at('pinned', {pinned: true});
    const mark = (id, priority, blocked = false) => ({task_id: id, agent: null, until_ms: null, priority, blocked});
    R.heardHolders(state, [mark('low', 'P3'), mark('urgent', 'P0', true)]);
    const names = () => R.myDay(state, '2026-12-29').map(t => t.id);
    assert.deepEqual(names(), ['pinned', 'urgent', 'plain', 'low']);
    assert.deepEqual(R.marksOf(state, state.tasks.urgent), {priority: 0, blocked: true});
    assert.deepEqual(R.marksOf(state, {...state.tasks.urgent, done: true}), {priority: null, blocked: false});
    R.heardHolder(state, mark('urgent', null));
    assert.deepEqual(R.marksOf(state, state.tasks.urgent), {priority: null, blocked: false});
});

test('the menu follows the person\'s own order, and an older hub\'s as it was', () => {
    const state = R.emptyState();
    const message = {me: {person_id: 'p1'}, tasks: [], members: [],
        spaces: [{id: 'home', name: 'Personal'}, {id: 'a', name: 'Bakery'}, {id: 'b', name: 'PIXEL'}, {id: 'c', name: 'Fun'}],
        lists: [{id: 'h', space_id: 'home', default: true}, {id: 'a1', space_id: 'a'}, {id: 'b1', space_id: 'b'},
            {id: 'c1', space_id: 'c'}, {id: 'c2', space_id: 'c'}]};
    const ids = () => {
        const {spaces, lists} = R.inMenuOrder(state);
        return [spaces.map(s => s.id).join(), lists.map(l => l.id).join()];
    };
    R.heardWelcome(state, message);
    R.heardNavigation(state, {spaces: ['c']});
    assert.deepEqual(ids(), ['home,a,b,c', 'h,a1,b1,c1,c2']);
    R.heardWelcome(state, {...message, team_capabilities: {navigation: true},
        navigation: {spaces: ['c'], pinned_spaces: ['b'], pinned_lists: ['c2', 'gone']}});
    assert.deepEqual(ids(), ['home,b,c,a', 'c2,h,b1,c1,a1']);
    R.heardNavigation(state, {spaces: [], pinned_spaces: [], pinned_lists: []});
    assert.deepEqual(ids(), ['home,a,b,c', 'h,a1,b1,c1,c2']);
});
