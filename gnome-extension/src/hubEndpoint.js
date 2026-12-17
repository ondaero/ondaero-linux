// SPDX-License-Identifier: GPL-3.0-or-later

const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function ipv4(host) {
    return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) && host.split('.').every(part => Number(part) <= 255);
}

function ipv6(host) {
    if (!host.includes(':'))
        return false;
    const halves = host.split('::');
    if (halves.length > 2)
        return false;
    const groups = halves.flatMap(side => side ? side.split(':') : []);
    const last = groups.at(-1);
    const embedded = last?.includes('.') ?? false;
    if (embedded && (!ipv4(last) || !host.endsWith(last)))
        return false;
    const words = groups.length + Number(embedded);
    return (halves.length === 2 ? words < 8 : words === 8) &&
        groups.slice(0, embedded ? -1 : groups.length).every(group => /^[0-9a-f]{1,4}$/i.test(group));
}

/** A direct TLS origin only; the device protocol lives at /v1, not a path prefix. */
export function parseHubEndpoint(value, tlsPort = 47801) {
    const raw = String(value ?? '').trim();
    const direct = raw.match(/^(https:\/\/)?(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?\/?$/i);
    if (!direct)
        return null;
    const [, scheme, name, requestedPort] = direct;
    const bracketed = name.startsWith('[');
    const host = (bracketed ? name.slice(1, -1) : name).toLowerCase();
    const valid = bracketed ? ipv6(host) : /^[\d.]+$/.test(host)
        ? ipv4(host) : host.length <= 253 && host.replace(/\.$/, '').split('.').every(label => dnsLabel.test(label));
    const port = requestedPort ? Number(requestedPort) : (scheme ? 443 : tlsPort);
    return valid && port >= 1 && port <= 65535 ? {host, port} : null;
}

