// ══════════════════════════════════════════
//  cogs/logger.js
//  Developed by iam.alpha, Founder of UltraCodeSpace Group
// ══════════════════════════════════════════

import { 
    EmbedBuilder, 
    Events, 
    PermissionFlagsBits, 
    SlashCommandBuilder,
    AuditLogEvent
} from 'discord.js';
import { openDb } from '../lib/db-common.js';
import { join } from 'path';
import { ensureDataDir } from '../lib/data-dir.js';

const dataDir = ensureDataDir();

// إعداد قاعدة البيانات (تلقائياً في مجلد المشروع الأساسي)
const DB_PATH = join(dataDir, 'logger.db');
const db = openDb(DB_PATH);

// قناة اللوج الرئيسية — افتراضيًا روم اللوجات
const MAIN_LOG_CHANNEL_ID = process.env.LOG_CHANNEL_ID || '1558936639731015763';
import { GUILD_ID as TARGET_GUILD_ID } from '../config.js';

// إنشاء الجدول إذا لم يكن موجوداً
db.exec(`
    CREATE TABLE IF NOT EXISTS log_settings (
        guild_id TEXT PRIMARY KEY,
        channel_id TEXT
    )
`);

// زرع القناة الافتراضية لو مفيش إعداد لسه (بيتخطى لو GUILD_ID مش معرّف)
if (TARGET_GUILD_ID) {
    db.prepare('INSERT OR IGNORE INTO log_settings (guild_id, channel_id) VALUES (?, ?)')
      .run(TARGET_GUILD_ID, MAIN_LOG_CHANNEL_ID);
} else {
    console.log('⚠️ [Logger] GUILD_ID غير معرّف في .env — تخطّي تعيين قناة اللوج الافتراضية للسيرفر');
}

