import { relations } from "drizzle-orm/relations";
import { testCases, generatedCases, users, generatedScenarios, apiTokens, projects, workspaces, integrations, testRuns, runGroups, testPlans, requirements, aiJobs, externalIssues, testResults, resultSteps, mcpServerSettings, notifications, accounts, workspaceInvitations, resultAttachments, suites, resultComments, workspaceGithubConnections, acceptanceCriteria, sharedSteps, testSteps, auditLog, tags, bugComments, bugs, prImpactAnalyses, pullRequests, workspaceNotionConnections, bugAttachments, visualSchedules, oauthGrants, oauthClients, projectTemplates, projectEnvironments, issueIntegrations, failureClusters, assistantMessages, assistantConversations, healingPolicies, scripts, prProposedTests, prChangeSets, testCaseRevisions, healEvents, healCandidates, prWebhooks, billingOrders, visualBaselines, explorerSessions, explorerSteps, visualSnapshots, visualDiffRegions, visualMasks, visualChecks, explorerFindings, visualSiteLogin, visualTargets, explorerCases, oauthCodes, testCaseVersions, projectServices, serviceDependencies, projectCiConnections, assistantActions, prImpactSettings, adminActions, assistantLearnedAnswers, sessions, testCaseTags, requirementTestCases, failureOccurrences, scriptTestCases, criterionTestCases, projectCounters, projectStars, caseSourceFiles, workspaceMembers, notificationOnce, notificationPreferences, prImpactedTests, prChangedFiles, projectMembers, testSchedules, testReports } from "./schema";

export const generatedCasesRelations = relations(generatedCases, ({one}) => ({
	testCase: one(testCases, {
		fields: [generatedCases.acceptedTestCaseId],
		references: [testCases.id]
	}),
	user: one(users, {
		fields: [generatedCases.reviewedBy],
		references: [users.id]
	}),
	generatedScenario: one(generatedScenarios, {
		fields: [generatedCases.scenarioId],
		references: [generatedScenarios.id]
	}),
}));

export const testCasesRelations = relations(testCases, ({one, many}) => ({
	generatedCases: many(generatedCases),
	user_createdBy: one(users, {
		fields: [testCases.createdBy],
		references: [users.id],
		relationName: "testCases_createdBy_users_id"
	}),
	user_ownerId: one(users, {
		fields: [testCases.ownerId],
		references: [users.id],
		relationName: "testCases_ownerId_users_id"
	}),
	project: one(projects, {
		fields: [testCases.projectId],
		references: [projects.id]
	}),
	user_quarantinedBy: one(users, {
		fields: [testCases.quarantinedBy],
		references: [users.id],
		relationName: "testCases_quarantinedBy_users_id"
	}),
	suite: one(suites, {
		fields: [testCases.suiteId],
		references: [suites.id]
	}),
	testSteps: many(testSteps),
	bugs: many(bugs),
	prProposedTests: many(prProposedTests),
	testCaseRevisions: many(testCaseRevisions),
	healEvents: many(healEvents),
	testResults: many(testResults),
	explorerCases: many(explorerCases),
	testCaseVersions: many(testCaseVersions),
	testCaseTags: many(testCaseTags),
	requirementTestCases: many(requirementTestCases),
	scriptTestCases: many(scriptTestCases),
	criterionTestCases: many(criterionTestCases),
	caseSourceFiles: many(caseSourceFiles),
	prImpactedTests: many(prImpactedTests),
}));

