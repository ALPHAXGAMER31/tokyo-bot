// ═══════════════════════════════════════════════════════════════
//  📢  cogs/news_divider.js — خط فاصل GIF متحرك تلقائي في روم الأخبار
//   • يراقب قناة الأخبار (1575853658048827523)
//   • أول ما تتبعت رسالة جديدة من عضو/أدمن يرسل خط GIF متحرك تحتها
// ═══════════════════════════════════════════════════════════════

import { Events } from 'discord.js';

const NEWS_CHANNEL_ID = process.env.NEWS_CHANNEL_ID || '1575853658048827523';
const DIVIDER_GIF_URL =
    process.env.NEWS_DIVIDER_GIF_URL ||
    'https://unbcktkmxooigfovgwah.supabase.co/storage/v1/object/public/store-assets/news-divider.gif';

let cachedGifBuffer = null;

async function getDividerPayload() {
    if (!cachedGifBuffer) {
        try {
            const res = await fetch(DIVIDER_GIF_URL);
            if (res.ok) {
                cachedGifBuffer = Buffer.from(await res.arrayBuffer());
            }
        } catch { /* fallback to URL */ }
    }
    if (cachedGifBuffer) {
        return { files: [{ attachment: cachedGifBuffer, name: 'tokyo-divider.gif' }] };
    }
    return { content: DIVIDER_GIF_URL };
}

export function setup(client) {
    let debounceTimer = null;

    client.on(Events.MessageCreate, (message) => {
        if (!message?.guild || message.author?.bot || message.system) return;
        if (message.channelId !== NEWS_CHANNEL_ID) return;

        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(async () => {
            debounceTimer = null;
            try {
                const payload = await getDividerPayload();
                await message.channel.send(payload);
            } catch (err) {
                console.warn('[news_divider] failed:', err.message);
            }
        }, 1200);
        debounceTimer.unref?.();
    });

    console.log(`  └─ 📢 Loaded News Divider GIF (${NEWS_CHANNEL_ID})`);
}
