// cogs/media.js — نظام الوسائط المتعددة (Media Player)
// Developed by iam.alpha, Founder of UltraCodeSpace Group

import {
    SlashCommandBuilder,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
} from 'discord.js';
import { DisTube, Song } from 'distube';
import { YtDlpPlugin, json as ytDlpJson } from '@distube/yt-dlp';
import { SoundCloudPlugin } from '@distube/soundcloud';
import { createLogger } from '../lib/logger.js';
import ffmpegPath from 'ffmpeg-static';
const log = createLogger('Music');

function isQuranOwner(interaction) {
    return true; // متاح لجميع الأعضاء للاستماع إلى القرآن الكريم
}

const NOT_OWNER_EMBED = () => new EmbedBuilder()
    .setTitle('🔒 مالك البوت فقط')
    .setDescription('أوامر القرآن للمالك فقط. اطلب من مالك البوت إضافتك كأونر.')
    .setColor(COLOR_ERROR);

// ══════════════════════════════════════════
//              CONSTANTS
// ══════════════════════════════════════════
const COLOR         = 0x2b2d31;
const COLOR_PLAYING = 0x00ff00;
const COLOR_PAUSED  = 0xffa500;
const COLOR_ERROR   = 0xff0000;
const AUTO_DISCONNECT_MS = 3 * 60 * 1000; // 3 minutes
const QUEUE_PAGE_SIZE = 10;

const FILTERS = {
    bassboost:  '🔊 Bass Boost',
    echo:       '🌫️ Echo',
    karaoke:    '🎤 Karaoke',
    nightcore:  '🌙 Nightcore',
    vaporwave:  '🌊 Vaporwave',
    flanger:    '🌀 Flanger',
    gate:       '🚪 Gate',
    haas:       '👂 Haas',
    reverse:    '⏪ Reverse',
    surrounder: '🔈 Surround',
    chorus:     '🎶 Chorus',
    normal:     '✅ Normal (إيقاف الفلاتر)',
};

// ── Quran Reciters & Approved Playlists ───────────────────────────────────────
const RECITERS = [
    { name: 'عبد الباسط عبد الصمد',  emoji: '🎙️', id: 'PL7FQ8_TtkWWGPqGeX1t9Y7Ls4c_n6Fx8_' },
    { name: 'محمد صديق المنشاوي',   emoji: '🎙️', id: 'PLqO5zpIdMQf-68yQ9nXc_bYmJQRFQj7sc' },
    { name: 'المنشاوي (البطيء)',     emoji: '🎙️', id: 'PLNkRL91lIUjsMu_i57ivb2lgN-Y2uutC_' },
    { name: 'محمود خليل الحصري',     emoji: '🎙️', id: 'PL7FQ8_TtkWWGIBbI_pRpjKbjgpLI7yYeg' },
    { name: 'مصطفى إسماعيل',         emoji: '🎙️', id: 'PLNkRL91lIUjuFwSULZzqZm2w4BX6QRlRc' },
    { name: 'عبد الرحمن السديس',     emoji: '🎙️', id: 'PLdjxZcgE9WhBLFSLqU_2hvyA73BPaBbSq' },
    { name: 'سعود الشريم',           emoji: '🎙️', id: 'PLKWoFWx8wC0j_SLXqQiosvmlJSlVgLhvt' },
    { name: 'ياسر الدوسري',         emoji: '🎙️', id: 'PLcfTEOxzCnrMWhjEuJg6uMwZEyA_znrxT' },
    { name: 'سعد الغامدي',           emoji: '🎙️', id: 'PLdQj5ms1PRKF5qdU0tS65nWLJlNuVq4o2' },
    { name: 'أحمد العجمي',           emoji: '🎙️', id: 'PL5jkFTg3NXIzOU5jMtn8odJNksLa06k99' },
    { name: 'ناصر القطامي',          emoji: '🎙️', id: 'PL-sa9KeWBTHJxW8eZwG6WWyZCDL1F_OW7' },
];

const APPROVED_PLAYLIST_IDS = new Set(RECITERS.map(r => r.id));

function getReciterByPlaylistId(id) {
    return RECITERS.find(r => r.id === id) || null;
}

// ── 114 Surahs of the Holy Quran ─────────────────────────────────────────────
const SURAH_LIST = [
    { num: 1,    name: 'الفاتحة' },
    { num: 2,    name: 'البقرة' },
    { num: 3,    name: 'آل عمران' },
    { num: 4,    name: 'النساء' },
    { num: 5,    name: 'المائدة' },
    { num: 6,    name: 'الأنعام' },
    { num: 7,    name: 'الأعراف' },
    { num: 8,    name: 'الأنفال' },
    { num: 9,    name: 'التوبة' },
    { num: 10,   name: 'يونس' },
    { num: 11,   name: 'هود' },
    { num: 12,   name: 'يوسف' },
    { num: 13,   name: 'الرعد' },
    { num: 14,   name: 'إبراهيم' },
    { num: 15,   name: 'الحجر' },
    { num: 16,   name: 'النحل' },
    { num: 17,   name: 'الإسراء' },
    { num: 18,   name: 'الكهف' },
    { num: 19,   name: 'مريم' },
    { num: 20,   name: 'طه' },
    { num: 21,   name: 'الأنبياء' },
    { num: 22,   name: 'الحج' },
    { num: 23,   name: 'المؤمنون' },
    { num: 24,   name: 'النور' },
    { num: 25,   name: 'الفرقان' },
    { num: 26,   name: 'الشعراء' },
    { num: 27,   name: 'النمل' },
    { num: 28,   name: 'القصص' },
    { num: 29,   name: 'العنكبوت' },
    { num: 30,   name: 'الروم' },
    { num: 31,   name: 'لقمان' },
    { num: 32,   name: 'السجدة' },
    { num: 33,   name: 'الأحزاب' },
    { num: 34,   name: 'سبأ' },
    { num: 35,   name: 'فاطر' },
    { num: 36,   name: 'يس' },
    { num: 37,   name: 'الصافات' },
    { num: 38,   name: 'ص' },
    { num: 39,   name: 'الزمر' },
    { num: 40,   name: 'غافر' },
    { num: 41,   name: 'فصلت' },
    { num: 42,   name: 'الشورى' },
    { num: 43,   name: 'الزخرف' },
    { num: 44,   name: 'الدخان' },
    { num: 45,   name: 'الجاثية' },
    { num: 46,   name: 'الأحقاف' },
    { num: 47,   name: 'محمد' },
    { num: 48,   name: 'الفتح' },
    { num: 49,   name: 'الحجرات' },
    { num: 50,   name: 'ق' },
    { num: 51,   name: 'الذاريات' },
    { num: 52,   name: 'الطور' },
    { num: 53,   name: 'النجم' },
    { num: 54,   name: 'القمر' },
    { num: 55,   name: 'الرحمن' },
    { num: 56,   name: 'الواقعة' },
    { num: 57,   name: 'الحديد' },
    { num: 58,   name: 'المجادلة' },
    { num: 59,   name: 'الحشر' },
    { num: 60,   name: 'الممتحنة' },
    { num: 61,   name: 'الصف' },
    { num: 62,   name: 'الجمعة' },
    { num: 63,   name: 'المنافقون' },
    { num: 64,   name: 'التغابن' },
    { num: 65,   name: 'الطلاق' },
    { num: 66,   name: 'التحريم' },
    { num: 67,   name: 'الملك' },
    { num: 68,   name: 'القلم' },
    { num: 69,   name: 'الحاقة' },
    { num: 70,   name: 'المعارج' },
    { num: 71,   name: 'نوح' },
    { num: 72,   name: 'الجن' },
    { num: 73,   name: 'المزمل' },
    { num: 74,   name: 'المدثر' },
    { num: 75,   name: 'القيامة' },
    { num: 76,   name: 'الإنسان' },
    { num: 77,   name: 'المرسلات' },
    { num: 78,   name: 'النبأ' },
    { num: 79,   name: 'النازعات' },
    { num: 80,   name: 'عبس' },
    { num: 81,   name: 'التكوير' },
    { num: 82,   name: 'الإنفطار' },
    { num: 83,   name: 'المطففين' },
    { num: 84,   name: 'الإنشقاق' },
    { num: 85,   name: 'البروج' },
    { num: 86,   name: 'الطارق' },
    { num: 87,   name: 'الأعلى' },
    { num: 88,   name: 'الغاشية' },
    { num: 89,   name: 'الفجر' },
    { num: 90,   name: 'البلد' },
    { num: 91,   name: 'الشمس' },
    { num: 92,   name: 'الليل' },
    { num: 93,   name: 'الضحى' },
    { num: 94,   name: 'الشرح' },
    { num: 95,   name: 'التين' },
    { num: 96,   name: 'العلق' },
    { num: 97,   name: 'القدر' },
    { num: 98,   name: 'البينة' },
    { num: 99,   name: 'الزلزلة' },
    { num: 100,  name: 'العاديات' },
    { num: 101,  name: 'القارعة' },
    { num: 102,  name: 'التكاثر' },
    { num: 103,  name: 'العصر' },
    { num: 104,  name: 'الهمزة' },
    { num: 105,  name: 'الفيل' },
    { num: 106,  name: 'قريش' },
    { num: 107,  name: 'الماعون' },
    { num: 108,  name: 'الكوثر' },
    { num: 109,  name: 'الكافرون' },
    { num: 110,  name: 'النصر' },
    { num: 111,  name: 'المسد' },
    { num: 112,  name: 'الإخلاص' },
    { num: 113,  name: 'الفلق' },
    { num: 114,  name: 'الناس' },
];

