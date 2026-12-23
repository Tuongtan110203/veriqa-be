import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class UpdatePrSettingsDto {
  @ApiProperty({
    description:
      'true: the "veriqa/impact" commit status stays pending while proposed tests are undecided or ' +
      'cross-repository warnings remain, so a branch protection rule that requires it holds the merge. ' +
      'false (default): it is always success and its description names what is left to review.',
  })
  @IsBoolean()
  blockMerge!: boolean;
}
