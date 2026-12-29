// SPDX-License-Identifier: GPL-3.0-or-later

// The hub's tasks as this computer keeps them (ondaero-hub docs/protocol.md, tasks from 0.8.0 to 0.10.0), with no
// GNOME around them: what a welcome, a put or a delete does to what is kept here, what a change made here sends, and
// which changes are still the hub's to hear. The island keeps them (sync.js, tasksBridge.js); the Tasks window
// (tasksWindow.js) reads and asks through the same rules. Last change wins by `updated_ms`, as at the hub.

export const REPEATS = ['daily', 'weekly', 'monthly', 'yearly'];
export const MAX_TAGS = 20;
export const MAX_TAG = 32;
export const MAX_SUBTASKS = 100;

/** Nothing kept yet. */
export function emptyState() {
    return {me: null, spaces: [], members: [], lists: [], tasks: {}, unsent: {}, comments: {}, online: false,
        offset: 0, at: 0, caps: null, personalPlan: null, planPending: {}, listDeletes: {},
        navigation: null};
}

/** Local-only planner data, never pending for a later Hub sign-in. */
export function localState(json) {
    const state = stateOf(json);
    state.unsent = {};
    state.me = {person_id: 'local'};
    state.spaces = [{id: 'local', role: 'owner', name: 'Local'}];
    state.members = [{space_id: 'local', person_id: 'local'}];
    if (!state.lists.some(list => list.id === 'local-inbox'))
        state.lists.unshift({id: 'local-inbox', space_id: 'local', default: true, name: 'Inbox', position: 0});
    return state;
}

/** A state read back (a file, perhaps an older one): every part there. */
export function stateOf(json) {
    const state = {...emptyState(), ...(json && typeof json === 'object' ? json : {})};
    for (const key of ['spaces', 'members', 'lists'])
        state[key] = Array.isArray(state[key]) ? state[key] : [];
    const object = value => value && typeof value === 'object' && !Array.isArray(value);
    for (const key of ['tasks', 'unsent', 'comments', 'planPending', 'listDeletes'])
        state[key] = object(state[key]) ? state[key] : {};
    for (const key of ['caps', 'personalPlan', 'navigation'])
        state[key] = object(state[key]) ? state[key] : null;
    return state;
}

const strings = value => Array.isArray(value) ? value.filter(v => typeof v === 'string' && v) : [];

/** A task as the hub says it, every field there; a field the hub leaves out keeps what was known (`old`). */
export function taskOf(json, old = null) {
    const has = key => Object.prototype.hasOwnProperty.call(json, key);
    const pick = (key, fallback) => has(key) ? json[key] : old?.[key] ?? fallback;
    const subtasks = has('subtasks') ? (Array.isArray(json.subtasks) ? json.subtasks : [])
        .filter(s => s && s.id && typeof s.title === 'string')
        .map((s, i) => ({id: String(s.id), title: s.title, done: Boolean(s.done),
            position: Number.isFinite(s.position) ? s.position : i}))
        .sort((a, b) => a.position - b.position) : old?.subtasks ?? [];
    const attachments = has('attachments') ? (Array.isArray(json.attachments) ? json.attachments : [])
        .filter(a => a && a.id)
        .map(a => ({id: String(a.id), name: a.name ?? 'file', size: Number(a.size) || 0, mime: a.mime ?? '',
            created_ms: Number(a.created_ms) || 0, by: a.by ?? ''})) : old?.attachments ?? [];
    const column = pick('column_id', null);
    return {
        id: String(json.id),
        title: pick('title', ''),
        done: Boolean(pick('done', false)),
        done_at_ms: pick('done_at_ms', null),
        created_ms: Number(pick('created_ms', 0)) || 0,
        updated_ms: Number(pick('updated_ms', 0)) || 0,
        list_id: pick('list_id', null),
        note: pick('note', '') ?? '',
        due_date: pick('due_date', null),
        due_time: pick('due_time', null),
        plan_day: pick('plan_day', null),
        remind_at_ms: pick('remind_at_ms', null),
        remind_repeat: pick('remind_repeat', null),
        pinned: Boolean(pick('pinned', false)),
        tags: has('tags') ? strings(json.tags) : old?.tags ?? [],
        subtasks,
        assignee_ids: has('assignee_ids') ? strings(json.assignee_ids) : old?.assignee_ids ?? [],
        attachments,
        column_id: typeof column === 'string' && column ? column : null,
    };
}

