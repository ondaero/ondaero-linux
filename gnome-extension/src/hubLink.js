// SPDX-License-Identifier: GPL-3.0-or-later

// Ondaero Hub, protocol 2 (docs/protocol.md in ondaero-hub). Two kinds of hub, two transports: a self-hosted hub makes
// its own TLS certificate and this computer pins its SHA-256 rather than asking a certificate authority; Ondaero's
// cloud (and any cloud hub) has a public certificate, checked against the system's roots and the hub's name, on port
// 443 (cloudRules.js). Here: which hub this computer is with (hub.json), its requests over either, finding a hub on
// the network, setting a new one up, joining one with a code (another device's, an invite's or one sent by e-mail),
// signing in to a cloud account with an e-mailed code, inviting another device, answering one that asks, and taking
// one off. Shared by the island (sync.js) and Settings (prefs.js): nothing of GNOME Shell's.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {parseHubEndpoint} from './hubEndpoint.js';
import {approvalBody, hubInfo, normal, setupOutcome} from './onboardingRules.js';
import {CLOUD_PROBLEMS, accountDeleteOutcome, bindingOf, cloudInfo, cloudRecord, emailChangeOutcome, emailCodeOutcome,
    hubBases, hubCacheKey, hubJoined, isCloud, isLoopback, normalHub, parseCloudUrl, proofBinding, signinBody,
    signinOutcome} from './cloudRules.js';

export {hubBases, hubJoined, isCloud} from './cloudRules.js';

export {normal, shown} from './onboardingRules.js';

export const CONFIG_DIR = GLib.build_filenamev([GLib.get_user_config_dir(), 'isle']);
export const TLS_PORT = 47801;
export const DISCOVERY_PORT = 47802;

export function readConfig(name) {
    try {
        const [ok, bytes] = GLib.file_get_contents(GLib.build_filenamev([CONFIG_DIR, name]));
        return ok ? new TextDecoder().decode(bytes) : '';
    } catch {
        return '';
    }
}

/** Whether `text` was saved. */
export function writeConfig(name, text) {
    try {
        GLib.mkdir_with_parents(CONFIG_DIR, 0o700);
        // Tokens among them: for this user's eyes only.
        GLib.file_set_contents_full(GLib.build_filenamev([CONFIG_DIR, name]), new TextEncoder().encode(text),
            GLib.FileSetContentsFlags.CONSISTENT, 0o600);
        return true;
    } catch (e) {
        console.warn(`Ondaero: ${name} not saved: ${e.message}`);
        return false;
    }
}

function removeConfig(name) {
    GLib.unlink(GLib.build_filenamev([CONFIG_DIR, name]));
}

