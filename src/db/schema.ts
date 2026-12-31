import { pgTable, index, foreignKey, check, uuid, text, real, jsonb, timestamp, unique, boolean, bigint, integer, smallint, uniqueIndex, numeric, date, bigserial, primaryKey, pgView, pgEnum } from "drizzle-orm/pg-core"
import { citext } from "./types"
import { sql } from "drizzle-orm"

export const actorType = pgEnum("actor_type", ['user', 'api_token', 'mcp', 'system', 'anonymous'])
export const aiJobKind = pgEnum("ai_job_kind", ['requirement_analysis', 'test_generation', 'failure_analysis', 'script_generation', 'locator_healing', 'visual_classification', 'pr_impact', 'explorer', 'assistant'])
export const analysisStatus = pgEnum("analysis_status", ['pending', 'analyzing', 'analyzed', 'failed'])
export const attachmentKind = pgEnum("attachment_kind", ['screenshot', 'trace', 'video', 'log', 'dom_snapshot', 'other'])
export const browserName = pgEnum("browser_name", ['chromium', 'firefox', 'webkit'])
export const bugResolution = pgEnum("bug_resolution", ['fixed', 'duplicate', 'cannot_reproduce', 'wont_fix', 'not_a_bug'])
export const bugStatus = pgEnum("bug_status", ['open', 'in_progress', 'resolved', 'closed', 'rejected'])
export const caseFormat = pgEnum("case_format", ['steps', 'markdown', 'gherkin'])
export const caseStatus = pgEnum("case_status", ['draft', 'in_review', 'active', 'deprecated'])
export const chatRole = pgEnum("chat_role", ['user', 'assistant', 'agent'])
export const checkStatus = pgEnum("check_status", ['pending', 'running', 'passed', 'failed'])
export const classifiedBy = pgEnum("classified_by", ['ai', 'user'])
export const deviceKind = pgEnum("device_kind", ['desktop', 'mobile'])
export const documentFormat = pgEnum("document_format", ['pdf', 'docx', 'txt', 'md', 'notion'])
export const environment = pgEnum("environment", ['production', 'staging', 'uat', 'development'])
export const failureClass = pgEnum("failure_class", ['product_bug', 'test_script_issue', 'environment', 'flaky_timing', 'test_data'])
export const failureStatus = pgEnum("failure_status", ['new', 'investigating', 'resolved', 'ignored'])
export const findingKind = pgEnum("finding_kind", ['bug', 'console_error', 'accessibility', 'ux', 'performance'])
export const genStatus = pgEnum("gen_status", ['new', 'accepted', 'rejected'])
export const healMode = pgEnum("heal_mode", ['off', 'suggest', 'auto_apply'])
export const healStatus = pgEnum("heal_status", ['pending_review', 'auto_applied', 'approved', 'rejected'])
export const impactKind = pgEnum("impact_kind", ['direct', 'indirect'])
export const integrationProvider = pgEnum("integration_provider", ['github', 'gitlab', 'jira', 'slack', 'notion', 'testomatio', 'xray', 'zephyr'])
export const integrationStatus = pgEnum("integration_status", ['connected', 'error', 'disconnected'])
export const jobStatus = pgEnum("job_status", ['queued', 'running', 'succeeded', 'failed', 'cancelled'])
export const mcpPermission = pgEnum("mcp_permission", ['read', 'run', 'write'])
export const memberRole = pgEnum("member_role", ['owner', 'admin', 'member', 'viewer'])
export const notificationChannel = pgEnum("notification_channel", ['in_app', 'email', 'slack'])
export const notificationKind = pgEnum("notification_kind", ['fail', 'pass', 'ai', 'mention', 'info'])
export const prState = pgEnum("pr_state", ['open', 'closed', 'merged'])
export const priority = pgEnum("priority", ['critical', 'high', 'medium', 'low'])
export const proposedTestStatus = pgEnum("proposed_test_status", ['proposed', 'accepted', 'rejected'])
export const regionKind = pgEnum("region_kind", ['regression', 'intentional', 'noise'])
export const requirementSource = pgEnum("requirement_source", ['upload', 'notion'])
export const riskLevel = pgEnum("risk_level", ['low', 'medium', 'high'])
export const runKind = pgEnum("run_kind", ['manual', 'automated'])
export const runStatus = pgEnum("run_status", ['queued', 'running', 'passed', 'failed', 'cancelled'])
export const runTrigger = pgEnum("run_trigger", ['manual', 'ci', 'schedule', 'api'])
export const scenarioKind = pgEnum("scenario_kind", ['positive', 'negative', 'boundary', 'security', 'decision_table', 'equivalence_partitioning', 'state_transition', 'error_guessing'])
export const scriptStatus = pgEnum("script_status", ['ai_generated', 'draft', 'in_review', 'approved'])
export const serviceDependencyKind = pgEnum("service_dependency_kind", ['calls', 'library', 'contract', 'event'])
export const suiteKind = pgEnum("suite_kind", ['folder', 'suite'])
export const testResult = pgEnum("test_result", ['passed', 'failed', 'flaky', 'skipped', 'not_run', 'blocked', 'retest'])
export const testType = pgEnum("test_type", ['functional', 'regression', 'smoke', 'api', 'ui', 'e2e', 'performance', 'security'])
export const tokenPurpose = pgEnum("token_purpose", ['email_verify', 'password_reset', 'magic_link'])
export const visualCheckStatus = pgEnum("visual_check_status", ['running', 'done', 'failed'])
export const visualStatus = pgEnum("visual_status", ['new', 'changed', 'passed', 'approved', 'rejected'])
export const workspacePlan = pgEnum("workspace_plan", ['free', 'team', 'business', 'enterprise'])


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
			columns: [table.acceptedTestCaseId],
			foreignColumns: [testCases.id],
			name: "generated_cases_accepted_test_case_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.reviewedBy],
			foreignColumns: [users.id],
			name: "generated_cases_reviewed_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.scenarioId],
			foreignColumns: [generatedScenarios.id],
			name: "generated_cases_scenario_id_fkey"
		}).onDelete("cascade"),
	check("generated_cases_confidence_check", sql`(confidence >= (0)::double precision) AND (confidence <= (1)::double precision)`),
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
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "api_tokens_created_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "api_tokens_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "api_tokens_workspace_id_fkey"
		}).onDelete("cascade"),
	unique("api_tokens_token_hash_key").on(table.tokenHash),
]);

export const integrations = pgTable("integrations", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	workspaceId: uuid("workspace_id").notNull(),
	provider: integrationProvider().notNull(),
	status: integrationStatus().default('connected').notNull(),
	externalAccount: text("external_account"),
	config: jsonb().default({}).notNull(),
	credentialsEncrypted: text("credentials_encrypted"),
	connectedBy: uuid("connected_by"),
	connectedAt: timestamp("connected_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	lastError: text("last_error"),
}, (table) => [
	foreignKey({
			columns: [table.connectedBy],
			foreignColumns: [users.id],
			name: "integrations_connected_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "integrations_workspace_id_fkey"
		}).onDelete("cascade"),
	unique("integrations_workspace_id_provider_key").on(table.provider, table.workspaceId),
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
	isPlatformAdmin: boolean("is_platform_admin").default(false).notNull(),
	lockedAt: timestamp("locked_at", { withTimezone: true, mode: 'string' }),
	lockedReason: text("locked_reason"),
	mfaSecretEncrypted: text("mfa_secret_encrypted"),
	mfaEnabledAt: timestamp("mfa_enabled_at", { withTimezone: true, mode: 'string' }),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	mfaLastStep: bigint("mfa_last_step", { mode: "number" }),
	mfaRecoveryHashes: text("mfa_recovery_hashes").array().default([]).notNull(),
	lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true, mode: 'string' }),
	lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	unique("users_email_key").on(table.email),
	check("users_timezone_check", sql`(timezone IS NULL) OR ((length(timezone) >= 1) AND (length(timezone) <= 64))`),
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
	testPlanId: uuid("test_plan_id"),
	runGroupId: uuid("run_group_id"),
	quarantined: integer().default(0).notNull(),
	reportUrl: text("report_url"),
}, (table) => [
	index("test_runs_active_idx").using("btree", table.status.asc().nullsLast().op("enum_ops")).where(sql`(status = ANY (ARRAY['queued'::run_status, 'running'::run_status]))`),
	index("test_runs_group_idx").using("btree", table.runGroupId.asc().nullsLast().op("uuid_ops")).where(sql`(run_group_id IS NOT NULL)`),
	index("test_runs_plan_idx").using("btree", table.testPlanId.asc().nullsLast().op("uuid_ops")).where(sql`(test_plan_id IS NOT NULL)`),
	index("test_runs_project_time_idx").using("btree", table.projectId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	index("test_runs_rerun_idx").using("btree", table.rerunOfId.asc().nullsLast().op("uuid_ops")).where(sql`(rerun_of_id IS NOT NULL)`),
	foreignKey({
			columns: [table.apiTokenId],
			foreignColumns: [apiTokens.id],
			name: "test_runs_api_token_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "test_runs_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.rerunOfId],
			foreignColumns: [table.id],
			name: "test_runs_rerun_of_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.runGroupId],
			foreignColumns: [runGroups.id],
			name: "test_runs_run_group_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.testPlanId],
			foreignColumns: [testPlans.id],
			name: "test_runs_test_plan_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.triggeredBy],
			foreignColumns: [users.id],
			name: "test_runs_triggered_by_fkey"
		}).onDelete("set null"),
	unique("test_runs_project_id_number_key").on(table.number, table.projectId),
	check("test_runs_progress_check", sql`(progress >= 0) AND (progress <= 100)`),
	check("test_runs_report_url_check", sql`report_url ~ '^https?://'::text`),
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
	notionPageId: text("notion_page_id"),
	notionUrl: text("notion_url"),
	notionPath: text("notion_path"),
	lastSyncedAt: timestamp("last_synced_at", { withTimezone: true, mode: 'string' }),
	sourceChangedAt: timestamp("source_changed_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	uniqueIndex("requirements_notion_uq").using("btree", table.projectId.asc().nullsLast().op("text_ops"), table.notionPageId.asc().nullsLast().op("uuid_ops")).where(sql`(notion_page_id IS NOT NULL)`),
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
	check("requirements_notion_source_chk", sql`(source <> 'notion'::requirement_source) OR (notion_page_id IS NOT NULL)`),
	check("requirements_progress_check", sql`(progress >= 0) AND (progress <= 100)`),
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
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "ai_jobs_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.requestedBy],
			foreignColumns: [users.id],
			name: "ai_jobs_requested_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "ai_jobs_workspace_id_fkey"
		}).onDelete("cascade"),
]);

