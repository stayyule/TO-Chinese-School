import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { RoleDerivationService } from '../access/role-derivation.service';
import { Clock } from '../common/clock';
import { EnrollmentPostPaymentService } from '../enrollment/post-payment.service';
import { OutboxService } from '../mail/outbox.service';
import { IdempotencyService } from '../payments/idempotency.service';
import { ReconcileService } from '../payments/reconcile.service';

const INTERVAL_MS = 30_000;

export interface TickResult {
  outbox: { sent: number; failed: number };
  reconciled: { resolved: number };
  assignments: { fixed: number };
}

/**
 * In-process background work every 30 seconds: send queued mail, settle gateway rows left without an outcome, and retry
 * class assignments that failed after a successful payment. Disabled with BACKGROUND_JOBS=off (tests, one-off scripts).
 */
@Injectable()
export class BackgroundJobs implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(BackgroundJobs.name);
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private derivedOn = '';

  constructor(
    private readonly outbox: OutboxService,
    private readonly reconcile: ReconcileService,
    private readonly enrollment: EnrollmentPostPaymentService,
    private readonly idempotency: IdempotencyService,
    private readonly roles: RoleDerivationService,
    private readonly clock: Clock,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.BACKGROUND_JOBS === 'off') return;
    this.timer = setInterval(() => void this.safeTick(), INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<TickResult> {
    const outbox = await this.outbox.drain();
    const reconciled = await this.reconcile.run();
    const assignments = await this.enrollment.retryPending();
    await this.idempotency.purge();
    // Once a day (and after a restart): instructor roles follow the current school year.
    const today = this.clock.today();
    if (today !== this.derivedOn) {
      await this.roles.adjustAll();
      this.derivedOn = today;
    }
    return { outbox, reconciled, assignments };
  }

  private async safeTick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.tick();
    } catch (e) {
      this.log.error(`Background tick failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
