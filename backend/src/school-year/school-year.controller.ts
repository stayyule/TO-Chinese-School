import { Body, Controller, Get, HttpCode, Patch, Post, Put, Req } from '@nestjs/common';
import { Authenticated, RequirePermission } from '../access/permission.decorators';
import type { AuthedRequest } from '../auth/session.guard';
import { IdParam } from '../common/id.pipe';
import { SchoolYearInputDto } from './dto/school-year-input.dto';
import { SchoolYearService, type BookChargeView, type SchoolYearView } from './school-year.service';

/** Registration-officer school-year administration (old Admin::SchoolYearsController). */
@Controller('school-years')
export class SchoolYearController {
  constructor(private readonly years: SchoolYearService) {}

  @Get()
  @RequirePermission('school_years.read')
  list(): Promise<SchoolYearView[]> {
    return this.years.list();
  }

  /** Names for year pickers: several office roles read reports without access to the school year pages. */
  @Get('names')
  @Authenticated()
  async names(): Promise<Array<{ id: number; name: string | null; endDate: string | null }>> {
    return (await this.years.list()).map(({ id, name, endDate }) => ({ id, name, endDate }));
  }

  @Get(':id')
  @RequirePermission('school_years.read')
  show(@IdParam('id') id: number): Promise<SchoolYearView> {
    return this.years.get(id);
  }

  @Post()
  @RequirePermission('school_years.create')
  create(@Body() dto: SchoolYearInputDto, @Req() req: AuthedRequest): Promise<SchoolYearView> {
    return this.years.create(dto, req.user?.id);
  }

  @Patch(':id')
  @RequirePermission('school_years.edit')
  update(@IdParam('id') id: number, @Body() dto: SchoolYearInputDto, @Req() req: AuthedRequest): Promise<SchoolYearView> {
    return this.years.update(id, dto, req.user?.id);
  }

  @Get(':id/book-charges')
  @RequirePermission('school_years.read')
  bookCharges(@IdParam('id') id: number): Promise<BookChargeView[]> {
    return this.years.listBookCharges(id);
  }

  /** Body is a bare JSON array `[{id, bookChargeInCents}]`, validated by the service (the global pipe cannot check array bodies). */
  @Put(':id/book-charges')
  @RequirePermission('school_years.book_charges.edit')
  updateBookCharges(@IdParam('id') id: number, @Body() body: unknown, @Req() req: AuthedRequest): Promise<BookChargeView[]> {
    return this.years.updateBookCharges(id, body, req.user?.id);
  }

  @Post(':id/auto-class-assignment/toggle')
  @HttpCode(200)
  @RequirePermission('school_years.auto_class_assignment.toggle')
  async toggle(@IdParam('id') id: number): Promise<{ autoClassAssignment: boolean }> {
    return { autoClassAssignment: await this.years.toggleAutoClassAssignment(id) };
  }
}