// ══════════════════════════════════════════
//              DISTUBE INSTANCE
// ══════════════════════════════════════════
let distube;
const idleTimers = new Map(); // guildId → timeout
const loopingPlaylists = new Map(); // guildId → { songs[], playedOnce: bool }

function getDistube(client) {
    if (distube) return distube;
    distube = new DisTube(client, {
        emitNewSongOnly: false,
        emitAddSongWhenCreatingQueue: true,
        emitAddListWhenCreatingQueue: true,
        ffmpeg: {
            path: ffmpegPath,
        },
        plugins: [
            new SoundCloudPlugin(),
            new YtDlpPlugin({ update: false }),
        ],
    });
    distube.on("initQueue", (queue) => {
        queue.voice.audioPlayer.behaviors.maxMissedFrames = 20;
    });
    return distube;
}

// ══════════════════════════════════════════
//              HELPERS
// ══════════════════════════════════════════
import { spawn } from 'child_process';
import path from 'path';

// Resolve yt-dlp the same way @distube/yt-dlp does: platform-specific
// filename, inside the package's bin dir — relative to the app root, not
// process.cwd() (which differs when the bot is launched from elsewhere).
const YTDLP_BIN = path.join(
    process.env.YTDLP_DIR || path.join(import.meta.dirname, '..', 'node_modules', '@distube', 'yt-dlp', 'bin'),
    process.env.YTDLP_FILENAME || `yt-dlp${process.platform === 'win32' ? '.exe' : ''}`,
);

function execYtDlp(args) {
    return new Promise((resolve, reject) => {
        const cp = spawn(YTDLP_BIN, args, { windowsHide: true });
        let out = '', err = '';
        cp.stdout.on('data', d => out += d);
        cp.stderr.on('data', d => err += d);
        cp.on('error', reject);
        cp.on('close', code => code === 0 ? resolve(out) : reject(new Error(err.trim() || `yt-dlp exit ${code}`)));
    });
}

async function searchYouTube(query) {
    const out = await execYtDlp(['--default-search', 'ytsearch1', '--no-warnings', '--skip-download', '--simulate', '--print', '%(title)s\t%(duration)s\t%(webpage_url)s\t%(thumbnail)s', `ytsearch1:${query}`]);
    const [title, duration, url, thumbnail] = out.trim().split('\t');
    if (!url) throw new Error('لم يتم العثور على نتائج');
    return { url, title: title || 'بدون عنوان', duration: Number(duration) || 0, thumbnail };
}

async function getDirectAudioUrl(url) {
    const out = await execYtDlp(['--no-warnings', '-f', 'bestaudio/best', '-g', url]);
    const direct = out.trim().split('\n')[0];
    if (!direct || !/^https?:\/\//.test(direct)) throw new Error('فشل استخراج رابط الصوت');
    return direct;
}
function formatDuration(sec) {
    if (!sec && sec !== 0) return '未知';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
}

function resetIdleTimer(guildId, dt) {
    clearTimeout(idleTimers.get(guildId));
    idleTimers.delete(guildId);
}

function startIdleTimer(guildId, dt, client) {
    resetIdleTimer(guildId, dt);
    const timer = setTimeout(async () => {
        try {
            const queue = dt.getQueue(guildId);
            if (queue && queue.songs.length > 0 && queue.songs[0]) {
                // still playing — don't disconnect
                return;
            }
            const conn = dt.voices.get(guildId);
            if (conn) {
                dt.voices.leave(guildId);
                log.info(`Auto-disconnect from guild ${guildId} (idle 3min)`);
            }
        } catch {}
        idleTimers.delete(guildId);
    }, AUTO_DISCONNECT_MS);
    idleTimers.set(guildId, timer);
}

function buildPlayerRow(isPaused) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('mu_pause')
            .setLabel(isPaused ? '▶️ استئناف' : '⏸️ إيقاف مؤقت')
            .setStyle(isPaused ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('mu_skip')
            .setLabel('⏭️ تخطي')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('mu_stop')
            .setLabel('⏹️ إيقاف')
            .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
            .setCustomId('mu_loop')
            .setLabel('🔁 تكرار')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('mu_shuffle')
            .setLabel('🔀 خلط')
            .setStyle(ButtonStyle.Secondary),
    );
}

function buildSecondRow() {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('mu_queue')
            .setLabel('📋 القائمة')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('mu_volume')
            .setLabel('🔊 الصوت')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('mu_nowplaying')
            .setLabel('🎵 الحالية')
            .setStyle(ButtonStyle.Primary),
    );
}

function buildFilterRow() {
    const options = Object.entries(FILTERS).slice(0, 25).map(([key, label]) => ({
        label,
        value: key,
    }));
    return new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('mu_filter_select')
            .setPlaceholder('اختر فلتر صوتي...')
            .addOptions(options),
    );
}

