import { Module } from '@nestjs/common';
import { MailModule } from './mail.module';
import { OutboxService } from './outbox.service';

/** The database-backed mail queue; separate from MailModule so that module still boots without a database. */
@Module({ imports: [MailModule], providers: [OutboxService], exports: [OutboxService] })
export class OutboxModule {}
