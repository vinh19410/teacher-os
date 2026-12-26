import { randomUUID } from "node:crypto";
import type { Client, InValue } from "@libsql/client";
import {
	d1Query,
	redactSensitive,
} from "@teacher-os/db/audit/orphan-materials";
import {
	PROD_D1_NAME_REGEX,
	STAGING_D1_NAME_REGEX,
} from "@teacher-os/db/seed/vocab-library";
import { hashPassword, verifyPassword } from "better-auth/crypto";

export const MIN_ADMIN_PASSWORD_LENGTH = 8;
export const DEFAULT_ADMIN_DISPLAY_NAME = "Quản trị viên";

const D1_UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUIRED_AUTH_TABLES = ["user", "account", "session"] as const;
const REQUIRED_USER_COLUMNS = [
	"id",
	"email",
	"email_verified",
	"role",
] as const;
const REQUIRED_ACCOUNT_COLUMNS = [
	"id",
	"account_id",
	"provider_id",
	"user_id",
	"password",
] as const;

export interface AdminProvisionSqlStatement {
	sql: string;
	args?: unknown[];
}

export interface AdminProvisionSqlRunner {
	queryRows(
		sql: string,
		params?: unknown[],
	): Promise<Array<Record<string, unknown>>>;
	run(statements: AdminProvisionSqlStatement[]): Promise<void>;
}

export interface AdminAuditAccountEntry {
	email: string;
	inAllowlist: boolean;
	exists: boolean;
	duplicateUserCount: number;
	userId: string | null;
	name: string | null;
	role: string | null;
	emailVerified: boolean;
	providers: string[];
	credentialRowCount: number;
	hasCredentialPassword: boolean;
	activeSessionCount: number;
	readyForAdminLogin: boolean;
}

export interface AdminAuditReport {
	adminEmails: string[];
	accounts: AdminAuditAccountEntry[];
	unlistedAdminCount: number;
	auditedAtMs: number;
}

export type AdminUserAction = "create" | "promote" | "update_name" | "noop";
export type AdminCredentialAction =
	| "insert"
	| "update_password"
	| "keep_existing"
	| "none";

export interface ProvisionAdminPreimage {
	capturedAt: string;
	targetEmail: string;
	user: {
		id: string;
		name: string;
		email: string;
		role: string | null;
		emailVerified: boolean;
	} | null;
	accounts: Array<{
		id: string;
		accountId: string;
		providerId: string;
		hasPassword: boolean;
	}>;
	activeSessionCount: number;
}

export interface ProvisionAdminPlan {
	email: string;
	targetUserId: string;
	targetName: string;
	targetCredentialAccountId: string | null;
	userAction: AdminUserAction;
	credentialAction: AdminCredentialAction;
	revokeSessions: boolean;
	willWrite: boolean;
	preimage: ProvisionAdminPreimage;
	consumed?: boolean;
}

export interface VerifyProvisionedAdminResult {
	ok: boolean;
	userId: string;
	role: string | null;
	emailVerified: boolean;
	credentialRowCount: number;
	hasCredentialPassword: boolean;
	sessionCount: number;
	mismatches: string[];
}

export function parseAllowlistEmails(raw: string | undefined): string[] {
	const seen = new Set<string>();
	const result: string[] = [];
	for (const part of (raw ?? "").split(",")) {
		const cleaned = part.trim().toLowerCase();
		if (!cleaned || seen.has(cleaned)) continue;
		seen.add(cleaned);
		result.push(cleaned);
	}
	return result;
}

export function normalizeAdminEmail(raw: string): string {
	const normalized = raw.trim().toLowerCase();
	if (!normalized || normalized.length > 254) {
		throw new Error("Invalid admin email: empty or exceeds 254 characters.");
	}
	for (let i = 0; i < normalized.length; i += 1) {
		const code = normalized.charCodeAt(i);
		if (code <= 0x20 || code === 0x7f) {
			throw new Error(
				"Invalid admin email: must not contain whitespace or control characters.",
			);
		}
	}
	const atIdx = normalized.indexOf("@");
	if (atIdx <= 0 || atIdx !== normalized.lastIndexOf("@")) {
		throw new Error("Invalid admin email: expected local@domain format.");
	}
	const local = normalized.slice(0, atIdx);
	const domain = normalized.slice(atIdx + 1);
	if (
		!local ||
		!domain?.includes(".") ||
		domain.startsWith(".") ||
		domain.endsWith(".")
	) {
		throw new Error("Invalid admin email: expected valid domain.");
	}
	return normalized;
}

