import { pgTable, unique, uuid, text, timestamp, index, foreignKey, integer, uniqueIndex, check, primaryKey, smallint, pgEnum } from "drizzle-orm/pg-core"
import { citext } from "./types"
import { sql } from "drizzle-orm"

export const environment = pgEnum("environment", ['production', 'staging', 'uat', 'development'])
export const memberRole = pgEnum("member_role", ['owner', 'admin', 'member', 'viewer'])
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
	unique("projects_workspace_id_key_key").on(table.workspaceId, table.key),
	check("projects_key_check", sql`key ~ '^[A-Za-z][A-Za-z0-9]{1,9}$'::citext`),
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
