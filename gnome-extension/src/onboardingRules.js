// SPDX-License-Identifier: GPL-3.0-or-later

// Getting a computer onto a hub (ondaero onboarding-spec.md, C1–C11), with nothing of GNOME around it: what a code,
// a pasted ondaero://join link or a hub found on the network says, whether Welcome opens, what a profile change and an
// approval send, and which older hub falls back to what. Settings (prefs.js, onboardingPage.js) and the island
// (extension.js, sync.js) ask through these.

import {CLOUD_READY, parseCloudUrl} from './cloudRules.js';

export {CLOUD_HUB, CLOUD_PORT, CLOUD_READY} from './cloudRules.js';

/** The hub's device port when an address gives none (also after https://). */
export const HUB_PORT = 47801;

/** A code as typed or scanned: letters and digits, upper case. */
export function normal(code) {
    return String(code ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

/** "ABCDEFGHJKLM" → "ABCD-EFGH-JKLM", as the hub shows it. */
export function shown(code) {
    return normal(code).match(/.{1,4}/g)?.join('-') ?? '';
}

/** "123456" → "123 456", the number two devices compare. */
export function formatCheck(check) {
    const digits = String(check ?? '').replace(/\D/g, '');
    return digits.length === 6 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
}

/** What a typed code is: 'device' (12 letters: another device's, an invite's or a setup code), 'email' (8), or ''. */
export function codeKind(code) {
    const length = normal(code).length;
    return length === 12 ? 'device' : length === 8 ? 'email' : '';
}

/**
 * An ondaero://join link (from Add a device or Invite a person): {code, fingerprint, hosts, port, name}, a cloud
 * hub's (v=3, `u` its address) {code, cloud: true, url, name}, or null when the text is not one. `a` may list several
 * hosts, comma-separated.
 */
export function parseJoinLink(text) {
    const value = String(text ?? '').trim();
    const match = value.match(/^ondaero:\/\/join\/?\?(.*)$/i);
    if (!match)
        return null;
    const params = new Map();
    for (const part of match[1].split('&')) {
        const at = part.indexOf('=');
        if (at <= 0)
            continue;
        let said;
        try {
            said = decodeURIComponent(part.slice(at + 1).replace(/\+/g, ' '));
        } catch {
            return null;
        }
        params.set(part.slice(0, at), said);
    }
    const code = normal(params.get('c'));
    // A cloud hub's (v=3): its address instead of a certificate and hosts.
    if (params.has('u')) {
        const target = parseCloudUrl(params.get('u'));
        if (codeKind(code) !== 'device' || !target)
            return null;
        return {code, cloud: true, url: target.url, name: String(params.get('n') ?? '').slice(0, 80)};
    }
    const fingerprint = String(params.get('fp') ?? '').toLowerCase();
    const hosts = String(params.get('a') ?? '').split(',').map(host => host.trim()).filter(Boolean);
    const port = Number(params.get('p') ?? HUB_PORT);
    if (!codeKind(code) || !/^[0-9a-f]{64}$/.test(fingerprint) || hosts.length === 0 || !Number.isInteger(port) ||
        port < 1 || port > 65535)
        return null;
    return {code, fingerprint, hosts, port, name: String(params.get('n') ?? '').slice(0, 80)};
}

/** Whether a parsed link is for `hub` (a probe or hub.json): the same certificate, or the same cloud address. */
export function linkMatches(link, hub) {
    if (!link || !hub)
        return false;
    return link.cloud ? hub.kind === 'cloud' && link.url === hub.url
        : hub.kind !== 'cloud' && link.fingerprint === hub.fingerprint;
}

/** A host and port as people read them: "hub.example", "hub.example:4443", "[2001:db8::1]:4443"; the usual port left out. */
export function addressOf(host, port = HUB_PORT) {
    const bare = String(host ?? '');
    const named = bare.includes(':') ? `[${bare}]` : bare;
    return Number(port) === HUB_PORT ? bare : `${named}:${port}`;
}

/** A certificate fingerprint as the Advanced line shows it: upper-case hex in groups of eight. */
export function fingerprintShown(fingerprint) {
    return String(fingerprint ?? '').toUpperCase().replace(/[^0-9A-F]/g, '').match(/.{1,8}/g)?.join(' ') ?? '';
}

/** A hub that answered the network's question (UDP) as a row shows it: {name, address, setup, port}. */
export function foundHub(found) {
    const port = Number.isInteger(found?.port) && found.port > 0 && found.port <= 65535 ? found.port : HUB_PORT;
    return {
        host: String(found?.host ?? ''),
        port,
        name: String(found?.name || 'Ondaero Hub'),
        address: addressOf(found?.host, port),
        fingerprint: String(found?.fingerprint ?? ''),
        setup: found?.setup === true,
    };
}

/** What /v1/info says the app may offer: setup (a new hub), sign-in by e-mail; an older hub says neither. */
export function hubInfo(json) {
    return {
        name: String(json?.name || json?.server?.name || 'Ondaero Hub'),
        setup: json?.setup === true,
        emailSignin: json?.email_signin === true,
    };
}

/**
 * Whether Settings opens on Welcome by itself: the first time, with no hub, no choice made before (Use on this
 * device only, a join) and no tasks kept on this computer already (someone who has used it without a hub chose).
 */
export function welcomeNeeded({done = false, shownBefore = false, hub = null, localTasks = 0} = {}) {
    return !done && !shownBefore && !hub && localTasks === 0;
}

export const NAME_MAX = 40;

/** A plausible e-mail: something@something.tld, no spaces. */
export function emailValid(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email ?? '').trim()) && String(email).trim().length <= 254;
}

