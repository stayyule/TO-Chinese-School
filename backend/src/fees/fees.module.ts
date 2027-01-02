import { Module } from '@nestjs/common';
import { FeeContextService } from './fee-context.service';

/** Fee and dues rules (pure, fee-rules.ts) and the database reads they need. */
@Module({ providers: [FeeContextService], exports: [FeeContextService] })
export class FeesModule {}
