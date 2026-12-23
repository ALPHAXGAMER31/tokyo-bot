// ═══════════════════════════════════════════════════════════════
//  اختبارات — lib/message-utils.js (cloneWithContent)
//
//  يحاكي وضع discord.js Message: بعض الخصائص على الـinstance نفسها
//  (content) والـgetters والدوال على الـprototype (guild/member/
//  reply) — الـspread بيقطع الـprototype و cloneWithContent بيحافظ عليه
// ═══════════════════════════════════════════════════════════════
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    cloneWithContent,
    hubCommandHint,
    isAdminTypeCommand,
} from '../lib/message-utils.js';

// ── كلاس مصغّر يحاكي بنية discord.js Message ──
class MockMessage {
    constructor(content, guildName, memberId) {
        // own property (زي discord.js بالظبط — content على الـinstance)
        this.content = content;
        this._guild = guildName;
        this._memberId = memberId;
        this.mentions = { users: new Map() };
    }
    // getters على الـprototype (زي discord.js بالظبط)
    get guild()        { return { name: this._guild }; }
    get member()       { return { id: this._memberId }; }
    get channel()      { return { id: 'chan-1', send: () => 'sent' }; }
    reply()            { return 'replied-via-prototype'; }
    inGuild()          { return true; }
}

test('cloneWithContent بيحافظ على getters/methods الـprototype ويغيّر content بس', () => {
    const original = new MockMessage('old text', 'الأسر', 'm-42');

    const fake = cloneWithContent(original, '/help');

    // الـcontent الجديد لمّا — والأصلي ماتغيّرش
    assert.equal(fake.content, '/help');
    assert.equal(original.content, 'old text');
    // الـgetters من الـprototype شغالة (كانت بترمي undefined مع الـspread)
    assert.equal(fake.guild.name, 'الأسر');
    assert.equal(fake.member.id, 'm-42');
    assert.equal(fake.channel.id, 'chan-1');
    // الدوال من الـprototype شغالة
    assert.equal(fake.reply(), 'replied-via-prototype');
    assert.equal(fake.channel.send(), 'sent');
    assert.equal(fake.inGuild(), true);
    // بيشوف خصائص الـinstance الأصلية كمان
    assert.ok(fake.mentions.users instanceof Map);
    // ولسه instanceof نفس الكلاس (سلسلة الـprototype محفوظة)
    assert.ok(fake instanceof MockMessage);
    // ولو عدّلنا الـنسخة ماتلمسش الأصل
    fake.content = '/x';
    assert.equal(original.content, 'old text');
});

test('الـspread ({...message}) بحاجة لتأكيد المشكلة — بيقطع getters الـprototype', () => {
    // ده اختبار توثيقي: بيبيّن ليه بنستخدم cloneWithContent بدل الـspread
    const original = new MockMessage('old text', 'الأسر', 'm-42');
    const spread   = { ...original, content: '/help' };

    assert.equal(spread.content, '/help');               // النص الجديد تمام
    assert.equal(spread.guild, undefined);               // ← المشكلة: getter قُطع
    assert.equal(spread.member, undefined);              // ← المشكلة: getter قُطع
    assert.equal(spread.reply, undefined);               // ← المشكلة: دالة قُطعت

    // والنسخة clone الصحيحة مافيهوش المشكلة دي
    const fake = cloneWithContent(original, '/help');
    assert.notEqual(fake.guild, undefined);
    assert.notEqual(fake.reply, undefined);
});

test('cloneWithContent شغالة على كائن عادي ومقبولها لقيم غير نصية', () => {
    // كائن عادي من غير prototype خاص
    const plain = { content: 'a', n: 7 };
    const clone = cloneWithContent(plain, 'b');
    assert.equal(clone.content, 'b');
    assert.equal(clone.n, 7);
    assert.equal(Object.getPrototypeOf(clone), plain);   // الـprototype هو الأصل نفسه

    // بناءً على undefined/null content — لازم يمرّر القيمة زي ما هي
    const withNull = cloneWithContent(plain, null);
    assert.equal(withNull.content, null);
    assert.equal('content' in withNull, true);           // الخاصية موجودة فعلاً
});

// ── hubCommandHint / isAdminTypeCommand (Task D) ──

test('hubCommandHint: أمر عادي → تلميحة /tokyo من غير /tokyo-admin', () => {
    for (const name of ['help', 'stats', 'rank', 'leaderboard', '']) {
        const hint = hubCommandHint(name, null);
        assert.match(hint, /استخدم `\/tokyo`/);
        assert.doesNotMatch(hint, /\/tokyo-admin/);
    }
});

test('hubCommandHint: أسماء admin-type بتذكر /tokyo-admin كمان', () => {
    for (const name of ['tokyo-admin', 'punisher', 'lockdown', 'set-logs', 'backup-db', 'maintenance']) {
        const hint = hubCommandHint(name, null);
        assert.match(hint, /\/tokyo-admin/);
        assert.match(hint, /استخدم `\/tokyo`/);
    }
});

test('isAdminTypeCommand: يستنتج من default_member_permissions (Administrator bit)', () => {
    const adminCmd  = { data: { default_member_permissions: '8' } };    // Administrator
    const sendCmd   = { data: { default_member_permissions: '2048' } }; // SendMessages
    assert.equal(isAdminTypeCommand('whatever', adminCmd), true);
    assert.equal(isAdminTypeCommand('whatever', sendCmd), false);
    // بدون command object: القائمة اليدوية
    assert.equal(isAdminTypeCommand('broadcast', null), true);
    assert.equal(isAdminTypeCommand('stats', null), false);
});

test('hubCommandHint: يفضل الاستنتاج من الـcommand object على القائمة', () => {
    // اسم في القائمة اليدوية لكن الـcommand نفسه normal permissions → عادي
    // (لو حصل تعريف جديد للنفس الاسم بصلاحيات عادية، التلميحة تتماشى معاه)
    const sendCmd = { data: { default_member_permissions: '2048' } };
    const hint = hubCommandHint('roles', sendCmd);
    assert.doesNotMatch(hint, /\/tokyo-admin/);
});
