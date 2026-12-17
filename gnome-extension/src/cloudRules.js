// SPDX-License-Identifier: GPL-3.0-or-later

// Ondaero's own hub, the cloud (ondaero cloud-hub-design.md §3, §5, §8; ondaero-hub docs/protocol.md, A cloud hub),
// with nothing of GNOME around it: its address and whether it is open here, which of the two kinds of hub
// ~/.config/isle/hub.json keeps (a self-hosted one pinned by its certificate's fingerprint, or a cloud one checked
// against the system's roots), and what the hub's answers to signing in with an e-mailed code mean. hubLink.js
// talks; this decides.

/** Ondaero's cloud: a public address on the usual HTTPS port. */
export const CLOUD_HUB = 'hub.ondaero.com';
export const CLOUD_PORT = 443;

/**
 * Whether the cloud is open in this build. Until it is, Welcome's "Ondaero account" card says "Soon" and opens a page
 * that says so; Settings' hidden `cloud-url` (an address of a cloud hub to try) opens it all the same.
 */
export const CLOUD_READY = false;

/** What went wrong signing in to a cloud account, in words for Settings (hubLink.PROBLEMS has them too). */
export const CLOUD_PROBLEMS = {
    cloudNotReached: 'Ondaero did not answer. Check your internet connection and try again',
    notCloud: 'That address is not an Ondaero account service',
    tooManyCodes: 'Too many codes asked for. Wait an hour and try again',
    busy: 'Ondaero is busy right now. Try again in a few minutes',
    signupClosed: 'Registration opens soon. Until then, use Ondaero on this device or your own server',
    disabled: 'This account is disabled',
    tooManyAccounts: 'Too many new accounts from this network today. Try again tomorrow',
    tooManyDevices: 'This account has as many devices as it may. Remove one in Settings → Devices on another device',
    refused: 'Your other device said no. If that was not you, nothing more happens',
    unanswered: 'None of your devices allowed it in time. Sign in again to ask once more',
};

/** A sign-in code from the cloud: six digits. */
export const CLOUD_CODE_LENGTH = 6;

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Whether `host` is this computer itself (the only place a cloud hub is reached without TLS: testing). */
export function isLoopback(host) {
    return LOOPBACK.has(String(host ?? '').toLowerCase().replace(/^\[|\]$/g, ''));
}

/**
 * A cloud hub's address as given ("hub.ondaero.com", "https://host", "https://host:8443", or, for testing on this
 * computer only, "http://localhost:8080"): {url, host, port, secure}, `url` its origin as written to hub.json (the
 * usual port left out), or null. Never a path, a user, a query, or plain http to anywhere else.
 */
