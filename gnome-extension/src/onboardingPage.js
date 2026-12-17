// SPDX-License-Identifier: GPL-3.0-or-later

// Getting onto a hub, in Settings (ondaero onboarding-spec.md, C1–C7): Welcome and its steps (this computer only, join
// a hub, set up a new hub), found on the network or by address, set up with the setup code or joined with a code from
// another device, an invite or an e-mail; then, once, moving the tasks made before. And the approval page a device
// asking to join opens from its notification (Review…), where whose device it is is chosen. Each is a page over
// Devices (window.push_subpage). Settings' process only; the rules are in onboardingRules.js.

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import * as HubLink from './hubLink.js';
import * as R from './onboardingRules.js';
import {encode} from './qr.js';
import {asTyped, emptyState, say} from './prefsStyle.js';
import {onClose} from './windowScope.js';

export const HUB_README = 'https://github.com/ondaero/ondaero-hub#readme';
const GET_HUB = 'git clone https://github.com/ondaero/ondaero-hub && cd ondaero-hub';
const START_HUB = 'docker compose up -d';
const HUB_LOG = 'docker compose logs hub';

/** This computer's name on the hub's list of devices. */
export function deviceName() {
    return HubLink.readConfig('device-name.txt').trim() || GLib.get_host_name();
}

/** A PROBLEMS key (or an Error) in words; null for a step given up. */
export function problem(e) {
    const key = e?.message ?? e;
    if (key === 'cancelled')
        return null;
    return HubLink.PROBLEMS[key] ?? HubLink.PROBLEMS.notReached;
}

/** A button that puts `text` on the clipboard, and says so for a moment. */
export function copyButton(window, text, label = 'Copy') {
    const button = new Gtk.Button({label, valign: Gtk.Align.CENTER});
    button.connect('clicked', () => {
        window.get_display().get_clipboard().set(text());
        button.label = 'Copied';
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
            button.label = label;
            return GLib.SOURCE_REMOVE;
        });
    });
    return button;
}

/** `text` as a QR code another device's camera reads: dark on light whatever the theme, with its quiet zone. */
export function qrPicture(text, pixels = 200) {
    let code = null;
    try {
        code = encode(text);
    } catch {}
    const area = new Gtk.DrawingArea({content_width: pixels, content_height: pixels, halign: Gtk.Align.CENTER,
        margin_top: 12, margin_bottom: 12, visible: Boolean(code)});
    area.set_draw_func((_area, cr, width, height) => {
        if (!code)
            return;
        const modules = code.size + 8;
        const scale = Math.max(1, Math.floor(Math.min(width, height) / modules));
        const x0 = Math.floor((width - scale * modules) / 2), y0 = Math.floor((height - scale * modules) / 2);
        cr.setSourceRGB(1, 1, 1);
        cr.rectangle(x0, y0, scale * modules, scale * modules);
        cr.fill();
        cr.setSourceRGB(0, 0, 0);
        code.dark.forEach((row, y) => row.forEach((dark, x) => {
            if (dark)
                cr.rectangle(x0 + (x + 4) * scale, y0 + (y + 4) * scale, scale, scale);
        }));
        cr.fill();
        cr.$dispose();
    });
    return area;
}

/**
 * The rows that show a code made for a new device or person: the code, its QR, the link with Copy, and `note`. Added
 * to `group`; returned so they can be taken off.
 */
export function codeRows(window, group, {code, link, note = ''}) {
    const codeRow = new Adw.ActionRow({title: HubLink.shown(code), subtitle: note, title_selectable: true,
        css_classes: ['property']});
    const qr = new Adw.PreferencesRow({activatable: false, child: qrPicture(link)});
    const linkRow = asTyped(() => new Adw.ActionRow({title: say('Link'), subtitle: link, subtitle_selectable: true,
        use_markup: false}));
    linkRow.add_suffix(copyButton(window, () => link, say('Copy')));
    for (const row of [codeRow, qr, linkRow])
        group.add(row);
    return [codeRow, qr, linkRow];
}

/** A page over Settings' pages: its header with a back button of its own, and a preferences page to fill. */
function subpage(title) {
    const body = new Adw.PreferencesPage();
    const view = new Adw.ToolbarView({content: body});
    const header = new Adw.HeaderBar({show_back_button: false});
    view.add_top_bar(header);
    const navigation = new Adw.NavigationPage({title: say(title), child: view});
    return {body, header, navigation};
}

