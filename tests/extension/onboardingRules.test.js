// SPDX-License-Identifier: GPL-3.0-or-later

import assert from 'node:assert/strict';
import {test} from 'node:test';

import * as R from '../../gnome-extension/src/onboardingRules.js';

const FP = 'ab'.repeat(32);

test('codes are read as typed, shown with dashes, and told apart by length', () => {
    assert.equal(R.normal(' abcd-efgh jklm '), 'ABCDEFGHJKLM');
    assert.equal(R.shown('abcdefghjklm'), 'ABCD-EFGH-JKLM');
    assert.equal(R.codeKind('ABCD-EFGH-JKLM'), 'device');
    assert.equal(R.codeKind('abcd-efgh'), 'email');
    assert.equal(R.codeKind('ABC'), '');
    assert.equal(R.formatCheck('123456'), '123 456');
    assert.equal(R.formatCheck(''), '');
});

test('an ondaero://join link gives its code, hub, hosts and port; anything else is not a link', () => {
    const link = `ondaero://join?v=2&c=ABCDEFGHJKLM&fp=${FP}&a=hub.example,2001%3Adb8%3A%3A1&p=4443&n=Home%20hub`;
    assert.deepEqual(R.parseJoinLink(link), {code: 'ABCDEFGHJKLM', fingerprint: FP,
        hosts: ['hub.example', '2001:db8::1'], port: 4443, name: 'Home hub'});
    assert.equal(R.parseJoinLink(`ondaero://join?c=ABCDEFGHJKLM&fp=${FP}&a=hub.example`).port, 47801);
    assert.equal(R.parseJoinLink('ABCD-EFGH-JKLM'), null);
    assert.equal(R.parseJoinLink(`ondaero://join?c=ABC&fp=${FP}&a=h`), null);
    assert.equal(R.parseJoinLink('ondaero://join?c=ABCDEFGHJKLM&fp=zz&a=h'), null);
    assert.equal(R.parseJoinLink(`ondaero://join?c=ABCDEFGHJKLM&fp=${FP}`), null);
    assert.equal(R.parseJoinLink(`ondaero://join?c=ABCDEFGHJKLM&fp=${FP}&a=h&p=99999`), null);
});

test('addresses leave out the usual port; fingerprints show in groups', () => {
    assert.equal(R.addressOf('hub.example'), 'hub.example');
    assert.equal(R.addressOf('hub.example', 4443), 'hub.example:4443');
    assert.equal(R.addressOf('2001:db8::1', 4443), '[2001:db8::1]:4443');
    assert.equal(R.fingerprintShown('ab'.repeat(8)), 'ABABABAB ABABABAB');
});

test('a hub found on the network shows its name, address and whether it needs setup', () => {
    assert.deepEqual(R.foundHub({host: 'hub.example', port: 47801, name: 'Home', fingerprint: FP, setup: true}),
        {host: 'hub.example', port: 47801, name: 'Home', address: 'hub.example', fingerprint: FP, setup: true});
    const older = R.foundHub({host: 'hub.example', port: 'x'});
    assert.equal(older.port, 47801);
    assert.equal(older.setup, false);
    assert.equal(older.name, 'Ondaero Hub');
});

test('an older hub offers neither setup nor e-mail sign-in', () => {
    assert.deepEqual(R.hubInfo({name: 'Home', fingerprint: FP}), {name: 'Home', setup: false, emailSignin: false});
    assert.deepEqual(R.hubInfo({name: 'Home', setup: true, email_signin: true}),
        {name: 'Home', setup: true, emailSignin: true});
    assert.deepEqual(R.signInChoices({emailSignin: false}), ['device', 'invited']);
    assert.deepEqual(R.signInChoices({emailSignin: true}), ['device', 'email', 'invited']);
});

test('Welcome opens by itself only the first time, with no hub, no choice and no local tasks', () => {
    assert.equal(R.welcomeNeeded({}), true);
    assert.equal(R.welcomeNeeded({done: true}), false);
    assert.equal(R.welcomeNeeded({shownBefore: true}), false);
    assert.equal(R.welcomeNeeded({hub: {hosts: ['h']}}), false);
    assert.equal(R.welcomeNeeded({localTasks: 2}), false);
});

test('names and e-mails are checked as the hub checks them', () => {
    assert.deepEqual(R.personFields('  Anna ', ' Anna@Example.COM '), {name: 'Anna', email: 'anna@example.com'});
    assert.deepEqual(R.personFields('Anna', ''), {name: 'Anna', email: ''});
    assert.deepEqual(R.personFields('  ', ''), {error: 'name'});
    assert.deepEqual(R.personFields('x'.repeat(41), ''), {error: 'name'});
    assert.deepEqual(R.personFields('Anna', 'not-an-address'), {error: 'email'});
});

