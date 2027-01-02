import { Module } from '@nestjs/common';
import { SchoolYearModule } from '../school-year/school-year.module';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({ imports: [SchoolYearModule], controllers: [DocumentsController], providers: [DocumentsService] })
export class DocumentsModule {}