export const externalIssues = pgTable("external_issues", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	integrationId: uuid("integration_id"),
	provider: integrationProvider().notNull(),
	externalKey: text("external_key").notNull(),
	url: text().notNull(),
	title: text().notNull(),
	status: text(),
	sourceType: text("source_type").notNull(),
	sourceId: uuid("source_id").notNull(),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("external_issues_source_idx").using("btree", table.sourceType.asc().nullsLast().op("text_ops"), table.sourceId.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "external_issues_created_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.integrationId],
			foreignColumns: [integrations.id],
			name: "external_issues_integration_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "external_issues_project_id_fkey"
		}).onDelete("cascade"),
	unique("external_issues_provider_external_key_key").on(table.externalKey, table.provider),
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

export const mcpServerSettings = pgTable("mcp_server_settings", {
	workspaceId: uuid("workspace_id").primaryKey().notNull(),
	enabled: boolean().default(false).notNull(),
	permission: mcpPermission().default('read').notNull(),
	disabledTools: text("disabled_tools").array().default([]).notNull(),
	updatedBy: uuid("updated_by"),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.updatedBy],
			foreignColumns: [users.id],
			name: "mcp_server_settings_updated_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "mcp_server_settings_workspace_id_fkey"
		}).onDelete("cascade"),
]);

export const notifications = pgTable("notifications", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	userId: uuid("user_id").notNull(),
	workspaceId: uuid("workspace_id").notNull(),
	kind: notificationKind().notNull(),
	title: text().notNull(),
	body: text().default('').notNull(),
	href: text(),
	readAt: timestamp("read_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	projectId: uuid("project_id"),
}, (table) => [
	index("notifications_inbox_idx").using("btree", table.userId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	index("notifications_project_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops"), table.workspaceId.asc().nullsLast().op("uuid_ops"), table.projectId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	index("notifications_unread_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")).where(sql`(read_at IS NULL)`),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "notifications_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "notifications_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "notifications_workspace_id_fkey"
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
			columns: [table.invitedBy],
			foreignColumns: [users.id],
			name: "workspace_invitations_invited_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "workspace_invitations_workspace_id_fkey"
		}).onDelete("cascade"),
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
	avatarKey: text("avatar_key"),
	avatarType: text("avatar_type"),
	customStatuses: jsonb("custom_statuses").default({"failed":["Expected error","Known issue","Dependent defect"],"passed":["Expected behaviour","Management decision","Minor issue"],"skipped":["Blocked","Obsolete","Missing implementation","Unexecuted","Not ready","No time"]}).notNull(),
	failureAutoAi: boolean("failure_auto_ai").default(false).notNull(),
	failureAutoAiBy: uuid("failure_auto_ai_by"),
	failureAutoLimit: smallint("failure_auto_limit").default(10).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.failureAutoAiBy],
			foreignColumns: [users.id],
			name: "projects_failure_auto_ai_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.ownerId],
			foreignColumns: [users.id],
			name: "projects_owner_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "projects_workspace_id_fkey"
		}).onDelete("cascade"),
	unique("projects_workspace_id_key_key").on(table.key, table.workspaceId),
	check("projects_failure_auto_limit_check", sql`(failure_auto_limit >= 1) AND (failure_auto_limit <= 50)`),
	check("projects_key_check", sql`key ~ '^[A-Za-z][A-Za-z0-9]{1,9}$'::citext`),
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
	flakyScore: real("flaky_score"),
	quarantinedAt: timestamp("quarantined_at", { withTimezone: true, mode: 'string' }),
	quarantinedBy: uuid("quarantined_by"),
	externalSource: text("external_source"),
	externalKey: text("external_key"),
	flakyAssigneeId: uuid("flaky_assignee_id"),
	flakyAnalysis: jsonb("flaky_analysis"),
	flakyAnalyzedAt: timestamp("flaky_analyzed_at", { withTimezone: true, mode: 'string' }),
	testomatSuiteId: text("testomat_suite_id"),
}, (table) => [
	uniqueIndex("test_cases_external_uq").using("btree", table.projectId.asc().nullsLast().op("uuid_ops"), table.externalSource.asc().nullsLast().op("uuid_ops"), table.externalKey.asc().nullsLast().op("uuid_ops")).where(sql`(external_source IS NOT NULL)`),
	index("test_cases_filter_idx").using("btree", table.projectId.asc().nullsLast().op("uuid_ops"), table.status.asc().nullsLast().op("uuid_ops"), table.priority.asc().nullsLast().op("uuid_ops"), table.type.asc().nullsLast().op("uuid_ops")).where(sql`(deleted_at IS NULL)`),
	index("test_cases_flaky_assignee_idx").using("btree", table.flakyAssigneeId.asc().nullsLast().op("uuid_ops")).where(sql`(flaky_assignee_id IS NOT NULL)`),
	index("test_cases_quarantined_idx").using("btree", table.projectId.asc().nullsLast().op("uuid_ops")).where(sql`(quarantined_at IS NOT NULL)`),
	index("test_cases_suite_idx").using("btree", table.suiteId.asc().nullsLast().op("uuid_ops")).where(sql`(deleted_at IS NULL)`),
	index("test_cases_testomat_suite_idx").using("btree", table.projectId.asc().nullsLast().op("text_ops"), table.testomatSuiteId.asc().nullsLast().op("text_ops")).where(sql`(testomat_suite_id IS NOT NULL)`),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "test_cases_created_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.flakyAssigneeId],
			foreignColumns: [users.id],
			name: "test_cases_flaky_assignee_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.ownerId],
			foreignColumns: [users.id],
			name: "test_cases_owner_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "test_cases_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.quarantinedBy],
			foreignColumns: [users.id],
			name: "test_cases_quarantined_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.suiteId],
			foreignColumns: [suites.id],
			name: "test_cases_suite_id_fkey"
		}).onDelete("set null"),
	unique("test_cases_project_id_number_key").on(table.number, table.projectId),
	check("test_cases_external_chk", sql`(external_source IS NULL) = (external_key IS NULL)`),
	check("test_cases_flaky_score_check", sql`(flaky_score >= (0)::double precision) AND (flaky_score <= (1)::double precision)`),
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
			columns: [table.authorId],
			foreignColumns: [users.id],
			name: "result_comments_author_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.resultId],
			foreignColumns: [testResults.id],
			name: "result_comments_result_id_fkey"
		}).onDelete("cascade"),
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
	kind: suiteKind().default('suite').notNull(),
	testomatId: text("testomat_id"),
}, (table) => [
	index("suites_project_parent_idx").using("btree", table.projectId.asc().nullsLast().op("int4_ops"), table.parentId.asc().nullsLast().op("int4_ops"), table.position.asc().nullsLast().op("int4_ops")),
	uniqueIndex("suites_testomat_uq").using("btree", table.projectId.asc().nullsLast().op("text_ops"), table.testomatId.asc().nullsLast().op("text_ops")).where(sql`(testomat_id IS NOT NULL)`),
	foreignKey({
			columns: [table.parentId],
			foreignColumns: [table.id],
			name: "suites_parent_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "suites_project_id_fkey"
		}).onDelete("cascade"),
]);

export const workspaceGithubConnections = pgTable("workspace_github_connections", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	workspaceId: uuid("workspace_id").notNull(),
	githubLogin: text("github_login").notNull(),
	avatarUrl: text("avatar_url"),
	tokenEncrypted: text("token_encrypted").notNull(),
	tokenLast4: text("token_last4").notNull(),
	connectedBy: uuid("connected_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.connectedBy],
			foreignColumns: [users.id],
			name: "workspace_github_connections_connected_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "workspace_github_connections_workspace_id_fkey"
		}).onDelete("cascade"),
	unique("workspace_github_connections_workspace_id_key").on(table.workspaceId),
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

export const testSteps = pgTable("test_steps", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	testCaseId: uuid("test_case_id").notNull(),
	position: integer().notNull(),
	action: text().notNull(),
	data: text(),
	expected: text().default('').notNull(),
	sharedStepId: uuid("shared_step_id"),
}, (table) => [
	foreignKey({
			columns: [table.sharedStepId],
			foreignColumns: [sharedSteps.id],
			name: "test_steps_shared_step_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "test_steps_test_case_id_fkey"
		}).onDelete("cascade"),
	unique("test_steps_test_case_id_position_key").on(table.position, table.testCaseId),
]);

