import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateCheckoutDto {
  @ApiProperty({ enum: ['team', 'business'] })
  @IsIn(['team', 'business'])
  plan!: 'team' | 'business';

  @ApiProperty({ enum: ['monthly', 'annual'] })
  @IsIn(['monthly', 'annual'])
  cycle!: 'monthly' | 'annual';

  @ApiPropertyOptional({ description: 'A discount code' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @MaxLength(32)
  coupon?: string;
}

export class CouponPreviewDto {
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @MaxLength(32)
  code!: string;

  @ApiProperty({ enum: ['team', 'business'] })
  @IsIn(['team', 'business'])
  plan!: 'team' | 'business';

  @ApiProperty({ enum: ['monthly', 'annual'] })
  @IsIn(['monthly', 'annual'])
  cycle!: 'monthly' | 'annual';
}

export class SyncOrderDto {
  @ApiPropertyOptional({
    description: 'Local/staging sandbox simulation when PayOS keys are unset',
  })
  @IsOptional()
  @IsBoolean()
  simulate?: boolean;
}
