import { PartialType, PickType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { StartIngestRunDto } from './ingest.dto';

const FIELDS = [
  'name',
  'description',
  'environment',
  'build',
  'branch',
  'commitSha',
  'ciProvider',
  'ciUrl',
  'runGroup',
] as const;

/** Form fields next to the files, all optional. */
export class JunitRunDto extends PartialType(
  PickType(StartIngestRunDto, FIELDS),
) {}

// `-F branch=$BRANCH` with an unset variable sends an empty field: that is "not sent"
for (const field of FIELDS)
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )(JunitRunDto.prototype, field);
