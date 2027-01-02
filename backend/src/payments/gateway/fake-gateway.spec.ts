import { cents } from '../../common/cents';
import { FakeGateway } from './fake-gateway';

const charge = (g: FakeGateway, token: string, orderId = 1) => g.charge({ token, amountInCents: cents(1234), orderId });

describe('FakeGateway', () => {
  it.each([
    ['tok_approve', 'APPROVED'],
    ['tok_decline', 'DECLINED'],
    ['tok_error', 'ERROR'],
    ['tok_held', 'HELD'],
    ['something_else', 'ERROR'],
  ])('token %s gives %s', async (token, outcome) => {
    expect((await charge(new FakeGateway(), token)).outcome).toBe(outcome);
  });

  it('an approved charge carries approval code, reference number, card type and last four digits', async () => {
    const r = await charge(new FakeGateway(), 'tok_approve', 77);
    expect(r).toMatchObject({ outcome: 'APPROVED', cardType: 'Visa', lastDigits: '4242', message: null });
    expect(r.approvalCode).toMatch(/^[A-Z0-9]{6}$/);
    expect(r.referenceNumber).toBe('FAKE-77');
  });

  it('a declined or error charge has a message and no approval code', async () => {
    const r = await charge(new FakeGateway(), 'tok_decline');
    expect(r.approvalCode).toBeNull();
    expect(r.message).toEqual(expect.any(String));
  });

  it('tok_throw throws', async () => {
    await expect(charge(new FakeGateway(), 'tok_throw')).rejects.toThrow();
  });

  it('lookup returns what the order was charged as, and null for an unknown order', async () => {
    const g = new FakeGateway();
    await charge(g, 'tok_approve', 5);
    expect((await g.lookup(5))?.outcome).toBe('APPROVED');
    expect(await g.lookup(6)).toBeNull();
  });

  it('dropResult makes lookup forget an order; charges are recorded for inspection', async () => {
    const g = new FakeGateway();
    await charge(g, 'tok_approve', 9);
    g.dropResult(9);
    expect(await g.lookup(9)).toBeNull();
    expect(g.charges).toEqual([{ orderId: 9, amountInCents: 1234, token: 'tok_approve' }]);
  });

  it('delayMs delays the response', async () => {
    const g = new FakeGateway();
    g.delayMs = 60;
    const t0 = Date.now();
    await charge(g, 'tok_approve');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(50);
  });
});
