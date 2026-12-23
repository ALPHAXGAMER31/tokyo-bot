// ═══════════════════════════════════════════════════════════════
//  🚦  Queue Manager — generic, dependency-free
//
//   - ActionQueue:    FIFO queue with concurrency + per-task delay
//   - RateLimiter:    max N runs per intervalMs (token bucket)
//   - BackoffPolicy:  exponential delay with cap and jitter
//   - withRetry:      wrap any async fn with retry + backoff
//   - buildLimiter:   convenience constructor
//   - createGuildQueue: per-guild ActionQueue with sensible defaults
//
//   Pure Node, no discord.js. All events are emitted on the queue
//   instance so the cog can observe (taskStart / taskEnd / taskError /
//   drain) without the queue depending on any specific transport.
// ═══════════════════════════════════════════════════════════════

import { EventEmitter } from 'node:events';

// ── ActionQueue ──

export class ActionQueue extends EventEmitter {
    constructor({ concurrency = 1, delayMs = 0 } = {}) {
        super();
        this.concurrency = Math.max(1, concurrency);
        this.delayMs = Math.max(0, delayMs);
        this._tasks = [];
        this._running = 0;
        this._idleResolvers = [];
    }

    /** Enqueue a task. Returns a Promise that resolves with the task's return value. */
    enqueue(task) {
        return new Promise((resolve, reject) => {
            this._tasks.push({ ...task, _resolve: resolve, _reject: reject });
            this._tick();
        });
    }

    /** Returns a promise that resolves when the queue is idle (no pending or running tasks). */
    drain() {
        if (this.isIdle()) return Promise.resolve();
        return new Promise((resolve) => this._idleResolvers.push(resolve));
    }

    isIdle() {
        return this._tasks.length === 0 && this._running === 0;
    }

    get size() {
        return this._tasks.length;
    }

    get running() {
        return this._running;
    }

    _tick() {
        while (this._running < this.concurrency && this._tasks.length > 0) {
            const task = this._tasks.shift();
            this._runOne(task);
        }
    }

    async _runOne(task) {
        this._running++;
        this.emit('taskStart', { name: task.name, queueSize: this._tasks.length });
        try {
            const result = await task.run();
            this.emit('taskEnd', { name: task.name, result });
            task._resolve(result);
        } catch (err) {
            this.emit('taskError', { name: task.name, err });
            task._reject(err);
        } finally {
            this._running--;
            // Optional per-task delay before the next task starts.
            if (this.delayMs > 0 && this._tasks.length > 0) {
                setTimeout(() => this._afterDelay(), this.delayMs);
            } else {
                this._afterDelay();
            }
        }
    }

    _afterDelay() {
        this._tick();
        if (this.isIdle()) {
            const resolvers = this._idleResolvers.splice(0);
            for (const r of resolvers) r();
            this.emit('drain');
        }
    }
}

// ── RateLimiter ──
//
// Token-bucket-ish: keeps a list of recent run timestamps and
// blocks until the oldest one is older than intervalMs.

export class RateLimiter {
    constructor({ max = 5, intervalMs = 1000 } = {}) {
        this.max = Math.max(1, max);
        this.intervalMs = Math.max(1, intervalMs);
        this._stamps = [];
        this._waiters = [];
    }

    /** Run `fn` as soon as the limiter allows. */
    run(fn) {
        return new Promise((resolve, reject) => {
            const tryRun = () => {
                if (this._stamps.length < this.max) {
                    this._stamps.push(Date.now());
                    this._prune();
                    Promise.resolve()
                        .then(() => fn())
                        .then(resolve, reject);
                } else {
                    const wait = (this._stamps[0] + this.intervalMs) - Date.now();
                    this._waiters.push({ tryRun, scheduled: false });
                    this._scheduleWakeup(Math.max(wait, 1));
                }
            };
            tryRun();
        });
    }

    _prune() {
        const cutoff = Date.now() - this.intervalMs;
        while (this._stamps.length > 0 && this._stamps[0] < cutoff) {
            this._stamps.shift();
        }
    }

    _scheduleWakeup(ms) {
        // Single timer coalesces all pending waiters — no per-waiter
        // setTimeout, which would pile up under load.
        if (this._timer) return;
        this._timer = setTimeout(() => {
            this._timer = null;
            this._prune();
            const waiters = this._waiters.splice(0);
            for (const w of waiters) w.tryRun();
            // If more waiters queued themselves while we were flushing,
            // schedule another wakeup.
            if (this._waiters.length > 0) this._scheduleWakeup(1);
        }, ms);
    }
}

// ── BackoffPolicy ──

export class BackoffPolicy {
    constructor({ baseMs = 500, factor = 2, capMs = 30_000, jitter = 0 } = {}) {
        this.baseMs = baseMs;
        this.factor = factor;
        this.capMs = capMs;
        this.jitter = Math.max(0, Math.min(1, jitter));
    }

    /** Returns the delay (ms) for the Nth retry (0-indexed). */
    next(attempt) {
        const raw = this.baseMs * Math.pow(this.factor, attempt);
        const capped = Math.min(this.capMs, raw);
        if (this.jitter === 0) return Math.round(capped);
        // Symmetric jitter: ±jitter fraction of the capped value.
        const delta = capped * this.jitter;
        const lo = capped - delta;
        const hi = capped + delta;
        return Math.round(lo + Math.random() * (hi - lo));
    }
}

// ── withRetry ──
//
// Wraps an async fn. If it throws, retries up to `attempts` total
// calls (so `attempts: 1` means no retry). `retryWhen` decides per
// error whether to retry; default is "retry on anything".

export async function withRetry(fn, opts = {}) {
    const {
        attempts = 3,
        backoff = new BackoffPolicy({ baseMs: 100, factor: 2, capMs: 5000 }),
        retryWhen = () => true,
        onRetry = null,
    } = opts;

    let lastErr = null;
    for (let i = 0; i < attempts; i++) {
        try {
            return await fn(i);
        } catch (err) {
            lastErr = err;
            if (i === attempts - 1) break;
            if (!retryWhen(err)) break;
            const wait = backoff.next(i);
            if (onRetry) onRetry({ attempt: i, err, waitMs: wait });
            await sleep(wait);
        }
    }
    throw lastErr;
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// ── buildLimiter: convenience ──

export function buildLimiter(opts) {
    return new RateLimiter(opts ?? { max: 5, intervalMs: 1000 });
}

// ── createGuildQueue: per-guild action queue with Discord-friendly defaults ──

const guildQueues = new Map();

export function createGuildQueue(guildId, opts = {}) {
    const existing = guildQueues.get(guildId);
    if (existing) return existing;
    const q = new ActionQueue({
        concurrency: opts.concurrency ?? 1,
        delayMs:     opts.delayMs     ?? 350, // ~3 req/sec, well under Discord's per-route limits
    });
    q.guildId = guildId;
    guildQueues.set(guildId, q);
    return q;
}

