import { pgTable, foreignKey, unique, check, uuid, text, timestamp, integer, bigint, smallint, index, jsonb, numeric, real, uniqueIndex, boolean, primaryKey, pgView, pgEnum } from "drizzle-orm/pg-core"
import { citext } from "./types"
import { sql } from "drizzle-orm"

export const aiJobKind = pgEnum("ai_job_kind", ['requirement_analysis', 'test_generation', 'failure_analysis', 'script_generation', 'locator_healing', 'visual_classification', 'pr_impact', 'explorer', 'assistant'])
export const analysisStatus = pgEnum("analysis_status", ['pending', 'analyzing', 'analyzed', 'failed'])
export const attachmentKind = pgEnum("attachment_kind", ['screenshot', 'trace', 'video', 'log', 'dom_snapshot', 'other'])
export const caseFormat = pgEnum("case_format", ['steps', 'markdown', 'gherkin'])
export const caseStatus = pgEnum("case_status", ['draft', 'in_review', 'active', 'deprecated'])
export const documentFormat = pgEnum("document_format", ['pdf', 'docx', 'txt', 'md', 'notion'])
export const environment = pgEnum("environment", ['production', 'staging', 'uat', 'development'])
export const genStatus = pgEnum("gen_status", ['new', 'accepted', 'rejected'])
export const jobStatus = pgEnum("job_status", ['queued', 'running', 'succeeded', 'failed', 'cancelled'])
export const memberRole = pgEnum("member_role", ['owner', 'admin', 'member', 'viewer'])
export const priority = pgEnum("priority", ['critical', 'high', 'medium', 'low'])
export const requirementSource = pgEnum("requirement_source", ['upload', 'notion'])
export const runKind = pgEnum("run_kind", ['manual', 'automated'])
export const runStatus = pgEnum("run_status", ['queued', 'running', 'passed', 'failed', 'cancelled'])
export const runTrigger = pgEnum("run_trigger", ['manual', 'ci', 'schedule', 'api'])
export const scenarioKind = pgEnum("scenario_kind", ['positive', 'negative', 'boundary', 'security'])
export const testResult = pgEnum("test_result", ['passed', 'failed', 'flaky', 'skipped', 'not_run', 'blocked', 'retest'])
export const testType = pgEnum("test_type", ['functional', 'regression', 'smoke', 'api', 'ui', 'e2e', 'performance', 'security'])
export const tokenPurpose = pgEnum("token_purpose", ['email_verify', 'password_reset', 'magic_link'])
export const workspacePlan = pgEnum("workspace_plan", ['free', 'team', 'business', 'enterprise'])


export const workspaces = pgTable("workspaces", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	slug: citext("slug").notNull(),
	name: text().notNull(),
	plan: workspacePlan().default('free').notNull(),
	color: text(),
	ssoDomain: citext("sso_domain"),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	logoKey: text("logo_key"),
}, (table) => [
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "workspaces_created_by_fkey"
		}).onDelete("set null"),
	unique("workspaces_slug_key").on(table.slug),
	unique("workspaces_sso_domain_key").on(table.ssoDomain),
	check("workspaces_logo_key_check", sql`(logo_key IS NULL) OR (length(logo_key) <= 300)`),
]);

export const requirements = pgTable("requirements", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	number: integer().notNull(),
	title: text().notNull(),
	module: text(),
	source: requirementSource().default('upload').notNull(),
	format: documentFormat().notNull(),
	fileName: text("file_name"),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	fileSizeBytes: bigint("file_size_bytes", { mode: "number" }),
	storageKey: text("storage_key"),
	contentText: text("content_text"),
	status: analysisStatus().default('pending').notNull(),
	progress: smallint(),
	summary: text(),
	risks: text().array().default([]).notNull(),
	error: text(),
	uploadedBy: uuid("uploaded_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "requirements_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.uploadedBy],
			foreignColumns: [users.id],
			name: "requirements_uploaded_by_fkey"
		}).onDelete("set null"),
	unique("requirements_project_id_number_key").on(table.number, table.projectId),
	check("requirements_progress_check", sql`(progress >= 0) AND (progress <= 100)`),
]);

export const acceptanceCriteria = pgTable("acceptance_criteria", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	requirementId: uuid("requirement_id").notNull(),
	code: text().notNull(),
	position: integer().notNull(),
	text: text().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.requirementId],
			foreignColumns: [requirements.id],
			name: "acceptance_criteria_requirement_id_fkey"
		}).onDelete("cascade"),
	unique("acceptance_criteria_requirement_id_code_key").on(table.code, table.requirementId),
]);

