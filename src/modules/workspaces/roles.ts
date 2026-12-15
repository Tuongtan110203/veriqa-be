import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { Request } from 'express';
import type { workspaceMembers } from '../../db/schema';

export type MemberRole = (typeof workspaceMembers.$inferSelect)['role'];
export type ProjectRole = MemberRole | 'none';
/** Roles that can be assigned or invited (ownership is never handed out through these endpoints). */
export const ASSIGNABLE_ROLES = ['admin', 'member', 'viewer'] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

/** owner > admin > member > viewer > none */
const RANK: Record<ProjectRole, number> = {
  none: -1,
  viewer: 0,
  member: 1,
  admin: 2,
  owner: 3,
};

export const Roles = {
  atLeast: (role: ProjectRole, min: MemberRole) => RANK[role] >= RANK[min],
  outranks: (a: MemberRole, b: MemberRole) => RANK[a] > RANK[b],
};

/** The caller's membership in the workspace the route works on (set by the access guards). */
export type Membership = {
  workspaceId: string;
  userId: string;
  role: MemberRole;
  /** Set on project routes, where `role` is the role in that project. */
  workspaceRole?: MemberRole;
};

export const REQUIRED_ROLE = 'workspace:requiredRole';
/**
 * Minimum workspace role for a route (default: viewer = any member).
 * Enforced by WorkspaceRoleGuard / ProjectAccessGuard.
 */
export const RequireRole = (role: MemberRole) =>
  SetMetadata(REQUIRED_ROLE, role);

export type MembershipRequest = Request & { membership?: Membership };

export const CurrentMembership = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<MembershipRequest>().membership,
);
