// ═══════════════════════════════════════════════════════════════
//  🎨 Welcome Canvas — englishOrdinal (لِسطر "You are our Nth member")
// ═══════════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { englishOrdinal, resolveLocalBackground } from '../lib/welcome-canvas.js';

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('englishOrdinal uses st for 1, 21, 31', () => {
    assert.equal(englishOrdinal(1), '1st');
    assert.equal(englishOrdinal(21), '21st');
    assert.equal(englishOrdinal(31), '31st');
    assert.equal(englishOrdinal(101), '101st');
});

test('englishOrdinal uses nd for 2, 22, 32', () => {
    assert.equal(englishOrdinal(2), '2nd');
    assert.equal(englishOrdinal(22), '22nd');
    assert.equal(englishOrdinal(32), '32nd');
});

test('englishOrdinal uses rd for 3, 23, 33', () => {
    assert.equal(englishOrdinal(3), '3rd');
    assert.equal(englishOrdinal(23), '23rd');
    assert.equal(englishOrdinal(33), '33rd');
});

test('englishOrdinal uses th for 4..20 and the teens', () => {
    assert.equal(englishOrdinal(4), '4th');
    assert.equal(englishOrdinal(6), '6th');
    assert.equal(englishOrdinal(11), '11th');
    assert.equal(englishOrdinal(12), '12th');
    assert.equal(englishOrdinal(13), '13th');
    assert.equal(englishOrdinal(20), '20th');
    assert.equal(englishOrdinal(111), '111th');
    assert.equal(englishOrdinal(112), '112th');
    assert.equal(englishOrdinal(113), '113th');
});

test('englishOrdinal falls back safely for invalid input', () => {
    assert.equal(englishOrdinal(0), '0');
    assert.equal(englishOrdinal(-5), '-5');
    assert.equal(englishOrdinal(null), '');
    assert.equal(englishOrdinal(undefined), '');
    assert.equal(englishOrdinal('abc'), 'abc');
    assert.equal(englishOrdinal('7'), '7th');
});

// ═══════════════════════════════════════════════════════════════
//  🖼️  resolveLocalBackground — خلفية من ملف جوه المشروع
// ═══════════════════════════════════════════════════════════════

test('resolveLocalBackground accepts the bundled me.png', () => {
    const local = resolveLocalBackground('me.png');
    if (!existsSync(join(PROJECT_ROOT, 'me.png'))) {
        assert.equal(local, null); // الملف مش موجود في النسخة دي
        return;
    }
    assert.ok(local);
    assert.ok(local.endsWith('me.png'));
});

test('resolveLocalBackground rejects remote urls and data urls', () => {
    assert.equal(resolveLocalBackground('https://example.com/a.png'), null);
    assert.equal(resolveLocalBackground('http://example.com/a.png'), null);
    assert.equal(resolveLocalBackground('data:image/png;base64,AAAA'), null);
});

test('resolveLocalBackground rejects paths outside the project', () => {
    assert.equal(resolveLocalBackground('../../Windows/win.ini'), null);
    assert.equal(resolveLocalBackground('../secret.png'), null);
    assert.equal(resolveLocalBackground('D:/Windows/System32/drivers/etc/hosts'), null);
});

test('resolveLocalBackground rejects non-image files', () => {
    assert.equal(resolveLocalBackground('.env'), null);
    assert.equal(resolveLocalBackground('package.json'), null);
    assert.equal(resolveLocalBackground('me.txt'), null);
});

test('resolveLocalBackground rejects empty/invalid input', () => {
    assert.equal(resolveLocalBackground(null), null);
    assert.equal(resolveLocalBackground(undefined), null);
    assert.equal(resolveLocalBackground(''), null);
    assert.equal(resolveLocalBackground('   '), null);
    assert.equal(resolveLocalBackground(42), null);
});