export function parseCloudUrl(text) {
    let rest = String(text ?? '').trim();
    if (!rest)
        return null;
    let scheme = 'https';
    const given = rest.match(/^([a-z][a-z0-9+.-]*):\/\//i);
    if (given) {
        scheme = given[1].toLowerCase();
        rest = rest.slice(given[0].length);
    }
    if (scheme !== 'https' && scheme !== 'http')
        return null;
    rest = rest.replace(/\/$/, '');
    if (!rest || /[/?#@\s\\]/.test(rest))
        return null;
    let host, port;
    const bracketed = rest.match(/^\[([^\]]+)\](?::(\d{1,5}))?$/);
    if (bracketed) {
        [, host, port] = bracketed;
        host = host.toLowerCase();
        // An address in brackets: only this computer's (a certificate is for a name).
        if (host !== '::1')
            return null;
    } else {
        const named = rest.match(/^([a-z0-9.-]+)(?::(\d{1,5}))?$/i);
        if (!named)
            return null;
        [, host, port] = named;
        host = host.toLowerCase().replace(/\.$/, '');
        if (!host || host.length > 253 || !host.split('.').every(label => dnsLabel.test(label)))
            return null;
    }
    const secure = scheme === 'https';
    if (!secure && !isLoopback(host))
        return null;
    const usual = secure ? 443 : 80;
    const number = port ? Number(port) : usual;
    if (!Number.isInteger(number) || number < 1 || number > 65535)
        return null;
    const shownHost = host.includes(':') ? `[${host}]` : host;
    return {url: `${scheme}://${shownHost}${number === usual ? '' : `:${number}`}`, host, port: number, secure};
}

/** The cloud this computer signs in to: Settings' `cloud-url` when it names one, else Ondaero's. */
export function cloudOrigin(override = '') {
    return parseCloudUrl(override) ?? parseCloudUrl(CLOUD_HUB);
}

/** Whether Welcome's "Ondaero account" leads to signing in: the build says so, or `cloud-url` names a cloud hub. */
export function cloudReady(override = '', ready = CLOUD_READY) {
    return ready || parseCloudUrl(override) !== null;
}

/**
 * What the code's proof is bound to (the hub checks it against its public address): the address this computer
 * reached, so a hub in the middle that passes the code on gets a proof good only for itself. Over plain http to this
 * computer (testing: a cloud hub's own address is always https) the hub's own `url` from /v1/info.
 */
export function proofBinding(target, announced = '') {
    if (!target)
        return '';
    if (!target.secure && isLoopback(target.host)) {
        const said = String(announced ?? '').trim().replace(/\/+$/, '');
        return said || target.url;
    }
    return target.url;
}

/** Whether `hub` (hub.json, or a hub being signed in to) is a cloud one. */
export function isCloud(hub) {
    return hub?.kind === 'cloud';
}

/**
 * hub.json as read: a cloud hub {kind: 'cloud', url, name, role, email, personId, ...}, a self-hosted one {kind:
 * 'selfhost', hosts, port, fingerprint, name, role, ...} (a file from before the kinds is a self-hosted one), or null.
 */
export function normalHub(raw, tlsPort = 47801) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return null;
    if (raw.kind === 'cloud') {
        const target = parseCloudUrl(raw.url);
        if (!target)
            return null;
        return {name: 'Ondaero', role: 'owner', email: '', personId: '', ...raw, kind: 'cloud', url: target.url};
    }
    if (raw.kind !== undefined && raw.kind !== 'selfhost')
        return null;
    if (!Array.isArray(raw.hosts) || raw.hosts.length === 0)
        return null;
    return {port: tlsPort, fingerprint: '', name: '', role: '', ...raw, kind: 'selfhost'};
}

/** A host as a URL has it (an IPv6 address in brackets). */
function urlHost(host) {
    return String(host).includes(':') ? `[${host}]` : String(host);
}

/** Where `hub`'s requests go, in the order to try: [{host, base}], `base` an origin with no path. */
export function hubBases(hub) {
    if (isCloud(hub)) {
        const target = parseCloudUrl(hub.url);
        return target ? [{host: target.host, base: target.url}] : [];
    }
    const port = Number(hub?.port) || 47801;
    return (Array.isArray(hub?.hosts) ? hub.hosts : []).filter(Boolean)
        .map(host => ({host, base: `https://${urlHost(host)}:${port}`}));
}

/** Whether this computer is in on `hub` for good: a cloud hub, or a self-hosted one whose certificate is pinned. */
export function hubJoined(hub) {
    return isCloud(hub) ? Boolean(hub.url) : Boolean(hub?.fingerprint);
}

/** What a hub's own task cache is known by (task-caches.json): its fingerprint, or a cloud's address and account. */
export function hubCacheKey(hub) {
    if (isCloud(hub))
        return `cloud:${hub.url}#${hub.personId ?? ''}`;
    return String(hub?.fingerprint ?? '');
}

/** What the code's proof is bound to for `hub`: its certificate's fingerprint, or a cloud's address. */
export function bindingOf(hub) {
    return isCloud(hub) ? String(hub.binding || hub.url || '') : String(hub?.fingerprint ?? '');
}

/** A code from the cloud's e-mail as typed: its six digits, or '' when it is not one. */
export function sixDigits(text) {
    const digits = String(text ?? '').replace(/[\s-]/g, '');
    return new RegExp(`^\\d{${CLOUD_CODE_LENGTH}}$`).test(digits) ? digits : '';
}

/** What /v1/info says of a cloud hub: {name, signup, url}; null when it is not a cloud hub (a self-hosted one). */
export function cloudInfo(json) {
    if (json?.cloud !== true)
        return null;
    return {name: String(json.name || 'Ondaero'), signup: json.signup !== false, url: String(json.url ?? '')};
}

/** What an answer to POST /v1/email-code means: '' (sent, or not: the hub never says), or a problem key. */
export function emailCodeOutcome(status) {
    if (status >= 200 && status < 300)
        return '';
    return {400: 'invalid', 404: 'notOffered', 405: 'notOffered', 422: 'invalid', 429: 'tooManyCodes',
        503: 'busy'}[status] ?? 'cloudNotReached';
}

/**
 * What an answer to POST /v1/email-signin means: {step: 'done'} (in: the token is in the answer), {step: 'waiting',
 * join, check, expiresIn, recoverAfterMs} (a device of the account says yes first), or {problem}. The hub words its
 * refusals in plain text: sign-up closed and a disabled account are told apart from a wrong code by it.
 */
export function signinOutcome(status, json, text = '') {
    if (status === 200 && json?.status === 'approved' && json.token)
        return {step: 'done'};
    if (status === 200 && json?.status === 'pending' && json.join) {
        return {step: 'waiting', join: String(json.join), check: String(json.check ?? ''),
            expiresIn: Number(json.expires_in) > 0 ? Number(json.expires_in) : 300,
            recoverAfterMs: Number(json.recover_after_ms) > 0 ? Number(json.recover_after_ms) : 0};
    }
    const said = String(text ?? '').toLowerCase();
    if (status === 403)
        return {problem: said.includes('sign-up is closed') ? 'signupClosed' : said.includes('disabled') ? 'disabled'
            : 'wrongCode'};
    if (status === 429)
        return {problem: said.includes('new accounts') ? 'tooManyAccounts' : 'tooManyTries'};
    return {problem: {400: 'invalid', 404: 'notOffered', 405: 'notOffered', 409: 'tooManyDevices', 422: 'invalid',
        503: 'busy'}[status] ?? 'cloudNotReached'};
}

/** The body of POST /v1/email-signin. `personName` names a new account (the hub takes the e-mail's start without). */
export function signinBody({email, proof, name, platform, appVersion, tz = '', personName = '', recover = false}) {
    const body = {email: String(email ?? '').trim().toLowerCase(), proof, name, kind: 'gnome', platform,
        app_version: appVersion};
    if (tz)
        body.tz = tz;
    const person = String(personName ?? '').trim();
    if (person && [...person].length <= 40)
        body.person_name = person;
    if (recover)
        body.recover = true;
    return body;
}

/**
 * When a device waiting for a yes may come in with a new code alone (decisions, 2026-12-18: 24 hours after the
 * account's first wait): {open, hours} (`hours` left, rounded up; 0 when open). `recoverAfterMs` 0: the hub did not say.
 */
export function recovery(recoverAfterMs, now = Date.now()) {
    if (!(recoverAfterMs > 0))
        return {open: false, hours: 0, known: false};
    const left = recoverAfterMs - now;
    return left <= 0 ? {open: true, hours: 0, known: true} : {open: false, hours: Math.ceil(left / 3600000), known: true};
}

/** A cloud hub as kept in hub.json once let in (`answer`: the hub's approved answer). */
export function cloudRecord(hub, answer, email = '', taskCache = '') {
    return {
        kind: 'cloud',
        url: hub.url,
        name: String(answer?.server?.name || hub.name || 'Ondaero'),
        role: String(answer?.device?.role || 'owner'),
        email: String(email || hub.email || '').toLowerCase(),
        personId: String(answer?.person_id ?? ''),
        ...taskCache ? {taskCache} : {},
    };
}

/**
 * The note for a device that came in to this account or hub (`device_signed_in`): {title, body}. On a cloud hub the
 * device is the account's own: how it came in and what to do if it was not you; else whose it is, as before.
 */
export function signedInNotice(message, cloud = false) {
    const device = typeof message?.device === 'object' ? message.device?.name : message?.device;
    const title = `New device: ${device || 'a device'}`;
    if (cloud) {
        const how = {email: 'Signed in with a code by e-mail.', approved: 'Allowed on one of your devices.',
            recovery: 'Signed in with a new e-mail code, with no device to allow it.'}[message?.via] ?? '';
        return {title, body: how ? `${how} Not you? Remove it in Settings → Devices` : ''};
    }
    const how = message?.via === 'email' ? 'with a code by e-mail' : message?.via === 'invite' ? 'with an invite' : '';
    return {title, body: how && message?.person_name ? `As ${message.person_name}, ${how}` : ''};
}

/**
 * What Settings → Devices offers for `hub` with what the hub says it offers (`caps`, welcome.team_capabilities):
 * a cloud hub has no hub owner, so nothing of one; the account's e-mail and signing out of this device instead.
 */
export function devicesOffer(hub, caps = null) {
    const cloud = isCloud(hub);
    const owner = hub?.role !== 'member';
    return {
        cloud,
        account: cloud,
        addDevice: owner,
        removeOthers: owner,
        // Still only when the hub says it invites people (onboardingRules.profileSupported).
        invitePerson: owner && !cloud && caps?.person_invites !== false,
        chooseWhose: !cloud,
        signOut: cloud ? 'device' : 'hub',
    };
}
