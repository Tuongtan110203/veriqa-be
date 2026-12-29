import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Only Slack's own webhook host: the server posts to this URL, so it must not be arbitrary (SSRF). */
export const SLACK_WEBHOOK =
  /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/;

export class ConnectSlackDto {
  @ApiProperty({ example: 'https://hooks.slack.com/services/T…/B…/…' })
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  @Matches(SLACK_WEBHOOK, {
    message:
      'Paste a Slack Incoming Webhook URL (https://hooks.slack.com/services/…).',
  })
  webhookUrl!: string;

  @ApiPropertyOptional({
    example: '#qa-alerts',
    description: 'Label shown in Settings',
  })
  @ValidateIf((_, v) => v !== undefined)
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  channel?: string;
}

/** What is left out stays as it is; an empty change is refused. */
export class SlackSettingsDto {
  @ApiPropertyOptional({
    example: true,
    description: 'true = passed and failed runs, false = failed runs only',
  })
  @ValidateIf(
    (o: SlackSettingsDto, v) =>
      v !== undefined || o.notifyStarted === undefined,
  )
  @IsBoolean()
  notifyAll?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'Also post when a schedule starts a run (on by default)',
  })
  @ValidateIf((_, v) => v !== undefined)
  @IsBoolean()
  notifyStarted?: boolean;
}