export const usersRelations = relations(users, ({many}) => ({
	generatedCases: many(generatedCases),
	apiTokens: many(apiTokens),
	integrations: many(integrations),
	testRuns: many(testRuns),
	requirements: many(requirements),
	aiJobs: many(aiJobs),
	externalIssues: many(externalIssues),
	resultSteps: many(resultSteps),
	mcpServerSettings: many(mcpServerSettings),
	notifications: many(notifications),
	accounts: many(accounts),
	workspaceInvitations: many(workspaceInvitations),
	projects_failureAutoAiBy: many(projects, {
		relationName: "projects_failureAutoAiBy_users_id"
	}),
	projects_ownerId: many(projects, {
		relationName: "projects_ownerId_users_id"
	}),
	resultAttachments: many(resultAttachments),
	testCases_createdBy: many(testCases, {
		relationName: "testCases_createdBy_users_id"
	}),
	testCases_ownerId: many(testCases, {
		relationName: "testCases_ownerId_users_id"
	}),
	testCases_quarantinedBy: many(testCases, {
		relationName: "testCases_quarantinedBy_users_id"
	}),
	resultComments: many(resultComments),
	workspaceGithubConnections: many(workspaceGithubConnections),
	auditLogs: many(auditLog),
	bugComments: many(bugComments),
	prImpactAnalyses: many(prImpactAnalyses),
	workspaceNotionConnections: many(workspaceNotionConnections),
	bugAttachments: many(bugAttachments),
	visualSchedules: many(visualSchedules),
	bugs_assigneeId: many(bugs, {
		relationName: "bugs_assigneeId_users_id"
	}),
	bugs_qaAssigneeId: many(bugs, {
		relationName: "bugs_qaAssigneeId_users_id"
	}),
	bugs_reporterId: many(bugs, {
		relationName: "bugs_reporterId_users_id"
	}),
	assistantMessages: many(assistantMessages),
	healingPolicies: many(healingPolicies),
	scripts_approvedBy: many(scripts, {
		relationName: "scripts_approvedBy_users_id"
	}),
	scripts_authorId: many(scripts, {
		relationName: "scripts_authorId_users_id"
	}),
	failureClusters_assigneeId: many(failureClusters, {
		relationName: "failureClusters_assigneeId_users_id"
	}),
	failureClusters_resolvedBy: many(failureClusters, {
		relationName: "failureClusters_resolvedBy_users_id"
	}),
	testCaseRevisions: many(testCaseRevisions),
	healEvents: many(healEvents),
	prWebhooks: many(prWebhooks),
	testPlans: many(testPlans),
	billingOrders: many(billingOrders),
	testResults_assigneeId: many(testResults, {
		relationName: "testResults_assigneeId_users_id"
	}),
	testResults_executedBy: many(testResults, {
		relationName: "testResults_executedBy_users_id"
	}),
	sharedSteps: many(sharedSteps),
	visualBaselines: many(visualBaselines),
	visualMasks: many(visualMasks),
	visualSnapshots: many(visualSnapshots),
	explorerSessions: many(explorerSessions),
	visualSiteLogins: many(visualSiteLogin),
	visualChecks: many(visualChecks),
	oauthCodes: many(oauthCodes),
	testCaseVersions: many(testCaseVersions),
	projectServices: many(projectServices),
	serviceDependencies: many(serviceDependencies),
	projectCiConnections: many(projectCiConnections),
	assistantActions: many(assistantActions),
	prImpactSettings: many(prImpactSettings),
	workspaces: many(workspaces),
	adminActions: many(adminActions),
	assistantConversations_supportAdminId: many(assistantConversations, {
		relationName: "assistantConversations_supportAdminId_users_id"
	}),
	assistantConversations_userId: many(assistantConversations, {
		relationName: "assistantConversations_userId_users_id"
	}),
	assistantLearnedAnswers: many(assistantLearnedAnswers),
	sessions_impersonatedBy: many(sessions, {
		relationName: "sessions_impersonatedBy_users_id"
	}),
	sessions_userId: many(sessions, {
		relationName: "sessions_userId_users_id"
	}),
	projectStars: many(projectStars),
	workspaceMembers: many(workspaceMembers),
	notificationPreferences: many(notificationPreferences),
}));

export const generatedScenariosRelations = relations(generatedScenarios, ({one, many}) => ({
	generatedCases: many(generatedCases),
	aiJob: one(aiJobs, {
		fields: [generatedScenarios.aiJobId],
		references: [aiJobs.id]
	}),
	requirement: one(requirements, {
		fields: [generatedScenarios.requirementId],
		references: [requirements.id]
	}),
}));

export const apiTokensRelations = relations(apiTokens, ({one, many}) => ({
	user: one(users, {
		fields: [apiTokens.createdBy],
		references: [users.id]
	}),
	project: one(projects, {
		fields: [apiTokens.projectId],
		references: [projects.id]
	}),
	workspace: one(workspaces, {
		fields: [apiTokens.workspaceId],
		references: [workspaces.id]
	}),
	testRuns: many(testRuns),
	auditLogs: many(auditLog),
	oauthGrants: many(oauthGrants),
}));

export const projectsRelations = relations(projects, ({one, many}) => ({
	apiTokens: many(apiTokens),
	testRuns: many(testRuns),
	requirements: many(requirements),
	aiJobs: many(aiJobs),
	externalIssues: many(externalIssues),
	notifications: many(notifications),
	user_failureAutoAiBy: one(users, {
		fields: [projects.failureAutoAiBy],
		references: [users.id],
		relationName: "projects_failureAutoAiBy_users_id"
	}),
	user_ownerId: one(users, {
		fields: [projects.ownerId],
		references: [users.id],
		relationName: "projects_ownerId_users_id"
	}),
	workspace: one(workspaces, {
		fields: [projects.workspaceId],
		references: [workspaces.id]
	}),
	testCases: many(testCases),
	suites: many(suites),
	tags: many(tags),
	visualSchedules: many(visualSchedules),
	projectTemplates: many(projectTemplates),
	projectEnvironments: many(projectEnvironments),
	issueIntegrations: many(issueIntegrations),
	bugs: many(bugs),
	healingPolicies: many(healingPolicies),
	scripts: many(scripts),
	pullRequests: many(pullRequests),
	failureClusters: many(failureClusters),
	healEvents: many(healEvents),
	prWebhooks: many(prWebhooks),
	testPlans: many(testPlans),
	testResults: many(testResults),
	sharedSteps: many(sharedSteps),
	visualBaselines: many(visualBaselines),
	visualMasks: many(visualMasks),
	visualSnapshots: many(visualSnapshots),
	explorerSessions: many(explorerSessions),
	visualSiteLogins: many(visualSiteLogin),
	visualChecks: many(visualChecks),
	visualTargets: many(visualTargets),
	testCaseVersions: many(testCaseVersions),
	runGroups: many(runGroups),
	prChangeSets: many(prChangeSets),
	projectServices: many(projectServices),
	serviceDependencies: many(serviceDependencies),
	projectCiConnections: many(projectCiConnections),
	prImpactSettings: many(prImpactSettings),
	projectCounters: many(projectCounters),
	projectStars: many(projectStars),
	projectMembers: many(projectMembers),
}));

