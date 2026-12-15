import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';

export class CreateCheckoutDto {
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