/** "http://10.0.0.5:47800/x", "[fd00::1]:80", "hub.lan" → the host alone. */
export function hostOf(line) {
    let rest = (line ?? '').trim().replace(/^[a-z]+:\/\//i, '').split(/[/?]/)[0];
    if (!rest)
        return '';
    if (rest.startsWith('['))
        return rest.slice(1).split(']')[0];
    if ((rest.match(/:/g) ?? []).length === 1)
        rest = rest.split(':')[0];
    return rest;
}

/** A host as a URL has it (an IPv6 address in brackets). */
export function urlHost(host) {
    return host.includes(':') ? `[${host}]` : host;
}

/**
 * The hub this computer is with: a self-hosted one {kind: 'selfhost', hosts, port, fingerprint, name, role} or a cloud
 * one {kind: 'cloud', url, name, role, email, personId} (cloudRules.normalHub). Moving from the first version, the
 * hosts of hub.txt with no pin yet. Null with neither.
 */
export function loadHub() {
    try {
        const hub = normalHub(JSON.parse(readConfig('hub.json')), TLS_PORT);
        if (hub)
            return hub;
    } catch {}
    const hosts = [...new Set(readConfig('hub.txt').split('\n')
        .filter(line => line.trim() && !line.trim().startsWith('#'))
        .map(hostOf)
        .filter(Boolean))];
    return hosts.length > 0 ? {kind: 'selfhost', hosts, port: TLS_PORT, fingerprint: '', name: '', role: ''} : null;
}

/**
 * Kept in hub.json. The first version's hub.txt stays: the phone's notifications and calls still come by its line
 * (phoneHub.js) until they move to protocol 2.
 */
export function saveHub(hub) {
    writeConfig('hub.json', JSON.stringify(hub, null, 2));
}

/** How many tasks this computer keeps without a hub (tasks-local.json): made before joining, or kept here. */
export function localTasksKept() {
    try {
        const tasks = JSON.parse(readConfig(taskCacheFile(null)) || 'null')?.tasks;
        return tasks && typeof tasks === 'object' ? Object.keys(tasks).length : 0;
    } catch {
        return 0;
    }
}

/**
 * Hubs this computer was with, by fingerprint (a cloud account: by its address and account, cloudRules.hubCacheKey):
 * the name of their task cache ("" for tasks-cache.json).
 */
const TASK_CACHES = 'task-caches.json';

function taskCaches() {
    try {
        const known = JSON.parse(readConfig(TASK_CACHES) || '{}');
        return known && typeof known === 'object' && !Array.isArray(known) ? known : {};
    } catch {
        return {};
    }
}

/**
 * The file the Tasks window keeps `hub`'s tasks in (tasksLink.js): its own for each hub joined since there was more
 * than one, tasks-cache.json for one joined before, tasks-local.json with none.
 */
export function taskCacheFile(hub) {
    if (!hub)
        return 'tasks-local.json';
    return /^[a-f0-9-]{36}$/i.test(hub.taskCache ?? '') ? `tasks-${hub.taskCache}.json` : 'tasks-cache.json';
}

/** The task cache for the hub known by `key`: the one it had here (its changes not sent yet still go), else new. */
function taskCacheFor(key) {
    const old = loadHub();
    if (old && hubCacheKey(old) && hubCacheKey(old) === key)
        return old.taskCache ?? '';
    return taskCaches()[key] ?? GLib.uuid_string_random();
}

/**
 * Out of this computer: its token and its hub. It joins again with a new code. Leaving (`discardTasks`) takes the
 * hub's tasks kept here too; the hub removing this computer keeps them, for when it joins the same hub again.
 */
export function forgetHub({discardTasks = false} = {}) {
    const hub = loadHub();
    const key = hub ? hubCacheKey(hub) : '';
    if (key) {
        const caches = taskCaches();
        if (discardTasks) {
            removeConfig(taskCacheFile(hub));
            delete caches[key];
        } else {
            caches[key] = hub.taskCache ?? '';
        }
        writeConfig(TASK_CACHES, JSON.stringify(caches));
    }
    for (const name of ['hub.json', 'hub.txt', 'sync-token.txt', 'device-id.txt'])
        removeConfig(name);
}

export function token() {
    return readConfig('sync-token.txt').trim();
}

/** A session whose every certificate comes to `pin` (no certificate authority is asked: the hub has none). */
export function session(timeout = 10) {
    const made = new Soup.Session({timeout});
    made.set_tls_database(null);
    return made;
}

/**
 * A session for a cloud hub: GIO's default TLS database (the system's roots) and the host's name checked, as any
 * https client does. Nothing connects 'accept-certificate' on its messages, so a certificate that does not pass fails
 * the request.
 */
export function cloudSession(timeout = 10) {
    return new Soup.Session({timeout});
}

/** The session `hub`'s kind needs. */
export function sessionFor(hub, timeout = 10) {
    return isCloud(hub) ? cloudSession(timeout) : session(timeout);
}

/** A session of each kind, made when first needed (the island's and the Tasks window's lines keep one). */
export class Sessions {
    constructor(timeout = 10) {
        this._timeout = timeout;
        this._made = new Map();
    }

    for(hub) {
        const kind = isCloud(hub) ? 'cloud' : 'selfhost';
        if (!this._made.has(kind))
            this._made.set(kind, sessionFor(hub, this._timeout));
        return this._made.get(kind);
    }

    abort() {
        for (const made of this._made.values())
            made.abort();
    }
}

/** SHA-256 of a certificate's DER, as the hub names it. */
export function fingerprintOf(certificate) {
    const der = certificate.certificate;
    return GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, new GLib.Bytes(der));
}

