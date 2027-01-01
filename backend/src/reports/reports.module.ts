import { Module } from '@nestjs/common';
import { SchoolYearModule } from '../school-year/school-year.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({ imports: [SchoolYearModule], controllers: [ReportsController], providers: [ReportsService] })
export class ReportsModule {}
