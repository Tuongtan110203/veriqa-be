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

export class SlackSettingsDto {
  @ApiProperty({
    example: true,
    description: 'true = passed and failed runs, false = failed runs only',
  })
  @IsBoolean()
  notifyAll!: boolean;
}
