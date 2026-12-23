// ═══════════════════════════════════════════════════════════════
//  اختبارات المرحلة 5 — cogs/infrastructure.js (مصدّات الأخطاء)
// ═══════════════════════════════════════════════════════════════
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldLog } from '../cogs/infrastructure.js';

test('shouldLog: أول حدث يعدي، المكرر فورًا يتمنع، بعد الـ cooldown يعدي', async () => {
    const key = `infra-${Date.now()}`;

    assert.equal(shouldLog(key, 20), true,  'أول حدث لازم يعدي');
    assert.equal(shouldLog(key, 20), false, 'التكرار الفوري لازم يتمنع');

    await new Promise((r) => setTimeout(r, 40));
    assert.equal(shouldLog(key, 20), true, 'بعد الـ cooldown يعدي تاني');
});

test('shouldLog: مفاتيح مختلفة مستقلة عن بعضها', () => {
    const a = `infra-a-${Date.now()}`;
    const b = `infra-b-${Date.now()}`;
    assert.equal(shouldLog(a, 10_000), true);
    assert.equal(shouldLog(b, 10_000), true); // مفتاح تاني مش بيتأثر
    assert.equal(shouldLog(a, 10_000), false);
});