export const users = pgTable("users", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	email: citext("email").notNull(),
	name: text().notNull(),
	avatarUrl: text("avatar_url"),
	color: text(),
	passwordHash: text("password_hash"),
	emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true, mode: 'string' }),
	locale: text().default('en').notNull(),
	theme: text().default('system').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	timezone: text(),
}, (table) => [
	unique("users_email_key").on(table.email),
	check("users_timezone_check", sql`(timezone IS NULL) OR ((length(timezone) >= 1) AND (length(timezone) <= 64))`),
]);

export const aiJobs = pgTable("ai_jobs", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	workspaceId: uuid("workspace_id").notNull(),
	projectId: uuid("project_id"),
	kind: aiJobKind().notNull(),
	status: jobStatus().default('queued').notNull(),
	model: text(),
	input: jsonb().default({}).notNull(),
	output: jsonb(),
	inputTokens: integer("input_tokens").default(0).notNull(),
	outputTokens: integer("output_tokens").default(0).notNull(),
	costUsd: numeric("cost_usd", { precision: 10, scale:  4 }).default('0').notNull(),
	error: text(),
	requestedBy: uuid("requested_by"),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("ai_jobs_active_idx").using("btree", table.status.asc().nullsLast().op("enum_ops")).where(sql`(status = ANY (ARRAY['queued'::job_status, 'running'::job_status]))`),
	index("ai_jobs_workspace_month_idx").using("btree", table.workspaceId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "ai_jobs_workspace_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "ai_jobs_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.requestedBy],
			foreignColumns: [users.id],
			name: "ai_jobs_requested_by_fkey"
		}).onDelete("set null"),
]);

export const testCaseRevisions = pgTable("test_case_revisions", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	testCaseId: uuid("test_case_id").notNull(),
	version: integer().notNull(),
	snapshot: jsonb().notNull(),
	changedFields: text("changed_fields").array().default([]).notNull(),
	changedBy: uuid("changed_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "test_case_revisions_test_case_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.changedBy],
			foreignColumns: [users.id],
			name: "test_case_revisions_changed_by_fkey"
		}).onDelete("set null"),
	unique("test_case_revisions_test_case_id_version_key").on(table.testCaseId, table.version),
]);

export const generatedScenarios = pgTable("generated_scenarios", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	aiJobId: uuid("ai_job_id").notNull(),
	requirementId: uuid("requirement_id"),
	code: text().notNull(),
	title: text().notNull(),
	description: text().default('').notNull(),
	kind: scenarioKind().notNull(),
	criteriaCodes: text("criteria_codes").array().default([]).notNull(),
}, (table) => [
	index("generated_scenarios_job_idx").using("btree", table.aiJobId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.aiJobId],
			foreignColumns: [aiJobs.id],
			name: "generated_scenarios_ai_job_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.requirementId],
			foreignColumns: [requirements.id],
			name: "generated_scenarios_requirement_id_fkey"
		}).onDelete("set null"),
]);

export const generatedCases = pgTable("generated_cases", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	scenarioId: uuid("scenario_id").notNull(),
	title: text().notNull(),
	priority: priority().notNull(),
	type: testType().notNull(),
	status: genStatus().default('new').notNull(),
	confidence: real().notNull(),
	criteriaCodes: text("criteria_codes").array().default([]).notNull(),
	preconditions: text().default('').notNull(),
	steps: jsonb().default([]).notNull(),
	testData: text("test_data"),
	acceptedTestCaseId: uuid("accepted_test_case_id"),
	reviewedBy: uuid("reviewed_by"),
	reviewedAt: timestamp("reviewed_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("generated_cases_scenario_idx").using("btree", table.scenarioId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.scenarioId],
			foreignColumns: [generatedScenarios.id],
			name: "generated_cases_scenario_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.acceptedTestCaseId],
			foreignColumns: [testCases.id],
			name: "generated_cases_accepted_test_case_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.reviewedBy],
			foreignColumns: [users.id],
			name: "generated_cases_reviewed_by_fkey"
		}).onDelete("set null"),
	check("generated_cases_confidence_check", sql`(confidence >= (0)::double precision) AND (confidence <= (1)::double precision)`),
]);

export const sessions = pgTable("sessions", {
	sessionToken: text("session_token").primaryKey().notNull(),
	userId: uuid("user_id").notNull(),
	expires: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
}, (table) => [
	index("sessions_user_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "sessions_user_id_fkey"
		}).onDelete("cascade"),
]);

