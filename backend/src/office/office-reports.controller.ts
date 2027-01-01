import { Controller, Get } from '@nestjs/common';
import { RequirePermission } from '../access/permission.decorators';
import { IdQuery } from '../common/id.pipe';
import { OfficeReportsService } from './office-reports.service';

@Controller('office')
export class OfficeReportsController {
  constructor(private readonly reports: OfficeReportsService) {}

  @Get('staff-assignments')
  @RequirePermission('staff_assignments.read')
  staffAssignments(@IdQuery('schoolYearId') schoolYearId: number) {
    return this.reports.staffAssignments(schoolYearId);
  }

  @Get('instructor-discounts')
  @RequirePermission('reports.instructor_discount.view')
  instructorDiscounts() {
    return this.reports.instructorDiscounts();
  }

  @Get('registration-integrity')
  @RequirePermission('reports.registration.view')
  integrity() {
    return this.reports.integrity();
  }

  @Get('siblings-same-grade')
  @RequirePermission('reports.registration.view')
  siblings() {
    return this.reports.siblingsSameGrade();
  }

  @Get('active-students')
  @RequirePermission('reports.registration.view')
  activeStudents() {
    return this.reports.activeStudents();
  }

  @Get('daily-summary')
  @RequirePermission('reports.daily_summary.view')
  dailySummary(@IdQuery('schoolYearId') schoolYearId: number) {
    return this.reports.dailySummary(schoolYearId);
  }

  @Get('active-classes')
  @RequirePermission('classes.active.read')
  activeClasses(@IdQuery('schoolYearId') schoolYearId: number) {
    return this.reports.activeClasses(schoolYearId);
  }
}
