import { Injectable, Logger } from '@nestjs/common';
import { Clock } from '../common/clock';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentGateway, type ChargeResult } from './gateway/payment-gateway';
import { PaymentSettlementService } from './payment-settlement.service';

const MIN_AGE_MS = 5 * 60_000;
const BATCH = 100;

const NO_RECORD: ChargeResult = { outcome: 'ERROR', approvalCode: null, referenceNumber: null, message: 'NO_GATEWAY_RECORD', cardType: null, lastDigits: null, raw: 'gateway has no record of this order' };

/**
 * Settles gateway rows left without an outcome (the process died, or the gateway call threw) by asking the gateway what
 * it did. An approved charge marks its payment paid exactly as the pay flow would; running it again changes nothing.
 */
@Injectable()
export class ReconcileService {
  private readonly log = new Logger(ReconcileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly gateway: PaymentGateway,
    private readonly settlement: PaymentSettlementService,
  ) {}

  async run(): Promise<{ resolved: number }> {
    const cutoff = new Date(this.clock.now().getTime() - MIN_AGE_MS);
    const rows = await this.prisma.gatewayTransaction.findMany({
      where: { approvalStatus: null, registrationPaymentId: { not: null }, createdAt: { lt: cutoff } },
      orderBy: { id: 'asc' },
      take: BATCH,
    });
    let resolved = 0;
    for (const row of rows) {
      try {
        const found = await this.gateway.lookup(row.id);
        if (found === null) await this.settlement.recordOutcome(row.id, NO_RECORD);
        else if (found.outcome === 'APPROVED') await this.settlement.settleApproved(row.registrationPaymentId as number, row.id, found);
        else await this.settlement.recordOutcome(row.id, found);
        resolved++;
      } catch (e) {
        this.log.error(`Could not reconcile gateway transaction ${row.id}: ${(e as Error).message}`); // retried on the next run
      }
    }
    return { resolved };
  }
}