export const auditLog = pgTable("audit_log", {
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity({ name: "audit_log_id_seq", startWith: 1, increment: 1, minValue: 1, maxValue: 9223372036854775807, cache: 1 }),
	workspaceId: uuid("workspace_id"),
	actorType: actorType("actor_type").notNull(),
	actorUserId: uuid("actor_user_id"),
	apiTokenId: uuid("api_token_id"),
	action: text().notNull(),
	entityType: text("entity_type"),
	entityId: text("entity_id"),
	metadata: jsonb().default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("audit_log_action_idx").using("btree", table.action.asc().nullsLast().op("text_ops")),
	index("audit_log_actor_time_idx").using("btree", table.actorUserId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	index("audit_log_entity_idx").using("btree", table.entityType.asc().nullsLast().op("text_ops"), table.entityId.asc().nullsLast().op("text_ops")),
	index("audit_log_time_idx").using("btree", table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	index("audit_log_workspace_time_idx").using("btree", table.workspaceId.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	foreignKey({
			columns: [table.actorUserId],
			foreignColumns: [users.id],
			name: "audit_log_actor_user_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.apiTokenId],
			foreignColumns: [apiTokens.id],
			name: "audit_log_api_token_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "audit_log_workspace_id_fkey"
		}).onDelete("set null"),
]);

export const tags = pgTable("tags", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	name: citext("name").notNull(),
	color: text(),
	enabled: boolean().default(true).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "tags_project_id_fkey"
		}).onDelete("cascade"),
	unique("tags_project_id_name_key").on(table.name, table.projectId),
]);

export const bugComments = pgTable("bug_comments", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	bugId: uuid("bug_id").notNull(),
	authorId: uuid("author_id"),
	body: text().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	externalId: text("external_id"),
	externalAuthor: text("external_author"),
}, (table) => [
	index("bug_comments_bug_idx").using("btree", table.bugId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	uniqueIndex("bug_comments_external_uq").using("btree", table.bugId.asc().nullsLast().op("uuid_ops"), table.externalId.asc().nullsLast().op("uuid_ops")).where(sql`(external_id IS NOT NULL)`),
	foreignKey({
			columns: [table.authorId],
			foreignColumns: [users.id],
			name: "bug_comments_author_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.bugId],
			foreignColumns: [bugs.id],
			name: "bug_comments_bug_id_fkey"
		}).onDelete("cascade"),
]);

export const prImpactAnalyses = pgTable("pr_impact_analyses", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	pullRequestId: uuid("pull_request_id").notNull(),
	headSha: text("head_sha").notNull(),
	riskScore: smallint("risk_score").notNull(),
	riskLevel: riskLevel("risk_level").notNull(),
	factors: jsonb().default([]).notNull(),
	areas: jsonb().default([]).notNull(),
	selectedTests: integer("selected_tests").notNull(),
	totalTests: integer("total_tests").notNull(),
	smartDurationMs: integer("smart_duration_ms"),
	fullDurationMs: integer("full_duration_ms"),
	checkStatus: checkStatus("check_status").default('pending').notNull(),
	botCommentId: text("bot_comment_id"),
	aiJobId: uuid("ai_job_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	summary: text(),
	analyzedBy: uuid("analyzed_by"),
	changes: jsonb().default([]).notNull(),
	aiStatus: text("ai_status"),
	aiNote: text("ai_note"),
	services: jsonb().default([]).notNull(),
	diffHash: text("diff_hash"),
	changeSet: jsonb("change_set"),
}, (table) => [
	foreignKey({
			columns: [table.aiJobId],
			foreignColumns: [aiJobs.id],
			name: "pr_impact_analyses_ai_job_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.analyzedBy],
			foreignColumns: [users.id],
			name: "pr_impact_analyses_analyzed_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.pullRequestId],
			foreignColumns: [pullRequests.id],
			name: "pr_impact_analyses_pull_request_id_fkey"
		}).onDelete("cascade"),
	unique("pr_impact_analyses_pull_request_id_head_sha_key").on(table.headSha, table.pullRequestId),
	check("pr_impact_analyses_risk_score_check", sql`(risk_score >= 0) AND (risk_score <= 100)`),
]);

export const workspaceNotionConnections = pgTable("workspace_notion_connections", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	workspaceId: uuid("workspace_id").notNull(),
	notionWorkspaceId: text("notion_workspace_id").notNull(),
	notionWorkspaceName: text("notion_workspace_name").notNull(),
	notionWorkspaceIcon: text("notion_workspace_icon"),
	botId: text("bot_id"),
	tokenEncrypted: text("token_encrypted").notNull(),
	tokenLast4: text("token_last4").notNull(),
	connectedBy: uuid("connected_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.connectedBy],
			foreignColumns: [users.id],
			name: "workspace_notion_connections_connected_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "workspace_notion_connections_workspace_id_fkey"
		}).onDelete("cascade"),
	unique("workspace_notion_connections_workspace_id_key").on(table.workspaceId),
]);

export const bugAttachments = pgTable("bug_attachments", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	bugId: uuid("bug_id").notNull(),
	kind: attachmentKind().notNull(),
	name: text().notNull(),
	storageKey: text("storage_key").notNull(),
	contentType: text("content_type").notNull(),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
	uploadedBy: uuid("uploaded_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	externalId: text("external_id"),
}, (table) => [
	index("bug_attachments_bug_idx").using("btree", table.bugId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	uniqueIndex("bug_attachments_external_uq").using("btree", table.bugId.asc().nullsLast().op("uuid_ops"), table.externalId.asc().nullsLast().op("uuid_ops")).where(sql`(external_id IS NOT NULL)`),
	foreignKey({
			columns: [table.bugId],
			foreignColumns: [bugs.id],
			name: "bug_attachments_bug_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.uploadedBy],
			foreignColumns: [users.id],
			name: "bug_attachments_uploaded_by_fkey"
		}).onDelete("set null"),
]);

export const visualSchedules = pgTable("visual_schedules", {
	projectId: uuid("project_id").primaryKey().notNull(),
	everyHours: integer("every_hours").notNull(),
	nextRunAt: timestamp("next_run_at", { withTimezone: true, mode: 'string' }).notNull(),
	updatedBy: uuid("updated_by"),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("visual_schedules_due_idx").using("btree", table.nextRunAt.asc().nullsLast().op("timestamptz_ops")),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "visual_schedules_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.updatedBy],
			foreignColumns: [users.id],
			name: "visual_schedules_updated_by_fkey"
		}).onDelete("set null"),
	check("visual_schedules_every_hours_check", sql`every_hours = ANY (ARRAY[1, 24, 168])`),
]);

export const oauthGrants = pgTable("oauth_grants", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	clientId: uuid("client_id").notNull(),
	apiTokenId: uuid("api_token_id").notNull(),
	refreshHash: text("refresh_hash").notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.apiTokenId],
			foreignColumns: [apiTokens.id],
			name: "oauth_grants_api_token_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.clientId],
			foreignColumns: [oauthClients.id],
			name: "oauth_grants_client_id_fkey"
		}).onDelete("cascade"),
	unique("oauth_grants_refresh_hash_key").on(table.refreshHash),
]);

export const projectTemplates = pgTable("project_templates", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	kind: text().notNull(),
	name: text().notNull(),
	content: text().default('').notNull(),
	isDefault: boolean("is_default").default(false).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("project_templates_proj_idx").using("btree", table.projectId.asc().nullsLast().op("text_ops"), table.kind.asc().nullsLast().op("text_ops"), table.createdAt.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "project_templates_project_id_fkey"
		}).onDelete("cascade"),
]);

export const projectEnvironments = pgTable("project_environments", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	name: text().notNull(),
	environment: environment().default('staging').notNull(),
	browser: text().default('chromium').notNull(),
	os: text().default('linux').notNull(),
	baseUrl: text("base_url"),
	variables: jsonb().default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("project_environments_proj_idx").using("btree", table.projectId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "project_environments_project_id_fkey"
		}).onDelete("cascade"),
]);

export const issueIntegrations = pgTable("issue_integrations", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	provider: text().notNull(),
	baseUrl: text("base_url").default('').notNull(),
	projectKey: text("project_key").default('').notNull(),
	apiToken: text("api_token").default('').notNull(),
	email: text().default('').notNull(),
	enabled: boolean().default(true).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "issue_integrations_project_id_fkey"
		}).onDelete("cascade"),
	unique("issue_integrations_project_id_provider_key").on(table.projectId, table.provider),
]);

