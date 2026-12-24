import { openDb } from '../lib/db-common.js';
import { join } from 'path';
import { ensureDataDir } from '../lib/data-dir.js';
import {
    initWelcomeSchema,
    getWelcomeConfig,
    setWelcomeConfig,
    invalidateWelcomeConfigCache,
} from '../lib/welcome-db.js';

const dataDir = ensureDataDir();

import { GUILD_ID } from '../config.js';
const AT_WELCOME_CHANNEL_ID = process.env.WELCOME_CHANNEL_ID || '1560463455847186513'; // 👋│الترحيب
const AT_RULES_CHANNEL_ID = process.env.RULES_CHANNEL_ID || '1575853683667894362'; // 📜・𝗥𝘂𝗹𝗲𝘀
const WELCOME_THUMBNAIL_URL = process.env.WELCOME_THUMBNAIL_URL || 'me.png';
// اللينك القديم (Pinterest) — بنستبدله بالصورة المحلية لو لسه متسجل في أي سيرفر
const LEGACY_WELCOME_THUMBNAIL_URL = 'https://i.pinimg.com/736x/cc/10/2d/cc102d78ec833b13a053f601c6fff3d7.jpg';

const WELCOME_MESSAGE =
    `🎉 **أهلاً {user}!**\n` +
    `أهلًا بيك في **{server}** — أنت العضو رقم **{memberCountOrdinal}** عندنا 🎊\n\n` +
    `📜 اقرأ القوانين: <#${AT_RULES_CHANNEL_ID}>\n` +
    `🛡️ لو عندك أي استفسار، اتكلم في المودرتيشن أو افتح تذكرة.\n` +
    `نتمنى لك أجمل الأوقات معانا! 💜`;

export async function setup() {
    if (!GUILD_ID) {
        console.log('  ⏭️  [Welcome Defaults] skipped (GUILD_ID غير معرّف في .env — الوحده دي خاصة بسيرفر محدد)');
        return;
    }
    const db = openDb(join(dataDir, 'welcome.db'));
    initWelcomeSchema(db);

    const existing = getWelcomeConfig(db, GUILD_ID);
    if (!existing) {
        setWelcomeConfig(db, GUILD_ID, {
            enabled: 1,
            welcome_channel_id: AT_WELCOME_CHANNEL_ID,
            welcome_message: WELCOME_MESSAGE,
            image_url: WELCOME_THUMBNAIL_URL,
            image_enabled: 1,
        });
        console.log(`✅ [Welcome Defaults] seeded welcome config (channel ${AT_WELCOME_CHANNEL_ID}) for guild ${GUILD_ID}`);
    } else {
        // كمّل الفجوات بس — متعدلش على رسالة/تفضيلات رُكّبها المستخدم
        const fixes = {};
        if (!existing.welcome_channel_id) fixes.welcome_channel_id = AT_WELCOME_CHANNEL_ID;
        if (!existing.welcome_message) fixes.welcome_message = WELCOME_MESSAGE;
        if (!existing.image_url || existing.image_url === LEGACY_WELCOME_THUMBNAIL_URL) {
            fixes.image_url = WELCOME_THUMBNAIL_URL;
            fixes.image_enabled = 1;
        }
        if (Object.keys(fixes).length) {
            setWelcomeConfig(db, GUILD_ID, fixes);
            invalidateWelcomeConfigCache(GUILD_ID);
        }
        console.log(`✅ [Welcome Defaults] reconciled welcome config for guild ${GUILD_ID}`);
    }
    db.close();
}