export const accounts = pgTable("accounts", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	userId: uuid("user_id").notNull(),
	type: text().notNull(),
	provider: text().notNull(),
	providerAccountId: text("provider_account_id").notNull(),
	refreshToken: text("refresh_token"),
	accessToken: text("access_token"),
	expiresAt: integer("expires_at"),
	tokenType: text("token_type"),
	scope: text(),
	idToken: text("id_token"),
	sessionState: text("session_state"),
}, (table) => [
	index("accounts_user_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "accounts_user_id_fkey"
		}).onDelete("cascade"),
	unique("accounts_provider_provider_account_id_key").on(table.provider, table.providerAccountId),
]);

export const workspaceInvitations = pgTable("workspace_invitations", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	workspaceId: uuid("workspace_id").notNull(),
	email: citext("email").notNull(),
	role: memberRole().default('member').notNull(),
	tokenHash: text("token_hash").notNull(),
	invitedBy: uuid("invited_by"),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	acceptedAt: timestamp("accepted_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("workspace_invitations_open_uq").using("btree", table.workspaceId.asc().nullsLast().op("uuid_ops"), table.email.asc().nullsLast().op("uuid_ops")).where(sql`(accepted_at IS NULL)`),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "workspace_invitations_workspace_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.invitedBy],
			foreignColumns: [users.id],
			name: "workspace_invitations_invited_by_fkey"
		}).onDelete("set null"),
	unique("workspace_invitations_token_hash_key").on(table.tokenHash),
]);

export const projects = pgTable("projects", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	workspaceId: uuid("workspace_id").notNull(),
	key: citext("key").notNull(),
	name: text().notNull(),
	description: text().default('').notNull(),
	defaultEnvironment: environment("default_environment").default('staging').notNull(),
	appUrl: text("app_url"),
	stack: text().array().default([]).notNull(),
	color: text(),
	ownerId: uuid("owner_id"),
	archivedAt: timestamp("archived_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "projects_workspace_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.ownerId],
			foreignColumns: [users.id],
			name: "projects_owner_id_fkey"
		}).onDelete("set null"),
	unique("projects_workspace_id_key_key").on(table.key, table.workspaceId),
	check("projects_key_check", sql`key ~ '^[A-Za-z][A-Za-z0-9]{1,9}$'::citext`),
]);

export const testCases = pgTable("test_cases", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	suiteId: uuid("suite_id"),
	number: integer().notNull(),
	title: text().notNull(),
	module: text(),
	priority: priority().default('medium').notNull(),
	type: testType().default('functional').notNull(),
	status: caseStatus().default('draft').notNull(),
	format: caseFormat().default('steps').notNull(),
	preconditions: text().default('').notNull(),
	body: text(),
	automated: boolean().default(false).notNull(),
	ownerId: uuid("owner_id"),
	lastResult: testResult("last_result").default('not_run').notNull(),
	lastRunAt: timestamp("last_run_at", { withTimezone: true, mode: 'string' }),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	deletedAt: timestamp("deleted_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("test_cases_filter_idx").using("btree", table.projectId.asc().nullsLast().op("uuid_ops"), table.status.asc().nullsLast().op("enum_ops"), table.priority.asc().nullsLast().op("enum_ops"), table.type.asc().nullsLast().op("enum_ops")).where(sql`(deleted_at IS NULL)`),
	index("test_cases_suite_idx").using("btree", table.suiteId.asc().nullsLast().op("uuid_ops")).where(sql`(deleted_at IS NULL)`),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "test_cases_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.suiteId],
			foreignColumns: [suites.id],
			name: "test_cases_suite_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.ownerId],
			foreignColumns: [users.id],
			name: "test_cases_owner_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "test_cases_created_by_fkey"
		}).onDelete("set null"),
	unique("test_cases_project_id_number_key").on(table.number, table.projectId),
]);

export const apiTokens = pgTable("api_tokens", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	workspaceId: uuid("workspace_id").notNull(),
	projectId: uuid("project_id"),
	name: text().notNull(),
	prefix: text().notNull(),
	tokenHash: text("token_hash").notNull(),
	scopes: text().array().default(["results:write"]).notNull(),
	createdBy: uuid("created_by"),
	lastUsedAt: timestamp("last_used_at", { withTimezone: true, mode: 'string' }),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }),
	revokedAt: timestamp("revoked_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("api_tokens_workspace_idx").using("btree", table.workspaceId.asc().nullsLast().op("uuid_ops")).where(sql`(revoked_at IS NULL)`),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "api_tokens_workspace_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "api_tokens_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "api_tokens_created_by_fkey"
		}).onDelete("set null"),
	unique("api_tokens_token_hash_key").on(table.tokenHash),
]);

