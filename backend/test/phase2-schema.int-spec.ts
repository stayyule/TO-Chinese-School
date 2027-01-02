import { Client } from 'pg';
import { appRoleUrl, DEV_PASSWORD_OPTIONS, resetDatabase, testDatabaseUrl } from './helpers/db';

describe('phase 2 schema additions (app connected as tocs_app)', () => {
  let app: Client;
  let admin: Client;

  beforeAll(async () => {
    await resetDatabase();
    admin = new Client({ connectionString: testDatabaseUrl(), options: DEV_PASSWORD_OPTIONS });
    await admin.connect();
    app = new Client({ connectionString: appRoleUrl() });
    await app.connect();
  });

  afterAll(async () => {
    await app.end();
    await admin.end();
  });

  it('creates idempotency_keys and mail_outbox', async () => {
    const { rows } = await admin.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('idempotency_keys','mail_outbox') ORDER BY 1",
    );
    expect(rows.map((r) => r.table_name)).toEqual(['idempotency_keys', 'mail_outbox']);
  });

  it('lets tocs_app insert and update idempotency_keys and mail_outbox', async () => {
    await app.query("INSERT INTO idempotency_keys (user_id, key, request_hash, status) VALUES (1, 'k-grant', 'h', 'in_progress')");
    await app.query("UPDATE idempotency_keys SET status = 'done', response_status = 200, response_body = '{}'::jsonb WHERE key = 'k-grant'");
    await app.query("INSERT INTO mail_outbox (template, to_address, vars) VALUES ('payment_confirmation', 'a@b.co', '{}'::jsonb)");
    const { rows } = await app.query("UPDATE mail_outbox SET attempts = attempts + 1 WHERE to_address = 'a@b.co' RETURNING attempts, sent_at");
    expect(rows[0].attempts).toBe(1);
    expect(rows[0].sent_at).toBeNull();
  });

  it('rejects a duplicate (user_id, key) with a unique violation', async () => {
    await app.query("INSERT INTO idempotency_keys (user_id, key, request_hash, status) VALUES (7, 'dup', 'h', 'in_progress')");
    await expect(
      app.query("INSERT INTO idempotency_keys (user_id, key, request_hash, status) VALUES (7, 'dup', 'h2', 'in_progress')"),
    ).rejects.toMatchObject({ code: '23505' });
    // same key for another user is fine
    await app.query("INSERT INTO idempotency_keys (user_id, key, request_hash, status) VALUES (8, 'dup', 'h', 'in_progress')");
  });

  it('defaults registration_payments.assignment_pending to false for a legacy-style row', async () => {
    const { rows } = await app.query(
      "INSERT INTO registration_payments (pva_due_in_cents, ccca_due_in_cents, grand_total_in_cents) VALUES (0, 0, 0) RETURNING assignment_pending",
    );
    expect(rows[0].assignment_pending).toBe(false);
  });
});
