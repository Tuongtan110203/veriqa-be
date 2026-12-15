import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  projectMembers,
  projects,
  users,
  workspaceMembers,
} from '../../../db/schema';
import type { AssignableRole } from '../../workspaces/roles';
import type { ProjectRoleOverride } from '../dto/project-members.dto';
import { effectiveRole } from '../effective-role';

const pm = projectMembers;

/** Data access for `project_members`. */
@Injectable()
export class ProjectMembersRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Every workspace member with the role they have in this project. */
  list(projectId: string, db: Executor = this.db) {
    return db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        avatarUrl: users.avatarUrl,
        color: users.color,
        workspaceRole: workspaceMembers.role,
        projectRole: sql<ProjectRoleOverride | null>`(select case when o.hidden then 'none' else o.role::text end from project_members o where o.project_id = "projects"."id" and o.user_id = "workspace_members"."user_id")`,
        role: effectiveRole,
        title: workspaceMembers.title,
        joinedAt: workspaceMembers.joinedAt,
      })
      .from(projects)
      .innerJoin(
        workspaceMembers,
        eq(workspaceMembers.workspaceId, projects.workspaceId),
      )
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(eq(projects.id, projectId))
      .orderBy(asc(workspaceMembers.joinedAt));
  }

  async findOverride(
    projectId: string,
    userId: string,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select({ role: pm.role, hidden: pm.hidden })
      .from(pm)
      .where(and(eq(pm.projectId, projectId), eq(pm.userId, userId)));
    return row;
  }

  async set(
    values: {
      projectId: string;
      workspaceId: string;
      userId: string;
      role: AssignableRole;
      hidden: boolean;
    },
    db: Executor = this.db,
  ) {
    await db
      .insert(pm)
      .values(values)
      .onConflictDoUpdate({
        target: [pm.projectId, pm.userId],
        set: {
          role: values.role,
          hidden: values.hidden,
          updatedAt: sql`now()`,
        },
      });
  }

  async remove(projectId: string, userId: string, db: Executor = this.db) {
    await db
      .delete(pm)
      .where(and(eq(pm.projectId, projectId), eq(pm.userId, userId)));
  }
}
