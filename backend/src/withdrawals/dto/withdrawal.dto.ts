import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsInt, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';

const INT4_MAX = 2_147_483_647;

export class WithdrawItemDto {
  @IsInt() @Min(1) @Max(INT4_MAX) studentId!: number;
  @IsBoolean() electiveOnly!: boolean;
}

export class WithdrawPreviewDto {
  @IsInt() @Min(1) @Max(INT4_MAX) schoolYearId!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ArrayUnique((i: WithdrawItemDto) => i.studentId)
  @ValidateNested({ each: true })
  @Type(() => WithdrawItemDto)
  items!: WithdrawItemDto[];
}

/** The amounts are computed by the server; `expectedTotalInCents` is only compared with them. */
export class WithdrawSubmitDto extends WithdrawPreviewDto {
  @IsInt() @Min(-INT4_MAX) @Max(INT4_MAX) expectedTotalInCents!: number;
  @IsString() @MaxLength(255) name!: string;
  @IsString() @MaxLength(255) address!: string;
  @IsString() @MaxLength(40) phone!: string;
}
