import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, Max, Min, ValidateNested } from 'class-validator';
import { PayDto } from './pay.dto';

const INT4_MAX = 2_147_483_647;

export class ElectiveItemDto {
  @IsInt() @Min(1) @Max(INT4_MAX) studentId!: number;
  @IsInt() @Min(1) @Max(INT4_MAX) electiveClassId!: number;
}

/** One student per request: a gateway token is single-use, so one token pays for one charge. */
export class ElectivePaymentDto extends PayDto {
  @IsInt() @Min(1) @Max(INT4_MAX) schoolYearId!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1)
  @ValidateNested({ each: true })
  @Type(() => ElectiveItemDto)
  items!: ElectiveItemDto[];
}
