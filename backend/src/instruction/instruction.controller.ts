import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { RequirePermission } from '../access/permission.decorators';
import type { AuthedRequest } from '../auth/session.guard';
import { IdParam } from '../common/id.pipe';
import { FinalMarksDto, RoomParentDto } from './dto/instruction.dto';
import { FinalMarksService } from './final-marks.service';
import { InstructionService } from './instruction.service';

/** Codes say who may use a route at all; the services narrow it to the caller's own classes. */
@Controller('instruction')
export class InstructionController {
  constructor(
    private readonly instruction: InstructionService,
    private readonly marks: FinalMarksService,
  ) {}

  @Get('my-classes')
  @RequirePermission('instruction.classes.read_own')
  myClasses(@Req() req: AuthedRequest) {
    return this.instruction.myClasses(req.user!);
  }

  @Get('classes/:id/students')
  @RequirePermission('instruction.classes.read_own')
  students(@IdParam('id') id: number, @Req() req: AuthedRequest) {
    return this.instruction.students(req.user!, id);
  }

  @Get('classes/:id/room-parent')
  @RequirePermission('instruction.room_parent.edit')
  roomParent(@IdParam('id') id: number, @Req() req: AuthedRequest) {
    return this.instruction.roomParent(req.user!, id);
  }

  @Put('classes/:id/room-parent')
  @RequirePermission('instruction.room_parent.edit')
  changeRoomParent(@IdParam('id') id: number, @Body() dto: RoomParentDto, @Req() req: AuthedRequest) {
    return this.instruction.changeRoomParent(req.user!, id, dto.personId);
  }

  @Get('classes/:id/final-marks')
  @RequirePermission('instruction.classes.read_own')
  finalMarks(@IdParam('id') id: number, @Req() req: AuthedRequest) {
    return this.marks.get(req.user!, id);
  }

  @Put('classes/:id/final-marks')
  @RequirePermission('instruction.marks.enter')
  saveFinalMarks(@IdParam('id') id: number, @Body() dto: FinalMarksDto, @Req() req: AuthedRequest) {
    return this.marks.save(req.user!, id, dto.marks);
  }

  @Get('final-marks/previous')
  @RequirePermission('instruction.marks.manage')
  previous() {
    return this.marks.previous();
  }
}