/**
 * `message` goes through only to the hub whose fingerprint is `expected` (with none, only while joining or moving
 * over, any; `seen.fingerprint` says which it was).
 */
export function pin(message, expected, seen = {}) {
    message.connect('accept-certificate', (_message, certificate) => {
        seen.fingerprint = fingerprintOf(certificate);
        return !expected || seen.fingerprint === expected;
    });
    return message;
}

/**
 * Whether what answered `message` showed the certificate `expected` (and `seen.fingerprint`, which it was). Asked
 * again after the answer: a resumed TLS session skips 'accept-certificate'.
 */
export function pinned(message, expected, seen = {}) {
    const peer = message.get_tls_peer_certificate();
    if (!peer)
        return false;
    seen.fingerprint = fingerprintOf(peer);
    return !expected || seen.fingerprint === expected;
}

/**
 * `message` sent only to `hub`: a self-hosted one's pinned certificate (pin()); a cloud hub's checked by the session
 * itself (cloudSession(): nothing here may accept another).
 */
export function guard(message, hub, seen = {}) {
    return isCloud(hub) ? message : pin(message, hub?.fingerprint ?? '', seen);
}

/**
 * Whether what answered `message` was `hub`: its pinned certificate (pinned()), or for a cloud hub a certificate the
 * system trusts for its name (over plain http: only this computer, for testing).
 */
export function guarded(message, hub, seen = {}) {
    if (!isCloud(hub))
        return pinned(message, hub?.fingerprint ?? '', seen);
    const uri = message.get_uri();
    if (uri.get_scheme() !== 'https')
        return uri.get_scheme() === 'http' && isLoopback(uri.get_host());
    return Boolean(message.get_tls_peer_certificate()) && message.get_tls_peer_certificate_errors() === 0;
}

/** One request to the hub at `host`: {status, json, text} (json null if the body is not JSON). */
export function request(soup, host, port, expected, method, path, options = {}) {
    return requestTo(soup, {kind: 'selfhost', fingerprint: expected}, `https://${urlHost(host)}:${port}`, method, path,
        options);
}

/**
 * One request to `hub` at `base` (one of hubBases(hub), or a hub being signed in to), over its kind's transport:
 * {status, json, text}.
 */
export function requestTo(soup, hub, base, method, path, {auth = '', body = null, seen = {}, cancellable = null} = {}) {
    const message = guard(Soup.Message.new(method, `${base}${path}`), hub, seen);
    if (auth)
        message.get_request_headers().append('Authorization', `Bearer ${auth}`);
    if (body !== null) {
        message.set_request_body_from_bytes('application/json',
            new GLib.Bytes(new TextEncoder().encode(JSON.stringify(body))));
    }
    return new Promise(resolve => {
        soup.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable, (_soup, result) => {
            let bytes;
            try {
                bytes = soup.send_and_read_finish(result);
            } catch {
                resolve({status: 0, json: null, text: ''});
                return;
            }
            if (!guarded(message, hub, seen)) {
                resolve({status: 0, json: null, text: ''});
                return;
            }
            const text = new TextDecoder().decode(bytes.toArray());
            let json = null;
            try {
                json = JSON.parse(text);
            } catch {}
            resolve({status: message.get_status(), json, text: text.slice(0, 400)});
        });
    });
}

/**
 * What proves this computer holds the invite `code`, bound to the certificate it saw or, for a cloud hub, to the
 * address it reached (cloudRules.proofBinding): the code never travels.
 */
export function proof(code, binding) {
    return GLib.compute_hmac_for_string(GLib.ChecksumType.SHA256, new TextEncoder().encode(normal(code)),
        `ondaero-join:${binding}`, -1);
}

