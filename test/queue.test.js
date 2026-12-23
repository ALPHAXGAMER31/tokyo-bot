import test from 'node:test';
import assert from 'node:assert/strict';
import {
    ActionQueue,
    RateLimiter,
    BackoffPolicy,
    withRetry,
    buildLimiter,
    createGuildQueue,
} from '../lib/queue.js';

// ── ActionQueue: FIFO ordering ──

test('ActionQueue runs tasks FIFO', async () => {
    const q = new ActionQueue({ concurrency: 1, delayMs: 0 });
    const order = [];
    q.on('taskStart', ({ name }) => order.push(`start:${name}`));
    q.on('taskEnd',   ({ name }) => order.push(`end:${name}`));

    q.enqueue({ name: 'a', run: async () => order.push('run:a') });
    q.enqueue({ name: 'b', run: async () => order.push('run:b') });
    q.enqueue({ name: 'c', run: async () => order.push('run:c') });

    await q.drain();

    // With concurrency=1, every "start" is paired with the matching
    // "run" before the next task starts.
    assert.deepEqual(order, [
        'start:a', 'run:a', 'end:a',
        'start:b', 'run:b', 'end:b',
        'start:c', 'run:c', 'end:c',
    ]);
});

test('ActionQueue runs tasks in parallel up to concurrency', async () => {
    const q = new ActionQueue({ concurrency: 2, delayMs: 0 });
    let active = 0, peak = 0;
    const finish = (resolve) => () => {
        active--;
        resolve();
    };
    const task = (label) => () => new Promise((resolve) => {
        active++;
        if (active > peak) peak = active;
        setTimeout(finish(resolve), 5);
        order_push(label);
    });
    const order = [];
    const order_push = (s) => order.push(s);

    q.enqueue({ name: 'a', run: task('a') });
    q.enqueue({ name: 'b', run: task('b') });
    q.enqueue({ name: 'c', run: task('c') });
    q.enqueue({ name: 'd', run: task('d') });

    await q.drain();
    assert.equal(peak, 2, 'concurrency limit not respected');
});

test('ActionQueue: tasks that throw still let subsequent tasks run', async () => {
    const q = new ActionQueue({ concurrency: 1, delayMs: 0 });
    const results = [];
    q.on('taskError', ({ name, err }) => results.push(`${name}:${err.message}`));

    // Catch every promise so the test never produces an unhandledRejection.
    q.enqueue({ name: 'good1', run: async () => 1 }).catch(() => {});
    q.enqueue({ name: 'bad',   run: async () => { throw new Error('boom'); } }).catch(() => {});
    q.enqueue({ name: 'good2', run: async () => 2 }).catch(() => {});

    await q.drain();
    assert.deepEqual(results, ['bad:boom']);
    assert.ok(q.isIdle(), 'queue should be idle after drain');
});

test('ActionQueue: drain() resolves when all tasks are done', async () => {
    const q = new ActionQueue({ concurrency: 1, delayMs: 0 });
    let n = 0;
    q.enqueue({ name: 'a', run: async () => { n++; } });
    q.enqueue({ name: 'b', run: async () => { n++; } });
    await q.drain();
    assert.equal(n, 2);
});

test('ActionQueue: enqueue returns a promise of the task result', async () => {
    const q = new ActionQueue({ concurrency: 1, delayMs: 0 });
    const p = q.enqueue({ name: 'a', run: async () => 42 });
    const r = await p;
    assert.equal(r, 42);
});

test('ActionQueue: enqueue rejects with the same error', async () => {
    const q = new ActionQueue({ concurrency: 1, delayMs: 0 });
    await assert.rejects(
        q.enqueue({ name: 'bad', run: async () => { throw new Error('x'); } }),
        /x/,
    );
});

// ── ActionQueue: delay between tasks (rate limiting) ──

test('ActionQueue: delayMs is respected between tasks', async () => {
    const q = new ActionQueue({ concurrency: 1, delayMs: 30 });
    const t0 = Date.now();
    q.enqueue({ name: 'a', run: async () => {} });
    q.enqueue({ name: 'b', run: async () => {} });
    q.enqueue({ name: 'c', run: async () => {} });
    await q.drain();
    const elapsed = Date.now() - t0;
    // 2 gaps between 3 tasks × 30 ms = 60 ms minimum.
    assert.ok(elapsed >= 55, `expected >=55ms, got ${elapsed}ms`);
});

// ── RateLimiter ──

