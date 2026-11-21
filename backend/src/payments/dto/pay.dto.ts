import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** A gateway token. A bare 13-19 digit string looks like a card number and is refused outright. */
export class PayDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @Matches(/^(?!\d{13,19}$)[A-Za-z0-9_\-=.+/]+$/, { message: 'token must be a gateway token, never a card number' })
  token!: string;
}