function nowPlayingEmbed(queue, song) {
    const status = queue.paused ? '⏸️ متوقف مؤقتاً' : '🎵 قيد التشغيل';
    const color  = queue.paused ? COLOR_PAUSED : COLOR_PLAYING;
    const loopMode = queue.repeatMode === 0 ? 'مغلق' : queue.repeatMode === 1 ? 'سورة واحدة' : 'الكل';

    const currentTimeSafe = typeof queue.currentTime === 'number' && !isNaN(queue.currentTime) ? queue.currentTime : 0;
    const songDurationSafe = typeof song.duration === 'number' && !isNaN(song.duration) ? Math.max(song.duration, currentTimeSafe) : currentTimeSafe;

    const embed = new EmbedBuilder()
        .setTitle(status)
        .setDescription(`**[${song.name}](${song.url})**`)
        .setColor(color)
        .addFields(
            { name: '⏱️ المدة',   value: `${formatDuration(songDurationSafe)}`, inline: true },
            { name: '🔊 الصوت',   value: `${queue.volume}%`,                inline: true },
            { name: '🔁 التكرار', value: loopMode,                          inline: true },
            { name: '📊 التقدم',  value: `\`${formatDuration(currentTimeSafe)} / ${formatDuration(songDurationSafe)}\``, inline: false },
        );

    if (song.thumbnail && /^https?:\/\//.test(song.thumbnail)) embed.setThumbnail(song.thumbnail);
    embed.setFooter({ text: `طلب بواسطة ${song.user?.tag || 'مجهول'} • iam.alpha` });

    return embed;
}

// ══════════════════════════════════════════
//              SETUP
// ══════════════════════════════════════════
export async function setup(client) {
    const dt = getDistube(client);

    // ── Distube Events ──
    dt.on('playSong', (queue, song) => {
        log.debug(`[CUSTOM] playSong fired, songs[0].url=${queue.songs[0]?.url} stream.url=${queue.songs[0]?.stream?.url} name=${queue.songs[0]?.name}`);
        resetIdleTimer(queue.id, dt);
        if (song.metadata?.isQuran) return; // quran.js renders its own embed
        const channel = queue.textChannel;
        if (!channel) return;
        channel.send({
            embeds: [nowPlayingEmbed(queue, song)],
            components: [buildPlayerRow(false), buildSecondRow()],
        }).catch(() => {});
    });

    dt.on('addSong', (queue, song) => {
        if (song.metadata?.isQuran) return;
        if (song.metadata?.bulkAdd) return; // skip per-song embeds during bulk playlist add
        const channel = queue.textChannel;
        if (!channel) return;
        const embed = new EmbedBuilder()
            .setTitle('➕ تمت الإضافة للقائمة')
            .setDescription(`**[${song.name}](${song.url})**`)
            .setColor(COLOR)
            .addFields(
                { name: '⏱️ المدة', value: formatDuration(song.duration), inline: true },
                { name: '📋 الموقع', value: `${queue.songs.length} في القائمة`, inline: true },
            );
        if (song.thumbnail && /^https?:\/\//.test(song.thumbnail)) embed.setThumbnail(song.thumbnail);
        embed.setFooter({ text: 'iam.alpha' });
        channel.send({ embeds: [embed] }).catch(() => {});
    });

    dt.on('addList', (queue, playlist) => {
        const channel = queue.textChannel;
        if (!channel) return;
        const name = playlist?.name || playlist?.title || 'بلايليست بدون اسم';
        const count = playlist?.songs?.length ?? 0;
        const embed = new EmbedBuilder()
            .setTitle('📋 تمت إضافة بلايليست')
            .setDescription(`**${name}** — ${count} سورة`)
            .setColor(COLOR)
            .setFooter({ text: 'iam.alpha' });
        channel.send({ embeds: [embed] }).catch(() => {});
    });

    dt.on('finishSong', async (queue, song) => {
        if (queue.songs.length === 0) {
            resetIdleTimer(queue.id, dt);
            const playlist = loopingPlaylists.get(queue.id);
            if (playlist) {
                log.debug(`[${queue.id}] Playlist loop: re-adding ${playlist.songs.length} songs`);
                for (let i = 0; i < playlist.songs.length; i++) {
                    const sd = playlist.songs[i];
                    try {
                        const url = await getDirectAudioUrl(sd.url);
                        const s = new Song({
                            source: 'youtube', id: sd.id, name: sd.title,
                            url: sd.url, playFromSource: true, duration: sd.duration,
                            thumbnail: sd.thumb || null,
                        }, { member: playlist.member, metadata: { requester: playlist.requester, bulkAdd: true } });
                        if (s.stream) s.stream.url = url;
                        queue.addToQueue(s);
                    } catch (err) {
                        log.error(`[loop] failed to add song ${sd.id}: ${err.message}`);
                    }
                }
                return;
            }
            startIdleTimer(queue.id, dt, client);
        }
    });

    dt.on('disconnect', (queue) => {
        resetIdleTimer(queue.id, dt);
        log.info(`Disconnected from guild ${queue.id}`);
    });

    dt.on('error', (error, queue, song) => {
        if (queue && song && !song._retryCount) {
            song._retryCount = 1;
            queue.songs.unshift(song);
        }
        log.error(`DisTube error${error.name ? ` [${error.name}]` : ''}: ${error.message}${error.code ? ` (${error.code})` : ''}`);
        try {
            const channel = queue?.textChannel;
            if (channel && typeof channel.send === 'function') {
                const embed = new EmbedBuilder()
                    .setTitle('❌ خطأ')
                    .setDescription(error.message?.slice(0, 2000) || 'حدث خطأ غير معروف')
                    .setColor(COLOR_ERROR)
                    .setFooter({ text: 'iam.alpha' });
                channel.send({ embeds: [embed] }).catch(() => {});
            }
        } catch {}
    });

    dt.on('ffmpegDebug', (msg) => {
        log.debug(`[ffmpeg] ${msg}`);
    });

    dt.on('debug', (msg) => {
        log.debug(`[DisTube] ${msg}`);
    });

    dt.on('finish', (queue) => {
        resetIdleTimer(queue.id, dt);
        startIdleTimer(queue.id, dt, client);
    });
// ── Slash Commands ──
    client.slashCommands.set('play', {
        data: new SlashCommandBuilder()
            .setName('play')
            .setDescription('🎵 تشغيل سورة أو بلايليست (للمالك فقط)')
            .addStringOption(opt =>
                opt.setName('query')
                    .setDescription('اسم السورة أو الرابط')
                    .setRequired(true),
            ),

        async execute(interaction) {
            if (!isQuranOwner(interaction)) {
                return interaction.reply({ embeds: [NOT_OWNER_EMBED()], ephemeral: true });
            }
            const member = interaction.member;
            const voiceChannel = member.voice.channel;

            if (!voiceChannel) {
                return interaction.reply({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ خطأ')
                        .setDescription('لازم تكون في قناة صوتية الأول!')
                        .setColor(COLOR_ERROR)],
                    ephemeral: true,
                });
            }

            const perms = voiceChannel.permissionsFor(interaction.client.user);
            if (!perms?.has('Connect') || !perms?.has('Speak')) {
                return interaction.reply({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ صلاحيات ناقصة')
                        .setDescription('البوت محتاج صلاحيات **Connect** و **Speak** في القناة الصوتية.')
                        .setColor(COLOR_ERROR)],
                    ephemeral: true,
                });
            }

            const rawQuery = interaction.options.getString('query');
            const isUrl = /^https?:\/\//i.test(rawQuery);
            await interaction.deferReply();

                try {
                    if (isUrl && /youtube\.com|youtu\.be/i.test(rawQuery)) {
                        const playlistIdMatch = rawQuery.match(/[?&]list=([^&]+)/i);
                        const isPlaylist = !!playlistIdMatch;
                        if (isPlaylist) {
                            const playlistId = playlistIdMatch[1];
                            if (!APPROVED_PLAYLIST_IDS.has(playlistId)) {
                                return interaction.editReply({
                                    embeds: [new EmbedBuilder()
                                        .setTitle('❌ قائمة غير معتمدة')
                                        .setDescription('غير مسموح إلا بقوائم القراء المعتمدين فقط.\nاستخدم `/reciters` لاختيار قارئ أو `/surah` لاختيار سورة.')
                                        .setColor(COLOR_ERROR)]
                                }).catch(() => {});
                            }
                            const reciter = getReciterByPlaylistId(playlistId);
                            await interaction.editReply({ content: '⏳ جاري تحميل قائمة التشغيل...' }).catch(() => {});
                            const entries = await execYtDlp([
                                '--flat-playlist', '--no-warnings', '--skip-download',
                                '--print', '%(id)s',
                                '--print', '%(title)s',
                                '--print', '%(duration)s',
                                '--print', '%(thumbnail)s',
                                rawQuery,
                            ]);
                            const lines = entries.trim().split('\n');
                            const songData = [];
                            for (let i = 0; i + 3 < lines.length; i += 4) {
                                const id = lines[i]?.replace(/[\s\t]/g, '').trim() || '';
                                let title = (lines[i+1] || '').replace(/^[\s\t]+/, '').replace(/[\s\t]+/g, ' ').trim() || 'بدون عنوان';
                                const dur = lines[i+2]?.trim() || '0';
                                const thumb = lines[i+3]?.trim() || '';
                                if (!id) continue;
                                songData.push({ id, title, duration: Number(dur) || 0, thumb, url: `https://youtu.be/${id}` });
                            }
                            if (!songData.length) throw new Error('البلايليست فاضية أو غير متاحة');

                            await interaction.editReply({ content: `⏳ جاري تحميل ${songData.length} صوت...` }).catch(() => {});

                            const firstData = songData[0];
                            const firstUrl = await getDirectAudioUrl(firstData.url);
                            const firstSong = new Song({
                                source: 'youtube', id: firstData.id, name: firstData.title,
                                url: firstData.url, playFromSource: true, duration: firstData.duration,
                                thumbnail: firstData.thumb || null,
                            }, { member: interaction.member, metadata: { requester: interaction.user.tag } });
                            if (firstSong.stream) firstSong.stream.url = firstUrl;

                            const queue = await dt.play(voiceChannel, firstSong, {
                                member, textChannel: interaction.channel, guild: interaction.guild, interaction,
                            });

                            for (let i = 1; i < songData.length; i++) {
                                const sd = songData[i];
                                const url = await getDirectAudioUrl(sd.url);
                                const s = new Song({
                                    source: 'youtube', id: sd.id, name: sd.title,
                                    url: sd.url, playFromSource: true, duration: sd.duration,
                                    thumbnail: sd.thumb || null,
                                }, { member: interaction.member, metadata: { requester: interaction.user.tag, bulkAdd: true } });
                                if (s.stream) s.stream.url = url;
                                const q = dt.getQueue(interaction.guildId);
                                if (q) q.addToQueue(s);
                            }

                            const channel = interaction.channel;
                            if (channel) {
                                loopingPlaylists.set(interaction.guildId, {
                                    songs: songData.map(sd => ({ ...sd })),
                                    member: interaction.member,
                                    requester: interaction.user.tag,
                                });
                                const embed = new EmbedBuilder()
                                    .setTitle('📋 تمت إضافة بلايليست (∞ تكرار)')
                                    .setDescription(`**${firstData.title}** وما بعدها — ${songData.length} سورة`)
                                    .setColor(COLOR)
                                    .setFooter({ text: 'iam.alpha • التكرار مفعل — سيعاد التشغيل تلقائياً عند الانتهاء' });
                                channel.send({ embeds: [embed] }).catch(() => {});
                            }
                            return;
                        }

                        const ytInfo = await execYtDlp(['--no-warnings', '--skip-download', '--simulate', '--print', '%(title)s\t%(duration)s\t%(thumbnail)s\thttps://youtu.be/%(id)s', rawQuery]);
                        const [t, d, th, watchUrl] = ytInfo.trim().split('\t');
                        const titleHint = t;
                        const durationHint = Number(d) || 0;
                        const thumbHint = th;
                        const resolvedUrl = await getDirectAudioUrl(rawQuery);

                        const song = new Song({
                            source: 'youtube',
                            id: watchUrl?.match(/[?&]v=([^&]+)/)?.[1] || rawQuery.slice(-20),
                            name: titleHint || 'Unknown',
                            url: watchUrl || rawQuery,
                            playFromSource: true,
                            duration: durationHint,
                            thumbnail: thumbHint || null,
                        }, {
                            member: interaction.member,
                            metadata: { requester: interaction.user.tag },
                        });
                        if (song.stream) song.stream.url = resolvedUrl;

                        await dt.play(voiceChannel, song, {
                            member,
                            textChannel: interaction.channel,
                            guild: interaction.guild,
                            interaction,
                        });
                        return;
                    }

                    if (isUrl) {
                        await dt.play(voiceChannel, rawQuery, {
                            member,
                            textChannel: interaction.channel,
                            guild: interaction.guild,
                            interaction,
                        });
                        return;
                    }

                    const result = await searchYouTube(rawQuery);
                    const song = new Song({
                        source: 'youtube',
                        id: result.url.match(/[?&]v=([^&]+)/)?.[1] || result.url.slice(-20),
                        name: result.title,
                        url: result.url,
                        playFromSource: true,
                        duration: result.duration,
                        thumbnail: result.thumbnail,
                    }, {
                        member: interaction.member,
                        metadata: { requester: interaction.user.tag },
                    });
                    if (song.stream) {
                        song.stream.url = await getDirectAudioUrl(result.url);
                        song.stream.playFromSource = true;
                    }

                    await dt.play(voiceChannel, song, {
                        member,
                        textChannel: interaction.channel,
                        guild: interaction.guild,
                        interaction,
                    });
            } catch (err) {
                log.error(`Play failed: ${err.message}`);
                const errorEmbed = new EmbedBuilder()
                    .setTitle('❌ فشل التشغيل')
                    .setDescription(err.message?.slice(0, 2000) || 'حدث خطأ غير معروف')
                    .setColor(COLOR_ERROR);
                if (interaction.deferred || interaction.replied) {
                    await interaction.editReply({ embeds: [errorEmbed] }).catch(() => {});
                } else {
                    await interaction.reply({ embeds: [errorEmbed], ephemeral: true }).catch(() => {});
                }
            }
        },
    });

    client.slashCommands.set('stop', {
        data: new SlashCommandBuilder()
            .setName('stop')
            .setDescription('⏹️ إيقاف التشغيل ومسح القائمة'),

        async execute(interaction) {
            const queue = dt.getQueue(interaction.guildId);
            if (!queue) {
                return interaction.reply({
                    embeds: [new EmbedBuilder().setTitle('❌ مفيش حاجة شغالة').setColor(COLOR_ERROR)],
                    ephemeral: true,
                });
            }
            dt.stop(interaction.guildId);
            resetIdleTimer(interaction.guildId, dt);
            loopingPlaylists.delete(interaction.guildId);
            interaction.reply({
                embeds: [new EmbedBuilder()
                    .setTitle('⏹️ تم الإيقاف')
                    .setDescription('تم إيقاف التشغيل ومسح القائمة')
                    .setColor(COLOR)],
            });
        },
    });

    client.slashCommands.set('skip', {
        data: new SlashCommandBuilder()
            .setName('skip')
            .setDescription('⏭️ تخطي السورة الحالية'),

        async execute(interaction) {
            const queue = dt.getQueue(interaction.guildId);
            if (!queue) {
                return interaction.reply({
                    embeds: [new EmbedBuilder().setTitle('❌ مفيش حاجة شغالة').setColor(COLOR_ERROR)],
                    ephemeral: true,
                });
            }
            try {
                const song = queue.songs[0];
                await dt.skip(interaction.guildId);
                interaction.reply({
                    embeds: [new EmbedBuilder()
                        .setTitle('⏭️ تم التخطي')
                        .setDescription(`**${song.name}**`)
                        .setColor(COLOR)],
                });
            } catch (err) {
                interaction.reply({
                    embeds: [new EmbedBuilder().setTitle('❌ فشل التخطي').setDescription(err.message).setColor(COLOR_ERROR)],
                    ephemeral: true,
                });
            }
        },
    });

    client.slashCommands.set('queue', {
        data: new SlashCommandBuilder()
            .setName('queue')
            .setDescription('📋 عرض قائمة التشغيل')
            .addIntegerOption(opt =>
                opt.setName('page').setDescription('رقم الصفحة').setMinValue(1),
            ),

        async execute(interaction) {
            const queue = dt.getQueue(interaction.guildId);
            if (!queue || queue.songs.length === 0) {
                return interaction.reply({
                    embeds: [new EmbedBuilder().setTitle('📋 القائمة فاضية').setDescription('مفيش سور في القائمة.').setColor(COLOR)],
                    ephemeral: true,
                });
            }

            const page = interaction.options.getInteger('page') || 1;
            const totalPages = Math.ceil(queue.songs.length / QUEUE_PAGE_SIZE);
            const start = (page - 1) * QUEUE_PAGE_SIZE;
            const end = start + QUEUE_PAGE_SIZE;

            const current = queue.songs[0];
            const upcoming = queue.songs.slice(start + 1, end + 1); // +1 because songs[0] is current

            let desc = `**الآن:** [${current.name}](${current.url}) — \`${formatDuration(current.duration)}\`\n\n`;

            if (upcoming.length > 0) {
                desc += upcoming.map((s, i) =>
                    `\`${start + i + 1}.\` [${s.name}](${s.url}) — \`${formatDuration(s.duration)}\``,
                ).join('\n');
            } else if (start === 0) {
                desc += 'مفيش أغاني تانية في القائمة.';
            }

            interaction.reply({
                embeds: [new EmbedBuilder()
                    .setTitle(`📋 قائمة التشغيل (${queue.songs.length} سورة)`)
                    .setDescription(desc)
                    .setColor(COLOR)
                    .setFooter({ text: `صفحة ${page}/${totalPages} • iam.alpha` })],
            });
        },
    });

    // ── Component Interactions ──
    client.on('componentInteraction', async (interaction) => {
        const id = interaction.customId;
        if (!id.startsWith('mu_')) return;

        const dt = getDistube(interaction.client);
        const queue = dt.getQueue(interaction.guildId);

        // ── Pause / Resume ──
        if (id === 'mu_pause') {
            if (!queue) return interaction.reply({ content: '❌ مفيش حاجة شغالة', ephemeral: true }).catch(() => {});
            if (queue.paused) {
                dt.resume(interaction.guildId);
            } else {
                dt.pause(interaction.guildId);
            }
            // Update the player embed
            const song = queue.songs[0];
            const row0 = buildPlayerRow(!queue.paused);
            const row1 = buildSecondRow();
            await interaction.update({ embeds: [nowPlayingEmbed(queue, song)], components: [row0, row1] }).catch(() => {});
            return;
        }

        // ── Skip ──
        if (id === 'mu_skip') {
            if (!queue || queue.songs.length < 2) {
                return interaction.reply({ content: '❌ مفيش سورة تالية', ephemeral: true }).catch(() => {});
            }
            const song = queue.songs[0];
            await dt.skip(interaction.guildId).catch(() => {});
            await interaction.reply({ embeds: [new EmbedBuilder().setTitle('⏭️ تم التخطي').setDescription(`**${song.name}**`).setColor(COLOR)] }).catch(() => {});
            return;
        }

        // ── Stop ──
        if (id === 'mu_stop') {
            if (!queue) return interaction.reply({ content: '❌ مفيش حاجة شغالة', ephemeral: true }).catch(() => {});
            dt.stop(interaction.guildId);
            resetIdleTimer(interaction.guildId, dt);
            await interaction.reply({ embeds: [new EmbedBuilder().setTitle('⏹️ تم الإيقاف').setDescription('تم إيقاف التشغيل ومسح القائمة').setColor(COLOR)] }).catch(() => {});
            return;
        }

        // ── Loop ──
        if (id === 'mu_loop') {
            if (!queue) return interaction.reply({ content: '❌ مفيش حاجة شغالة', ephemeral: true }).catch(() => {});
            const modes = [0, 1, 2]; // off → song → queue → off
            const current = queue.repeatMode;
            const next = modes[(modes.indexOf(current) + 1) % modes.length];
            queue.setRepeatMode(next);
            const labels = { 0: 'مغلق 🔴', 1: 'سورة واحدة 🟢', 2: 'الكل 🔵' };
            await interaction.reply({ embeds: [new EmbedBuilder().setTitle('🔁 التكرار').setDescription(`الوضع الحالي: **${labels[next]}**`).setColor(COLOR)] }).catch(() => {});
            return;
        }

        // ── Shuffle ──
        if (id === 'mu_shuffle') {
            if (!queue || queue.songs.length < 3) {
                return interaction.reply({ content: '❌ مفيش سور كفاية للخلط (3 على الأقل)', ephemeral: true }).catch(() => {});
            }
            await queue.shuffle();
            await interaction.reply({ embeds: [new EmbedBuilder().setTitle('🔀 تم خلط القائمة').setDescription(`تم خلط **${queue.songs.length}** سورة`).setColor(COLOR)] }).catch(() => {});
            return;
        }

        // ── Queue ──
        if (id === 'mu_queue') {
            if (!queue || queue.songs.length === 0) {
                return interaction.reply({ content: '📋 القائمة فاضية', ephemeral: true }).catch(() => {});
            }
            const current = queue.songs[0];
            const upcoming = queue.songs.slice(1, 11);
            let desc = `**الآن:** [${current.name}](${current.url}) — \`${formatDuration(current.duration)}\`\n\n`;
            desc += upcoming.map((s, i) =>
                `\`${i + 1}.\` [${s.name}](${s.url}) — \`${formatDuration(s.duration)}\``,
            ).join('\n');
            if (queue.songs.length > 11) desc += `\n\n...و **${queue.songs.length - 11}** سورة تانية`;
            await interaction.reply({ embeds: [new EmbedBuilder().setTitle(`📋 القائمة (${queue.songs.length} سورة)`).setDescription(desc).setColor(COLOR)] }).catch(() => {});
            return;
        }

        // ── Volume ──
        if (id === 'mu_volume') {
            if (!queue) return interaction.reply({ content: '❌ مفيش حاجة شغالة', ephemeral: true }).catch(() => {});
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('mu_vol_down_10').setLabel('🔽 -10').setStyle(ButtonStyle.Secondary),
                new ButtonBuilder().setCustomId('mu_vol_down_5').setLabel('🔽 -5').setStyle(ButtonStyle.Secondary),
                new ButtonBuilder().setCustomId('mu_vol_show').setLabel(`🔊 ${queue.volume}%`).setStyle(ButtonStyle.Primary).setDisabled(true),
                new ButtonBuilder().setCustomId('mu_vol_up_5').setLabel('🔼 +5').setStyle(ButtonStyle.Secondary),
                new ButtonBuilder().setCustomId('mu_vol_up_10').setLabel('🔼 +10').setStyle(ButtonStyle.Secondary),
            );
            await interaction.reply({ embeds: [new EmbedBuilder().setTitle('🔊 التحكم بالصوت').setDescription(`الصوت الحالي: **${queue.volume}%**`).setColor(COLOR)], components: [row] }).catch(() => {});
            return;
        }

        // ── Volume sub-buttons ──
        if (id.startsWith('mu_vol_')) {
            if (!queue) return interaction.reply({ content: '❌ مفيش حاجة شغالة', ephemeral: true }).catch(() => {});
            let vol = queue.volume;
            if (id === 'mu_vol_down_10') vol = Math.max(0, vol - 10);
            else if (id === 'mu_vol_down_5') vol = Math.max(0, vol - 5);
            else if (id === 'mu_vol_up_5') vol = Math.min(150, vol + 5);
            else if (id === 'mu_vol_up_10') vol = Math.min(150, vol + 10);
            else return;

            queue.setVolume(vol);
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('mu_vol_down_10').setLabel('🔽 -10').setStyle(ButtonStyle.Secondary),
                new ButtonBuilder().setCustomId('mu_vol_down_5').setLabel('🔽 -5').setStyle(ButtonStyle.Secondary),
                new ButtonBuilder().setCustomId('mu_vol_show').setLabel(`🔊 ${vol}%`).setStyle(ButtonStyle.Primary).setDisabled(true),
                new ButtonBuilder().setCustomId('mu_vol_up_5').setLabel('🔼 +5').setStyle(ButtonStyle.Secondary),
                new ButtonBuilder().setCustomId('mu_vol_up_10').setLabel('🔼 +10').setStyle(ButtonStyle.Secondary),
            );
            await interaction.update({ embeds: [new EmbedBuilder().setTitle('🔊 الصوت').setDescription(`الصوت: **${vol}%**`).setColor(COLOR)], components: [row] }).catch(() => {});
            return;
        }

        // ── Now Playing ──
        if (id === 'mu_nowplaying') {
            if (!queue) return interaction.reply({ content: '❌ مفيش حاجة شغالة', ephemeral: true }).catch(() => {});
            const song = queue.songs[0];
            await interaction.reply({ embeds: [nowPlayingEmbed(queue, song)], components: [buildPlayerRow(queue.paused), buildSecondRow()] }).catch(() => {});
            return;
        }

        // ── Filter ──
        if (id === 'mu_filter') {
            if (!queue) return interaction.reply({ content: '❌ مفيش حاجة شغالة', ephemeral: true }).catch(() => {});
            await interaction.reply({ embeds: [new EmbedBuilder().setTitle('🎵 الفلاتر الصوتية').setDescription('اختر الفلتر من القائمة أدناه:').setColor(COLOR)], components: [buildFilterRow()] }).catch(() => {});
            return;
        }

        // ── Filter Select ──
        if (id === 'mu_filter_select') {
            if (!queue) return interaction.reply({ content: '❌ مفيش حاجة شغالة', ephemeral: true }).catch(() => {});
            const filter = interaction.values[0];
            if (filter === 'normal') {
                queue.filters.clear();
            } else {
                queue.filters.add(filter);
            }
            const label = FILTERS[filter] || filter;
            await interaction.reply({ embeds: [new EmbedBuilder().setTitle('🎵 تم تطبيق الفلتر').setDescription(`**${label}**`).setColor(COLOR)] }).catch(() => {});
            return;
        }
    });

    client.slashCommands.set('loop', {
        data: new SlashCommandBuilder()
            .setName('loop')
            .setDescription('🔁 تفعيل/إلغاء تكرار البلايليست الحالي عند انتهائه (∞) (للمالك فقط)')
            .addBooleanOption(opt =>
                opt.setName('enabled').setDescription('تفعيل أو إيقاف').setRequired(false),
            ),

        async execute(interaction) {
            if (!isQuranOwner(interaction)) {
                return interaction.reply({ embeds: [NOT_OWNER_EMBED()], ephemeral: true });
            }
            const queue = dt.getQueue(interaction.guildId);
            if (!queue || !queue.songs.length) {
                return interaction.reply({
                    embeds: [new EmbedBuilder().setTitle('❌ مفيش قائمة شغالة').setColor(COLOR_ERROR)],
                    ephemeral: true,
                });
            }

            const enabled = interaction.options.getBoolean('enabled');
            const currentlyLooping = loopingPlaylists.has(interaction.guildId);

            if (enabled === null) {
                // Toggle
                if (currentlyLooping) {
                    loopingPlaylists.delete(interaction.guildId);
                } else {
                    const allSongs = queue.songs.map((s, i) => ({
                        id: s.id || '', title: s.name || 'بدون عنوان',
                        duration: s.duration || 0, thumb: s.thumbnail || '',
                        url: s.url || '',
                    }));
                    if (!allSongs.length) {
                        return interaction.reply({
                            embeds: [new EmbedBuilder().setTitle('❌ القائمة فاضية').setColor(COLOR_ERROR)],
                            ephemeral: true,
                        });
                    }
                    loopingPlaylists.set(interaction.guildId, {
                        songs: allSongs,
                        member: queue.clientMember || interaction.member,
                        requester: queue.songs[0]?.metadata?.requester || interaction.user.tag,
                    });
                }
            } else if (enabled) {
                if (!currentlyLooping) {
                    const allSongs = queue.songs.map(s => ({
                        id: s.id || '', title: s.name || 'بدون عنوان',
                        duration: s.duration || 0, thumb: s.thumbnail || '',
                        url: s.url || '',
                    }));
                    if (!allSongs.length) {
                        return interaction.reply({
                            embeds: [new EmbedBuilder().setTitle('❌ القائمة فاضية').setColor(COLOR_ERROR)],
                            ephemeral: true,
                        });
                    }
                    loopingPlaylists.set(interaction.guildId, {
                        songs: allSongs,
                        member: queue.clientMember || interaction.member,
                        requester: queue.songs[0]?.metadata?.requester || interaction.user.tag,
                    });
                }
            } else {
                loopingPlaylists.delete(interaction.guildId);
            }

            const isNow = loopingPlaylists.has(interaction.guildId);
            const songs = loopingPlaylists.get(interaction.guildId)?.songs?.length ?? 0;
            interaction.reply({
                embeds: [new EmbedBuilder()
                    .setTitle(isNow ? '🔁 تم تفعيل التكرار' : '⏹️ تم إلغاء التكرار')
                    .setDescription(
                        isNow
                            ? `سيعاد تشغيل **${songs} سورة** تلقائياً عند انتهائها للأبد.`
                            : 'لن يُعاد تشغيل القائمة عند انتهائها.'
                    )
                    .setColor(isNow ? COLOR_PLAYING : COLOR)]
            });
        },
    });

    // ══════════════════════════════════════════
    //   /reciters — pick a reciter, plays full playlist
    // ══════════════════════════════════════════
    client.slashCommands.set('reciters', {
        data: new SlashCommandBuilder()
            .setName('reciters')
            .setDescription('🎙️ اختر قارئاً للاستماع للمصحف كاملاً (للمالك فقط)'),

        async execute(interaction) {
            if (!isQuranOwner(interaction)) {
                return interaction.reply({ embeds: [NOT_OWNER_EMBED()], ephemeral: true });
            }
            const member = interaction.member;
            const voiceChannel = member?.voice?.channel;
            if (!voiceChannel) {
                return interaction.reply({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ خطأ')
                        .setDescription('لازم تكون في قناة صوتية الأول!')
                        .setColor(COLOR_ERROR)],
                    ephemeral: true,
                });
            }

            const perms = voiceChannel.permissionsFor(interaction.client.user);
            if (!perms?.has('Connect') || !perms?.has('Speak')) {
                return interaction.reply({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ صلاحيات ناقصة')
                        .setDescription('البوت محتاج صلاحيات **Connect** و **Speak** في القناة الصوتية.')
                        .setColor(COLOR_ERROR)],
                    ephemeral: true,
                });
            }

            const row = new ActionRowBuilder().addComponents(
                new StringSelectMenuBuilder()
                    .setCustomId('reciter_select')
                    .setPlaceholder('🎙️ اختر قارئاً...')
                    .addOptions(RECITERS.map(r => ({
                        label: `${r.emoji} ${r.name}`,
                        value: `play_${r.id}`,
                    })))
            );

            await interaction.reply({
                embeds: [new EmbedBuilder()
                    .setTitle('🎙️ القراء المعتمدون')
                    .setDescription('اختر قارئاً من القائمة لسماع المصحف كاملاً.\nسيبدأ التشغيل تلقائياً عند اختيارك.')
                    .setColor(COLOR)],
                components: [row],
            });
        },
    });

    // ══════════════════════════════════════════
    //   /surah — pick a surah (first 25)
    // ══════════════════════════════════════════
    client.slashCommands.set('surah', {
        data: new SlashCommandBuilder()
            .setName('surah')
            .setDescription('📖 اختر سورة للاستماع إليها (للمالك فقط)')
            .addStringOption(opt =>
                opt.setName('reciter')
                    .setDescription('اختر القارئ (اختياري)')
                    .setRequired(false)
                    .addChoices(...RECITERS.map(r => ({ name: r.name, value: r.id })))
            ),

        async execute(interaction) {
            if (!isQuranOwner(interaction)) {
                return interaction.reply({ embeds: [NOT_OWNER_EMBED()], ephemeral: true });
            }
            const member = interaction.member;
            const voiceChannel = member?.voice?.channel;
            if (!voiceChannel) {
                return interaction.reply({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ خطأ')
                        .setDescription('لازم تكون في قناة صوتية الأول!')
                        .setColor(COLOR_ERROR)],
                    ephemeral: true,
                });
            }

            const perms = voiceChannel.permissionsFor(interaction.client.user);
            if (!perms?.has('Connect') || !perms?.has('Speak')) {
                return interaction.reply({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ صلاحيات ناقصة')
                        .setDescription('البوت محتاج صلاحيات **Connect** و **Speak** في القناة الصوتية.')
                        .setColor(COLOR_ERROR)],
                    ephemeral: true,
                });
            }

            const row = new ActionRowBuilder().addComponents(
                new StringSelectMenuBuilder()
                    .setCustomId('surah_select')
                    .setPlaceholder('📖 اختر سورة...')
                    .addOptions(SURAH_LIST.slice(0, 25).map(s => ({
                        label: `${s.num}. ${s.name}`,
                        value: `s${s.num}`,
                    })))
            );

            await interaction.reply({
                embeds: [new EmbedBuilder()
                    .setTitle('📖 قائمة السور (1-25)')
                    .setDescription('اختر سورة من القائمة.\n(سور أخرى في `/search`)')
                    .setColor(COLOR)],
                components: [row],
            });
        },
    });

    // ══════════════════════════════════════════
    //   /search — fuzzy search for a surah
    // ══════════════════════════════════════════
    client.slashCommands.set('search', {
        data: new SlashCommandBuilder()
            .setName('search')
            .setDescription('🔍 ابحث عن سورة بالاسم أو الرقم (للمالك فقط)')
            .addStringOption(opt =>
                opt.setName('query')
                    .setDescription('اسم السورة أو رقمها (مثال: البقرة أو 2)')
                    .setRequired(true),
            )
            .addStringOption(opt =>
                opt.setName('reciter')
                    .setDescription('اختر القارئ')
                    .setRequired(false)
                    .addChoices(...RECITERS.map(r => ({ name: r.name, value: r.id })))
            ),

        async execute(interaction) {
            if (!isQuranOwner(interaction)) {
                return interaction.reply({ embeds: [NOT_OWNER_EMBED()], ephemeral: true });
            }
            const query = interaction.options.getString('query')?.trim() || '';
            if (!query) {
                return interaction.reply({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ أدخل اسم أو رقم سورة')
                        .setDescription('مثال: `/search query:البقرة` أو `/search query:2`')
                        .setColor(COLOR_ERROR)],
                    ephemeral: true,
                });
            }

            const member = interaction.member;
            const voiceChannel = member?.voice?.channel;
            if (!voiceChannel) {
                return interaction.reply({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ خطأ')
                        .setDescription('لازم تكون في قناة صوتية الأول!')
                        .setColor(COLOR_ERROR)],
                    ephemeral: true,
                });
            }

            const perms = voiceChannel.permissionsFor(interaction.client.user);
            if (!perms?.has('Connect') || !perms?.has('Speak')) {
                return interaction.reply({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ صلاحيات ناقصة')
                        .setDescription('البوت محتاج صلاحيات **Connect** و **Speak** في القناة الصوتية.')
                        .setColor(COLOR_ERROR)],
                    ephemeral: true,
                });
            }

            const reciterId = interaction.options.getString('reciter');
            const reciter = reciterId ? RECITERS.find(r => r.id === reciterId) : RECITERS[0];

            const numMatch = query.match(/^\d{1,3}$/);
            let results = [];

            if (numMatch) {
                const n = parseInt(query);
                const surah = SURAH_LIST.find(s => s.num === n);
                if (surah) results = [surah];
            }

            if (!results.length) {
                const q = query.replace(/["']/g, '').toLowerCase();
                results = SURAH_LIST.filter(s =>
                    s.name.includes(q) || s.name.replace(/["']/g, '').includes(q) ||
                    s.name.toLowerCase().includes(q)
                ).slice(0, 5);
            }

            if (!results.length) {
                return interaction.reply({
                    embeds: [new EmbedBuilder()
                        .setTitle('🔍 لا توجد نتائج')
                        .setDescription(`لم يتم العثور على سورة باسم "**${query}**"`)
                        .setColor(COLOR_ERROR)],
                    ephemeral: true,
                });
            }

            const rows = results.map(s =>
                new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId(`play_surah_${s.num}_${reciter.id}`)
                        .setLabel(`${s.num}. ${s.name}`)
                        .setStyle(ButtonStyle.Secondary)
                )
            );

            await interaction.reply({
                embeds: [new EmbedBuilder()
                    .setTitle('🔍 نتائج البحث')
                    .setDescription(`نتائج عن "**${query}**" — القارئ: **${reciter.name}**\nاضغط على السورة لتشغيلها.`)
                    .setColor(COLOR)],
                components: rows,
            });
        },
    });

    // ── Handle Select Menu & Button interactions ────────────────────────────────
    client.on('interactionCreate', async (interaction) => {
        if (!interaction.isStringSelectMenu() && !interaction.isButton()) return;
        const { customId } = interaction;

        // Only claim our own Quran components. Without this guard every
        // button/select in the whole bot (tickets, panels, private voice, …)
        // was hijacked here and answered with the owner-lock embed.
        if (customId !== 'reciter_select'
            && customId !== 'surah_select'
            && !customId.startsWith('play_surah_')) {
            return;
        }

        if (!isQuranOwner(interaction)) {
            return interaction.update({
                embeds: [NOT_OWNER_EMBED()],
                components: [],
            }).catch(() => {});
        }

        // Reciter selection → play full playlist
        if (customId === 'reciter_select') {
            const values = interaction.values;
            if (!values?.length) return;
            const playlistId = values[0].replace('play_', '');
            const reciter = getReciterByPlaylistId(playlistId);
            if (!reciter) return;

            const member = interaction.member;
            const voiceChannel = member?.voice?.channel;
            if (!voiceChannel) {
                return interaction.update({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ خطأ')
                        .setDescription('لازم تكون في قناة صوتية أولاً!')
                        .setColor(COLOR_ERROR)],
                    components: [],
                });
            }

            await interaction.update({
                embeds: [new EmbedBuilder()
                    .setTitle('🎙️ جاري التشغيل...')
                    .setDescription(`**${reciter.name}** — جاري تحميل المصحف كاملاً`)
                    .setColor(COLOR)],
                components: [],
            });

            try {
                const playlistUrl = `https://www.youtube.com/playlist?list=${playlistId}`;
                const entries = await execYtDlp([
                    '--flat-playlist', '--no-warnings', '--skip-download',
                    '--print', '%(id)s',
                    '--print', '%(title)s',
                    '--print', '%(duration)s',
                    '--print', '%(thumbnail)s',
                    playlistUrl,
                ]);
                const lines = entries.trim().split('\n');
                const songData = [];
                for (let i = 0; i + 3 < lines.length; i += 4) {
                    const id = lines[i]?.replace(/[\s\t]/g, '').trim() || '';
                    const title = (lines[i+1] || '').replace(/^[\s\t]+/, '').replace(/[\s\t]+/g, ' ').trim() || 'بدون عنوان';
                    const dur = lines[i+2]?.trim() || '0';
                    const thumb = lines[i+3]?.trim() || '';
                    if (!id) continue;
                    songData.push({ id, title, duration: Number(dur) || 0, thumb, url: `https://youtu.be/${id}` });
                }
                if (!songData.length) throw new Error('البلايليست فاضية أو غير متاحة');

                const firstData = songData[0];
                const firstUrl = await getDirectAudioUrl(firstData.url);
                const firstSong = new Song({
                    source: 'youtube', id: firstData.id, name: firstData.title,
                    url: firstData.url, playFromSource: true, duration: firstData.duration,
                    thumbnail: firstData.thumb || null,
                }, { member, metadata: { requester: interaction.user.tag } });
                if (firstSong.stream) firstSong.stream.url = firstUrl;

                await dt.play(voiceChannel, firstSong, {
                    member, textChannel: interaction.channel, guild: interaction.guild,
                });

                for (let i = 1; i < songData.length; i++) {
                    const sd = songData[i];
                    const url = await getDirectAudioUrl(sd.url);
                    const s = new Song({
                        source: 'youtube', id: sd.id, name: sd.title,
                        url: sd.url, playFromSource: true, duration: sd.duration,
                        thumbnail: sd.thumb || null,
                    }, { member, metadata: { requester: interaction.user.tag, bulkAdd: true } });
                    if (s.stream) s.stream.url = url;
                    const q = dt.getQueue(interaction.guildId);
                    if (q) q.addToQueue(s);
                }

                loopingPlaylists.set(interaction.guildId, {
                    songs: songData.map(sd => ({ ...sd })),
                    member,
                    requester: interaction.user.tag,
                });

                const channel = interaction.channel;
                if (channel) {
                    channel.send({
                        embeds: [new EmbedBuilder()
                            .setTitle('🎙️ بدء تشغيل المصحف')
                            .setDescription(`**${reciter.name}**\n${songData.length} سورة — التكرار ∞ مفعل`)
                            .setColor(COLOR)
                            .setFooter({ text: 'iam.alpha • التكرار مفعل — سيعاد التشغيل تلقائياً عند الانتهاء' })]
                    }).catch(() => {});
                }
            } catch (err) {
                interaction.channel.send({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ خطأ في التشغيل')
                        .setDescription(err.message?.slice(0, 2000) || 'حدث خطأ')
                        .setColor(COLOR_ERROR)]
                }).catch(() => {});
            }
            return;
        }

        // Surah selection (1-25)
        if (customId === 'surah_select') {
            const values = interaction.values;
            if (!values?.length) return;
            const surahNum = parseInt(values[0].replace('s', ''));
            const surah = SURAH_LIST.find(s => s.num === surahNum);
            if (!surah) return;

            const member = interaction.member;
            const voiceChannel = member?.voice?.channel;
            if (!voiceChannel) {
                return interaction.update({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ خطأ')
                        .setDescription('لازم تكون في قناة صوتية أولاً!')
                        .setColor(COLOR_ERROR)],
                    components: [],
                });
            }

            const reciter = RECITERS[0];
            await interaction.update({
                embeds: [new EmbedBuilder()
                    .setTitle('📖 جاري التشغيل...')
                    .setDescription(`سورة **${surah.name}** — القارئ: **${reciter.name}**`)
                    .setColor(COLOR)],
                components: [],
            });

            try {
                const searchQuery = `سورة ${surah.name} كاملة ${reciter.name}`;
                const result = await searchYouTube(searchQuery);
                const url = await getDirectAudioUrl(result.url);
                const song = new Song({
                    source: 'youtube',
                    id: result.url.match(/[?&]v=([^&]+)/)?.[1] || result.url.slice(-20),
                    name: result.title,
                    url: result.url,
                    playFromSource: true,
                    duration: result.duration,
                    thumbnail: result.thumbnail,
                }, { member, metadata: { requester: interaction.user.tag, isQuran: true } });
                if (song.stream) song.stream.url = url;

                await dt.play(voiceChannel, song, {
                    member, textChannel: interaction.channel, guild: interaction.guild,
                });
            } catch (err) {
                interaction.channel.send({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ خطأ في التشغيل')
                        .setDescription(err.message?.slice(0, 2000) || 'حدث خطأ')
                        .setColor(COLOR_ERROR)]
                }).catch(() => {});
            }
            return;
        }

        // Play a specific surah button (from /search results)
        if (customId.startsWith('play_surah_')) {
            const parts = customId.split('_');
            const surahNum = parseInt(parts[2]);
            const reciterId = parts[3];
            const surah = SURAH_LIST.find(s => s.num === surahNum);
            const reciter = RECITERS.find(r => r.id === reciterId) || RECITERS[0];
            if (!surah) return;

            const member = interaction.member;
            const voiceChannel = member?.voice?.channel;
            if (!voiceChannel) {
                return interaction.update({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ خطأ')
                        .setDescription('لازم تكون في قناة صوتية أولاً!')
                        .setColor(COLOR_ERROR)],
                    components: [],
                });
            }

            await interaction.update({
                embeds: [new EmbedBuilder()
                    .setTitle('📖 جاري التشغيل...')
                    .setDescription(`سورة **${surah.name}** — القارئ: **${reciter.name}**`)
                    .setColor(COLOR)],
                components: [],
            });

            try {
                const searchQuery = `سورة ${surah.name} كاملة ${reciter.name}`;
                const result = await searchYouTube(searchQuery);
                const url = await getDirectAudioUrl(result.url);
                const song = new Song({
                    source: 'youtube',
                    id: result.url.match(/[?&]v=([^&]+)/)?.[1] || result.url.slice(-20),
                    name: result.title,
                    url: result.url,
                    playFromSource: true,
                    duration: result.duration,
                    thumbnail: result.thumbnail,
                }, { member, metadata: { requester: interaction.user.tag, isQuran: true } });
                if (song.stream) song.stream.url = url;

                await dt.play(voiceChannel, song, {
                    member, textChannel: interaction.channel, guild: interaction.guild,
                });
            } catch (err) {
                interaction.channel.send({
                    embeds: [new EmbedBuilder()
                        .setTitle('❌ خطأ في التشغيل')
                        .setDescription(err.message?.slice(0, 2000) || 'حدث خطأ')
                        .setColor(COLOR_ERROR)]
                }).catch(() => {});
            }
        }
    });

    log.info('Music cog loaded — /play + /reciters + /surah + /search + Player UI');
}
