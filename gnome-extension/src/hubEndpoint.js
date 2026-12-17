// SPDX-License-Identifier: GPL-3.0-or-later

// A hub's address as typed in Settings: a host, a host:port or an https:// origin, never a path, a user or a query.
// The port left out is the hub's device TLS port (47801), also after https:// (a hub is not reached on 443 unless it
// is told so). IPv6 is taken bare ("fd00::1") or in brackets ("[fd00::1]:4443").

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

/** {host, port} of a direct TLS origin (the device protocol lives at /v1, not under a path), or null. */
export function parseHubEndpoint(value, tlsPort = 47801) {
    const rest = String(value ?? '').trim().replace(/^https:\/\//i, '').replace(/\/$/, '');
    if (!rest || /[/?#@\s]/.test(rest))
        return null;
    let host, port;
    const bracketed = rest.match(/^\[([^\]]+)\](?::(\d{1,5}))?$/);
    if (bracketed) {
        [, host, port] = bracketed;
        if (!ipv6(host.toLowerCase()))
            return null;
    } else if ((rest.match(/:/g) ?? []).length > 1) {
        host = rest;
        if (!ipv6(host.toLowerCase()))
            return null;
    } else {
        const named = rest.match(/^([a-z0-9.-]+)(?::(\d{1,5}))?$/i);
        if (!named)
            return null;
        [, host, port] = named;
        const valid = /^[\d.]+$/.test(host) ? ipv4(host)
            : host.length <= 253 && host.replace(/\.$/, '').split('.').every(label => dnsLabel.test(label));
        if (!valid)
            return null;
    }
    port = port ? Number(port) : tlsPort;
    return port >= 1 && port <= 65535 ? {host: host.toLowerCase(), port} : null;
}
