import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { RequirePermission } from '../access/permission.decorators';
import type { AuthedRequest, AuthUser } from '../auth/session.guard';
import { AppError } from '../common/errors';
import { IdParam, IdQuery } from '../common/id.pipe';
import { WithdrawPreviewDto, WithdrawSubmitDto } from './dto/withdrawal.dto';
import { WithdrawalApprovalService } from './withdrawal-approval.service';
import type { WithdrawRequestView } from './withdrawal-data';
import { WithdrawalRequestService, type RefundPreviewView, type WithdrawOptionsView } from './withdrawal-request.service';

function userOf(req: AuthedRequest): AuthUser {
  if (!req.user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required'); // PermissionGuard already ensures this
  return req.user;
}

/** Parent-facing withdrawal requests. */
@Controller('withdrawals/self')
export class WithdrawalSelfController {
  constructor(private readonly requests: WithdrawalRequestService) {}

  @Get('years')
  @RequirePermission('withdrawals.self.manage')
  years(): Promise<Array<{ id: number; name: string | null }>> {
    return this.requests.years();
  }

  @Get('options')
  @RequirePermission('withdrawals.self.manage')
  options(@IdQuery('schoolYearId') schoolYearId: number, @Req() req: AuthedRequest): Promise<WithdrawOptionsView> {
    return this.requests.options(userOf(req), schoolYearId);
  }

  @Post('preview')
  @HttpCode(200)
  @RequirePermission('withdrawals.self.manage')
  preview(@Body() dto: WithdrawPreviewDto, @Req() req: AuthedRequest): Promise<RefundPreviewView> {
    return this.requests.preview(userOf(req), dto);
  }

  @Post('requests')
  @RequirePermission('withdrawals.self.manage')
  submit(@Body() dto: WithdrawSubmitDto, @Req() req: AuthedRequest): Promise<WithdrawRequestView> {
    return this.requests.submit(userOf(req), dto);
  }

  @Get('requests')
  @RequirePermission('withdrawals.self.manage')
  list(@Req() req: AuthedRequest): Promise<WithdrawRequestView[]> {
    return this.requests.list(userOf(req));
  }

  @Post('requests/:id/cancel')
  @HttpCode(200)
  @RequirePermission('withdrawals.self.manage')
  cancel(@IdParam('id') id: number, @Req() req: AuthedRequest): Promise<WithdrawRequestView> {
    return this.requests.cancel(userOf(req), id);
  }
}

/** Office review of withdrawal requests. */
@Controller('withdrawals/requests')
export class WithdrawalOfficeController {
  constructor(private readonly approval: WithdrawalApprovalService) {}

  @Get()
  @RequirePermission('withdrawals.read')
  list(@IdQuery('schoolYearId') schoolYearId: number): Promise<WithdrawRequestView[]> {
    return this.approval.list(schoolYearId);
  }

  /** Its own year list: PVA reads requests without holding school_years.read. */
  @Get('years')
  @RequirePermission('withdrawals.read')
  years(): Promise<Array<{ id: number; name: string | null }>> {
    return this.approval.years();
  }

  @Get(':id')
  @RequirePermission('withdrawals.read')
  show(@IdParam('id') id: number): Promise<WithdrawRequestView> {
    return this.approval.get(id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermission('withdrawals.decide')
  approve(@IdParam('id') id: number, @Req() req: AuthedRequest): Promise<WithdrawRequestView> {
    return this.approval.approve(userOf(req), id);
  }

  @Post(':id/decline')
  @HttpCode(200)
  @RequirePermission('withdrawals.decide')
  decline(@IdParam('id') id: number, @Req() req: AuthedRequest): Promise<WithdrawRequestView> {
    return this.approval.decline(userOf(req), id);
  }
}
