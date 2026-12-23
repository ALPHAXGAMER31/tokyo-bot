// ═══════════════════════════════════════════════════════════════
//  📡 Menu Registry — Dynamic Auto-Registration
//
//   Every cog registers itself here instead of calling
//   client.slashCommands.set() directly. The result:
//
//     /menu     → embeds built from registry items with scope: 'public'
//     /mod-menu → embeds built from registry items with scope: 'mod'
//
//   Adding a new cog = adding one register() call. No edit to the
//   master /menu or /mod-menu file required.
//
//   Each item can carry:
//     - id          — unique key (lowercase string, no spaces)
//     - label       — Arabic/English display name
//     - emoji       — short unicode emoji used in dropdowns/buttons
//     - description — what this cog does (≤100 chars for select limits)
//     - button      — a menuButton() entry to surface inside /menu or /mod-menu
//     - handler     — async (ctx) => result; called when its button is clicked
//     - render      — (ctx) => { embed, components }; for static page previews
//     - section     — optional: group items in sections inside the dropdown
//
//   The registry exposes both data access (getItems, getModItems,
//   findByCustomId) and dispatch (handler routing) so /menu and
//   /mod-menu can be wired from a single cog.
// ═══════════════════════════════════════════════════════════════

import {
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
} from 'discord.js';

// ── Style mapping (mirror discord.js v14 ButtonStyle enum) ──
const STYLE_MAP = {
    primary:   ButtonStyle.Primary,
    secondary: ButtonStyle.Secondary,
    success:   ButtonStyle.Success,
    danger:    ButtonStyle.Danger,
};

// ── Builder helpers ───────────────────────────────────────────
//
// These return PLAIN JSON objects (not discord.js instances)
// because the registry must work without discord.js loaded in
// every test harness. /menu converts them back into the proper
// builders when rendering the embed.

export function menuButton(customId, label, emoji, style = 'primary') {
    const s = STYLE_MAP[style];
    const realStyle = (typeof s === 'number') ? s : ButtonStyle.Primary;
    return {
        type     : 2,        // COMPONENT_BUTTON
        customId,
        label,
        emoji    : emoji ? { name: emoji } : undefined,
        style    : realStyle,
    };
}

export function row(...buttons) {
    return {
        type       : 1,      // ACTION_ROW
        components : buttons,
    };
}

export function selectOption(label, value, description = '', emoji) {
    return {
        label,
        value,
        description : description?.slice(0, 100) ?? '',
        emoji       : emoji ? { name: emoji } : undefined,
    };
}

// ── Registry factory ──────────────────────────────────────────
//
// Each call returns a fresh registry instance. The bot constructs
// exactly ONE registry at startup and gives the same instance
// to every cog via client.menuRegistry. Tests use ephemeral
// instances for isolation.

export function createMenuRegistry() {
    const items = new Map();           // id → item (de-duped)
    let modCount = 0;

    function register(spec) {
        if (!spec || typeof spec !== 'object') {
            throw new TypeError('register() requires a spec object');
        }
        if (!spec.id || typeof spec.id !== 'string') {
            throw new TypeError('register() requires a non-empty string id');
        }
        const scope = spec.scope ?? 'public';
        if (scope !== 'public' && scope !== 'mod') {
            throw new RangeError(`scope must be 'public' or 'mod', got '${scope}'`);
        }
        // De-dupe: first registration wins.
        if (items.has(spec.id)) return items.get(spec.id);

        const item = {
            id          : spec.id,
            scope,
            label       : spec.label        ?? spec.id,
            emoji       : spec.emoji        ?? null,
            description : spec.description  ?? '',
            usage       : spec.usage        ?? null,
            section     : spec.section      ?? null,
            button      : spec.button       ?? null,
            handler     : spec.handler      ?? null,
            render      : spec.render       ?? null,
        };
        items.set(spec.id, item);
        if (scope === 'mod') modCount++;
        return item;
    }

    function getItems() {
        return [...items.values()].filter(i => i.scope === 'public');
    }

    function getModItems() {
        return [...items.values()].filter(i => i.scope === 'mod');
    }

    function getMenuItem(id) {
        return items.get(id) ?? null;
    }

    function findByCustomId(customId) {
        if (typeof customId !== 'string') return null;
        for (const item of items.values()) {
            if (item.button?.customId === customId) return item;
        }
        return null;
    }

    async function dispatch(customId, ctx) {
        const item = findByCustomId(customId);
        if (!item || typeof item.handler !== 'function') return null;
        try {
            return await item.handler(ctx);
        } catch (err) {
            // Surface errors so the dispatcher can reply with an error
            // embed — never swallow silently (lessons-learned: the
            // original cogs/menu.js used console.error + continue).
            return { ok: false, error: err?.message ?? String(err) };
        }
    }

    function size() {
        return items.size;
    }

    function modSize() {
        return modCount;
    }

    return {
        register,
        getItems,
        getModItems,
        getMenuItem,
        findByCustomId,
        dispatch,
        size,
        modSize,
    };
}

// ── Convert the JSON button into a real discord.js ButtonBuilder ──
//
// Used by /menu and /mod-menu when they hand the registry output to
// discord.js for the actionRow builders. cogs can keep storing the
// JSON form (handy for testing + persistence) and re-attach at render.

export function buttonToBuilder(btnJson) {
    const b = new ButtonBuilder()
        .setCustomId(btnJson.customId)
        .setLabel(btnJson.label)
        .setStyle(btnJson.style ?? ButtonStyle.Primary);
    if (btnJson.emoji?.name) b.setEmoji(btnJson.emoji.name);
    return b;
}

// ── Convert a section list into a select menu ──

export function buildSelectMenu(customId, placeholder, options) {
    const m = new StringSelectMenuBuilder()
        .setCustomId(customId)
        .setPlaceholder(placeholder)
        .setMinValues(1)
        .setMaxValues(1);
    for (const opt of options) {
        m.addOptions(new StringSelectMenuOptionBuilder(opt));
    }
    return m;
}