export const bugs = pgTable("bugs", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	number: integer().notNull(),
	title: text().notNull(),
	description: text().default('').notNull(),
	severity: priority().default('medium').notNull(),
	status: bugStatus().default('open').notNull(),
	environment: text().default('').notNull(),
	assigneeId: uuid("assignee_id"),
	reporterId: uuid("reporter_id"),
	testCaseId: uuid("test_case_id"),
	runId: uuid("run_id"),
	resultId: uuid("result_id"),
	failureClusterId: uuid("failure_cluster_id"),
	resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	stepsToReproduce: text("steps_to_reproduce").default('').notNull(),
	expectedResult: text("expected_result").default('').notNull(),
	actualResult: text("actual_result").default('').notNull(),
	priority: priority().default('medium').notNull(),
	qaAssigneeId: uuid("qa_assignee_id"),
	foundInVersion: text("found_in_version").default('').notNull(),
	fixedInVersion: text("fixed_in_version").default('').notNull(),
	resolution: bugResolution(),
	externalProvider: text("external_provider"),
	externalIssueKey: text("external_issue_key"),
	externalIssueUrl: text("external_issue_url"),
	externalStatus: text("external_status"),
	visualSnapshotId: uuid("visual_snapshot_id"),
}, (table) => [
	index("bugs_assignee_idx").using("btree", table.assigneeId.asc().nullsLast().op("uuid_ops")),
	index("bugs_cluster_idx").using("btree", table.failureClusterId.asc().nullsLast().op("uuid_ops")),
	index("bugs_external_issue_idx").using("btree", table.projectId.asc().nullsLast().op("uuid_ops"), table.externalProvider.asc().nullsLast().op("uuid_ops"), table.externalIssueKey.asc().nullsLast().op("text_ops")).where(sql`(external_issue_key IS NOT NULL)`),
	index("bugs_project_status_idx").using("btree", table.projectId.asc().nullsLast().op("uuid_ops"), table.status.asc().nullsLast().op("uuid_ops")),
	index("bugs_qa_assignee_idx").using("btree", table.qaAssigneeId.asc().nullsLast().op("uuid_ops")),
	index("bugs_result_idx").using("btree", table.resultId.asc().nullsLast().op("uuid_ops")),
	index("bugs_run_idx").using("btree", table.runId.asc().nullsLast().op("uuid_ops")),
	index("bugs_test_case_idx").using("btree", table.testCaseId.asc().nullsLast().op("uuid_ops")),
	index("bugs_visual_snapshot_idx").using("btree", table.visualSnapshotId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.assigneeId],
			foreignColumns: [users.id],
			name: "bugs_assignee_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.failureClusterId],
			foreignColumns: [failureClusters.id],
			name: "bugs_failure_cluster_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "bugs_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.qaAssigneeId],
			foreignColumns: [users.id],
			name: "bugs_qa_assignee_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.reporterId],
			foreignColumns: [users.id],
			name: "bugs_reporter_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.resultId],
			foreignColumns: [testResults.id],
			name: "bugs_result_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.runId],
			foreignColumns: [testRuns.id],
			name: "bugs_run_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "bugs_test_case_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.visualSnapshotId],
			foreignColumns: [visualSnapshots.id],
			name: "bugs_visual_snapshot_id_fkey"
		}).onDelete("set null"),
	unique("bugs_project_id_number_key").on(table.number, table.projectId),
]);

export const assistantMessages = pgTable("assistant_messages", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	conversationId: uuid("conversation_id").notNull(),
	role: chatRole().notNull(),
	content: text().notNull(),
	aiJobId: uuid("ai_job_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	feedback: smallint(),
	feedbackReason: text("feedback_reason"),
	feedbackNote: text("feedback_note"),
	authorId: uuid("author_id"),
}, (table) => [
	index("assistant_messages_conv_idx").using("btree", table.conversationId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	foreignKey({
			columns: [table.aiJobId],
			foreignColumns: [aiJobs.id],
			name: "assistant_messages_ai_job_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.authorId],
			foreignColumns: [users.id],
			name: "assistant_messages_author_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.conversationId],
			foreignColumns: [assistantConversations.id],
			name: "assistant_messages_conversation_id_fkey"
		}).onDelete("cascade"),
	check("assistant_messages_feedback_check", sql`feedback = ANY (ARRAY['-1'::integer, 1])`),
]);

export const healingPolicies = pgTable("healing_policies", {
	projectId: uuid("project_id").primaryKey().notNull(),
	mode: healMode().default('suggest').notNull(),
	autoApplyMinConfidence: real("auto_apply_min_confidence").default(0.95).notNull(),
	requireRerun: boolean("require_rerun").default(true).notNull(),
	openPullRequest: boolean("open_pull_request").default(true).notNull(),
	updatedBy: uuid("updated_by"),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	autoScan: boolean("auto_scan").default(false).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "healing_policies_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.updatedBy],
			foreignColumns: [users.id],
			name: "healing_policies_updated_by_fkey"
		}).onDelete("set null"),
	check("healing_policies_auto_apply_min_confidence_check", sql`(auto_apply_min_confidence >= (0)::double precision) AND (auto_apply_min_confidence <= (1)::double precision)`),
]);

export const scripts = pgTable("scripts", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	path: text().notNull(),
	status: scriptStatus().default('draft').notNull(),
	content: text().notNull(),
	notes: text().array().default([]).notNull(),
	lineCount: integer("line_count").generatedAlwaysAs(sql`array_length(string_to_array(content, '
'::text), 1)`),
	lastResult: testResult("last_result").default('not_run').notNull(),
	authorId: uuid("author_id"),
	aiJobId: uuid("ai_job_id"),
	approvedBy: uuid("approved_by"),
	approvedAt: timestamp("approved_at", { withTimezone: true, mode: 'string' }),
	pullRequestId: uuid("pull_request_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	supportFiles: jsonb("support_files").default([]).notNull(),
	contextFiles: text("context_files").array().default([]).notNull(),
	baseHash: text("base_hash"),
	sentHash: text("sent_hash"),
	lastRunId: uuid("last_run_id"),
}, (table) => [
	index("scripts_last_run_idx").using("btree", table.lastRunId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.aiJobId],
			foreignColumns: [aiJobs.id],
			name: "scripts_ai_job_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.approvedBy],
			foreignColumns: [users.id],
			name: "scripts_approved_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.authorId],
			foreignColumns: [users.id],
			name: "scripts_author_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.lastRunId],
			foreignColumns: [testRuns.id],
			name: "scripts_last_run_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "scripts_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.pullRequestId],
			foreignColumns: [pullRequests.id],
			name: "scripts_pull_request_id_fkey"
		}).onDelete("set null"),
	unique("scripts_project_id_path_key").on(table.path, table.projectId),
]);

export const prProposedTests = pgTable("pr_proposed_tests", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	analysisId: uuid("analysis_id").notNull(),
	changeId: text("change_id").notNull(),
	changeTitle: text("change_title").notNull(),
	title: text().notNull(),
	preconditions: text().default('').notNull(),
	steps: jsonb().default([]).notNull(),
	priority: priority().default('medium').notNull(),
	type: testType().default('functional').notNull(),
	status: proposedTestStatus().default('proposed').notNull(),
	testCaseId: uuid("test_case_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("pr_proposed_tests_analysis_idx").using("btree", table.analysisId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.analysisId],
			foreignColumns: [prImpactAnalyses.id],
			name: "pr_proposed_tests_analysis_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "pr_proposed_tests_test_case_id_fkey"
		}).onDelete("set null"),
]);

export const pullRequests = pgTable("pull_requests", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	repo: text().notNull(),
	number: integer().notNull(),
	title: text().notNull(),
	branch: text().notNull(),
	baseBranch: text("base_branch").notNull(),
	headSha: text("head_sha").notNull(),
	authorLogin: text("author_login").notNull(),
	url: text().notNull(),
	state: prState().default('open').notNull(),
	additions: integer().default(0).notNull(),
	deletions: integer().default(0).notNull(),
	openedByVeriqa: boolean("opened_by_veriqa").default(false).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	changeSetId: uuid("change_set_id"),
	changeSetManual: boolean("change_set_manual").default(false).notNull(),
	draft: boolean().default(false).notNull(),
	analyzingSince: timestamp("analyzing_since", { withTimezone: true, mode: 'string' }),
	analyzeError: text("analyze_error"),
}, (table) => [
	index("pull_requests_change_set_idx").using("btree", table.changeSetId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.changeSetId],
			foreignColumns: [prChangeSets.id],
			name: "pull_requests_change_set_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "pull_requests_project_id_fkey"
		}).onDelete("cascade"),
	unique("pull_requests_project_id_repo_number_key").on(table.number, table.projectId, table.repo),
]);

export const failureClusters = pgTable("failure_clusters", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	number: integer().notNull(),
	fingerprint: text().notNull(),
	title: text().notNull(),
	errorMessage: text("error_message").notNull(),
	stackTrace: text("stack_trace"),
	classification: failureClass(),
	classifiedBy: classifiedBy("classified_by"),
	confidence: real(),
	status: failureStatus().default('new').notNull(),
	evidence: jsonb().default([]).notNull(),
	hypotheses: jsonb().default([]).notNull(),
	investigationSteps: jsonb("investigation_steps").default([]).notNull(),
	fixes: jsonb().default([]).notNull(),
	aiJobId: uuid("ai_job_id"),
	occurrences: integer().default(0).notNull(),
	firstSeenAt: timestamp("first_seen_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	assigneeId: uuid("assignee_id"),
	regressedAt: timestamp("regressed_at", { withTimezone: true, mode: 'string' }),
	regressions: integer().default(0).notNull(),
	resolvedBy: uuid("resolved_by"),
	resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: 'string' }),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	investigationDone: integer("investigation_done").array().default([]).notNull(),
}, (table) => [
	index("failure_clusters_status_idx").using("btree", table.projectId.asc().nullsLast().op("timestamptz_ops"), table.status.asc().nullsLast().op("timestamptz_ops"), table.lastSeenAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.aiJobId],
			foreignColumns: [aiJobs.id],
			name: "failure_clusters_ai_job_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.assigneeId],
			foreignColumns: [users.id],
			name: "failure_clusters_assignee_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "failure_clusters_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.resolvedBy],
			foreignColumns: [users.id],
			name: "failure_clusters_resolved_by_fkey"
		}).onDelete("set null"),
	unique("failure_clusters_project_id_fingerprint_key").on(table.fingerprint, table.projectId),
	unique("failure_clusters_project_id_number_key").on(table.number, table.projectId),
	check("failure_clusters_confidence_check", sql`(confidence >= (0)::double precision) AND (confidence <= (1)::double precision)`),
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
			columns: [table.changedBy],
			foreignColumns: [users.id],
			name: "test_case_revisions_changed_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "test_case_revisions_test_case_id_fkey"
		}).onDelete("cascade"),
	unique("test_case_revisions_test_case_id_version_key").on(table.testCaseId, table.version),
]);

