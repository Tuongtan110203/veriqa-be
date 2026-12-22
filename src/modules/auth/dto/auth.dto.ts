import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateBy,
} from 'class-validator';
import { passwordProblem } from '../../security/password-policy';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/** Email field: trimmed, lower-cased, validated. */
export const IsEmailField = () => (target: object, key: string) => {
  Transform(normalizeEmail)(target, key);
  IsEmail({}, { message: 'Enter a valid email address.' })(target, key);
  MaxLength(254)(target, key);
};

/** Same rule as the FE strength meter — see security/password-policy.ts. */
export const IsVeriqaPassword = () =>
  ValidateBy({
    name: 'isVeriqaPassword',
    validator: {
      validate: (v: unknown) => passwordProblem(v) === null,
      defaultMessage: (args) =>
        passwordProblem(args?.value) ?? 'Invalid password.',
    },
  });

export class RegisterDto {
  @ApiProperty({ example: 'Linh Nguyen' })
  @Transform(trim)
  @IsString()
  @Length(2, 100, { message: 'Enter your full name.' })
  name!: string;

  @ApiProperty({ example: 'linh@aurora.dev' })
  @IsEmailField()
  email!: string;

  @ApiPropertyOptional({
    example: 'Aurora Labs',
    description:
      'Optional first workspace, created now with the new user as owner. The web app leaves it out and asks for ' +
      'the workspace after email verification (POST /workspaces). Ignored when signing up from an invitation.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 60, { message: 'Give your workspace a name (2+ characters).' })
  workspace?: string;

  @ApiPropertyOptional({
    description:
      'Token from an invitation link (?token=…). The account joins that workspace instead of creating one, ' +
      'is verified straight away (the link was emailed to this address) and is signed in. `email` must be the invited email.',
  })
  @IsOptional()
  @IsString()
  @Length(20, 200)
  invitationToken?: string;

  @ApiProperty({
    example: 'Sup3r-secret',
    description:
      '8+ chars and at least 2 of: upper & lower case, a number, a symbol',
  })
  @IsVeriqaPassword()
  password!: string;

  @ApiPropertyOptional({
    description:
      'Cloudflare Turnstile token (required when TURNSTILE_SECRET_KEY is configured)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  turnstileToken?: string;
}

export class LoginDto {
  @ApiProperty({ example: 'linh@aurora.dev' })
  @IsEmailField()
  email!: string;

  @ApiProperty({ example: 'Sup3r-secret' })
  @IsString()
  @Length(1, 128)
  password!: string;

  @ApiPropertyOptional({
    default: false,
    description: 'Keep me signed in for 30 days',
  })
  @IsOptional()
  @IsBoolean()
  remember?: boolean;
}

export class EmailDto {
  @ApiProperty({ example: 'linh@aurora.dev' })
  @IsEmailField()
  email!: string;

  @ApiPropertyOptional({
    description:
      'Cloudflare Turnstile token (required on /forgot-password when TURNSTILE_SECRET_KEY is configured)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  turnstileToken?: string;
}

export class VerifyEmailDto extends EmailDto {
  @ApiProperty({
    example: '482913',
    description:
      '6-digit code from the email (printed in the server log in dev)',
  })
  @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code.' })
  code!: string;
}

export class ResetTokenDto {
  @ApiProperty({ description: 'Token from the reset link (?token=…)' })
  @IsString()
  @Length(20, 200)
  token!: string;
}

export class ResetPasswordDto extends ResetTokenDto {
  @ApiProperty({ example: 'N3w-secret!' })
  @IsVeriqaPassword()
  password!: string;
}

export class SsoStartQueryDto {
  @ApiPropertyOptional({
    description: 'Same-app path to return to after sign-in',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  next?: string;

  @ApiPropertyOptional({
    description: 'Workspace invitation token from /invite',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  invite?: string;

  @ApiPropertyOptional({ description: 'Keep signed in ("true" or "false")' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  remember?: string;
}