/**
 * What a put says of a task: everything but its files (the hub's alone). Its column only to a hub that keeps board
 * columns (`columns`); the value it has, so a put never takes the task out of its column.
 */
export function putOf(task, columns = false) {
    const {attachments: _files, column_id: column, ...rest} = task;
    return {t: 'task', op: 'put', task: {...rest, ...(columns ? {column_id: column ?? null} : {}),
        done_at_ms: task.done ? task.done_at_ms ?? task.updated_ms : null}};
}

/** Whether the hub's word on `id` at `updatedMs` settles a change made here. */
export function settles(state, id, updatedMs) {
    if (!(id in state.unsent))
        return false;
    const deletedMs = state.unsent[id];
    const mine = deletedMs ?? state.tasks[id]?.updated_ms;
    return mine === undefined || updatedMs >= mine;
}

/** A task put from the hub, into the state; an older one never undoes a change the hub has not had yet. */
export function heardPut(state, json) {
    const mine = state.tasks[json.id] ?? null;
    const theirs = taskOf(json, mine);
    // A task of a list deleted here, which the hub has not deleted yet: it goes with its list.
    if (state.listDeletes?.[theirs.list_id])
        return state;
    const waiting = theirs.id in state.unsent;
    if (settles(state, theirs.id, theirs.updated_ms))
        delete state.unsent[theirs.id];
    if (!(waiting && mine && mine.updated_ms > theirs.updated_ms) && !(state.unsent[theirs.id] > 0))
        state.tasks[theirs.id] = theirs;
    return state;
}

export function heardDelete(state, id, updatedMs = 0) {
    if (settles(state, id, updatedMs))
        delete state.unsent[id];
    const mine = state.tasks[id];
    if (!(id in state.unsent && mine && mine.updated_ms > updatedMs))
        delete state.tasks[id];
    delete state.comments[id];
    return state;
}

/** The hub's whole list (its welcome) beside the changes it has not had: what to keep, the rest still to send. */
export function heardWelcome(state, message) {
    state.me = message.me ?? state.me;
    // What the hub can do besides tasks; an older hub says nothing (and drops what it does not know).
    const caps = message.team_capabilities;
    state.caps = caps && typeof caps === 'object' && !Array.isArray(caps) ? {...caps} : null;
    state.navigation = state.caps?.navigation === true ? navigationOf(message.navigation) : null;
    if (Array.isArray(message.spaces))
        state.spaces = message.spaces;
    if (Array.isArray(message.members))
        state.members = message.members;
    if (Array.isArray(message.lists))
        state.lists = message.lists.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    const server = {};
    for (const json of message.tasks ?? [])
        server[json.id] = taskOf(json, state.tasks[json.id] ?? null);
    const still = {};
    for (const [id, deletedMs] of Object.entries(state.unsent)) {
        const theirs = server[id];
        if (deletedMs) {
            if (theirs && theirs.updated_ms < deletedMs) {
                delete server[id];
                still[id] = deletedMs;
            }
        } else {
            const mine = state.tasks[id];
            if (mine && (!theirs || mine.updated_ms > theirs.updated_ms)) {
                server[id] = mine;
                still[id] = null;
            }
        }
    }
    state.tasks = server;
    state.unsent = still;
    return state;
}

/** How the person keeps their menu on all of their devices (the hub's docs/navigation.md), as far as it is used here. */
function navigationOf(json) {
    const ids = key => Array.isArray(json?.[key]) ? json[key].filter(id => typeof id === 'string') : [];
    return {spaces: ids('spaces'), pinned_spaces: ids('pinned_spaces'), pinned_lists: ids('pinned_lists')};
}

/** The person changed it on another device; a hub that does not keep it says nothing. */
export function heardNavigation(state, message) {
    if (state.navigation)
        state.navigation = navigationOf(message);
    return state;
}