export const healEvents = pgTable("heal_events", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	resultId: uuid("result_id").notNull(),
	testCaseId: uuid("test_case_id"),
	scriptId: uuid("script_id"),
	filePath: text("file_path").notNull(),
	line: integer(),
	brokenLocator: text("broken_locator").notNull(),
	cause: text(),
	evidence: jsonb().default([]).notNull(),
	elementBox: jsonb("element_box"),
	domSnapshotId: uuid("dom_snapshot_id"),
	status: healStatus().default('pending_review').notNull(),
	chosenCandidateId: uuid("chosen_candidate_id"),
	verifiedRunId: uuid("verified_run_id"),
	pullRequestId: uuid("pull_request_id"),
	aiJobId: uuid("ai_job_id"),
	reviewedBy: uuid("reviewed_by"),
	reviewedAt: timestamp("reviewed_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("heal_events_queue_idx").using("btree", table.projectId.asc().nullsLast().op("timestamptz_ops"), table.status.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.aiJobId],
			foreignColumns: [aiJobs.id],
			name: "heal_events_ai_job_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.domSnapshotId],
			foreignColumns: [resultAttachments.id],
			name: "heal_events_dom_snapshot_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "heal_events_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.pullRequestId],
			foreignColumns: [pullRequests.id],
			name: "heal_events_pull_request_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.resultId],
			foreignColumns: [testResults.id],
			name: "heal_events_result_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.reviewedBy],
			foreignColumns: [users.id],
			name: "heal_events_reviewed_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.scriptId],
			foreignColumns: [scripts.id],
			name: "heal_events_script_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "heal_events_test_case_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.verifiedRunId],
			foreignColumns: [testRuns.id],
			name: "heal_events_verified_run_id_fkey"
		}).onDelete("set null"),
]);

export const healCandidates = pgTable("heal_candidates", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	healEventId: uuid("heal_event_id").notNull(),
	rank: smallint().notNull(),
	locator: text().notNull(),
	strategy: text().notNull(),
	confidence: real().notNull(),
	rationale: text().default('').notNull(),
}, (table) => [
	foreignKey({
			columns: [table.healEventId],
			foreignColumns: [healEvents.id],
			name: "heal_candidates_heal_event_id_fkey"
		}).onDelete("cascade"),
	unique("heal_candidates_heal_event_id_rank_key").on(table.healEventId, table.rank),
	check("heal_candidates_confidence_check", sql`(confidence >= (0)::double precision) AND (confidence <= (1)::double precision)`),
]);

export const prWebhooks = pgTable("pr_webhooks", {
	projectId: uuid("project_id").primaryKey().notNull(),
	secretEncrypted: text("secret_encrypted").notNull(),
	createdBy: uuid("created_by"),
	lastEventAt: timestamp("last_event_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "pr_webhooks_created_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "pr_webhooks_project_id_fkey"
		}).onDelete("cascade"),
]);

export const testPlans = pgTable("test_plans", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	name: text().notNull(),
	description: text().default('').notNull(),
	targetVersion: text("target_version"),
	dueDate: date("due_date"),
	status: text().default('active').notNull(),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("test_plans_proj_idx").using("btree", table.projectId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("text_ops"), table.createdAt.desc().nullsFirst().op("text_ops")),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "test_plans_created_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "test_plans_project_id_fkey"
		}).onDelete("cascade"),
]);

export const billingOrders = pgTable("billing_orders", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	workspaceId: uuid("workspace_id").notNull(),
	createdBy: uuid("created_by"),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	orderCode: bigint("order_code", { mode: "number" }).notNull(),
	plan: text().notNull(),
	cycle: text().notNull(),
	editorsBilled: integer("editors_billed").notNull(),
	amountVnd: integer("amount_vnd").notNull(),
	status: text().default('pending').notNull(),
	provider: text().default('payos').notNull(),
	paymentLinkId: text("payment_link_id"),
	checkoutUrl: text("checkout_url"),
	qrCode: text("qr_code"),
	paidAt: timestamp("paid_at", { withTimezone: true, mode: 'string' }),
	rawWebhook: jsonb("raw_webhook"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	couponId: uuid("coupon_id"),
	discountVnd: integer("discount_vnd").default(0).notNull(),
}, (table) => [
	index("billing_orders_ws_idx").using("btree", table.workspaceId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.couponId],
			foreignColumns: [coupons.id],
			name: "billing_orders_coupon_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "billing_orders_created_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "billing_orders_workspace_id_fkey"
		}).onDelete("cascade"),
	unique("billing_orders_order_code_key").on(table.orderCode),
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
	customStatus: text("custom_status"),
	quarantined: boolean().default(false).notNull(),
}, (table) => [
	index("test_results_assignee_idx").using("btree", table.assigneeId.asc().nullsLast().op("uuid_ops")).where(sql`(assignee_id IS NOT NULL)`),
	index("test_results_case_history_idx").using("btree", table.testCaseId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	index("test_results_run_idx").using("btree", table.runId.asc().nullsLast().op("uuid_ops"), table.position.asc().nullsLast().op("uuid_ops")),
	index("test_results_setup_idx").using("btree", table.runId.asc().nullsLast().op("uuid_ops")).where(sql`((test_case_id IS NULL) AND (file_path ~* '\\.(setup|teardown)\\.[cm]?[jt]sx?$'::text))`),
	index("test_results_run_status_idx").using("btree", table.runId.asc().nullsLast().op("enum_ops"), table.status.asc().nullsLast().op("uuid_ops")),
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
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "test_results_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.runId],
			foreignColumns: [testRuns.id],
			name: "test_results_run_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "test_results_test_case_id_fkey"
		}).onDelete("set null"),
]);

export const sharedSteps = pgTable("shared_steps", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	title: text().notNull(),
	steps: jsonb().default([]).notNull(),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("shared_steps_proj_idx").using("btree", table.projectId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "shared_steps_created_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "shared_steps_project_id_fkey"
		}).onDelete("cascade"),
]);

export const visualBaselines = pgTable("visual_baselines", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	name: text().notNull(),
	route: text(),
	browser: browserName().notNull(),
	viewport: text().notNull(),
	device: deviceKind().default('desktop').notNull(),
	storageKey: text("storage_key").notNull(),
	isCurrent: boolean("is_current").default(true).notNull(),
	approvedBy: uuid("approved_by"),
	approvedAt: timestamp("approved_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("visual_baselines_current_uq").using("btree", table.projectId.asc().nullsLast().op("text_ops"), table.name.asc().nullsLast().op("enum_ops"), table.browser.asc().nullsLast().op("uuid_ops"), table.viewport.asc().nullsLast().op("enum_ops")).where(sql`is_current`),
	foreignKey({
			columns: [table.approvedBy],
			foreignColumns: [users.id],
			name: "visual_baselines_approved_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "visual_baselines_project_id_fkey"
		}).onDelete("cascade"),
]);

export const explorerSteps = pgTable("explorer_steps", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	sessionId: uuid("session_id").notNull(),
	seq: integer().notNull(),
	url: text().notNull(),
	action: text().notNull(),
	outcome: text(),
	x: real(),
	y: real(),
	screenshotKey: text("screenshot_key"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.sessionId],
			foreignColumns: [explorerSessions.id],
			name: "explorer_steps_session_id_fkey"
		}).onDelete("cascade"),
	unique("explorer_steps_session_id_seq_key").on(table.seq, table.sessionId),
]);

export const visualDiffRegions = pgTable("visual_diff_regions", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	snapshotId: uuid("snapshot_id").notNull(),
	code: text().notNull(),
	x: real().notNull(),
	y: real().notNull(),
	w: real().notNull(),
	h: real().notNull(),
	kind: regionKind(),
	title: text().default('').notNull(),
	evidence: jsonb().default([]).notNull(),
	reasoning: text(),
	confidence: real(),
	pixels: integer().default(0).notNull(),
	change: text(),
	moveX: integer("move_x"),
	moveY: integer("move_y"),
}, (table) => [
	foreignKey({
			columns: [table.snapshotId],
			foreignColumns: [visualSnapshots.id],
			name: "visual_diff_regions_snapshot_id_fkey"
		}).onDelete("cascade"),
	unique("visual_diff_regions_snapshot_id_code_key").on(table.code, table.snapshotId),
	check("visual_diff_regions_change_check", sql`change = ANY (ARRAY['moved'::text, 'content'::text])`),
	check("visual_diff_regions_confidence_check", sql`(confidence >= (0)::double precision) AND (confidence <= (1)::double precision)`),
]);

export const visualMasks = pgTable("visual_masks", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	name: text().notNull(),
	x: real().notNull(),
	y: real().notNull(),
	w: real().notNull(),
	h: real().notNull(),
	reason: text(),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("visual_masks_name_idx").using("btree", table.projectId.asc().nullsLast().op("text_ops"), table.name.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "visual_masks_created_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "visual_masks_project_id_fkey"
		}).onDelete("cascade"),
]);

