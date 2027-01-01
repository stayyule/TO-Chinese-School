import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

const Id = (): PropertyDecorator => (target, key) => {
  for (const d of [IsOptional(), Type(() => Number), IsInt(), Min(1), Max(2_147_483_647)]) d(target, key as string);
};
const Range = (min: number, max: number): PropertyDecorator => (target, key) => {
  for (const d of [IsOptional(), Type(() => Number), IsInt(), Min(min), Max(max)]) d(target, key as string);
};

export class ExportQueryDto {
  @Id()
  schoolYearId?: number;

  @Id()
  previousSchoolYearId?: number;

  @Range(1900, 2200)
  fromYear?: number;

  @Range(1, 12)
  fromMonth?: number;

  @Range(1900, 2200)
  toYear?: number;

  @Range(1, 12)
  toMonth?: number;
}
