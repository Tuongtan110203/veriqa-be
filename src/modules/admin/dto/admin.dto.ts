import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class AdminLoginDto {
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  email!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  password!: string;
}

export class AdminMfaDto {
  @ApiProperty({ description: 'ticket from the login step' })
  @IsString()
  @MinLength(20)
  @MaxLength(200)
  ticket!: string;

  @ApiProperty({
    description:
      '6-digit code from the app, or a recovery code (xxxx-xxxx-xxxx)',
  })
  @IsString()
  @MinLength(6)
  @MaxLength(20)
  code!: string;
}

export class PageQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 25;

  @ApiPropertyOptional({ description: 'search text' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  q = '';
}

export class UsersQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['locked', 'admin', 'unverified'] })
  @IsOptional()
  @IsIn(['', 'locked', 'admin', 'unverified'])
  status = '';
}

export class WorkspacesQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['free', 'team', 'business', 'enterprise'] })
  @IsOptional()
  @IsIn(['', 'free', 'team', 'business', 'enterprise'])
  plan = '';

  @ApiPropertyOptional({ enum: ['active', 'suspended'] })
  @IsOptional()
  @IsIn(['', 'active', 'suspended'])
  status = '';
}

export class AiJobsQueryDto extends PageQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['', 'queued', 'running', 'succeeded', 'failed', 'cancelled'])
  status = '';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  kind = '';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  workspaceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  model = '';
}

export class OrdersQueryDto extends PageQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(30)
  status = '';
}

export class AdminActionsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'only what this admin did' })
  @IsOptional()
  @IsUUID()
  adminId?: string;
}

export class ActivityQueryDto extends PageQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  workspaceId?: string;

  @ApiPropertyOptional({ description: 'only what this person did' })
  @IsOptional()
  @IsUUID()
  actorUserId?: string;

  @ApiPropertyOptional({
    description:
      'comma-separated kinds of thing, e.g. projects,test-cases (auth = sign-ins)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  types = '';

  @ApiPropertyOptional({
    description: 'only failed attempts (e.g. wrong passwords)',
  })
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === true || value === 'true',
  )
  @IsBoolean()
  failed = false;

  @ApiPropertyOptional({ description: 'days back; 0 = all', default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(3650)
  days = 0;
}

export class DaysQueryDto {
  @ApiPropertyOptional({ default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  days = 30;
}

export class ReasonDto {
  @ApiPropertyOptional({
    description: 'shown to the person and kept in the log',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class SupportQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['waiting', 'active', 'resolved'] })
  @IsOptional()
  @IsIn(['', 'waiting', 'active', 'resolved'])
  status = '';
}

export class SupportReplyDto {
  @ApiProperty({ description: 'what the person sees in their assistant chat' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  message!: string;

  @ApiPropertyOptional({ description: 'also teach the assistant this answer' })
  @IsOptional()
  @IsBoolean()
  teach?: boolean;

  @ApiPropertyOptional({
    description:
      'the question to teach it under (default: what the person asked)',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  question?: string;
}

export class KnowledgeDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  question!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(8000)
  answer!: string;
}

export class MemberRoleDto {
  @ApiProperty({ enum: ['owner', 'admin', 'member', 'viewer'] })
  @IsIn(['owner', 'admin', 'member', 'viewer'])
  role!: string;
}

export class RefundDto {
  @ApiPropertyOptional({
    description: 'also put the workspace back on the Free plan',
  })
  @IsOptional()
  @IsBoolean()
  downgrade?: boolean;
}

export class SetAdminDto {
  @ApiProperty()
  @IsBoolean()
  isAdmin!: boolean;
}

export class SetPlanDto {
  @ApiProperty({ enum: ['free', 'team', 'business', 'enterprise'] })
  @IsIn(['free', 'team', 'business', 'enterprise'])
  plan!: string;

  @ApiPropertyOptional({ enum: ['monthly', 'annual'] })
  @IsOptional()
  @IsIn(['monthly', 'annual'])
  cycle?: string;

  @ApiPropertyOptional({ description: 'ISO date; empty = no end' })
  @IsOptional()
  @IsISO8601()
  expiresAt?: string;
}

export class ImpersonationCodeDto {
  @ApiProperty()
  @IsString()
  @MinLength(20)
  @MaxLength(200)
  code!: string;
}
