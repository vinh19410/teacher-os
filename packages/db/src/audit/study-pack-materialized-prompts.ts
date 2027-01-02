/**
 * Audit read-only cho bảng `assignment_prompt` đã materialize từ `library_exercise`
 * (issue #1084 / TD-21).
 *
 * - Read-only tuyệt đối: interface `MaterializedPromptAuditRunner` chỉ khai báo
 *   `queryRows`, không có hàm ghi dữ liệu.
 * - Dùng `SUBSTR(ap.library_ref, 1, ?) = ?` thay cho `LIKE` để dấu `_` trong
 *   `library_exercise:` không bị SQLite hiểu thành ký tự đại diện đơn.
 * - Repo PUBLIC: `formatMaterializedPromptAuditReport(..., { publicLogs: true })`
 *   ẩn toàn bộ `org_id` thật thành `org#1`, `org#2`, ...
 */
import type { Client, InValue } from "@libsql/client";
import { d1Query } from "./orphan-materials";

export const DEFAULT_FIRST_STEP_GT2_LIBRARY_REF_PREFIX =
	"library_exercise:sysex-first-step-gt2-";
/** Mốc bắt đầu run promote `46251962133` ngày 2026-11-29 trên production. */
export const FIRST_STEP_GT2_PROMOTE_AT_ISO = "2026-11-29T10:22:01Z";
export const FIRST_STEP_GT2_PROMOTE_AT_MS = Date.parse(
	FIRST_STEP_GT2_PROMOTE_AT_ISO,
);
export const SAFE_LIBRARY_REF_PREFIX_REGEX = /^library_exercise:[a-z0-9-]+$/;

export const MATERIALIZED_PROMPTS_AUDIT_SQL = `
SELECT
	ap.org_id,
	COUNT(*) AS prompt_count,
	MIN(ap.created_at) AS min_created_at,
	MAX(ap.created_at) AS max_created_at,
	SUM(CASE WHEN ap.created_at < ? THEN 1 ELSE 0 END) AS pre_promote_count,
	SUM(CASE WHEN INSTR(ap.library_ref, '@superseded:') > 0 THEN 1 ELSE 0 END) AS superseded_count,
	SUM(CASE WHEN INSTR(ap.library_ref, '@superseded:') = 0 AND (
		ex.id IS NULL
		OR ap.skill <> ex.skill
		OR ap.part <> ex.part
		OR ap.type <> ex.type
		OR ap.title <> ex.title
		OR ap.band <> ex.band
		OR ap.level <> ex.level
		OR ap.intro <> ex.intro
		OR ap.passage <> ex.passage
		OR ap.transcript <> ex.transcript
		OR ap.audio_url <> TRIM(ex.audio_url)
		OR COALESCE(ap.audio_key, '') <> COALESCE(NULLIF(TRIM(COALESCE(ex.audio_key, '')), ''), '')
		OR COALESCE(ap.youtube_video, '') <> COALESCE(ex.youtube_video, '')
		OR ap.image_url <> TRIM(ex.image_url)
		OR ap.questions <> ex.questions
		OR ap.option_bank <> ex.option_bank
		OR ap.groups <> ex.groups
		OR ap.note <> ex.note
		OR ap.status <> 'ready'
	) THEN 1 ELSE 0 END) AS stale_active_count,
	SUM(CASE WHEN EXISTS (
		SELECT 1 FROM class_assignment ca WHERE ca.prompt_id = ap.id
	) THEN 1 ELSE 0 END) AS referenced_by_assignment_count,
	SUM(CASE WHEN EXISTS (
		SELECT 1 FROM quiz_attempt qa
		INNER JOIN class_assignment ca ON ca.id = qa.assignment_id
		WHERE ca.prompt_id = ap.id
	) THEN 1 ELSE 0 END) AS referenced_by_attempt_count
FROM assignment_prompt ap
LEFT JOIN study_pack_exercise ex
	ON ap.library_ref = 'library_exercise:' || ex.id
WHERE ap.library_ref IS NOT NULL
	AND SUBSTR(ap.library_ref, 1, ?) = ?
GROUP BY ap.org_id
ORDER BY min_created_at ASC, ap.org_id ASC
`;

export interface MaterializedPromptAuditRunner {
	queryRows(
		sql: string,
		params?: unknown[],
	): Promise<Array<Record<string, unknown>>>;
}

export interface MaterializedPromptAuditOrgSummary {
	orgId: string;
	promptCount: number;
	minCreatedAtMs: number;
	maxCreatedAtMs: number;
	prePromoteCount: number;
	supersededCount: number;
	staleActiveCount: number;
	referencedByAssignmentCount: number;
	referencedByAttemptCount: number;
}

export interface MaterializedPromptAuditTotals {
	orgCount: number;
	promptCount: number;
	prePromoteCount: number;
	supersededCount: number;
	staleActiveCount: number;
	referencedByAssignmentCount: number;
	referencedByAttemptCount: number;
}

export interface MaterializedPromptAuditReport {
	prefix: string;
	promoteCutoffIso: string;
	promoteCutoffMs: number;
	orgs: MaterializedPromptAuditOrgSummary[];
	totals: MaterializedPromptAuditTotals;
	hasPrePromoteRows: boolean;
	hasStaleActiveRows: boolean;
}

