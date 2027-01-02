import { IsInt, IsOptional, Max, Min, ValidateIf } from 'class-validator';

const INT4_MAX = 2_147_483_647;

export class AdjustAssignmentDto {
  @IsInt() @Min(1) @Max(INT4_MAX) schoolYearId!: number;
  /** null removes the assignment. */
  @ValidateIf((o: AdjustAssignmentDto) => o.gradeId !== null) @IsInt() @Min(1) @Max(INT4_MAX) gradeId!: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(INT4_MAX) schoolClassId?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(INT4_MAX) electiveClassId?: number | null;
}

export class AutoAssignDto {
  @IsInt() @Min(1) @Max(INT4_MAX) schoolYearId!: number;
}
