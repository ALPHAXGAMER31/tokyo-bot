import test from 'node:test';
import assert from 'node:assert/strict';
import {
    toBits,
    bitsToString,
} from '../lib/perm-utils.js';
import { serializeOverwrites } from '../lib/security-phase3-db.js';

// ── toBits ──

test('toBits handles bigint', () => {
    assert.equal(toBits(1024n), 1024n);
});

test('toBits handles number', () => {
    assert.equal(toBits(3072), 3072n);
});

test('toBits handles numeric string', () => {
    assert.equal(toBits('2048'), 2048n);
});

test('toBits handles a PermissionsBitField-like object (.bitfield)', () => {
    // discord.js v14: override.allow is a PermissionsBitField (object with .bitfield)
    assert.equal(toBits({ bitfield: 3072n }), 3072n);
});

test('toBits returns 0 for null / undefined', () => {
    assert.equal(toBits(null), 0n);
    assert.equal(toBits(undefined), 0n);
});

test('toBits returns 0 for garbage strings (no [object Object] crash)', () => {
    assert.equal(toBits('[object Object]'), 0n);
    assert.equal(toBits('ViewChannel'), 0n);
});

test('bitsToString returns decimal text', () => {
    assert.equal(bitsToString(0x800n), '2048');
    assert.equal(bitsToString({ bitfield: 0x8n }), '8');
    assert.equal(bitsToString(null), '0');
});

// ── serializeOverwrites ──

test('serializeOverwrites stores numeric bitfields, not [object Object]', () => {
    const channel = {
        permissionOverwrites: {
            cache: new Map([
                ['r1', { id: 'r1', type: 0, allow: { bitfield: 2048n }, deny: { bitfield: 0n } }],
                ['r2', { id: 'r2', type: 0, allow: 8n, deny: 1024n }],
            ]),
        },
    };
    const json = serializeOverwrites(channel);
    assert.ok(!json.includes('[object Object]'));
    const parsed = JSON.parse(json);
    assert.equal(parsed.length, 2);
    const r1 = parsed.find((o) => o.id === 'r1');
    assert.equal(r1.allow, '2048');
    assert.equal(r1.deny, '0');
    const r2 = parsed.find((o) => o.id === 'r2');
    assert.equal(r2.allow, '8');
    assert.equal(r2.deny, '1024');
});

test('serializeOverwrites tolerates a channel without overwrites', () => {
    assert.equal(serializeOverwrites({}), '[]');
    assert.equal(serializeOverwrites(null), '[]');
});
