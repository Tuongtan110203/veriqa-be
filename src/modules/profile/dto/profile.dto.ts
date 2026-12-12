import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  isURL,
  Length,
  Matches,
  ValidateBy,
  ValidateIf,
} from 'class-validator';
import { IsVeriqaPassword } from '../../auth/dto/auth.dto';

/** Uploaded avatars are stored inline until object storage (R2) arrives; keep them small. */
export const AVATAR_DATA_URL_MAX = 200_000; // chars of base64 ≈ 150 KB image
const DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export function avatarProblem(v: unknown): string | null {
  if (typeof v !== 'string') return 'avatarUrl must be a URL or an image.';
  if (v.startsWith('data:')) {
    if (!DATA_URL.test(v)) return 'Avatar must be a PNG, JPEG or WebP image.';
    if (v.length > AVATAR_DATA_URL_MAX)
      return 'Avatar image is too large (max 150 KB).';
    return null;
  }
  if (
    v.length > 500 ||
    !isURL(v, { require_protocol: true, protocols: ['https', 'http'] })
  )
    return 'avatarUrl must be a full URL (https://…).';
  return null;
}

const IsAvatar = () =>
  ValidateBy({
    name: 'isAvatar',
    validator: {
      validate: (v: unknown) => avatarProblem(v) === null,
      defaultMessage: (args) => avatarProblem(args?.value) ?? 'Invalid avatar.',
    },
  });

/** A time zone the runtime knows (IANA name, e.g. Asia/Ho_Chi_Minh). */
export function isTimeZone(v: unknown): boolean {
  if (typeof v !== 'string' || v.length < 1 || v.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: v });
    return true;
  } catch {
    return false;
  }
}

const IsTimeZone = () =>
  ValidateBy({
    name: 'isTimeZone',
    validator: {
      validate: isTimeZone,
      defaultMessage: () =>
        'timezone must be an IANA time zone such as Asia/Ho_Chi_Minh',
    },
  });

export const LOCALES = ['en', 'vi'] as const;
export const THEMES = ['system', 'light', 'dark'] as const;
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Linh Nguyen' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 100)
  name?: string;

  @ApiPropertyOptional({
    example: 'https://cdn.example.com/avatar.png',
    nullable: true,
    description:
      'An https URL (≤ 500 chars), or an uploaded image as a data URL ' +
      '(data:image/png|jpeg|webp;base64,…, ≤ 150 KB — the FE resizes to 256 px). null removes it.',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsAvatar()
  avatarUrl?: string | null;

  @ApiPropertyOptional({ example: '#8b7cf6', nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Matches(/^#[0-9a-fA-F]{6}$/, {
    message: 'color must be a hex colour like #8b7cf6',
  })
  color?: string | null;

  @ApiPropertyOptional({ enum: LOCALES })
  @IsOptional()
  @IsIn(LOCALES)
  locale?: (typeof LOCALES)[number];

  @ApiPropertyOptional({ enum: THEMES })
  @IsOptional()
  @IsIn(THEMES)
  theme?: (typeof THEMES)[number];

  @ApiPropertyOptional({
    example: 'Asia/Ho_Chi_Minh',
    nullable: true,
    description:
      'IANA time zone for dates in the app and exports; null = the browser time zone',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsTimeZone()
  timezone?: string | null;
}

export class ChangePasswordDto {
  @ApiPropertyOptional({
    description: 'Required when the account already has a password',
  })
  @IsOptional()
  @IsString()
  @Length(1, 128)
  currentPassword?: string;

  @ApiProperty({ example: 'N3w-secret!' })
  @IsVeriqaPassword()
  newPassword!: string;
}

export class DeleteAccountDto {
  @ApiProperty({ description: 'Your password, to confirm' })
  @IsString()
  @Length(1, 200)
  password!: string;
}
