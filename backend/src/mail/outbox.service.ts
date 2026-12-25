import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { PrismaService } from '../prisma/prisma.service';
import { MailService, type MailTemplate } from './mail.service';

export const SEND_TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 10;
const MAX_BACKOFF_MINUTES = 60;

type OutboxDb = Pick<Prisma.TransactionClient, 'mailOutbox'>;

/**
 * Database-backed mail queue. Callers enqueue inside their own transaction, so a rolled-back payment leaves no mail
 * behind and a committed one cannot lose its mail. `drain` sends what is due; failures back off 2, 4, 8 ... up to
 * 60 minutes, and after 10 attempts the message is left alone and audited.
 */
@Injectable()
export class OutboxService {
  private readonly log = new Logger(OutboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  async enqueue(db: OutboxDb, template: MailTemplate, to: string, vars: Record<string, string>): Promise<void> {
    await db.mailOutbox.create({ data: { template, toAddress: to, vars, nextAttemptAt: this.clock.now() } });
  }

  /**
   * One message per transaction: the row lock is held only while that one message is sent and marked, with a timeout well
   * above the 5 s default, so a slow SMTP relay can no longer expire a batch transaction, roll back the "sent" marks of mail
   * already delivered and send the same receipts again on every tick.
   */
  async drain(limit = 20): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;
    for (let i = 0; i < limit; i++) {
      const outcome = await this.prisma.$transaction(
        async (tx): Promise<'none' | 'sent' | 'failed'> => {
          const now = this.clock.now();
          // SKIP LOCKED: two workers draining at once take different rows, so nothing is sent twice.
          const due = await tx.$queryRaw<Array<{ id: bigint }>>`
            SELECT id FROM mail_outbox
            WHERE sent_at IS NULL AND attempts < ${MAX_ATTEMPTS} AND next_attempt_at <= ${now}
            ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`;
          if (due.length === 0) return 'none';
          const id = due[0].id;
          const row = await tx.mailOutbox.findUniqueOrThrow({ where: { id } });
          try {
            await this.mail.send(row.template as MailTemplate, row.toAddress, row.vars as Record<string, string>);
            await tx.mailOutbox.update({ where: { id }, data: { sentAt: this.clock.now(), lastError: null } });
            return 'sent';
          } catch (e) {
            const attempts = row.attempts + 1;
            const delayMinutes = Math.min(2 ** attempts, MAX_BACKOFF_MINUTES);
            await tx.mailOutbox.update({
              where: { id },
              data: { attempts, lastError: String((e as Error).message ?? e).slice(0, 200), nextAttemptAt: new Date(this.clock.now().getTime() + delayMinutes * 60_000) },
            });
            this.log.warn(`Mail ${id} (${row.template}) failed, attempt ${attempts}`);
            if (attempts >= MAX_ATTEMPTS) await this.audit.record({ action: 'mail.outbox_dead', targetType: 'mail_outbox', targetId: String(id), meta: { template: row.template } }, tx);
            return 'failed';
          }
        },
        { timeout: SEND_TIMEOUT_MS },
      );
      if (outcome === 'none') break;
      if (outcome === 'sent') sent++;
      else failed++;
    }
    return { sent, failed };
  }
}
