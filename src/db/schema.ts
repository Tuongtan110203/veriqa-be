import { pgTable, unique, uuid, text, timestamp, foreignKey, index, integer, boolean, uniqueIndex, jsonb, check, primaryKey, smallint, pgEnum } from "drizzle-orm/pg-core"
import { citext } from "./types"
import { sql } from "drizzle-orm"

export const caseFormat = pgEnum("case_format", ['steps', 'markdown', 'gherkin'])
export const caseStatus = pgEnum("case_status", ['draft', 'in_review', 'active', 'deprecated'])
export const environment = pgEnum("environment", ['production', 'staging', 'uat', 'development'])
export const memberRole = pgEnum("member_role", ['owner', 'admin', 'member', 'viewer'])
export const priority = pgEnum("priority", ['critical', 'high', 'medium', 'low'])
export const testResult = pgEnum("test_result", ['passed', 'failed', 'flaky', 'skipped', 'not_run'])
export const testType = pgEnum("test_type", ['functional', 'regression', 'smoke', 'api', 'ui', 'e2e', 'performance', 'security'])
export const tokenPurpose = pgEnum("token_purpose", ['email_verify', 'password_reset', 'magic_link'])
export const workspacePlan = pgEnum("workspace_plan", ['free', 'team', 'business', 'enterprise'])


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
}, (table) => [
	unique("users_email_key").on(table.email),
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
}, (table) => [
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [users.id],
			name: "workspaces_created_by_fkey"
		}).onDelete("set null"),
	unique("workspaces_slug_key").on(table.slug),
	unique("workspaces_sso_domain_key").on(table.ssoDomain),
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
	unique("test_cases_project_id_number_key").on(table.projectId, table.number),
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
	unique("test_steps_test_case_id_position_key").on(table.testCaseId, table.position),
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
	unique("tags_project_id_name_key").on(table.projectId, table.name),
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
	unique("test_case_revisions_test_case_id_version_key").on(table.version, table.testCaseId),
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
	unique("accounts_provider_provider_account_id_key").on(table.providerAccountId, table.provider),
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
	unique("projects_workspace_id_key_key").on(table.workspaceId, table.key),
	check("projects_key_check", sql`key ~ '^[A-Za-z][A-Za-z0-9]{1,9}$'::citext`),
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
	primaryKey({ columns: [table.testCaseId, table.tagId], name: "test_case_tags_pkey"}),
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
	primaryKey({ columns: [table.projectId, table.entity], name: "project_counters_pkey"}),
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
	primaryKey({ columns: [table.userId, table.projectId], name: "project_stars_pkey"}),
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
	primaryKey({ columns: [table.workspaceId, table.userId], name: "workspace_members_pkey"}),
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
	primaryKey({ columns: [table.tokenHash, table.identifier], name: "verification_tokens_pkey"}),
]);
