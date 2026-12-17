// SPDX-License-Identifier: GPL-3.0-or-later

import assert from 'node:assert/strict';
import {test} from 'node:test';

import * as C from '../../gnome-extension/src/cloudRules.js';

const FP = 'ab'.repeat(32);

test('a cloud hub is https on its usual port; plain http only to this computer', () => {
    assert.deepEqual(C.parseCloudUrl('hub.ondaero.com'),
        {url: 'https://hub.ondaero.com', host: 'hub.ondaero.com', port: 443, secure: true});
    assert.deepEqual(C.parseCloudUrl(' HTTPS://Hub.Example.COM/ '),
        {url: 'https://hub.example.com', host: 'hub.example.com', port: 443, secure: true});
    assert.equal(C.parseCloudUrl('https://hub.example.com:443').url, 'https://hub.example.com');
    assert.equal(C.parseCloudUrl('https://hub.example.com:8443').url, 'https://hub.example.com:8443');
    assert.equal(C.parseCloudUrl('http://localhost:8080').url, 'http://localhost:8080');
    assert.equal(C.parseCloudUrl('http://127.0.0.1:8080').url, 'http://127.0.0.1:8080');
    assert.equal(C.parseCloudUrl('http://[::1]:8080').url, 'http://[::1]:8080');
    for (const bad of ['', 'http://hub.example.com', 'http://192.0.2.1:8080', 'ftp://hub.example.com',
        'https://hub.example.com/v1', 'https://user@hub.example.com', 'https://hub.example.com?x=1',
        'https://hub.example.com:0', 'https://hub.example.com:70000', 'https://-bad-.example', 'https://[2001:db8::1]',
        'https://hub example.com', null, undefined])
        assert.equal(C.parseCloudUrl(bad), null, String(bad));
});

test('the cloud is Ondaero\'s unless Settings names another; it opens with the build flag or that name', () => {
    assert.equal(C.CLOUD_HUB, 'hub.ondaero.com');
    assert.equal(C.CLOUD_READY, false);
    assert.equal(C.cloudOrigin('').url, 'https://hub.ondaero.com');
    assert.equal(C.cloudOrigin('  ').url, 'https://hub.ondaero.com');
    assert.equal(C.cloudOrigin('http://localhost:8080').url, 'http://localhost:8080');
    assert.equal(C.cloudOrigin('http://hub.example.com').url, 'https://hub.ondaero.com');
    assert.equal(C.cloudReady(''), false);
    assert.equal(C.cloudReady('', true), true);
    assert.equal(C.cloudReady('https://staging.example.com'), true);
    assert.equal(C.cloudReady('not a url at all'), false);
});

test('the proof is bound to the address reached; over plain http to this computer, to the hub\'s own', () => {
    const real = C.parseCloudUrl('hub.ondaero.com');
    assert.equal(C.proofBinding(real, 'https://evil.example'), 'https://hub.ondaero.com');
    const local = C.parseCloudUrl('http://localhost:8080');
    assert.equal(C.proofBinding(local, 'https://hub.test.example/'), 'https://hub.test.example');
    assert.equal(C.proofBinding(local, ''), 'http://localhost:8080');
    assert.equal(C.proofBinding(null), '');
});

test('hub.json keeps a cloud hub or a self-hosted one; a file from before the kinds is self-hosted', () => {
    assert.deepEqual(C.normalHub({hosts: ['hub.lan'], fingerprint: FP}),
        {port: 47801, fingerprint: FP, name: '', role: '', hosts: ['hub.lan'], kind: 'selfhost'});
    assert.deepEqual(C.normalHub({kind: 'cloud', url: 'https://hub.ondaero.com/', email: 'a@example.com'}),
        {name: 'Ondaero', role: 'owner', email: 'a@example.com', personId: '', kind: 'cloud',
            url: 'https://hub.ondaero.com'});
    assert.equal(C.normalHub({kind: 'cloud', url: 'http://hub.example.com'}), null);
    assert.equal(C.normalHub({kind: 'cloud'}), null);
    assert.equal(C.normalHub({kind: 'other', hosts: ['h']}), null);
    assert.equal(C.normalHub({hosts: []}), null);
    assert.equal(C.normalHub(null), null);
    assert.equal(C.normalHub([]), null);
});

