import type {
	AssignmentPromptReplaceResponse,
	AssignmentPromptUsage,
	CreatedResponse,
} from "@teacher-os/api/contracts";
import {
	ASSIGNMENT_IMAGE_UPLOAD_MAX_BYTES,
	ASSIGNMENT_IMAGE_UPLOAD_MIME,
	ASSIGNMENT_PROMPT_ERROR_CODES,
	assignmentGradeSchema,
	assignmentPromptCreateSchema,
	assignmentPromptReplaceSchema,
	assignmentPromptUpdateSchema,
	buildAssignmentAudioKey,
	isValidAssignmentAudioFileId,
} from "@teacher-os/api/contracts";
import {
	libraryAudioExtensionMatches,
	matchesLibraryAudioMagic,
	normalizeMediaType,
	QUIZ_MEDIA_MAGIC_PEEK_BYTES,
	sanitizeMediaFileName,
} from "@teacher-os/api/lib/quiz-media";
import {
	LIBRARY_AUDIO_MAX_BYTES,
	LIBRARY_AUDIO_MIME,
} from "@teacher-os/api/library-contracts";
import {
	MATERIAL_MAGIC_PEEK_BYTES,
	matchesMaterialMagic,
	materialExtensionMatches,
} from "@teacher-os/api/material-contracts";
import { canPublishGrade } from "@teacher-os/auth/role";
import { assignment } from "@teacher-os/db/schema/assignment";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import { and, eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { z } from "zod";
import type { Db, KernelCtx } from "../../app";
import { newContentOwner } from "../../lib/access/content-ownership";
import { failureBody } from "../../lib/access/private-prompts";
import { locateAssignmentAudioKey } from "../../lib/assignments/assignment-audio-key";
import {
	createAssignmentPrompt,
	deleteAssignmentPrompt,
	updateAssignmentPrompt,
} from "../../lib/assignments/assignment-service";
import {
	loadPromptUsage,
	replaceAssignmentPrompt,
} from "../../lib/assignments/replace-prompt-service";
import { MediaSizeMismatchError, type MediaStore } from "../../lib/media-store";
import {
	emitNotifications,
	notificationDepsFrom,
} from "../../lib/notifications/emit";
import { gradeReturnedEvent } from "../../lib/notifications/templates";
import { type PeekedStream, peekStream } from "../../lib/peek-stream";
import { serveStudyPackAudio } from "../../lib/study-pack-audio";
import { LIBRARY_IMAGE_R2_PREFIX } from "../public-library-images";
import { loadSnapshot, snapshotViewer } from "../snapshot";
import { testsRoutes } from "./tests";

type Env = { Variables: { kernelCtx: KernelCtx } };
type AssignmentContext = Context<Env>;

const ASSIGNMENT_AUDIO_EXT_BY_MIME: Readonly<Record<string, string>> = {
	"audio/mpeg": "mp3",
	"audio/mp4": "m4a",
	"audio/x-m4a": "m4a",
	"audio/aac": "aac",
	"audio/wav": "wav",
	"audio/x-wav": "wav",
	"audio/wave": "wav",
	"audio/webm": "webm",
	"audio/ogg": "ogg",
};

/**
 * Wave 6 assignments router. Mounted INSIDE kernelRoutes via
 * kernel.route() so the kernel router's Origin + JSON content-type
 * CSRF guard covers these routes too — never mount this standalone.
 * Writes: assignment-prompt bank (#202, POST /prompts + PATCH /prompts/:id
 * cho nút Apply phase-5) và full-test builder CRUD ở ./tests (route con
 * "/tests"). Bảng `assignment` remains grading-only, server-fed.
 */
export function assignmentRoutes(deps: {
	getDb(): Db;
	/** #454 phase 3: phát grade_returned sau khi chấm thành công. */
	mailer?: Parameters<typeof emitNotifications>[0]["mailer"];
	runInBackground?: Parameters<typeof emitNotifications>[0]["runInBackground"];
	/** #454: origin cổng học viên cho link tuyệt đối trong thư (notificationDepsFrom). */
	studentOrigin?: Parameters<typeof emitNotifications>[0]["studentOrigin"];
	/** #463: khoảng chờ giữa các lượt retry email thông báo (test/E2E truyền [0, 0]). */
	notificationRetryDelaysMs?: number[];
	/** #1110: khoảng giãn (ms) giữa hai email liên tiếp khi gửi nền. */
	notificationSendIntervalMs?: number;
	/** #702: injectable fetch cho audio proxy của listening study-pack prompts. */
	fetchExternalAudio?: typeof fetch;
	getLibraryAudioStore?(): MediaStore | undefined;
	/** Bucket file bài làm của học viên — dọn khi bản làm dở bị xóa. */
	getMediaStore?(): MediaStore | undefined;
}) {
	const routes = new Hono<Env>();
	routes.use("*", async (c, next) => {
		if (c.req.method === "POST" || c.req.method === "PATCH") {
			return bodyLimit({ maxSize: 256 * 1024 })(c, next);
		}
		return next();
	});

	function unauthorized(c: AssignmentContext) {
		return c.json({ error: "unauthorized" }, 401);
	}

	async function readBody<S extends z.ZodType>(
		c: AssignmentContext,
		schema: S,
	): Promise<
		{ ok: true; data: z.infer<S> } | { ok: false; response: Response }
	> {
		const contentType = c.req.header("Content-Type") ?? "";
		if (!contentType.toLowerCase().startsWith("application/json")) {
			return {
				ok: false,
				response: c.json(
					{ error: "content-type must be application/json" },
					415,
				),
			};
		}
		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return { ok: false, response: c.json({ error: "invalid json" }, 400) };
		}
		const parsed = schema.safeParse(raw);
		if (!parsed.success) {
			return { ok: false, response: c.json({ error: "invalid body" }, 400) };
		}
		return { ok: true, data: parsed.data };
	}

	routes.get("/", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const snapshot = await loadSnapshot(
			deps.getDb(),
			ctx.orgId,
			snapshotViewer(ctx),
		);
		return c.json(snapshot.assignments);
	});

	// Assignment-prompt bank (#202): a prompt is org-scoped and bound to no
	// student/class, so org scope is the whole tenancy check — no relation
	// verification needed (unlike the report POST's student join).
	routes.post("/prompts", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, assignmentPromptCreateSchema);
		if (!body.ok) return body.response;
		const result = await createAssignmentPrompt(
			deps.getDb(),
			ctx.orgId,
			body.data,
			{
				getLibraryAudioStore: deps.getLibraryAudioStore,
				runInBackground: deps.runInBackground,
			},
			newContentOwner(ctx, body.data.classId),
		);
		if (!result.ok) {
			return c.json(
				{
					error: result.error,
					...(result.code ? { code: result.code } : {}),
				},
				result.status,
			);
		}
		return c.json<CreatedResponse>(result.data, 201);
	});

	// One org-scoped UPDATE sets scores AND status together — the reload
	// contract ("giữ scores + status graded") lives or dies on this pair.
	// Responds { id } so the command bus's undefined-id failure signal works.
	routes.post("/:id/grade", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, assignmentGradeSchema);
		if (!body.ok) return body.response;
		const assignmentId = c.req.param("id");

		const updated = await deps
			.getDb()
			.update(assignment)
			.set({ scores: body.data.scores, status: "graded" })
			.where(
				and(eq(assignment.id, assignmentId), eq(assignment.orgId, ctx.orgId)),
			)
			.returning({
				id: assignment.id,
				studentId: assignment.studentId,
				title: assignment.title,
			});

		if (!updated[0]) {
			return c.json({ error: "assignment not found" }, 404);
		}
		// #454 phase 3: row `assignment` là điểm per-học viên (không có
		// attempt) — khóa canonical là chính row id, 1 thông báo mỗi lần chấm
		// thành công, fail-open như các route khác.
		await emitNotifications(notificationDepsFrom(deps), ctx.orgId, [
			gradeReturnedEvent({
				attemptId: updated[0].id,
				studentId: updated[0].studentId,
				title: updated[0].title,
				linkPath: "/assignments",
			}),
		]);
		return c.json({ id: assignmentId } satisfies CreatedResponse);
	});

	// Full-test builder phase-2: PATCH prompt (nguyên liệu nút Apply phase-5)
	// — partial update; skill/part immutable nên legacy `task` KHÔNG ghi lại,
	// `genre` re-derive theo rule create khi `type` đổi (writing) để
	// round-trip không lệch field.
	routes.patch("/prompts/:id", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, assignmentPromptUpdateSchema);
		if (!body.ok) return body.response;
		const promptId = c.req.param("id");
		const result = await updateAssignmentPrompt(
			deps.getDb(),
			ctx.orgId,
			promptId,
			body.data,
			{
				getLibraryAudioStore: deps.getLibraryAudioStore,
				runInBackground: deps.runInBackground,
			},
		);
		if (!result.ok) {
			return c.json(
				{
					error: result.error,
					...(result.code ? { code: result.code } : {}),
					...(result.question !== undefined
						? { question: result.question }
						: {}),
				},
				result.status,
			);
		}
		return c.json(result.data satisfies CreatedResponse);
	});

	routes.delete("/prompts/:id", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (ctx.role !== undefined && !canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const promptId = c.req.param("id");
		const result = await deleteAssignmentPrompt(
			deps.getDb(),
			ctx.orgId,
			promptId,
			{
				getLibraryAudioStore: deps.getLibraryAudioStore,
				runInBackground: deps.runInBackground,
			},
		);
		if (!result.ok) {
			return c.json(
				{
					error: result.error,
					...(result.code ? { code: result.code } : {}),
				},
				result.status,
			);
		}
		return c.json(result.data satisfies CreatedResponse);
	});

	routes.get("/prompts/:id/usage", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (ctx.role !== undefined && !canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const usage = await loadPromptUsage(
			deps.getDb(),
			ctx.orgId,
			c.req.param("id"),
		);
		if (!usage) return c.json({ error: "prompt not found" }, 404);
		return c.json(usage satisfies AssignmentPromptUsage);
	});

	routes.post("/prompts/:id/replace", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (ctx.role !== undefined && !canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const body = await readBody(c, assignmentPromptReplaceSchema);
		if (!body.ok) return body.response;
		const result = await replaceAssignmentPrompt(
			deps.getDb(),
			ctx.orgId,
			c.req.param("id"),
			body.data,
			{
				getLibraryAudioStore: deps.getLibraryAudioStore,
				getMediaStore: deps.getMediaStore,
				runInBackground: deps.runInBackground,
			},
		);
		if (!result.ok) {
			return c.json(failureBody(result), result.status);
		}
		return c.json(result.data satisfies AssignmentPromptReplaceResponse);
	});

	routes.put("/audio", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (ctx.role !== undefined && !canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const cancelBody = () => c.req.raw.body?.cancel().catch(() => undefined);
		const store = deps.getLibraryAudioStore?.();
		if (!store) {
			await cancelBody();
			return c.json(
				{
					error: "audio storage unavailable",
					code: ASSIGNMENT_PROMPT_ERROR_CODES.AUDIO_STORAGE_UNAVAILABLE,
				},
				503,
			);
		}

		const lengthHeader = c.req.header("Content-Length");
		const size =
			lengthHeader !== undefined && /^\d+$/.test(lengthHeader)
				? Number(lengthHeader)
				: Number.NaN;
		if (!Number.isSafeInteger(size)) {
			await cancelBody();
			return c.json({ error: "length required" }, 411);
		}
		if (size === 0) {
			await cancelBody();
			return c.json({ error: "empty file" }, 400);
		}
		if (size > LIBRARY_AUDIO_MAX_BYTES) {
			await cancelBody();
			return c.json({ error: "payload too large" }, 413);
		}

		const contentType = normalizeMediaType(c.req.header("Content-Type") ?? "");
		const ext = Object.hasOwn(LIBRARY_AUDIO_MIME, contentType)
			? ASSIGNMENT_AUDIO_EXT_BY_MIME[contentType]
			: undefined;
		if (!ext) {
			await cancelBody();
			return c.json({ error: "unsupported audio type" }, 415);
		}

		let fileName: string | null = null;
		try {
			fileName = sanitizeMediaFileName(
				decodeURIComponent(c.req.header("X-File-Name") ?? ""),
			);
		} catch {
			fileName = null;
		}
		const body = c.req.raw.body;
		if (!fileName || body === null) {
			await body?.cancel().catch(() => undefined);
			return c.json({ error: "invalid file name" }, 400);
		}
		if (!libraryAudioExtensionMatches(fileName, contentType)) {
			await body.cancel().catch(() => undefined);
			return c.json({ error: "unsupported audio extension" }, 415);
		}

		let peeked: PeekedStream;
		try {
			peeked = await peekStream(
				body,
				Math.min(QUIZ_MEDIA_MAGIC_PEEK_BYTES, size + 1),
			);
		} catch (error) {
			console.error("[assignments] audio upload stream failed", { error });
			return c.json({ error: "upload failed" }, 500);
		}
		if (
			(peeked.ended && peeked.readBytes !== size) ||
			peeked.readBytes > size
		) {
			await peeked.abort("size mismatch");
			return c.json({ error: "size mismatch" }, 400);
		}
		if (!matchesLibraryAudioMagic(contentType, peeked.head, size)) {
			await peeked.abort("unsupported audio magic");
			return c.json({ error: "unsupported audio magic" }, 415);
		}

		const fileId = `${crypto.randomUUID()}.${ext}`;
		const key = buildAssignmentAudioKey(ctx.orgId, fileId);
		try {
			await store.put(key, peeked.stream, { size, contentType });
		} catch (error) {
			await peeked.abort("store error");
			await store.delete(key).catch(() => undefined);
			if (error instanceof MediaSizeMismatchError) {
				return c.json({ error: "size mismatch" }, 400);
			}
			console.error("[assignments] store audio failed", { error, key });
			return c.json({ error: "upload failed" }, 500);
		}

		return c.json(
			{
				audioFileId: fileId,
				audioName: fileName,
				contentType,
				sizeBytes: size,
			},
			201,
		);
	});

	routes.get("/audio/:fileId", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const fileId = c.req.param("fileId");
		if (!isValidAssignmentAudioFileId(fileId)) {
			return c.json(
				{
					error: "invalid audio file id",
					code: ASSIGNMENT_PROMPT_ERROR_CODES.INVALID_AUDIO_FILE,
				},
				400,
			);
		}
		return serveStudyPackAudio({
			audioKey: await locateAssignmentAudioKey(
				deps.getDb(),
				deps.getLibraryAudioStore?.(),
				ctx.orgId,
				fileId,
			),
			audioName: fileId,
			rangeHeader: c.req.header("Range"),
			ifNoneMatch: c.req.header("If-None-Match"),
			cacheControl: "private, no-store",
			vary: "Cookie",
			getLibraryAudioStore: deps.getLibraryAudioStore,
			fetchExternalAudio: deps.fetchExternalAudio,
		});
	});

	routes.get("/prompts/:id/audio", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const promptId = c.req.param("id");
		const [row] = await deps
			.getDb()
			.select({
				audioUrl: assignmentPrompt.audioUrl,
				audioKey: assignmentPrompt.audioKey,
				audioName: assignmentPrompt.audioName,
			})
			.from(assignmentPrompt)
			.where(
				and(
					eq(assignmentPrompt.id, promptId),
					eq(assignmentPrompt.orgId, ctx.orgId),
				),
			)
			.limit(1);
		if (!row || (!row.audioUrl && !row.audioKey)) {
			return c.json({ error: "audio not found" }, 404);
		}
		return serveStudyPackAudio({
			audioKey: row.audioKey,
			audioUrl: row.audioUrl,
			audioName: row.audioName,
			rangeHeader: c.req.header("Range"),
			ifNoneMatch: c.req.header("If-None-Match"),
			cacheControl: "private, no-store",
			vary: "Cookie",
			getLibraryAudioStore: deps.getLibraryAudioStore,
			fetchExternalAudio: deps.fetchExternalAudio,
		});
	});

	routes.put("/images", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (ctx.role !== undefined && !canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const store = deps.getLibraryAudioStore?.();
		if (!store) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json({ error: "image storage unavailable" }, 503);
		}

		const lengthHeader = c.req.header("Content-Length");
		const size =
			lengthHeader !== undefined && /^\d+$/.test(lengthHeader)
				? Number(lengthHeader)
				: Number.NaN;
		if (!Number.isSafeInteger(size)) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json({ error: "length required" }, 411);
		}
		if (size === 0) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json({ error: "empty file" }, 400);
		}
		if (size > ASSIGNMENT_IMAGE_UPLOAD_MAX_BYTES) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json({ error: "payload too large" }, 413);
		}

		const contentType = normalizeMediaType(c.req.header("Content-Type") ?? "");
		const ext = Object.hasOwn(ASSIGNMENT_IMAGE_UPLOAD_MIME, contentType)
			? ASSIGNMENT_IMAGE_UPLOAD_MIME[contentType]
			: undefined;
		if (!ext) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json({ error: "unsupported image type" }, 415);
		}

		let fileName: string | null = null;
		try {
			fileName = sanitizeMediaFileName(
				decodeURIComponent(c.req.header("X-File-Name") ?? ""),
			);
		} catch {
			fileName = null;
		}
		const body = c.req.raw.body;
		if (!fileName || body === null) {
			await body?.cancel().catch(() => undefined);
			return c.json({ error: "invalid file name" }, 400);
		}
		if (!materialExtensionMatches(fileName, contentType)) {
			await body.cancel().catch(() => undefined);
			return c.json({ error: "unsupported image extension" }, 415);
		}

		let peeked: PeekedStream;
		try {
			peeked = await peekStream(
				body,
				Math.min(MATERIAL_MAGIC_PEEK_BYTES, size + 1),
			);
		} catch (error) {
			console.error("[assignments] image upload stream failed", { error });
			return c.json({ error: "upload failed" }, 500);
		}
		if (
			(peeked.ended && peeked.readBytes !== size) ||
			peeked.readBytes > size
		) {
			await peeked.abort("size mismatch");
			return c.json({ error: "size mismatch" }, 400);
		}
		if (!matchesMaterialMagic(contentType, peeked.head)) {
			await peeked.abort("unsupported file type");
			return c.json({ error: "unsupported image magic" }, 415);
		}

		const storedFilename = `hw-${crypto.randomUUID()}.${ext}`;
		const key = `${LIBRARY_IMAGE_R2_PREFIX}${storedFilename}`;
		try {
			await store.put(key, peeked.stream, { size, contentType });
		} catch (error) {
			await peeked.abort("store error");
			await store.delete(key).catch(() => undefined);
			if (error instanceof MediaSizeMismatchError) {
				return c.json({ error: "size mismatch" }, 400);
			}
			console.error("[assignments] store image failed", { error, key });
			return c.json({ error: "upload failed" }, 500);
		}

		return c.json(
			{
				imageUrl: `/public/library-images/${storedFilename}`,
				filename: storedFilename,
				contentType,
				sizeBytes: size,
			},
			201,
		);
	});

	// Full-test builder CRUD — mount con để tự nằm trong kernel mount
	// (kernel.ts "/assignments"), không thêm gì vào kernel.ts.
	routes.route("/tests", testsRoutes(deps));

	return routes;
}
