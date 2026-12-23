// ════════════════════════════════════════════════
//  👑  Leaderboard Sort — يرتّب الأونرز في أعلى
//     المراكز بغض النظر عن XP الفعلي.
//     الأونرز في `ownerUserIds` يُترقّون لـ 1 و 2.
//     الباقي يُرتبّ حسب total_xp تنازليًا.
//     كل صف يحصل على _rank (1-based).
//     لا يُعدّل الـinput array.
// ════════════════════════════════════════════════

export function sortLeaderboardWithOwners(board, ownerUserIds) {
    const owners = Array.isArray(ownerUserIds) ? ownerUserIds : [];

    // قسّم: owners vs non-owners
    const ownerRows = [];
    const regularRows = [];
    const ownerSet = new Set(owners);

    for (const row of board) {
        if (ownerSet.has(String(row.user_id))) {
            ownerRows.push(row);
        } else {
            regularRows.push(row);
        }
    }

    // الأونرز: نفس ترتيب الـowners list (owner1 أولًا، owner2 ثانيًا)
    ownerRows.sort((a, b) =>
        owners.indexOf(String(a.user_id)) - owners.indexOf(String(b.user_id))
    );

    // الباقي: حسب total_xp DESC (مستقر)
    regularRows.sort((a, b) => (b.total_xp ?? 0) - (a.total_xp ?? 0));

    // ادمج
    const merged = [...ownerRows, ...regularRows];

    // طبّق _rank (1-based)
    return merged.map((row, i) => ({ ...row, _rank: i + 1 }));
}

// ── حقن الأونرز الناقصين ثم التثبيت (منطق واحد مشترك) ──
//  الأونر اللي ملوش صف في الـDB بيظهر برضه في مكانه بـXP صفر
//  (owners with no activity should still appear at the top).
//  بيرجّع لوحة مرتّبة ومُرَقّمة (_rank) — نفس شكل sortLeaderboardWithOwners.
//  (fix/owner-infinite Task C: نفس الترتيب في /leaderboard وordinalFor.)
export function pinOwnersToBoard(board, ownerUserIds) {
    const owners = Array.isArray(ownerUserIds) ? ownerUserIds : [];
    const existing = new Set(board.map(r => String(r.user_id)));
    const injected = [];
    for (const ownerId of owners) {
        if (!existing.has(String(ownerId))) {
            injected.push({
                user_id: String(ownerId),
                xp: 0,
                total_xp: 0,
                level: 0,
                updated_at: null,
            });
        }
    }
    return sortLeaderboardWithOwners([...injected, ...board], owners);
}
