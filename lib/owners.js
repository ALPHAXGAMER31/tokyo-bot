// ════════════════════════════════════════════════
//  👑  Owners — مصدر الحقيقة الواحد لأونرز السيرفر
//
//     قبل fix/owner-infinite كان فيه 3 مصادر مختلفة:
//       • cogs/leveling.js      OWNER_USER_IDS  (id ثابت في الكود)
//       • cogs/owner-commands.js OWNER_IDS      (id ثابت في الكود)
//       • cogs/roles_access.js   SERVER_OWNER_ID (fallback ثابت)
//     وكلهم ممكن يختلفوا عن OWNER_IDS في الـenv وعن guild.ownerId.
//
//     resolveOwnerIds(client, guild) بيرجّع قائمة مرتّبة:
//       1) guild.ownerId — مالك السيرفر نفسه (لو السيرفر معروف)
//       2) OWNER_IDS من البيئة — نفس القيمة اللي config.js بيصدّرها
//          (وبتتسجّل كمان في client.ownerIds في index.js)
//     من غير تكرار، وstrings بس.
//
//     نقية: بتقرا process.env وقت الاستدعاء (نفس نمط lib/hub.js —
//     من غير dotenv عشان الاختبارات تظبط الـenv قبل الاستيراد).
// ════════════════════════════════════════════════

export function resolveOwnerIds(client, guild) {
    const ids = [];
    const push = (value) => {
        const s = String(value ?? '').trim();
        if (s && !ids.includes(s)) ids.push(s);
    };

    // 1) مالك السيرفر نفسه — دايمًا أول واحد
    if (guild?.ownerId) push(guild.ownerId);

    // 2) الأونرز المضبوطين: client.ownerIds (index.js بيسيّبه من env)
    //    + OWNER_IDS من الـenv مباشرة — نفس المصدر، والـdedup بيمنع التكرار.
    if (client?.ownerIds) {
        for (const id of client.ownerIds) push(id);
    }
    for (const id of (process.env.OWNER_IDS ?? '').split(',')) push(id);

    return ids;
}

// ── هل المستخدم ده أونر؟ ──
export function isOwnerUser(userId, client, guild) {
    const id = String(userId ?? '').trim();
    if (!id) return false;
    return resolveOwnerIds(client, guild).includes(id);
}
