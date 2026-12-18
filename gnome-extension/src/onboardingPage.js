// SPDX-License-Identifier: GPL-3.0-or-later

// Getting onto a hub, in Settings (ondaero onboarding-spec.md, C1–C7; welcome-v2-spec.md; cloud-hub-design.md §3,
// §8): Welcome and its steps (only on this device, an Ondaero account: e-mail, its six-digit code and, for an account
// with devices, a yes on one of them; your own server: join a hub or set up a new one), found on the network or by
// address, set up with the setup code or joined with a code from another device, an invite or an e-mail; then,
// once, moving the tasks made before: a screen of its own over the whole window, each step a page with Back. And the
// approval page a device asking to join opens from its notification (Review…), where whose device it is is chosen,
// over Devices. Both window.push_subpage. Settings' process only; the rules are in onboardingRules.js.

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import * as C from './cloudRules.js';
import * as HubLink from './hubLink.js';
import * as R from './onboardingRules.js';
import {encode} from './qr.js';
import {languageChoice} from './languageRules.js';
import {asTyped, emptyState, say} from './prefsStyle.js';
import {wanted} from './ruPatch.js';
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

let badgeStyled = false;

/** A small pill beside a title: "Soon", "Self-host", "New hub — needs setup". */
export function badge(text) {
    if (!badgeStyled) {
        badgeStyled = true;
        const provider = new Gtk.CssProvider();
        provider.load_from_string('.ondaero-badge { border-radius: 999px; padding: 1px 8px; ' +
            'background-color: alpha(currentColor, 0.12); }');
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), provider,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    }
    return new Gtk.Label({label: text, valign: Gtk.Align.CENTER, css_classes: ['caption-heading', 'accent',
        'ondaero-badge']});
}

/**
 * Large cards to choose from (Welcome's, Your own server's): {id, title, subtitle, icon, badge} from onboardingRules,
 * each with its badge beside the title; `then(id)` when one is chosen.
 */
function cardList(cards, then) {
    const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list']});
    for (const card of cards) {
        const line = new Gtk.Box({spacing: 12, margin_top: 12, margin_bottom: 12, margin_start: 12, margin_end: 12});
        line.append(new Gtk.Image({icon_name: card.icon, icon_size: Gtk.IconSize.LARGE}));
        const words = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 3, hexpand: true,
            valign: Gtk.Align.CENTER});
        const top = new Gtk.Box({spacing: 8});
        top.append(new Gtk.Label({label: card.title, xalign: 0, wrap: true, css_classes: ['heading']}));
        if (card.badge)
            top.append(badge(card.badge));
        words.append(top);
        words.append(new Gtk.Label({label: card.subtitle, xalign: 0, wrap: true, css_classes: ['dim-label', 'caption']}));
        line.append(words);
        line.append(new Gtk.Image({icon_name: 'go-next-symbolic'}));
        const made = new Gtk.ListBoxRow({child: line, activatable: true});
        made._cardId = card.id;
        list.append(made);
    }
    list.connect('row-activated', (_list, chosen) => then(chosen._cardId));
    return list;
}

/** The extension's icon for Welcome's hero (isle-logo.png beside prefs.js); null when it can't be read. */
function logoTexture(path) {
    if (!path)
        return null;
    try {
        return Gdk.Texture.new_from_file(Gio.File.new_for_path(GLib.build_filenamev([path, 'isle-logo.png'])));
    } catch {
        return null;
    }
}

/** One step of the onboarding: a navigation page with its header (Back from the steps' own view) and a page to fill. */
function stepPage(title, back = true) {
    const body = new Adw.PreferencesPage();
    const view = new Adw.ToolbarView({content: body});
    view.add_top_bar(new Adw.HeaderBar({show_back_button: back}));
    const page = new Adw.NavigationPage({title: say(title), child: view, can_pop: back});
    return {page, body, view};
}

