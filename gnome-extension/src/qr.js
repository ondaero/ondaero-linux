// SPDX-License-Identifier: GPL-3.0-or-later

// A small QR code encoder (ISO/IEC 18004, model 2) for the codes Settings shows: byte mode (UTF-8), error correction
// level M, the smallest version 1–40 the text fits, and the mask with the lowest penalty. Pure JavaScript, no GNOME:
// prefs.js paints the modules. After Project Nayuki's QR Code generator (MIT), cut down to what is needed here.

// Error correction codewords per block, and blocks, by version (index 0 unused); level L, then M.
const ECC_PER_BLOCK = {
    L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30,
        30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28,
        28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
};
const BLOCKS = {
    L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18,
        19, 19, 20, 21, 22, 24, 25],
    M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31,
        33, 35, 37, 38, 40, 43, 45, 47, 49],
};
/** The two bits each level has in the format information. */
const LEVEL_BITS = {L: 1, M: 0};

/** Modules that carry data and error correction (not the finders, timing, alignment, format or version). */
export function rawDataModules(version) {
    let result = (16 * version + 128) * version + 64;
    if (version >= 2) {
        const align = Math.floor(version / 7) + 2;
        result -= (25 * align - 10) * align - 55;
        if (version >= 7)
            result -= 36;
    }
    return result;
}

/** Data codewords a version holds at a level. */
export function dataCodewords(version, level = 'M') {
    return Math.floor(rawDataModules(version) / 8) - ECC_PER_BLOCK[level][version] * BLOCKS[level][version];
}

// GF(2^8) with the polynomial 0x11D.
function multiply(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
        z = (z << 1) ^ ((z >>> 7) * 0x11D);
        z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xFF;
}

/** The Reed–Solomon generator of `degree`, highest power left out (as Nayuki keeps it). */
function divisor(degree) {
    const result = new Array(degree).fill(0);
    result[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
        for (let j = 0; j < result.length; j++) {
            result[j] = multiply(result[j], root);
            if (j + 1 < result.length)
                result[j] ^= result[j + 1];
        }
        root = multiply(root, 0x02);
    }
    return result;
}

/** The `degree` error correction codewords of `data`. */
export function reedSolomon(data, degree) {
    const generator = divisor(degree);
    const result = new Array(degree).fill(0);
    for (const byte of data) {
        const factor = byte ^ result.shift();
        result.push(0);
        generator.forEach((coefficient, i) => {
            result[i] ^= multiply(coefficient, factor);
        });
    }
    return result;
}

/** The 15 format bits for a level and mask, BCH-coded and masked as the standard says. */
export function formatBits(level, mask) {
    const data = (LEVEL_BITS[level] << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++)
        rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
}

/** The 18 version bits (versions 7 and up). */
export function versionBits(version) {
    let rem = version;
    for (let i = 0; i < 12; i++)
        rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    return (version << 12) | rem;
}

function alignmentPositions(version) {
    if (version === 1)
        return [];
    const count = Math.floor(version / 7) + 2;
    const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
    const result = [6];
    for (let position = version * 4 + 10; result.length < count; position -= step)
        result.splice(1, 0, position);
    return result;
}

const bit = (value, i) => ((value >>> i) & 1) !== 0;

/** The codewords of `bytes` in byte mode at `version`, padded, with error correction, interleaved. */
function codewords(bytes, version, level) {
    const bits = [];
    const push = (value, length) => {
        for (let i = length - 1; i >= 0; i--)
            bits.push((value >>> i) & 1);
    };
    push(0b0100, 4);
    push(bytes.length, version <= 9 ? 8 : 16);
    for (const byte of bytes)
        push(byte, 8);
    const capacity = dataCodewords(version, level) * 8;
    push(0, Math.min(4, capacity - bits.length));
    push(0, (8 - bits.length % 8) % 8);
    for (let pad = 0xEC; bits.length < capacity; pad ^= 0xEC ^ 0x11)
        push(pad, 8);
    const data = [];
    for (let i = 0; i < bits.length; i += 8)
        data.push(bits.slice(i, i + 8).reduce((byte, b) => (byte << 1) | b, 0));

    const blocks = BLOCKS[level][version];
    const ecc = ECC_PER_BLOCK[level][version];
    const raw = Math.floor(rawDataModules(version) / 8);
    const short = blocks - raw % blocks;
    const shortLength = Math.floor(raw / blocks);
    const made = [];
    for (let i = 0, at = 0; i < blocks; i++) {
        const length = shortLength - ecc + (i < short ? 0 : 1);
        const block = data.slice(at, at + length);
        at += length;
        const correction = reedSolomon(block, ecc);
        if (i < short)
            block.push(0);
        made.push([...block, ...correction]);
    }
    const result = [];
    for (let i = 0; i < made[0].length; i++) {
        made.forEach((block, j) => {
            if (i !== shortLength - ecc || j >= short)
                result.push(block[i]);
        });
    }
    return result;
}

class Grid {
    constructor(version) {
        this.size = version * 4 + 17;
        this.dark = Array.from({length: this.size}, () => new Array(this.size).fill(false));
        this.fixed = Array.from({length: this.size}, () => new Array(this.size).fill(false));
    }

    set(x, y, dark) {
        this.dark[y][x] = dark;
        this.fixed[y][x] = true;
    }
}

