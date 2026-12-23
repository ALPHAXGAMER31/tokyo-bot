import test from 'node:test';
import assert from 'node:assert/strict';
import {
    generateCaptcha,
    isCaptchaAnswerCorrect,
} from '../lib/verification.js';

// ── generateCaptcha ──

test('generateCaptcha returns an object with question, answer, type', () => {
    const captcha = generateCaptcha();
    assert.ok('question' in captcha);
    assert.ok('answer' in captcha);
    assert.ok('type' in captcha);
    assert.equal(typeof captcha.question, 'string');
    assert.equal(typeof captcha.answer, 'string');
});

test('generateCaptcha produces a math question by default', () => {
    const captcha = generateCaptcha();
    assert.equal(captcha.type, 'math');
    assert.ok(captcha.question.includes('+') || captcha.question.includes('-')
        || captcha.question.includes('×') || captcha.question.includes('÷'),
        `math question: ${captcha.question}`);
});

test('generateCaptcha question and answer are consistent', () => {
    for (let i = 0; i < 20; i++) {
        const c = generateCaptcha();
        const correct = isCaptchaAnswerCorrect(c.answer, c);
        assert.ok(correct, `answer '${c.answer}' should be correct for question '${c.question}'`);
    }
});

test('generateCaptcha operands are within 1-20 range', () => {
    for (let i = 0; i < 50; i++) {
        const c = generateCaptcha();
        const nums = [...c.question.matchAll(/\d+/g)].map(m => Number(m[0]));
        for (const n of nums) {
            assert.ok(n >= 1 && n <= 20, `number out of range in "${c.question}": ${n}`);
        }
    }
});

test('generateCaptcha can be configured for difficulty', () => {
    const easy = generateCaptcha({ maxOperand: 5 });
    const hard = generateCaptcha({ maxOperand: 20 });
    // Just ensure both produce valid captchas
    assert.ok(isCaptchaAnswerCorrect(easy.answer, easy));
    assert.ok(isCaptchaAnswerCorrect(hard.answer, hard));
});

test('generateCaptcha handles subtraction without producing negative answers', () => {
    for (let i = 0; i < 30; i++) {
        const c = generateCaptcha();
        if (c.question.includes('-')) {
            const m = c.question.match(/(\d+)\s*-\s*(\d+)/);
            if (m) {
                const a = Number(m[1]);
                const b = Number(m[2]);
                assert.ok(a >= b, `subtraction should not produce negatives: ${c.question}`);
                assert.equal(Number(c.answer), a - b);
            }
        }
    }
});

// ── isCaptchaAnswerCorrect ──

test('isCaptchaAnswerCorrect accepts exact answer', () => {
    const c = { question: '5 + 3 = ?', answer: '8' };
    assert.ok(isCaptchaAnswerCorrect('8', c));
});

test('isCaptchaAnswerCorrect trims whitespace', () => {
    const c = { question: '5 + 3 = ?', answer: '8' };
    assert.ok(isCaptchaAnswerCorrect('  8  ', c));
    assert.ok(isCaptchaAnswerCorrect('\n8\n', c));
});

test('isCaptchaAnswerCorrect rejects wrong answer', () => {
    const c = { question: '5 + 3 = ?', answer: '8' };
    assert.equal(isCaptchaAnswerCorrect('9', c), false);
    assert.equal(isCaptchaAnswerCorrect('7', c), false);
    assert.equal(isCaptchaAnswerCorrect('', c), false);
});

test('isCaptchaAnswerCorrect rejects non-numeric for math', () => {
    const c = { question: '5 + 3 = ?', answer: '8' };
    assert.equal(isCaptchaAnswerCorrect('eight', c), false);
    assert.equal(isCaptchaAnswerCorrect('8a', c), false);
});

test('isCaptchaAnswerCorrect rejects null/undefined', () => {
    const c = { question: '5 + 3 = ?', answer: '8' };
    assert.equal(isCaptchaAnswerCorrect(null, c), false);
    assert.equal(isCaptchaAnswerCorrect(undefined, c), false);
});

test('isCaptchaAnswerCorrect handles Arabic-Indic digits', () => {
    const c = { question: '5 + 3 = ?', answer: '8' };
    assert.ok(isCaptchaAnswerCorrect('٨', c), 'Arabic 8 should match');
    assert.ok(isCaptchaAnswerCorrect('٠٨', c), 'Arabic with leading zero');
});

// ── meetsAccountAgeRequirement ──

import { meetsAccountAgeRequirement } from '../lib/verification.js';

test('meetsAccountAgeRequirement returns ok=true when no limit set', () => {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const result = meetsAccountAgeRequirement(sevenDaysAgo, 0);
    assert.equal(result.ok, true);
    assert.equal(result.ageDays, null);
});

test('meetsAccountAgeRequirement accepts accounts older than limit', () => {
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const result = meetsAccountAgeRequirement(tenDaysAgo, 7);
    assert.equal(result.ok, true);
    assert.ok(result.ageDays >= 10, `ageDays should be ~10: ${result.ageDays}`);
});

test('meetsAccountAgeRequirement rejects accounts younger than limit', () => {
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const result = meetsAccountAgeRequirement(threeDaysAgo, 7);
    assert.equal(result.ok, false);
    assert.ok(result.ageDays < 7, `ageDays should be < 7: ${result.ageDays}`);
});

test('meetsAccountAgeRequirement handles boundary exactly equal', () => {
    // Account created exactly 7 days ago
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const result = meetsAccountAgeRequirement(sevenDaysAgo, 7);
    assert.ok(result.ageDays === 7 || result.ageDays === 6, `boundary age: ${result.ageDays}`);
});

test('meetsAccountAgeRequirement handles Date string input', () => {
    const sevenDaysAgoIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const result = meetsAccountAgeRequirement(sevenDaysAgoIso, 5);
    assert.equal(result.ok, true);
});

test('meetsAccountAgeRequirement returns error for missing date', () => {
    const result = meetsAccountAgeRequirement(null, 7);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'unknown_created_at');
});

test('meetsAccountAgeRequirement returns error for invalid date', () => {
    const result = meetsAccountAgeRequirement('not-a-date', 7);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid_date');
});
