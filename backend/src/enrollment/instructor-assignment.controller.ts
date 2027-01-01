import { Body, Controller, Delete, Get, Patch, Post, Req } from '@nestjs/common';
import { RequirePermission } from '../access/permission.decorators';
import type { AuthedRequest, AuthUser } from '../auth/session.guard';
import { AppError } from '../common/errors';
import { IdParam } from '../common/id.pipe';
import { InstructorAssignmentDto } from './dto/instructor-assignment.dto';
import { InstructorAssignmentService, type InstructorAssignmentsView } from './instructor-assignment.service';

function userOf(req: AuthedRequest): AuthUser {
  if (!req.user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required'); // PermissionGuard already ensures this
  return req.user;
}

@Controller()
export class InstructorAssignmentController {
  constructor(private readonly assignments: InstructorAssignmentService) {}

  @Get('people/:personId/instructor-assignments')
  @RequirePermission('instructor_assignments.read')
  list(@IdParam('personId') personId: number): Promise<InstructorAssignmentsView> {
    return this.assignments.list(personId);
  }

  @Post('people/:personId/instructor-assignments')
  @RequirePermission('instructor_assignments.edit')
  create(@IdParam('personId') personId: number, @Body() dto: InstructorAssignmentDto, @Req() req: AuthedRequest): Promise<InstructorAssignmentsView> {
    return this.assignments.create(userOf(req), personId, dto);
  }

  @Patch('instructor-assignments/:id')
  @RequirePermission('instructor_assignments.edit')
  update(@IdParam('id') id: number, @Body() dto: InstructorAssignmentDto, @Req() req: AuthedRequest): Promise<InstructorAssignmentsView> {
    return this.assignments.update(userOf(req), id, dto);
  }

  @Delete('instructor-assignments/:id')
  @RequirePermission('instructor_assignments.edit')
  remove(@IdParam('id') id: number, @Req() req: AuthedRequest): Promise<InstructorAssignmentsView> {
    return this.assignments.remove(userOf(req), id);
  }
}