export function maskEmailForPublicLogs(email: string): string {
	const trimmed = email.trim().toLowerCase();
	const atIdx = trimmed.indexOf("@");
	if (atIdx <= 0) return "***";
	const local = trimmed.slice(0, atIdx);
	const domain = trimmed.slice(atIdx + 1);
	const visibleCount = local.length <= 2 ? 1 : 2;
	return `${local.slice(0, visibleCount)}***@${domain}`;
}

export function scrubSecrets(
	text: string,
	secrets: readonly (string | undefined | null)[],
): string {
	const nonEmpty: string[] = [];
	for (const s of secrets) {
		if (typeof s === "string" && s.length > 0) {
			nonEmpty.push(s);
		}
	}
	// Scrub exact raw values (including leading/trailing whitespace) longest-first
	// before redactSensitive trims them, so whitespace-padded passwords never leak padding.
	let output = text;
	const rawSorted = [...nonEmpty]
		.filter((s) => s.length >= 4)
		.sort((a, b) => b.length - a.length);
	for (const rawSecret of rawSorted) {
		output = output.split(rawSecret).join("[REDACTED]");
	}
	return redactSensitive(output, nonEmpty);
}

function toBooleanFlag(value: unknown): boolean {
	return value === true || value === 1 || value === "1" || value === "true";
}