/**
 * A person's name and e-mail as the hub takes them ({name, email}: the name trimmed, the e-mail lowercased, "" when
 * left empty), or {error}: 'name' (empty or longer than 40) or 'email' (not an address).
 */
export function personFields(name, email) {
    const trimmed = String(name ?? '').trim();
    if (!trimmed || [...trimmed].length > NAME_MAX)
        return {error: 'name'};
    const mail = String(email ?? '').trim().toLowerCase();
    if (mail && !emailValid(mail))
        return {error: 'email'};
    return {name: trimmed, email: mail};
}

/**
 * Whether this hub changes profiles and invites people (the `profile` and `person_invite_create` ops): its
 * team_capabilities say so (`feature`: 'profile' or 'person_invites'), or it says the person's e-mail in welcome.me,
 * even null. An older hub does neither.
 */
export function profileSupported(me, caps = null, feature = 'profile') {
    // Said either way (a cloud hub says person_invites: false): that is the answer.
    if (caps && typeof caps === 'object' && typeof caps[feature] === 'boolean')
        return caps[feature] && Boolean(me);
    return Boolean(me && typeof me === 'object' && Object.prototype.hasOwnProperty.call(me, 'email'));
}

/** An error code as the hub words it: {"error": "x"} or {"error": {"code": "x"}}. */
export function errorCode(json) {
    const error = json?.error;
    return typeof error === 'string' ? error : typeof error?.code === 'string' ? error.code : '';
}

/**
 * A link the hub made (a person invite's), with this device's own address(es) for the hub when its `a=` is empty:
 * the hub may not know how it is reached.
 */
export function linkWithHosts(link, hosts, port = HUB_PORT) {
    const text = String(link ?? '');
    const known = (Array.isArray(hosts) ? hosts : []).filter(Boolean).map(encodeURIComponent).join(',');
    // A cloud hub's link (v=3) names the hub by its address, not by hosts.
    if (!/^ondaero:\/\/join\?/i.test(text) || !known || /[?&]u=/.test(text))
        return text;
    const [head, query] = text.split('?');
    const parts = query.split('&').filter(Boolean);
    const at = parts.findIndex(part => part.startsWith('a='));
    if (at >= 0 && parts[at].length > 2)
        return text;
    if (at >= 0)
        parts[at] = `a=${known}`;
    else
        parts.push(`a=${known}`);
    if (!parts.some(part => part.startsWith('p=')))
        parts.push(`p=${port}`);
    return `${head}?${parts.join('&')}`;
}

/** The `profile` message for what changed between `me` and the fields typed; null when nothing did. */
export function profileMessage(me, fields, requestId) {
    const message = {t: 'profile', request_id: requestId};
    if (fields.name !== (me?.name ?? ''))
        message.name = fields.name;
    if (fields.email !== (me?.email ?? ''))
        message.email = fields.email;
    return 'name' in message || 'email' in message ? message : null;
}

/**
 * The answer to a device asking to join: `whose` is 'mine' (the answering owner's person), a person's id, or
 * {newPerson: name}. Throws 'name' for someone new with no name.
 */
export function approvalBody(allow, whose = 'mine') {
    if (!allow)
        return {allow: false};
    if (whose && typeof whose === 'object') {
        const name = String(whose.newPerson ?? '').trim();
        if (!name || [...name].length > NAME_MAX)
            throw new Error('name');
        return {allow: true, new_person: name};
    }
    return whose && whose !== 'mine' ? {allow: true, person_id: String(whose)} : {allow: true};
}

/** The people a device can be given to: everyone the hub lists but the answering owner (who is "Mine"). */
export function otherPeople(people, mePersonId = '') {
    return (Array.isArray(people) ? people : [])
        .filter(person => person && person.id && person.id !== mePersonId)
        .map(person => ({id: String(person.id), name: String(person.name || 'Person')}));
}

