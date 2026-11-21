import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

const INT4_MAX = 2_147_483_647;

/** Registration and Withdrawal manual transactions of the legacy system are not offered (legacy find_available_transaction_types). */
export const MANUAL_TRANSACTION_TYPES = ['Textbook Purchase', 'Other Payment', 'Other Refund'] as const;
export const MANUAL_PAYMENT_METHODS = ['Check', 'Cash'] as const;

export class CreateManualTransactionDto {
  @IsInt() @Min(1) @Max(INT4_MAX) studentId!: number;
  @IsInt() @Min(1) @Max(INT4_MAX) transactionById!: number;
  @IsIn(MANUAL_TRANSACTION_TYPES) transactionType!: (typeof MANUAL_TRANSACTION_TYPES)[number];
  @Matches(/^\d{4}-\d{2}-\d{2}$/) transactionDate!: string;
  @IsIn(MANUAL_PAYMENT_METHODS) paymentMethod!: (typeof MANUAL_PAYMENT_METHODS)[number];
  @IsOptional() @IsString() @MaxLength(255) checkNumber?: string;
  @IsInt() @Min(0) @Max(INT4_MAX) amountInCents!: number;
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}
