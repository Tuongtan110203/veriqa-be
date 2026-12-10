import { relations } from "drizzle-orm/relations";
import { users, workspaces, projects, requirements, acceptanceCriteria, aiJobs, testCases, testCaseRevisions, generatedScenarios, generatedCases, sessions, accounts, workspaceInvitations, suites, apiTokens, testRuns, testResults, resultSteps, resultAttachments, resultComments, testSteps, tags, testCaseTags, requirementTestCases, criterionTestCases, projectCounters, projectStars, workspaceMembers } from "./schema";

export const workspacesRelations = relations(workspaces, ({one, many}) => ({
	user: one(users, {
		fields: [workspaces.createdBy],
		references: [users.id]
	}),
	aiJobs: many(aiJobs),
	workspaceInvitations: many(workspaceInvitations),
	projects: many(projects),
	apiTokens: many(apiTokens),
	workspaceMembers: many(workspaceMembers),
}));

export const usersRelations = relations(users, ({many}) => ({
	workspaces: many(workspaces),
	requirements: many(requirements),
	aiJobs: many(aiJobs),
	testCaseRevisions: many(testCaseRevisions),
	generatedCases: many(generatedCases),
	sessions: many(sessions),
	accounts: many(accounts),
	workspaceInvitations: many(workspaceInvitations),
	projects: many(projects),
	testCases_ownerId: many(testCases, {
		relationName: "testCases_ownerId_users_id"
	}),
	testCases_createdBy: many(testCases, {
		relationName: "testCases_createdBy_users_id"
	}),
	apiTokens: many(apiTokens),
	testRuns: many(testRuns),
	testResults_assigneeId: many(testResults, {
		relationName: "testResults_assigneeId_users_id"
	}),
	testResults_executedBy: many(testResults, {
		relationName: "testResults_executedBy_users_id"
	}),
	resultSteps: many(resultSteps),
	resultAttachments: many(resultAttachments),
	resultComments: many(resultComments),
	projectStars: many(projectStars),
	workspaceMembers: many(workspaceMembers),
}));

export const requirementsRelations = relations(requirements, ({one, many}) => ({
	project: one(projects, {
		fields: [requirements.projectId],
		references: [projects.id]
	}),
	user: one(users, {
		fields: [requirements.uploadedBy],
		references: [users.id]
	}),
	acceptanceCriteria: many(acceptanceCriteria),
	generatedScenarios: many(generatedScenarios),
	requirementTestCases: many(requirementTestCases),
}));

export const projectsRelations = relations(projects, ({one, many}) => ({
	requirements: many(requirements),
	aiJobs: many(aiJobs),
	workspace: one(workspaces, {
		fields: [projects.workspaceId],
		references: [workspaces.id]
	}),
	user: one(users, {
		fields: [projects.ownerId],
		references: [users.id]
	}),
	testCases: many(testCases),
	apiTokens: many(apiTokens),
	testRuns: many(testRuns),
	testResults: many(testResults),
	suites: many(suites),
	tags: many(tags),
	projectCounters: many(projectCounters),
	projectStars: many(projectStars),
}));

export const acceptanceCriteriaRelations = relations(acceptanceCriteria, ({one, many}) => ({
	requirement: one(requirements, {
		fields: [acceptanceCriteria.requirementId],
		references: [requirements.id]
	}),
	criterionTestCases: many(criterionTestCases),
}));