function toIntCount(value: unknown): number {
	const n = Number(value);
	return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

async function probeAuthSchema(options: {
	accountId: string;
	databaseId: string;
	apiToken: string;
	fetchImpl?: typeof fetch;
	timeoutMs?: number;
}): Promise<{
	hasSchema: boolean;
	missingItems: string[];
	probeError?: string;
}> {
	try {
		const tableRows = await d1Query({
			accountId: options.accountId,
			databaseId: options.databaseId,
			apiToken: options.apiToken,
			sql: "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('user','account','session')",
			fetchImpl: options.fetchImpl,
			timeoutMs: options.timeoutMs,
		});
		const presentTables = new Set(tableRows.map((r) => String(r.name)));
		const missingItems: string[] = [];
		for (const table of REQUIRED_AUTH_TABLES) {
			if (!presentTables.has(table)) {
				missingItems.push(table);
			}
		}
		if (missingItems.length > 0) {
			return { hasSchema: false, missingItems };
		}

		const [userCols, accountCols] = await Promise.all([
			d1Query({
				accountId: options.accountId,
				databaseId: options.databaseId,
				apiToken: options.apiToken,
				sql: "PRAGMA table_info(user)",
				fetchImpl: options.fetchImpl,
				timeoutMs: options.timeoutMs,
			}),
			d1Query({
				accountId: options.accountId,
				databaseId: options.databaseId,
				apiToken: options.apiToken,
				sql: "PRAGMA table_info(account)",
				fetchImpl: options.fetchImpl,
				timeoutMs: options.timeoutMs,
			}),
		]);
		const userColSet = new Set(userCols.map((c) => String(c.name)));
		for (const col of REQUIRED_USER_COLUMNS) {
			if (!userColSet.has(col)) missingItems.push(`user.${col}`);
		}
		const accountColSet = new Set(accountCols.map((c) => String(c.name)));
		for (const col of REQUIRED_ACCOUNT_COLUMNS) {
			if (!accountColSet.has(col)) missingItems.push(`account.${col}`);
		}
		return {
			hasSchema: missingItems.length === 0,
			missingItems,
		};
	} catch (err) {
		return {
			hasSchema: false,
			missingItems: [...REQUIRED_AUTH_TABLES],
			probeError: scrubSecrets(
				err instanceof Error ? err.message : String(err),
				[options.apiToken, options.accountId, options.databaseId],
			),
		};
	}
}

export async function resolveAuthD1Database(options: {
	stage: "staging" | "prod";
	accountId: string;
	apiToken: string;
	explicitDatabaseId?: string;
	fetchImpl?: typeof fetch;
	timeoutMs?: number;
}): Promise<{ id: string; name: string }> {
	if (options.stage !== "staging" && options.stage !== "prod") {
		throw new Error(
			`Unsupported D1 stage "${String(options.stage)}": expected "staging" or "prod".`,
		);
	}
	const fetchFn = options.fetchImpl ?? fetch;
	const timeoutMs = options.timeoutMs ?? 20_000;
	const secrets = [options.apiToken, options.accountId];
	const explicitId = options.explicitDatabaseId?.trim();

	if (explicitId) {
		if (!D1_UUID_REGEX.test(explicitId)) {
			throw new Error(
				`Invalid explicit ${options.stage} D1 database UUID format.`,
			);
		}
		const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(options.accountId)}/d1/database/${encodeURIComponent(explicitId)}`;
		const res = await fetchFn(url, {
			method: "GET",
			headers: { authorization: `Bearer ${options.apiToken}` },
			signal: AbortSignal.timeout(timeoutMs),
		});
		const raw = await res.text();
		let payload: {
			success?: boolean;
			errors?: Array<{ message?: string }>;
			result?: { uuid?: string; name?: string };
		};
		try {
			payload = JSON.parse(raw) as typeof payload;
		} catch {
			throw new Error(
				scrubSecrets(
					`D1 get ${options.stage} database failed (${res.status}): invalid JSON`,
					[...secrets, explicitId],
				),
			);
		}
		if (!res.ok || payload.success !== true || !payload.result?.name) {
			const errMsg =
				payload.errors?.map((e) => e.message ?? "error").join("; ") ??
				`HTTP ${res.status}`;
			throw new Error(
				scrubSecrets(
					`D1 get ${options.stage} database failed (${res.status}): ${errMsg}`,
					[...secrets, explicitId],
				),
			);
		}
		const dbName = payload.result.name;
		if (options.stage === "staging" && PROD_D1_NAME_REGEX.test(dbName)) {
			throw new Error(
				`Refusing production-like D1 database "${dbName}" for stage "staging".`,
			);
		}
		if (options.stage === "prod" && /-staging-/i.test(dbName)) {
			throw new Error(
				`Refusing staging-like D1 database "${dbName}" for stage "prod".`,
			);
		}
		const probe = await probeAuthSchema({
			accountId: options.accountId,
			databaseId: explicitId,
			apiToken: options.apiToken,
			fetchImpl: fetchFn,
			timeoutMs,
		});
		if (probe.probeError) {
			throw new Error(
				scrubSecrets(
					`Schema probe failed for ${options.stage} D1 "${dbName}": ${probe.probeError}`,
					[...secrets, explicitId],
				),
			);
		}
		if (!probe.hasSchema) {
			throw new Error(
				`${options.stage} D1 database "${dbName}" is missing required auth schema: [${probe.missingItems.join(", ")}]`,
			);
		}
		return { id: explicitId, name: dbName };
	}

	const stageRegex =
		options.stage === "staging" ? STAGING_D1_NAME_REGEX : PROD_D1_NAME_REGEX;
	const accumulated: Array<{ uuid: string; name: string }> = [];
	const perPage = 100;
	for (let page = 1; page <= 20; page++) {
		const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(options.accountId)}/d1/database?per_page=${perPage}&page=${page}`;
		const res = await fetchFn(url, {
			method: "GET",
			headers: { authorization: `Bearer ${options.apiToken}` },
			signal: AbortSignal.timeout(timeoutMs),
		});
		const raw = await res.text();
		let payload: {
			success?: boolean;
			errors?: Array<{ message?: string }>;
			result?: Array<{ uuid?: string; name?: string }>;
			result_info?: { total_pages?: number };
		};
		try {
			payload = JSON.parse(raw) as typeof payload;
		} catch {
			throw new Error(
				scrubSecrets(
					`D1 list databases failed (${res.status}): invalid JSON`,
					secrets,
				),
			);
		}
		if (!res.ok || payload.success !== true) {
			const errMsg =
				payload.errors?.map((e) => e.message ?? "error").join("; ") ??
				`HTTP ${res.status}`;
			throw new Error(
				scrubSecrets(
					`D1 list databases failed (${res.status}): ${errMsg}`,
					secrets,
				),
			);
		}
		const entries = Array.isArray(payload.result) ? payload.result : [];
		for (const entry of entries) {
			if (typeof entry.uuid === "string" && typeof entry.name === "string") {
				accumulated.push({ uuid: entry.uuid, name: entry.name });
			}
		}
		const totalPages = payload.result_info?.total_pages;
		if (typeof totalPages === "number" && page >= totalPages) break;
		if (entries.length === 0) break;
		if (typeof totalPages !== "number" && entries.length < perPage) break;
	}

	let candidates = accumulated.filter(
		(db) => D1_UUID_REGEX.test(db.uuid) && stageRegex.test(db.name),
	);
	let lastProbeError: string | undefined;
	if (candidates.length > 1) {
		const withSchema: Array<{ uuid: string; name: string }> = [];
		for (const candidate of candidates) {
			const probe = await probeAuthSchema({
				accountId: options.accountId,
				databaseId: candidate.uuid,
				apiToken: options.apiToken,
				fetchImpl: fetchFn,
				timeoutMs,
			});
			if (probe.probeError) lastProbeError = probe.probeError;
			if (probe.hasSchema) withSchema.push(candidate);
		}
		if (withSchema.length >= 1) {
			candidates = withSchema;
		}
	}

	const [match] = candidates;
	if (candidates.length !== 1 || !match) {
		const seenNames = accumulated
			.map((e) => e.name)
			.filter((name) => name.startsWith("teacher-os-database-"));
		throw new Error(
			scrubSecrets(
				`Expected exactly 1 ${options.stage} D1 database matching ${stageRegex}, found ${candidates.length}. Seen: [${seenNames.join(", ")}]${lastProbeError ? ` (last probe error: ${lastProbeError})` : ""}`,
				secrets,
			),
		);
	}

	const finalProbe = await probeAuthSchema({
		accountId: options.accountId,
		databaseId: match.uuid,
		apiToken: options.apiToken,
		fetchImpl: fetchFn,
		timeoutMs,
	});
	if (finalProbe.probeError) {
		throw new Error(
			scrubSecrets(
				`Schema probe failed for ${options.stage} D1 "${match.name}": ${finalProbe.probeError}`,
				[...secrets, match.uuid],
			),
		);
	}
	if (!finalProbe.hasSchema) {
		throw new Error(
			`${options.stage} D1 database "${match.name}" is missing required auth schema: [${finalProbe.missingItems.join(", ")}]`,
		);
	}
	return { id: match.uuid, name: match.name };
}

