import { relations } from "drizzle-orm/relations";
import { users, accounts, sessions, workspaces, workspaceInvitations, projects, projectStars, projectCounters, workspaceMembers } from "./schema";

export const accountsRelations = relations(accounts, ({one}) => ({
	user: one(users, {
		fields: [accounts.userId],
		references: [users.id]
	}),
}));

export const usersRelations = relations(users, ({many}) => ({
	accounts: many(accounts),
	sessions: many(sessions),
	workspaces: many(workspaces),
	workspaceInvitations: many(workspaceInvitations),
	projects: many(projects),
	projectStars: many(projectStars),
	workspaceMembers: many(workspaceMembers),
}));

export const sessionsRelations = relations(sessions, ({one}) => ({
	user: one(users, {
		fields: [sessions.userId],
		references: [users.id]
	}),
}));

export const workspacesRelations = relations(workspaces, ({one, many}) => ({
	user: one(users, {
		fields: [workspaces.createdBy],
		references: [users.id]
	}),
	workspaceInvitations: many(workspaceInvitations),
	projects: many(projects),
	workspaceMembers: many(workspaceMembers),
}));

export const workspaceInvitationsRelations = relations(workspaceInvitations, ({one}) => ({
	workspace: one(workspaces, {
		fields: [workspaceInvitations.workspaceId],
		references: [workspaces.id]
	}),
	user: one(users, {
		fields: [workspaceInvitations.invitedBy],
		references: [users.id]
	}),
}));

export const projectsRelations = relations(projects, ({one, many}) => ({
	workspace: one(workspaces, {
		fields: [projects.workspaceId],
		references: [workspaces.id]
	}),
	user: one(users, {
		fields: [projects.ownerId],
		references: [users.id]
	}),
	projectStars: many(projectStars),
	projectCounters: many(projectCounters),
}));

export const projectStarsRelations = relations(projectStars, ({one}) => ({
	user: one(users, {
		fields: [projectStars.userId],
		references: [users.id]
	}),
	project: one(projects, {
		fields: [projectStars.projectId],
		references: [projects.id]
	}),
}));

export const projectCountersRelations = relations(projectCounters, ({one}) => ({
	project: one(projects, {
		fields: [projectCounters.projectId],
		references: [projects.id]
	}),
}));

export const workspaceMembersRelations = relations(workspaceMembers, ({one}) => ({
	workspace: one(workspaces, {
		fields: [workspaceMembers.workspaceId],
		references: [workspaces.id]
	}),
	user: one(users, {
		fields: [workspaceMembers.userId],
		references: [users.id]
	}),
}));