function row(title, subtitle, iconName, then) {
    const made = new Adw.ActionRow({title, subtitle, activatable: true});
    if (iconName)
        made.add_prefix(new Gtk.Image({icon_name: iconName, icon_size: Gtk.IconSize.LARGE}));
    made.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
    made.connect('activated', then);
    return made;
}

/**
 * Welcome (C1) and the steps after it, over Devices. `shared.link` is the Tasks page's line (moving the tasks made
 * before), `shared.hubChanged()` draws Devices again once joined. `settings`' onboarding-done says a choice was made.
 */
export function openWelcome(window, settings, shared = {}) {
    const {body, header, navigation} = subpage('Welcome');
    const toast = title => window.add_toast?.(new Adw.Toast({title}));
    let groups = [];
    let cancellable = null;
    const history = [];
    const add = group => {
        body.add(group);
        groups.push(group);
        return group;
    };
    const stop = () => {
        cancellable?.cancel();
        cancellable = null;
    };
    const clear = () => {
        stop();
        for (const group of groups)
            body.remove(group);
        groups = [];
    };
    const back = new Gtk.Button({icon_name: 'go-previous-symbolic', tooltip_text: say('Back')});
    header.pack_start(back);
    const go = (step, ...args) => {
        history.push([step, args]);
        clear();
        step(...args);
    };
    back.connect('clicked', () => {
        history.pop();
        const previous = history.pop();
        if (previous)
            go(previous[0], ...previous[1]);
        else
            window.pop_subpage();
    });
    navigation.connect('hidden', clear);
    onClose(window, stop);
    const started = () => {
        stop();
        cancellable = new Gio.Cancellable();
        return cancellable;
    };
    // A row saying how it goes (an error, a number to compare), with the step's button.
    const statusRow = (label, css = ['suggested-action']) => {
        const status = new Adw.ActionRow({title: '', visible: true});
        const button = new Gtk.Button({label, valign: Gtk.Align.CENTER, css_classes: css});
        status.add_suffix(button);
        const tell = (title, busy = false) => {
            status.title = title ?? '';
            button.sensitive = !busy;
        };
        return {status, button, tell};
    };

    // The hub chosen: its name, address and (Advanced) the certificate it showed.
    const hubHeader = (hub, title) => {
        const group = add(asTyped(() => new Adw.PreferencesGroup({title: say(title),
            description: `${hub.name} • ${R.addressOf(hub.host, hub.port)}`})));
        const advanced = new Adw.ExpanderRow({title: 'Advanced', subtitle: 'For checking that this is your hub'});
        const fingerprint = new Adw.ActionRow({title: 'Certificate fingerprint', subtitle_selectable: true,
            css_classes: ['property']});
        asTyped(() => {
            fingerprint.subtitle = R.fingerprintShown(hub.fingerprint);
        });
        advanced.add_row(fingerprint);
        group.add(advanced);
        return group;
    };

    const welcome = () => {
        const intro = add(new Adw.PreferencesGroup());
        intro.add(emptyState('Welcome to Ondaero', 'Tasks, notes and your devices, in sync.',
            'emblem-synchronizing-symbolic'));
        const choices = add(new Adw.PreferencesGroup());
        choices.add(row('Use on this device only', 'Everything stays here. You can connect a hub later.',
            'computer-symbolic', () => {
                settings.set_boolean('onboarding-done', true);
                window.pop_subpage();
                window.visible_page_name = 'tasks';
            }));
        choices.add(row('Join a hub', 'Sign in to a hub you or your family already use.', 'network-workgroup-symbolic',
            () => go(find, 'join')));
        choices.add(row('Set up a new hub', 'Run Ondaero Hub on a home server, a Raspberry Pi or a NAS.',
            'network-server-symbolic', () => go(install)));
    };

    const install = () => {
        const group = add(new Adw.PreferencesGroup({title: 'Set up a new hub',
            description: 'On the computer that will be the hub, with Docker installed:'}));
        const step = (title, command, copy) => {
            const made = asTyped(() => new Adw.ActionRow({title: say(title), subtitle: command, subtitle_selectable: true,
                use_markup: false}));
            if (copy)
                made.add_suffix(copyButton(window, () => command, say('Copy command')));
            group.add(made);
        };
        step('1. Get Ondaero Hub', GET_HUB, false);
        step('2. Start it', START_HUB, true);
        step('3. Find the setup code in its log', HUB_LOG, false);
        const readme = new Adw.ActionRow({title: 'Hub instructions', subtitle: 'Other ways to run it, and updates',
            activatable: true});
        readme.add_suffix(new Gtk.Image({icon_name: 'adw-external-link-symbolic'}));
        readme.connect('activated', () => new Gtk.UriLauncher({uri: HUB_README}).launch(window, null, null));
        group.add(readme);
        const next = add(new Adw.PreferencesGroup());
        const {status, button} = statusRow('Continue');
        status.title = 'Is the hub running?';
        button.connect('clicked', () => go(find, 'setup'));
        next.add(status);
    };

    // C2: hubs found on this network, or an address, or a pasted link.
    const find = mode => {
        const found = add(new Adw.PreferencesGroup({title: 'Find your hub',
            description: 'Hubs on this network are listed here.'}));
        const again = new Gtk.Button({icon_name: 'view-refresh-symbolic', valign: Gtk.Align.CENTER,
            css_classes: ['flat'], tooltip_text: say('Search again')});
        found.set_header_suffix(again);
        let rows = [];
        const typed = add(new Adw.PreferencesGroup({title: 'Enter address',
            description: 'A host, host:port or https://host (port 47801 unless you changed it), or a link from ' +
                'another device.'}));
        const address = new Adw.EntryRow({title: 'Address or link', show_apply_button: true});
        typed.add(address);
        const status = new Adw.ActionRow({title: '', visible: false});
        typed.add(status);

        // A hub reached (`probing` one): set up if it is new, else signed in to; with a link, joined with its code.
        const reach = async (probing, link = null) => {
            const current = started();
            status.visible = true;
            status.title = 'Asking the hub\u2026';
            try {
                const hub = await probing(current);
                if (current !== cancellable)
                    return;
                if (link)
                    go(code, hub, 'device', link.code);
                else if (hub.setup)
                    go(setup, hub);
                else
                    go(signIn, hub, mode === 'setup' ? 'This hub is already set up. Sign in to it.' : '');
            } catch (e) {
                if (current !== cancellable)
                    return;
                const words = problem(e);
                status.visible = Boolean(words);
                status.title = words ?? '';
            }
        };
        const typedIn = () => {
            const text = address.text.trim();
            const link = R.parseJoinLink(text);
            if (!text) {
                status.visible = true;
                status.title = 'Enter the hub\u2019s address first';
            } else if (link) {
                reach(current => HubLink.probeAny(link.hosts.map(host => ({host, port: link.port})), link.fingerprint,
                    current), link);
            } else {
                reach(current => HubLink.probeAddress(text, current));
            }
        };
        address.connect('apply', typedIn);
        address.connect('entry-activated', typedIn);

        const search = async () => {
            for (const made of rows)
                found.remove(made);
            const looking = new Adw.ActionRow({title: 'Looking for hubs…'});
            looking.add_suffix(new Gtk.Spinner({spinning: true, valign: Gtk.Align.CENTER}));
            rows = [looking];
            found.add(looking);
            again.sensitive = false;
            const hubs = (await HubLink.discover()).map(R.foundHub);
            // Gone meanwhile (Back, another step): nothing to draw into.
            if (!groups.includes(found))
                return;
            again.sensitive = true;
            found.remove(looking);
            rows = [];
            for (const hub of hubs) {
                const made = asTyped(() => new Adw.ActionRow({title: hub.name, subtitle: hub.address,
                    use_markup: false, activatable: true}));
                if (hub.setup) {
                    made.add_suffix(new Gtk.Label({label: say('New hub — needs setup'), valign: Gtk.Align.CENTER,
                        css_classes: ['caption-heading', 'accent']}));
                }
                made.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
                made.connect('activated', () => reach(current => HubLink.probe(hub.host, hub.port, '', current)));
                rows.push(made);
                found.add(made);
            }
            if (!hubs.length) {
                const none = new Adw.ActionRow({title: 'No hub answered on this network',
                    subtitle: 'Enter its address below, or search again'});
                rows.push(none);
                found.add(none);
            }
        };
        again.connect('clicked', search);
        search();
    };

    // C3: a hub in setup, set up from here.
    const setup = hub => {
        hubHeader(hub, 'Set up a new hub');
        const form = add(new Adw.PreferencesGroup({description: 'The setup code is shown in the hub’s log: ' +
            `${HUB_LOG}`}));
        const codeRow = new Adw.EntryRow({title: 'Setup code'});
        const name = new Adw.EntryRow({title: 'Your name'});
        const realName = GLib.get_real_name();
        if (realName && realName !== 'Unknown')
            name.text = realName;
        const email = new Adw.EntryRow({title: 'E-mail (optional)', input_purpose: Gtk.InputPurpose.EMAIL});
        const hubName = new Adw.EntryRow({title: 'Hub name', text: hub.name});
        for (const made of [codeRow, name, email, hubName])
            form.add(made);
        const end = add(new Adw.PreferencesGroup());
        const {status, button, tell} = statusRow('Set up');
        end.add(status);
        const submit = async () => {
            if (R.codeKind(codeRow.text) !== 'device') {
                tell('Type the 12-letter setup code');
                return;
            }
            const fields = R.personFields(name.text, email.text);
            if (fields.error) {
                tell(fields.error === 'name' ? 'Enter your name, up to 40 letters' : 'Check the e-mail, or leave it empty');
                return;
            }
            const current = started();
            tell('Setting up the hub…', true);
            try {
                const kept = await HubLink.setupHub(hub, {code: codeRow.text, hubName: hubName.text.trim().slice(0, 40),
                    ownerName: fields.name, ownerEmail: fields.email}, deviceName(), current);
                if (current === cancellable)
                    go(done, kept);
            } catch (e) {
                if (current !== cancellable)
                    return;
                // Someone set it up meanwhile (another device was first): signing in is what is left.
                if (e.message === 'alreadySetUp')
                    go(signIn, hub, HubLink.PROBLEMS.alreadySetUp);
                else
                    tell(problem(e));
            }
        };
        button.connect('clicked', submit);
        codeRow.connect('entry-activated', submit);
    };

    // C4: an existing hub, and how to sign in to it.
    const signIn = (hub, note = '') => {
        hubHeader(hub, 'Join a hub');
        const choices = add(new Adw.PreferencesGroup({description: note}));
        for (const choice of R.signInChoices(hub)) {
            if (choice === 'device') {
                choices.add(row('Code from another device', 'On a device already connected, open Devices → ' +
                    'Add a device.', 'phone-symbolic', () => go(code, hub, 'device', '')));
            } else if (choice === 'email') {
                choices.add(row('Code by e-mail', 'A code sent to the e-mail of your profile on this hub.',
                    'mail-unread-symbolic', () => go(byEmail, hub)));
            } else {
                choices.add(row('I was invited', 'The code from your invite e-mail, or from the person who invited ' +
                    'you.', 'contact-new-symbolic', () => go(code, hub, 'invited', '')));
            }
        }
    };

    // A 12-letter code or a pasted link: another device's (someone says yes there) or an invite's (in at once).
    const code = (hub, kind, given) => {
        hubHeader(hub, kind === 'invited' ? 'I was invited' : 'Code from another device');
        const form = add(new Adw.PreferencesGroup({description: kind === 'invited'
            ? 'Type the code from your invite, or paste its link.'
            : 'On a device already connected, open Devices → Add a device. Type the 12-letter code it shows, or ' +
                'paste its link.'}));
        const entry = new Adw.EntryRow({title: 'Code or link', text: given});
        form.add(entry);
        const end = add(new Adw.PreferencesGroup());
        const {status, button, tell} = statusRow('Join');
        end.add(status);
        const submit = async () => {
            const link = R.parseJoinLink(entry.text);
            if (link && link.fingerprint !== hub.fingerprint) {
                tell(HubLink.PROBLEMS.otherHub);
                return;
            }
            const typed = link?.code ?? R.normal(entry.text);
            if (R.codeKind(typed) !== 'device') {
                tell('Type the 12-letter code, or paste the link');
                return;
            }
            const current = started();
            tell('Joining…', true);
            try {
                const kept = await HubLink.joinHub(hub, typed, check => {
                    if (current === cancellable)
                        tell(`Confirm on your other device: it shows ${R.formatCheck(check)}`, true);
                }, deviceName(), current);
                if (current === cancellable)
                    go(done, kept);
            } catch (e) {
                if (current === cancellable)
                    tell(problem(e));
            }
        };
        button.connect('clicked', submit);
        entry.connect('entry-activated', submit);
        if (given)
            submit();
    };

    // A code by e-mail: asked for, then typed.
    const byEmail = hub => {
        hubHeader(hub, 'Code by e-mail');
        const form = add(new Adw.PreferencesGroup());
        const email = new Adw.EntryRow({title: 'E-mail', input_purpose: Gtk.InputPurpose.EMAIL});
        form.add(email);
        const ask = statusRow('Send code', []);
        form.add(ask.status);
        const second = add(new Adw.PreferencesGroup({visible: false}));
        const entry = new Adw.EntryRow({title: 'Code by e-mail'});
        second.add(entry);
        const signInRow = statusRow('Sign in');
        second.add(signInRow.status);
        const send = async () => {
            if (!R.emailValid(email.text)) {
                ask.tell('Check the e-mail');
                return;
            }
            const current = started();
            ask.tell('Sending…', true);
            try {
                await HubLink.emailCode(hub, email.text.trim().toLowerCase(), current);
                if (current !== cancellable)
                    return;
                ask.tell('If this e-mail belongs to someone on this hub, a code is on its way');
                ask.button.label = 'Send again';
                second.visible = true;
                entry.grab_focus();
            } catch (e) {
                if (current === cancellable)
                    ask.tell(problem(e));
            }
        };
        const submit = async () => {
            if (R.codeKind(entry.text) !== 'email') {
                signInRow.tell('Type the 8-letter code from the e-mail');
                return;
            }
            const current = started();
            signInRow.tell('Signing in…', true);
            try {
                const kept = await HubLink.joinHub(hub, entry.text, null, deviceName(), current);
                if (current === cancellable)
                    go(done, kept);
            } catch (e) {
                if (current === cancellable)
                    signInRow.tell(problem(e));
            }
        };
        ask.button.connect('clicked', send);
        email.connect('entry-activated', send);
        signInRow.button.connect('clicked', submit);
        entry.connect('entry-activated', submit);
    };

    // C5: connected; once, whether the tasks made here before go to the hub.
    const done = kept => {
        history.length = 0;
        back.visible = false;
        settings.set_boolean('onboarding-done', true);
        shared.hubChanged?.();
        shared.link?.connectNow();
        const intro = add(new Adw.PreferencesGroup());
        intro.add(asTyped(() => emptyState(say('Connected to %s.').replace('%s', kept.name || 'Ondaero Hub'),
            say('This computer syncs with your other devices now.'), 'emblem-ok-symbolic')));
        const end = add(new Adw.PreferencesGroup());
        const buttons = new Gtk.Box({spacing: 12, halign: Gtk.Align.CENTER});
        const tasks = new Gtk.Button({label: 'Open tasks', css_classes: ['pill']});
        const finish = new Gtk.Button({label: 'Done', css_classes: ['pill', 'suggested-action']});
        tasks.connect('clicked', () => {
            window.pop_subpage();
            window.visible_page_name = 'tasks';
        });
        finish.connect('clicked', () => window.pop_subpage());
        buttons.append(tasks);
        buttons.append(finish);
        end.add(buttons);

        const count = HubLink.localTasksKept();
        if (!count || !shared.link)
            return;
        const dialog = new Adw.AlertDialog({
            heading: count === 1 ? 'Move 1 task from this device to the hub?'
                : `Move ${count} tasks from this device to the hub?`,
            body: 'Keep leaves them on this computer, in the On this device list of Tasks.',
        });
        dialog.add_response('keep', 'Keep on this device');
        dialog.add_response('move', 'Move');
        dialog.set_response_appearance('move', Adw.ResponseAppearance.SUGGESTED);
        dialog.set_default_response('move');
        dialog.set_close_response('keep');
        dialog.connect('response', (_dialog, response) => {
            if (response !== 'move')
                return;
            shared.link.moveLocalSoon(moved => toast(moved ? `Moved to the hub: ${moved}`
                : 'No list on the hub takes them. Move them later from Tasks'));
        });
        dialog.present(window);
    };

    go(welcome);
    window.push_subpage(navigation);
}