test('requests go to a cloud hub\'s address, or to each host of a self-hosted one', () => {
    assert.deepEqual(C.hubBases({kind: 'cloud', url: 'https://hub.ondaero.com'}),
        [{host: 'hub.ondaero.com', base: 'https://hub.ondaero.com'}]);
    assert.deepEqual(C.hubBases({kind: 'selfhost', hosts: ['hub.lan', '2001:db8::1'], port: 4443}), [
        {host: 'hub.lan', base: 'https://hub.lan:4443'}, {host: '2001:db8::1', base: 'https://[2001:db8::1]:4443'}]);
    assert.deepEqual(C.hubBases({hosts: ['hub.lan']}), [{host: 'hub.lan', base: 'https://hub.lan:47801'}]);
    assert.deepEqual(C.hubBases({kind: 'cloud', url: 'http://nope.example'}), []);
    assert.deepEqual(C.hubBases(null), []);
});

test('a cloud hub is joined at once; its tasks are kept by address and account, its proof by address', () => {
    const cloud = {kind: 'cloud', url: 'https://hub.ondaero.com', personId: 'p1'};
    assert.equal(C.isCloud(cloud), true);
    assert.equal(C.isCloud({hosts: ['h']}), false);
    assert.equal(C.hubJoined(cloud), true);
    assert.equal(C.hubJoined({hosts: ['h'], fingerprint: ''}), false);
    assert.equal(C.hubJoined({hosts: ['h'], fingerprint: FP}), true);
    assert.equal(C.hubCacheKey(cloud), 'cloud:https://hub.ondaero.com#p1');
    assert.equal(C.hubCacheKey({hosts: ['h'], fingerprint: FP}), FP);
    assert.equal(C.bindingOf(cloud), 'https://hub.ondaero.com');
    assert.equal(C.bindingOf({...cloud, binding: 'https://hub.test.example'}), 'https://hub.test.example');
    assert.equal(C.bindingOf({fingerprint: FP}), FP);
});

test('the e-mailed code is six digits, spaces and dashes aside', () => {
    assert.equal(C.sixDigits('123456'), '123456');
    assert.equal(C.sixDigits(' 123 456 '), '123456');
    assert.equal(C.sixDigits('123-456'), '123456');
    assert.equal(C.sixDigits('12345'), '');
    assert.equal(C.sixDigits('1234567'), '');
    assert.equal(C.sixDigits('ABCDEF'), '');
    assert.equal(C.sixDigits(null), '');
});

test('/v1/info of a cloud hub says whether accounts can be made; a self-hosted hub is not one', () => {
    assert.deepEqual(C.cloudInfo({cloud: true, name: 'Ondaero', signup: false, url: 'https://hub.ondaero.com'}),
        {name: 'Ondaero', signup: false, url: 'https://hub.ondaero.com'});
    assert.equal(C.cloudInfo({cloud: true}).signup, true);
    assert.equal(C.cloudInfo({fingerprint: FP}), null);
    assert.equal(C.cloudInfo(null), null);
});

test('asking for a code: sent (the hub never says to whom), too many, busy, or no answer', () => {
    assert.equal(C.emailCodeOutcome(202), '');
    assert.equal(C.emailCodeOutcome(429), 'tooManyCodes');
    assert.equal(C.emailCodeOutcome(503), 'busy');
    assert.equal(C.emailCodeOutcome(404), 'notOffered');
    assert.equal(C.emailCodeOutcome(0), 'cloudNotReached');
    assert.equal(C.emailCodeOutcome(500), 'cloudNotReached');
});

test('signing in: in at once, waiting for a yes, or why not', () => {
    assert.deepEqual(C.signinOutcome(200, {status: 'approved', token: 't'}), {step: 'done'});
    assert.deepEqual(C.signinOutcome(200, {status: 'pending', join: 'j', check: '012345', expires_in: 300,
        recover_after_ms: 1000}), {step: 'waiting', join: 'j', check: '012345', expiresIn: 300, recoverAfterMs: 1000});
    assert.deepEqual(C.signinOutcome(200, {status: 'pending', join: 'j'}),
        {step: 'waiting', join: 'j', check: '', expiresIn: 300, recoverAfterMs: 0});
    assert.deepEqual(C.signinOutcome(403, null, 'wrong or expired code'), {problem: 'wrongCode'});
    assert.deepEqual(C.signinOutcome(403, null, 'sign-up is closed'), {problem: 'signupClosed'});
    assert.deepEqual(C.signinOutcome(403, null, 'this account is disabled'), {problem: 'disabled'});
    assert.deepEqual(C.signinOutcome(429, null, 'too many wrong codes, wait a few minutes'), {problem: 'tooManyTries'});
    assert.deepEqual(C.signinOutcome(429, null, 'too many new accounts from here, try again tomorrow'),
        {problem: 'tooManyAccounts'});
    assert.deepEqual(C.signinOutcome(409, null, 'this account has as many devices as it may'),
        {problem: 'tooManyDevices'});
    assert.deepEqual(C.signinOutcome(503), {problem: 'busy'});
    assert.deepEqual(C.signinOutcome(404), {problem: 'notOffered'});
    assert.deepEqual(C.signinOutcome(0), {problem: 'cloudNotReached'});
    assert.deepEqual(C.signinOutcome(200, {status: 'approved'}), {problem: 'cloudNotReached'});
});

