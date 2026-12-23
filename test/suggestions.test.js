import test from 'node:test';
import assert from 'node:assert/strict';
import {
    STATUS_COLOR,
    STATUS_LABEL,
    VOTE_EMOJI,
    buildSuggestionEmbed,
    buildVoteButtons,
    toggleVote,
    resolveVoteAction,
    canVoteOnSuggestion,
    archiveSuggestion,
    buildSuggestionChannelLockPlan,
} from '../lib/suggestions.js';

// ── Status → color / label mapping ──

test('STATUS_COLOR maps every status to a hex color', () => {
    assert.equal(STATUS_COLOR.open, 0x8b5cf6);      // blurple
    assert.equal(STATUS_COLOR.accepted, 0x22c55e);   // green
    assert.equal(STATUS_COLOR.rejected, 0xef4444);   // red
    assert.equal(STATUS_COLOR.consider, 0xf59e0b);   // amber
});

test('STATUS_LABEL maps every status to an Arabic label', () => {
    assert.equal(STATUS_LABEL.open, 'مفتوح');
    assert.equal(STATUS_LABEL.accepted, '💡 مجاب');
    assert.equal(STATUS_LABEL.rejected, '❌ مرفوض');
    assert.equal(STATUS_LABEL.consider, 'قيد الدراسة');
    assert.equal(STATUS_LABEL.inprogress, '🛠️ قيد التنفيذ');
});

test('VOTE_EMOJI has all three vote kinds', () => {
    assert.equal(VOTE_EMOJI.up, '👍');
    assert.equal(VOTE_EMOJI.down, '👎');
    assert.equal(VOTE_EMOJI.neutral, '😐');
});

// ── buildSuggestionEmbed ──

test('buildSuggestionEmbed includes number, author, content, counts', () => {
    const suggestion = {
        number: 1,
        author_id: '12345',
        content: 'Add dark mode',
        status: 'open',
    };
    const counts = { up: 3, down: 1, neutral: 0 };
    const embed = buildSuggestionEmbed(suggestion, counts);
    assert.equal(embed.data.title, '💡 اقتراح #1');
    assert.equal(embed.data.color, 0x8b5cf6);
    assert.ok(embed.data.fields.some(f => f.name === 'المحتوى' && f.value.includes('Add dark mode')));
    assert.ok(embed.data.fields.some(f => f.name === 'صاحب الاقتراح'));
    assert.ok(embed.data.fields.some(f => f.name === 'نتائج التصويت'));
});

test('buildSuggestionEmbed shows accepted color after status change', () => {
    const embed = buildSuggestionEmbed(
        { number: 2, author_id: '1', content: 'x', status: 'accepted' },
        { up: 1, down: 0, neutral: 0 },
    );
    assert.equal(embed.data.color, 0x22c55e);
});

test('buildSuggestionEmbed renders vote counts as 👍 N | 👎 N only', () => {
    const embed = buildSuggestionEmbed(
        { number: 1, author_id: 'a', content: 'x', status: 'open' },
        { up: 5, down: 2, neutral: 1 },
    );
    const results = embed.data.fields.find(f => f.name === 'نتائج التصويت');
    assert.match(results.value, /👍\s*5/);
    assert.match(results.value, /👎\s*2/);
    assert.ok(!results.value.includes('😐'), 'neutral count must not render after Phase 2');
});

// ── buildVoteButtons ──

test('buildVoteButtons returns up/down + discussion buttons', () => {
    const buttons = buildVoteButtons();
    const ids = buttons.components.map(c => c.data.custom_id);
    assert.equal(ids.length, 3);
    assert.ok(new Set(ids).size === 3, 'custom ids must be unique');
    assert.ok(ids.some(id => id === 'suggest_vote_up'));
    assert.ok(ids.some(id => id === 'suggest_vote_down'));
    assert.ok(ids.some(id => id === 'suggest_discuss'), 'discussion thread button');
    assert.ok(!ids.some(id => id.includes('neutral')), 'no neutral vote in Phase 2');
});

test('buildVoteButtons highlights the user current vote', () => {
    const buttons = buildVoteButtons('down');
    const styles = buttons.components.map(c => c.data.style);
    // Down should be Primary (highlighted), others Secondary.
    const downIdx = buttons.components.findIndex(c => c.data.custom_id.includes('down'));
    assert.equal(styles[downIdx], 1 /* Primary */);
});

// ── toggleVote ──
//
// toggleVote returns the new vote state given the previous state
// and the button the user just pressed. Pressing the same button
// twice = clears (returns null).

test('toggleVote: same button → clears (null)', () => {
    assert.equal(toggleVote('up', 'up'), null);
    assert.equal(toggleVote('down', 'down'), null);
    assert.equal(toggleVote('neutral', 'neutral'), null);
});

test('toggleVote: different button → switches to new vote', () => {
    assert.equal(toggleVote('up', 'down'), 'down');
    assert.equal(toggleVote('up', 'neutral'), 'neutral');
    assert.equal(toggleVote(null, 'up'), 'up');
    assert.equal(toggleVote('down', 'up'), 'up');
});