export const testRuns = pgTable("test_runs", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	number: integer().notNull(),
	kind: runKind().default('automated').notNull(),
	name: text().notNull(),
	description: text().default('').notNull(),
	status: runStatus().default('queued').notNull(),
	trigger: runTrigger().default('ci').notNull(),
	environment: environment().notNull(),
	build: text(),
	branch: text(),
	commitSha: text("commit_sha"),
	ciProvider: text("ci_provider"),
	ciUrl: text("ci_url"),
	browsers: text().array().default([]).notNull(),
	triggeredBy: uuid("triggered_by"),
	apiTokenId: uuid("api_token_id"),
	rerunOfId: uuid("rerun_of_id"),
	total: integer().default(0).notNull(),
	passed: integer().default(0).notNull(),
	failed: integer().default(0).notNull(),
	skipped: integer().default(0).notNull(),
	flaky: integer().default(0).notNull(),
	blocked: integer().default(0).notNull(),
	retest: integer().default(0).notNull(),
	untested: integer().default(0).notNull(),
	progress: smallint(),
	durationMs: integer("duration_ms"),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("test_runs_active_idx").using("btree", table.status.asc().nullsLast().op("enum_ops")).where(sql`(status = ANY (ARRAY['queued'::run_status, 'running'::run_status]))`),
	index("test_runs_project_time_idx").using("btree", table.projectId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	index("test_runs_rerun_idx").using("btree", table.rerunOfId.asc().nullsLast().op("uuid_ops")).where(sql`(rerun_of_id IS NOT NULL)`),
	foreignKey({
			columns: [table.rerunOfId],
			foreignColumns: [table.id],
			name: "test_runs_rerun_of_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "test_runs_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.triggeredBy],
			foreignColumns: [users.id],
			name: "test_runs_triggered_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.apiTokenId],
			foreignColumns: [apiTokens.id],
			name: "test_runs_api_token_id_fkey"
		}).onDelete("set null"),
	unique("test_runs_project_id_number_key").on(table.number, table.projectId),
	check("test_runs_progress_check", sql`(progress >= 0) AND (progress <= 100)`),
]);

export const testResults = pgTable("test_results", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	runId: uuid("run_id").notNull(),
	projectId: uuid("project_id").notNull(),
	testCaseId: uuid("test_case_id"),
	position: integer().default(0).notNull(),
	title: text().notNull(),
	caseCode: text("case_code"),
	suiteName: text("suite_name"),
	priority: priority(),
	preconditions: text().default('').notNull(),
	format: caseFormat(),
	body: text(),
	filePath: text("file_path"),
	line: integer(),
	browser: text(),
	status: testResult().default('not_run').notNull(),
	assigneeId: uuid("assignee_id"),
	actualResult: text("actual_result").default('').notNull(),
	executedBy: uuid("executed_by"),
	executedAt: timestamp("executed_at", { withTimezone: true, mode: 'string' }),
	durationMs: integer("duration_ms").default(0).notNull(),
	retries: smallint().default(0).notNull(),
	errorMessage: text("error_message"),
	stackTrace: text("stack_trace"),
	stdout: text(),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("test_results_assignee_idx").using("btree", table.assigneeId.asc().nullsLast().op("uuid_ops")).where(sql`(assignee_id IS NOT NULL)`),
	index("test_results_case_history_idx").using("btree", table.testCaseId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	index("test_results_run_idx").using("btree", table.runId.asc().nullsLast().op("uuid_ops"), table.position.asc().nullsLast().op("uuid_ops")),
	index("test_results_run_status_idx").using("btree", table.runId.asc().nullsLast().op("enum_ops"), table.status.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.runId],
			foreignColumns: [testRuns.id],
			name: "test_results_run_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "test_results_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "test_results_test_case_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.assigneeId],
			foreignColumns: [users.id],
			name: "test_results_assignee_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.executedBy],
			foreignColumns: [users.id],
			name: "test_results_executed_by_fkey"
		}).onDelete("set null"),
]);