export function createLibsqlMaterializedPromptAuditRunner(
	client: Client,
): MaterializedPromptAuditRunner {
	return {
		async queryRows(
			sql: string,
			params?: unknown[],
		): Promise<Array<Record<string, unknown>>> {
			const res = await client.execute({
				sql,
				args: (params ?? []) as InValue[],
			});
			return res.rows.map((row) => ({ ...(row as Record<string, unknown>) }));
		},
	};
}

export function createD1MaterializedPromptAuditRunner(options: {
	accountId: string;
	databaseId: string;
	apiToken: string;
	fetchImpl?: typeof fetch;
	timeoutMs?: number;
}): MaterializedPromptAuditRunner {
	return {
		async queryRows(
			sql: string,
			params?: unknown[],
		): Promise<Array<Record<string, unknown>>> {
			return d1Query({
				accountId: options.accountId,
				databaseId: options.databaseId,
				apiToken: options.apiToken,
				sql,
				params,
				fetchImpl: options.fetchImpl,
				timeoutMs: options.timeoutMs,
			});
		},
	};
}

function toNonNegInt(value: unknown): number {
	const parsed = Number(value ?? 0);
	return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
}

export async function auditMaterializedStudyPackPrompts(
	runner: MaterializedPromptAuditRunner,
	options?: {
		prefix?: string;
		promoteCutoffMs?: number;
	},
): Promise<MaterializedPromptAuditReport> {
	const prefix = options?.prefix ?? DEFAULT_FIRST_STEP_GT2_LIBRARY_REF_PREFIX;
	if (!SAFE_LIBRARY_REF_PREFIX_REGEX.test(prefix)) {
		throw new Error(
			`Unsafe library_ref prefix "${prefix}": expected ${SAFE_LIBRARY_REF_PREFIX_REGEX}`,
		);
	}
	const promoteCutoffMs =
		options?.promoteCutoffMs ?? FIRST_STEP_GT2_PROMOTE_AT_MS;
	const promoteCutoffIso = new Date(promoteCutoffMs).toISOString();

	const rows = await runner.queryRows(MATERIALIZED_PROMPTS_AUDIT_SQL, [
		promoteCutoffMs,
		prefix.length,
		prefix,
	]);

	const orgs: MaterializedPromptAuditOrgSummary[] = rows.map((row) => ({
		orgId: String(row.org_id ?? ""),
		promptCount: toNonNegInt(row.prompt_count),
		minCreatedAtMs: toNonNegInt(row.min_created_at),
		maxCreatedAtMs: toNonNegInt(row.max_created_at),
		prePromoteCount: toNonNegInt(row.pre_promote_count),
		supersededCount: toNonNegInt(row.superseded_count),
		staleActiveCount: toNonNegInt(row.stale_active_count),
		referencedByAssignmentCount: toNonNegInt(
			row.referenced_by_assignment_count,
		),
		referencedByAttemptCount: toNonNegInt(row.referenced_by_attempt_count),
	}));

	const totals: MaterializedPromptAuditTotals = {
		orgCount: orgs.length,
		promptCount: 0,
		prePromoteCount: 0,
		supersededCount: 0,
		staleActiveCount: 0,
		referencedByAssignmentCount: 0,
		referencedByAttemptCount: 0,
	};
	for (const org of orgs) {
		totals.promptCount += org.promptCount;
		totals.prePromoteCount += org.prePromoteCount;
		totals.supersededCount += org.supersededCount;
		totals.staleActiveCount += org.staleActiveCount;
		totals.referencedByAssignmentCount += org.referencedByAssignmentCount;
		totals.referencedByAttemptCount += org.referencedByAttemptCount;
	}

	return {
		prefix,
		promoteCutoffIso,
		promoteCutoffMs,
		orgs,
		totals,
		hasPrePromoteRows: totals.prePromoteCount > 0,
		hasStaleActiveRows: totals.staleActiveCount > 0,
	};
}

function formatOptionalIso(ms: number): string {
	return ms > 0 ? new Date(ms).toISOString() : "n/a";
}

export function formatMaterializedPromptAuditReport(
	report: MaterializedPromptAuditReport,
	options?: { publicLogs?: boolean },
): string {
	const publicLogs = options?.publicLogs ?? true;
	const lines = [
		`prefix=${report.prefix}`,
		`orgs=${report.totals.orgCount} | total_prompts=${report.totals.promptCount} | pre_promote=${report.totals.prePromoteCount} | stale_active=${report.totals.staleActiveCount} | superseded=${report.totals.supersededCount} | referenced_assignments=${report.totals.referencedByAssignmentCount} | referenced_attempts=${report.totals.referencedByAttemptCount} | cutoff=${report.promoteCutoffIso}`,
	];

	for (const [idx, org] of report.orgs.entries()) {
		const orgLabel = publicLogs ? `org#${idx + 1}` : org.orgId;
		lines.push(
			`${orgLabel}: prompts=${org.promptCount} | pre_promote=${org.prePromoteCount} | stale_active=${org.staleActiveCount} | superseded=${org.supersededCount} | referenced_assignments=${org.referencedByAssignmentCount} | referenced_attempts=${org.referencedByAttemptCount} | min_created_at=${formatOptionalIso(org.minCreatedAtMs)} | max_created_at=${formatOptionalIso(org.maxCreatedAtMs)}`,
		);
	}

	return lines.join("\n");
}
