import { Module } from '@nestjs/common';
import { SchoolYearModule } from '../school-year/school-year.module';
import { OfficeReportsController } from './office-reports.controller';
import { OfficeReportsService } from './office-reports.service';

@Module({ imports: [SchoolYearModule], controllers: [OfficeReportsController], providers: [OfficeReportsService], exports: [OfficeReportsService] })
export class OfficeModule {}
