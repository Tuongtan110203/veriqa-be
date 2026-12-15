import { ApiProperty } from '@nestjs/swagger';
import { IsIn, ValidateIf } from 'class-validator';
import { ASSIGNABLE_ROLES, type AssignableRole } from '../../workspaces/roles';

export const PROJECT_ROLES = [...ASSIGNABLE_ROLES, 'none'] as const;
export type ProjectRoleOverride = AssignableRole | 'none';

export class SetProjectRoleDto {
  @ApiProperty({
    enum: PROJECT_ROLES,
    nullable: true,
    description:
      'null: use the workspace role again; "none": hide this project from the member/viewer',
  })
  @ValidateIf((_, v) => v !== null)
  @IsIn(PROJECT_ROLES)
  role!: ProjectRoleOverride | null;
}
