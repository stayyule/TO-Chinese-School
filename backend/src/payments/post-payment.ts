import type { Prisma } from '@prisma/client';

/**
 * What happens around a successful payment, owned by other modules (class assignment and mail). Payments only depend
 * on this contract: `run` executes inside the paying transaction; `alertOps` is a best-effort ops alert.
 */
export abstract class PostPaymentService {
  abstract run(tx: Prisma.TransactionClient, paymentId: number, gatewayTransactionId: number | null): Promise<void>;
  /** Receipt for an elective-only payment (runs inside the paying transaction). */
  abstract notifyElective(tx: Prisma.TransactionClient, paymentId: number, studentId: number, gatewayTransactionId: number): Promise<void>;
  abstract alertOps(tx: Prisma.TransactionClient | null, reason: string, context: Record<string, string | number>): Promise<void>;
}

/** Until Tasks 9 and 10 provide the real implementation. */
export class NoopPostPaymentService extends PostPaymentService {
  async run(): Promise<void> {}
  async notifyElective(): Promise<void> {}
  async alertOps(): Promise<void> {}
}
