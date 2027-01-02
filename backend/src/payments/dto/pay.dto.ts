import { IsInt, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** A gateway token. Anything made only of digits and card separators (- space = . / +) with 13 or more digits looks like a card number (or track data) and is refused outright. */
export class PayDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @Matches(/^(?!(?:[-=./+ ]*\d){13,}[-=./+ ]*$)[A-Za-z0-9_\-=.+/ ]+$/, { message: 'token must be a gateway token, never a card number' })
  token!: string;

  /** The total the parent was shown; a different amount due is never charged. */
  @IsInt()
  expectedTotalInCents!: number;
}
