import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class JoinChangeSetDto {
  @ApiProperty({
    format: 'uuid',
    description: 'The pull request (of another repository) this one goes with.',
  })
  @IsUUID()
  pullRequestId!: string;
}
