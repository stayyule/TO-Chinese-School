import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../src/app.module';
import { Clock, FixedClock } from '../src/common/clock';
import { BackgroundJobs } from '../src/jobs/background-jobs.service';
import { MailService } from '../src/mail/mail.service';
import { OutboxService } from '../src/mail/outbox.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { appRoleUrl, resetDatabase, testDatabaseUrl } from './helpers/db';

describe('mail outbox (app connected as tocs_app)', () => {
  const clock = new FixedClock(new Date('2026-05-01T19:00:00Z'));
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let outbox: OutboxService;
  let mail: MailService;

  const queue = (template: 'ops_alert' | 'text_book_notification', to = 'a@example.com', vars: Record<string, string> = { reason: 'r', details: 'd' }) =>
    appPrisma.$transaction((tx) => outbox.enqueue(tx, template, to, vars));
  const rows = () => admin.mailOutbox.findMany({ orderBy: { id: 'asc' } });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Clock)
      .useValue(clock)
      .overrideProvider(PrismaService)
      .useValue(appPrisma)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    outbox = app.get(OutboxService);
    mail = app.get(MailService);
  });

  beforeEach(async () => {
    clock.set(new Date('2026-05-01T19:00:00Z'));
    mail.outbox.length = 0;
    jest.restoreAllMocks();
    await resetDatabase();
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('enqueue inside a rolled-back transaction leaves no row', async () => {
    await expect(
      appPrisma.$transaction(async (tx) => {
        await outbox.enqueue(tx, 'ops_alert', 'a@example.com', { reason: 'r', details: 'd' });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await rows()).toHaveLength(0);
  });

  it('drain sends a due message once and marks it sent', async () => {
    await queue('ops_alert');
    expect(await outbox.drain()).toEqual({ sent: 1, failed: 0 });
    expect(mail.outbox).toHaveLength(1);
    expect(mail.outbox[0]).toMatchObject({ to: 'a@example.com', subject: 'Thousand Oaks Chinese School - Registration System Alert' });
    const [row] = await rows();
    expect(row.sentAt).not.toBeNull();
    expect(await outbox.drain()).toEqual({ sent: 0, failed: 0 });
    expect(mail.outbox).toHaveLength(1);
  });

  it('a failure is retried with a growing delay and the error is recorded without the message content', async () => {
    await queue('ops_alert');
    jest.spyOn(mail, 'send').mockRejectedValueOnce(new Error('connect ECONNREFUSED to smtp'));
    expect(await outbox.drain()).toEqual({ sent: 0, failed: 1 });
    let [row] = await rows();
    expect(row).toMatchObject({ attempts: 1, sentAt: null });
    expect(row.lastError).toContain('ECONNREFUSED');
    expect(row.nextAttemptAt.getTime() - clock.now().getTime()).toBe(2 * 60_000);
    expect(await outbox.drain()).toEqual({ sent: 0, failed: 0 }); // not due yet
    clock.advanceMs(2 * 60_000 + 1);
    expect(await outbox.drain()).toEqual({ sent: 1, failed: 0 }); // the retry succeeds
    [row] = await rows();
    expect(row.sentAt).not.toBeNull();
  });

  it('backs off 2, 4, 8 ... minutes capped at 60, and stops after the 10th failed attempt with an audit row', async () => {
    await queue('ops_alert', 'not-an-email'); // MailService refuses it every time
    const delays: number[] = [];
    for (let i = 0; i < 10; i++) {
      await outbox.drain();
      const [row] = await rows();
      delays.push((row.nextAttemptAt.getTime() - clock.now().getTime()) / 60_000);
      clock.advanceMs(61 * 60_000);
    }
    expect(delays).toEqual([2, 4, 8, 16, 32, 60, 60, 60, 60, 60]);
    expect((await rows())[0].attempts).toBe(10);
    expect(await outbox.drain()).toEqual({ sent: 0, failed: 0 }); // given up
    expect(await admin.auditLog.count({ where: { action: 'mail.outbox_dead' } })).toBe(1);
  });

  it('two concurrent drains never send the same message twice', async () => {
    for (let i = 0; i < 6; i++) await queue('text_book_notification', `t${i}@example.com`, { date: '2026-09-05', students: 'x' });
    const [a, b] = await Promise.all([outbox.drain(), outbox.drain()]);
    expect(a.sent + b.sent).toBe(6);
    expect(mail.outbox).toHaveLength(6);
    expect(new Set(mail.outbox.map((m) => m.to)).size).toBe(6);
  });

  it('the background tick runs the outbox drain, reconciliation and assignment retry', async () => {
    await queue('ops_alert');
    const jobs = app.get(BackgroundJobs);
    const result = await jobs.tick();
    expect(result).toEqual({ outbox: { sent: 1, failed: 0 }, reconciled: { resolved: 0 }, assignments: { fixed: 0 } });
  });
});
