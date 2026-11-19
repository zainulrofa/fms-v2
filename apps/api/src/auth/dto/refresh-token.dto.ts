import { IsNotEmpty, IsString, Matches } from "class-validator";

export class RefreshTokenDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  refreshToken!: string;
}