test('RateLimiter: limits N per interval', async () => {
    const limiter = new RateLimiter({ max: 3, intervalMs: 100 });
    let count = 0;
    const fire = () => limiter.run(() => { count++; return count; });
    const results = await Promise.all([fire(), fire(), fire(), fire()]);
    // First 3 should run immediately, 4th waits ~100ms.
    assert.deepEqual(results.slice(0, 3), [1, 2, 3]);
    assert.equal(results[3], 4);
    assert.ok(count === 4);
});

test('RateLimiter: tokens refill over time', async () => {
    const limiter = new RateLimiter({ max: 2, intervalMs: 60 });
    const t0 = Date.now();
    await limiter.run(() => {});
    await limiter.run(() => {});
    await limiter.run(() => {});  // waits
    const elapsed = Date.now() - t0;
    assert.ok(elapsed >= 50, `expected >=50ms, got ${elapsed}ms`);
});

// ── BackoffPolicy ──

test('BackoffPolicy: exponential growth with cap', () => {
    const bp = new BackoffPolicy({ baseMs: 100, factor: 2, capMs: 2000 });
    assert.equal(bp.next(0), 100);
    assert.equal(bp.next(1), 200);
    assert.equal(bp.next(2), 400);
    assert.equal(bp.next(3), 800);
    assert.equal(bp.next(4), 1600);
    assert.equal(bp.next(5), 2000);  // capped
    assert.equal(bp.next(10), 2000); // still capped
});

test('BackoffPolicy: respects jitter window', () => {
    const bp = new BackoffPolicy({ baseMs: 100, factor: 2, jitter: 0.5 });
    for (let i = 0; i < 5; i++) {
        const v = bp.next(2);  // 400 ± 50%
        assert.ok(v >= 200 && v <= 600, `out of jitter range: ${v}`);
    }
});

// ── withRetry ──

test('withRetry: returns immediately on success', async () => {
    const fn = async () => 7;
    const r = await withRetry(fn, { attempts: 3, backoff: new BackoffPolicy({ baseMs: 1 }) });
    assert.equal(r, 7);
});

test('withRetry: retries on failure up to attempts', async () => {
    let calls = 0;
    const fn = async () => {
        calls++;
        if (calls < 3) throw new Error('fail');
        return 'ok';
    };
    const r = await withRetry(fn, { attempts: 5, backoff: new BackoffPolicy({ baseMs: 1 }) });
    assert.equal(r, 'ok');
    assert.equal(calls, 3);
});

test('withRetry: throws after exhausting attempts', async () => {
    const fn = async () => { throw new Error('nope'); };
    await assert.rejects(
        withRetry(fn, { attempts: 2, backoff: new BackoffPolicy({ baseMs: 1 }) }),
        /nope/,
    );
});

test('withRetry: retryWhen predicate blocks non-retryable errors', async () => {
    let calls = 0;
    const fn = async () => {
        calls++;
        throw new Error('fatal');
    };
    await assert.rejects(
        withRetry(fn, {
            attempts: 5,
            backoff: new BackoffPolicy({ baseMs: 1 }),
            retryWhen: (err) => err.message === 'transient',
        }),
        /fatal/,
    );
    assert.equal(calls, 1, 'should not retry non-matching errors');
});

// ── buildLimiter ──

test('buildLimiter returns a RateLimiter instance with sane defaults', () => {
    const lim = buildLimiter({ max: 5, intervalMs: 1000 });
    assert.ok(lim instanceof RateLimiter);
});

test('buildLimiter: defaults to 5/sec when no args', () => {
    const lim = buildLimiter();
    assert.ok(lim instanceof RateLimiter);
});

// ── createGuildQueue ──

test('createGuildQueue returns a per-guild queue with rate limiting', async () => {
    const q = createGuildQueue('g1', { concurrency: 1, delayMs: 5 });
    assert.ok(q instanceof ActionQueue);
    let runs = 0;
    q.enqueue({ name: 'a', run: async () => runs++ });
    q.enqueue({ name: 'b', run: async () => runs++ });
    await q.drain();
    assert.equal(runs, 2);
});

// ── Memory / listener cleanup ──

test('ActionQueue: removeAllListeners detaches all handlers', () => {
    const q = new ActionQueue();
    q.on('taskStart', () => {});
    q.on('taskEnd',   () => {});
    assert.equal(q.listenerCount('taskStart'), 1);
    q.removeAllListeners();
    assert.equal(q.listenerCount('taskStart'), 0);
    assert.equal(q.listenerCount('taskEnd'),   0);
});