test('the sign-in body: the e-mail as the hub keeps it, a name for a new account, recovery only when asked', () => {
    const base = {email: ' Anna@Example.com ', proof: 'p', name: 'laptop', platform: 'GNOME on Fedora', appVersion: '1'};
    assert.deepEqual(C.signinBody(base), {email: 'anna@example.com', proof: 'p', name: 'laptop', kind: 'gnome',
        platform: 'GNOME on Fedora', app_version: '1'});
    assert.deepEqual(C.signinBody({...base, tz: 'Europe/Berlin', personName: ' Anna ', recover: true}),
        {email: 'anna@example.com', proof: 'p', name: 'laptop', kind: 'gnome', platform: 'GNOME on Fedora',
            app_version: '1', tz: 'Europe/Berlin', person_name: 'Anna', recover: true});
    assert.equal('person_name' in C.signinBody({...base, personName: 'x'.repeat(41)}), false);
});

test('with no device to say yes, a new code alone lets the device in from the hub\'s time on', () => {
    const now = 1_000_000_000;
    assert.deepEqual(C.recovery(now - 1, now), {open: true, hours: 0, known: true});
    assert.deepEqual(C.recovery(now + 3600000, now), {open: false, hours: 1, known: true});
    assert.deepEqual(C.recovery(now + 23.5 * 3600000, now), {open: false, hours: 24, known: true});
    assert.deepEqual(C.recovery(0, now), {open: false, hours: 0, known: false});
});

test('a cloud hub kept once in: its address, the account and its e-mail; no hosts or fingerprint', () => {
    const hub = {kind: 'cloud', url: 'https://hub.ondaero.com', name: 'Ondaero'};
    assert.deepEqual(C.cloudRecord(hub, {person_id: 'p1', device: {role: 'owner'}, server: {name: 'Ondaero Cloud'}},
        'Anna@Example.com', 'c-1'), {kind: 'cloud', url: 'https://hub.ondaero.com', name: 'Ondaero Cloud',
        role: 'owner', email: 'anna@example.com', personId: 'p1', taskCache: 'c-1'});
    assert.deepEqual(C.cloudRecord(hub, {}), {kind: 'cloud', url: 'https://hub.ondaero.com', name: 'Ondaero',
        role: 'owner', email: '', personId: ''});
});

test('a new sign-in is told: on a cloud account how it came in and what to do; else whose device it is', () => {
    assert.deepEqual(C.signedInNotice({device: {name: 'Phone'}, via: 'email', person_name: 'Anna'}, true),
        {title: 'New device: Phone', body: 'Signed in with a code by e-mail. Not you? Remove it in Settings → Devices'});
    assert.equal(C.signedInNotice({device: {name: 'Phone'}, via: 'approved'}, true).body,
        'Allowed on one of your devices. Not you? Remove it in Settings → Devices');
    assert.equal(C.signedInNotice({device: {name: 'Phone'}, via: 'recovery'}, true).body,
        'Signed in with a new e-mail code, with no device to allow it. Not you? Remove it in Settings → Devices');
    assert.deepEqual(C.signedInNotice({device: 'Phone', via: 'invite', person_name: 'Anna'}),
        {title: 'New device: Phone', body: 'As Anna, with an invite'});
    assert.deepEqual(C.signedInNotice({}), {title: 'New device: a device', body: ''});
});

test('Devices on a cloud hub: the account and signing out of this device; nothing of a hub owner', () => {
    const cloud = C.devicesOffer({kind: 'cloud', url: 'https://hub.ondaero.com', role: 'owner'},
        {person_invites: false, mcp: false});
    assert.deepEqual(cloud, {cloud: true, account: true, addDevice: true, removeOthers: true, invitePerson: false,
        chooseWhose: false, signOut: 'device'});
    const own = C.devicesOffer({hosts: ['h'], fingerprint: FP, role: 'owner'}, {person_invites: true});
    assert.equal(own.invitePerson, true);
    assert.equal(own.chooseWhose, true);
    assert.equal(own.signOut, 'hub');
    assert.equal(C.devicesOffer({hosts: ['h'], role: 'member'}).addDevice, false);
    assert.equal(C.devicesOffer({hosts: ['h'], role: 'owner'}, {person_invites: false}).invitePerson, false);
});
