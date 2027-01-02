import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

export class RoomParentDto {
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  personId!: number;
}

export class FinalMarkDto {
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  studentId!: number;

  /** null = none; the key is required so a partial row cannot silently clear it. */
  @ValidateIf((o: FinalMarkDto) => o.topThree !== null)
  @IsIn([1, 2, 3])
  topThree!: number | null;

  @IsBoolean()
  progressAward!: boolean;

  @IsBoolean()
  spiritAward!: boolean;

  @IsBoolean()
  attendanceAward!: boolean;

  @IsBoolean()
  talentAward!: boolean;

  @ValidateIf((o: FinalMarkDto) => o.totalScore !== null)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  totalScore!: number | null;
}

export class FinalMarksDto {
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => FinalMarkDto)
  marks!: FinalMarkDto[];
}
