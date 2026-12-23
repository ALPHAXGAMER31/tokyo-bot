// ═══════════════════════════════════════════════════════════════
//  🤖 AI Hub Handler — خدمة الرد الذكي داخل لوحة 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋
//  مخصص للاستدعاء عبر لوحة /tokyo أو الأنظمة الداخلية فقط
//  (بدون أي أوامر سلاش خارجية)
// ═══════════════════════════════════════════════════════════════

import {
    EmbedBuilder,
    MessageFlags,
} from 'discord.js';
import { askAI } from '../lib/ai.js';
import { getAiMemoryDb, converseWithMemory, clearHistory } from '../lib/ai-memory.js';

export function setup(client) {
    const handleAiExecution = async (interaction, questionText) => {
        const question = questionText ||
            interaction.options?.getString?.('question') ||
            interaction.fields?.getTextInputValue?.('question') ||
            interaction.fields?.getTextInputValue?.('query');

        if (!question || !question.trim()) {
            return interaction.reply({
                content: '❓ يرجى كتابة سؤالك بوضوح.',
                flags: MessageFlags.Ephemeral,
            });
        }

        let acked = false;
        try {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            acked = true;
        } catch {
            // Already acknowledged
        }

        try {
            // 🧠 ذاكرة المحادثة: بنجيب آخر رسايل العضو (لكل سيرفر) ونبعتها مع السؤال
            const memoryKey = {
                guildId: interaction.guildId ?? interaction.guild?.id ?? 'dm',
                userId: interaction.user?.id ?? 'unknown',
            };
            let answer = null;
            try {
                answer = await converseWithMemory(getAiMemoryDb(), {
                    ...memoryKey,
                    question: question.trim(),
                    username: interaction.user.username,
                    ask: (q, u, opts) => askAI(q, u, opts),
                });
            } catch (memErr) {
                console.warn('[AI-Chat] memory fallback:', memErr?.message ?? memErr);
                answer = await askAI(question.trim(), interaction.user.username);
            }
            if (!answer) {
                const failMsg = '⚠️ عذراً، لم أتمكن من الحصول على رد حالياً. يرجى المحاولة لاحقاً.';
                return acked
                    ? interaction.editReply({ content: failMsg }).catch(() => {})
                    : interaction.reply({ content: failMsg, flags: MessageFlags.Ephemeral }).catch(() => {});
            }

            const embed = new EmbedBuilder()
                .setTitle('🤖 𝐓𝐨𝐤𝐲𝐨 𝔹𝕆𝕋')
                .setColor(0x38bdf8)
                .setDescription(answer)
                .addFields({
                    name: '❓ السؤال المطروح',
                    value: question.length > 500 ? question.slice(0, 497) + '...' : question,
                    inline: false,
                })
                .setFooter({ text: '𝐓𝐨𝐤𝐲𝐨 𝗖𝗢𝗠𝗠𝗨𝗡𝗜𝗧𝗬 • TOKYO BOT' })
                .setTimestamp();

            if (acked) {
                await interaction.editReply({ embeds: [embed] }).catch(() => {});
            } else {
                await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral }).catch(() => {});
            }
        } catch (err) {
            console.error('[AI-Chat] Execution error:', err.message);
            const errReply = { content: '❌ حدث خطأ أثناء معالجة الرد.' };
            if (acked) {
                await interaction.editReply(errReply).catch(() => {});
            } else {
                await interaction.reply({ ...errReply, flags: MessageFlags.Ephemeral }).catch(() => {});
            }
        }
    };

    // تسجيل داخلي لتشغيل مودال لوحة /tokyo فقط (لن يُسجل في ديسكورد كأمر سلاش)
    client.slashCommands.set('ai', {
        execute: async (interaction) => handleAiExecution(interaction),
    });

    // 🧹 مسح ذاكرة المحادثة — زر «مسح المحادثة» في لوحة /tokyo
    client.slashCommands.set('ai-reset', {
        execute: async (interaction) => {
            const guildId = interaction.guildId ?? interaction.guild?.id ?? 'dm';
            const userId = interaction.user?.id;
            let removed = 0;
            try { removed = clearHistory(getAiMemoryDb(), guildId, userId); } catch { removed = 0; }
            return interaction.reply({
                content: removed
                    ? '🧹 مسحت محادثتنا السابقة — نبدأ من جديد.'
                    : 'ℹ️ مفيش محادثة محفوظة تمسحها.',
                flags: MessageFlags.Ephemeral,
            });
        },
    });

    console.log('  └─ 🤖 Loaded AI Chat handler + memory (internal for /tokyo)');
}