/**
 * Where to ask for hubs: 255.255.255.255 and each network's own broadcast address (with a VPN beside the Wi-Fi,
 * Linux sends the first out of one of them only).
 */
function broadcastAddresses() {
    const targets = new Set(['255.255.255.255']);
    try {
        const [ok, out] = GLib.spawn_command_line_sync('ip -o -4 addr show');
        if (ok) {
            for (const match of new TextDecoder().decode(out).matchAll(/ brd (\d+\.\d+\.\d+\.\d+)/g))
                targets.add(match[1]);
        }
    } catch {}
    return [...targets];
}

/** The hubs answering on this network within `waitMs`: [{host, name, port, fingerprint, setup}]. */
export function discover(waitMs = 2000) {
    return new Promise(resolve => {
        const found = new Map();
        let socket;
        try {
            socket = Gio.Socket.new(Gio.SocketFamily.IPV4, Gio.SocketType.DATAGRAM, Gio.SocketProtocol.UDP);
            socket.set_broadcast(true);
            socket.bind(Gio.InetSocketAddress.new_from_string('0.0.0.0', 0), false);
            socket.set_blocking(false);
            const ask = new TextEncoder().encode('ONDAERO?');
            for (const target of broadcastAddresses()) {
                try {
                    socket.send_to(Gio.InetSocketAddress.new_from_string(target, DISCOVERY_PORT), ask, null);
                } catch {}
            }
        } catch {
            resolve([]);
            return;
        }
        const until = GLib.get_monotonic_time() + waitMs * 1000;
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            for (;;) {
                let from, bytes;
                try {
                    [bytes, from] = socket.receive_bytes_from(2048, 0, null);
                } catch {
                    break;
                }
                try {
                    const said = JSON.parse(new TextDecoder().decode(bytes.toArray()));
                    const host = from.get_address().to_string();
                    if (said?.ondaero === 1 && said.fingerprint && !found.has(said.fingerprint))
                        found.set(said.fingerprint, {host, ...said});
                } catch {}
            }
            if (GLib.get_monotonic_time() < until)
                return GLib.SOURCE_CONTINUE;
            socket.close();
            resolve([...found.values()]);
            return GLib.SOURCE_REMOVE;
        });
    });
}

/** What went wrong getting onto a hub, in words for Settings: short, and what to do next. */
export const PROBLEMS = {
    notFound: 'No hub answered on this network. Enter its address instead',
    invalidAddress: 'Enter a host, host:port or https://host',
    notReached: 'The hub did not answer. Check the address and that the hub is running',
    otherCertificate: 'Something else answered at that address (a reverse proxy?). Use the hub\'s own address and port',
    otherHub: 'This link is for another hub. Choose that hub, or get a link for this one',
    wrongCode: 'That code is wrong or has expired. Get a new one and try again',
    tooManyTries: 'Too many wrong codes. Wait a few minutes and try again',
    denied: 'The other device said no. Ask whoever has it, then try again',
    expired: 'Nobody answered in time. Try again with a new code',
    alreadySetUp: 'This hub is already set up \u2014 sign in instead',
    emailTaken: 'Someone on this hub already has that e-mail',
    invalid: 'Check your name and e-mail',
    notOffered: 'This hub does not send codes by e-mail. Use a code from another device',
    // Signing in to a cloud account.
    ...CLOUD_PROBLEMS,
};

/**
 * What the hub at `host`:`port` says of itself ({host, port, fingerprint, name, setup, emailSignin}), over a line
 * whose certificate it names itself. With `expected` (a link's fingerprint), only that hub. Throws an Error whose
 * message is one of PROBLEMS' keys.
 */
