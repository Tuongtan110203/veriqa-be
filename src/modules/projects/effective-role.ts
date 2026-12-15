import { sql } from 'drizzle-orm';
import type { ProjectRole } from '../workspaces/roles';

/**
 * The role someone has in one project: owners and admins of the workspace keep theirs, everyone else
 * takes the project's role (or 'none' when hidden) when one is set. For queries that select from
 * "workspace_members" joined to "projects".
 */
export const effectiveRole = sql<ProjectRole>`case when "workspace_members"."role" in ('owner', 'admin') then "workspace_members"."role"::text else coalesce((select case when pm.hidden then 'none' else pm.role::text end from project_members pm where pm.project_id = "projects"."id" and pm.user_id = "workspace_members"."user_id"), "workspace_members"."role"::text) end`;
