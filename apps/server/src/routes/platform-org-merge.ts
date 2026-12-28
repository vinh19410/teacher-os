import {
	ORG_MERGE_STEP_MESSAGES,
	type OrgMergeAction,
	type OrgMergeDryRunResponse,
	type OrgMergeListResponse,
	type OrgMergeSourceListResponse,
	type OrgMergeStepErrorResponse,
	type OrgMergeStepResponse,
	type OrgMergeStudentPairCandidate,
	type OrgMergeUndoCheckResponse,
	orgMergeBatchRequestSchema,
	orgMergeDryRunRequestSchema,
	orgMergeFinishRequestSchema,
	orgMergeReleaseRequestSchema,
	orgMergeSourceSearchSchema,
	orgMergeUndoRequestSchema,
} from "@teacher-os/api/org-merge-contracts";
import { student } from "@teacher-os/db/schema/student";
import { sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { z } from "zod";
import type { Db } from "../app";
import { probeBatchAtomicity } from "../lib/org-merge/batch-atomicity-probe";
import type { MergeEnvironment } from "../lib/org-merge/blockers";
import {
	cancelStep,
	finishStep,
	STEP_CODES,
	type StepFailure,
	type StepResult,
	startMerge,
	startUndo,
} from "../lib/org-merge/merge-control";
import { planOrgMerge } from "../lib/org-merge/merge-run";
import {
	listMergeSources,
	readMergeStates,
} from "../lib/org-merge/merge-state";
import { releaseStep, resumeStep } from "../lib/org-merge/release";
import { checkRollback } from "../lib/org-merge/rollback-run";
import type { MergeScope } from "../lib/org-merge/rules";
import { findStudentPairCandidates } from "../lib/org-merge/student-pairs";
import { type AdminEnv, createRequireAdmin } from "../lib/require-admin";
import type { SessionUser } from "../session";

export interface PlatformOrgMergeDeps {
	getDb(): Db;
	getSessionUser(headers: Headers): Promise<SessionUser | null>;
	adminEmails: string[];
	adminOrigins: string | string[];
	/** Nơi nhận đăng ký từ website, để biết nó có đang trỏ vào nguồn không. */
	leadOrgId?: string;
	teacherEmails?: string[];
	now?: () => Date;
	/** Chỉ bật ở staging. Thiếu giá trị thì route không tồn tại. */
	batchProbeEnabled?: boolean;
}

type Step = "dry-run" | OrgMergeAction;

/**
 * Log của máy chủ chỉ ghi bước, kết quả và số đếm. Mã lô, mã trung tâm và mã người
 * dùng không vào log; vì đường dẫn cũng được ghi log nên các mã đó nằm trong body.
 */
function logStep(
	step: Step,
	outcome: string,
	counts: readonly { code: string; count: number }[] = [],
): void {
	console.info(JSON.stringify({ event: "org-merge", step, outcome, counts }));
}

/** Tên của hai hồ sơ trong mỗi cặp nghi trùng, để người duyệt nhận ra. */
async function pairCandidates(
	db: Db,
	scope: MergeScope,
): Promise<OrgMergeStudentPairCandidate[]> {
	const pairs = await findStudentPairCandidates(db, scope);
	if (pairs.length === 0) return [];
	const ids = pairs.flatMap((p) => [p.sourceStudentId, p.targetStudentId]);
	const rows = await db
		.select({ id: student.id, name: student.name, email: student.email })
		.from(student)
		.where(
			sql`${student.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
		);
	const people = new Map(rows.map((row) => [row.id, row]));
	const nameOf = (id: string) => people.get(id)?.name ?? "";
	const emailOf = (id: string) => people.get(id)?.email ?? "";
	return pairs.map((pair) => ({
		...pair,
		sourceName: nameOf(pair.sourceStudentId),
		sourceEmail: emailOf(pair.sourceStudentId),
		targetName: nameOf(pair.targetStudentId),
		targetEmail: emailOf(pair.targetStudentId),
	}));
}

/** Công cụ gộp của super admin. */
export function platformOrgMergeRoutes(deps: PlatformOrgMergeDeps) {
	const router = new Hono<AdminEnv>();
	const allowedOrigins = [deps.adminOrigins].flat();
	const now = () => deps.now?.() ?? new Date();
	const adminOf = async (c: Context) =>
		(await deps.getSessionUser(c.req.raw.headers))?.userId ?? null;
	const environment = (): MergeEnvironment => ({
		leadOrgId: deps.leadOrgId,
		teacherEmails: deps.teacherEmails,
		now: now(),
		clock: now,
	});

	router.use("*", createRequireAdmin(deps));
	router.use("*", async (c, next) => {
		if (c.req.method === "GET") return next();
		if (!allowedOrigins.includes(c.req.header("Origin") ?? "")) {
			return c.json({ error: "origin not allowed" }, 403);
		}
		return next();
	});
	// Lỗi của Drizzle kèm cả giá trị tham số, nên không được ghi nguyên văn. Khóa
	// vẫn còn; màn hình đọc lại trạng thái để biết lô đã chạy tới đâu.
	router.onError((err, c) => {
		console.error(
			JSON.stringify({ event: "org-merge", outcome: "error", error: err.name }),
		);
		return c.json<OrgMergeStepErrorResponse>(
			{
				error: ORG_MERGE_STEP_MESSAGES.OUTCOME_UNKNOWN,
				code: "OUTCOME_UNKNOWN",
				state: null,
			},
			500,
		);
	});

	const invalidBody = (c: Context) =>
		c.json({ error: "Dữ liệu gửi lên không hợp lệ." }, 400);
	async function readBody<T>(
		c: Context,
		schema: z.ZodType<T>,
	): Promise<T | null> {
		const parsed = schema.safeParse(await c.req.json().catch(() => null));
		return parsed.success ? parsed.data : null;
	}

	const stateOf = async (batchId: string) =>
		(await readMergeStates(deps.getDb(), now(), batchId))[0] ?? null;

	async function answer(
		c: Context,
		step: Step,
		batchId: string,
		result: StepResult,
	) {
		const state = await stateOf(batchId);
		if (result.ok && state) {
			logStep(step, "ok");
			return c.json<OrgMergeStepResponse>({ state });
		}
		const failure: StepFailure = result.ok
			? { ok: false, reason: "not-found" }
			: result;
		const code = STEP_CODES[failure.reason];
		const differences =
			"verification" in failure ? failure.verification.differences : undefined;
		const report = "report" in failure ? failure.report : undefined;
		const lateRows = "late" in failure ? failure.late : undefined;
		logStep(
			step,
			code,
			differences?.map(({ check, rows }) => ({ code: check, count: rows })) ??
				lateRows?.map(({ table, rows }) => ({ code: table, count: rows })) ??
				(report && "blockers" in report ? report.blockers : report?.reasons),
		);
		return c.json<OrgMergeStepErrorResponse>(
			{
				error: ORG_MERGE_STEP_MESSAGES[code],
				code,
				state,
				...(differences ? { differences } : {}),
				...(lateRows ? { lateRows } : {}),
				...(report && "blockers" in report ? { mergeReport: report } : {}),
				...(report && "reasons" in report ? { undoReport: report } : {}),
			},
			code === "MERGE_NOT_FOUND" ? 404 : 409,
		);
	}

	router.get("/", async (c) =>
		c.json<OrgMergeListResponse>({
			merges: await readMergeStates(deps.getDb(), now()),
		}),
	);

	router.get("/sources", async (c) =>
		c.json<OrgMergeSourceListResponse>(await listMergeSources(deps.getDb())),
	);

	// Tìm bằng POST: tên và email không được nằm trong đường dẫn, vì đường dẫn vào log.
	router.post("/sources", async (c) => {
		const body = await readBody(c, orgMergeSourceSearchSchema);
		if (!body) return invalidBody(c);
		return c.json<OrgMergeSourceListResponse>(
			await listMergeSources(deps.getDb(), body.search),
		);
	});

	router.post("/dry-run", async (c) => {
		const body = await readBody(c, orgMergeDryRunRequestSchema);
		if (!body) return invalidBody(c);
		const adminUserId = await adminOf(c);
		if (!adminUserId) return c.json({ error: "unauthorized" }, 401);
		const db = deps.getDb();
		const planned = await planOrgMerge(
			db,
			{ scope: body, adminUserId },
			environment(),
		);
		if (!planned.ok && planned.reason !== "blocked") {
			return answer(c, "dry-run", "", planned);
		}
		logStep("dry-run", planned.ok ? "ok" : "BLOCKED", planned.report.blockers);
		return c.json<OrgMergeDryRunResponse>({
			report: planned.report,
			check: planned.ok
				? { batchId: planned.batchId, expiresAt: planned.expiresAt }
				: null,
			studentPairs: await pairCandidates(db, body),
			state: planned.ok ? await stateOf(planned.batchId) : null,
		});
	});

	router.post("/apply", async (c) => {
		const body = await readBody(c, orgMergeBatchRequestSchema);
		if (!body) return invalidBody(c);
		const adminUserId = await adminOf(c);
		if (!adminUserId) return c.json({ error: "unauthorized" }, 401);
		const result = await startMerge(
			deps.getDb(),
			{ ...body, adminUserId },
			environment(),
		);
		return answer(c, "apply", body.batchId, result);
	});

	router.post("/finish", async (c) => {
		const body = await readBody(c, orgMergeFinishRequestSchema);
		if (!body) return invalidBody(c);
		const result = await finishStep(
			deps.getDb(),
			body.batchId,
			now(),
			body.acceptedChanges,
		);
		return answer(c, "finish", body.batchId, result);
	});

	router.post("/cancel", async (c) => {
		const body = await readBody(c, orgMergeBatchRequestSchema);
		if (!body) return invalidBody(c);
		const result = await cancelStep(deps.getDb(), body.batchId);
		return answer(c, "cancel", body.batchId, result);
	});

	router.post("/undo-check", async (c) => {
		const body = await readBody(c, orgMergeBatchRequestSchema);
		if (!body) return invalidBody(c);
		const checked = await checkRollback(deps.getDb(), body.batchId, now());
		if (!checked.ok) return answer(c, "undo-check", body.batchId, checked);
		const state = await stateOf(body.batchId);
		if (!state) {
			return answer(c, "undo-check", body.batchId, {
				ok: false,
				reason: "not-found",
			});
		}
		logStep("undo-check", checked.report.state, checked.report.reasons);
		return c.json<OrgMergeUndoCheckResponse>({
			report: checked.report,
			check: checked.checkId
				? { checkId: checked.checkId, expiresAt: checked.expiresAt }
				: null,
			details: checked.details,
			state,
		});
	});

	router.post("/undo", async (c) => {
		const body = await readBody(c, orgMergeUndoRequestSchema);
		if (!body) return invalidBody(c);
		const adminUserId = await adminOf(c);
		if (!adminUserId) return c.json({ error: "unauthorized" }, 401);
		const result = await startUndo(
			deps.getDb(),
			{ ...body, adminUserId },
			now(),
			now,
		);
		return answer(c, "undo", body.batchId, result);
	});

	router.post("/release", async (c) => {
		const body = await readBody(c, orgMergeReleaseRequestSchema);
		if (!body) return invalidBody(c);
		const adminUserId = await adminOf(c);
		if (!adminUserId) return c.json({ error: "unauthorized" }, 401);
		const result = await releaseStep(
			deps.getDb(),
			{ ...body, adminUserId },
			now(),
		);
		return answer(c, "release", body.batchId, result);
	});

	router.post("/resume", async (c) => {
		const body = await readBody(c, orgMergeBatchRequestSchema);
		if (!body) return invalidBody(c);
		const adminUserId = await adminOf(c);
		if (!adminUserId) return c.json({ error: "unauthorized" }, 401);
		const result = await resumeStep(
			deps.getDb(),
			{ ...body, adminUserId },
			now,
		);
		return answer(c, "resume", body.batchId, result);
	});

	/** Thử trên D1 thật xem một lô hỏng giữa chừng có để lại dòng nào không. */
	router.post("/batch-atomicity-probe", async (c) => {
		if (deps.batchProbeEnabled !== true) {
			return c.json({ error: "not found" }, 404);
		}
		return c.json(await probeBatchAtomicity(deps.getDb()));
	});

	return router;
}