test('a profile change sends only what changed; an older hub is told by no e-mail in welcome.me', () => {
    const me = {person_id: 'p', name: 'Anna', email: null};
    assert.equal(R.profileSupported(me), true);
    assert.equal(R.profileSupported({person_id: 'p', name: 'Anna'}), false);
    assert.equal(R.profileSupported(null), false);
    assert.deepEqual(R.profileMessage(me, {name: 'Anna K', email: ''}, 'r1'), {t: 'profile', request_id: 'r1',
        name: 'Anna K'});
    assert.deepEqual(R.profileMessage({...me, email: 'a@b.co'}, {name: 'Anna', email: ''}, 'r2'),
        {t: 'profile', request_id: 'r2', email: ''});
    assert.equal(R.profileMessage(me, {name: 'Anna', email: ''}, 'r3'), null);
});

test('an approval says whose device it is: mine, someone on the hub, or someone new', () => {
    assert.deepEqual(R.approvalBody(false, 'p2'), {allow: false});
    assert.deepEqual(R.approvalBody(true), {allow: true});
    assert.deepEqual(R.approvalBody(true, 'p2'), {allow: true, person_id: 'p2'});
    assert.deepEqual(R.approvalBody(true, {newPerson: ' Ben '}), {allow: true, new_person: 'Ben'});
    assert.throws(() => R.approvalBody(true, {newPerson: ' '}), /name/);
    assert.deepEqual(R.otherPeople([{id: 'me', name: 'Anna'}, {id: 'p2', name: 'Ben'}, {name: 'x'}], 'me'),
        [{id: 'p2', name: 'Ben'}]);
});

test('join requests wait for the approval page until they expire', () => {
    const kept = R.keptJoin({join_id: 'j1', name: 'Laptop', check: '123456', expires_in: 300,
        people: [{id: 'p', name: 'Anna'}]}, 1000);
    assert.equal(kept.until_ms, 301000);
    assert.deepEqual(kept.people, [{id: 'p', name: 'Anna'}]);
    assert.deepEqual(Object.keys(R.pendingJoins({j1: kept}, 2000)), ['j1']);
    assert.deepEqual(R.pendingJoins({j1: kept}, 400000), {});
    assert.deepEqual(R.pendingJoins(null), {});
});

test('setup falls back to joining on an older hub, and says what went wrong otherwise', () => {
    assert.equal(R.setupOutcome(200, {token: 't'}), 'done');
    assert.equal(R.setupOutcome(404, null), 'older');
    assert.equal(R.setupOutcome(405, null), 'older');
    assert.equal(R.setupOutcome(403, null), 'wrongCode');
    assert.equal(R.setupOutcome(409, null), 'alreadySetUp');
    assert.equal(R.setupOutcome(422, null), 'invalid');
    assert.equal(R.setupOutcome(429, null), 'tooManyTries');
    assert.equal(R.setupOutcome(0, null), 'notReached');
});

test('a person invite names the person, and a workspace this person owns', () => {
    assert.deepEqual(R.invitableSpaces([{id: 's1', name: 'Home', role: 'owner'}, {id: 's2', name: 'Work',
        role: 'editor'}]), [{id: 's1', name: 'Home'}]);
    assert.deepEqual(R.personInvite(' Ben ', '', null, 'r'), {t: 'team', op: 'person_invite_create', request_id: 'r',
        name: 'Ben'});
    assert.deepEqual(R.personInvite('Ben', 'Ben@x.org', 's1', 'r'), {t: 'team', op: 'person_invite_create',
        request_id: 'r', name: 'Ben', email: 'ben@x.org', space_id: 's1'});
    assert.throws(() => R.personInvite('', ''), /name/);
    assert.throws(() => R.personInvite('Ben', 'nope'), /email/);
});

test('a hub that says profile or person_invites in its capabilities offers them, even without welcome.me.email', () => {
    const me = {person_id: 'p', name: 'Anna'};
    assert.equal(R.profileSupported(me, {profile: true}), true);
    assert.equal(R.profileSupported(me, {person_invites: true}, 'person_invites'), true);
    assert.equal(R.profileSupported(me, {profile: true}, 'person_invites'), false);
    assert.equal(R.profileSupported(null, {profile: true}), false);
});

test('setup says when the e-mail is taken, apart from a hub already set up', () => {
    assert.equal(R.setupOutcome(409, {error: 'email_taken'}), 'emailTaken');
    assert.equal(R.setupOutcome(409, {error: {code: 'email_taken'}}), 'emailTaken');
    assert.equal(R.setupOutcome(409, {error: 'already_set_up'}), 'alreadySetUp');
    assert.equal(R.errorCode(null), '');
});

