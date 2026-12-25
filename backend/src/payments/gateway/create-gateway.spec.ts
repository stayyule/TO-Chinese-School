import { createGateway } from './create-gateway';
import { FakeGateway } from './fake-gateway';

describe('createGateway', () => {
  it('gives the fake gateway outside production', () => {
    expect(createGateway({ NODE_ENV: 'development' })).toBeInstanceOf(FakeGateway);
    expect(createGateway({})).toBeInstanceOf(FakeGateway);
  });

  it('refuses to start in production with the fake gateway (it approves any token) unless explicitly allowed for a demo', () => {
    expect(() => createGateway({ NODE_ENV: 'production' })).toThrow(/fake gateway/i);
    expect(() => createGateway({ NODE_ENV: 'production', PAYMENT_GATEWAY: 'fake' })).toThrow(/fake gateway/i);
    expect(createGateway({ NODE_ENV: 'production', ALLOW_FAKE_GATEWAY: 'demo' })).toBeInstanceOf(FakeGateway);
  });

  it('rejects an unknown gateway name', () => {
    expect(() => createGateway({ PAYMENT_GATEWAY: 'authorize_net' })).toThrow(/not available yet/);
  });
});
