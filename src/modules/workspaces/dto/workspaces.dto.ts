import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { ASSIGNABLE_ROLES, type AssignableRole } from '../roles';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const HEX = /^#[0-9a-fA-F]{6}$/;

export class CreateWorkspaceDto {
  @ApiProperty({ example: 'VinaTech QA Guild' })
  @Transform(trim)
  @IsString()
  @Length(2, 60, { message: 'Give your workspace a name (2+ characters).' })
  name!: string;

  @ApiPropertyOptional({ example: '#3987e5' })
  @IsOptional()
  @Matches(HEX, { message: 'color must be a hex colour like #3987e5' })
  color?: string;
}

export class UpdateWorkspaceDto extends PartialType(CreateWorkspaceDto) {}

export class ChangeRoleDto {
  @ApiProperty({ enum: ASSIGNABLE_ROLES, example: 'member' })
  @IsIn(ASSIGNABLE_ROLES)
  role!: AssignableRole;
}

export class InviteMemberDto {
  @ApiProperty({ example: 'bao.tran@auroralabs.io' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email!: string;

  @ApiPropertyOptional({ enum: ASSIGNABLE_ROLES, default: 'member' })
  @IsOptional()
  @IsIn(ASSIGNABLE_ROLES)
  role: AssignableRole = 'member';
}

export class InvitationTokenDto {
  @ApiProperty({ description: 'Token from the invitation link (?token=…)' })
  @IsString()
  @Length(20, 200)
  token!: string;
}