export const workspacesRelations = relations(workspaces, ({one, many}) => ({
	apiTokens: many(apiTokens),
	integrations: many(integrations),
	aiJobs: many(aiJobs),
	mcpServerSettings: many(mcpServerSettings),
	notifications: many(notifications),
	workspaceInvitations: many(workspaceInvitations),
	projects: many(projects),
	workspaceGithubConnections: many(workspaceGithubConnections),
	auditLogs: many(auditLog),
	workspaceNotionConnections: many(workspaceNotionConnections),
	billingOrders: many(billingOrders),
	oauthCodes: many(oauthCodes),
	assistantActions: many(assistantActions),
	user: one(users, {
		fields: [workspaces.createdBy],
		references: [users.id]
	}),
	assistantConversations: many(assistantConversations),
	workspaceMembers: many(workspaceMembers),
	notificationOnces: many(notificationOnce),
	notificationPreferences: many(notificationPreferences),
}));

export const integrationsRelations = relations(integrations, ({one, many}) => ({
	user: one(users, {
		fields: [integrations.connectedBy],
		references: [users.id]
	}),
	workspace: one(workspaces, {
		fields: [integrations.workspaceId],
		references: [workspaces.id]
	}),
	externalIssues: many(externalIssues),
}));

export const testRunsRelations = relations(testRuns, ({one, many}) => ({
	apiToken: one(apiTokens, {
		fields: [testRuns.apiTokenId],
		references: [apiTokens.id]
	}),
	project: one(projects, {
		fields: [testRuns.projectId],
		references: [projects.id]
	}),
	testRun: one(testRuns, {
		fields: [testRuns.rerunOfId],
		references: [testRuns.id],
		relationName: "testRuns_rerunOfId_testRuns_id"
	}),
	testRuns: many(testRuns, {
		relationName: "testRuns_rerunOfId_testRuns_id"
	}),
	runGroup: one(runGroups, {
		fields: [testRuns.runGroupId],
		references: [runGroups.id]
	}),
	testPlan: one(testPlans, {
		fields: [testRuns.testPlanId],
		references: [testPlans.id]
	}),
	user: one(users, {
		fields: [testRuns.triggeredBy],
		references: [users.id]
	}),
	bugs: many(bugs),
	scripts: many(scripts),
	healEvents: many(healEvents),
	testResults: many(testResults),
	visualSnapshots: many(visualSnapshots),
}));

export const runGroupsRelations = relations(runGroups, ({one, many}) => ({
	testRuns: many(testRuns),
	runGroup: one(runGroups, {
		fields: [runGroups.parentId],
		references: [runGroups.id],
		relationName: "runGroups_parentId_runGroups_id"
	}),
	runGroups: many(runGroups, {
		relationName: "runGroups_parentId_runGroups_id"
	}),
	project: one(projects, {
		fields: [runGroups.projectId],
		references: [projects.id]
	}),
	suite: one(suites, {
		fields: [runGroups.suiteId],
		references: [suites.id]
	}),
}));

