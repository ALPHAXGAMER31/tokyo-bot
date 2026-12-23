export async function getMemberCount(guild) {
    try {
        const freshGuild = await guild.fetch();
        if (Number.isInteger(freshGuild?.memberCount)) {
            return freshGuild.memberCount;
        }
    } catch {
        // The cached value is still better than failing the welcome message.
    }

    return Number.isInteger(guild?.memberCount) ? guild.memberCount : 0;
}

export function getWelcomeMemberNumber(db, guildId, _userId, currentMemberCount = 0) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS welcome_member_sequence (
            guild_id   TEXT PRIMARY KEY,
            last_number INTEGER NOT NULL
        )
    `);

    const row = db.prepare(`
        SELECT last_number
        FROM welcome_member_sequence
        WHERE guild_id = ?
    `).get(guildId);

    const lastNumber = row?.last_number ?? 0;
    const nextNumber = Math.max(Number(currentMemberCount) || 0, lastNumber) + 1;

    db.prepare(`
        INSERT INTO welcome_member_sequence (guild_id, last_number)
        VALUES (?, ?)
        ON CONFLICT(guild_id) DO UPDATE SET last_number = excluded.last_number
    `).run(guildId, nextNumber);

    return nextNumber;
}