/** The spaces and lists in the person's own order: what they pinned, then the rest space by space. */
export function inMenuOrder(state) {
    const {spaces, lists, navigation} = state;
    if (!navigation)
        return {spaces, lists};
    const place = (ids, id) => ids.includes(id) ? ids.indexOf(id) : ids.length;
    const personal = lists.find(list => list.default)?.space_id;
    const by = (...keys) => (a, b) => keys.reduce((so, key) => so || key(a) - key(b), 0);
    const ordered = [...spaces].sort(by(space => space.id === personal ? 0 : 1,
        space => place(navigation.pinned_spaces, space.id), space => place(navigation.spaces, space.id)));
    const at = ordered.map(space => space.id);
    return {spaces: ordered, lists: [...lists].sort(by(list => place(navigation.pinned_lists, list.id),
        list => place(at, list.space_id)))};
}

export function heardList(state, list) {
    state.lists = [...state.lists.filter(l => l.id !== list.id), list].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    return state;
}

export function heardSpace(state, space) {
    state.spaces = [...state.spaces.filter(s => s.id !== space.id), space];
    return state;
}

export function heardMember(state, member) {
    state.members = [...state.members.filter(m => !(m.space_id === member.space_id && m.person_id === member.person_id)),
        member];
    return state;
}

/** Someone left a space; if it is this person, the space's lists and tasks go too (the hub sends no deletes). */
export function heardLeave(state, spaceId, personId) {
    state.members = state.members.filter(m => !(m.space_id === spaceId && m.person_id === personId));
    if (personId && personId === state.me?.person_id) {
        const gone = new Set(state.lists.filter(l => l.space_id === spaceId).map(l => l.id));
        state.lists = state.lists.filter(l => !gone.has(l.id));
        state.spaces = state.spaces.filter(s => s.id !== spaceId);
        for (const [id, task] of Object.entries(state.tasks)) {
            if (gone.has(task.list_id))
                delete state.tasks[id];
        }
    }
    return state;
}

/** Whose words a comment is: the assistant or key that wrote it with someone's account, before the account's person. */
export function commentAuthor(comment, me) {
    const person = comment.by === me ? 'Me' : comment.by_name ?? '';
    if (!comment.agent?.name)
        return person;
    return `${comment.agent.name} (${comment.agent.kind === 'oauth' ? 'AI' : 'API key'}) · ${person}`;
}

/** Which agents are on tasks now: the whole list in a welcome; an older hub has none. Kept only while Isle runs. */
export function heardHolders(state, items) {
    state.holders = {};
    state.marks = {};
    for (const item of Array.isArray(items) ? items : [])
        heardHolder(state, item);
}

/** An agent took a task (`until_ms`), was given it (no end), or let it go (`agent` null). */
export function heardHolder(state, {task_id: id, agent, until_ms: until, priority, blocked}) {
    if (!id)
        return;
    state.holders ??= {};
    state.marks ??= {};
    delete state.holders[id];
    delete state.marks[id];
    const known = /^P[0-3]$/.test(priority ?? '') ? Number(priority[1]) : null;
    if (known !== null || blocked === true)
        state.marks[id] = {priority: known, blocked: blocked === true};
    if (typeof agent?.name === 'string' && agent.name)
        state.holders[id] = {name: agent.name, until: Number.isFinite(until) ? until : null};
}

/** How important an open task is (0: critical, to 3; null: not said), and whether it is blocked. */
export function marksOf(state, task) {
    return (task.done ? null : state.marks?.[task.id]) ?? {priority: null, blocked: false};
}

/** The agent on an open task at `now` (the hub's clock): {name, until}, or null. */
export function holderOf(state, task, now) {
    const held = task.done ? null : state.holders?.[task.id];
    return held && (held.until === null || held.until > now) ? held : null;
}

/** When the next of them ends by itself, after `now`; null: none does. */
export function nextRelease(state, now) {
    const ends = Object.values(state.holders ?? {}).map(held => held.until).filter(until => until !== null && until > now);
    return ends.length ? Math.min(...ends) : null;
}

export function heardComment(state, comment) {
    const list = (state.comments[comment.task_id] ?? []).filter(c => c.id !== comment.id);
    state.comments[comment.task_id] = [...list, comment].sort((a, b) => a.created_ms - b.created_ms);
    return state;
}