export const testPlansRelations = relations(testPlans, ({one, many}) => ({
	testRuns: many(testRuns),
	user: one(users, {
		fields: [testPlans.createdBy],
		references: [users.id]
	}),
	project: one(projects, {
		fields: [testPlans.projectId],
		references: [projects.id]
	}),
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

export const aiJobsRelations = relations(aiJobs, ({one, many}) => ({
	project: one(projects, {
		fields: [aiJobs.projectId],
		references: [projects.id]
	}),
	user: one(users, {
		fields: [aiJobs.requestedBy],
		references: [users.id]
	}),
	workspace: one(workspaces, {
		fields: [aiJobs.workspaceId],
		references: [workspaces.id]
	}),
	prImpactAnalyses: many(prImpactAnalyses),
	assistantMessages: many(assistantMessages),
	scripts: many(scripts),
	failureClusters: many(failureClusters),
	healEvents: many(healEvents),
	visualSnapshots: many(visualSnapshots),
	explorerSessions: many(explorerSessions),
	generatedScenarios: many(generatedScenarios),
}));

export const externalIssuesRelations = relations(externalIssues, ({one}) => ({
	user: one(users, {
		fields: [externalIssues.createdBy],
		references: [users.id]
	}),
	integration: one(integrations, {
		fields: [externalIssues.integrationId],
		references: [integrations.id]
	}),
	project: one(projects, {
		fields: [externalIssues.projectId],
		references: [projects.id]
	}),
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

export const testResultsRelations = relations(testResults, ({one, many}) => ({
	resultSteps: many(resultSteps),
	resultAttachments: many(resultAttachments),
	resultComments: many(resultComments),
	bugs: many(bugs),
	healEvents: many(healEvents),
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
	project: one(projects, {
		fields: [testResults.projectId],
		references: [projects.id]
	}),
	testRun: one(testRuns, {
		fields: [testResults.runId],
		references: [testRuns.id]
	}),
	testCase: one(testCases, {
		fields: [testResults.testCaseId],
		references: [testCases.id]
	}),
	visualSnapshots: many(visualSnapshots),
	failureOccurrences: many(failureOccurrences),
}));

export const mcpServerSettingsRelations = relations(mcpServerSettings, ({one}) => ({
	user: one(users, {
		fields: [mcpServerSettings.updatedBy],
		references: [users.id]
	}),
	workspace: one(workspaces, {
		fields: [mcpServerSettings.workspaceId],
		references: [workspaces.id]
	}),
}));

export const notificationsRelations = relations(notifications, ({one}) => ({
	project: one(projects, {
		fields: [notifications.projectId],
		references: [projects.id]
	}),
	user: one(users, {
		fields: [notifications.userId],
		references: [users.id]
	}),
	workspace: one(workspaces, {
		fields: [notifications.workspaceId],
		references: [workspaces.id]
	}),
}));

export const accountsRelations = relations(accounts, ({one}) => ({
	user: one(users, {
		fields: [accounts.userId],
		references: [users.id]
	}),
}));

export const workspaceInvitationsRelations = relations(workspaceInvitations, ({one}) => ({
	user: one(users, {
		fields: [workspaceInvitations.invitedBy],
		references: [users.id]
	}),
	workspace: one(workspaces, {
		fields: [workspaceInvitations.workspaceId],
		references: [workspaces.id]
	}),
}));

export const resultAttachmentsRelations = relations(resultAttachments, ({one, many}) => ({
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
	healEvents: many(healEvents),
}));

export const suitesRelations = relations(suites, ({one, many}) => ({
	runGroups: many(runGroups),
	testCases: many(testCases),
	suite: one(suites, {
		fields: [suites.parentId],
		references: [suites.id],
		relationName: "suites_parentId_suites_id"
	}),
	suites: many(suites, {
		relationName: "suites_parentId_suites_id"
	}),
	project: one(projects, {
		fields: [suites.projectId],
		references: [projects.id]
	}),
}));

export const resultCommentsRelations = relations(resultComments, ({one}) => ({
	user: one(users, {
		fields: [resultComments.authorId],
		references: [users.id]
	}),
	testResult: one(testResults, {
		fields: [resultComments.resultId],
		references: [testResults.id]
	}),
}));

export const workspaceGithubConnectionsRelations = relations(workspaceGithubConnections, ({one}) => ({
	user: one(users, {
		fields: [workspaceGithubConnections.connectedBy],
		references: [users.id]
	}),
	workspace: one(workspaces, {
		fields: [workspaceGithubConnections.workspaceId],
		references: [workspaces.id]
	}),
}));

export const acceptanceCriteriaRelations = relations(acceptanceCriteria, ({one, many}) => ({
	requirement: one(requirements, {
		fields: [acceptanceCriteria.requirementId],
		references: [requirements.id]
	}),
	criterionTestCases: many(criterionTestCases),
}));

export const testStepsRelations = relations(testSteps, ({one}) => ({
	sharedStep: one(sharedSteps, {
		fields: [testSteps.sharedStepId],
		references: [sharedSteps.id]
	}),
	testCase: one(testCases, {
		fields: [testSteps.testCaseId],
		references: [testCases.id]
	}),
}));

export const sharedStepsRelations = relations(sharedSteps, ({one, many}) => ({
	testSteps: many(testSteps),
	user: one(users, {
		fields: [sharedSteps.createdBy],
		references: [users.id]
	}),
	project: one(projects, {
		fields: [sharedSteps.projectId],
		references: [projects.id]
	}),
}));

export const auditLogRelations = relations(auditLog, ({one}) => ({
	user: one(users, {
		fields: [auditLog.actorUserId],
		references: [users.id]
	}),
	apiToken: one(apiTokens, {
		fields: [auditLog.apiTokenId],
		references: [apiTokens.id]
	}),
	workspace: one(workspaces, {
		fields: [auditLog.workspaceId],
		references: [workspaces.id]
	}),
}));

export const tagsRelations = relations(tags, ({one, many}) => ({
	project: one(projects, {
		fields: [tags.projectId],
		references: [projects.id]
	}),
	testCaseTags: many(testCaseTags),
}));

export const bugCommentsRelations = relations(bugComments, ({one}) => ({
	user: one(users, {
		fields: [bugComments.authorId],
		references: [users.id]
	}),
	bug: one(bugs, {
		fields: [bugComments.bugId],
		references: [bugs.id]
	}),
}));

export const bugsRelations = relations(bugs, ({one, many}) => ({
	bugComments: many(bugComments),
	user_assigneeId: one(users, {
		fields: [bugs.assigneeId],
		references: [users.id],
		relationName: "bugs_assigneeId_users_id"
	}),
	failureCluster: one(failureClusters, {
		fields: [bugs.failureClusterId],
		references: [failureClusters.id]
	}),
	project: one(projects, {
		fields: [bugs.projectId],
		references: [projects.id]
	}),
	user_qaAssigneeId: one(users, {
		fields: [bugs.qaAssigneeId],
		references: [users.id],
		relationName: "bugs_qaAssigneeId_users_id"
	}),
	user_reporterId: one(users, {
		fields: [bugs.reporterId],
		references: [users.id],
		relationName: "bugs_reporterId_users_id"
	}),
	testResult: one(testResults, {
		fields: [bugs.resultId],
		references: [testResults.id]
	}),
	testRun: one(testRuns, {
		fields: [bugs.runId],
		references: [testRuns.id]
	}),
	testCase: one(testCases, {
		fields: [bugs.testCaseId],
		references: [testCases.id]
	}),
	visualSnapshot: one(visualSnapshots, {
		fields: [bugs.visualSnapshotId],
		references: [visualSnapshots.id]
	}),
	bugAttachments: many(bugAttachments),
	explorerFindings: many(explorerFindings),
}));

export const prImpactAnalysesRelations = relations(prImpactAnalyses, ({one, many}) => ({
	aiJob: one(aiJobs, {
		fields: [prImpactAnalyses.aiJobId],
		references: [aiJobs.id]
	}),
	user: one(users, {
		fields: [prImpactAnalyses.analyzedBy],
		references: [users.id]
	}),
	pullRequest: one(pullRequests, {
		fields: [prImpactAnalyses.pullRequestId],
		references: [pullRequests.id]
	}),
	prProposedTests: many(prProposedTests),
	prImpactedTests: many(prImpactedTests),
	prChangedFiles: many(prChangedFiles),
}));

export const pullRequestsRelations = relations(pullRequests, ({one, many}) => ({
	prImpactAnalyses: many(prImpactAnalyses),
	scripts: many(scripts),
	prChangeSet: one(prChangeSets, {
		fields: [pullRequests.changeSetId],
		references: [prChangeSets.id]
	}),
	project: one(projects, {
		fields: [pullRequests.projectId],
		references: [projects.id]
	}),
	healEvents: many(healEvents),
}));

export const workspaceNotionConnectionsRelations = relations(workspaceNotionConnections, ({one}) => ({
	user: one(users, {
		fields: [workspaceNotionConnections.connectedBy],
		references: [users.id]
	}),
	workspace: one(workspaces, {
		fields: [workspaceNotionConnections.workspaceId],
		references: [workspaces.id]
	}),
}));

export const bugAttachmentsRelations = relations(bugAttachments, ({one}) => ({
	bug: one(bugs, {
		fields: [bugAttachments.bugId],
		references: [bugs.id]
	}),
	user: one(users, {
		fields: [bugAttachments.uploadedBy],
		references: [users.id]
	}),
}));

export const visualSchedulesRelations = relations(visualSchedules, ({one}) => ({
	project: one(projects, {
		fields: [visualSchedules.projectId],
		references: [projects.id]
	}),
	user: one(users, {
		fields: [visualSchedules.updatedBy],
		references: [users.id]
	}),
}));

export const oauthGrantsRelations = relations(oauthGrants, ({one}) => ({
	apiToken: one(apiTokens, {
		fields: [oauthGrants.apiTokenId],
		references: [apiTokens.id]
	}),
	oauthClient: one(oauthClients, {
		fields: [oauthGrants.clientId],
		references: [oauthClients.id]
	}),
}));

export const oauthClientsRelations = relations(oauthClients, ({many}) => ({
	oauthGrants: many(oauthGrants),
	oauthCodes: many(oauthCodes),
}));

export const projectTemplatesRelations = relations(projectTemplates, ({one}) => ({
	project: one(projects, {
		fields: [projectTemplates.projectId],
		references: [projects.id]
	}),
}));

export const projectEnvironmentsRelations = relations(projectEnvironments, ({one}) => ({
	project: one(projects, {
		fields: [projectEnvironments.projectId],
		references: [projects.id]
	}),
}));

export const issueIntegrationsRelations = relations(issueIntegrations, ({one}) => ({
	project: one(projects, {
		fields: [issueIntegrations.projectId],
		references: [projects.id]
	}),
}));

export const failureClustersRelations = relations(failureClusters, ({one, many}) => ({
	bugs: many(bugs),
	aiJob: one(aiJobs, {
		fields: [failureClusters.aiJobId],
		references: [aiJobs.id]
	}),
	user_assigneeId: one(users, {
		fields: [failureClusters.assigneeId],
		references: [users.id],
		relationName: "failureClusters_assigneeId_users_id"
	}),
	project: one(projects, {
		fields: [failureClusters.projectId],
		references: [projects.id]
	}),
	user_resolvedBy: one(users, {
		fields: [failureClusters.resolvedBy],
		references: [users.id],
		relationName: "failureClusters_resolvedBy_users_id"
	}),
	failureOccurrences: many(failureOccurrences),
}));

export const assistantMessagesRelations = relations(assistantMessages, ({one, many}) => ({
	aiJob: one(aiJobs, {
		fields: [assistantMessages.aiJobId],
		references: [aiJobs.id]
	}),
	user: one(users, {
		fields: [assistantMessages.authorId],
		references: [users.id]
	}),
	assistantConversation: one(assistantConversations, {
		fields: [assistantMessages.conversationId],
		references: [assistantConversations.id]
	}),
	assistantActions: many(assistantActions),
}));

export const assistantConversationsRelations = relations(assistantConversations, ({one, many}) => ({
	assistantMessages: many(assistantMessages),
	assistantActions: many(assistantActions),
	user_supportAdminId: one(users, {
		fields: [assistantConversations.supportAdminId],
		references: [users.id],
		relationName: "assistantConversations_supportAdminId_users_id"
	}),
	user_userId: one(users, {
		fields: [assistantConversations.userId],
		references: [users.id],
		relationName: "assistantConversations_userId_users_id"
	}),
	workspace: one(workspaces, {
		fields: [assistantConversations.workspaceId],
		references: [workspaces.id]
	}),
	assistantLearnedAnswers: many(assistantLearnedAnswers),
}));

export const healingPoliciesRelations = relations(healingPolicies, ({one}) => ({
	project: one(projects, {
		fields: [healingPolicies.projectId],
		references: [projects.id]
	}),
	user: one(users, {
		fields: [healingPolicies.updatedBy],
		references: [users.id]
	}),
}));

export const scriptsRelations = relations(scripts, ({one, many}) => ({
	aiJob: one(aiJobs, {
		fields: [scripts.aiJobId],
		references: [aiJobs.id]
	}),
	user_approvedBy: one(users, {
		fields: [scripts.approvedBy],
		references: [users.id],
		relationName: "scripts_approvedBy_users_id"
	}),
	user_authorId: one(users, {
		fields: [scripts.authorId],
		references: [users.id],
		relationName: "scripts_authorId_users_id"
	}),
	testRun: one(testRuns, {
		fields: [scripts.lastRunId],
		references: [testRuns.id]
	}),
	project: one(projects, {
		fields: [scripts.projectId],
		references: [projects.id]
	}),
	pullRequest: one(pullRequests, {
		fields: [scripts.pullRequestId],
		references: [pullRequests.id]
	}),
	healEvents: many(healEvents),
	scriptTestCases: many(scriptTestCases),
}));

export const prProposedTestsRelations = relations(prProposedTests, ({one}) => ({
	prImpactAnalysis: one(prImpactAnalyses, {
		fields: [prProposedTests.analysisId],
		references: [prImpactAnalyses.id]
	}),
	testCase: one(testCases, {
		fields: [prProposedTests.testCaseId],
		references: [testCases.id]
	}),
}));

export const prChangeSetsRelations = relations(prChangeSets, ({one, many}) => ({
	pullRequests: many(pullRequests),
	project: one(projects, {
		fields: [prChangeSets.projectId],
		references: [projects.id]
	}),
}));

export const testCaseRevisionsRelations = relations(testCaseRevisions, ({one}) => ({
	user: one(users, {
		fields: [testCaseRevisions.changedBy],
		references: [users.id]
	}),
	testCase: one(testCases, {
		fields: [testCaseRevisions.testCaseId],
		references: [testCases.id]
	}),
}));

export const healEventsRelations = relations(healEvents, ({one, many}) => ({
	aiJob: one(aiJobs, {
		fields: [healEvents.aiJobId],
		references: [aiJobs.id]
	}),
	resultAttachment: one(resultAttachments, {
		fields: [healEvents.domSnapshotId],
		references: [resultAttachments.id]
	}),
	project: one(projects, {
		fields: [healEvents.projectId],
		references: [projects.id]
	}),
	pullRequest: one(pullRequests, {
		fields: [healEvents.pullRequestId],
		references: [pullRequests.id]
	}),
	testResult: one(testResults, {
		fields: [healEvents.resultId],
		references: [testResults.id]
	}),
	user: one(users, {
		fields: [healEvents.reviewedBy],
		references: [users.id]
	}),
	script: one(scripts, {
		fields: [healEvents.scriptId],
		references: [scripts.id]
	}),
	testCase: one(testCases, {
		fields: [healEvents.testCaseId],
		references: [testCases.id]
	}),
	testRun: one(testRuns, {
		fields: [healEvents.verifiedRunId],
		references: [testRuns.id]
	}),
	healCandidates: many(healCandidates),
}));

export const healCandidatesRelations = relations(healCandidates, ({one}) => ({
	healEvent: one(healEvents, {
		fields: [healCandidates.healEventId],
		references: [healEvents.id]
	}),
}));

export const prWebhooksRelations = relations(prWebhooks, ({one}) => ({
	user: one(users, {
		fields: [prWebhooks.createdBy],
		references: [users.id]
	}),
	project: one(projects, {
		fields: [prWebhooks.projectId],
		references: [projects.id]
	}),
}));

export const billingOrdersRelations = relations(billingOrders, ({one}) => ({
	user: one(users, {
		fields: [billingOrders.createdBy],
		references: [users.id]
	}),
	workspace: one(workspaces, {
		fields: [billingOrders.workspaceId],
		references: [workspaces.id]
	}),
}));

export const visualBaselinesRelations = relations(visualBaselines, ({one, many}) => ({
	user: one(users, {
		fields: [visualBaselines.approvedBy],
		references: [users.id]
	}),
	project: one(projects, {
		fields: [visualBaselines.projectId],
		references: [projects.id]
	}),
	visualSnapshots: many(visualSnapshots),
}));

export const explorerStepsRelations = relations(explorerSteps, ({one, many}) => ({
	explorerSession: one(explorerSessions, {
		fields: [explorerSteps.sessionId],
		references: [explorerSessions.id]
	}),
	explorerFindings: many(explorerFindings),
}));

export const explorerSessionsRelations = relations(explorerSessions, ({one, many}) => ({
	explorerSteps: many(explorerSteps),
	aiJob: one(aiJobs, {
		fields: [explorerSessions.aiJobId],
		references: [aiJobs.id]
	}),
	project: one(projects, {
		fields: [explorerSessions.projectId],
		references: [projects.id]
	}),
	user: one(users, {
		fields: [explorerSessions.startedBy],
		references: [users.id]
	}),
	explorerFindings: many(explorerFindings),
	explorerCases: many(explorerCases),
}));

export const visualDiffRegionsRelations = relations(visualDiffRegions, ({one}) => ({
	visualSnapshot: one(visualSnapshots, {
		fields: [visualDiffRegions.snapshotId],
		references: [visualSnapshots.id]
	}),
}));

export const visualSnapshotsRelations = relations(visualSnapshots, ({one, many}) => ({
	bugs: many(bugs),
	aiJob: one(aiJobs, {
		fields: [visualSnapshots.aiJobId],
		references: [aiJobs.id]
	}),
	visualBaseline: one(visualBaselines, {
		fields: [visualSnapshots.baselineId],
		references: [visualBaselines.id]
	}),
	visualCheck: one(visualChecks, {
		fields: [visualSnapshots.checkId],
		references: [visualChecks.id]
	}),
	project: one(projects, {
		fields: [visualSnapshots.projectId],
		references: [projects.id]
	}),
	testResult: one(testResults, {
		fields: [visualSnapshots.resultId],
		references: [testResults.id]
	}),
	user: one(users, {
		fields: [visualSnapshots.reviewedBy],
		references: [users.id]
	}),
	testRun: one(testRuns, {
		fields: [visualSnapshots.runId],
		references: [testRuns.id]
	}),
	visualDiffRegions: many(visualDiffRegions),
}));

export const visualMasksRelations = relations(visualMasks, ({one}) => ({
	user: one(users, {
		fields: [visualMasks.createdBy],
		references: [users.id]
	}),
	project: one(projects, {
		fields: [visualMasks.projectId],
		references: [projects.id]
	}),
}));

export const visualChecksRelations = relations(visualChecks, ({one, many}) => ({
	visualSnapshots: many(visualSnapshots),
	project: one(projects, {
		fields: [visualChecks.projectId],
		references: [projects.id]
	}),
	user: one(users, {
		fields: [visualChecks.triggeredBy],
		references: [users.id]
	}),
}));

export const explorerFindingsRelations = relations(explorerFindings, ({one}) => ({
	bug: one(bugs, {
		fields: [explorerFindings.bugId],
		references: [bugs.id]
	}),
	explorerSession: one(explorerSessions, {
		fields: [explorerFindings.sessionId],
		references: [explorerSessions.id]
	}),
	explorerStep: one(explorerSteps, {
		fields: [explorerFindings.stepId],
		references: [explorerSteps.id]
	}),
}));

export const visualSiteLoginRelations = relations(visualSiteLogin, ({one}) => ({
	project: one(projects, {
		fields: [visualSiteLogin.projectId],
		references: [projects.id]
	}),
	user: one(users, {
		fields: [visualSiteLogin.updatedBy],
		references: [users.id]
	}),
}));

export const visualTargetsRelations = relations(visualTargets, ({one}) => ({
	project: one(projects, {
		fields: [visualTargets.projectId],
		references: [projects.id]
	}),
}));

export const explorerCasesRelations = relations(explorerCases, ({one}) => ({
	explorerSession: one(explorerSessions, {
		fields: [explorerCases.sessionId],
		references: [explorerSessions.id]
	}),
	testCase: one(testCases, {
		fields: [explorerCases.testCaseId],
		references: [testCases.id]
	}),
}));

export const oauthCodesRelations = relations(oauthCodes, ({one}) => ({
	oauthClient: one(oauthClients, {
		fields: [oauthCodes.clientId],
		references: [oauthClients.id]
	}),
	user: one(users, {
		fields: [oauthCodes.userId],
		references: [users.id]
	}),
	workspace: one(workspaces, {
		fields: [oauthCodes.workspaceId],
		references: [workspaces.id]
	}),
}));

export const testCaseVersionsRelations = relations(testCaseVersions, ({one}) => ({
	user: one(users, {
		fields: [testCaseVersions.changedBy],
		references: [users.id]
	}),
	project: one(projects, {
		fields: [testCaseVersions.projectId],
		references: [projects.id]
	}),
	testCase: one(testCases, {
		fields: [testCaseVersions.testCaseId],
		references: [testCases.id]
	}),
}));

export const projectServicesRelations = relations(projectServices, ({one, many}) => ({
	user: one(users, {
		fields: [projectServices.createdBy],
		references: [users.id]
	}),
	project: one(projects, {
		fields: [projectServices.projectId],
		references: [projects.id]
	}),
	serviceDependencies_fromServiceId: many(serviceDependencies, {
		relationName: "serviceDependencies_fromServiceId_projectServices_id"
	}),
	serviceDependencies_toServiceId: many(serviceDependencies, {
		relationName: "serviceDependencies_toServiceId_projectServices_id"
	}),
}));

export const serviceDependenciesRelations = relations(serviceDependencies, ({one}) => ({
	user: one(users, {
		fields: [serviceDependencies.createdBy],
		references: [users.id]
	}),
	projectService_fromServiceId: one(projectServices, {
		fields: [serviceDependencies.fromServiceId],
		references: [projectServices.id],
		relationName: "serviceDependencies_fromServiceId_projectServices_id"
	}),
	project: one(projects, {
		fields: [serviceDependencies.projectId],
		references: [projects.id]
	}),
	projectService_toServiceId: one(projectServices, {
		fields: [serviceDependencies.toServiceId],
		references: [projectServices.id],
		relationName: "serviceDependencies_toServiceId_projectServices_id"
	}),
}));

export const projectCiConnectionsRelations = relations(projectCiConnections, ({one}) => ({
	user: one(users, {
		fields: [projectCiConnections.connectedBy],
		references: [users.id]
	}),
	project: one(projects, {
		fields: [projectCiConnections.projectId],
		references: [projects.id]
	}),
}));

export const assistantActionsRelations = relations(assistantActions, ({one}) => ({
	assistantConversation: one(assistantConversations, {
		fields: [assistantActions.conversationId],
		references: [assistantConversations.id]
	}),
	assistantMessage: one(assistantMessages, {
		fields: [assistantActions.messageId],
		references: [assistantMessages.id]
	}),
	user: one(users, {
		fields: [assistantActions.userId],
		references: [users.id]
	}),
	workspace: one(workspaces, {
		fields: [assistantActions.workspaceId],
		references: [workspaces.id]
	}),
}));

export const prImpactSettingsRelations = relations(prImpactSettings, ({one}) => ({
	project: one(projects, {
		fields: [prImpactSettings.projectId],
		references: [projects.id]
	}),
	user: one(users, {
		fields: [prImpactSettings.updatedBy],
		references: [users.id]
	}),
}));

export const adminActionsRelations = relations(adminActions, ({one}) => ({
	user: one(users, {
		fields: [adminActions.adminId],
		references: [users.id]
	}),
}));

export const assistantLearnedAnswersRelations = relations(assistantLearnedAnswers, ({one}) => ({
	assistantConversation: one(assistantConversations, {
		fields: [assistantLearnedAnswers.conversationId],
		references: [assistantConversations.id]
	}),
	user: one(users, {
		fields: [assistantLearnedAnswers.createdBy],
		references: [users.id]
	}),
}));

export const sessionsRelations = relations(sessions, ({one}) => ({
	user_impersonatedBy: one(users, {
		fields: [sessions.impersonatedBy],
		references: [users.id],
		relationName: "sessions_impersonatedBy_users_id"
	}),
	user_userId: one(users, {
		fields: [sessions.userId],
		references: [users.id],
		relationName: "sessions_userId_users_id"
	}),
}));

export const testCaseTagsRelations = relations(testCaseTags, ({one}) => ({
	tag: one(tags, {
		fields: [testCaseTags.tagId],
		references: [tags.id]
	}),
	testCase: one(testCases, {
		fields: [testCaseTags.testCaseId],
		references: [testCases.id]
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

export const failureOccurrencesRelations = relations(failureOccurrences, ({one}) => ({
	failureCluster: one(failureClusters, {
		fields: [failureOccurrences.clusterId],
		references: [failureClusters.id]
	}),
	testResult: one(testResults, {
		fields: [failureOccurrences.resultId],
		references: [testResults.id]
	}),
}));

export const scriptTestCasesRelations = relations(scriptTestCases, ({one}) => ({
	script: one(scripts, {
		fields: [scriptTestCases.scriptId],
		references: [scripts.id]
	}),
	testCase: one(testCases, {
		fields: [scriptTestCases.testCaseId],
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
	project: one(projects, {
		fields: [projectStars.projectId],
		references: [projects.id]
	}),
	user: one(users, {
		fields: [projectStars.userId],
		references: [users.id]
	}),
}));

export const caseSourceFilesRelations = relations(caseSourceFiles, ({one}) => ({
	testCase: one(testCases, {
		fields: [caseSourceFiles.testCaseId],
		references: [testCases.id]
	}),
}));

export const workspaceMembersRelations = relations(workspaceMembers, ({one, many}) => ({
	user: one(users, {
		fields: [workspaceMembers.userId],
		references: [users.id]
	}),
	workspace: one(workspaces, {
		fields: [workspaceMembers.workspaceId],
		references: [workspaces.id]
	}),
	projectMembers: many(projectMembers),
}));

export const notificationOnceRelations = relations(notificationOnce, ({one}) => ({
	workspace: one(workspaces, {
		fields: [notificationOnce.workspaceId],
		references: [workspaces.id]
	}),
}));

export const notificationPreferencesRelations = relations(notificationPreferences, ({one}) => ({
	user: one(users, {
		fields: [notificationPreferences.userId],
		references: [users.id]
	}),
	workspace: one(workspaces, {
		fields: [notificationPreferences.workspaceId],
		references: [workspaces.id]
	}),
}));

export const prImpactedTestsRelations = relations(prImpactedTests, ({one}) => ({
	prImpactAnalysis: one(prImpactAnalyses, {
		fields: [prImpactedTests.analysisId],
		references: [prImpactAnalyses.id]
	}),
	testCase: one(testCases, {
		fields: [prImpactedTests.testCaseId],
		references: [testCases.id]
	}),
}));

export const prChangedFilesRelations = relations(prChangedFiles, ({one}) => ({
	prImpactAnalysis: one(prImpactAnalyses, {
		fields: [prChangedFiles.analysisId],
		references: [prImpactAnalyses.id]
	}),
}));

export const projectMembersRelations = relations(projectMembers, ({one}) => ({
	project: one(projects, {
		fields: [projectMembers.projectId],
		references: [projects.id]
	}),
	workspaceMember: one(workspaceMembers, {
		fields: [projectMembers.workspaceId],
		references: [workspaceMembers.workspaceId]
	}),
}));

export const testSchedulesRelations = relations(testSchedules, ({one}) => ({
	user_createdBy: one(users, {
		fields: [testSchedules.createdBy],
		references: [users.id],
		relationName: "testSchedules_createdBy_users_id"
	}),
	testRun: one(testRuns, {
		fields: [testSchedules.lastRunId],
		references: [testRuns.id]
	}),
	project: one(projects, {
		fields: [testSchedules.projectId],
		references: [projects.id]
	}),
	user_updatedBy: one(users, {
		fields: [testSchedules.updatedBy],
		references: [users.id],
		relationName: "testSchedules_updatedBy_users_id"
	}),
}));

export const testReportsRelations = relations(testReports, ({one}) => ({
	project: one(projects, {
		fields: [testReports.projectId],
		references: [projects.id]
	}),
	user: one(users, {
		fields: [testReports.updatedBy],
		references: [users.id]
	}),
}));