export const visualSnapshots = pgTable("visual_snapshots", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	runId: uuid("run_id"),
	resultId: uuid("result_id"),
	baselineId: uuid("baseline_id"),
	name: text().notNull(),
	route: text(),
	browser: browserName().notNull(),
	viewport: text().notNull(),
	device: deviceKind().default('desktop').notNull(),
	storageKey: text("storage_key").notNull(),
	diffStorageKey: text("diff_storage_key"),
	diffRatio: real("diff_ratio").default(0).notNull(),
	threshold: real().default(0.001).notNull(),
	status: visualStatus().notNull(),
	verdict: text(),
	aiJobId: uuid("ai_job_id"),
	reviewedBy: uuid("reviewed_by"),
	reviewedAt: timestamp("reviewed_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	checkId: uuid("check_id"),
}, (table) => [
	index("visual_snapshots_check_idx").using("btree", table.checkId.asc().nullsLast().op("uuid_ops")),
	index("visual_snapshots_review_idx").using("btree", table.projectId.asc().nullsLast().op("uuid_ops"), table.status.asc().nullsLast().op("uuid_ops"), table.createdAt.desc().nullsFirst().op("uuid_ops")),
	index("visual_snapshots_run_idx").using("btree", table.runId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.aiJobId],
			foreignColumns: [aiJobs.id],
			name: "visual_snapshots_ai_job_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.baselineId],
			foreignColumns: [visualBaselines.id],
			name: "visual_snapshots_baseline_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.checkId],
			foreignColumns: [visualChecks.id],
			name: "visual_snapshots_check_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "visual_snapshots_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.resultId],
			foreignColumns: [testResults.id],
			name: "visual_snapshots_result_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.reviewedBy],
			foreignColumns: [users.id],
			name: "visual_snapshots_reviewed_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.runId],
			foreignColumns: [testRuns.id],
			name: "visual_snapshots_run_id_fkey"
		}).onDelete("cascade"),
	check("visual_snapshots_source_check", sql`(run_id IS NOT NULL) OR (check_id IS NOT NULL)`),
]);

export const explorerSessions = pgTable("explorer_sessions", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	targetUrl: text("target_url").notNull(),
	goal: text().default('').notNull(),
	signedIn: boolean("signed_in").default(false).notNull(),
	maxSteps: integer("max_steps").notNull(),
	timeBudgetS: integer("time_budget_s").notNull(),
	blockedWords: text("blocked_words").array().default([]).notNull(),
	status: jobStatus().default('queued').notNull(),
	stopReason: text("stop_reason"),
	summary: text(),
	error: text(),
	aiJobId: uuid("ai_job_id"),
	startedBy: uuid("started_by"),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("explorer_sessions_project_idx").using("btree", table.projectId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.aiJobId],
			foreignColumns: [aiJobs.id],
			name: "explorer_sessions_ai_job_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "explorer_sessions_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.startedBy],
			foreignColumns: [users.id],
			name: "explorer_sessions_started_by_fkey"
		}).onDelete("set null"),
]);

export const explorerFindings = pgTable("explorer_findings", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	sessionId: uuid("session_id").notNull(),
	stepId: uuid("step_id"),
	severity: priority().notNull(),
	kind: findingKind().notNull(),
	fromAi: boolean("from_ai").notNull(),
	title: text().notNull(),
	page: text().notNull(),
	evidence: text().notNull(),
	bugId: uuid("bug_id"),
	dismissedAt: timestamp("dismissed_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("explorer_findings_session_idx").using("btree", table.sessionId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.bugId],
			foreignColumns: [bugs.id],
			name: "explorer_findings_bug_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.sessionId],
			foreignColumns: [explorerSessions.id],
			name: "explorer_findings_session_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.stepId],
			foreignColumns: [explorerSteps.id],
			name: "explorer_findings_step_id_fkey"
		}).onDelete("set null"),
]);

export const visualSiteLogin = pgTable("visual_site_login", {
	projectId: uuid("project_id").primaryKey().notNull(),
	loginUrl: text("login_url").notNull(),
	username: text().notNull(),
	passwordEncrypted: text("password_encrypted").notNull(),
	usernameSelector: text("username_selector"),
	passwordSelector: text("password_selector"),
	submitSelector: text("submit_selector"),
	updatedBy: uuid("updated_by"),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "visual_site_login_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.updatedBy],
			foreignColumns: [users.id],
			name: "visual_site_login_updated_by_fkey"
		}).onDelete("set null"),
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

export const visualChecks = pgTable("visual_checks", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	status: visualCheckStatus().default('running').notNull(),
	total: integer().default(0).notNull(),
	done: integer().default(0).notNull(),
	errors: jsonb().default([]).notNull(),
	error: text(),
	triggeredBy: uuid("triggered_by"),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("visual_checks_project_idx").using("btree", table.projectId.asc().nullsLast().op("timestamptz_ops"), table.startedAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "visual_checks_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.triggeredBy],
			foreignColumns: [users.id],
			name: "visual_checks_triggered_by_fkey"
		}).onDelete("set null"),
]);

export const visualTargets = pgTable("visual_targets", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	name: text().notNull(),
	url: text().notNull(),
	width: integer().default(1366).notNull(),
	fullPage: boolean("full_page").default(true).notNull(),
	waitMs: integer("wait_ms").default(1000).notNull(),
	position: integer().default(0).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	signedIn: boolean("signed_in").default(true).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "visual_targets_project_id_fkey"
		}).onDelete("cascade"),
	unique("visual_targets_project_id_name_key").on(table.name, table.projectId),
	check("visual_targets_wait_ms_check", sql`(wait_ms >= 0) AND (wait_ms <= 15000)`),
	check("visual_targets_width_check", sql`(width >= 320) AND (width <= 3840)`),
]);

export const explorerCases = pgTable("explorer_cases", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	sessionId: uuid("session_id").notNull(),
	title: text().notNull(),
	preconditions: text().default('').notNull(),
	steps: jsonb().default([]).notNull(),
	priority: priority().default('medium').notNull(),
	testCaseId: uuid("test_case_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("explorer_cases_session_idx").using("btree", table.sessionId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.sessionId],
			foreignColumns: [explorerSessions.id],
			name: "explorer_cases_session_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "explorer_cases_test_case_id_fkey"
		}).onDelete("set null"),
]);

export const oauthClients = pgTable("oauth_clients", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	name: text().notNull(),
	redirectUris: text("redirect_uris").array().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
});

export const oauthCodes = pgTable("oauth_codes", {
	codeHash: text("code_hash").primaryKey().notNull(),
	clientId: uuid("client_id").notNull(),
	workspaceId: uuid("workspace_id").notNull(),
	userId: uuid("user_id").notNull(),
	redirectUri: text("redirect_uri").notNull(),
	scope: text().notNull(),
	codeChallenge: text("code_challenge").notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	usedAt: timestamp("used_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	foreignKey({
			columns: [table.clientId],
			foreignColumns: [oauthClients.id],
			name: "oauth_codes_client_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "oauth_codes_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "oauth_codes_workspace_id_fkey"
		}).onDelete("cascade"),
]);

export const testCaseVersions = pgTable("test_case_versions", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	testCaseId: uuid("test_case_id").notNull(),
	projectId: uuid("project_id").notNull(),
	version: integer().notNull(),
	title: text().notNull(),
	priority: priority().notNull(),
	type: testType().notNull(),
	preconditions: text().default('').notNull(),
	steps: jsonb().default([]).notNull(),
	tags: jsonb().default([]).notNull(),
	changedBy: uuid("changed_by"),
	changeSummary: text("change_summary").default('').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("test_case_versions_case_idx").using("btree", table.testCaseId.asc().nullsLast().op("int4_ops"), table.version.desc().nullsFirst().op("int4_ops")),
	foreignKey({
			columns: [table.changedBy],
			foreignColumns: [users.id],
			name: "test_case_versions_changed_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "test_case_versions_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "test_case_versions_test_case_id_fkey"
		}).onDelete("cascade"),
]);

export const runGroups = pgTable("run_groups", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	parentId: uuid("parent_id"),
	name: text().notNull(),
	position: integer().default(0).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	kind: runKind().default('manual').notNull(),
	suiteId: uuid("suite_id"),
}, (table) => [
	index("run_groups_project_kind_idx").using("btree", table.projectId.asc().nullsLast().op("enum_ops"), table.kind.asc().nullsLast().op("int4_ops"), table.parentId.asc().nullsLast().op("enum_ops"), table.position.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("run_groups_suite_kind_key").using("btree", table.suiteId.asc().nullsLast().op("uuid_ops"), table.kind.asc().nullsLast().op("enum_ops")).where(sql`(suite_id IS NOT NULL)`),
	index("run_groups_project_parent_idx").using("btree", table.projectId.asc().nullsLast().op("uuid_ops"), table.parentId.asc().nullsLast().op("int4_ops"), table.position.asc().nullsLast().op("int4_ops")),
	foreignKey({
			columns: [table.parentId],
			foreignColumns: [table.id],
			name: "run_groups_parent_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "run_groups_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.suiteId],
			foreignColumns: [suites.id],
			name: "run_groups_suite_id_fkey"
		}).onDelete("set null"),
]);

export const prChangeSets = pgTable("pr_change_sets", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	key: text().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "pr_change_sets_project_id_fkey"
		}).onDelete("cascade"),
	unique("pr_change_sets_key_uq").on(table.key, table.projectId),
]);