/** A join request kept for Settings' approval page while it waits: the ones still waiting at `now`. */
export function pendingJoins(kept, now = Date.now()) {
    const out = {};
    for (const [id, request] of Object.entries(kept && typeof kept === 'object' ? kept : {})) {
        if (request && Number(request.until_ms) > now)
            out[id] = request;
    }
    return out;
}

/** A join_request as Settings' approval page keeps it: what it shows, and until when. */
export function keptJoin(request, now = Date.now()) {
    return {
        join_id: String(request.join_id),
        name: String(request.name || 'A device'),
        kind: String(request.kind ?? ''),
        platform: String(request.platform ?? ''),
        check: String(request.check ?? ''),
        people: otherPeople(request.people),
        until_ms: now + (Number(request.expires_in) > 0 ? Number(request.expires_in) : 300) * 1000,
    };
}

/** What an answer to POST /v1/setup means: 'done', 'older' (no setup there: join with the code), or a problem key. */
export function setupOutcome(status, json) {
    if (status === 200 && json?.token)
        return 'done';
    if (status === 404 || status === 405)
        return 'older';
    if (status === 403)
        return 'wrongCode';
    if (errorCode(json) === 'email_taken')
        return 'emailTaken';
    if (status === 409 || status === 410)
        return 'alreadySetUp';
    if (status === 400 || status === 422)
        return 'invalid';
    if (status === 429)
        return 'tooManyTries';
    return 'notReached';
}

/** The sign-in choices this hub offers (C4): by e-mail only when it says so. */
export function signInChoices(info) {
    return ['device', ...info?.emailSignin ? ['email'] : [], 'invited'];
}

/** The workspaces a person invite may add to: those this person owns, by name. */
export function invitableSpaces(spaces) {
    return (Array.isArray(spaces) ? spaces : []).filter(space => space?.id && space.role === 'owner')
        .map(space => ({id: String(space.id), name: String(space.name || 'Workspace')}));
}

/** The `person_invite_create` op for what was typed: {name, email?, space_id?}; throws 'name' / 'email'. */
export function personInvite(name, email, spaceId = null, requestId = '') {
    const fields = personFields(name, email);
    if (fields.error)
        throw new Error(fields.error);
    return {t: 'team', op: 'person_invite_create', request_id: requestId, name: fields.name,
        ...fields.email ? {email: fields.email} : {}, ...spaceId ? {space_id: spaceId} : {}};
}

/**
 * How the onboarding window leaves (Welcome's "this device only", Done, Move, Keep, Cancel): whether a choice was
 * made (onboarding-done) and which Settings page shows next ('' leaves the one under it, Devices).
 */
export function welcomeExit(how) {
    if (how === 'cancel')
        return {done: false, page: ''};
    return {done: true, page: 'tasks'};
}

/**
 * Done's question about the tasks made before joining (C5); '' when there is nothing to move. `where`: 'hub', or
 * 'account' (a cloud account's).
 */
export function movePrompt(count, where = 'hub') {
    if (!(count > 0))
        return '';
    const to = where === 'account' ? 'your account' : 'the hub';
    return count === 1 ? `Move 1 task from this device to ${to}?` : `Move ${count} tasks from this device to ${to}?`;
}

/**
 * Where Welcome's "Ondaero account" card leads: 'soon' (the cloud is being prepared) or 'email' (sign in with an
 * e-mailed code against the cloud, cloudRules.js). `ready`: cloudReady(), the build's CLOUD_READY or Settings'
 * hidden `cloud-url`.
 */
export function cloudStep(ready = CLOUD_READY) {
    return ready ? 'email' : 'soon';
}

/** Welcome's three ways to start, as cards: {id, title, subtitle, icon, badge} ('' for no badge). */
export function welcomeCards(ready = CLOUD_READY) {
    return [
        {id: 'local', title: 'Only on this device', subtitle: 'Everything stays here. You can connect later.',
            icon: 'computer-symbolic', badge: ''},
        {id: 'cloud', title: 'Ondaero account', subtitle: 'Sign in with e-mail. Sync without your own server.',
            icon: 'avatar-default-symbolic', badge: ready ? '' : 'Soon'},
        {id: 'selfHost', title: 'Your own server', subtitle: 'Self-host: Ondaero Hub at home, on a Raspberry Pi or NAS.',
            icon: 'network-server-symbolic', badge: 'Self-host'},
    ];
}

/** Your own server's two cards: a hub already running, or one to install. */
export function selfHostCards() {
    return [
        {id: 'connect', title: 'Connect to my server', subtitle: 'The hub is already running at home or at work.',
            icon: 'network-workgroup-symbolic', badge: ''},
        {id: 'install', title: 'Install a new server', subtitle: 'Step-by-step guide: Docker, Raspberry Pi or NAS.',
            icon: 'system-software-install-symbolic', badge: ''},
    ];
}
