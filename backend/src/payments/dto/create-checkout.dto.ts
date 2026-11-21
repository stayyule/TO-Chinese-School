import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';

const INT4_MAX = 2_147_483_647;

export class CheckoutItemDto {
  @IsInt() @Min(1) @Max(INT4_MAX) studentId!: number;
  @IsInt() @Min(1) @Max(INT4_MAX) gradeId!: number;
  @IsString() @MaxLength(20) schoolClassType!: string;
  @IsOptional() @IsInt() @Min(1) @Max(INT4_MAX) electiveClassId?: number | null;
}

/** Only choices: the server computes every amount. */
export class CreateCheckoutDto {
  @IsInt() @Min(1) @Max(INT4_MAX) schoolYearId!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CheckoutItemDto)
  items!: CheckoutItemDto[];
}