export const aiJobsRelations = relations(aiJobs, ({one, many}) => ({
	workspace: one(workspaces, {
		fields: [aiJobs.workspaceId],
		references: [workspaces.id]
	}),
	project: one(projects, {
		fields: [aiJobs.projectId],
		references: [projects.id]
	}),
	user: one(users, {
		fields: [aiJobs.requestedBy],
		references: [users.id]
	}),
	generatedScenarios: many(generatedScenarios),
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

export const testCasesRelations = relations(testCases, ({one, many}) => ({
	testCaseRevisions: many(testCaseRevisions),
	generatedCases: many(generatedCases),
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
	testResults: many(testResults),
	testSteps: many(testSteps),
	testCaseTags: many(testCaseTags),
	requirementTestCases: many(requirementTestCases),
	criterionTestCases: many(criterionTestCases),
}));

export const generatedScenariosRelations = relations(generatedScenarios, ({one, many}) => ({
	aiJob: one(aiJobs, {
		fields: [generatedScenarios.aiJobId],
		references: [aiJobs.id]
	}),
	requirement: one(requirements, {
		fields: [generatedScenarios.requirementId],
		references: [requirements.id]
	}),
	generatedCases: many(generatedCases),
}));

export const generatedCasesRelations = relations(generatedCases, ({one}) => ({
	generatedScenario: one(generatedScenarios, {
		fields: [generatedCases.scenarioId],
		references: [generatedScenarios.id]
	}),
	testCase: one(testCases, {
		fields: [generatedCases.acceptedTestCaseId],
		references: [testCases.id]
	}),
	user: one(users, {
		fields: [generatedCases.reviewedBy],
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

export const suitesRelations = relations(suites, ({one, many}) => ({
	testCases: many(testCases),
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
}));

export const apiTokensRelations = relations(apiTokens, ({one, many}) => ({
	workspace: one(workspaces, {
		fields: [apiTokens.workspaceId],
		references: [workspaces.id]
	}),
	project: one(projects, {
		fields: [apiTokens.projectId],
		references: [projects.id]
	}),
	user: one(users, {
		fields: [apiTokens.createdBy],
		references: [users.id]
	}),
	testRuns: many(testRuns),
}));

export const testRunsRelations = relations(testRuns, ({one, many}) => ({
	testRun: one(testRuns, {
		fields: [testRuns.rerunOfId],
		references: [testRuns.id],
		relationName: "testRuns_rerunOfId_testRuns_id"
	}),
	testRuns: many(testRuns, {
		relationName: "testRuns_rerunOfId_testRuns_id"
	}),
	project: one(projects, {
		fields: [testRuns.projectId],
		references: [projects.id]
	}),
	user: one(users, {
		fields: [testRuns.triggeredBy],
		references: [users.id]
	}),
	apiToken: one(apiTokens, {
		fields: [testRuns.apiTokenId],
		references: [apiTokens.id]
	}),
	testResults: many(testResults),
}));

export const testResultsRelations = relations(testResults, ({one, many}) => ({
	testRun: one(testRuns, {
		fields: [testResults.runId],
		references: [testRuns.id]
	}),
	project: one(projects, {
		fields: [testResults.projectId],
		references: [projects.id]
	}),
	testCase: one(testCases, {
		fields: [testResults.testCaseId],
		references: [testCases.id]
	}),
	user_assigneeId: one(users, {
		fields: [testResults.assigneeId],
		references: [users.id],
		relationName: "testResults_assigneeId_users_id"
	}),
	user_executedBy: one(users, {
		fields: [testResults.executedBy],
		references: [users.id],
		relationName: "testResults_executedBy_users_id"
	}),
	resultSteps: many(resultSteps),
	resultAttachments: many(resultAttachments),
	resultComments: many(resultComments),
}));

export const resultStepsRelations = relations(resultSteps, ({one, many}) => ({
	testResult: one(testResults, {
		fields: [resultSteps.resultId],
		references: [testResults.id]
	}),
	user: one(users, {
		fields: [resultSteps.updatedBy],
		references: [users.id]
	}),
	resultAttachments: many(resultAttachments),
}));

export const resultAttachmentsRelations = relations(resultAttachments, ({one}) => ({
	testResult: one(testResults, {
		fields: [resultAttachments.resultId],
		references: [testResults.id]
	}),
	resultStep: one(resultSteps, {
		fields: [resultAttachments.stepId],
		references: [resultSteps.id]
	}),
	user: one(users, {
		fields: [resultAttachments.uploadedBy],
		references: [users.id]
	}),
}));

export const resultCommentsRelations = relations(resultComments, ({one}) => ({
	testResult: one(testResults, {
		fields: [resultComments.resultId],
		references: [testResults.id]
	}),
	user: one(users, {
		fields: [resultComments.authorId],
		references: [users.id]
	}),
}));

export const testStepsRelations = relations(testSteps, ({one}) => ({
	testCase: one(testCases, {
		fields: [testSteps.testCaseId],
		references: [testCases.id]
	}),
}));

export const tagsRelations = relations(tags, ({one, many}) => ({
	project: one(projects, {
		fields: [tags.projectId],
		references: [projects.id]
	}),
	testCaseTags: many(testCaseTags),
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

export const requirementTestCasesRelations = relations(requirementTestCases, ({one}) => ({
	requirement: one(requirements, {
		fields: [requirementTestCases.requirementId],
		references: [requirements.id]
	}),
	testCase: one(testCases, {
		fields: [requirementTestCases.testCaseId],
		references: [testCases.id]
	}),
}));

export const criterionTestCasesRelations = relations(criterionTestCases, ({one}) => ({
	acceptanceCriterion: one(acceptanceCriteria, {
		fields: [criterionTestCases.criterionId],
		references: [acceptanceCriteria.id]
	}),
	testCase: one(testCases, {
		fields: [criterionTestCases.testCaseId],
		references: [testCases.id]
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