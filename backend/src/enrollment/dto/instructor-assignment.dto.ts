import { IsIn, IsInt, Matches, Max, Min } from 'class-validator';

const INT4_MAX = 2_147_483_647;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const ASSIGNMENT_ROLES = ['Primary Instructor', 'Secondary Instructor', 'Room Parent', 'Teaching Assistant'] as const;

export class InstructorAssignmentDto {
  @IsInt() @Min(1) @Max(INT4_MAX) schoolYearId!: number;
  @IsInt() @Min(1) @Max(INT4_MAX) schoolClassId!: number;
  @IsIn(ASSIGNMENT_ROLES) role!: string;
  @Matches(ISO_DATE) startDate!: string;
  @Matches(ISO_DATE) endDate!: string;
}
