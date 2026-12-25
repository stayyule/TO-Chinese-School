import { FakeGateway } from './fake-gateway';
import type { PaymentGateway } from './payment-gateway';

/**
 * The payment gateway for this process. Only the fake gateway exists until Authorize.net credentials are provided, and it
 * approves any `tok_approve` token, so a production process refuses to start with it unless `ALLOW_FAKE_GATEWAY=demo`.
 */
export function createGateway(env: Record<string, string | undefined>): PaymentGateway {
  const mode = env.PAYMENT_GATEWAY ?? 'fake';
  if (mode !== 'fake') throw new Error(`PAYMENT_GATEWAY=${mode} is not available yet; only "fake" exists until Authorize.net credentials are provided`);
  if (env.NODE_ENV === 'production' && env.ALLOW_FAKE_GATEWAY !== 'demo') {
    throw new Error('Refusing to start: the fake gateway approves any test token and must not run in production (set ALLOW_FAKE_GATEWAY=demo only for a demo deployment)');
  }
  return new FakeGateway();
}
