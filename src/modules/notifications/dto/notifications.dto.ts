import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import {
  EVENTS,
  type NotificationEvent,
} from '../services/notifications.service';

export class PreferenceDto {
  @ApiProperty({ enum: EVENTS })
  @IsIn(EVENTS)
  event!: NotificationEvent;

  @ApiProperty()
  @IsBoolean()
  app!: boolean;

  @ApiProperty()
  @IsBoolean()
  email!: boolean;
}

export class SavePreferencesDto {
  @ApiProperty({ type: [PreferenceDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(EVENTS.length)
  @ArrayUnique((p: PreferenceDto) => p.event)
  @ValidateNested({ each: true })
  @Type(() => PreferenceDto)
  events!: PreferenceDto[];
}

export class InboxQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Scope notifications and sidebar counts to this project (plus workspace-level notices)',
  })
  @IsOptional()
  @IsUUID()
  projectId?: string;
}

export class MarkReadDto {
  @ApiPropertyOptional({
    type: [String],
    description: 'Omit to mark everything as read',
  })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  ids?: string[];

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Scope mark-as-read to this project (plus workspace-level notices)',
  })
  @IsOptional()
  @IsUUID()
  projectId?: string;
}