export async function probe(host, port = TLS_PORT, expected = '', cancellable = null) {
    const seen = {};
    const info = await request(session(15), host, port, expected, 'GET', '/v1/info', {seen, cancellable});
    if (cancellable?.is_cancelled())
        throw new Error('cancelled');
    if (expected && seen.fingerprint && seen.fingerprint !== expected)
        throw new Error('otherHub');
    const fingerprint = seen.fingerprint;
    if (info.status !== 200 || !fingerprint || !info.json?.fingerprint)
        throw new Error('notReached');
    // An answer whose certificate is not the one the hub names: a proxy or another server in front of it.
    if (info.json.fingerprint !== fingerprint)
        throw new Error('otherCertificate');
    return {host, port, fingerprint, ...hubInfo(info.json)};
}

/** The first of `endpoints` ([{host, port}]) that answers, probed; throws the last problem. */
export async function probeAny(endpoints, expected = '', cancellable = null) {
    let last = 'notReached';
    for (const {host, port} of endpoints) {
        try {
            return await probe(host, port, expected, cancellable);
        } catch (e) {
            if (e.message === 'cancelled')
                throw e;
            if (e.message !== 'notReached')
                last = e.message;
        }
    }
    throw new Error(last);
}

/** An address as typed (host, host:port, https://host) probed; throws 'invalidAddress' when it is none. */
export function probeAddress(address, cancellable = null) {
    const endpoint = parseHubEndpoint(address, TLS_PORT);
    if (!endpoint)
        return Promise.reject(new Error('invalidAddress'));
    return probe(endpoint.host, endpoint.port, '', cancellable);
}

/** Where a probe (or hub.json) is asked: a cloud hub's address, else the host it answered at. */
function baseOf(hub) {
    return isCloud(hub) ? hub.url : `https://${urlHost(hub.host ?? hub.hosts?.[0] ?? '')}:${hub.port ?? TLS_PORT}`;
}

/**
 * This computer let in by `hub` (a probe): its token and the hub kept, as a join does (`answer`: the hub's approved
 * answer; `email`: a cloud account's, when known). The hub kept.
 */
function keep(hub, tokenText, answer = {}, email = '') {
    let kept;
    if (isCloud(hub)) {
        const record = cloudRecord(hub, answer, email);
        const taskCache = taskCacheFor(hubCacheKey(record));
        kept = {...record, ...taskCache ? {taskCache} : {}};
        if (answer?.device_id)
            writeConfig('device-id.txt', String(answer.device_id));
    } else {
        const taskCache = taskCacheFor(hub.fingerprint);
        kept = {kind: 'selfhost', hosts: [hub.host], port: hub.port, fingerprint: hub.fingerprint,
            name: answer?.server?.name || answer?.name || hub.name || 'Ondaero Hub',
            role: answer?.device?.role || answer?.role || 'member', ...taskCache ? {taskCache} : {}};
    }
    writeConfig('sync-token.txt', tokenText);
    saveHub(kept);
    return kept;
}

