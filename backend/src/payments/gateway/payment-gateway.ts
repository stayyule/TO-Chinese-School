import type { Cents } from '../../common/cents';

/** HELD ("held for review", Authorize.net response code 4) is stored as ERROR with message HELD_FOR_REVIEW. */
export type GatewayOutcome = 'APPROVED' | 'DECLINED' | 'ERROR' | 'HELD';

export interface ChargeResult {
  outcome: GatewayOutcome;
  approvalCode: string | null;
  referenceNumber: string | null;
  message: string | null;
  cardType: string | null;
  lastDigits: string | null;
  /** Gateway response for diagnostics; never contains card data or the token. */
  raw: string;
}

/**
 * The payment gateway behind an interface (the browser tokenizes the card; the server only ever sees the token).
 * `orderId` is the gateway_transactions row id, so every charge is traceable to its row.
 */
export abstract class PaymentGateway {
  abstract charge(req: { token: string; amountInCents: Cents; orderId: number }): Promise<ChargeResult>;
  /** What the gateway did with an order, or null when it never saw it. Used by reconciliation. */
  abstract lookup(orderId: number): Promise<ChargeResult | null>;
}