export const resultSteps = pgTable("result_steps", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	resultId: uuid("result_id").notNull(),
	position: integer().notNull(),
	action: text().notNull(),
	data: text(),
	expected: text().default('').notNull(),
	status: testResult().default('not_run').notNull(),
	actual: text().default('').notNull(),
	updatedBy: uuid("updated_by"),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.resultId],
			foreignColumns: [testResults.id],
			name: "result_steps_result_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.updatedBy],
			foreignColumns: [users.id],
			name: "result_steps_updated_by_fkey"
		}).onDelete("set null"),
	unique("result_steps_result_id_position_key").on(table.position, table.resultId),
]);

export const resultAttachments = pgTable("result_attachments", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	resultId: uuid("result_id").notNull(),
	stepId: uuid("step_id"),
	kind: attachmentKind().notNull(),
	name: text().notNull(),
	storageKey: text("storage_key").notNull(),
	contentType: text("content_type").notNull(),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
	uploadedBy: uuid("uploaded_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("result_attachments_result_idx").using("btree", table.resultId.asc().nullsLast().op("uuid_ops")),
	index("result_attachments_step_idx").using("btree", table.stepId.asc().nullsLast().op("uuid_ops")).where(sql`(step_id IS NOT NULL)`),
	foreignKey({
			columns: [table.resultId],
			foreignColumns: [testResults.id],
			name: "result_attachments_result_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.stepId],
			foreignColumns: [resultSteps.id],
			name: "result_attachments_step_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.uploadedBy],
			foreignColumns: [users.id],
			name: "result_attachments_uploaded_by_fkey"
		}).onDelete("set null"),
]);

export const resultComments = pgTable("result_comments", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	resultId: uuid("result_id").notNull(),
	authorId: uuid("author_id"),
	body: text().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("result_comments_result_idx").using("btree", table.resultId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	foreignKey({
			columns: [table.resultId],
			foreignColumns: [testResults.id],
			name: "result_comments_result_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.authorId],
			foreignColumns: [users.id],
			name: "result_comments_author_id_fkey"
		}).onDelete("set null"),
]);

export const suites = pgTable("suites", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	parentId: uuid("parent_id"),
	name: text().notNull(),
	description: text().default('').notNull(),
	position: integer().default(0).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("suites_project_parent_idx").using("btree", table.projectId.asc().nullsLast().op("int4_ops"), table.parentId.asc().nullsLast().op("int4_ops"), table.position.asc().nullsLast().op("int4_ops")),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "suites_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.parentId],
			foreignColumns: [table.id],
			name: "suites_parent_id_fkey"
		}).onDelete("cascade"),
]);

export const testSteps = pgTable("test_steps", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	testCaseId: uuid("test_case_id").notNull(),
	position: integer().notNull(),
	action: text().notNull(),
	data: text(),
	expected: text().default('').notNull(),
}, (table) => [
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "test_steps_test_case_id_fkey"
		}).onDelete("cascade"),
	unique("test_steps_test_case_id_position_key").on(table.position, table.testCaseId),
]);

export const tags = pgTable("tags", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	name: citext("name").notNull(),
	color: text(),
}, (table) => [
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "tags_project_id_fkey"
		}).onDelete("cascade"),
	unique("tags_project_id_name_key").on(table.name, table.projectId),
]);

export const testCaseTags = pgTable("test_case_tags", {
	testCaseId: uuid("test_case_id").notNull(),
	tagId: uuid("tag_id").notNull(),
}, (table) => [
	index("test_case_tags_tag_idx").using("btree", table.tagId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "test_case_tags_test_case_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.tagId],
			foreignColumns: [tags.id],
			name: "test_case_tags_tag_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.tagId, table.testCaseId], name: "test_case_tags_pkey"}),
]);

export const requirementTestCases = pgTable("requirement_test_cases", {
	requirementId: uuid("requirement_id").notNull(),
	testCaseId: uuid("test_case_id").notNull(),
}, (table) => [
	index("requirement_test_cases_case_idx").using("btree", table.testCaseId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.requirementId],
			foreignColumns: [requirements.id],
			name: "requirement_test_cases_requirement_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "requirement_test_cases_test_case_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.requirementId, table.testCaseId], name: "requirement_test_cases_pkey"}),
]);

export const criterionTestCases = pgTable("criterion_test_cases", {
	criterionId: uuid("criterion_id").notNull(),
	testCaseId: uuid("test_case_id").notNull(),
}, (table) => [
	index("criterion_test_cases_case_idx").using("btree", table.testCaseId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.criterionId],
			foreignColumns: [acceptanceCriteria.id],
			name: "criterion_test_cases_criterion_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "criterion_test_cases_test_case_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.criterionId, table.testCaseId], name: "criterion_test_cases_pkey"}),
]);

