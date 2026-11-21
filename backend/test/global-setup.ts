import { loadBaseline, testDatabaseUrl } from './helpers/db';

export default async function globalSetup(): Promise<void> {
  process.env.DATABASE_URL = testDatabaseUrl();
  process.env.BACKGROUND_JOBS = 'off'; // the 30 s worker would race the tests; suites call tick()/drain() themselves
  process.env.MAIL_TRANSPORT = 'memory'; // AppModule boots the mail transport eagerly; tests never open SMTP sockets
  await loadBaseline();
}
