// ═══════════════════════════════════════════════════════════════
//  🎨  lib/logstyle.js — موحّد ستايل اللوجات لكل الكوجز
//
//  استخدمه في أي cog بيبعت embed لوج عشان الشكل يبقى متناسق:
//  نفس الألوان، نفس الفوتر، وختم التوقيت.
// ═══════════════════════════════════════════════════════════════

import { EmbedBuilder } from 'discord.js';

// ── لوحة ألوان موحّدة ──
export const LOG_COLOR = {
    success: 0x22c55e,   // أخضر — نجاح
    info:    0x3b82f6,   // أزرق — معلومات
    warn:    0xf59e0b,   // أصفر/برتقالي — تحذير
    danger:  0xef4444,   // أحمر — خطر/منع
    violet:  0x8b5cf6,   // بنفسجي — تحقق/هوية
    blurple: 0x8b5cf6,   // بنفسجي — ثيم 𝐓𝐨𝐤𝐲𝐨 (عام/براند)
    dark:    0x2b2d31,   // غامق — لوحات
};

const LOG_FOOTER = '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋';

// ── Builder موحّد ──
export function styledLog({
    color = LOG_COLOR.info,
    title,
    description,
    fields = [],
    thumbnail,
    image,
    footer = LOG_FOOTER,
    footerIcon,
    timestamp = true,
    author,
} = {}) {
    const embed = new EmbedBuilder().setColor(color);

    if (author) {
        embed.setAuthor(
            typeof author === 'string' ? { name: author } : { name: author.name, iconURL: author.iconURL }
        );
    }
    if (title) embed.setTitle(title);
    if (description) embed.setDescription(description);
    if (fields.length) embed.addFields(fields);
    if (thumbnail) embed.setThumbnail(thumbnail);
    if (image) embed.setImage(image);

    embed.setFooter(footerIcon ? { text: footer, iconURL: footerIcon } : { text: footer });
    if (timestamp) embed.setTimestamp();

    return embed;
}