export const projectServices = pgTable("project_services", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	name: text().notNull(),
	description: text().default('').notNull(),
	repoOwner: text("repo_owner").notNull(),
	repoName: text("repo_name").notNull(),
	defaultBranch: text("default_branch").default('main').notNull(),
	pathPrefix: text("path_prefix").default('').notNull(),
	tokenEncrypted: text("token_encrypted"),
	tokenLast4: text("token_last4"),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	contractPaths: text("contract_paths").array().default([]).notNull(),
}, (table) => [
	uniqueIndex("project_services_name_uq").using("btree", table.projectId.asc().nullsLast().op("text_ops"), table.name.asc().nullsLast().op("text_ops")),
	uniqueIndex("project_services_place_uq").using("btree", sql`project_id`, sql`lower(repo_owner)`, sql`lower(repo_name)`, sql`path_prefix`),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "project_services_created_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "project_services_project_id_fkey"
		}).onDelete("cascade"),
	check("project_services_name_format", sql`name ~ '^[a-z0-9][a-z0-9._-]{0,49}$'::text`),
	check("project_services_prefix_format", sql`(path_prefix = ''::text) OR (path_prefix ~ '^[^/].*/$'::text)`),
]);

export const serviceDependencies = pgTable("service_dependencies", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	fromServiceId: uuid("from_service_id").notNull(),
	toServiceId: uuid("to_service_id").notNull(),
	kind: serviceDependencyKind().default('calls').notNull(),
	note: text().default('').notNull(),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("service_dependencies_project_idx").using("btree", table.projectId.asc().nullsLast().op("uuid_ops")),
	index("service_dependencies_to_idx").using("btree", table.toServiceId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("service_dependencies_uq").using("btree", table.fromServiceId.asc().nullsLast().op("enum_ops"), table.toServiceId.asc().nullsLast().op("uuid_ops"), table.kind.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "service_dependencies_created_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.fromServiceId],
			foreignColumns: [projectServices.id],
			name: "service_dependencies_from_service_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "service_dependencies_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.toServiceId],
			foreignColumns: [projectServices.id],
			name: "service_dependencies_to_service_id_fkey"
		}).onDelete("cascade"),
	check("service_dependencies_not_self", sql`from_service_id <> to_service_id`),
]);

export const projectCiConnections = pgTable("project_ci_connections", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	provider: text().default('github_actions').notNull(),
	repoOwner: text("repo_owner").notNull(),
	repoName: text("repo_name").notNull(),
	workflowId: text("workflow_id").default('playwright.yml').notNull(),
	defaultBranch: text("default_branch").default('main').notNull(),
	tokenEncrypted: text("token_encrypted"),
	tokenLast4: text("token_last4"),
	connectedBy: uuid("connected_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.connectedBy],
			foreignColumns: [users.id],
			name: "project_ci_connections_connected_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "project_ci_connections_project_id_fkey"
		}).onDelete("cascade"),
	unique("project_ci_connections_project_id_key").on(table.projectId),
]);

export const assistantDocChunks = pgTable("assistant_doc_chunks", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	source: text().notNull(),
	title: text().notNull(),
	lang: text().default('all').notNull(),
	content: text().notNull(),
	contentHash: text("content_hash").notNull(),
	embedding: jsonb().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	unique("assistant_doc_chunks_source_key").on(table.source),
]);

export const assistantActions = pgTable("assistant_actions", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	workspaceId: uuid("workspace_id").notNull(),
	conversationId: uuid("conversation_id").notNull(),
	messageId: uuid("message_id"),
	userId: uuid("user_id").notNull(),
	tool: text().notNull(),
	title: text().notNull(),
	summary: text().notNull(),
	payload: jsonb().notNull(),
	status: text().default('pending').notNull(),
	result: jsonb(),
	error: text(),
	executedAt: timestamp("executed_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("assistant_actions_conv_idx").using("btree", table.conversationId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	index("assistant_actions_ws_user_idx").using("btree", table.workspaceId.asc().nullsLast().op("text_ops"), table.userId.asc().nullsLast().op("text_ops"), table.status.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.conversationId],
			foreignColumns: [assistantConversations.id],
			name: "assistant_actions_conversation_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.messageId],
			foreignColumns: [assistantMessages.id],
			name: "assistant_actions_message_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "assistant_actions_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "assistant_actions_workspace_id_fkey"
		}).onDelete("cascade"),
	check("assistant_actions_status_check", sql`status = ANY (ARRAY['pending'::text, 'executed'::text, 'cancelled'::text, 'failed'::text])`),
]);

export const prImpactSettings = pgTable("pr_impact_settings", {
	projectId: uuid("project_id").primaryKey().notNull(),
	blockMerge: boolean("block_merge").default(false).notNull(),
	updatedBy: uuid("updated_by"),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "pr_impact_settings_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.updatedBy],
			foreignColumns: [users.id],
			name: "pr_impact_settings_updated_by_fkey"
		}).onDelete("set null"),
]);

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
	planCycle: text("plan_cycle"),
	planExpiresAt: timestamp("plan_expires_at", { withTimezone: true, mode: 'string' }),
	aiModel: text("ai_model"),
	suspendedAt: timestamp("suspended_at", { withTimezone: true, mode: 'string' }),
	suspendedReason: text("suspended_reason"),
	limitOverrides: jsonb("limit_overrides").default({}).notNull(),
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

export const adminActions = pgTable("admin_actions", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	adminId: uuid("admin_id"),
	action: text().notNull(),
	targetType: text("target_type").notNull(),
	targetId: text("target_id"),
	targetLabel: text("target_label"),
	details: jsonb().default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("admin_actions_created_idx").using("btree", table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.adminId],
			foreignColumns: [users.id],
			name: "admin_actions_admin_id_fkey"
		}).onDelete("set null"),
]);

export const assistantConversations = pgTable("assistant_conversations", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	workspaceId: uuid("workspace_id").notNull(),
	userId: uuid("user_id").notNull(),
	title: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	supportStatus: text("support_status"),
	supportReason: text("support_reason"),
	supportQuestion: text("support_question"),
	supportRequestedAt: timestamp("support_requested_at", { withTimezone: true, mode: 'string' }),
	supportAdminId: uuid("support_admin_id"),
	supportUpdatedAt: timestamp("support_updated_at", { withTimezone: true, mode: 'string' }),
	channel: text().default('ai').notNull(),
}, (table) => [
	index("assistant_conversations_support_idx").using("btree", table.supportStatus.asc().nullsLast().op("text_ops"), table.supportUpdatedAt.desc().nullsFirst().op("timestamptz_ops")).where(sql`(support_status IS NOT NULL)`),
	index("assistant_conversations_user_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops"), table.updatedAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.supportAdminId],
			foreignColumns: [users.id],
			name: "assistant_conversations_support_admin_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "assistant_conversations_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "assistant_conversations_workspace_id_fkey"
		}).onDelete("cascade"),
	check("assistant_conversations_channel_check", sql`channel = ANY (ARRAY['ai'::text, 'expert'::text])`),
	check("assistant_conversations_support_status_check", sql`support_status = ANY (ARRAY['waiting'::text, 'active'::text, 'resolved'::text])`),
]);

export const assistantLearnedAnswers = pgTable("assistant_learned_answers", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	question: text().notNull(),
	answer: text().notNull(),
	embedding: jsonb(),
	conversationId: uuid("conversation_id"),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.conversationId],
			foreignColumns: [assistantConversations.id],
			name: "assistant_learned_answers_conversation_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "assistant_learned_answers_created_by_fkey"
		}).onDelete("set null"),
]);

export const sessions = pgTable("sessions", {
	sessionToken: text("session_token").primaryKey().notNull(),
	userId: uuid("user_id").notNull(),
	expires: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
	kind: text().default('app').notNull(),
	impersonatedBy: uuid("impersonated_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	lastUsedAt: timestamp("last_used_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("sessions_user_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.impersonatedBy],
			foreignColumns: [users.id],
			name: "sessions_impersonated_by_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "sessions_user_id_fkey"
		}).onDelete("cascade"),
	check("sessions_kind_check", sql`kind = ANY (ARRAY['app'::text, 'admin'::text, 'impersonation'::text])`),
]);

export const testCaseTags = pgTable("test_case_tags", {
	testCaseId: uuid("test_case_id").notNull(),
	tagId: uuid("tag_id").notNull(),
}, (table) => [
	index("test_case_tags_tag_idx").using("btree", table.tagId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.tagId],
			foreignColumns: [tags.id],
			name: "test_case_tags_tag_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "test_case_tags_test_case_id_fkey"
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

export const failureOccurrences = pgTable("failure_occurrences", {
	clusterId: uuid("cluster_id").notNull(),
	resultId: uuid("result_id").notNull(),
}, (table) => [
	index("failure_occurrences_result_idx").using("btree", table.resultId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.clusterId],
			foreignColumns: [failureClusters.id],
			name: "failure_occurrences_cluster_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.resultId],
			foreignColumns: [testResults.id],
			name: "failure_occurrences_result_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.clusterId, table.resultId], name: "failure_occurrences_pkey"}),
]);

export const scriptTestCases = pgTable("script_test_cases", {
	scriptId: uuid("script_id").notNull(),
	testCaseId: uuid("test_case_id").notNull(),
}, (table) => [
	index("script_test_cases_case_idx").using("btree", table.testCaseId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.scriptId],
			foreignColumns: [scripts.id],
			name: "script_test_cases_script_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "script_test_cases_test_case_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.scriptId, table.testCaseId], name: "script_test_cases_pkey"}),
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
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "project_stars_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "project_stars_user_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.projectId, table.userId], name: "project_stars_pkey"}),
]);

