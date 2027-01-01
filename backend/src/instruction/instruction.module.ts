import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { SchoolYearModule } from '../school-year/school-year.module';
import { ClassAccessService } from './class-access.service';
import { FinalMarksService } from './final-marks.service';
import { InstructionController } from './instruction.controller';
import { InstructionService } from './instruction.service';

@Module({
  imports: [AccessModule, SchoolYearModule],
  controllers: [InstructionController],
  providers: [InstructionService, FinalMarksService, ClassAccessService],
  exports: [InstructionService],
})
export class InstructionModule {}
