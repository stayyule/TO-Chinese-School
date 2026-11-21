import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export const IN_PERSON_METHODS = ['Check', 'Cash'] as const;

export class RecordInPersonDto {
  @IsIn(IN_PERSON_METHODS) paymentMethod!: (typeof IN_PERSON_METHODS)[number];
  @IsOptional() @IsString() @MaxLength(255) checkNumber?: string;
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}
