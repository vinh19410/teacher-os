import {
	ACCOUNT_ERROR_CODES,
	STUDENT_ERROR_CODES,
} from "@teacher-os/api/contracts";
import {
	FEEDBACK_ERROR_CODES,
	FEEDBACK_LIMITS,
	type FeedbackFormSnapshot,
	type FeedbackQuestionOption,
	type StudentFeedbackAnswerInput,
	type StudentFeedbackDismissResponse,
	type StudentFeedbackPendingItem,
	type StudentFeedbackPendingResponse,
	type StudentFeedbackSubmitResponse,
	studentFeedbackDismissSchema,
	studentFeedbackSubmitSchema,
} from "@teacher-os/api/feedback-contracts";
import {
	classTable,
	feedbackDispatch,
	feedbackForm,
	feedbackQuestion,
	feedbackResponse,
	feedbackResponseAnswer,
	organization,
} from "@teacher-os/db/schema/index";
import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppDeps } from "../app";
import { toFeedbackQuestionView } from "../lib/feedback/management-views";
import {
	FEEDBACK_D1_IN_ARRAY_CHUNK,
	reconcileStudentAutoFeedbackDispatches,
	toEpochMs,
} from "../lib/feedback/trigger-engine";
import { createStudentGuard, type StudentEnv } from "./student";

export type StudentFeedbackRouteDeps = Pick<
	AppDeps,
	| "getDb"
	| "getSessionUser"
	| "corsOrigin"
	| "adminEmails"
	| "teacherEmails"
	| "now"
>;

function isConstraintError(err: unknown): boolean {
	let current: unknown = err;
	for (let depth = 0; depth < 4 && current; depth += 1) {
		const msg =
			current instanceof Error
				? current.message
				: typeof current === "object" && "message" in current
					? String((current as { message?: unknown }).message ?? "")
					: String(current);
		if (
			/UNIQUE constraint failed|NOT NULL constraint failed|FOREIGN KEY constraint failed|CHECK constraint failed|SQLITE_CONSTRAINT/i.test(
				msg,
			)
		) {
			return true;
		}
		current =
			typeof current === "object" && current !== null && "cause" in current
				? (current as { cause?: unknown }).cause
				: null;
	}
	return false;
}

function toIsoRequired(value: Date | number | null | undefined): string {
	const ms = toEpochMs(value);
	return ms !== null ? new Date(ms).toISOString() : new Date(0).toISOString();
}

function parseTriggerContext(
	rawJson: string,
	fallbackClassName: string | null,
	orgName: string,
): StudentFeedbackPendingItem["triggerContext"] {
	let parsed: Record<string, unknown> = {};
	try {
		const obj: unknown = JSON.parse(rawJson);
		if (obj && typeof obj === "object" && !Array.isArray(obj)) {
			parsed = obj as Record<string, unknown>;
		}
	} catch {
		parsed = {};
	}
	return {
		...(parsed.triggerType === "session_milestone" ||
		parsed.triggerType === "course_end"
			? { triggerType: parsed.triggerType }
			: {}),
		...(typeof parsed.milestoneSessionNumber === "number"
			? { milestoneSessionNumber: parsed.milestoneSessionNumber }
			: {}),
		...(typeof parsed.className === "string"
			? { className: parsed.className }
			: fallbackClassName
				? { className: fallbackClassName }
				: {}),
		orgName,
	};
}

/**
 * Router Student Feedback (`/api/student/feedback/*`):
 * - Bảo vệ bởi session role `student` + `emailVerified` + `createStudentGuard` (cô lập `x-student-org-id`).
 * - CSRF Origin (`corsOrigin`) + `Content-Type: application/json` + `64 KB` bodyLimit cho mọi `POST`.
 * - Tuân thủ Quyết định 5 (`impl-plan.md`): `scope = "session"` ("Để sau") LUÔN được phép kể cả khi `allowSkip = false`.
 */