export const caseSourceFiles = pgTable("case_source_files", {
	testCaseId: uuid("test_case_id").notNull(),
	path: text().notNull(),
	seenAt: timestamp("seen_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	repo: text().default('').notNull(),
}, (table) => [
	index("case_source_files_path_idx").using("btree", table.path.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "case_source_files_test_case_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.path, table.repo, table.testCaseId], name: "case_source_files_pkey"}),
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
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "workspace_members_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "workspace_members_workspace_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.userId, table.workspaceId], name: "workspace_members_pkey"}),
]);

export const notificationOnce = pgTable("notification_once", {
	workspaceId: uuid("workspace_id").notNull(),
	key: text().notNull(),
	sentAt: timestamp("sent_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "notification_once_workspace_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.key, table.workspaceId], name: "notification_once_pkey"}),
]);

export const notificationPreferences = pgTable("notification_preferences", {
	userId: uuid("user_id").notNull(),
	workspaceId: uuid("workspace_id").notNull(),
	event: text().notNull(),
	channel: notificationChannel().notNull(),
	enabled: boolean().default(true).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "notification_preferences_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "notification_preferences_workspace_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.channel, table.event, table.userId, table.workspaceId], name: "notification_preferences_pkey"}),
]);

export const prImpactedTests = pgTable("pr_impacted_tests", {
	analysisId: uuid("analysis_id").notNull(),
	testCaseId: uuid("test_case_id").notNull(),
	area: text().notNull(),
	kind: impactKind().notNull(),
	reason: text().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.analysisId],
			foreignColumns: [prImpactAnalyses.id],
			name: "pr_impacted_tests_analysis_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.testCaseId],
			foreignColumns: [testCases.id],
			name: "pr_impacted_tests_test_case_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.analysisId, table.testCaseId], name: "pr_impacted_tests_pkey"}),
]);

export const prChangedFiles = pgTable("pr_changed_files", {
	analysisId: uuid("analysis_id").notNull(),
	path: text().notNull(),
	additions: integer().default(0).notNull(),
	deletions: integer().default(0).notNull(),
	areas: text().array().default([]).notNull(),
	covered: boolean().default(false).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.analysisId],
			foreignColumns: [prImpactAnalyses.id],
			name: "pr_changed_files_analysis_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.analysisId, table.path], name: "pr_changed_files_pkey"}),
]);

export const projectMembers = pgTable("project_members", {
	projectId: uuid("project_id").notNull(),
	workspaceId: uuid("workspace_id").notNull(),
	userId: uuid("user_id").notNull(),
	role: memberRole().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	hidden: boolean().default(false).notNull(),
}, (table) => [
	index("project_members_user_idx").using("btree", table.workspaceId.asc().nullsLast().op("uuid_ops"), table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "project_members_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId, table.userId],
			foreignColumns: [workspaceMembers.workspaceId, workspaceMembers.userId],
			name: "project_members_workspace_id_user_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.projectId, table.userId], name: "project_members_pkey"}),
	check("project_members_role_check", sql`role <> 'owner'::member_role`),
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

export const coupons = pgTable("coupons", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	code: text().notNull(),
	percentOff: integer("percent_off"),
	amountOffVnd: integer("amount_off_vnd"),
	plans: text().array(),
	cycles: text().array(),
	maxRedemptions: integer("max_redemptions"),
	redemptions: integer().default(0).notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }),
	active: boolean().default(true).notNull(),
	note: text().default('').notNull(),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "coupons_created_by_fkey"
		}).onDelete("set null"),
	unique("coupons_code_key").on(table.code),
	check("coupons_amount_off_vnd_check", sql`amount_off_vnd > 0`),
	check("coupons_check", sql`(percent_off IS NULL) <> (amount_off_vnd IS NULL)`),
	check("coupons_code_check", sql`(code = upper(code)) AND (code ~ '^[A-Z0-9_-]{3,32}$'::text)`),
	check("coupons_max_redemptions_check", sql`max_redemptions > 0`),
	check("coupons_percent_off_check", sql`(percent_off >= 1) AND (percent_off <= 100)`),
]);

export const announcements = pgTable("announcements", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	title: text().notNull(),
	body: text().default('').notNull(),
	tone: text().default('info').notNull(),
	linkUrl: text("link_url"),
	linkLabel: text("link_label"),
	workspaceId: uuid("workspace_id"),
	startsAt: timestamp("starts_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	endsAt: timestamp("ends_at", { withTimezone: true, mode: 'string' }),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("announcements_time_idx").using("btree", table.startsAt.desc().nullsFirst().op("timestamptz_ops")),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "announcements_created_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [workspaces.id],
			name: "announcements_workspace_id_fkey"
		}).onDelete("cascade"),
	check("announcements_tone_check", sql`tone = ANY (ARRAY['info'::text, 'warning'::text, 'success'::text])`),
]);

export const systemEvents = pgTable("system_events", {
	id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
	kind: text().notNull(),
	message: text().notNull(),
	details: jsonb().default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("system_events_kind_time_idx").using("btree", table.kind.asc().nullsLast().op("text_ops"), table.createdAt.desc().nullsFirst().op("text_ops")),
	index("system_events_time_idx").using("btree", table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	check("system_events_kind_check", sql`kind = ANY (ARRAY['http'::text, 'mail'::text, 'webhook'::text, 'job'::text])`),
]);

export const platformSettings = pgTable("platform_settings", {
	key: text().primaryKey().notNull(),
	value: jsonb().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedBy: uuid("updated_by"),
}, (table) => [
	foreignKey({
			columns: [table.updatedBy],
			foreignColumns: [users.id],
			name: "platform_settings_updated_by_fkey"
		}).onDelete("set null"),
]);

export const adminAlerts = pgTable("admin_alerts", {
	id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
	kind: text().notNull(),
	key: text().default('').notNull(),
	title: text().notNull(),
	body: text().default('').notNull(),
	details: jsonb().default({}).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("admin_alerts_kind_key_idx").using("btree", table.kind.asc().nullsLast().op("text_ops"), table.key.asc().nullsLast().op("text_ops"), table.createdAt.desc().nullsFirst().op("text_ops")),
	index("admin_alerts_time_idx").using("btree", table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
]);

export const testSchedules = pgTable("test_schedules", {
	id: uuid().default(sql`uuidv7()`).primaryKey().notNull(),
	projectId: uuid("project_id").notNull(),
	name: text().notNull(),
	enabled: boolean().default(true).notNull(),
	atTime: text("at_time").notNull(),
	timezone: text().notNull(),
	days: smallint().array().notNull(),
	branch: text(),
	grep: text(),
	nextRunAt: timestamp("next_run_at", { withTimezone: true, mode: 'string' }).notNull(),
	lastRunAt: timestamp("last_run_at", { withTimezone: true, mode: 'string' }),
	lastRunId: uuid("last_run_id"),
	lastError: text("last_error"),
	createdBy: uuid("created_by"),
	updatedBy: uuid("updated_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	suiteIds: uuid("suite_ids").array().default([]).notNull(),
}, (table) => [
	index("test_schedules_due_idx").using("btree", table.nextRunAt.asc().nullsLast().op("timestamptz_ops")).where(sql`enabled`),
	index("test_schedules_project_idx").using("btree", table.projectId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "test_schedules_created_by_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.lastRunId],
			foreignColumns: [testRuns.id],
			name: "test_schedules_last_run_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "test_schedules_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.updatedBy],
			foreignColumns: [users.id],
			name: "test_schedules_updated_by_fkey"
		}).onDelete("set null"),
	check("test_schedules_at_time_check", sql`at_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text`),
	check("test_schedules_days_check", sql`((cardinality(days) >= 1) AND (cardinality(days) <= 7)) AND (days <@ ARRAY[(1)::smallint, (2)::smallint, (3)::smallint, (4)::smallint, (5)::smallint, (6)::smallint, (7)::smallint])`),
	check("test_schedules_name_check", sql`(length(name) >= 1) AND (length(name) <= 80)`),
]);

export const testReports = pgTable("test_reports", {
	projectId: uuid("project_id").primaryKey().notNull(),
	enabled: boolean().default(true).notNull(),
	atTime: text("at_time").notNull(),
	timezone: text().notNull(),
	days: smallint().array().notNull(),
	branch: text(),
	recipients: uuid().array().default([]).notNull(),
	slack: boolean().default(false).notNull(),
	nextSendAt: timestamp("next_send_at", { withTimezone: true, mode: 'string' }).notNull(),
	lastSentAt: timestamp("last_sent_at", { withTimezone: true, mode: 'string' }),
	updatedBy: uuid("updated_by"),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	onlyFailures: boolean("only_failures").default(false).notNull(),
	skippedAt: timestamp("skipped_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("test_reports_due_idx").using("btree", table.nextSendAt.asc().nullsLast().op("timestamptz_ops")).where(sql`enabled`),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [projects.id],
			name: "test_reports_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.updatedBy],
			foreignColumns: [users.id],
			name: "test_reports_updated_by_fkey"
		}).onDelete("set null"),
	check("test_reports_at_time_check", sql`at_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text`),
	check("test_reports_days_check", sql`((cardinality(days) >= 1) AND (cardinality(days) <= 7)) AND (days <@ ARRAY[(1)::smallint, (2)::smallint, (3)::smallint, (4)::smallint, (5)::smallint, (6)::smallint, (7)::smallint])`),
]);

