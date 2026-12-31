// SPDX-License-Identifier: GPL-3.0-or-later

// The Tasks window's own line to the hub (ondaero-hub docs/protocol.md): a second socket with this computer's device
// token, beside the island's (the hub keeps every socket of a device). It sends no hello, so the commands this
// computer runs stay the island's to say. What it knows is kept in ~/.config/isle, a file for each hub
// (HubLink.taskCacheFile), with the changes the hub has not confirmed: the window opens with them offline and sends
// them once the hub is reached. Files go over HTTP with the same token. Settings' process only: nothing of GNOME
// Shell's.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import * as HubLink from './hubLink.js';
import * as Rules from './taskRules.js';

const RETRY_SECONDS = 5;

/** A UUID, as the hub's ids are. */
export function newId() {
    return GLib.uuid_string_random();
}

export class TasksLink {
    /** `onChange(what)`: told after anything changes ('state', 'status', 'comments:<task>'). */
    constructor(onChange) {
        this._onChange = onChange;
        const hub = HubLink.loadHub();
        this._local = !hub;
        this._cache = HubLink.taskCacheFile(hub);
        this.state = this._loadState();
        this.state.online = false;
        // This connection's plan_list asked (its request id), whether it was answered, and the plan_set on the way
        // (request id: [task, day]). The choices themselves wait in state.planPending, kept with the tasks.
        this._planGet = null;
        this._planReady = false;
        this._planWrites = new Map();
        // The list deletes on the way: request id: list.
        this._listWrites = new Map();
        // Questions waiting for the hub's word (a profile change, a person invite): request id: {resolve, source}.
        this._asks = new Map();
        // Moving the tasks made before joining, asked for before the hub was reached: told how many went.
        this._moveWanted = null;
        /** 'none' (not joined), 'connecting', 'online', 'removed'. */
        this.status = 'connecting';
        // One of each kind (a self-hosted hub's pinned, a cloud hub's checked by the system), made when needed.
        this._session = new HubLink.Sessions(10);
        this._files = new HubLink.Sessions(600);
        this._connection = null;
        this._next = 0;
        this._retry = 0;
        this._saveSource = 0;
        this._release = 0;
        /** The address (an origin) the line is up on: files go there too. */
        this._reached = null;
        this._hub = null;
        // After the window has its page: the first word on the hub goes to someone listening.
        this._first = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._first = 0;
            this._connect();
            return GLib.SOURCE_REMOVE;
        });
    }

    _loadState() {
        let json = null;
        try {
            json = JSON.parse(HubLink.readConfig(this._cache) || 'null');
        } catch {}
        return this._local ? Rules.localState(json) : Rules.stateOf(json);
    }

    get local() {
        return this._local;
    }

    _localTasks() {
        let json = null;
        try {
            json = JSON.parse(HubLink.readConfig(HubLink.taskCacheFile(null)) || 'null');
        } catch {}
        return Object.values(Rules.stateOf(json).tasks);
    }

    /** The tasks made before joining, open first, then by title; none when not joined. */
    localTaskList() {
        if (this.local)
            return [];
        return this._localTasks().sort((a, b) => Number(a.done) - Number(b.done) ||
            String(a.title).localeCompare(String(b.title)));
    }

    /** How many tasks made before joining (this computer only) wait to be moved to the hub; 0 when not joined. */
    localLeft() {
        return this.local ? 0 : this._localTasks().length;
    }

    /**
     * The tasks made before joining, moved to the hub (asked for: nothing goes by itself) into its default writable
     * list, and gone from this computer's own list. How many went; 0 when none can (not joined, or no writable list).
     */
    moveLocal() {
        if (this.local)
            return 0;
        const tasks = this._localTasks();
        const into = Rules.newTaskForView(this.state, 'all', null, 'moved', '', () => '');
        if (!tasks.length || !into)
            return 0;
        const personal = Rules.personalPlans(this.state);
        for (const task of tasks) {
            const moved = {...task, list_id: into.list_id, assignee_ids: [], attachments: [],
                plan_day: personal ? null : task.plan_day};
            this._send(Rules.changeHere(this.state, moved, this.now()));
            if (personal && task.plan_day)
                Rules.planHere(this.state, task.id, task.plan_day);
        }
        // Gone from here only once what waits for the hub is on the disk; moved again they keep their ids.
        if (this._saveNow())
            HubLink.writeConfig(HubLink.taskCacheFile(null), '');
        console.log(`Ondaero tasks: moved ${tasks.length} local tasks to the hub`);
        this._sendPlans();
        this._changed('state');
        return tasks.length;
    }

    /**
     * moveLocal() as soon as the hub is reached and has said what it has (at once when it is); `then(count)` is told.
     * Asked right after joining, while this window's line is still on its way.
     */
    moveLocalSoon(then) {
        if (this.online && this.state.lists.length) {
            then?.(this.moveLocal());
            return;
        }
        this._moveWanted = then ?? (() => {});
        this.connectNow();
    }

    /** Reaches for the hub now rather than at the next try (just joined, or left). */
    connectNow() {
        // Only between tries: one on its way (or the first, still to come) is left to finish.
        if (this._destroyed || this._connection || !this._retry)
            return;
        GLib.source_remove(this._retry);
        this._retry = 0;
        this._connect();
    }

    /** Who this device's person is, as the hub said: {person_id, name, email?}, or null. */
    get me() {
        return this.local ? null : this.state.me;
    }

    /**
     * `message` sent with a new request_id, and the hub's answer (the `profile_result` or `team_result` with that id):
     * {ok, error?, result?}. {ok: false, error: 'offline'} when the hub is not reached; 'timeout' after 15 s (an older
     * hub drops what it does not know).
     */
    ask(message) {
        if (!this.online)
            return Promise.resolve({ok: false, error: 'offline'});
        const id = message.request_id || newId();
        return new Promise(resolve => {
            const source = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 15, () => {
                this._asks.delete(id);
                resolve({ok: false, error: 'timeout'});
                return GLib.SOURCE_REMOVE;
            });
            this._asks.set(id, {resolve, source});
            if (!this._send({...message, request_id: id})) {
                GLib.source_remove(source);
                this._asks.delete(id);
                resolve({ok: false, error: 'offline'});
            }
        });
    }

    _answered(message) {
        const waiting = this._asks.get(message.request_id);
        if (!waiting)
            return false;
        this._asks.delete(message.request_id);
        GLib.source_remove(waiting.source);
        waiting.resolve(message);
        return true;
    }

    _dropAsks() {
        for (const {resolve, source} of this._asks.values()) {
            GLib.source_remove(source);
            resolve({ok: false, error: 'offline'});
        }
        this._asks.clear();
    }

    destroy() {
        this._destroyed = true;
        this._dropAsks();
        for (const source of [this._first, this._retry, this._saveSource, this._release]) {
            if (source)
                GLib.source_remove(source);
        }
        this._saveNow();
        this._cancellable?.cancel();
        this._connection?.close(Soup.WebsocketCloseCode.GOING_AWAY, null);
        this._connection = null;
        this._session.abort();
    }

    get online() {
        return this.status === 'online';
    }

    now() {
        return Date.now() + (this.state.offset ?? 0);
    }

    // What the window asks

    /** A task changed or made here (every field it has; the hub merges). */
    put(task) {
        const change = Rules.changeHere(this.state, task, this.now());
        let how = 'kept here';
        if (this.local)
            delete this.state.unsent[task.id];
        else
            how = this._send(change) ? 'sent' : 'queued';
        console.log(`Ondaero tasks: put ${String(task.id).slice(0, 8)} ${how} (${this.status})`);
        this._changed('state');
    }

    /**
     * A task put in My day (`day`) or taken out (null) for this person alone, when the hub keeps a plan for each;
     * false when it does not (the task's own plan_day is My day there). Kept here until the hub confirms it, sent
     * once it has the task and its plan is read.
     */
    plan(id, day) {
        if (!Rules.personalPlans(this.state))
            return false;
        Rules.planHere(this.state, id, day);
        this._sendPlans();
        this._changed('state');
        return true;
    }

    _sendPlans() {
        if (!this._planReady || !this.online)
            return;
        const sending = new Set([...this._planWrites.values()].map(([id]) => id));
        for (const [id, message] of Rules.planMessages(this.state, newId, sending)) {
            this._planWrites.set(message.request_id, [id, message.day]);
            this._send(message);
        }
    }

    delete(id) {
        const change = Rules.deleteHere(this.state, id, this.now());
        if (this.local)
            delete this.state.unsent[id];
        else
            this._send(change);
        this._changed('state');
    }

    _sendListDeletes() {
        if (!this.online)
            return;
        for (const out of Rules.listDeleteMessages(this.state, newId)) {
            this._listWrites.set(out.request_id, out.id);
            this._send(out);
        }
    }

    /** A list made (no id) or renamed; online only, the hub's word comes back as a list put. */
    putList({id = newId(), name, spaceId = null}) {
        if (!this.online && !this.local)
            return false;
        const old = this.state.lists.find(l => l.id === id);
        const list = {id, name, updated_ms: this.now(), ...(spaceId && !old ? {space_id: spaceId} : {})};
        if (!this.local)
            this._send({t: 'list', op: 'put', list});
        Rules.heardList(this.state, {position: old?.position ?? 1e9, default: false,
            space_id: old?.space_id ?? spaceId ?? this.state.lists.find(l => l.default)?.space_id, ...old, ...list});
        this._changed('state');
        return true;
    }

    /**
     * A list's columns changed (added, renamed, deleted): the whole array in a list put, on a hub that keeps them and
     * while it is reached; the hub's word comes back as a list put. Whether it went.
     */
    putColumns(listId, columns) {
        const old = this.state.lists.find(l => l.id === listId);
        if (!this.online || !old || !Rules.boardColumns(this.state))
            return false;
        const list = {id: listId, name: old.name, columns, updated_ms: this.now()};
        this._send({t: 'list', op: 'put', list});
        Rules.heardList(this.state, {...old, ...list});
        console.log(`Ondaero tasks: list ${String(listId).slice(0, 8)} has ${columns.length} columns`);
        this._changed('state');
        return true;
    }

    /**
     * A column deleted: its tasks moved here at once to the first other column (the hub moves them too and sends
     * their puts), the columns left sent. How many tasks moved, or null when it did not go.
     */
    deleteColumn(listId, columnId) {
        if (!this.online || !Rules.canChangeColumns(this.state, this.state.lists.find(l => l.id === listId)))
            return null;
        const done = Rules.deleteColumnHere(this.state, listId, columnId);
        if (!done)
            return null;
        this.putColumns(listId, done.columns);
        return done.moved.length;
    }

    /**
     * A list deleted with its tasks: gone here at once. On a hub it waits (offline too) until the hub says it is gone,
     * and comes back if the hub refuses ('list-kept'); this computer's own lists simply go.
     */
    deleteList(id) {
        if (this.local) {
            Rules.dropList(this.state, id);
        } else {
            if (!Rules.deleteListHere(this.state, id, this.now()))
                return false;
            if (this.online) {
                this._sendListDeletes();
            }
        }
        console.log(`Ondaero tasks: list ${String(id).slice(0, 8)} deleted (${this.status})`);
        this._changed('state');
        return true;
    }

    /** The thread of a task, asked of the hub (its answer comes as 'comments:<task>'). */
    askComments(taskId) {
        this._send({t: 'comments', task_id: taskId});
    }

    comment(taskId, text) {
        const now = this.now();
        this._send({t: 'comment', op: 'put', comment: {id: newId(), task_id: taskId, text, created_ms: now,
            updated_ms: now}});
    }

    uncomment(id) {
        this._send({t: 'comment', op: 'delete', id});
    }

    /** The file at `file` (a Gio.File) put on task `taskId`: null when it went, else what went wrong. */
    async attach(taskId, file) {
        const base = this._base();
        if (!base)
            return 'offline';
        let bytes, mime;
        try {
            [bytes] = await new Promise((resolve, reject) => {
                file.load_bytes_async(null, (_f, result) => {
                    try {
                        resolve(file.load_bytes_finish(result));
                    } catch (e) {
                        reject(e);
                    }
                });
            });
            const info = file.query_info('standard::content-type', Gio.FileQueryInfoFlags.NONE, null);
            mime = Gio.content_type_get_mime_type(info.get_content_type() ?? '') ?? 'application/octet-stream';
        } catch {
            return 'unreadable';
        }
        const name = encodeURIComponent(file.get_basename() ?? 'file');
        const message = this._message('POST', `${base}/v1/tasks/${encodeURIComponent(taskId)}/attachments?name=${name}`);
        message.set_request_body_from_bytes(mime, bytes);
        const answer = await this._ask(message);
        if (answer.status === 201 && answer.json?.id) {
            const task = this.state.tasks[taskId];
            if (task && !task.attachments.some(a => a.id === answer.json.id)) {
                task.attachments = [...task.attachments, Rules.taskOf({id: taskId, attachments: [answer.json]})
                    .attachments[0]];
                this._changed('state');
            }
            return null;
        }
        return {403: 'viewer', 404: 'gone', 413: 'too big'}[answer.status] ?? 'not reached';
    }

    /** The file removed from its task; whether the hub said so. */
    async detach(taskId, fileId) {
        const base = this._base();
        if (!base)
            return false;
        const answer = await this._ask(this._message('DELETE', `${base}/v1/attachments/${encodeURIComponent(fileId)}`));
        if (answer.status < 200 || answer.status >= 300)
            return false;
        const task = this.state.tasks[taskId];
        if (task) {
            task.attachments = task.attachments.filter(a => a.id !== fileId);
            this._changed('state');
        }
        return true;
    }

    /** The file fetched into the cache and opened with its app; null when done, else what went wrong. */
    async open(file) {
        const base = this._base();
        if (!base)
            return 'offline';
        const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'ondaero', 'files', file.id.replace(/[^\w-]/g, '')]);
        const safe = (file.name || 'file').replace(/[/\\]/g, '_').replace(/^\.+/, '_');
        const path = GLib.build_filenamev([dir, safe]);
        const answer = await this._ask(this._message('GET', `${base}/v1/attachments/${encodeURIComponent(file.id)}`),
            true);
        if (answer.status !== 200 || !answer.bytes)
            return 'not reached';
        try {
            GLib.mkdir_with_parents(dir, 0o700);
            GLib.file_set_contents(path, answer.bytes.toArray());
            Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(path).get_uri(), null);
        } catch {
            return 'no app';
        }
        return null;
    }

    // The line

    _base() {
        if (!this.online || !this._reached || !this._hub)
            return null;
        return this._reached;
    }

    _message(method, url) {
        const message = HubLink.guard(Soup.Message.new(method, url), this._hub);
        message.get_request_headers().append('Authorization', `Bearer ${HubLink.token()}`);
        return message;
    }

    _ask(message, raw = false) {
        return new Promise(resolve => {
            this._files.for(this._hub).send_and_read_async(message, GLib.PRIORITY_DEFAULT, null, (session, result) => {
                let bytes;
                try {
                    bytes = session.send_and_read_finish(result);
                } catch {
                    resolve({status: 0});
                    return;
                }
                if (!HubLink.guarded(message, this._hub)) {
                    resolve({status: 0});
                    return;
                }
                let json = null;
                if (!raw) {
                    try {
                        json = JSON.parse(new TextDecoder().decode(bytes.toArray()));
                    } catch {}
                }
                resolve({status: message.get_status(), json, bytes});
            });
        });
    }

    _setStatus(status) {
        if (this.status === status)
            return;
        console.log(`Ondaero tasks: ${status}`);
        this.status = status;
        this.state.online = status === 'online';
        this._onChange?.('status');
    }

    _later() {
        if (this._destroyed || this._retry)
            return;
        this._retry = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, RETRY_SECONDS, () => {
            this._retry = 0;
            this._connect();
            return GLib.SOURCE_REMOVE;
        });
    }

    _connect() {
        const hub = HubLink.loadHub();
        const local = !hub;
        const cache = HubLink.taskCacheFile(hub);
        if (cache !== this._cache) {
            // Another hub, or none: what was kept went within a moment of each change (and a hub left is not
            // written again).
            if (this._saveSource) {
                GLib.source_remove(this._saveSource);
                this._saveSource = 0;
            }
            this._local = local;
            this._cache = cache;
            this.state = this._loadState();
        }
        if (local) {
            this._setStatus('local');
            this._later();
            return;
        }
        const token = HubLink.token();
        if (!HubLink.hubJoined(hub) || !token) {
            // Joined through Settings → Devices; until then (or while the island moves over) nothing to reach.
            this._setStatus('none');
            this._later();
            return;
        }
        this._hub = hub;
        if (this.status !== 'online')
            this._setStatus('connecting');
        const bases = HubLink.hubBases(hub);
        const {base} = bases[this._next++ % bases.length];
        const seen = {};
        const message = HubLink.guard(Soup.Message.new('GET', `${base}/v1/ws`), hub, seen);
        message.get_request_headers().append('Authorization', `Bearer ${token}`);
        this._cancellable = new Gio.Cancellable();
        this._session.for(hub).websocket_connect_async(message, null, null, GLib.PRIORITY_DEFAULT, this._cancellable,
            (session, result) => {
                if (this._destroyed)
                    return;
                let connection;
                try {
                    connection = session.websocket_connect_finish(result);
                } catch {
                    this._setStatus(message.get_status() === 401 ? 'removed' : 'connecting');
                    this._later();
                    return;
                }
                if (!HubLink.guarded(message, hub, seen)) {
                    connection.close(Soup.WebsocketCloseCode.POLICY_VIOLATION, null);
                    this._later();
                    return;
                }
                this._reached = base;
                this._opened(connection);
            });
    }

    _opened(connection) {
        this._connection = connection;
        connection.max_incoming_payload_size = 16 * 1024 * 1024;
        connection.connect('message', (_c, type, bytes) => {
            if (type !== Soup.WebsocketDataType.TEXT)
                return;
            try {
                this._received(JSON.parse(new TextDecoder().decode(bytes.toArray())));
            } catch (e) {
                console.warn(`Ondaero tasks: ${e.message}`);
            }
        });
        connection.connect('closed', () => {
            if (this._connection !== connection)
                return;
            this._connection = null;
            this._planGet = null;
            this._planReady = false;
            this._planWrites.clear();
            this._dropAsks();
            this._setStatus('connecting');
            this._later();
        });
    }

    _send(message) {
        // Offline, a task's change waits in `unsent` (sent again with the next welcome); the rest needs the line.
        if (!this._connection || !this.online)
            return false;
        try {
            this._connection.send_text(JSON.stringify(message));
            return true;
        } catch (e) {
            console.warn(`Ondaero tasks: send: ${e.message}`);
            return false;
        }
    }

    /** Draws the tasks again when an agent's time on one is over: the hub says nothing then. */
    _awaitRelease() {
        if (this._release)
            GLib.source_remove(this._release);
        this._release = 0;
        const now = Date.now() + (this.state.offset ?? 0);
        const next = Rules.nextRelease(this.state, now);
        if (next === null)
            return;
        this._release = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, Math.ceil((next - now) / 1000) + 1, () => {
            this._release = 0;
            this._awaitRelease();
            this._onChange?.('state');
            return GLib.SOURCE_REMOVE;
        });
    }

    _received(message) {
        const state = this.state;
        switch (message.t) {
        case 'welcome':
            state.offset = (message.server_ms ?? Date.now()) - Date.now();
            Rules.heardWelcome(state, message);
            Rules.heardHolders(state, message.task_work);
            this._awaitRelease();
            this._planGet = null;
            this._planReady = false;
            this._planWrites.clear();
            this._setStatus('online');
            // Only a hub that says it keeps personal plans is asked: an older one drops `team` unanswered.
            if (Rules.personalPlans(state)) {
                this._planGet = newId();
                this._send({t: 'team', op: 'plan_list', request_id: this._planGet});
            }
            for (const out of Rules.unsentMessages(state))
                this._send(out);
            // Lists deleted here: sent now, or back if this hub kept them (or cannot delete lists).
            if (Rules.settleListDeletes(state).length)
                this._onChange?.('list-kept:');
            this._listWrites.clear();
            this._sendListDeletes();
            if (this._moveWanted) {
                const then = this._moveWanted;
                this._moveWanted = null;
                then(this.moveLocal());
            }
            break;
        case 'me':
            // This person's name or e-mail changed (here or on another of their devices).
            state.me = {...state.me ?? {}, person_id: message.person_id ?? state.me?.person_id,
                name: message.name ?? state.me?.name ?? '', email: message.email ?? null};
            break;
        case 'profile_result':
            // The person as the hub now has them (the `me` to every device follows too).
            if (message.ok && message.me && typeof message.me === 'object')
                state.me = {...state.me ?? {}, ...message.me};
            this._answered(message);
            break;
        case 'team_result':
            if (this._answered(message))
                return;
            if (message.request_id === this._planGet && message.op === 'plan_list') {
                this._planGet = null;
                if (message.ok && Array.isArray(message.result)) {
                    Rules.heardPlanList(state, message.result);
                    this._planReady = true;
                    this._sendPlans();
                }
            } else if (message.op === 'plan_set' && this._planWrites.has(message.request_id)) {
                const [id, day] = this._planWrites.get(message.request_id);
                this._planWrites.delete(message.request_id);
                Rules.heardPlanSet(state, id, day, Boolean(message.ok));
                if (!message.ok)
                    this._onChange?.('planning-failed');
            } else {
                return;
            }
            break;
        case 'team_navigation_changed':
            Rules.heardNavigation(state, message);
            break;
        case 'team_plan_changed':
            if (state.personalPlan && state.tasks[message.task_id])
                state.personalPlan[message.task_id] = message.day;
            break;
        case 'task':
            if (message.op === 'delete')
                Rules.heardDelete(state, message.id, message.updated_ms ?? 0);
            else if (message.task?.id) {
                Rules.heardPut(state, message.task);
                // A task made here and put in My day: its plan goes once the hub has it.
                this._sendPlans();
            }
            break;
        case 'list':
            if (message.op === 'put' && message.list?.id) {
                Rules.heardList(state, message.list);
            } else if (message.op === 'delete' && message.id) {
                Rules.heardListDelete(state, message.id);
            }
            break;
        case 'list_result': {
            // The answer to a list delete sent from here: a refusal gives the list and its tasks back (the hub sends
            // them again too), and says why.
            const id = this._listWrites.get(message.request_id);
            if (!id)
                return;
            this._listWrites.delete(message.request_id);
            if (message.ok)
                Rules.heardListDelete(state, id);
            else if (Rules.heardListRefused(state, id) !== null)
                this._onChange?.(`list-kept:${message.error ?? ''}`);
            break;
        }
        case 'space':
            if (message.op === 'put' && message.space?.id)
                Rules.heardSpace(state, message.space);
            break;
        case 'member':
            if (message.op === 'put' && message.member)
                Rules.heardMember(state, message.member);
            else if (message.op === 'delete')
                Rules.heardLeave(state, message.space_id, message.person_id);
            break;
        case 'comment':
            if (message.op === 'put' && message.comment?.task_id)
                Rules.heardComment(state, message.comment);
            else if (message.op === 'delete')
                Rules.heardUncomment(state, message.id, message.task_id);
            this._onChange?.(`comments:${message.comment?.task_id ?? message.task_id ?? ''}`);
            return;
        case 'task_work':
            Rules.heardHolder(state, message);
            this._awaitRelease();
            break;
        case 'comments':
            if (message.task_id) {
                state.comments[message.task_id] = (message.items ?? []).slice()
                    .sort((a, b) => a.created_ms - b.created_ms);
                this._onChange?.(`comments:${message.task_id}`);
            }
            return;
        default:
            return;
        }
        Rules.evictPlans(state);
        this._changed('state');
    }

    _changed(what) {
        if (!this._saveSource) {
            this._saveSource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
                this._saveSource = 0;
                this._saveNow();
                return GLib.SOURCE_REMOVE;
            });
        }
        this._onChange?.(what);
    }

    _saveNow() {
        // The hub left (its file taken away with it) or changed since: this state is no longer kept anywhere.
        if (HubLink.taskCacheFile(HubLink.loadHub()) !== this._cache)
            return false;
        const {comments: _thread, holders: _h, marks: _m, online: _o, ...kept} = this.state;
        return HubLink.writeConfig(this._cache, JSON.stringify(kept));
    }
}