export const projectCounters = pgTable("project_counters", {
	projectId: uuid("project_id").notNull(),
	entity: text().notNull(),
	lastValue: integer("last_value").default(0).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "project_counters_project_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.entity, table.projectId], name: "project_counters_pkey"}),
]);

export const projectStars = pgTable("project_stars", {
	userId: uuid("user_id").notNull(),
	projectId: uuid("project_id").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "project_stars_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "project_stars_project_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.projectId, table.userId], name: "project_stars_pkey"}),
]);

export const workspaceMembers = pgTable("workspace_members", {
	workspaceId: uuid("workspace_id").notNull(),
	userId: uuid("user_id").notNull(),
	role: memberRole().default('member').notNull(),
	title: text(),
	joinedAt: timestamp("joined_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("workspace_members_user_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "workspace_members_workspace_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "workspace_members_user_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.userId, table.workspaceId], name: "workspace_members_pkey"}),
]);

export const verificationTokens = pgTable("verification_tokens", {
	identifier: text().notNull(),
	tokenHash: text("token_hash").notNull(),
	purpose: tokenPurpose().notNull(),
	attempts: smallint().default(0).notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	usedAt: timestamp("used_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	primaryKey({ columns: [table.identifier, table.tokenHash], name: "verification_tokens_pkey"}),
]);
export const requirementCoverage = pgView("requirement_coverage", {	requirementId: uuid("requirement_id"),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	criteria: bigint({ mode: "number" }),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	covered: bigint({ mode: "number" }),
	coverage: numeric(),
}).as(sql`SELECT r.id AS requirement_id, count(ac.id) AS criteria, count(ac.id) FILTER (WHERE (EXISTS ( SELECT 1 FROM criterion_test_cases ctc WHERE ctc.criterion_id = ac.id))) AS covered, CASE WHEN count(ac.id) > 0 THEN round(100.0 * count(ac.id) FILTER (WHERE (EXISTS ( SELECT 1 FROM criterion_test_cases ctc WHERE ctc.criterion_id = ac.id)))::numeric / count(ac.id)::numeric) ELSE NULL::numeric END AS coverage FROM requirements r LEFT JOIN acceptance_criteria ac ON ac.requirement_id = r.id GROUP BY r.id`);

export const aiMonthlySpend = pgView("ai_monthly_spend", {	workspaceId: uuid("workspace_id"),
	month: timestamp({ withTimezone: true, mode: 'string' }),
	costUsd: numeric("cost_usd"),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	inputTokens: bigint("input_tokens", { mode: "number" }),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	outputTokens: bigint("output_tokens", { mode: "number" }),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	jobs: bigint({ mode: "number" }),
}).as(sql`SELECT workspace_id, date_trunc('month'::text, created_at) AS month, sum(cost_usd) AS cost_usd, sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens, count(*) AS jobs FROM ai_jobs GROUP BY workspace_id, (date_trunc('month'::text, created_at))`);

export const projectStats = pgView("project_stats", {	projectId: uuid("project_id"),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	testCases: bigint("test_cases", { mode: "number" }),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	automated: bigint({ mode: "number" }),
	lastRunId: uuid("last_run_id"),
	lastRunStatus: runStatus("last_run_status"),
	lastRunAt: timestamp("last_run_at", { withTimezone: true, mode: 'string' }),
	passRate: numeric("pass_rate"),
}).as(sql`SELECT p.id AS project_id, count(tc.id) FILTER (WHERE tc.deleted_at IS NULL) AS test_cases, count(tc.id) FILTER (WHERE tc.deleted_at IS NULL AND tc.automated) AS automated, lr.id AS last_run_id, lr.status AS last_run_status, lr.created_at AS last_run_at, CASE WHEN lr.total > 0 THEN round(100.0 * lr.passed::numeric / lr.total::numeric, 1) ELSE NULL::numeric END AS pass_rate FROM projects p LEFT JOIN test_cases tc ON tc.project_id = p.id LEFT JOIN LATERAL ( SELECT r.id, r.status, r.created_at, r.total, r.passed FROM test_runs r WHERE r.project_id = p.id AND (r.status = ANY (ARRAY['passed'::run_status, 'failed'::run_status])) ORDER BY r.created_at DESC LIMIT 1) lr ON true GROUP BY p.id, lr.id, lr.status, lr.created_at, lr.total, lr.passed`);