test('an invite link with no hosts gets this device\'s address for the hub', () => {
    const fp = 'ab'.repeat(32);
    assert.equal(R.linkWithHosts(`ondaero://join?v=2&c=ABCDEFGHJKLM&fp=${fp}&a=&p=47801&n=Home`, ['hub.example'], 47801),
        `ondaero://join?v=2&c=ABCDEFGHJKLM&fp=${fp}&a=hub.example&p=47801&n=Home`);
    assert.equal(R.linkWithHosts(`ondaero://join?c=ABCDEFGHJKLM&fp=${fp}`, ['2001:db8::1'], 4443),
        `ondaero://join?c=ABCDEFGHJKLM&fp=${fp}&a=2001%3Adb8%3A%3A1&p=4443`);
    const given = `ondaero://join?c=ABCDEFGHJKLM&fp=${fp}&a=other.example&p=47801`;
    assert.equal(R.linkWithHosts(given, ['hub.example']), given);
    assert.equal(R.parseJoinLink(R.linkWithHosts(`ondaero://join?c=ABCDEFGHJKLM&fp=${fp}&a=`, ['h.example'])).hosts[0],
        'h.example');
});

test('the onboarding window leaves for Tasks with a choice made; Cancel leaves it unmade, on Devices', () => {
    for (const how of ['local', 'done', 'move', 'keep'])
        assert.deepEqual(R.welcomeExit(how), {done: true, page: 'tasks'});
    assert.deepEqual(R.welcomeExit('cancel'), {done: false, page: ''});
});

test('Done asks about moving tasks only when there are some', () => {
    assert.equal(R.movePrompt(0), '');
    assert.equal(R.movePrompt(undefined), '');
    assert.equal(R.movePrompt(1), 'Move 1 task from this device to the hub?');
    assert.equal(R.movePrompt(4), 'Move 4 tasks from this device to the hub?');
    assert.equal(R.movePrompt(1, 'account'), 'Move 1 task from this device to your account?');
    assert.equal(R.movePrompt(3, 'account'), 'Move 3 tasks from this device to your account?');
});

test('Welcome offers this device, an Ondaero account (Soon until the cloud opens) and your own server', () => {
    const cards = R.welcomeCards(false);
    assert.deepEqual(cards.map(card => card.id), ['local', 'cloud', 'selfHost']);
    assert.deepEqual(cards.map(card => card.title), ['Only on this device', 'Ondaero account', 'Your own server']);
    assert.deepEqual(cards.map(card => card.badge), ['', 'Soon', 'Self-host']);
    assert.equal(R.welcomeCards(true)[1].badge, '');
    assert.equal(R.welcomeCards()[1].badge, R.CLOUD_READY ? '' : 'Soon');
});

test('the Ondaero account card says the cloud is coming until it is ready, then signs in by e-mail there', () => {
    assert.equal(R.CLOUD_READY, true);
    assert.equal(R.cloudStep(), 'email');
    assert.equal(R.cloudStep(false), 'soon');
    assert.equal(R.cloudStep(true), 'email');
    assert.equal(R.CLOUD_HUB, 'hub.ondaero.com');
    assert.equal(R.CLOUD_PORT, 443);
});

test('your own server connects to a running hub or installs a new one', () => {
    assert.deepEqual(R.selfHostCards().map(card => [card.id, card.title, card.badge]),
        [['connect', 'Connect to my server', ''], ['install', 'Install a new server', '']]);
});

test('a cloud hub link (v=3) names it by its address; a link of another hub is not for it', () => {
    const link = R.parseJoinLink('ondaero://join?v=3&u=https%3A%2F%2Fhub.ondaero.com&c=ABCDEFGHJKLM&n=Ondaero');
    assert.deepEqual(link, {code: 'ABCDEFGHJKLM', cloud: true, url: 'https://hub.ondaero.com', name: 'Ondaero'});
    assert.equal(R.parseJoinLink('ondaero://join?v=3&u=http%3A%2F%2Fhub.example&c=ABCDEFGHJKLM'), null);
    assert.equal(R.parseJoinLink('ondaero://join?v=3&u=https%3A%2F%2Fhub.ondaero.com&c=ABC'), null);
    assert.equal(R.linkMatches(link, {kind: 'cloud', url: 'https://hub.ondaero.com'}), true);
    assert.equal(R.linkMatches(link, {kind: 'cloud', url: 'https://other.example'}), false);
    assert.equal(R.linkMatches(link, {hosts: ['h'], fingerprint: FP}), false);
    const own = R.parseJoinLink(`ondaero://join?v=2&c=ABCDEFGHJKLM&fp=${FP}&a=h`);
    assert.equal(R.linkMatches(own, {hosts: ['h'], fingerprint: FP}), true);
    assert.equal(R.linkMatches(own, {kind: 'cloud', url: 'https://hub.ondaero.com'}), false);
    const given = 'ondaero://join?v=3&u=https%3A%2F%2Fhub.ondaero.com&c=ABCDEFGHJKLM&n=Ondaero';
    assert.equal(R.linkWithHosts(given, ['hub.example']), given);
});

test('a hub that says it does not invite people (a cloud one) is not offered it, whatever welcome.me says', () => {
    const me = {person_id: 'p', name: 'Anna', email: 'anna@example.com'};
    assert.equal(R.profileSupported(me, {person_invites: false}, 'person_invites'), false);
    assert.equal(R.profileSupported(me, {profile: true}, 'person_invites'), true);
    assert.equal(R.profileSupported(me, {person_invites: true}, 'person_invites'), true);
});