function drawFunctionPatterns(grid, version) {
    const {size} = grid;
    for (let i = 0; i < size; i++) {
        grid.set(6, i, i % 2 === 0);
        grid.set(i, 6, i % 2 === 0);
    }
    const finder = (cx, cy) => {
        for (let dy = -4; dy <= 4; dy++) {
            for (let dx = -4; dx <= 4; dx++) {
                const x = cx + dx, y = cy + dy;
                const distance = Math.max(Math.abs(dx), Math.abs(dy));
                if (x >= 0 && x < size && y >= 0 && y < size)
                    grid.set(x, y, distance !== 2 && distance !== 4);
            }
        }
    };
    finder(3, 3);
    finder(size - 4, 3);
    finder(3, size - 4);
    const positions = alignmentPositions(version);
    const last = positions.length - 1;
    positions.forEach((x, i) => positions.forEach((y, j) => {
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0))
            return;
        for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++)
                grid.set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
    }));
    drawFormat(grid, 0, 'M');
    if (version >= 7) {
        const bits = versionBits(version);
        for (let i = 0; i < 18; i++) {
            const a = size - 11 + i % 3, b = Math.floor(i / 3);
            grid.set(a, b, bit(bits, i));
            grid.set(b, a, bit(bits, i));
        }
    }
}

function drawFormat(grid, mask, level) {
    const {size} = grid;
    const bits = formatBits(level, mask);
    for (let i = 0; i <= 5; i++)
        grid.set(8, i, bit(bits, i));
    grid.set(8, 7, bit(bits, 6));
    grid.set(8, 8, bit(bits, 7));
    grid.set(7, 8, bit(bits, 8));
    for (let i = 9; i < 15; i++)
        grid.set(14 - i, 8, bit(bits, i));
    for (let i = 0; i < 8; i++)
        grid.set(size - 1 - i, 8, bit(bits, i));
    for (let i = 8; i < 15; i++)
        grid.set(8, size - 15 + i, bit(bits, i));
    grid.set(8, size - 8, true);
}

function drawCodewords(grid, data) {
    const {size} = grid;
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6)
            right = 5;
        for (let vertical = 0; vertical < size; vertical++) {
            for (let j = 0; j < 2; j++) {
                const x = right - j;
                const upward = ((right + 1) & 2) === 0;
                const y = upward ? size - 1 - vertical : vertical;
                if (!grid.fixed[y][x] && i < data.length * 8) {
                    grid.dark[y][x] = bit(data[i >>> 3], 7 - (i & 7));
                    i++;
                }
            }
        }
    }
}

const MASKS = [
    (x, y) => (x + y) % 2 === 0,
    (_x, y) => y % 2 === 0,
    x => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => x * y % 2 + x * y % 3 === 0,
    (x, y) => (x * y % 2 + x * y % 3) % 2 === 0,
    (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0,
];

function applyMask(grid, mask) {
    for (let y = 0; y < grid.size; y++) {
        for (let x = 0; x < grid.size; x++) {
            if (!grid.fixed[y][x] && MASKS[mask](x, y))
                grid.dark[y][x] = !grid.dark[y][x];
        }
    }
}

/** The standard's penalty for a finished grid: runs, 2×2 blocks, finder-like patterns, and dark/light balance. */
export function penalty(dark) {
    const size = dark.length;
    let score = 0;
    const lines = [];
    for (let i = 0; i < size; i++) {
        lines.push(dark[i]);
        lines.push(dark.map(row => row[i]));
    }
    const finderLike = [true, false, true, true, true, false, true];
    for (const line of lines) {
        let run = 1;
        for (let i = 1; i <= size; i++) {
            if (i < size && line[i] === line[i - 1]) {
                run++;
                continue;
            }
            if (run >= 5)
                score += 3 + run - 5;
            run = 1;
        }
        for (let i = 0; i + 7 <= size; i++) {
            if (!finderLike.every((value, k) => line[i + k] === value))
                continue;
            const lightBefore = [1, 2, 3, 4].every(k => i - k < 0 || !line[i - k]);
            const lightAfter = [0, 1, 2, 3].every(k => i + 7 + k >= size || !line[i + 7 + k]);
            if (lightBefore || lightAfter)
                score += 40;
        }
    }
    let darkCount = 0;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            if (dark[y][x])
                darkCount++;
            if (x + 1 < size && y + 1 < size && dark[y][x] === dark[y][x + 1] && dark[y][x] === dark[y + 1][x] &&
                dark[y][x] === dark[y + 1][x + 1])
                score += 3;
        }
    }
    const total = size * size;
    score += Math.floor(Math.abs(darkCount * 20 - total * 10) / total) * 10;
    return score;
}

/**
 * `text` as a QR code: {version, size, dark} where dark[y][x] says whether a module is dark (no quiet zone: leave
 * four modules of light around it). Throws when it does not fit version 40.
 */
export function encode(text, {level = 'M', mask = null} = {}) {
    const bytes = [...new TextEncoder().encode(String(text))];
    let version = 1;
    for (; version <= 40; version++) {
        const header = 4 + (version <= 9 ? 8 : 16);
        if (header + bytes.length * 8 <= dataCodewords(version, level) * 8)
            break;
    }
    if (version > 40)
        throw new Error('too long for a QR code');
    const data = codewords(bytes, version, level);
    let best = null;
    for (let candidate = 0; candidate < 8; candidate++) {
        if (mask !== null && candidate !== mask)
            continue;
        const grid = new Grid(version);
        drawFunctionPatterns(grid, version);
        drawCodewords(grid, data);
        applyMask(grid, candidate);
        drawFormat(grid, candidate, level);
        const score = penalty(grid.dark);
        if (!best || score < best.score)
            best = {score, grid, mask: candidate};
    }
    return {version, size: best.grid.size, mask: best.mask, dark: best.grid.dark};
}
