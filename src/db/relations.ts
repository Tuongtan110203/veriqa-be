import { relations } from "drizzle-orm/relations";
import { users, workspaces, projects, suites, testCases, testSteps, workspaceInvitations, tags, testCaseRevisions, sessions, accounts, testCaseTags, projectCounters, projectStars, workspaceMembers } from "./schema";

export const workspacesRelations = relations(workspaces, ({one, many}) => ({
	user: one(users, {
		fields: [workspaces.createdBy],
		references: [users.id]
	}),
	workspaceInvitations: many(workspaceInvitations),
	projects: many(projects),
	workspaceMembers: many(workspaceMembers),
}));

export const usersRelations = relations(users, ({many}) => ({
	workspaces: many(workspaces),
	testCases_ownerId: many(testCases, {
		relationName: "testCases_ownerId_users_id"
	}),
	testCases_createdBy: many(testCases, {
		relationName: "testCases_createdBy_users_id"
	}),
	workspaceInvitations: many(workspaceInvitations),
	testCaseRevisions: many(testCaseRevisions),
	sessions: many(sessions),
	accounts: many(accounts),
	projects: many(projects),
	projectStars: many(projectStars),
	workspaceMembers: many(workspaceMembers),
}));

export const suitesRelations = relations(suites, ({one, many}) => ({
	project: one(projects, {
		fields: [suites.projectId],
		references: [projects.id]
	}),
	suite: one(suites, {
		fields: [suites.parentId],
		references: [suites.id],
		relationName: "suites_parentId_suites_id"
	}),
	suites: many(suites, {
		relationName: "suites_parentId_suites_id"
	}),
	testCases: many(testCases),
}));

export const projectsRelations = relations(projects, ({one, many}) => ({
	suites: many(suites),
	testCases: many(testCases),
	tags: many(tags),
	workspace: one(workspaces, {
		fields: [projects.workspaceId],
		references: [workspaces.id]
	}),
	user: one(users, {
		fields: [projects.ownerId],
		references: [users.id]
	}),
	projectCounters: many(projectCounters),
	projectStars: many(projectStars),
}));

export const testCasesRelations = relations(testCases, ({one, many}) => ({
	project: one(projects, {
		fields: [testCases.projectId],
		references: [projects.id]
	}),
	suite: one(suites, {
		fields: [testCases.suiteId],
		references: [suites.id]
	}),
	user_ownerId: one(users, {
		fields: [testCases.ownerId],
		references: [users.id],
		relationName: "testCases_ownerId_users_id"
	}),
	user_createdBy: one(users, {
		fields: [testCases.createdBy],
		references: [users.id],
		relationName: "testCases_createdBy_users_id"
	}),
	testSteps: many(testSteps),
	testCaseRevisions: many(testCaseRevisions),
	testCaseTags: many(testCaseTags),
}));

export const testStepsRelations = relations(testSteps, ({one}) => ({
	testCase: one(testCases, {
		fields: [testSteps.testCaseId],
		references: [testCases.id]
	}),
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

export const tagsRelations = relations(tags, ({one, many}) => ({
	project: one(projects, {
		fields: [tags.projectId],
		references: [projects.id]
	}),
	testCaseTags: many(testCaseTags),
}));

export const testCaseRevisionsRelations = relations(testCaseRevisions, ({one}) => ({
	testCase: one(testCases, {
		fields: [testCaseRevisions.testCaseId],
		references: [testCases.id]
	}),
	user: one(users, {
		fields: [testCaseRevisions.changedBy],
		references: [users.id]
	}),
}));

export const sessionsRelations = relations(sessions, ({one}) => ({
	user: one(users, {
		fields: [sessions.userId],
		references: [users.id]
	}),
}));

export const accountsRelations = relations(accounts, ({one}) => ({
	user: one(users, {
		fields: [accounts.userId],
		references: [users.id]
	}),
}));

export const testCaseTagsRelations = relations(testCaseTags, ({one}) => ({
	testCase: one(testCases, {
		fields: [testCaseTags.testCaseId],
		references: [testCases.id]
	}),
	tag: one(tags, {
		fields: [testCaseTags.tagId],
		references: [tags.id]
	}),
}));

export const projectCountersRelations = relations(projectCounters, ({one}) => ({
	project: one(projects, {
		fields: [projectCounters.projectId],
		references: [projects.id]
	}),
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