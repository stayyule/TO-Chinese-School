import { Controller, Get, Req } from '@nestjs/common';
import { RequirePermission } from '../access/permission.decorators';
import type { AuthedRequest } from '../auth/session.guard';
import { IdQuery } from '../common/id.pipe';
import type { RegistrationOptionsView } from './dto/views';
import { RegistrationOptionsService } from './registration-options.service';

/** Parent-facing registration and payment (old Student::RegistrationController). */
@Controller('registration')
export class RegistrationController {
  constructor(private readonly options: RegistrationOptionsService) {}

  @Get('options')
  @RequirePermission('registration.self.checkout')
  getOptions(@IdQuery('schoolYearId') schoolYearId: number, @Req() req: AuthedRequest): Promise<RegistrationOptionsView> {
    return this.options.options(req.user?.personId ?? null, schoolYearId);
  }
}