export function heardUncomment(state, id, taskId) {
    for (const key of taskId ? [taskId] : Object.keys(state.comments))
        state.comments[key] = (state.comments[key] ?? []).filter(c => c.id !== id);
    return state;
}

/** A change made here: newer than what was known, kept, and the put to send (now or when the hub is back). */
export function changeHere(state, task, now) {
    const old = state.tasks[task.id];
    const stamp = Math.max(now, (old?.updated_ms ?? 0) + 1);
    const next = {...taskOf(task, old ?? null), attachments: old?.attachments ?? [], updated_ms: stamp,
        created_ms: old?.created_ms || task.created_ms || stamp};
    if (next.done && !old?.done)
        next.done_at_ms = stamp;
    // A column that is not one of its list's (moved to another list, or the column gone) is none, as at the hub.
    const list = state.lists.find(l => l.id === next.list_id);
    if (next.column_id && list && boardColumns(state))
        next.column_id = validColumn(list, next.column_id);
    state.tasks[next.id] = next;
    state.unsent[next.id] = null;
    return putOf(next, boardColumns(state));
}

/** A task deleted here: gone at once, and the delete to send. */
export function deleteHere(state, id, now) {
    const stamp = Math.max(now, (state.tasks[id]?.updated_ms ?? 0) + 1);
    delete state.tasks[id];
    delete state.comments[id];
    state.unsent[id] = stamp;
    return {t: 'task', op: 'delete', id, updated_ms: stamp};
}

/** Every change the hub has not confirmed, again (each is taken once, by its stamp). */
export function unsentMessages(state) {
    return Object.entries(state.unsent).map(([id, deletedMs]) => deletedMs
        ? {t: 'task', op: 'delete', id, updated_ms: deletedMs}
        : state.tasks[id] ? putOf(state.tasks[id], boardColumns(state)) : null).filter(Boolean);
}

/** The space a task is in: its list's, else the default list's. */
export function spaceOf(state, task) {
    const list = state.lists.find(l => l.id === task?.list_id) ?? state.lists.find(l => l.default);
    return state.spaces.find(s => s.id === list?.space_id) ?? null;
}

/** Whether this person may only look at a task (a viewer of its space). */
export function viewOnly(state, task) {
    return spaceOf(state, task)?.role === 'viewer';
}

/** Who a task may be given to: the owners and editors of its space. */
export function assignable(state, task) {
    const space = spaceOf(state, task);
    return space ? state.members.filter(m => m.space_id === space.id && m.role !== 'viewer') : [];
}

/** Whether a task's space is shared (more than this person in it): comments and assignees show there. */
export function shared(state, task) {
    const space = spaceOf(state, task);
    return Boolean(space) && state.members.filter(m => m.space_id === space.id).length > 1;
}

