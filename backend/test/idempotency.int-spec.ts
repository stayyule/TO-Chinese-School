import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../src/app.module';
import { Clock, FixedClock } from '../src/common/clock';
import { IdempotencyService } from '../src/payments/idempotency.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { appRoleUrl, resetDatabase, testDatabaseUrl } from './helpers/db';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('IdempotencyService (app connected as tocs_app)', () => {
  const clock = new FixedClock(new Date('2026-05-01T19:00:00Z'));
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let svc: IdempotencyService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Clock)
      .useValue(clock)
      .overrideProvider(PrismaService)
      .useValue(appPrisma)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    svc = app.get(IdempotencyService);
  });

  beforeEach(async () => {
    clock.set(new Date('2026-05-01T19:00:00Z'));
    await resetDatabase();
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  const hash = IdempotencyService.hash;

  it('runs the function once and replays the stored status and body for the same key and request', async () => {
    let calls = 0;
    const fn = async () => ({ status: 201, body: { n: ++calls } });
    const first = await svc.run(1, 'k1', hash({ a: 1 }), fn);
    const second = await svc.run(1, 'k1', hash({ a: 1 }), fn);
    expect(first).toEqual({ status: 201, body: { n: 1 }, replayed: false });
    expect(second).toEqual({ status: 201, body: { n: 1 }, replayed: true });
    expect(calls).toBe(1);
  });

  it('lets only one of two concurrent calls run; the other gets 409 IDEMPOTENCY_IN_PROGRESS', async () => {
    let calls = 0;
    const slow = async () => {
      calls++;
      await wait(200);
      return { status: 200, body: { ok: true } };
    };
    const results = await Promise.allSettled([svc.run(1, 'k2', hash({}), slow), svc.run(1, 'k2', hash({}), slow)]);
    expect(calls).toBe(1);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const bad = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(bad[0].reason).toMatchObject({ status: 409, code: 'IDEMPOTENCY_IN_PROGRESS' });
  });

  it('rejects the same key with a different request with 409 IDEMPOTENCY_KEY_REUSED, while done or in progress', async () => {
    await svc.run(1, 'k3', hash({ a: 1 }), async () => ({ status: 200, body: {} }));
    await expect(svc.run(1, 'k3', hash({ a: 2 }), async () => ({ status: 200, body: {} }))).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('frees the key when the function throws, so the client can retry', async () => {
    await expect(svc.run(1, 'k4', hash({}), async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(await admin.idempotencyKey.count({ where: { key: 'k4' } })).toBe(0);
    const retry = await svc.run(1, 'k4', hash({}), async () => ({ status: 200, body: { ok: true } }));
    expect(retry.replayed).toBe(false);
  });

  it('scopes keys per user', async () => {
    const a = await svc.run(1, 'same', hash({}), async () => ({ status: 200, body: { user: 1 } }));
    const b = await svc.run(2, 'same', hash({}), async () => ({ status: 200, body: { user: 2 } }));
    expect(a.body).toEqual({ user: 1 });
    expect(b).toEqual({ status: 200, body: { user: 2 }, replayed: false });
  });

  it('takes over an in-progress row abandoned by a crashed process after 10 minutes', async () => {
    await admin.idempotencyKey.create({ data: { userId: 1, key: 'k5', requestHash: hash({}), status: 'in_progress', createdAt: clock.now() } });
    await expect(svc.run(1, 'k5', hash({}), async () => ({ status: 200, body: {} }))).rejects.toMatchObject({ code: 'IDEMPOTENCY_IN_PROGRESS' });
    clock.advanceMs(11 * 60_000);
    const res = await svc.run(1, 'k5', hash({}), async () => ({ status: 200, body: { took: 'over' } }));
    expect(res).toEqual({ status: 200, body: { took: 'over' }, replayed: false });
  });

  it('hash is stable across key order and differs for different content', () => {
    expect(hash({ a: 1, b: [1, 2] })).toBe(hash({ b: [1, 2], a: 1 }));
    expect(hash({ a: 1 })).not.toBe(hash({ a: 2 }));
    expect(hash({ a: 1 })).toMatch(/^[0-9a-f]{64}$/);
  });

  it('requireKey accepts a normal header and rejects missing, blank and over-long ones with 422', () => {
    expect(IdempotencyService.requireKey('abc-123')).toBe('abc-123');
    for (const bad of [undefined, '', '   ', 'x'.repeat(201)]) {
      expect(() => IdempotencyService.requireKey(bad)).toThrow(expect.objectContaining({ status: 422, code: 'IDEMPOTENCY_KEY_REQUIRED' }));
    }
  });
});
