import { Controller, Get, Query, Req, StreamableFile } from '@nestjs/common';
import type { TDocumentDefinitions } from 'pdfmake/interfaces';
import { RequirePermission } from '../access/permission.decorators';
import { AuditService } from '../audit/audit.service';
import type { AuthedRequest } from '../auth/session.guard';
import { DocumentsService } from './documents.service';
import { renderPdf } from './pdf';

@Controller('documents')
export class DocumentsController {
  constructor(
    private readonly documents: DocumentsService,
    private readonly audit: AuditService,
  ) {}

  @Get('class-lists.pdf')
  @RequirePermission('documents.student_lists')
  async classLists(@Req() req: AuthedRequest, @Query('elective') elective?: string): Promise<StreamableFile> {
    const byElective = elective === 'true';
    return this.send(req, byElective ? 'student_list_by_elective_class' : 'student_list_by_class', await this.documents.classLists(byElective));
  }

  @Get('students-by-name.pdf')
  @RequirePermission('documents.student_lists')
  async studentsByName(@Req() req: AuthedRequest): Promise<StreamableFile> {
    return this.send(req, 'tocs_active_students', await this.documents.studentsByName());
  }

  @Get('picture-taking-form.pdf')
  @RequirePermission('documents.picture_form')
  async pictureTaking(@Req() req: AuthedRequest): Promise<StreamableFile> {
    return this.send(req, 'picture_taking_form', await this.documents.pictureTakingForm());
  }

  @Get('fire-drill-form.pdf')
  @RequirePermission('documents.fire_drill')
  async fireDrill(@Req() req: AuthedRequest): Promise<StreamableFile> {
    return this.send(req, 'tocs_fire_drill_form', await this.documents.fireDrillForm());
  }

  /** Student data leaves the system here: audited like the exports. */
  private async send(req: AuthedRequest, filename: string, doc: TDocumentDefinitions): Promise<StreamableFile> {
    const pdf = await renderPdf(doc);
    await this.audit.record({ action: 'documents.generated', actorUserId: req.user!.id, actorUsername: req.user!.username ?? undefined, meta: { document: filename } });
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: `attachment; filename="${filename}.pdf"`, length: pdf.length });
  }
}