/** A step's main button, large and centred, with a line above it saying how it goes (an error, what happens). */
function primaryArea(label) {
    const group = new Adw.PreferencesGroup();
    const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 12, margin_top: 12});
    const status = new Gtk.Label({label: '', wrap: true, justify: Gtk.Justification.CENTER, visible: false,
        css_classes: ['dim-label']});
    const button = new Gtk.Button({label, halign: Gtk.Align.CENTER, css_classes: ['pill', 'suggested-action']});
    box.append(status);
    box.append(button);
    group.add(box);
    const tell = (text, busy = false) => {
        status.label = text ?? '';
        status.visible = Boolean(text);
        button.sensitive = !busy;
    };
    return {group, button, status, tell};
}

/**
 * Welcome (C1) and the steps after it, as a screen of their own: one page over the whole Settings window (no page
 * list, no other pages), holding a navigation view of its own whose pages are the steps, each with its header, Back
 * and title. It leaves (Only on this device, Use on this device, Done, Move or Keep) for Settings on Tasks, or with
 * `cancel` (opened from Devices) back to Devices; a window closed meanwhile opens on Settings next time (prefs-page is
 * read once). `shared.link` is the Tasks page's line (moving the tasks made before), `shared.hubChanged()` draws
 * Devices again once joined, `shared.path` is where the extension's icon is. `settings`' onboarding-done says a
 * choice was made.
 */
