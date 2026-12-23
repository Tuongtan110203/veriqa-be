import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const CONTACT_TOPICS = [
  'sales',
  'support',
  'billing',
  'security',
  'privacy',
  'other',
] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number];

/** A message from the public contact form. */
export class ContactDto {
  @ApiProperty({ enum: CONTACT_TOPICS })
  @IsIn(CONTACT_TOPICS)
  topic!: ContactTopic;

  @ApiProperty({ example: 'Lan Nguyen' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name!: string;

  @ApiProperty({ example: 'lan@shop.vn' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiPropertyOptional({ example: 'Shop Co.' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  company?: string;

  @ApiProperty({ example: 'We are a team of 8 testers and would like a demo.' })
  @Transform(trim)
  @IsString()
  @MinLength(10)
  @MaxLength(5000)
  message!: string;

  @ApiPropertyOptional({
    enum: ['en', 'vi'],
    description: 'language of the confirmation email',
  })
  @IsOptional()
  @IsIn(['en', 'vi'])
  locale?: 'en' | 'vi';

  @ApiPropertyOptional({
    description: 'Leave empty (a field only bots fill in)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  website?: string;
}
