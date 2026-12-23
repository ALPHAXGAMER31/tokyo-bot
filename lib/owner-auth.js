// ════════════════════════════════════════════════
//  👑  Owner Auth — حماية أوامر المالك
//     - buildOwnerChecker: closure-based owner check
//     - isOwnerUser / isOwnerInteraction: flexible ID resolution
//     - maintenance state: enable/disable with reason
//     - shouldBlockForMaintenance: respects owner immunity
//     بدون أي اعتماد على discord.js
// ════════════════════════════════════════════════

// ── Build a check function from a list of owner IDs ──
export function buildOwnerChecker(ownerIds) {
    const set = new Set(
        (Array.isArray(ownerIds) ? ownerIds : [])
            .filter(id => id !== null && id !== undefined && id !== '')
            .map(id => String(id))
    );
    return function isOwner(id) {
        if (id === null || id === undefined || id === '') return false;
        return set.has(String(id));
    };
}

// ── Resolve owner ID from a user-like object ──
function resolveUserId(userLike) {
    if (!userLike || typeof userLike !== 'object') return null;
    if (userLike.userId !== undefined) return String(userLike.userId);
    if (userLike.id !== undefined) return String(userLike.id);
    if (userLike.user?.id !== undefined) return String(userLike.user.id);
    return null;
}

export function isOwnerUser(userLike, ownerIds) {
    const id = resolveUserId(userLike);
    if (!id) return false;
    return buildOwnerChecker(ownerIds)(id);
}

// ── Resolve owner ID from a Discord interaction ──
export function isOwnerInteraction(interaction, ownerIds) {
    if (!interaction || typeof interaction !== 'object') return false;
    // Prefer member.user.id (guild context), fall back to user.id
    const id = interaction.member?.user?.id ?? interaction.user?.id ?? null;
    if (!id) return false;
    return buildOwnerChecker(ownerIds)(id);
}

// ════════════════════════════════════════════════
//  🔧  Maintenance state
// ════════════════════════════════════════════════

export function maintenanceState() {
    return { enabled: false, reason: null, enabledAt: null, enabledBy: null };
}

export function setMaintenanceEnabled(state, enabled, reason = null, enabledBy = null) {
    if (!state) return;
    if (enabled) {
        state.enabled = true;
        state.reason = reason;
        state.enabledAt = new Date().toISOString();
        state.enabledBy = enabledBy;
    } else {
        state.enabled = false;
        state.reason = null;
        state.enabledAt = null;
        state.enabledBy = null;
    }
}

export function isMaintenanceEnabled(state) {
    if (!state) return false;
    return state.enabled === true;
}

export function shouldBlockForMaintenance(state, interaction, ownerIds) {
    if (!isMaintenanceEnabled(state)) return { block: false, message: '' };
    if (isOwnerInteraction(interaction, ownerIds)) return { block: false, message: '' };

    const reason = state.reason ? ` (السبب: ${state.reason})` : '';
    return {
        block: true,
        message: `🛠️ البوت في وضع الصيانة حاليًا${reason}. حاول لاحقًا.`,
    };
}
