import { Controller, Get, Param, Query, Req, StreamableFile } from '@nestjs/common';
import { RequirePermission } from '../access/permission.decorators';
import { AuditService } from '../audit/audit.service';
import type { AuthedRequest } from '../auth/session.guard';
import { toCsv } from './csv';
import { ExportQueryDto } from './dto';
import { ReportsService, type Group } from './reports.service';

/** One route per office so that each is guarded by its own permission. */
@Controller('exports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly audit: AuditService,
  ) {}

  @Get('activity/:report')
  @RequirePermission('exports.activity')
  activity(@Param('report') report: string, @Query() query: ExportQueryDto, @Req() req: AuthedRequest) {
    return this.send('activity', report, query, req);
  }

  @Get('communication/:report')
  @RequirePermission('exports.communication')
  communication(@Param('report') report: string, @Query() query: ExportQueryDto, @Req() req: AuthedRequest) {
    return this.send('communication', report, query, req);
  }

  @Get('instruction/:report')
  @RequirePermission('exports.instruction')
  instruction(@Param('report') report: string, @Query() query: ExportQueryDto, @Req() req: AuthedRequest) {
    return this.send('instruction', report, query, req);
  }

  @Get('ccca/:report')
  @RequirePermission('exports.ccca')
  ccca(@Param('report') report: string, @Query() query: ExportQueryDto, @Req() req: AuthedRequest) {
    return this.send('ccca', report, query, req);
  }

  @Get('registration/:report')
  @RequirePermission('exports.registration')
  registration(@Param('report') report: string, @Query() query: ExportQueryDto, @Req() req: AuthedRequest) {
    return this.send('registration', report, query, req);
  }

  /** Personal data leaves the system here: every export is audited (SEC-08). */
  private async send(group: Group, report: string, query: ExportQueryDto, req: AuthedRequest): Promise<StreamableFile> {
    const { header, rows } = await this.reports.build(group, report, query);
    const body = Buffer.from(toCsv(header, rows), 'utf8');
    await this.audit.record({
      action: 'exports.downloaded',
      actorUserId: req.user!.id,
      actorUsername: req.user!.username ?? undefined,
      meta: { report, rows: rows.length, ...Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined)) } as Record<string, string | number>,
    });
    return new StreamableFile(body, { type: 'text/csv; charset=utf-8', disposition: `attachment; filename="${report}.csv"`, length: body.length });
  }
}
