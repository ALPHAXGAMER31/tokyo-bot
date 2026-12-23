import test from 'node:test';
import assert from 'node:assert/strict';
import {
    resolveVerificationMode,
} from '../lib/verification.js';

test('resolveVerificationMode returns "captcha" when captcha_enabled is true', () => {
    const cfg = { captcha_enabled: 1, age_limit_days: 7, role_id: 'r1' };
    assert.equal(resolveVerificationMode(cfg), 'captcha');
});

test('resolveVerificationMode returns "button" when captcha_enabled is false', () => {
    const cfg = { captcha_enabled: 0, age_limit_days: 7, role_id: 'r1' };
    assert.equal(resolveVerificationMode(cfg), 'button');
});

test('resolveVerificationMode defaults to "button" when captcha_enabled is missing', () => {
    const cfg = { age_limit_days: 0, role_id: 'r1' };
    assert.equal(resolveVerificationMode(cfg), 'button');
});

test('resolveVerificationMode defaults to "button" for null config', () => {
    assert.equal(resolveVerificationMode(null), 'button');
});