export function studentFeedbackRoutes(deps: StudentFeedbackRouteDeps) {
	const router = new Hono<StudentEnv>();
	const allowedOrigins = Array.isArray(deps.corsOrigin)
		? deps.corsOrigin
		: typeof deps.corsOrigin === "string"
			? [deps.corsOrigin]
			: [];
	const getNow = () => (deps.now ? deps.now() : new Date());

	router.use("/feedback/*", async (c, next) => {
		if (c.req.method === "POST") {
			const origin = c.req.header("Origin") ?? "";
			if (!allowedOrigins.includes(origin)) {
				return c.json({ error: "origin not allowed" }, 403);
			}
			const contentType = c.req.header("Content-Type") ?? "";
			if (!contentType.toLowerCase().startsWith("application/json")) {
				return c.json({ error: "content-type must be application/json" }, 415);
			}
			return bodyLimit({
				maxSize: FEEDBACK_LIMITS.STUDENT_BODY_MAX_BYTES,
				onError: (bc) => bc.json({ error: "payload too large" }, 413),
			})(c, next);
		}
		return next();
	});

	const ensureStudentSession = async (
		c: Context<StudentEnv>,
		next: () => Promise<void>,
	) => {
		if (c.get("sessionUser")) return next();
		const session = await deps.getSessionUser(c.req.raw.headers);
		if (!session) {
			return c.json({ error: "unauthorized", code: "UNAUTHORIZED" }, 401);
		}
		if (session.role !== "student") {
			return c.json(
				{
					error: ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL,
					code: ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL,
				},
				403,
			);
		}
		const email = session.email?.trim();
		if (!email) {
			return c.json(
				{
					error: STUDENT_ERROR_CODES.NOT_LINKED,
					code: STUDENT_ERROR_CODES.NOT_LINKED,
				},
				403,
			);
		}
		if (session.emailVerified !== true) {
			return c.json(
				{
					error: STUDENT_ERROR_CODES.EMAIL_UNVERIFIED,
					code: STUDENT_ERROR_CODES.EMAIL_UNVERIFIED,
				},
				403,
			);
		}
		c.set("sessionUser", { ...session, email });
		return next();
	};

	const requireStudent = createStudentGuard(deps);
	router.use("/feedback/*", ensureStudentSession, requireStudent);

	// ---- 1. GET /api/student/feedback/pending ----
	router.get("/feedback/pending", async (c) => {
		c.header("Cache-Control", "no-store");
		const ctx = c.get("studentCtx");
		const db = deps.getDb();
		const now = getNow();
		const currentSessionId = ctx.sessionUser.sessionId ?? null;

		// Layer 2: Lazy Idempotent Reconciliation (fast-path 0 query bảng lesson khi đã có đủ dispatch)
		await reconcileStudentAutoFeedbackDispatches(db, {
			orgId: ctx.orgId,
			studentId: ctx.student.id,
			now,
		});

		const [orgRow] = await db
			.select({ name: organization.name })
			.from(organization)
			.where(eq(organization.id, ctx.orgId))
			.limit(1);
		const orgName = orgRow?.name ?? "";

		const snoozeFilter =
			currentSessionId !== null
				? or(
						isNull(feedbackDispatch.snoozedSessionId),
						ne(feedbackDispatch.snoozedSessionId, currentSessionId),
					)
				: isNull(feedbackDispatch.snoozedSessionId);

		const rows = await db
			.select({
				dispatch: feedbackDispatch,
				form: feedbackForm,
				className: classTable.name,
			})
			.from(feedbackDispatch)
			.innerJoin(feedbackForm, eq(feedbackDispatch.formId, feedbackForm.id))
			.leftJoin(classTable, eq(feedbackDispatch.classId, classTable.id))
			.where(
				and(
					eq(feedbackDispatch.orgId, ctx.orgId),
					eq(feedbackDispatch.studentId, ctx.student.id),
					eq(feedbackDispatch.status, "pending"),
					eq(feedbackForm.status, "active"),
					snoozeFilter,
				),
			)
			.orderBy(
				sql`CASE WHEN ${feedbackDispatch.source} = 'manual' THEN 0 ELSE 1 END ASC`,
				asc(feedbackDispatch.createdAt),
				asc(feedbackDispatch.id),
			)
			.limit(FEEDBACK_LIMITS.STUDENT_PENDING_LIMIT);

		const formIds = [...new Set(rows.map((r) => r.form.id))];
		const questionsByForm = new Map<
			string,
			ReturnType<typeof toFeedbackQuestionView>[]
		>();
		for (let i = 0; i < formIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
			const slice = formIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
			const qRows = await db
				.select()
				.from(feedbackQuestion)
				.where(inArray(feedbackQuestion.formId, slice))
				.orderBy(asc(feedbackQuestion.position), asc(feedbackQuestion.id));
			for (const q of qRows) {
				const list = questionsByForm.get(q.formId) ?? [];
				list.push(toFeedbackQuestionView(q));
				questionsByForm.set(q.formId, list);
			}
		}

		const items: StudentFeedbackPendingItem[] = rows.map((r) => ({
			dispatchId: r.dispatch.id,
			source: r.dispatch.source,
			orgId: ctx.orgId,
			orgName,
			classId: r.dispatch.classId,
			className: r.className ?? null,
			triggerContext: parseTriggerContext(
				r.dispatch.triggerContextJson,
				r.className ?? null,
				orgName,
			),
			createdAt: toIsoRequired(r.dispatch.createdAt),
			form: {
				id: r.form.id,
				version: r.form.version,
				title: r.form.title,
				description: r.form.description,
				allowSkip: Boolean(r.form.allowSkip),
				questions: questionsByForm.get(r.form.id) ?? [],
			},
		}));

		const body: StudentFeedbackPendingResponse = {
			orgId: ctx.orgId,
			orgName,
			sessionKey: currentSessionId,
			items,
		};
		return c.json(body);
	});

	// ---- 2. POST /api/student/feedback/:dispatchId/submit ----
	router.post("/feedback/:dispatchId/submit", async (c) => {
		const dispatchId = c.req.param("dispatchId");
		const ctx = c.get("studentCtx");

		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return c.json({ error: "Dữ liệu JSON không hợp lệ." }, 400);
		}
		const parsed = studentFeedbackSubmitSchema.safeParse(raw);
		if (!parsed.success) {
			return c.json(
				{
					error:
						parsed.error.issues[0]?.message ??
						"Câu trả lời khảo sát không hợp lệ.",
					code: FEEDBACK_ERROR_CODES.INVALID_ANSWERS,
				},
				400,
			);
		}

		const db = deps.getDb();
		const [row] = await db
			.select({
				dispatch: feedbackDispatch,
				form: feedbackForm,
			})
			.from(feedbackDispatch)
			.innerJoin(feedbackForm, eq(feedbackDispatch.formId, feedbackForm.id))
			.where(
				and(
					eq(feedbackDispatch.id, dispatchId),
					eq(feedbackDispatch.orgId, ctx.orgId),
					eq(feedbackDispatch.studentId, ctx.student.id),
				),
			)
			.limit(1);

		if (!row) {
			return c.json(
				{
					error: "Không tìm thấy khảo sát.",
					code: FEEDBACK_ERROR_CODES.DISPATCH_NOT_FOUND,
				},
				404,
			);
		}
		if (row.dispatch.status !== "pending") {
			return c.json(
				{
					error: "Khảo sát này đã được xử lý trước đó.",
					code: FEEDBACK_ERROR_CODES.DISPATCH_ALREADY_RESOLVED,
				},
				409,
			);
		}
		if (row.form.status !== "active") {
			return c.json(
				{
					error: "Khảo sát này đã đóng hoặc được lưu trữ.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_ACTIVE,
				},
				409,
			);
		}
		if (row.form.version !== parsed.data.formVersion) {
			return c.json(
				{
					error: "Biểu mẫu vừa được cập nhật, vui lòng tải lại khảo sát.",
					code: FEEDBACK_ERROR_CODES.FORM_VERSION_CHANGED,
					latestFormVersion: row.form.version,
				},
				409,
			);
		}

		const questionRows = await db
			.select()
			.from(feedbackQuestion)
			.where(eq(feedbackQuestion.formId, row.form.id))
			.orderBy(asc(feedbackQuestion.position), asc(feedbackQuestion.id));
		const questionViews = questionRows.map(toFeedbackQuestionView);
		const questionById = new Map(questionViews.map((q) => [q.id, q]));

		const answersByQuestionId = new Map<string, StudentFeedbackAnswerInput>();
		for (const answer of parsed.data.answers) {
			const question = questionById.get(answer.questionId);
			if (!question || question.type !== answer.type) {
				return c.json(
					{
						error: "Câu trả lời không khớp với định nghĩa câu hỏi.",
						code: FEEDBACK_ERROR_CODES.INVALID_ANSWERS,
					},
					400,
				);
			}

			if (
				question.type === "single_choice" &&
				answer.type === "single_choice"
			) {
				const optExists = question.options.some(
					(o) => o.id === answer.optionId,
				);
				if (!optExists) {
					return c.json(
						{
							error: "Lựa chọn không thuộc câu hỏi này.",
							code: FEEDBACK_ERROR_CODES.INVALID_ANSWERS,
						},
						400,
					);
				}
			} else if (
				question.type === "multiple_choice" &&
				answer.type === "multiple_choice"
			) {
				const validOptIds = new Set(question.options.map((o) => o.id));
				if (answer.optionIds.some((oid) => !validOptIds.has(oid))) {
					return c.json(
						{
							error: "Có lựa chọn không thuộc câu hỏi này.",
							code: FEEDBACK_ERROR_CODES.INVALID_ANSWERS,
						},
						400,
					);
				}
			} else if (question.type === "textarea" && answer.type === "textarea") {
				if (answer.text.length > question.maxLength) {
					return c.json(
						{
							error: `Nội dung vượt quá giới hạn ${question.maxLength} ký tự.`,
							code: FEEDBACK_ERROR_CODES.INVALID_ANSWERS,
						},
						400,
					);
				}
			}

			answersByQuestionId.set(answer.questionId, answer);
		}

		for (const q of questionViews) {
			if (q.required && !answersByQuestionId.has(q.id)) {
				return c.json(
					{
						error: `Vui lòng trả lời câu hỏi bắt buộc: "${q.label}".`,
						code: FEEDBACK_ERROR_CODES.REQUIRED_QUESTION_MISSING,
						questionId: q.id,
					},
					422,
				);
			}
		}

		const orderedAnswers: StudentFeedbackAnswerInput[] = [];
		for (const q of questionViews) {
			const ans = answersByQuestionId.get(q.id);
			if (ans) orderedAnswers.push(ans);
		}

		const formSnapshot: FeedbackFormSnapshot = {
			id: row.form.id,
			version: row.form.version,
			title: row.form.title,
			description: row.form.description,
			allowSkip: Boolean(row.form.allowSkip),
			questions: questionViews,
		};
		const now = getNow();
		const responseId = crypto.randomUUID();

		const answerInsertValues: Array<
			typeof feedbackResponseAnswer.$inferInsert
		> = orderedAnswers.map((ans) => {
			const q = questionById.get(ans.questionId);
			const optionMap = new Map<string, FeedbackQuestionOption>(
				q && (q.type === "single_choice" || q.type === "multiple_choice")
					? q.options.map((o) => [o.id, o])
					: [],
			);
			return {
				id: crypto.randomUUID(),
				responseId,
				orgId: ctx.orgId,
				formId: row.form.id,
				questionId: ans.questionId,
				questionType: ans.type,
				questionLabelSnapshot: q?.label ?? "",
				ratingValue: ans.type === "rating" ? ans.rating : null,
				singleOptionId: ans.type === "single_choice" ? ans.optionId : null,
				singleOptionLabelSnapshot:
					ans.type === "single_choice"
						? (optionMap.get(ans.optionId)?.label ?? ans.optionId)
						: null,
				selectedOptionsJson:
					ans.type === "multiple_choice" ? JSON.stringify(ans.optionIds) : null,
				textValue: ans.type === "textarea" ? ans.text : null,
				submittedAt: now,
			};
		});

		const stmts: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			db
				.update(feedbackDispatch)
				.set({
					status: sql`CASE WHEN ${feedbackDispatch.status} = 'pending' AND EXISTS (SELECT 1 FROM ${feedbackForm} WHERE ${feedbackForm.id} = ${row.form.id} AND ${feedbackForm.status} = 'active' AND ${feedbackForm.version} = ${parsed.data.formVersion}) THEN 'submitted' ELSE NULL END`,
					submittedAt: now,
					snoozedSessionId: null,
					snoozedAt: null,
				})
				// Chỉ theo mã: khảo sát đã được xác nhận là của học viên này ở trên, và
				// lúc này nó có thể vừa chuyển trung tâm. Không cập nhật được dòng nào
				// thì câu trả lời vẫn được lưu mà khảo sát cứ treo ở "chờ trả lời".
				.where(eq(feedbackDispatch.id, row.dispatch.id))
				.returning({ id: feedbackDispatch.id }),
			db.insert(feedbackResponse).values({
				id: responseId,
				dispatchId: row.dispatch.id,
				orgId: ctx.orgId,
				formId: row.form.id,
				formVersion: row.form.version,
				studentId: ctx.student.id,
				classId: row.dispatch.classId,
				enrollmentId: row.dispatch.enrollmentId,
				source: row.dispatch.source,
				formSnapshotJson: JSON.stringify(formSnapshot),
				answersJson: JSON.stringify(orderedAnswers),
				submittedAt: now,
			}),
			...answerInsertValues.map((ansVal) =>
				db.insert(feedbackResponseAnswer).values(ansVal),
			),
		];

		try {
			await db.batch(stmts);
		} catch (err) {
			if (isConstraintError(err)) {
				const [after] = await db
					.select({
						dispatchStatus: feedbackDispatch.status,
						formStatus: feedbackForm.status,
						formVersion: feedbackForm.version,
					})
					.from(feedbackDispatch)
					.innerJoin(feedbackForm, eq(feedbackDispatch.formId, feedbackForm.id))
					.where(
						and(
							eq(feedbackDispatch.id, dispatchId),
							eq(feedbackDispatch.orgId, ctx.orgId),
							eq(feedbackDispatch.studentId, ctx.student.id),
						),
					)
					.limit(1);
				if (!after) {
					return c.json(
						{
							error: "Không tìm thấy khảo sát.",
							code: FEEDBACK_ERROR_CODES.DISPATCH_NOT_FOUND,
						},
						404,
					);
				}
				if (after.dispatchStatus !== "pending") {
					return c.json(
						{
							error: "Khảo sát này đã được xử lý trước đó.",
							code: FEEDBACK_ERROR_CODES.DISPATCH_ALREADY_RESOLVED,
						},
						409,
					);
				}
				if (after.formStatus !== "active") {
					return c.json(
						{
							error: "Khảo sát này đã đóng hoặc được lưu trữ.",
							code: FEEDBACK_ERROR_CODES.FORM_NOT_ACTIVE,
						},
						409,
					);
				}
				if (after.formVersion !== parsed.data.formVersion) {
					return c.json(
						{
							error: "Biểu mẫu vừa được cập nhật, vui lòng tải lại khảo sát.",
							code: FEEDBACK_ERROR_CODES.FORM_VERSION_CHANGED,
							latestFormVersion: after.formVersion,
						},
						409,
					);
				}
				return c.json(
					{
						error: "Khảo sát này đã được xử lý trước đó.",
						code: FEEDBACK_ERROR_CODES.DISPATCH_ALREADY_RESOLVED,
					},
					409,
				);
			}
			throw err;
		}

		const body: StudentFeedbackSubmitResponse = {
			submitted: true,
			dispatchId: row.dispatch.id,
			responseId,
			submittedAt: now.toISOString(),
		};
		return c.json(body, 201);
	});

	// ---- 3. POST /api/student/feedback/:dispatchId/dismiss ----
	router.post("/feedback/:dispatchId/dismiss", async (c) => {
		const dispatchId = c.req.param("dispatchId");
		const ctx = c.get("studentCtx");

		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return c.json({ error: "Dữ liệu JSON không hợp lệ." }, 400);
		}
		const parsed = studentFeedbackDismissSchema.safeParse(raw);
		if (!parsed.success) {
			return c.json(
				{
					error:
						parsed.error.issues[0]?.message ?? "Yêu cầu tạm hoãn không hợp lệ.",
				},
				400,
			);
		}

		const db = deps.getDb();
		const [row] = await db
			.select({
				dispatch: feedbackDispatch,
				allowSkip: feedbackForm.allowSkip,
			})
			.from(feedbackDispatch)
			.innerJoin(feedbackForm, eq(feedbackDispatch.formId, feedbackForm.id))
			.where(
				and(
					eq(feedbackDispatch.id, dispatchId),
					eq(feedbackDispatch.orgId, ctx.orgId),
					eq(feedbackDispatch.studentId, ctx.student.id),
				),
			)
			.limit(1);

		if (!row) {
			return c.json(
				{
					error: "Không tìm thấy khảo sát.",
					code: FEEDBACK_ERROR_CODES.DISPATCH_NOT_FOUND,
				},
				404,
			);
		}
		if (row.dispatch.status !== "pending") {
			return c.json(
				{
					error: "Khảo sát này đã được xử lý trước đó.",
					code: FEEDBACK_ERROR_CODES.DISPATCH_ALREADY_RESOLVED,
				},
				409,
			);
		}

		const now = getNow();

		if (parsed.data.scope === "permanent") {
			// Chỉ nhánh `permanent` ("Bỏ qua") mới kiểm `allowSkip === true`.
			if (row.allowSkip !== true) {
				return c.json(
					{
						error: "Khảo sát này không cho phép bỏ qua vĩnh viễn.",
						code: FEEDBACK_ERROR_CODES.SKIP_NOT_ALLOWED,
					},
					403,
				);
			}
			const updated = await db
				.update(feedbackDispatch)
				.set({
					status: "dismissed",
					dismissedAt: now,
					snoozedSessionId: null,
					snoozedAt: null,
				})
				.where(
					and(
						eq(feedbackDispatch.id, row.dispatch.id),
						eq(feedbackDispatch.orgId, ctx.orgId),
						eq(feedbackDispatch.studentId, ctx.student.id),
						eq(feedbackDispatch.status, "pending"),
					),
				)
				.returning({ id: feedbackDispatch.id });
			if (updated.length === 0) {
				return c.json(
					{
						error: "Khảo sát này đã được xử lý trước đó.",
						code: FEEDBACK_ERROR_CODES.DISPATCH_ALREADY_RESOLVED,
					},
					409,
				);
			}

			const body: StudentFeedbackDismissResponse = {
				ok: true,
				dispatchId: row.dispatch.id,
				scope: "permanent",
				status: "dismissed",
			};
			return c.json(body);
		}

		// Nhánh `scope === "session"` ("Để sau") LUÔN được phép kể cả khi `allowSkip === false`,
		// và snooze toàn bộ hàng đợi `pending` của `(ctx.orgId, ctx.student.id)` trong phiên hiện tại.
		const currentSessionId = ctx.sessionUser.sessionId ?? null;
		const updatedRows = await db
			.update(feedbackDispatch)
			.set({
				snoozedSessionId: currentSessionId,
				snoozedAt: now,
			})
			.where(
				and(
					eq(feedbackDispatch.orgId, ctx.orgId),
					eq(feedbackDispatch.studentId, ctx.student.id),
					eq(feedbackDispatch.status, "pending"),
				),
			)
			.returning({ id: feedbackDispatch.id });

		if (!updatedRows.some((r) => r.id === row.dispatch.id)) {
			return c.json(
				{
					error: "Khảo sát này đã được xử lý trước đó.",
					code: FEEDBACK_ERROR_CODES.DISPATCH_ALREADY_RESOLVED,
				},
				409,
			);
		}

		const body: StudentFeedbackDismissResponse = {
			ok: true,
			dispatchId: row.dispatch.id,
			scope: "session",
			status: "pending",
		};
		return c.json(body);
	});

	return router;
}