export function openWelcome(window, settings, shared = {}, {cancel = false} = {}) {
    const toast = title => window.add_toast?.(new Adw.Toast({title}));
    const steps = new Adw.NavigationView();
    const screen = new Adw.NavigationPage({title: say('Welcome'), child: steps, can_pop: false});
    let cancellable = null;
    const stop = () => {
        cancellable?.cancel();
        cancellable = null;
    };
    const started = () => {
        stop();
        cancellable = new Gio.Cancellable();
        return cancellable;
    };
    // Back (or Escape, or a swipe) from a step gives up what it was doing: a join waiting for the other device too.
    steps.connect('popped', stop);
    onClose(window, stop);
    let left = false;
    const leave = how => {
        if (left)
            return;
        left = true;
        stop();
        const exit = R.welcomeExit(how);
        if (exit.done)
            settings.set_boolean('onboarding-done', true);
        window.pop_subpage();
        if (exit.page)
            window.visible_page_name = exit.page;
    };
    // The next step: what the one before started gives way, then its page goes on top.
    const go = (step, ...args) => {
        stop();
        steps.push(step(...args));
    };

    // The hub chosen: its name, address and (Advanced) the certificate it showed; a cloud hub's name and address (its
    // certificate is checked by the system, not shown).
    const hubHeader = (body, hub) => {
        if (C.isCloud(hub)) {
            const group = asTyped(() => new Adw.PreferencesGroup({title: hub.name || 'Ondaero',
                description: hub.url.replace(/^https:\/\//, '')}));
            body.add(group);
            return group;
        }
        const group = asTyped(() => new Adw.PreferencesGroup({title: hub.name,
            description: R.addressOf(hub.host, hub.port)}));
        const advanced = new Adw.ExpanderRow({title: 'Advanced', subtitle: 'For checking that this is your hub'});
        const fingerprint = new Adw.ActionRow({title: 'Certificate fingerprint', subtitle_selectable: true,
            css_classes: ['property']});
        asTyped(() => {
            fingerprint.subtitle = R.fingerprintShown(hub.fingerprint);
        });
        advanced.add_row(fingerprint);
        group.add(advanced);
        body.add(group);
        return group;
    };

    // The cloud: open in this build, or Settings' hidden cloud-url names a cloud hub to try (cloudRules.js).
    const cloudOverride = settings.get_string('cloud-url');
    HubLink.setMailLanguage(wanted(languageChoice(settings.get_string('language'))));
    const cloudReady = C.cloudReady(cloudOverride);

    // C1 (Welcome v2): the extension's icon, its name and one line, then the three ways to start as large cards.
    const chosen = id => {
        if (id === 'local')
            leave('local');
        else if (id === 'cloud')
            go(cloudReady ? cloudEmail : cloud);
        else
            go(selfHost);
    };
    const welcome = () => {
        const header = new Adw.HeaderBar({show_title: false});
        if (cancel) {
            const back = new Gtk.Button({label: 'Cancel'});
            back.connect('clicked', () => leave('cancel'));
            header.pack_start(back);
        }
        const cards = cardList(R.welcomeCards(cloudReady), chosen);
        const logo = logoTexture(shared.path);
        const hero = new Adw.StatusPage({title: 'Welcome to Ondaero', description: 'Your tasks and notes on every device.',
            ...logo ? {paintable: logo} : {icon_name: 'emblem-synchronizing-symbolic'},
            child: new Adw.Clamp({maximum_size: 440, child: cards}), vexpand: true});
        const view = new Adw.ToolbarView({content: hero});
        view.add_top_bar(header);
        return new Adw.NavigationPage({title: say('Welcome'), child: view, can_pop: false});
    };

    // Card 2: the Ondaero account. Until the cloud opens, a page that says so, with this device or your own server;
    // once it is open, cloudEmail.
    const cloud = () => {
        const {page, body} = stepPage('Ondaero account');
        const group = new Adw.PreferencesGroup();
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 24, margin_top: 12});
        box.append(new Gtk.Label({label: 'Ondaero’s cloud is being prepared. Until then, use Ondaero on this device ' +
            'or connect your own server — your tasks can move to the account later.',
        wrap: true, justify: Gtk.Justification.CENTER}));
        const buttons = new Gtk.Box({spacing: 12, halign: Gtk.Align.CENTER});
        const own = new Gtk.Button({label: 'Your own server', css_classes: ['pill']});
        own.connect('clicked', () => go(selfHost));
        const here = new Gtk.Button({label: 'Use on this device', css_classes: ['pill', 'suggested-action']});
        here.connect('clicked', () => leave('local'));
        buttons.append(own);
        buttons.append(here);
        box.append(buttons);
        group.add(box);
        body.add(group);
        return page;
    };

    // Card 2, the cloud open: the e-mail (the account's, or a new one's), then its six-digit code.
    const cloudEmail = () => {
        const {page, body} = stepPage('Ondaero account');
        const form = new Adw.PreferencesGroup({description: 'Sign in or create your account with your e-mail. ' +
            'A 6-digit code is sent to it.'});
        body.add(form);
        const email = new Adw.EntryRow({title: 'E-mail', input_purpose: Gtk.InputPurpose.EMAIL});
        form.add(email);
        const {group: end, button, tell} = primaryArea('Continue');
        body.add(end);
        // Sign-up closed and no account at this address: the other two ways to start, as on the "Soon" page.
        const closed = new Adw.PreferencesGroup({visible: false});
        const others = new Gtk.Box({spacing: 12, halign: Gtk.Align.CENTER});
        const own = new Gtk.Button({label: 'Your own server', css_classes: ['pill']});
        own.connect('clicked', () => go(selfHost));
        const here = new Gtk.Button({label: 'Use on this device', css_classes: ['pill']});
        here.connect('clicked', () => leave('local'));
        others.append(own);
        others.append(here);
        closed.add(others);
        body.add(closed);
        email.connect('changed', () => (closed.visible = false));
        const send = async () => {
            if (!R.emailValid(email.text)) {
                tell('Check the e-mail');
                return;
            }
            const address = email.text.trim().toLowerCase();
            const current = started();
            tell('Asking Ondaero…', true);
            try {
                const hub = await HubLink.probeCloud(C.cloudOrigin(cloudOverride).url, current);
                if (current !== cancellable)
                    return;
                await HubLink.emailCode(hub, address, current);
                if (current !== cancellable)
                    return;
                tell('');
                go(cloudCode, hub, address, false);
            } catch (e) {
                if (current !== cancellable)
                    return;
                tell(problem(e));
                closed.visible = e.message === 'signupClosed';
            }
        };
        button.connect('clicked', send);
        email.connect('entry-activated', send);
        return page;
    };

    // The code sent to `address`: in at once (a new account, or one with no device yet), else a yes on one of the
    // account's devices (cloudWaiting). `recover`: a new code alone, once the hub allows it (no device to say yes).
    const cloudCode = (hub, address, recover) => {
        const {page, body} = stepPage(recover ? 'Sign in with a new code' : 'Ondaero account');
        const line = recover
            ? say('Enter the new 6-digit code sent to this e-mail. It signs this computer in without your other devices.')
            : say('Enter the 6-digit code sent to this e-mail. It works for 10 minutes.');
        const form = asTyped(() => new Adw.PreferencesGroup({title: address, description: line}));
        body.add(form);
        const entry = new Adw.EntryRow({title: 'Code', input_purpose: Gtk.InputPurpose.DIGITS});
        form.add(entry);
        const again = new Gtk.Button({label: 'Send a new code', valign: Gtk.Align.CENTER, css_classes: ['flat']});
        form.set_header_suffix(again);
        const {group: end, button, tell} = primaryArea('Sign in');
        body.add(end);
        again.connect('clicked', async () => {
            const current = started();
            tell('Sending…', true);
            try {
                await HubLink.emailCode(hub, address, current);
                if (current === cancellable)
                    tell('A new code is on its way');
            } catch (e) {
                if (current === cancellable)
                    tell(problem(e));
            }
        });
        const submit = async () => {
            const code = C.sixDigits(entry.text);
            if (!code) {
                tell('Type the 6-digit code from the e-mail');
                return;
            }
            const current = started();
            tell('Signing in…', true);
            let waiting = null;
            const realName = GLib.get_real_name();
            try {
                const kept = await HubLink.cloudSignIn(hub, {email: address, code, recover,
                    personName: realName && realName !== 'Unknown' ? realName : ''}, asked => {
                    if (current !== cancellable)
                        return;
                    waiting = cloudWaiting(hub, address, asked, page);
                    steps.push(waiting);
                }, deviceName(), current);
                if (current === cancellable)
                    done(kept);
            } catch (e) {
                if (current !== cancellable)
                    return;
                // The code is used up once the hub asked the other devices: a new one is needed for another try.
                const key = {denied: 'refused', expired: 'unanswered'}[e.message] ?? e.message;
                if (waiting)
                    steps.pop_to_page(page);
                entry.text = '';
                tell(problem(key));
            }
        };
        button.connect('clicked', submit);
        entry.connect('entry-activated', submit);
        // Back here from a wait given up: ready for another code.
        page.connect('showing', () => {
            if (!cancellable)
                tell('');
        });
        return page;
    };

    // An account with devices: one of them says yes, the number shown on both. With none to say yes, a new code alone
    // lets this computer in from the hub's time on (24 hours after the account's first wait).
    const cloudWaiting = (hub, address, {check, recoverAfterMs}, codePage) => {
        const {page, body} = stepPage('Confirm on your other device');
        const group = new Adw.PreferencesGroup();
        body.add(group);
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 18, margin_top: 24,
            margin_bottom: 24});
        box.append(new Gtk.Label({label: 'This account is already signed in on other devices. On one of them, allow ' +
            'this computer if it shows the same number:', wrap: true, justify: Gtk.Justification.CENTER}));
        const attributes = new Pango.AttrList();
        attributes.insert(Pango.attr_scale_new(3));
        attributes.insert(Pango.attr_weight_new(Pango.Weight.BOLD));
        box.append(asTyped(() => new Gtk.Label({label: R.formatCheck(check), selectable: true, attributes,
            css_classes: ['numeric', 'accent']})));
        const spinning = new Gtk.Box({spacing: 8, halign: Gtk.Align.CENTER});
        spinning.append(new Gtk.Spinner({spinning: true}));
        spinning.append(new Gtk.Label({label: 'Waiting for your other device…', css_classes: ['dim-label']}));
        box.append(spinning);
        group.add(box);
        const recovery = C.recovery(recoverAfterMs);
        if (recovery.known) {
            const help = new Adw.PreferencesGroup();
            body.add(help);
            const row = new Adw.ActionRow({title: 'No device to allow it?', subtitle: recovery.open
                ? 'Sign in with a new e-mail code instead'
                : `After ${recovery.hours} h you can sign in with a new e-mail code alone`});
            help.add(row);
            if (recovery.open) {
                const button = new Gtk.Button({label: 'Send code', valign: Gtk.Align.CENTER});
                row.add_suffix(button);
                button.connect('clicked', async () => {
                    // This wait is given up; the new code comes to the same e-mail.
                    const current = started();
                    button.sensitive = false;
                    try {
                        await HubLink.emailCode(hub, address, current);
                        if (current !== cancellable)
                            return;
                        // Back from the new code's page leads to the e-mail's, not to this wait given up.
                        steps.pop_to_page(codePage);
                        go(cloudCode, hub, address, true);
                    } catch (e) {
                        if (current === cancellable) {
                            button.sensitive = true;
                            row.subtitle = problem(e) ?? '';
                        }
                    }
                });
            }
        }
        return page;
    };

    // Card 3: your own server, a hub already running (Find your hub) or a new one (the guide).
    const selfHost = () => {
        const {page, body} = stepPage('Your own server');
        const group = new Adw.PreferencesGroup({description: 'Ondaero Hub runs on your own computer, Raspberry Pi or ' +
            'NAS. Your data never leaves it.'});
        group.add(cardList(R.selfHostCards(), id => (id === 'connect' ? go(find, 'join') : go(install))));
        body.add(group);
        return page;
    };

    // C1: running a hub of one's own, in three steps; then finding it.
    const install = () => {
        const {page, body} = stepPage('Set up a new hub');
        const group = new Adw.PreferencesGroup({title: 'Set up a new hub',
            description: 'On the computer that will be the hub, with Docker installed:'});
        body.add(group);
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
        const guide = new Adw.ActionRow({title: 'Open guide', subtitle: 'Other ways to run it, and updates',
            activatable: true});
        guide.add_suffix(new Gtk.Image({icon_name: 'adw-external-link-symbolic'}));
        guide.connect('activated', () => new Gtk.UriLauncher({uri: HUB_README}).launch(window, null, null));
        group.add(guide);
        const {group: end, button, tell} = primaryArea('Continue');
        tell('Is the hub running?');
        button.connect('clicked', () => go(find, 'setup'));
        body.add(end);
        return page;
    };

    // C2: hubs found on this network, or an address, or a pasted link.
    const find = mode => {
        const {page, body} = stepPage('Find your hub');
        const found = new Adw.PreferencesGroup({title: 'Hubs on this network'});
        body.add(found);
        const again = new Gtk.Button({label: 'Search again', valign: Gtk.Align.CENTER, css_classes: ['flat']});
        found.set_header_suffix(again);
        let rows = [];
        const typed = new Adw.PreferencesGroup({title: 'Enter address',
            description: 'A host, host:port or https://host (port 47801 unless you changed it), or a link from ' +
                'another device.'});
        body.add(typed);
        const address = new Adw.EntryRow({title: 'Address or link'});
        typed.add(address);
        const {group: end, button, tell} = primaryArea('Continue');
        body.add(end);

        // A hub reached (`probing` one): set up if it is new, else signed in to; with a link, joined with its code.
        const reach = async (probing, link = null) => {
            const current = started();
            tell('Asking the hub…', true);
            try {
                const hub = await probing(current);
                if (current !== cancellable)
                    return;
                tell('');
                if (link)
                    go(code, hub, 'device', link.code);
                else if (hub.setup)
                    go(setup, hub);
                else
                    go(signIn, hub, mode === 'setup' ? 'This hub is already set up. Sign in to it.' : '');
            } catch (e) {
                if (current === cancellable)
                    tell(problem(e));
            }
        };
        const typedIn = () => {
            const text = address.text.trim();
            const link = R.parseJoinLink(text);
            if (!text) {
                tell('Enter the hub’s address first');
            } else if (link?.cloud) {
                reach(current => HubLink.probeCloud(link.url, current), link);
            } else if (link) {
                reach(current => HubLink.probeAny(link.hosts.map(host => ({host, port: link.port})), link.fingerprint,
                    current), link);
            } else {
                reach(current => HubLink.probeAddress(text, current));
            }
        };
        button.connect('clicked', typedIn);
        address.connect('entry-activated', typedIn);

        let searching = 0;
        const search = async () => {
            const round = ++searching;
            for (const made of rows)
                found.remove(made);
            const looking = new Adw.ActionRow({title: 'Looking for hubs…'});
            looking.add_suffix(new Gtk.Spinner({spinning: true, valign: Gtk.Align.CENTER}));
            rows = [looking];
            found.add(looking);
            again.sensitive = false;
            const hubs = (await HubLink.discover()).map(R.foundHub);
            // Searched again meanwhile: that round draws the list.
            if (round !== searching)
                return;
            again.sensitive = true;
            found.remove(looking);
            rows = [];
            for (const hub of hubs) {
                const made = asTyped(() => new Adw.ActionRow({title: hub.name, subtitle: hub.address,
                    use_markup: false, activatable: true}));
                if (hub.setup) {
                    made.add_suffix(badge(say('New hub — needs setup')));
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
        return page;
    };

    // C3: a hub in setup, set up from here.
    const setup = hub => {
        const {page, body} = stepPage('Set up a new hub');
        hubHeader(body, hub);
        const form = new Adw.PreferencesGroup({description: 'The setup code is shown in the hub’s log: ' +
            `${HUB_LOG}`});
        body.add(form);
        const codeRow = new Adw.EntryRow({title: 'Setup code'});
        const name = new Adw.EntryRow({title: 'Your name'});
        const realName = GLib.get_real_name();
        if (realName && realName !== 'Unknown')
            asTyped(() => (name.text = realName));
        const email = new Adw.EntryRow({title: 'E-mail (optional)', input_purpose: Gtk.InputPurpose.EMAIL});
        const hubName = new Adw.EntryRow({title: 'Hub name'});
        asTyped(() => (hubName.text = hub.name));
        for (const made of [codeRow, name, email, hubName])
            form.add(made);
        const {group: end, button, tell} = primaryArea('Set up');
        body.add(end);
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
                    done(kept);
            } catch (e) {
                if (current !== cancellable)
                    return;
                tell('');
                // Someone set it up meanwhile (another device was first): signing in is what is left.
                if (e.message === 'alreadySetUp')
                    go(signIn, hub, HubLink.PROBLEMS.alreadySetUp);
                else
                    tell(problem(e));
            }
        };
        button.connect('clicked', submit);
        codeRow.connect('entry-activated', submit);
        return page;
    };

    // C4: an existing hub, and how to sign in to it.
    const signIn = (hub, note = '') => {
        const {page, body} = stepPage('Join a hub');
        hubHeader(body, hub);
        const choices = new Adw.PreferencesGroup({title: 'How do you want to sign in?', description: note});
        body.add(choices);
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
        return page;
    };

    // While another device is asked: the number it shows, large, to compare. Back gives up the join.
    const waitingPage = check => {
        const {page, body} = stepPage('Confirm on your other device');
        const group = new Adw.PreferencesGroup();
        body.add(group);
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 18, margin_top: 24,
            margin_bottom: 24});
        box.append(new Gtk.Label({label: 'On your other device, allow this computer if it shows the same number:',
            wrap: true, justify: Gtk.Justification.CENTER}));
        const attributes = new Pango.AttrList();
        attributes.insert(Pango.attr_scale_new(3));
        attributes.insert(Pango.attr_weight_new(Pango.Weight.BOLD));
        const number = asTyped(() => new Gtk.Label({label: R.formatCheck(check), selectable: true, attributes,
            css_classes: ['numeric', 'accent']}));
        box.append(number);
        const waiting = new Gtk.Box({spacing: 8, halign: Gtk.Align.CENTER});
        waiting.append(new Gtk.Spinner({spinning: true}));
        waiting.append(new Gtk.Label({label: 'Waiting for the other device…', css_classes: ['dim-label']}));
        box.append(waiting);
        group.add(box);
        const show = next => asTyped(() => (number.label = R.formatCheck(next)));
        return {page, show};
    };

    // A 12-letter code or a pasted link: another device's (someone says yes there) or an invite's (in at once).
    const code = (hub, kind, given) => {
        const {page, body} = stepPage(kind === 'invited' ? 'I was invited' : 'Code from another device');
        hubHeader(body, hub);
        const form = new Adw.PreferencesGroup({description: kind === 'invited'
            ? 'Type the code from your invite, or paste its link.'
            : 'On a device already connected, open Devices → Add a device. Type the 12-letter code it shows, or ' +
                'paste its link.'});
        body.add(form);
        const entry = new Adw.EntryRow({title: 'Code or link'});
        asTyped(() => (entry.text = given));
        form.add(entry);
        const {group: end, button, tell} = primaryArea('Join');
        body.add(end);
        const submit = async () => {
            const link = R.parseJoinLink(entry.text);
            if (link && !R.linkMatches(link, hub)) {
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
            let waiting = null;
            try {
                const kept = await HubLink.joinHub(hub, typed, check => {
                    if (current !== cancellable)
                        return;
                    if (waiting) {
                        waiting.show(check);
                    } else {
                        waiting = waitingPage(check);
                        steps.push(waiting.page);
                    }
                }, deviceName(), current);
                if (current === cancellable)
                    done(kept);
            } catch (e) {
                if (current !== cancellable)
                    return;
                const words = problem(e);
                // Said no, or gave up: back on the code's page, which says why.
                if (waiting)
                    steps.pop_to_page(page);
                tell(words);
            }
        };
        button.connect('clicked', submit);
        entry.connect('entry-activated', submit);
        if (given)
            submit();
        return page;
    };

    // A code by e-mail: the e-mail first, then (its own page) the code sent to it.
    const byEmail = hub => {
        const {page, body} = stepPage('Code by e-mail');
        hubHeader(body, hub);
        const form = new Adw.PreferencesGroup({description: 'A code is sent to the e-mail of your profile on this hub.'});
        body.add(form);
        const email = new Adw.EntryRow({title: 'E-mail', input_purpose: Gtk.InputPurpose.EMAIL});
        form.add(email);
        const {group: end, button, tell} = primaryArea('Send code');
        body.add(end);
        const send = async () => {
            if (!R.emailValid(email.text)) {
                tell('Check the e-mail');
                return;
            }
            const address = email.text.trim().toLowerCase();
            const current = started();
            tell('Sending…', true);
            try {
                await HubLink.emailCode(hub, address, current);
                if (current !== cancellable)
                    return;
                tell('');
                go(emailCode, hub, address);
            } catch (e) {
                if (current === cancellable)
                    tell(problem(e));
            }
        };
        button.connect('clicked', send);
        email.connect('entry-activated', send);
        return page;
    };

    const emailCode = (hub, address) => {
        const {page, body} = stepPage('Code by e-mail');
        const form = asTyped(() => new Adw.PreferencesGroup({title: address,
            description: say('If this e-mail belongs to someone on this hub, a code is on its way')}));
        body.add(form);
        const entry = new Adw.EntryRow({title: 'Code by e-mail'});
        form.add(entry);
        const {group: end, button, tell} = primaryArea('Sign in');
        body.add(end);
        const submit = async () => {
            if (R.codeKind(entry.text) !== 'email') {
                tell('Type the 8-letter code from the e-mail');
                return;
            }
            const current = started();
            tell('Signing in…', true);
            try {
                const kept = await HubLink.joinHub(hub, entry.text, null, deviceName(), current);
                if (current === cancellable)
                    done(kept);
            } catch (e) {
                if (current === cancellable)
                    tell(problem(e));
            }
        };
        button.connect('clicked', submit);
        entry.connect('entry-activated', submit);
        return page;
    };

    // C5: connected; once, whether the tasks made here before go to the hub. Then Settings, on Tasks.
    const done = kept => {
        stop();
        settings.set_boolean('onboarding-done', true);
        shared.hubChanged?.();
        shared.link?.connectNow();
        const {page, body} = stepPage('Connected', false);
        const top = new Adw.PreferencesGroup();
        body.add(top);
        const cloudKept = C.isCloud(kept);
        const heading = cloudKept && kept.email ? say('Signed in as %s').replace('%s', kept.email)
            : cloudKept ? say('Signed in to your Ondaero account.')
                : say('Connected to %s.').replace('%s', kept.name || 'Ondaero Hub');
        top.add(asTyped(() => emptyState(heading, say('This computer syncs with your other devices now.'),
            'emblem-ok-symbolic')));
        const prompt = shared.link ? R.movePrompt(HubLink.localTasksKept(), cloudKept ? 'account' : 'hub') : '';
        const end = new Adw.PreferencesGroup({title: prompt,
            description: prompt ? 'Keep leaves them on this computer, in the On this device list of Tasks.' : ''});
        body.add(end);
        const buttons = new Gtk.Box({spacing: 12, halign: Gtk.Align.CENTER, margin_top: 12});
        end.add(buttons);
        const button = (label, how, suggested) => {
            const made = new Gtk.Button({label, css_classes: suggested ? ['pill', 'suggested-action'] : ['pill']});
            made.connect('clicked', () => {
                if (how === 'move') {
                    shared.link.moveLocalSoon(moved => toast(moved ? `${cloudKept ? 'Moved to your account' : 'Moved to the hub'}: ${moved}`
                        : 'No list on the hub takes them. Move them later from Tasks'));
                }
                leave(how);
            });
            buttons.append(made);
        };
        if (prompt) {
            button('Keep on this device', 'keep', false);
            button('Move', 'move', true);
        } else {
            button('Done', 'done', true);
        }
        // Nothing to go back to: the steps before are done with.
        steps.replace([page]);
    };

    steps.replace([welcome()]);
    window.push_subpage(screen);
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
 * default), someone on the hub, or someone new. Then Allow or Deny. On a cloud hub the device is always the account's
 * own (a new sign-in to it): only the number, Allow and Deny.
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

    const cloud = C.isCloud(HubLink.loadHub());
    const whose = new Adw.PreferencesGroup({title: 'Whose device is it?', visible: !cloud});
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
        if (yes && !cloud) {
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
                : yes ? cloud ? 'Allowed: the new device signs in now' : 'Allowed: the new device joins now' : 'Denied');
            window.pop_subpage();
            return;
        }
        allow.sensitive = deny.sensitive = true;
        status.title = said === 409 ? 'This account has as many devices as it may. Remove one first'
            : said === 400 ? 'That person is no longer on the hub. Choose another'
            : said === 403 ? 'Only an owner device can allow this'
                : 'The hub did not answer. Try again';
    };
    allow.connect('clicked', () => answer(true));
    deny.connect('clicked', () => answer(false));
    window.push_subpage(navigation);
}