const loggerCog = {
    // البحث عن منفذ العملية في سجل التدقيق
    async fetchExecutor(guild, type, targetId, maxAgeMs = 15000) {
        try {
            const fetched = await guild.fetchAuditLogs({ limit: 6, type });
            const now = Date.now();
            const entries = [...(fetched?.entries?.values?.() ?? [])];
            const hit = entries.find((e) =>
                String(e?.targetId) === String(targetId) && now - Number(e?.createdTimestamp ?? 0) <= maxAgeMs
            );
            return hit?.executor ?? null;
        } catch { return null; }
    },
    // إعداد الأمر البرمجي لضبط قناة السجلات
    data: new SlashCommandBuilder()
        .setName('set-logs')
        .setDescription('⚙️ ضبط قناة السجلات المتطورة لـ 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋')
        .addChannelOption(option => 
            option.setName('channel')
                .setDescription('القناة المراد إرسال السجلات إليها')
                .setRequired(true))
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction) {
        const channel = interaction.options.getChannel('channel');
        
        db.prepare('INSERT OR REPLACE INTO log_settings (guild_id, channel_id) VALUES (?, ?)')
          .run(interaction.guild.id, channel.id);

        const embed = new EmbedBuilder()
            .setTitle('✅ تم ضبط نظام السجلات')
            .setDescription(`سيتم الآن إرسال جميع تحديثات السيرفر إلى ${channel}`)
            .setColor(0x8B5CF6) // لون بنفسجي (Cyberpunk style)
            .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • سجل البوت' });

        await interaction.reply({ embeds: [embed], ephemeral: true });
    },

    // بناء كتلة Diff بتنسيق ديسكورد: القديم أحمر (-) والجديد أخضر (+)
    buildDiffBlock(oldText, newText) {
        const o = String(oldText ?? '');
        const n = String(newText ?? '');
        if (!o || !n) return null;
        let i = 0;
        while (i < o.length && i < n.length && o[i] === n[i]) i++;
        let j = 0;
        while (j < o.length - i && j < n.length - i && o[o.length - 1 - j] === n[n.length - 1 - j]) j++;
        const removed = o.slice(i, o.length - j);
        const added = n.slice(i, n.length - j);
        if (!removed && !added) return null;
        const block = ['```diff'];
        if (removed.length) block.push(`- ${removed.slice(-400)}`);
        if (added.length) block.push(`+ ${added.slice(-400)}`);
        block.push('```');
        return block.join('\n');
    },

    // ميزة تعقب حذف الرسائل (شكل محسّن: المرفقات بروابط ومعاينة)
    async onMessageDelete(message) {
        if (!message.guild || message.author?.bot) return;

        const settings = db.prepare('SELECT channel_id FROM log_settings WHERE guild_id = ?').get(message.guild.id);
        if (!settings) return;

        const logChannel = message.guild.channels.cache.get(settings.channel_id);
        if (!logChannel) return;

        const attachments = [...(message.attachments?.values?.() ?? [])];
        const attachLines = attachments.length
            ? '\n\n📎 **المرفقات:**\n' + attachments.map(a => `• ${a.name} — ${a.url}`).join('\n').slice(0, 2900)
            : '';
        const imageAtt = attachments.find(a => String(a.contentType ?? '').startsWith('image/'));

        const executor = await loggerCog.fetchExecutor(message.guild, AuditLogEvent.MessageDelete, message.id);

        const logEmbed = new EmbedBuilder()
            .setAuthor({ name: '🗑️ رسالة محذوفة', iconURL: message.author.displayAvatarURL() })
            .setColor(0xE74C3C) // أحمر للتحذير
            .setDescription(
                `**🛠️ المنفذ:** ${executor ? `${executor} (\`${executor.id}\`)` : 'غير معروف'}\n` +
                `**👤 صاحب الرسالة:** ${message.author} (\`${message.author.id}\`)\n` +
                `**📍 الروم:** ${message.channel}\n\n` +
                (message.content
                    ? `> ${String(message.content).slice(0, 1000).replace(/\n/g, '\n> ')}`
                    : '`لا يوجد نص (قد تكون صورة أو ملف)`') +
                attachLines
            )
            .setTimestamp()
            .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • سجل الحذف' });

        if (imageAtt) logEmbed.setImage(imageAtt.proxyURL || imageAtt.url);
        await logChannel.send({ embeds: [logEmbed] });
    },

    // حذف جماعي للرسائل
    async onMessageBulkDelete(messages, channel) {
        const guild = channel?.guild;
        if (!guild) return;
        const count = messages?.size ?? 0;
        if (!count) return;

        const settings = db.prepare('SELECT channel_id FROM log_settings WHERE guild_id = ?').get(guild.id);
        if (!settings) return;
        const logChannel = guild.channels.cache.get(settings.channel_id);
        if (!logChannel) return;

        const executor = await loggerCog.fetchExecutor(guild, AuditLogEvent.MessageBulkDelete, channel.id);
        const authors = new Map();
        for (const m of messages.values()) {
            if (m.author) authors.set(m.author.id, m.author);
        }
        const authorLines = [...authors.values()].slice(0, 10).map((u) => `• ${u} (\`${u.id}\`)`).join('\n');
        const sample = [...messages.values()].slice(0, 5)
            .map((m) => `• ${m.author?.username ?? 'غير معروف'}: ${String(m.content ?? '').slice(0, 80) || '(بدون نص)'}`)
            .join('\n');

        const embed = new EmbedBuilder()
            .setTitle('🗑️ حذف رسائل عضو')
            .setColor(0xE74C3C)
            .addFields(
                { name: 'المنفذ', value: executor ? `<@${executor.id}> · \`${executor.id}\`` : 'غير معروف' },
                { name: 'صاحب الرسائل', value: authorLines || 'غير معروف' },
                { name: 'الروم', value: `${channel} · \`${channel.id}\`` },
                { name: 'العدد المسجل', value: String(count) },
            )
            .setTimestamp()
            .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • سجل الحذف' });
        if (sample) embed.addFields({ name: 'عينة من الرسائل', value: sample.slice(0, 1024) });

        await logChannel.send({ embeds: [embed] });
    },

    // ميزة تعقب تعديل الرسائل — بتنسيق Diff (أحمر للقديم / أخضر للجديد)
    async onMessageUpdate(oldMessage, newMessage) {
        if (!oldMessage.guild || oldMessage.author?.bot) return;
        if (oldMessage.content === newMessage.content) return;

        const settings = db.prepare('SELECT channel_id FROM log_settings WHERE guild_id = ?').get(oldMessage.guild.id);
        if (!settings) return;

        const logChannel = oldMessage.guild.channels.cache.get(settings.channel_id);
        if (!logChannel) return;

        const diff = loggerCog.buildDiffBlock(oldMessage.content, newMessage.content);
        if (!diff) return;

        const editEmbed = new EmbedBuilder()
            .setAuthor({ name: '✏️ رسالة معدّلة', iconURL: oldMessage.author.displayAvatarURL() })
            .setColor(0xF39C12) // برتقالي للتحرير
            .setDescription(
                `**📤 من:** ${oldMessage.author} (\`${oldMessage.author.id}\`)\n` +
                `**📍 المكان:** ${oldMessage.channel} · [الرسالة](${newMessage.url})\n\n` +
                `**التعديل:**\n${diff}`
            )
            .setTimestamp()
            .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • سجل التعديل' });

        await logChannel.send({ embeds: [editEmbed] });
    }
};

// تصدير الـ Cog للتوافق مع محرك البوت الخاص بك
export async function setup(client) {
    if (!client.slashCommands) client.slashCommands = new Map();
    client.slashCommands.set(loggerCog.data.name, loggerCog);

    // ربط الأحداث (Events)
    client.on(Events.MessageDelete, (message) => loggerCog.onMessageDelete(message));
    client.on(Events.MessageBulkDelete, (messages, channel) => loggerCog.onMessageBulkDelete(messages, channel));
    client.on(Events.MessageUpdate, (oldMessage, newMessage) => loggerCog.onMessageUpdate(oldMessage, newMessage));
    
    console.log('✅ Logger Cog Loaded Successfully.');
}