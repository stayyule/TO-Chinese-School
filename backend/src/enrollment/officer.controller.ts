import { Body, Controller, Get, HttpCode, Post, Put, Req } from '@nestjs/common';
import { RequirePermission } from '../access/permission.decorators';
import type { AuthedRequest, AuthUser } from '../auth/session.guard';
import { AppError } from '../common/errors';
import { IdParam, IdQuery } from '../common/id.pipe';
import { AdjustAssignmentDto, AutoAssignDto } from './dto/assignment-input.dto';
import { OfficerService, type AdjustedView, type ClassCountsView, type UnassignedView } from './officer.service';

function userOf(req: AuthedRequest): AuthUser {
  if (!req.user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required'); // PermissionGuard already ensures this
  return req.user;
}

/** Registration officer routes. */
@Controller('registration-office')
export class OfficerController {
  constructor(private readonly officer: OfficerService) {}

  @Get('class-counts')
  @RequirePermission('registration.assignments.read')
  counts(@IdQuery('schoolYearId') schoolYearId: number): Promise<ClassCountsView> {
    return this.officer.classCounts(schoolYearId);
  }

  @Get('unassigned')
  @RequirePermission('registration.assignments.read')
  unassigned(@IdQuery('schoolYearId') schoolYearId: number): Promise<UnassignedView[]> {
    return this.officer.unassigned(schoolYearId);
  }

  @Put('students/:studentId/assignment')
  @RequirePermission('registration.assignments.edit')
  adjust(@IdParam('studentId') studentId: number, @Body() dto: AdjustAssignmentDto, @Req() req: AuthedRequest): Promise<AdjustedView> {
    return this.officer.adjust(userOf(req), studentId, dto);
  }

  @Post('auto-assign')
  @HttpCode(200)
  @RequirePermission('registration.assignments.auto')
  autoAssign(@Body() dto: AutoAssignDto, @Req() req: AuthedRequest): Promise<{ assigned: number; left: number }> {
    return this.officer.autoAssign(userOf(req), dto.schoolYearId);
  }
}