export function createD1AdminProvisionRunner(options: {
	accountId: string;
	databaseId: string;
	apiToken: string;
	extraSecrets?: readonly (string | undefined | null)[];
	fetchImpl?: typeof fetch;
	timeoutMs?: number;
}): AdminProvisionSqlRunner {
	const fetchFn = options.fetchImpl ?? fetch;
	const timeoutMs = options.timeoutMs ?? 20_000;
	const secrets = [
		options.apiToken,
		options.accountId,
		options.databaseId,
		...(options.extraSecrets ?? []),
	];
	const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(options.accountId)}/d1/database/${encodeURIComponent(options.databaseId)}/query`;

	return {
		async queryRows(sql, params) {
			try {
				return await d1Query({
					accountId: options.accountId,
					databaseId: options.databaseId,
					apiToken: options.apiToken,
					sql,
					params,
					fetchImpl: fetchFn,
					timeoutMs,
				});
			} catch (err) {
				throw new Error(
					scrubSecrets(
						err instanceof Error ? err.message : String(err),
						secrets,
					),
				);
			}
		},
		async run(statements) {
			// Single-attempt write per statement (no blind retry on non-idempotent mutations).
			for (const stmt of statements) {
				const body: { sql: string; params?: unknown[] } = { sql: stmt.sql };
				if (stmt.args && stmt.args.length > 0) {
					body.params = stmt.args;
				}
				try {
					const res = await fetchFn(endpoint, {
						method: "POST",
						headers: {
							authorization: `Bearer ${options.apiToken}`,
							"content-type": "application/json",
						},
						body: JSON.stringify(body),
						signal: AbortSignal.timeout(timeoutMs),
					});
					const raw = await res.text();
					let payload: {
						success?: boolean;
						errors?: Array<{ message?: string }>;
					};
					try {
						payload = JSON.parse(raw) as typeof payload;
					} catch {
						throw new Error(
							`D1 write failed (${res.status}): invalid JSON response`,
						);
					}
					if (!res.ok || payload.success !== true) {
						const errMsg =
							payload.errors?.map((e) => e.message ?? "error").join("; ") ??
							`HTTP ${res.status}`;
						throw new Error(`D1 write failed (${res.status}): ${errMsg}`);
					}
				} catch (err) {
					throw new Error(
						scrubSecrets(
							err instanceof Error ? err.message : String(err),
							secrets,
						),
					);
				}
			}
		},
	};
}

export function createLibsqlAdminProvisionRunner(
	client: Client,
): AdminProvisionSqlRunner {
	return {
		async queryRows(sql, params) {
			const res = await client.execute({
				sql,
				args: (params ?? []) as InValue[],
			});
			return res.rows.map((row) => ({ ...row }) as Record<string, unknown>);
		},
		async run(statements) {
			if (statements.length === 0) return;
			await client.batch(
				statements.map((stmt) => ({
					sql: stmt.sql,
					args: (stmt.args ?? []) as InValue[],
				})),
				"write",
			);
		},
	};
}

interface ParsedUserRow {
	id: string;
	name: string;
	email: string;
	role: string | null;
	emailVerified: boolean;
}

interface ParsedAccountRow {
	id: string;
	accountId: string;
	providerId: string;
	hasPassword: boolean;
}

async function queryUsersByNormalizedEmail(
	runner: AdminProvisionSqlRunner,
	normalizedEmail: string,
): Promise<ParsedUserRow[]> {
	const rows = await runner.queryRows(
		"SELECT id, name, email, role, email_verified FROM user WHERE lower(trim(email)) = ?",
		[normalizedEmail],
	);
	return rows.map((row) => ({
		id: String(row.id),
		name: String(row.name ?? ""),
		email: String(row.email ?? ""),
		role: row.role === null || row.role === undefined ? null : String(row.role),
		emailVerified: toBooleanFlag(row.email_verified),
	}));
}

async function queryAccountsForUser(
	runner: AdminProvisionSqlRunner,
	userId: string,
): Promise<ParsedAccountRow[]> {
	// Never select raw account.password — only project a boolean presence flag.
	const rows = await runner.queryRows(
		"SELECT id, account_id, provider_id, CASE WHEN password IS NOT NULL AND length(password) > 0 THEN 1 ELSE 0 END AS has_password FROM account WHERE user_id = ? ORDER BY provider_id, id",
		[userId],
	);
	return rows.map((row) => ({
		id: String(row.id),
		accountId: String(row.account_id),
		providerId: String(row.provider_id),
		hasPassword: toBooleanFlag(row.has_password),
	}));
}

async function queryActiveSessionCount(
	runner: AdminProvisionSqlRunner,
	userId: string,
	nowMs: number,
): Promise<number> {
	// Never select session.token — only aggregate count.
	const rows = await runner.queryRows(
		"SELECT COUNT(*) AS n FROM session WHERE user_id = ? AND expires_at > ?",
		[userId, nowMs],
	);
	return toIntCount(rows[0]?.n);
}

export async function auditAdminAccounts(
	runner: AdminProvisionSqlRunner,
	options: {
		adminEmails: readonly string[];
		targetEmail?: string;
		nowMs?: number;
	},
): Promise<AdminAuditReport> {
	const nowMs = options.nowMs ?? Date.now();
	const allowlist = parseAllowlistEmails(options.adminEmails.join(","));
	const allowSet = new Set(allowlist);
	const emailsToAudit = [...allowlist];

	if (options.targetEmail?.trim()) {
		const normalizedTarget = normalizeAdminEmail(options.targetEmail);
		if (!allowSet.has(normalizedTarget)) {
			emailsToAudit.push(normalizedTarget);
		}
	}

	const accounts: AdminAuditAccountEntry[] = [];
	for (const email of emailsToAudit) {
		const inAllowlist = allowSet.has(email);
		const userRows = await queryUsersByNormalizedEmail(runner, email);
		if (userRows.length === 0) {
			accounts.push({
				email,
				inAllowlist,
				exists: false,
				duplicateUserCount: 0,
				userId: null,
				name: null,
				role: null,
				emailVerified: false,
				providers: [],
				credentialRowCount: 0,
				hasCredentialPassword: false,
				activeSessionCount: 0,
				readyForAdminLogin: false,
			});
			continue;
		}
		if (userRows.length > 1) {
			accounts.push({
				email,
				inAllowlist,
				exists: true,
				duplicateUserCount: userRows.length,
				userId: null,
				name: null,
				role: null,
				emailVerified: false,
				providers: [],
				credentialRowCount: 0,
				hasCredentialPassword: false,
				activeSessionCount: 0,
				readyForAdminLogin: false,
			});
			continue;
		}

		const userRow = userRows[0] as ParsedUserRow;
		const [accountRows, activeSessionCount] = await Promise.all([
			queryAccountsForUser(runner, userRow.id),
			queryActiveSessionCount(runner, userRow.id, nowMs),
		]);
		const providers = [...new Set(accountRows.map((a) => a.providerId))].sort();
		const credentialRows = accountRows.filter(
			(a) => a.providerId === "credential",
		);
		const hasCredentialPassword = credentialRows.some((a) => a.hasPassword);
		const readyForAdminLogin =
			inAllowlist &&
			userRow.email === email &&
			userRow.role === "admin" &&
			userRow.emailVerified &&
			(hasCredentialPassword || providers.includes("google"));

		accounts.push({
			email,
			inAllowlist,
			exists: true,
			duplicateUserCount: 1,
			userId: userRow.id,
			name: userRow.name,
			role: userRow.role,
			emailVerified: userRow.emailVerified,
			providers,
			credentialRowCount: credentialRows.length,
			hasCredentialPassword,
			activeSessionCount,
			readyForAdminLogin,
		});
	}

	const adminRoleRows = await runner.queryRows(
		"SELECT id, email FROM user WHERE role = 'admin'",
	);
	let unlistedAdminCount = 0;
	for (const row of adminRoleRows) {
		const rowEmail = String(row.email ?? "")
			.trim()
			.toLowerCase();
		if (!allowSet.has(rowEmail)) {
			unlistedAdminCount += 1;
		}
	}

	return {
		adminEmails: allowlist,
		accounts,
		unlistedAdminCount,
		auditedAtMs: nowMs,
	};
}

export async function buildProvisionAdminPlan(
	runner: AdminProvisionSqlRunner,
	options: {
		email: string;
		name?: string;
		explicitName?: boolean;
		adminEmails: readonly string[];
		hasBootstrapPassword: boolean;
		nowMs?: number;
	},
): Promise<ProvisionAdminPlan> {
	const nowMs = options.nowMs ?? Date.now();
	const normalizedEmail = normalizeAdminEmail(options.email);
	const allowlist = parseAllowlistEmails(options.adminEmails.join(","));
	if (allowlist.length === 0 || !allowlist.includes(normalizedEmail)) {
		throw new Error(
			"Refusing to provision admin account: email is not in ADMIN_EMAILS allowlist.",
		);
	}

	const userRows = await queryUsersByNormalizedEmail(runner, normalizedEmail);
	if (userRows.length > 1) {
		throw new Error(
			`Corrupt database state: found ${userRows.length} duplicate user rows for this email.`,
		);
	}

	const existingUser = userRows[0] ?? null;
	if (!existingUser) {
		if (!options.hasBootstrapPassword) {
			throw new Error(
				"Missing ADMIN_BOOTSTRAP_PASSWORD: required to create or add email/password credentials for a non-Google admin account.",
			);
		}
		const targetUserId = randomUUID();
		const targetName = options.name?.trim() || DEFAULT_ADMIN_DISPLAY_NAME;
		return {
			email: normalizedEmail,
			targetUserId,
			targetName,
			targetCredentialAccountId: null,
			userAction: "create",
			credentialAction: "insert",
			revokeSessions: false,
			willWrite: true,
			preimage: {
				capturedAt: new Date(nowMs).toISOString(),
				targetEmail: normalizedEmail,
				user: null,
				accounts: [],
				activeSessionCount: 0,
			},
		};
	}

	const [accountRows, activeSessionCount] = await Promise.all([
		queryAccountsForUser(runner, existingUser.id),
		queryActiveSessionCount(runner, existingUser.id, nowMs),
	]);
	const credentialRows = accountRows.filter(
		(a) => a.providerId === "credential",
	);
	if (credentialRows.length > 1) {
		throw new Error(
			`Corrupt database state: found ${credentialRows.length} duplicate credential account rows for user.`,
		);
	}
	const existingCredential = credentialRows[0] ?? null;
	const hasGoogleProvider = accountRows.some((a) => a.providerId === "google");

	const requestedName = options.name?.trim();
	const explicitNameChange =
		Boolean(options.explicitName) &&
		Boolean(requestedName) &&
		requestedName !== existingUser.name;
	const needsEmailNormalization = existingUser.email !== normalizedEmail;

	let userAction: AdminUserAction;
	let targetName = existingUser.name;
	if (
		existingUser.role !== "admin" ||
		!existingUser.emailVerified ||
		needsEmailNormalization
	) {
		userAction = "promote";
		if (options.explicitName && requestedName) {
			targetName = requestedName;
		}
	} else if (explicitNameChange && requestedName) {
		userAction = "update_name";
		targetName = requestedName;
	} else {
		userAction = "noop";
	}

	let credentialAction: AdminCredentialAction;
	if (options.hasBootstrapPassword) {
		credentialAction = existingCredential ? "update_password" : "insert";
	} else if (existingCredential?.hasPassword) {
		credentialAction = "keep_existing";
	} else if (hasGoogleProvider) {
		credentialAction = "none";
	} else {
		throw new Error(
			"Missing ADMIN_BOOTSTRAP_PASSWORD: required to create or add email/password credentials for a non-Google admin account.",
		);
	}

	const revokeSessions =
		userAction === "promote" ||
		credentialAction === "insert" ||
		credentialAction === "update_password";
	const willWrite =
		userAction !== "noop" ||
		credentialAction === "insert" ||
		credentialAction === "update_password";

	return {
		email: normalizedEmail,
		targetUserId: existingUser.id,
		targetName,
		targetCredentialAccountId: existingCredential?.id ?? null,
		userAction,
		credentialAction,
		revokeSessions,
		willWrite,
		preimage: {
			capturedAt: new Date(nowMs).toISOString(),
			targetEmail: normalizedEmail,
			user: {
				id: existingUser.id,
				name: existingUser.name,
				email: existingUser.email,
				role: existingUser.role,
				emailVerified: existingUser.emailVerified,
			},
			accounts: accountRows,
			activeSessionCount,
		},
	};
}

export async function applyProvisionAdminPlan(
	runner: AdminProvisionSqlRunner,
	plan: ProvisionAdminPlan,
	options?: {
		bootstrapPassword?: string;
		nowMs?: number;
		hashPasswordImpl?: (password: string) => Promise<string>;
		verifyPasswordImpl?: (data: {
			hash: string;
			password: string;
		}) => Promise<boolean>;
	},
): Promise<{ statementsExecuted: number }> {
	if (plan.consumed) {
		throw new Error(
			"ProvisionAdminPlan has already been applied; build a fresh plan before retrying.",
		);
	}
	plan.consumed = true;

	const needsPassword =
		plan.credentialAction === "insert" ||
		plan.credentialAction === "update_password";
	const password = options?.bootstrapPassword;
	let passwordHash = "";

	if (needsPassword) {
		if (
			typeof password !== "string" ||
			password.length < MIN_ADMIN_PASSWORD_LENGTH ||
			password.trim().length < MIN_ADMIN_PASSWORD_LENGTH
		) {
			throw new Error(
				`Invalid ADMIN_BOOTSTRAP_PASSWORD: must be at least ${MIN_ADMIN_PASSWORD_LENGTH} non-whitespace characters.`,
			);
		}
		const hashFn = options?.hashPasswordImpl ?? hashPassword;
		const verifyFn = options?.verifyPasswordImpl ?? verifyPassword;
		try {
			passwordHash = await hashFn(password);
			const verified = await verifyFn({ hash: passwordHash, password });
			if (!verified) {
				throw new Error("Self-verification of hashed password failed.");
			}
		} catch (err) {
			throw new Error(
				scrubSecrets(err instanceof Error ? err.message : String(err), [
					password,
					passwordHash,
				]),
			);
		}
	}

	const nowMs = options?.nowMs ?? Date.now();
	const statements: AdminProvisionSqlStatement[] = [];

	const credentialStatements: AdminProvisionSqlStatement[] = [];
	if (plan.credentialAction === "insert") {
		credentialStatements.push({
			sql: "INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (?, ?, 'credential', ?, ?, ?, ?)",
			args: [
				randomUUID(),
				plan.targetUserId,
				plan.targetUserId,
				passwordHash,
				nowMs,
				nowMs,
			],
		});
	} else if (plan.credentialAction === "update_password") {
		if (!plan.targetCredentialAccountId) {
			throw new Error(
				"Missing targetCredentialAccountId for update_password action.",
			);
		}
		credentialStatements.push({
			sql: "UPDATE account SET password = ?, updated_at = ? WHERE id = ? AND user_id = ? AND provider_id = 'credential'",
			args: [
				passwordHash,
				nowMs,
				plan.targetCredentialAccountId,
				plan.targetUserId,
			],
		});
	}

	const sessionStatements: AdminProvisionSqlStatement[] = [];
	if (plan.revokeSessions) {
		sessionStatements.push({
			sql: "DELETE FROM session WHERE user_id = ?",
			args: [plan.targetUserId],
		});
	}

	if (plan.userAction === "create") {
		// Create user first because account.user_id references user.id.
		statements.push({
			sql: "INSERT INTO user (id, name, email, email_verified, role, created_at, updated_at) VALUES (?, ?, ?, 1, 'admin', ?, ?)",
			args: [plan.targetUserId, plan.targetName, plan.email, nowMs, nowMs],
		});
		statements.push(...credentialStatements, ...sessionStatements);
	} else {
		// On existing users over non-transactional D1 REST, revoke active sessions
		// and update credentials before promoting role/verified status so partial
		// failure never leaves an old session or unrotated password with admin role.
		statements.push(...sessionStatements, ...credentialStatements);
		if (plan.userAction === "promote") {
			statements.push({
				sql: "UPDATE user SET email = ?, role = 'admin', email_verified = 1, name = ?, updated_at = ? WHERE id = ?",
				args: [plan.email, plan.targetName, nowMs, plan.targetUserId],
			});
		} else if (plan.userAction === "update_name") {
			statements.push({
				sql: "UPDATE user SET name = ?, updated_at = ? WHERE id = ?",
				args: [plan.targetName, nowMs, plan.targetUserId],
			});
		}
	}

	if (statements.length === 0) {
		return { statementsExecuted: 0 };
	}

	try {
		await runner.run(statements);
	} catch (err) {
		throw new Error(
			scrubSecrets(err instanceof Error ? err.message : String(err), [
				password,
				passwordHash,
			]),
		);
	}
	return { statementsExecuted: statements.length };
}

export async function verifyProvisionedAdmin(
	runner: AdminProvisionSqlRunner,
	plan: ProvisionAdminPlan,
): Promise<VerifyProvisionedAdminResult> {
	const userRows = await queryUsersByNormalizedEmail(runner, plan.email);
	const mismatches: string[] = [];

	if (userRows.length !== 1) {
		mismatches.push(`expected 1 user row, found ${userRows.length}`);
		return {
			ok: false,
			userId: plan.targetUserId,
			role: null,
			emailVerified: false,
			credentialRowCount: 0,
			hasCredentialPassword: false,
			sessionCount: 0,
			mismatches,
		};
	}

	const userRow = userRows[0] as ParsedUserRow;
	if (userRow.id !== plan.targetUserId) {
		mismatches.push("user id mismatch");
	}
	if (userRow.email !== plan.email) {
		mismatches.push("expected normalized lowercase email");
	}
	if (userRow.role !== "admin") {
		mismatches.push(`expected role=admin, found ${String(userRow.role)}`);
	}
	if (!userRow.emailVerified) {
		mismatches.push("expected email_verified=1");
	}

	const accounts = await queryAccountsForUser(runner, userRow.id);
	const credentialRows = accounts.filter((a) => a.providerId === "credential");
	const hasCredentialPassword = credentialRows.some((a) => a.hasPassword);

	if (plan.credentialAction !== "none") {
		if (credentialRows.length !== 1) {
			mismatches.push(
				`expected 1 credential account row, found ${credentialRows.length}`,
			);
		}
		if (!hasCredentialPassword) {
			mismatches.push("expected non-empty credential password hash");
		}
	}

	const sessionRows = await runner.queryRows(
		"SELECT COUNT(*) AS n FROM session WHERE user_id = ?",
		[userRow.id],
	);
	const sessionCount = toIntCount(sessionRows[0]?.n);
	if (plan.revokeSessions && sessionCount !== 0) {
		mismatches.push(`expected 0 remaining sessions, found ${sessionCount}`);
	}

	return {
		ok: mismatches.length === 0,
		userId: userRow.id,
		role: userRow.role,
		emailVerified: userRow.emailVerified,
		credentialRowCount: credentialRows.length,
		hasCredentialPassword,
		sessionCount,
		mismatches,
	};
}

function formatEmail(email: string, publicLogs: boolean): string {
	return publicLogs ? maskEmailForPublicLogs(email) : email;
}

export function formatAdminAuditReport(
	report: AdminAuditReport,
	options?: { publicLogs?: boolean },
): string {
	const publicLogs = Boolean(options?.publicLogs);
	const lines: string[] = [
		`=== Admin Accounts Audit (${new Date(report.auditedAtMs).toISOString()}) ===`,
		`Allowlist count: ${report.adminEmails.length}`,
		`Unlisted DB admin count: ${report.unlistedAdminCount}`,
	];
	let userSeq = 0;
	for (const acc of report.accounts) {
		const emailLabel = formatEmail(acc.email, publicLogs);
		let userRef = "none";
		if (acc.userId) {
			userSeq += 1;
			userRef = publicLogs ? `user#${userSeq}` : acc.userId;
		}
		lines.push(
			`- email=${emailLabel} | inAllowlist=${acc.inAllowlist} | exists=${acc.exists} | duplicateUsers=${acc.duplicateUserCount} | user=${userRef} | role=${acc.role ?? "none"} | emailVerified=${acc.emailVerified} | providers=[${acc.providers.join(",")}] | credentialRows=${acc.credentialRowCount} | hasCredentialPassword=${acc.hasCredentialPassword} | activeSessions=${acc.activeSessionCount} | readyForAdminLogin=${acc.readyForAdminLogin}`,
		);
	}
	return `${lines.join("\n")}\n`;
}

export function formatProvisionAdminPlan(
	plan: ProvisionAdminPlan,
	options?: { publicLogs?: boolean },
): string {
	const publicLogs = Boolean(options?.publicLogs);
	const emailLabel = formatEmail(plan.email, publicLogs);
	const userRef = publicLogs ? "user#1" : plan.targetUserId;
	const credRef = plan.targetCredentialAccountId
		? publicLogs
			? "account#1"
			: plan.targetCredentialAccountId
		: "none";
	return `${[
		"=== Provision Admin Plan ===",
		`Target email: ${emailLabel}`,
		`Target user: ${userRef}`,
		`User action: ${plan.userAction}`,
		`Credential action: ${plan.credentialAction} (account=${credRef})`,
		`Revoke existing sessions: ${plan.revokeSessions}`,
		`Will write DB: ${plan.willWrite}`,
	].join("\n")}\n`;
}
