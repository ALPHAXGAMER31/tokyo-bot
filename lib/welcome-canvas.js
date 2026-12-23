// ════════════════════════════════════════════════
//  🎨  Welcome Canvas — بناء صورة الترحيب
//     دوائر (guild icon يسار + member avatar يمين)
//     خلفية قابلة للتخصيص + كلام جوا
//     يعتمد على @napi-rs/canvas
// ════════════════════════════════════════════════

import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { isIP } from 'node:net';
import { existsSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ── جذر المشروع: مرجع أي مسار صورة محلي (مثال: me.png) ──
const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOCAL_IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const MAX_LOCAL_IMAGE_BYTES = 15 * 1024 * 1024;

// ── TTL for background cache (12h) ──
const BG_TTL_MS = 12 * 60 * 60 * 1000;

// ── Cache per-guild للـbackground image — القيمة: { img, ts } ──
const _bgCache = new Map();
let _defaultBgImage = null;
let _defaultBgPromise = null;

// ── ترتيب إنجليزي: 1st, 2nd, 3rd, 4th, 11th, 21st... ──
export function englishOrdinal(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return String(value ?? '');
    const mod100 = n % 100;
    if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
    switch (n % 10) {
        case 1: return `${n}st`;
        case 2: return `${n}nd`;
        case 3: return `${n}rd`;
        default: return `${n}th`;
    }
}

async function getDefaultBackground() {
    if (_defaultBgPromise) return _defaultBgPromise;
    _defaultBgPromise = (async () => {
        const W = 1200, H = 600;
        const small = createCanvas(W, H);
        const ctx = small.getContext('2d');
        const grad = ctx.createLinearGradient(0, 0, W, H);
        grad.addColorStop(0, '#1a1a2e');
        grad.addColorStop(0.5, '#16213e');
        grad.addColorStop(1, '#0f3460');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        for (let i = 0; i < 60; i++) {
            ctx.beginPath();
            ctx.arc(Math.random() * W, Math.random() * H, 40 + Math.random() * 100, 0, Math.PI * 2);
            ctx.fill();
        }
        return await small.encode('png');
    })();
    return _defaultBgPromise;
}

async function getDefaultBackgroundImage() {
    if (_defaultBgImage) return _defaultBgImage;
    const buf = await getDefaultBackground();
    _defaultBgImage = await loadImage(buf);
    return _defaultBgImage;
}

// ── SSRF guard for the configurable background image ──
// The background URL comes from guild config; without validation it could
// point at loopback / LAN / cloud-metadata addresses, or at a local file
// path. Only http(s) URLs on public hosts and data: images are allowed;
// anything else falls back to the built-in gradient.
function isBlockedHost(hostname) {
    const host = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
    if (!host) return true;
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
    const v = isIP(host);
    if (!v) return false; // DNS name (best-effort; resolved IPs are not checked here)
    if (v === 4) {
        const [a, b] = host.split('.').map(Number);
        if (a === 0 || a === 127 || a === 10) return true;
        if (a === 169 && b === 254) return true;            // link-local + cloud metadata
        if (a === 172 && b >= 16 && b <= 31) return true;   // private
        if (a === 192 && b === 168) return true;            // private
        if (a >= 224) return true;                          // multicast / reserved
        return false;
    }
    if (host === '::' || host === '::1') return true;
    if (host.startsWith('fc') || host.startsWith('fd')) return true; // unique-local
    if (host.startsWith('fe80')) return true;                        // link-local
    if (host.startsWith('::ffff:')) return isBlockedHost(host.slice(7));
    return false;
}

function isSafeBackgroundUrl(raw) {
    if (!raw || typeof raw !== 'string') return false;
    if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(raw)) return true;
    let u;
    try { u = new URL(raw); } catch { return false; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return !isBlockedHost(u.hostname);
}

async function loadImageDirect(url) {
    const localPath = resolveLocalBackground(url);
    if (localPath) return await loadImage(localPath);
    if (!isSafeBackgroundUrl(url)) return await getDefaultBackgroundImage();
    return await loadImage(url);
}

async function loadImageWithFallback(url) {
    if (!url) return await getDefaultBackgroundImage();
    return await loadImageDirect(url);
}

// ── مسار صورة محلي جوه المشروع (me.png / assets/… / file://…) ──
// بنسمح بالملفات اللي جوه فولدر البوت بس — عشان مايتقريش أي ملف على السيرفر.
// أي مسار مش صورة أو خارج المشروع → null (البوت بيرجع للخلفية الافتراضية).
export function resolveLocalBackground(raw) {
    if (!raw || typeof raw !== 'string') return null;
    let value = raw.trim();
    if (!value) return null;
    if (/^https?:/i.test(value) || /^data:/i.test(value)) return null;
    if (value.startsWith('file://')) {
        try { value = fileURLToPath(value); } catch { return null; }
    }
    if (!LOCAL_IMAGE_EXT.has(extname(value).toLowerCase())) return null;
    const abs = isAbsolute(value) ? resolve(value) : resolve(PROJECT_ROOT, value);
    const rel = relative(PROJECT_ROOT, abs);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
    try {
        const st = statSync(abs);
        if (!st.isFile() || st.size > MAX_LOCAL_IMAGE_BYTES) return null;
        return abs;
    } catch { return null; }
}

async function getBackgroundImage(guildId, bgUrl) {
    if (!bgUrl) return await getDefaultBackgroundImage();
    // للملفات المحلية بنضيف وقت التعديل للمفتاح، عشان لو الصورة اتغيرت تتحمّل من جديد
    let key = `${guildId}:${bgUrl}`;
    const localPath = resolveLocalBackground(bgUrl);
    if (localPath) {
        try { key += `@${statSync(localPath).mtimeMs}`; } catch { /* ignore */ }
    }
    const cached = _bgCache.get(key);
    if (cached && Date.now() - cached.ts < BG_TTL_MS) return cached.img;
    const img = await loadImageWithFallback(bgUrl);
    _bgCache.set(key, { img, ts: Date.now() });
    return img;
}

export function invalidateBgCache(guildId) {
    for (const k of _bgCache.keys()) {
        if (k.startsWith(`${guildId}:`)) _bgCache.delete(k);
    }
}

// ── نظافة دورية للـ cache (كل 60 ثانية) ──
setInterval(() => {
    const now = Date.now();
    for (const [k, v] of _bgCache) {
        if (now - v.ts >= BG_TTL_MS) _bgCache.delete(k);
    }
}, 60_000).unref();

// ── Font registration (lazy) ──
let _fontsReady = null;
async function ensureFonts() {
    if (_fontsReady) return _fontsReady;
    const want = [
        { family: 'Quicksand-SemiBold',       url: 'https://cdn.jsdelivr.net/npm/@fontsource/quicksand/files/quicksand-latin-600-normal.woff2' },
        { family: 'NotoSansArabic-SemiBold',   url: 'https://cdn.jsdelivr.net/npm/@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-600-normal.woff2' },
    ];
    _fontsReady = (async () => {
        await Promise.all(want.map(async ({ family, url }) => {
            try {
                if (GlobalFonts.has(family)) return;
                const res = await fetch(url, { redirect: 'follow' });
                if (!res.ok) {
                    console.log(`  ⚠️ font ${family}: HTTP ${res.status}`);
                    return;
                }
                const buf = Buffer.from(await res.arrayBuffer());
                GlobalFonts.register(buf, family);
                console.log(`  🔤 font registered: ${family} (${buf.length} bytes)`);
            } catch (err) {
                console.log(`  ⚠️ font fetch failed (${family}): ${err.message}`);
            }
        }));
    })();
    return _fontsReady;
}

// ── رسم الخلفية بحيث تملأ الكانفس من غير تشويه (center-crop) ──
function drawCover(ctx, img, W, H) {
    const iw = img?.width ?? 0;
    const ih = img?.height ?? 0;
    if (!iw || !ih) {
        ctx.drawImage(img, 0, 0, W, H);
        return;
    }
    const scale = Math.max(W / iw, H / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
}

// ── Main builder ──
export async function buildWelcomeImage(member, options = {}) {
    await ensureFonts();

    const W = 1200, H = 600;
    const canvas = createCanvas(W, H);
    const ctx    = canvas.getContext('2d');

    // ── Background ──
    const bgUrl = options.backgroundUrl ?? null;
    try {
        const bgImg = await getBackgroundImage(member.guild.id, bgUrl);
        drawCover(ctx, bgImg, W, H);
    } catch (err) {
        // fallback gradient
        const grad = ctx.createLinearGradient(0, 0, W, H);
        grad.addColorStop(0, '#1a1a2e');
        grad.addColorStop(1, '#0f3460');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    ctx.fillRect(0, 0, W, H);

    // ── Avatars ──
    let avatar = null;
    try {
        avatar = await loadImage(member.user.displayAvatarURL({ extension: 'jpg', size: 256 }));
    } catch { /* fallback to letter */ }

    let guildIcon = null;
    try {
        const iconURL = member.guild.iconURL({ extension: 'png', size: 256 });
        if (iconURL) guildIcon = await loadImage(iconURL);
    } catch { /* fallback to letter */ }

    // ── Text styles ──
    ctx.fillStyle = '#FFFFFF';
    ctx.shadowColor = 'rgba(0,0,0,0.85)';
    ctx.shadowBlur  = 10;
    ctx.shadowOffsetY = 2;
    const fontStack = 'NotoSansArabic-SemiBold, Quicksand-SemiBold, sans-serif';

    // ── "WELCOME TO OUR SERVER" top ──
    ctx.textAlign = 'center';
    ctx.font = `bold 56px ${fontStack}`;
    ctx.fillText('WELCOME TO OUR SERVER', W / 2, 90, W - 80);

    // ── Username in middle (smaller) ──
    ctx.font = `bold 38px ${fontStack}`;
    const tagMaxWidth = (W - 220) - (220 + 60);
    ctx.fillText(member.user.tag, W / 2, 320, tagMaxWidth);

    // ── "You are our Nth member" ──
    ctx.font = `bold 32px ${fontStack}`;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(`You are our ${englishOrdinal(member.guild.memberCount)} member`, W / 2, 400, W - 80);
    ctx.fillStyle = '#FFFFFF';

    // ── Left: guild icon circle ──
    if (guildIcon) {
        const cx = 220, cy = 320, r = 140;
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(guildIcon, cx - r, cy - r, r * 2, r * 2);
        ctx.restore();
        ctx.beginPath();
        ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();
    } else {
        ctx.font = `bold 110px ${fontStack}`;
        ctx.textAlign = 'center';
        ctx.fillText(member.guild.name.charAt(0).toUpperCase(), 220, 360);
    }

    // ── Right: member avatar circle + Neon Glow ring ──
    if (avatar) {
        const cx = W - 220, cy = 320, r = 160;
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(avatar, cx - r, cy - r, r * 2, r * 2);
        ctx.restore();

        // هالة النيون (Neon Glow)
        ctx.save();
        ctx.shadowColor = '#00e5ff';
        ctx.shadowBlur = 42;
        ctx.beginPath();
        ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
        ctx.lineWidth = 8;
        ctx.strokeStyle = '#00e5ff';
        ctx.stroke();
        ctx.shadowBlur = 0;
        // حلقة خارجية خافتة
        ctx.beginPath();
        ctx.arc(cx, cy, r + 12, 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(0,229,255,0.45)';
        ctx.stroke();
        ctx.restore();

        // حافة بيضاء رفيعة على الأفاتار نفسه
        ctx.beginPath();
        ctx.arc(cx, cy, r + 1, 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.stroke();
    } else {
        ctx.font = `bold 120px ${fontStack}`;
        ctx.textAlign = 'center';
        ctx.fillText(member.user.username.charAt(0).toUpperCase(), W - 220, 365);
    }

    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    return await canvas.encode('png');
}
