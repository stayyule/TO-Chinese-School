import type { Cents } from '../../common/cents';
import { ChargeResult, GatewayOutcome, PaymentGateway } from './payment-gateway';

const TOKENS: Record<string, GatewayOutcome> = {
  tok_approve: 'APPROVED',
  tok_decline: 'DECLINED',
  tok_error: 'ERROR',
  tok_held: 'HELD',
};
const MESSAGES: Record<Exclude<GatewayOutcome, 'APPROVED'>, string> = {
  DECLINED: 'The card was declined by the bank (fake gateway)',
  ERROR: 'Processing error (fake gateway)',
  HELD: 'The transaction is held for review (fake gateway)',
};

/** Stand-in gateway until Authorize.net credentials exist (spec §5). Token decides the outcome; `tok_throw` throws. */
export class FakeGateway extends PaymentGateway {
  readonly charges: Array<{ orderId: number; amountInCents: number; token: string }> = [];
  /** Test hook: milliseconds to wait before answering a charge. */
  delayMs = 0;
  private readonly results = new Map<number, ChargeResult>();

  async charge(req: { token: string; amountInCents: Cents; orderId: number }): Promise<ChargeResult> {
    if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
    this.charges.push({ orderId: req.orderId, amountInCents: req.amountInCents, token: req.token });
    if (req.token === 'tok_throw') throw new Error('Fake gateway connection failure');
    const outcome = TOKENS[req.token] ?? 'ERROR';
    const approved = outcome === 'APPROVED';
    const result: ChargeResult = {
      outcome,
      approvalCode: approved ? req.orderId.toString(36).toUpperCase().padStart(6, 'A').slice(-6) : null,
      referenceNumber: approved ? `FAKE-${req.orderId}` : null,
      message: approved ? null : MESSAGES[outcome as Exclude<GatewayOutcome, 'APPROVED'>],
      cardType: approved ? 'Visa' : null,
      lastDigits: approved ? '4242' : null,
      raw: JSON.stringify({ fake: true, outcome, orderId: req.orderId }),
    };
    this.results.set(req.orderId, result);
    return result;
  }

  async lookup(orderId: number): Promise<ChargeResult | null> {
    return this.results.get(orderId) ?? null;
  }

  /** Test hook: forget every charge and result. */
  reset(): void {
    this.charges.length = 0;
    this.results.clear();
    this.delayMs = 0;
  }

  /** Test hook: forget an order, as if the gateway never saw it. */
  dropResult(orderId: number): void {
    this.results.delete(orderId);
  }
}