/** The join request `joinId` the island kept for this page (join-review.json), if it still waits. */
function keptRequest(joinId) {
    let kept = {};
    try {
        kept = JSON.parse(HubLink.readConfig('join-review.json') || '{}');
    } catch {}
    return R.pendingJoins(kept)[joinId] ?? null;
}

function forgetRequest(joinId) {
    let kept = {};
    try {
        kept = JSON.parse(HubLink.readConfig('join-review.json') || '{}');
    } catch {}
    kept = R.pendingJoins(kept);
    delete kept[joinId];
    HubLink.writeConfig('join-review.json', JSON.stringify(kept));
}

/**
 * C7: a device asking to join (`joinId`, from the notification's Review…), with whose device it is: mine (the
 * default), someone on the hub, or someone new. Then Allow or Deny.
 */
export function openApproval(window, joinId, shared = {}) {
    const toast = title => window.add_toast?.(new Adw.Toast({title}));
    const request = keptRequest(joinId);
    if (!request) {
        toast('This device is no longer waiting. Ask it to try again');
        return;
    }
    const {body, header, navigation} = subpage('New device');
    const back = new Gtk.Button({icon_name: 'go-previous-symbolic', tooltip_text: say('Back')});
    back.connect('clicked', () => window.pop_subpage());
    header.pack_start(back);

    const top = new Adw.PreferencesGroup();
    body.add(top);
    top.add(asTyped(() => emptyState(say('%s wants to join. It shows %c.').replace('%c', R.formatCheck(request.check))
        .replace('%s', request.name), say('Allow it only if the number on it is the same.'),
    'computer-symbolic')));

    const whose = new Adw.PreferencesGroup({title: 'Whose device is it?'});
    body.add(whose);
    let first = null;
    const choices = [];
    const choice = (title, value, typed = false) => {
        const check = new Gtk.CheckButton({valign: Gtk.Align.CENTER, group: first});
        first ??= check;
        const made = typed ? asTyped(() => new Adw.ActionRow({title, use_markup: false, activatable_widget: check}))
            : new Adw.ActionRow({title, activatable_widget: check});
        made.add_prefix(check);
        whose.add(made);
        choices.push([check, value]);
        return check;
    };
    choice('Mine', 'mine').active = true;
    const me = shared.link?.me?.person_id ?? '';
    for (const person of R.otherPeople(request.people, me))
        choice(person.name, person.id, true);
    const someoneNew = choice('Someone new…', 'new');
    const newName = new Adw.EntryRow({title: 'Name', sensitive: false});
    whose.add(newName);
    someoneNew.connect('notify::active', () => {
        newName.sensitive = someoneNew.active;
        if (someoneNew.active)
            newName.grab_focus();
    });

    const end = new Adw.PreferencesGroup();
    body.add(end);
    const status = new Adw.ActionRow({title: ''});
    const deny = new Gtk.Button({label: 'Deny', valign: Gtk.Align.CENTER, css_classes: ['destructive-action']});
    const allow = new Gtk.Button({label: 'Allow', valign: Gtk.Align.CENTER, css_classes: ['suggested-action']});
    status.add_suffix(deny);
    status.add_suffix(allow);
    end.add(status);

    let waiting = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(1000, request.until_ms - Date.now()), () => {
        waiting = 0;
        status.title = 'This device is no longer waiting. Ask it to try again';
        allow.sensitive = false;
        deny.sensitive = false;
        return GLib.SOURCE_REMOVE;
    });
    navigation.connect('hidden', () => {
        if (waiting)
            GLib.source_remove(waiting);
        waiting = 0;
    });

    const answer = async yes => {
        let who = 'mine';
        if (yes) {
            const picked = choices.find(([check]) => check.active)?.[1] ?? 'mine';
            who = picked === 'new' ? {newPerson: newName.text} : picked;
            try {
                R.approvalBody(true, who);
            } catch {
                status.title = 'Type the new person’s name';
                return;
            }
        }
        allow.sensitive = deny.sensitive = false;
        status.title = 'Telling the hub…';
        const said = await HubLink.answerJoin(joinId, yes, who);
        if (said === 200 || said === 404 || said === 410) {
            forgetRequest(joinId);
            toast(said !== 200 ? 'This device is no longer waiting. Ask it to try again'
                : yes ? 'Allowed: the new device joins now' : 'Denied');
            window.pop_subpage();
            return;
        }
        allow.sensitive = deny.sensitive = true;
        status.title = said === 400 ? 'That person is no longer on the hub. Choose another'
            : said === 403 ? 'Only an owner device can allow this'
                : 'The hub did not answer. Try again';
    };
    allow.connect('clicked', () => answer(true));
    deny.connect('clicked', () => answer(false));
    window.push_subpage(navigation);
}
