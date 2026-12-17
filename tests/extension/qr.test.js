// SPDX-License-Identifier: GPL-3.0-or-later

import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';

import {dataCodewords, encode, formatBits, rawDataModules, reedSolomon, versionBits} from
    '../../gnome-extension/src/qr.js';

const bits = value => value.toString(2).padStart(15, '0');

test('Reed–Solomon gives the standard\'s worked example (1-M, HELLO WORLD)', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    assert.deepEqual(reedSolomon(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('format and version information are the standard\'s', () => {
    assert.equal(bits(formatBits('L', 0)), '111011111000100');
    assert.equal(bits(formatBits('L', 4)), '110011000101111');
    assert.equal(bits(formatBits('M', 0)), '101010000010010');
    assert.equal(bits(formatBits('M', 5)), '100000011001110');
    assert.equal(versionBits(7).toString(2).padStart(18, '0'), '000111110010010100');
});

test('capacities match the standard\'s table', () => {
    assert.equal(rawDataModules(1), 208);
    assert.equal(dataCodewords(1, 'M'), 16);
    assert.equal(dataCodewords(7, 'M'), 124);
    assert.equal(dataCodewords(10, 'M'), 216);
    assert.equal(dataCodewords(40, 'M'), 2334);
    assert.equal(dataCodewords(40, 'L'), 2956);
});

test('a join link takes the smallest version, with finders, timing and the dark module where they belong', () => {
    const link = `ondaero://join?v=2&c=ABCDEFGHJKLM&fp=${'ab'.repeat(32)}&a=hub.example&p=47801&n=Home`;
    const code = encode(link);
    assert.equal(code.version, 8);
    assert.equal(code.size, 49);
    const {dark, size} = code;
    for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
        assert.ok(dark[y][x] && dark[y + 6][x + 6] && dark[y + 3][x + 3], 'finder corners and centre');
        assert.ok(!dark[y + 1][x + 1], 'finder ring');
    }
    for (let i = 8; i < size - 8; i++)
        assert.equal(dark[6][i], i % 2 === 0);
    assert.ok(dark[size - 8][8]);
    // Checked once against ZXing's decoder; a change to the output shows here.
    const flat = dark.map(row => row.map(d => d ? 1 : 0).join('')).join('');
    assert.equal(createHash('sha256').update(flat).digest('hex'),
        'a63840b9fdfc9fba92303fa6cf2e4e30709ae83f9118e6fc7834e83c816f69f5');
});

test('longer text takes a larger version; too much is refused', () => {
    assert.equal(encode('A').version, 1);
    assert.equal(encode('x'.repeat(14)).version, 1);
    assert.equal(encode('x'.repeat(15)).version, 2);
    assert.equal(encode('Привет').size, 21);
    assert.throws(() => encode('x'.repeat(2400)));
});