/** "YYYY-MM-DD" of a day here. */
export function dayOf(date) {
    const pad = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function addDays(day, n) {
    const [y, m, d] = day.split('-').map(Number);
    return dayOf(new Date(y, m - 1, d + n));
}

const byDue = (a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') ||
    (a.due_time ?? '99').localeCompare(b.due_time ?? '99') || a.created_ms - b.created_ms;

/** Whether a task is in this person's own space: its owner, alone there, with the space's default list. */
export function isPersonalTask(state, task) {
    const space = spaceOf(state, task);
    return space?.role === 'owner' && state.lists.some(l => l.space_id === space.id && l.default) &&
        state.members.filter(m => m.space_id === space.id).length === 1;
}

/**
 * Whether the hub keeps a My day for each person (ondaero-hub docs/personal-plan.md), as its last welcome said in
 * `team_capabilities`. A hub that does not say so drops `t: "team"` unanswered: there My day is the task's shared
 * plan_day, as before.
 */
export function personalPlans(state) {
    return state.caps?.personal_plan === true;
}

/**
 * The day a task is in this person's My day. With personal plans: a choice made here and not yet confirmed first,
 * then the hub's snapshot (plan_list); before any snapshot, only a personal task's old plan_day counts, never a team
 * task's.
 */
export function personalDayOf(state, task) {
    if (!personalPlans(state))
        return task.plan_day;
    if (Object.hasOwn(state.planPending, task.id))
        return state.planPending[task.id];
    if (state.personalPlan)
        return state.personalPlan[task.id] ?? null;
    return isPersonalTask(state, task) ? task.plan_day : null;
}

/** My day: chosen for today, and pinned ones chosen earlier and not done; pinned first, then what matters most (not said: an ordinary P2). */
export function myDay(state, today, showDone = false) {
    return Object.values(state.tasks).filter(task => {
        const day = personalDayOf(state, task);
        const carried = (!personalPlans(state) || isPersonalTask(state, task)) && task.pinned && !task.done &&
            day && day < today;
        return (day === today || carried) && (showDone || !task.done);
    }).sort((a, b) => Number(b.pinned) - Number(a.pinned) ||
        (marksOf(state, a).priority ?? 2) - (marksOf(state, b).priority ?? 2) || byDue(a, b));
}

/** A task put in (a day) or taken out of (null) My day here: kept until the hub confirms it. */
export function planHere(state, id, day) {
    state.planPending[id] = day;
    return state;
}

/**
 * The plan_set messages for the choices the hub has not confirmed, `[taskId, message]`: only for tasks the hub has
 * (a task made here waits until its put is confirmed), none already on the way (`sending`).
 */
export function planMessages(state, makeId, sending = new Set()) {
    return Object.entries(state.planPending)
        .filter(([id]) => state.tasks[id] && !Object.hasOwn(state.unsent, id) && !sending.has(id))
        .map(([id, day]) => [id, {t: 'team', op: 'plan_set', request_id: makeId(), task_id: id, day}]);
}

/** The hub's answer to a plan_set: the snapshot takes it, and the choice here is settled unless made again since. */
export function heardPlanSet(state, id, day, ok) {
    if (ok && state.personalPlan)
        state.personalPlan[id] = day;
    if (Object.hasOwn(state.planPending, id) && (!ok || state.planPending[id] === day))
        delete state.planPending[id];
    return state;
}

/** The hub's whole plan (plan_list): it replaces the snapshot; choices still waiting here stay on top. */
export function heardPlanList(state, items) {
    state.personalPlan = Object.fromEntries(items.filter(item => item && state.tasks[item.task_id])
        .map(({task_id, day}) => [task_id, day ?? null]));
    return state;
}

/** Plans of tasks no longer here go (a task deleted, a space left). */
export function evictPlans(state) {
    for (const map of [state.personalPlan ?? {}, state.planPending]) {
        for (const id of Object.keys(map)) {
            if (!state.tasks[id])
                delete map[id];
        }
    }
    return state;
}

/** The next seven days from today (late ones on today), by day: [[day, tasks]]. */
export function week(state, today) {
    const last = addDays(today, 6);
    const days = [];
    for (let i = 0; i < 7; i++)
        days.push([addDays(today, i), []]);
    for (const task of Object.values(state.tasks)) {
        if (task.done || !task.due_date || task.due_date > last)
            continue;
        const day = task.due_date < today ? today : task.due_date;
        days.find(([d]) => d === day)[1].push(task);
    }
    for (const [, tasks] of days)
        tasks.sort(byDue);
    return days;
}

/**
 * A task typed into a view: in a writable list (the default one preferred for the views across lists), or null when
 * the spaces are known and none is writable. Before the first welcome nothing is known: the task waits with no list
 * (the hub puts it in the default one), as it always did.
 */
export function newTaskForView(state, view, spaceId, title, today, makeId) {
    title = title.trim();
    if (!title)
        return null;
    if (state.spaces.length === 0) {
        return {id: makeId(), title, done: false, list_id: view.startsWith('list:') ? view.slice(5) : null,
            plan_day: view === 'myday' ? today : null, due_date: view === 'week' ? today : null};
    }
    const writable = list => state.spaces.some(space => space.id === list.space_id &&
        ['owner', 'editor'].includes(space.role));
    const lists = state.lists.filter(list => (!spaceId || list.space_id === spaceId) && writable(list));
    const list = view.startsWith('list:') ? lists.find(item => item.id === view.slice(5))
        : lists.find(item => item.default) ?? lists[0];
    if (!list)
        return null;
    return {id: makeId(), title, done: false, list_id: list.id,
        plan_day: view === 'myday' ? today : null, due_date: view === 'week' ? today : null};
}

/**
 * One space's lists and tasks, the state itself untouched; a task with no list is the default list's, as in
 * inList().
 */
export function inSpace(state, spaceId) {
    if (!spaceId)
        return state;
    const lists = state.lists.filter(list => list.space_id === spaceId);
    const ids = new Set(lists.map(list => list.id));
    const fallback = state.lists.find(l => l.default)?.id;
    return {...state, lists, tasks: Object.fromEntries(Object.entries(state.tasks)
        .filter(([, task]) => ids.has(task.list_id ?? fallback)))};
}

/** A list's tasks (the default list takes those with none): open ones first, pinned on top. */
export function inList(state, listId, showDone = true) {
    const fallback = state.lists.find(l => l.default)?.id;
    return Object.values(state.tasks)
        .filter(task => (task.list_id ?? fallback) === listId && (showDone || !task.done))
        .sort((a, b) => Number(a.done) - Number(b.done) || Number(b.pinned) - Number(a.pinned) || byDue(a, b));
}

/** The tags with one more typed (# not needed), unless empty, already there or one too many. */
export function withTag(tags, typed) {
    const tag = (typed ?? '').trim().replace(/^#+/, '').trim().slice(0, MAX_TAG);
    if (!tag || tags.some(t => t.toLowerCase() === tag.toLowerCase()) || tags.length >= MAX_TAGS)
        return tags;
    return [...tags, tag];
}

/** The subtasks with one more typed at the end, unless empty or full. */
export function withSubtask(subtasks, typed, makeId) {
    const title = (typed ?? '').trim();
    if (!title || subtasks.length >= MAX_SUBTASKS)
        return subtasks;
    const position = Math.max(-1, ...subtasks.map(s => s.position)) + 1;
    return [...subtasks, {id: makeId(), title, done: false, position}];
}

/** "HH:MM" as typed ("9", "9:5", "0930"), or null. */
export function timeOf(text) {
    const digits = (text ?? '').trim();
    if (!digits)
        return null;
    const m = digits.match(/^(\d{1,2})(?::?(\d{1,2}))?$/);
    if (!m)
        return null;
    const [h, min] = [Number(m[1]), Number(m[2] ?? 0)];
    return h < 24 && min < 60 ? `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}` : null;
}

/** "YYYY-MM-DD" as typed (also "DD.MM.YYYY" and "MM/DD/YYYY"), or null. */
export function dateOf(text) {
    const t = (text ?? '').trim();
    let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    let [y, mo, d] = m ? [m[1], m[2], m[3]] : [];
    if (!m && (m = t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/)))
        [d, mo, y] = [m[1], m[2], m[3]];
    else if (!m && (m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)))
        [mo, d, y] = [m[1], m[2], m[3]];
    if (!m)
        return null;
    const date = new Date(Number(y), Number(mo) - 1, Number(d));
    if (date.getMonth() !== Number(mo) - 1)
        return null;
    return dayOf(date);
}

/** A file's size as people read it. */
export function sizeText(bytes) {
    if (bytes >= 1024 * 1024)
        return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    if (bytes >= 1024)
        return `${Math.floor(bytes / 1024)} KB`;
    return `${bytes} B`;
}

/** The state with the tasks `hidden` (a Set of ids) left out, the state itself untouched: deletes waiting on Undo. */
export function withoutTasks(state, hidden) {
    if (!hidden?.size)
        return state;
    return {...state, tasks: Object.fromEntries(Object.entries(state.tasks).filter(([id]) => !hidden.has(id)))};
}

/** The done tasks of a list this person may change (Clear completed), by id. */
export function completedIn(state, listId) {
    return inList(state, listId, true).filter(task => task.done && !viewOnly(state, task)).map(task => task.id);
}

/**
 * Whether a list can be deleted here: never the default list of this person's own space (Personal's Tasks, or this
 * computer's Inbox; a shared space's first list can go), nor one this person only views; on a hub only when its welcome
 * said `team_capabilities.list_delete` (an older hub drops the message); `local`: this computer's own lists.
 */
export function canDeleteList(state, list, local = false) {
    if (!list || (list.default && ownSpace(state, list.space_id)))
        return false;
    if (!local && state.caps?.list_delete !== true)
        return false;
    return ['owner', 'editor'].includes(state.spaces.find(space => space.id === list.space_id)?.role);
}

/** A list and its tasks gone from what is kept here (their changes not yet sent, comments and plans too). */
export function dropList(state, id) {
    state.lists = state.lists.filter(list => list.id !== id);
    for (const [taskId, task] of Object.entries(state.tasks)) {
        if (task.list_id !== id)
            continue;
        delete state.tasks[taskId];
        delete state.unsent[taskId];
        delete state.comments[taskId];
        delete state.planPending[taskId];
        if (state.personalPlan)
            delete state.personalPlan[taskId];
    }
    return state;
}

/**
 * A list deleted here with its tasks: gone at once, kept aside (`listDeletes`) until the hub says it is gone or
 * refuses, and the delete to send. Null when there is no such list.
 */
export function deleteListHere(state, id, now) {
    const list = state.lists.find(item => item.id === id);
    if (!list)
        return null;
    const stamp = Math.max(now, (list.updated_ms ?? 0) + 1);
    const tasks = Object.values(state.tasks).filter(task => task.list_id === id);
    state.listDeletes[id] = {updated_ms: stamp, list, tasks, sent: false};
    dropList(state, id);
    return {t: 'list', op: 'delete', id, updated_ms: stamp};
}

/** Whether a space is this person's own: theirs, with no one else in it. */
function ownSpace(state, spaceId) {
    return state.spaces.find(space => space.id === spaceId)?.role === 'owner' &&
        state.members.filter(member => member.space_id === spaceId).length <= 1;
}

/**
 * The list deletes the hub has not had (marked sent), each with a request id (`makeId`) its `list_result` answers:
 * only to a hub that deletes lists.
 */
export function listDeleteMessages(state, makeId = () => undefined) {
    if (state.caps?.list_delete !== true)
        return [];
    return Object.entries(state.listDeletes).filter(([, pending]) => !pending.sent).map(([id, pending]) => {
        pending.sent = true;
        const request = makeId();
        return {t: 'list', op: 'delete', id, updated_ms: pending.updated_ms, ...(request ? {request_id: request} : {})};
    });
}

/** The hub deleted a list (its tasks' deletes follow, each its own message): gone here too, and settled. */
export function heardListDelete(state, id) {
    delete state.listDeletes[id];
    return dropList(state, id);
}

/** The hub refused a list's delete: the list and its tasks back as they were; its name, or null if none waited. */
export function heardListRefused(state, id) {
    const pending = state.listDeletes[id];
    if (!pending)
        return null;
    delete state.listDeletes[id];
    if (!state.lists.some(list => list.id === id))
        heardList(state, pending.list);
    for (const task of pending.tasks ?? [])
        state.tasks[task.id] ??= task;
    return pending.list?.name ?? '';
}

/**
 * The lists deleted here, after a welcome (heardWelcome): one the hub no longer has is settled; one it still has after
 * hearing the delete, or on a hub that cannot delete lists, is back (its name returned); the rest stay hidden, their
 * tasks with them, to be sent.
 */
export function settleListDeletes(state) {
    const back = [];
    for (const [id, pending] of Object.entries(state.listDeletes)) {
        if (!state.lists.some(list => list.id === id)) {
            delete state.listDeletes[id];
        } else if (pending.sent || state.caps?.list_delete !== true) {
            delete state.listDeletes[id];
            back.push(pending.list?.name ?? '');
        } else {
            dropList(state, id);
        }
    }
    return back;
}

/** The views Tasks may open on, as `tasks-opens-on` names them, with the page's own keys. */
const OPENING_VIEWS = new Map([['myday', 'myday'], ['next7', 'week'], ['all', 'all']]);

/** The view Tasks opens on for `choice` (`tasks-opens-on`): My day for one it does not know. */
export function openingView(choice) {
    return OPENING_VIEWS.get(choice) ?? 'myday';
}

// Board columns (ondaero-hub docs/protocol.md, board columns): a list's columns in order, each task in one of them.

export const MAX_COLUMNS = 12;
export const MAX_COLUMN = 40;
const MAX_COLUMN_ID = 64;

/** Whether the hub keeps board columns, as its last welcome said: only then are columns shown and sent. */
export function boardColumns(state) {
    return state.caps?.board_columns === true;
}

/** A list's columns as the hub says them, [{id, name}] in order: odd ones left out, a repeated id once. */
export function columnsOf(list) {
    const seen = new Set();
    const columns = [];
    for (const column of Array.isArray(list?.columns) ? list.columns : []) {
        const id = typeof column?.id === 'string' ? column.id : '';
        const name = typeof column?.name === 'string' ? column.name.trim().slice(0, MAX_COLUMN) : '';
        if (!id || id.length > MAX_COLUMN_ID || !name || seen.has(id))
            continue;
        seen.add(id);
        columns.push({id, name});
    }
    return columns;
}

/** `columnId` when it is one of the list's columns, else null. */
export function validColumn(list, columnId) {
    return columnsOf(list).some(column => column.id === columnId) ? columnId : null;
}

/** The column a task shows in: its own when the list has it, else the first; null when the list has none. */
export function columnOfTask(list, task) {
    const columns = columnsOf(list);
    return columns.find(column => column.id === task?.column_id)?.id ?? columns[0]?.id ?? null;
}

/**
 * The list's `tasks` under its columns, [[column, tasks]] in the columns' order (a task with none or an unknown one in
 * the first); empty when the list has no columns or the hub keeps none.
 */
export function byColumn(state, list, tasks) {
    if (!boardColumns(state))
        return [];
    const groups = columnsOf(list).map(column => [column, []]);
    for (const task of tasks) {
        const id = columnOfTask(list, task);
        groups.find(([column]) => column.id === id)?.[1].push(task);
    }
    return groups;
}

/** Whether this person may change the list's columns: an owner or an editor, on a hub that keeps them. */
export function canChangeColumns(state, list) {
    return boardColumns(state) && Boolean(list) &&
        ['owner', 'editor'].includes(state.spaces.find(space => space.id === list.space_id)?.role);
}

const columnName = typed => (typed ?? '').trim().slice(0, MAX_COLUMN);

/** The columns with one more at the end (`makeId`), unless its name is empty or they are full. */
export function withColumn(columns, typed, makeId) {
    const name = columnName(typed);
    if (!name || columns.length >= MAX_COLUMNS)
        return columns;
    return [...columns, {id: makeId(), name}];
}

/** The columns with one renamed, unless the name is empty or the same. */
export function renamedColumn(columns, id, typed) {
    const name = columnName(typed);
    if (!name || !columns.some(column => column.id === id && column.name !== name))
        return columns;
    return columns.map(column => column.id === id ? {...column, name} : column);
}

/** The column a deleted one's tasks go to: the first other one; null when there is none (no delete offered then). */
export function columnAfterDelete(columns, id) {
    return columns.find(column => column.id !== id) ?? null;
}

/** Whether a column can be deleted: there is another for its tasks to go to. */
export function canDeleteColumn(columns, id) {
    return columns.length >= 2 && columns.some(column => column.id === id);
}

/**
 * A column of the list deleted here: the columns left (to send whole in a list put), and its tasks (those shown in it,
 * with none or an unknown one too when it is the first) moved at once to the first other column, as the hub moves
 * them; the hub's task puts settle them. Null when it cannot go.
 */
export function deleteColumnHere(state, listId, id) {
    const list = state.lists.find(l => l.id === listId);
    const columns = columnsOf(list);
    if (!canDeleteColumn(columns, id))
        return null;
    const to = columnAfterDelete(columns, id);
    const fallback = state.lists.find(l => l.default)?.id;
    const moved = [];
    for (const task of Object.values(state.tasks)) {
        // One with none stays so: it shows in the first column, which is `to` once this one is gone.
        if ((task.list_id ?? fallback) === listId && task.column_id && columnOfTask(list, task) === id) {
            task.column_id = to.id;
            moved.push(task.id);
        }
    }
    const left = columns.filter(column => column.id !== id);
    list.columns = left;
    return {columns: left, moved, to};
}