function wait(seconds) {
    return new Promise(resolve => {
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
}

/**
 * Waits for the yes to the join `joinId` on `hub` (GET /v1/joins/<id>, 25 s at a time, until `seconds` are up): the
 * hub kept once let in. Throws 'denied', 'expired' or 'cancelled'.
 */
async function awaitJoin(soup, hub, joinId, seconds, cancellable, email = '') {
    const base = baseOf(hub);
    const until = Date.now() + (seconds > 0 ? seconds : 300) * 1000;
    while (Date.now() < until && !cancellable?.is_cancelled()) {
        const answer = await requestTo(soup, hub, base, 'GET', `/v1/joins/${encodeURIComponent(joinId)}?wait=25`,
            {cancellable});
        if (cancellable?.is_cancelled())
            throw new Error('cancelled');
        if (answer.status === 200 && answer.json?.status === 'approved' && answer.json.token)
            return keep(hub, answer.json.token, answer.json, email);
        if (answer.status === 200 && answer.json?.status === 'denied')
            throw new Error('denied');
        if (answer.status === 404 || answer.status === 410)
            throw new Error('expired');
        if (answer.status !== 200)
            await wait(2);
    }
    throw new Error(cancellable?.is_cancelled() ? 'cancelled' : 'expired');
}

/**
 * This computer joins `hub` (a probe, or a cloud hub from a v=3 link) with `code`: another device's, an invite's, a
 * code by e-mail or an older hub's first code. `onCheck` is told the number to compare when someone must say yes.
 * Kept in hub.json and sync-token.txt once let in. Resolves to the hub, or throws an Error whose message is one of
 * PROBLEMS' keys.
 */
export async function joinHub(hub, code, onCheck, name = GLib.get_host_name(), cancellable = null) {
    const soup = sessionFor(hub, 40);
    const asked = await requestTo(soup, hub, baseOf(hub), 'POST', '/v1/join', {cancellable, body: {
        proof: proof(code, bindingOf(hub)), name, kind: 'gnome', platform: platform(), app_version: appVersion(),
    }});
    if (cancellable?.is_cancelled())
        throw new Error('cancelled');
    if (asked.status === 403)
        throw new Error('wrongCode');
    if (asked.status === 429)
        throw new Error('tooManyTries');
    if (asked.status !== 200 || !asked.json?.join)
        throw new Error(isCloud(hub) ? 'cloudNotReached' : 'notReached');
    if (asked.json.status !== 'approved')
        onCheck?.(asked.json.check ?? '');
    return awaitJoin(soup, hub, asked.json.join, asked.json.expires_in ?? 300, cancellable);
}

/**
 * A new hub set up from here (`hub`, a probe in setup) with its setup code: this computer its first device, the owner
 * named `ownerName`. An older hub, with no /v1/setup, is joined with the code instead (its first code lets in at
 * once). Resolves to the hub; throws a PROBLEMS key.
 */
export async function setupHub(hub, {code, hubName = '', ownerName, ownerEmail = ''}, name = GLib.get_host_name(),
    cancellable = null) {
    const answer = await request(session(30), hub.host, hub.port, hub.fingerprint, 'POST', '/v1/setup', {cancellable,
        body: {proof: proof(code, hub.fingerprint), ...hubName ? {hub_name: hubName} : {}, owner_name: ownerName,
            ...ownerEmail ? {owner_email: ownerEmail} : {}, name, kind: 'gnome', platform: platform(),
            app_version: appVersion()}});
    if (cancellable?.is_cancelled())
        throw new Error('cancelled');
    const outcome = setupOutcome(answer.status, answer.json);
    if (outcome === 'done') {
        return keep(hub, answer.json.token, {...answer.json, name: answer.json.server?.name || answer.json.name ||
            hubName, role: answer.json.device?.role || answer.json.role || 'owner'});
    }
    if (outcome === 'older')
        return joinHub(hub, code, null, name, cancellable);
    throw new Error(outcome);
}

// The language of Ondaero's words ('en', 'ru'), as Welcome sets it: the hub writes the account's e-mails in it.
let mailLanguage = 'en';

/** Ondaero's words are in Russian (`russian`) or not: the e-mails asked for from now on come in that language. */
export function setMailLanguage(russian) {
    mailLanguage = russian ? 'ru' : 'en';
}

/** A code asked for by e-mail (the hub answers the same whoever the address is); throws a PROBLEMS key. */
export async function emailCode(hub, email, cancellable = null) {
    const answer = await requestTo(sessionFor(hub, 15), hub, baseOf(hub), 'POST', '/v1/email-code',
        {cancellable, body: {email, lang: mailLanguage}});
    if (cancellable?.is_cancelled())
        throw new Error('cancelled');
    if (answer.status >= 200 && answer.status < 300)
        return;
    if (isCloud(hub))
        throw new Error(emailCodeOutcome(answer.status, answer.json));
    throw new Error({404: 'notOffered', 405: 'notOffered', 429: 'tooManyTries', 400: 'invalid', 422: 'invalid'}[
        answer.status] ?? 'notReached');
}

/**
 * The cloud hub at `address` (cloudRules.parseCloudUrl's, e.g. cloudOrigin().url) as the sign-in pages take it:
 * {kind: 'cloud', url, host, name, signup, binding, emailSignin}. Throws 'invalidAddress', 'cloudNotReached' (no
 * answer, or not over a certificate the system trusts) or 'notCloud' (a self-hosted hub answered).
 */
export async function probeCloud(address, cancellable = null) {
    const target = parseCloudUrl(address);
    if (!target)
        throw new Error('invalidAddress');
    const hub = {kind: 'cloud', url: target.url};
    const info = await requestTo(cloudSession(15), hub, target.url, 'GET', '/v1/info', {cancellable});
    if (cancellable?.is_cancelled())
        throw new Error('cancelled');
    if (info.status !== 200 || !info.json)
        throw new Error('cloudNotReached');
    const said = cloudInfo(info.json);
    if (!said)
        throw new Error('notCloud');
    return {...hub, host: target.host, name: said.name, signup: said.signup, binding: proofBinding(target, said.url),
        fingerprint: '', setup: false, emailSignin: true};
}

/**
 * Signs in to the cloud account of `email` (`hub`: probeCloud's) with the six-digit `code` it was sent: in at once (a
 * new account, or one with no device), or after one of the account's devices says yes (`onWaiting` is told
 * {check, expiresIn, recoverAfterMs}); with `recover`, a new code alone once the hub allows it. Kept in hub.json and
 * sync-token.txt once in. Resolves to the hub kept; throws a PROBLEMS key.
 */
export async function cloudSignIn(hub, {email, code, recover = false, personName = ''}, onWaiting = null,
    name = GLib.get_host_name(), cancellable = null) {
    const soup = cloudSession(40);
    let tz = '';
    try {
        tz = GLib.TimeZone.new_local().get_identifier() ?? '';
    } catch {}
    const said = await requestTo(soup, hub, hub.url, 'POST', '/v1/email-signin', {cancellable,
        body: signinBody({email, proof: proof(code, bindingOf(hub)), name, platform: platform(),
            appVersion: appVersion(), tz: /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+$/.test(tz) || tz === 'UTC' ? tz : '',
            personName, recover, lang: mailLanguage})});
    if (cancellable?.is_cancelled())
        throw new Error('cancelled');
    const outcome = signinOutcome(said.status, said.json);
    if (outcome.problem)
        throw new Error(outcome.problem);
    if (outcome.step === 'done')
        return keep(hub, said.json.token, said.json, email);
    onWaiting?.(outcome);
    return awaitJoin(soup, hub, outcome.join, outcome.expiresIn, cancellable, email);
}

/**
 * A cloud account's e-mail changed (docs/api.md, Changing the e-mail): `{email}` mails a code to the new address
 * ({pending: true}), then `{email_code}` (as typed) makes it the account's ({email}). Resolves to
 * cloudRules.emailChangeOutcome's answer.
 */
export async function changeEmail(fields) {
    const hub = loadHub();
    if (!isCloud(hub))
        return {problem: 'notSignedIn'};
    const said = await requestTo(cloudSession(20), hub, hub.url, 'PATCH', '/api/v1/me', {auth: token(), body: fields});
    const outcome = emailChangeOutcome(said.status, said.json);
    if (!outcome.problem && !outcome.pending && outcome.email && outcome.email !== hub.email)
        saveHub({...hub, email: outcome.email});
    return outcome;
}

/** Step one of deleting this cloud account: a code to its address. '' when sent, else a PROBLEMS key. */
export async function deleteAccountCode() {
    const hub = loadHub();
    if (!isCloud(hub))
        return 'notSignedIn';
    const said = await requestTo(cloudSession(20), hub, hub.url, 'POST', '/v1/account/delete-code',
        {auth: token(), body: {}});
    return accountDeleteOutcome(said.status, said.json);
}

/**
 * Step two: the account deleted with the code it was sent (its proof, bound as at sign-in), and this computer out
 * of it, the account's tasks kept here deleted too. '' when done, else a PROBLEMS key.
 */
export async function deleteAccount(code) {
    const hub = loadHub();
    if (!isCloud(hub))
        return 'notSignedIn';
    const said = await requestTo(cloudSession(20), hub, hub.url, 'POST', '/v1/account/delete',
        {auth: token(), body: {proof: proof(code, bindingOf(hub))}});
    const outcome = accountDeleteOutcome(said.status, said.json);
    if (!outcome)
        forgetHub({discardTasks: true});
    return outcome;
}

/** Each of the hub's addresses in turn until one answers: the first answer. `work(base)` asks one. */
async function atHub(hub, work) {
    for (const {base} of hubBases(hub)) {
        const answer = await work(base);
        if (answer.status !== 0)
            return answer;
    }
    return {status: 0, json: null, text: ''};
}

/** A fresh invite code (an owner's alone): {code, link, seconds}, or null. */
export async function invite(role = 'owner') {
    const hub = loadHub();
    if (!hubJoined(hub))
        return null;
    const soup = sessionFor(hub);
    let made = null;
    const answer = await atHub(hub, async base => {
        const said = await requestTo(soup, hub, base, 'POST', '/v1/invites', {auth: token(), body: {role}});
        if (said.status === 200 && said.json?.code) {
            // A cloud hub makes its own link (v=3, by its address); a self-hosted one's names the host reached.
            const host = hubBases(hub).find(known => known.base === base)?.host ?? '';
            const link = isCloud(hub) ? String(said.json.link ?? '')
                : `ondaero://join?v=2&c=${normal(said.json.code)}&fp=${hub.fingerprint}` +
                    `&a=${encodeURIComponent(host)}&p=${hub.port}&n=${encodeURIComponent(hub.name)}`;
            made = {code: said.json.code, link, seconds: said.json.expires_in ?? 600};
        }
        return said;
    });
    return answer.status === 200 ? made : null;
}

/** The hub's devices (a cloud account's: its own): [{id, name, kind, role, online, platform}], or null. */
export async function devices() {
    const hub = loadHub();
    if (!hubJoined(hub))
        return null;
    const soup = sessionFor(hub);
    const answer = await atHub(hub, base => requestTo(soup, hub, base, 'GET', '/v1/devices', {auth: token()}));
    return answer.status === 200 ? answer.json?.devices ?? [] : null;
}

/** The device `id` taken off the hub (this computer's own id: it leaves); whether the hub said so. */
export async function remove(id) {
    const hub = loadHub();
    if (!hubJoined(hub))
        return false;
    const soup = sessionFor(hub);
    const answer = await atHub(hub, base => requestTo(soup, hub, base, 'DELETE', `/v1/devices/${encodeURIComponent(id)}`,
        {auth: token()}));
    return answer.status === 200 || answer.status === 404;
}

/**
 * An owner says yes or no to a device that asks to join, and whose it is (`whose`: approvalBody's; on a cloud hub
 * always the account's own, so nothing is said of it). The hub's status: 200 done, 400 no such person, 404 or 410 no
 * longer waiting, 409 the account has all its devices, 0 not reached.
 */
export async function answerJoin(id, allow, whose = 'mine') {
    const hub = loadHub();
    if (!hubJoined(hub))
        return 0;
    const soup = sessionFor(hub);
    const body = approvalBody(allow, isCloud(hub) ? 'mine' : whose);
    const answer = await atHub(hub, base => requestTo(soup, hub, base, 'POST', `/v1/joins/${encodeURIComponent(id)}`,
        {auth: token(), body}));
    return answer.status;
}

/** "GNOME 51.1 on Fedora Linux 43", for the hub's list of devices. */
export function platform() {
    let system = 'Linux';
    try {
        const [ok, bytes] = GLib.file_get_contents('/etc/os-release');
        const name = ok ? new TextDecoder().decode(bytes).match(/^PRETTY_NAME="?([^"\n]+)"?/m)?.[1] : null;
        if (name)
            system = name;
    } catch {}
    return `GNOME on ${system}`.slice(0, 60);
}

let version = '';

/** The extension's version (metadata.json's version-name), once known. */
export function setAppVersion(value) {
    version = String(value ?? '');
}

export function appVersion() {
    return version;
}