// ── resolveVoteAction ──
//
// Maps a customId (e.g. 'suggest_vote_up_101') to the new vote
// state, taking the previous vote into account.

test('resolveVoteAction parses the vote kind from customId', () => {
    const action = resolveVoteAction(
        'suggest_vote_up_101',
        'suggest_vote_up_101',
        'suggest_vote_down_101',
        'suggest_vote_neutral_101',
    );
    assert.equal(action.kind, 'up');
});

test('resolveVoteAction parses different kinds', () => {
    const down = resolveVoteAction(
        'suggest_vote_down_5',
        'suggest_vote_up_5',
        'suggest_vote_down_5',
        'suggest_vote_neutral_5',
    );
    assert.equal(down.kind, 'down');
});

test('resolveVoteAction maps unknown customId to null kind', () => {
    const action = resolveVoteAction(
        'whatever',
        'suggest_vote_up',
        'suggest_vote_down',
        'suggest_vote_neutral',
    );
    assert.equal(action.kind, null);
});

// ── canVoteOnSuggestion ──

test('canVoteOnSuggestion: author can vote when allow_self_vote=1', () => {
    const suggestion = { author_id: 'u1', status: 'open' };
    const cfg = { allow_self_vote: 1 };
    assert.equal(canVoteOnSuggestion('u1', suggestion, cfg), true);
});

test('canVoteOnSuggestion: author CANNOT vote when allow_self_vote=0', () => {
    const suggestion = { author_id: 'u1', status: 'open' };
    const cfg = { allow_self_vote: 0 };
    assert.equal(canVoteOnSuggestion('u1', suggestion, cfg), false);
});

test('canVoteOnSuggestion: non-author can always vote on open', () => {
    const suggestion = { author_id: 'u1', status: 'open' };
    const cfg = { allow_self_vote: 0 };
    assert.equal(canVoteOnSuggestion('u2', suggestion, cfg), true);
});

test('canVoteOnSuggestion: nobody can vote on accepted/rejected', () => {
    const cfg = { allow_self_vote: 1 };
    assert.equal(canVoteOnSuggestion('u2', { author_id: 'u1', status: 'accepted' }, cfg), false);
    assert.equal(canVoteOnSuggestion('u2', { author_id: 'u1', status: 'rejected' }, cfg), false);
});

test('canVoteOnSuggestion: votes allowed on consider (still under review)', () => {
    const cfg = { allow_self_vote: 0 };
    assert.equal(canVoteOnSuggestion('u2', { author_id: 'u1', status: 'consider' }, cfg), true);
});

// ── archiveSuggestion ──
//
// archiveSuggestion returns the action plan:
//   { shouldArchive: bool, reason: string }

test('archiveSuggestion: archives accepted when archive channel set', () => {
    const cfg = { archive_channel_id: 'archive1' };
    const out = archiveSuggestion(
        { number: 1, status: 'accepted', message_id: 'm1' },
        cfg,
    );
    assert.equal(out.shouldArchive, true);
    assert.equal(out.archiveChannelId, 'archive1');
    assert.equal(out.finalStatus, 'accepted');
});

test('archiveSuggestion: archives rejected when archive channel set', () => {
    const out = archiveSuggestion(
        { number: 1, status: 'rejected' },
        { archive_channel_id: 'a1' },
    );
    assert.equal(out.shouldArchive, true);
});

test('archiveSuggestion: does NOT archive consider (not final)', () => {
    const out = archiveSuggestion(
        { number: 1, status: 'consider' },
        { archive_channel_id: 'a1' },
    );
    assert.equal(out.shouldArchive, false);
});

test('archiveSuggestion: does nothing when no archive channel', () => {
    const out = archiveSuggestion(
        { number: 1, status: 'accepted' },
        { archive_channel_id: null },
    );
    assert.equal(out.shouldArchive, false);
});


// ── buildSuggestionChannelLockPlan ──

test('lock plan: denies @everyone from typing in suggestion channel', () => {
    const plan = buildSuggestionChannelLockPlan();
    assert.equal(plan.everyone.ViewChannel, true);
    assert.equal(plan.everyone.SendMessages, false);
    assert.equal(plan.everyone.AddReactions, false);
});

test('lock plan: allows bot to send messages', () => {
    const plan = buildSuggestionChannelLockPlan();
    assert.equal(plan.bot.ViewChannel, true);
    assert.equal(plan.bot.SendMessages, true);
});

test('lock plan: includes staff role when provided', () => {
    const plan = buildSuggestionChannelLockPlan('staff1');
    assert.ok(plan.staff);
    assert.equal(plan.staff.roleId, 'staff1');
    assert.equal(plan.staff.permissions.SendMessages, true);
});

test('lock plan: no staff entry when staffRoleId is null', () => {
    const plan = buildSuggestionChannelLockPlan();
    assert.equal(plan.staff, null);
});
