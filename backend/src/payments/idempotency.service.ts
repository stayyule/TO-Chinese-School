import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { Clock } from '../common/clock';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';

const STALE_AFTER_MS = 10 * 60_000;
const MAX_KEY_LENGTH = 200;
const KEEP_MS = 30 * 86_400_000;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

const conflict = (code: string, message: string): AppError => new AppError(409, code, message);

/**
 * `Idempotency-Key` handling for money-moving POSTs. The unique (user_id, key) row is the lock: the first request
 * runs, a repeat returns the stored result, a concurrent repeat is refused, and a failed run frees the key.
 */
@Injectable()
export class IdempotencyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  static hash(parts: unknown): string {
    return createHash('sha256').update(canonical(parts)).digest('hex');
  }

  /** The header value, or 422 IDEMPOTENCY_KEY_REQUIRED when missing, blank or longer than 200 characters. */
  static requireKey(header: string | undefined): string {
    const key = header?.trim() ?? '';
    if (key === '' || key.length > MAX_KEY_LENGTH) {
      throw new AppError(422, 'IDEMPOTENCY_KEY_REQUIRED', 'An Idempotency-Key header (1-200 characters) is required');
    }
    return key;
  }

  /** Forgets keys older than 30 days (M6); a retry that late is a new request, and the pay flow re-checks the database. */
  async purge(): Promise<void> {
    await this.prisma.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(this.clock.now().getTime() - KEEP_MS) } } });
  }

  async run<T>(userId: number, key: string, requestHash: string, fn: () => Promise<{ status: number; body: T }>): Promise<{ status: number; body: T; replayed: boolean }> {
    const claimed = await this.claim(userId, key, requestHash);
    if (claimed.replay) return { status: claimed.replay.status, body: claimed.replay.body as T, replayed: true };
    try {
      const result = await fn();
      await this.prisma.idempotencyKey.update({
        where: { id: claimed.id },
        data: { status: 'done', responseStatus: result.status, responseBody: result.body as Prisma.InputJsonValue },
      });
      return { ...result, replayed: false };
    } catch (e) {
      await this.prisma.idempotencyKey.deleteMany({ where: { id: claimed.id } });
      throw e;
    }
  }

  private async claim(userId: number, key: string, requestHash: string): Promise<{ id: bigint; replay?: { status: number; body: unknown } }> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const row = await this.prisma.idempotencyKey.create({ data: { userId, key, requestHash, status: 'in_progress', createdAt: this.clock.now() } });
        return { id: row.id };
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e;
      }
      const existing = await this.prisma.idempotencyKey.findUnique({ where: { userId_key: { userId, key } } });
      if (!existing) continue; // freed between the insert and the read: try again
      if (existing.requestHash !== requestHash) throw conflict('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different request');
      if (existing.status === 'done') return { id: existing.id, replay: { status: existing.responseStatus as number, body: existing.responseBody } };
      if (this.clock.now().getTime() - existing.createdAt.getTime() < STALE_AFTER_MS) throw conflict('IDEMPOTENCY_IN_PROGRESS', 'A request with this Idempotency-Key is still being processed');
      // Abandoned by a crashed process: the pay flow re-checks the database state itself, so taking over is safe.
      await this.prisma.idempotencyKey.deleteMany({ where: { id: existing.id, status: 'in_progress' } });
    }
    throw conflict('IDEMPOTENCY_IN_PROGRESS', 'A request with this Idempotency-Key is still being processed');
  }
}
