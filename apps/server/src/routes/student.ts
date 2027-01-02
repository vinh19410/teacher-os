import {
	ACCOUNT_ERROR_CODES,
	type AssignmentQuestion,
	CLASS_ERROR_CODES,
	type ClassType,
	CURRENT_LEVEL_OPTIONS,
	DAILY_STUDY_HOUR_OPTIONS,
	ENROLLMENT_ERROR_CODES,
	type EssayAnnotation,
	getTargetScoreOptions,
	LEARNING_GOAL_OPTIONS,
	type LearningGoalOption,
	normalizeClassLevel,
	QUIZ_ESSAY_BODY_MAX,
	type QuizAttemptDetail,
	type QuizAttemptMedia,
	type QuizAttemptStatus,
	type QuizAttemptSummary,
	type QuizMediaItemDeleteResponse,
	type QuizMediaItemUploadResponse,
	quizAnswerPatchSchema,
	quizAttemptActionSchema,
	quizEssayPatchSchema,
	RECORDING_ERROR_CODES,
	SPEAKING_AUDIO_MAX_BYTES,
	SPEAKING_MEDIA_MAX_FILES,
	STORED_EXAM_INTERESTS,
	STUDENT_ERROR_CODES,
	STUDENT_INVITATION_ERROR_CODES,
	STUDENT_MEDIA_ERROR_CODES,
	type StudentAssignment,
	type StudentClassDetail,
	type StudentMe,
	type StudentOrgItem,
	type StudentOverview,
	type StudentQuizDetail,
	type StudentScheduleLesson,
	type StudentScheduleResponse,
	type StudentSessionDetailResponse,
	type StudentTestDeliveryResponse,
	type StudentZoomJoinError,
	type StudentZoomJoinResponse,
	sanitizeStudentDisplayTitle,
	studentOnboardingStructureSchema,
	validateOnboardingConsistency,
} from "@teacher-os/api/contracts";
import {
	CLASSIFY_TYPE,
	hasClassifyQuestion,
	isClassifyQuiz,
} from "@teacher-os/api/lib/classify";
import { essayToPlain } from "@teacher-os/api/lib/essay-plain";
import { feedbackAudioDownloadFilename } from "@teacher-os/api/lib/feedback-audio";
import {
	gradeQuiz,
	resolveSummaryAnswerKeys,
	sanitizeAnswerSetKeys,
} from "@teacher-os/api/lib/grade-quiz";
import {
	essayTaskOf,
	hasGradableTask,
	isAutoGradableSkill,
} from "@teacher-os/api/lib/ielts-band";
import { inferQuestionTypes } from "@teacher-os/api/lib/infer-question-types";
import {
	isAllowedQuizMediaType,
	isAllowedSpeakingAudioMediaType,
	matchesQuizMediaMagic,
	normalizeMediaType,
	QUIZ_MEDIA_MAGIC_PEEK_BYTES,
	quizMediaExtensionMatches,
	sanitizeMediaFileName,
} from "@teacher-os/api/lib/quiz-media";
import {
	isShadowingQuiz,
	readShadowingTiming,
	withLiveShadowingTimings,
} from "@teacher-os/api/lib/shadowing";
import { stripSpeakingAnswerKeyLines } from "@teacher-os/api/lib/speaking-word-bank";
import { buildStudentQuizContent } from "@teacher-os/api/lib/student-quiz-content";
import {
	isLessonMaterialCategory,
	isMaterialKind,
	type StudentLessonMaterialView,
} from "@teacher-os/api/material-contracts";
import { parseStartDateStrict } from "@teacher-os/api/skeleton";
import { computeStudentSessionProgress } from "@teacher-os/api/student-session-progress";
import {
	evaluateZoomJoinWindow,
	formatZoomJoinWindowMessage,
	ZOOM_JOIN_ERROR_CODES,
} from "@teacher-os/api/zoom-window";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import {
	assignment,
	assignmentPrompt,
	assignmentTest,
	assignmentTestPart,
	attendanceAbsenceShift,
	classAssignment,
	classAssignmentTarget,
	classSessionMeeting,
	classTable,
	enrollment,
	invoice,
	lesson,
	lessonMaterial,
	material,
	notificationRecord,
	organization,
	quizAttempt,
	quizAttemptMedia,
	student,
	studentInvitation,
	user,
} from "@teacher-os/db/schema/index";
import { and, asc, desc, eq, inArray, isNull, notLike, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Db } from "../app";
import type { AiGrader } from "../lib/ai-grading/grader";
import { scheduleAiGrading } from "../lib/ai-grading/run-grading";
import { accessibleAssignmentFilter } from "../lib/assignment-visibility";
import { openDueExamAssignments } from "../lib/assignments/exam-release";
import {
	buildPromoteLegacyMediaStmt,
	buildSyncAttemptMediaMirrorStmt,
	computeSpeakingMediaFingerprint,
	loadAttemptMediaList,
	serveSpeakingMediaObject,
	shouldSerializeMediaItems,
	toQuizAttemptMediaFromRow,
	toQuizAttemptMediaItem,
} from "../lib/attempt-media";
import { servePrivateAudioObject } from "../lib/feedback-audio-response";
import { toQuizAttemptMedia } from "../lib/media-response";
import { MediaSizeMismatchError, type MediaStore } from "../lib/media-store";
import {
	isSessionLocked,
	loadMilestoneLocks,
	MILESTONE_LOCKED_ERROR,
	redactLockedLesson,
	redactLockedNextSession,
	withoutLockedAssignments,
} from "../lib/milestone-lock";
import { sanitizeDeliveryError } from "../lib/notifications/deliver";
import { notificationDepsFrom } from "../lib/notifications/emit";
import {
	buildAssignmentSubmissionNotification,
	emitTeacherSubmissionNotification,
} from "../lib/notifications/teacher-submission-notify";
import { chooseStudentProfile } from "../lib/org-merge/linked-orgs";
import {
	ensurePaymentRefs,
	loadPaymentInstructions,
} from "../lib/payment-instructions";
import { type PeekedStream, peekStream } from "../lib/peek-stream";
import {
	loadEssayAnnotations,
	toPlainAnnotation,
} from "../lib/quiz-annotation";
import type { QuizExplanationGenerator } from "../lib/quiz-explanation/generator";
import {
	type ExplanationPartSource,
	resolveAttemptExplanations,
	scheduleAttemptExplanations,
} from "../lib/quiz-explanation/service";
import { toQuizAttemptGrade } from "../lib/quiz-grade";
import {
	applyOptionBankSnapshot,
	buildPromptOptionBankSnapshot,
	buildQuizReviewItems,
	createOptionBankResolver,
	hasContiguousGroupCoverage,
	type PracticePartSnapshotSource,
	parseStudentQuizGroups,
	resolvePracticeLiveGroups,
} from "../lib/quiz-review";
import type { RecordingStore } from "../lib/recording-store";
import { recordingVideoResponse } from "../lib/recording-video-response";
import { loadClassCurriculumSummary } from "../lib/session-curriculum-materials";
import type { SpeakingTranscriptAnalyzer } from "../lib/speaking-analysis/analyzer";
import { triggerSpeakingAnalysisOnSubmit } from "../lib/speaking-analysis/service";
import { serveStudyPackAudio } from "../lib/study-pack-audio";
import type { SessionUser } from "../session";
import { provisionStudentForUser } from "../student-provisioning";
import { activateEnrollment } from "./enrollment-activation";
import { isRollbackableConstraintError } from "./holidays";
import { parsePin, parseWordBank } from "./snapshot";
import {
	countAssignedWork,
	isValidZoomJoinUrl,
	loadClassAssignmentItems,
	loadClassTeachers,
	loadNextSession,
	loadStudentSessionProgressByEnrollment,
	orderStudentLessons,
	studentClassColumns,
	toStudentClass,
	toStudentClassLessonWithMeeting,
} from "./student-class";
import { registerVocabRoutes } from "./vocab";

/** Tối đa 50 phần tử mỗi `inArray` theo trần bind parameter của D1. */
const STUDENT_D1_IN_ARRAY_CHUNK = 50;

async function loadStudentAbsenceShiftMaps(
	db: Db,
	orgId: string,
	enrollmentIds: readonly string[],
) {
	const shiftedToBySourceId = new Map<string, string>();
	const makeupFromByMakeupId = new Map<string, string>();
	const unique = [...new Set(enrollmentIds.filter(Boolean))];
	for (let i = 0; i < unique.length; i += STUDENT_D1_IN_ARRAY_CHUNK) {
		const slice = unique.slice(i, i + STUDENT_D1_IN_ARRAY_CHUNK);
		const rows = await db
			.select({
				sourceLessonId: attendanceAbsenceShift.sourceLessonId,
				makeupLessonId: attendanceAbsenceShift.makeupLessonId,
				originalDate: attendanceAbsenceShift.originalDate,
				makeupDate: attendanceAbsenceShift.makeupDate,
			})
			.from(attendanceAbsenceShift)
			.where(
				and(
					eq(attendanceAbsenceShift.orgId, orgId),
					inArray(attendanceAbsenceShift.enrollmentId, slice),
				),
			);
		for (const r of rows) {
			shiftedToBySourceId.set(r.sourceLessonId, r.makeupDate);
			makeupFromByMakeupId.set(r.makeupLessonId, r.originalDate);
		}
	}
	return { shiftedToBySourceId, makeupFromByMakeupId };
}

export interface StudentRouteDeps {
	getDb(): Db;
	getSessionUser(headers: Headers): Promise<SessionUser | null>;
	corsOrigin?: string | string[];
	/** Xem `AppDeps.getMediaStore` — vắng mặt thì route media trả 503. */
	getMediaStore?(): MediaStore | undefined;
	/** Xem `AppDeps.runInBackground`. */
	runInBackground?(promise: Promise<unknown>): void;
	/** TOS-30: grader chấm nháp AI — vắng mặt → bỏ qua chấm nháp. */
	getAiGrader?(): AiGrader | undefined;
	/** #702: injectable fetch cho audio proxy của listening study-pack prompts. */
	fetchExternalAudio?: typeof fetch;
	/** #814: kho audio R2 dùng chung cho study-pack prompts. */
	getLibraryAudioStore?(): MediaStore | undefined;
	/** Kho video recording buổi học Zoom (bucket R2 private `recordings`). */
	getRecordingStore?(): RecordingStore | undefined;
	/** Allowlist email giáo viên để định tuyến auto-join single-org (#716). */
	teacherEmails?: string[];
	/** Đồng hồ server có thể inject cho test/E2E (mặc định `() => new Date()`). */
	now?: () => Date;
	/** Generator giải thích đáp án AI cho câu hỏi tự chấm (gpt-6-luna / fake). */
	getQuizExplanationGenerator?(): QuizExplanationGenerator | undefined;
	/** Speaking Transcript & Grammar/Idea Analysis. */
	getSpeakingTranscriptAnalyzer?(): SpeakingTranscriptAnalyzer | undefined;
	/** Cooldown thử lại khi job tạo giải thích failed (test inject). */
	quizExplanationRetryCooldownMs?: number;
	/** Mailer dùng để báo giáo viên khi có bài nộp mới (#1193). */
	mailer?: Mailer;
	/** Origin teacher app để gắn link tuyệt đối trong email thông báo (#1193). */
	appOrigin?: string;
	/** Khoảng giãn (ms) giữa hai email liên tiếp (test inject 0). */
	notificationSendIntervalMs?: number;
}

export interface StudentContext {
	student: typeof student.$inferSelect;
	orgId: string;
	userId: string;
	sessionUser: SessionUser & { email: string };
}

export type StudentEnv = {
	Variables: {
		sessionUser: SessionUser & { email: string };
		studentCtx: StudentContext;
	};
};

/**
 * Tạo hồ sơ cho học viên chưa có. Vai trò trong phiên có thể là bản lưu tạm từ
 * trước khi tài khoản thành nhân sự, nên phải đọc lại vai trò hiện tại; nếu
 * không, hồ sơ học viên trống sẽ mọc lại sau khi nhận lời mời.
 */
async function provisionMissingProfile(
	db: Db,
	sessionUser: SessionUser & { email: string },
	teacherEmails: string[] | undefined,
): Promise<void> {
	const [current] = await db
		.select({ role: user.role })
		.from(user)
		.where(eq(user.id, sessionUser.userId));
	if (current && current.role !== "student") return;
	await provisionStudentForUser(
		db,
		{ name: sessionUser.userName, email: sessionUser.email },
		{ teacherEmails },
	);
}

/**
 * Guard học viên dùng chung cho mọi route /api/student: nạp dòng student theo
 * email session (tự provision khi email đã verify), chọn org theo header
 * `x-student-org-id` (hoặc `?org=` chỉ trên GET/HEAD) và đặt `studentCtx`.
 * Truyền org khác rỗng không khớp hồ sơ → 403 STUDENT_ORG_MISMATCH (#675);
 * không có hồ sơ nào → 403 STUDENT_NOT_LINKED; chưa xác thực → EMAIL_UNVERIFIED.
 */
export function createStudentGuard(deps: StudentRouteDeps) {
	return async (c: Context<StudentEnv>, next: () => Promise<void>) => {
		const sessionUser = c.get("sessionUser");
		if (!sessionUser) {
			return c.json({ error: "unauthorized", code: "UNAUTHORIZED" }, 401);
		}
		if (sessionUser.emailVerified !== true) {
			return c.json(
				{
					error: STUDENT_ERROR_CODES.EMAIL_UNVERIFIED,
					code: STUDENT_ERROR_CODES.EMAIL_UNVERIFIED,
				},
				403,
			);
		}
		const db = deps.getDb();
		const normalizedEmail = sessionUser.email.toLowerCase();

		let rows = await db
			.select()
			.from(student)
			.where(
				and(
					sql`lower(trim(${student.email})) = ${normalizedEmail}`,
					notLike(student.id, "demo-student:%"),
				),
			)
			.orderBy(desc(student.createdAt), asc(student.id));

		if (rows.length === 0) {
			try {
				await provisionMissingProfile(db, sessionUser, deps.teacherEmails);
				rows = await db
					.select()
					.from(student)
					.where(
						and(
							sql`lower(trim(${student.email})) = ${normalizedEmail}`,
							notLike(student.id, "demo-student:%"),
						),
					)
					.orderBy(desc(student.createdAt), asc(student.id));
			} catch (err) {
				console.error("Failed to provision student for user", {
					userId: sessionUser.userId,
					error: err,
				});
			}

			if (rows.length === 0) {
				return c.json(
					{
						error: STUDENT_ERROR_CODES.NOT_LINKED,
						code: STUDENT_ERROR_CODES.NOT_LINKED,
					},
					403,
				);
			}
		}

		// Thẻ <audio>/<video> và link tải không gửi được header, nên cho phép
		// `?org=` làm phương án dự phòng CHỈ trên GET/HEAD; mọi phương thức ghi
		// bỏ qua `?org=`. Khi có truyền org khác rỗng mà không khớp dòng nào
		// trong `rows`, từ chối fail-closed 403 STUDENT_ORG_MISMATCH (#675).
		const rawHeaderOrg = c.req.header("x-student-org-id")?.trim();
		const headerOrgId = rawHeaderOrg ? rawHeaderOrg : undefined;
		const method = c.req.method.toUpperCase();
		const rawQueryOrg =
			method === "GET" || method === "HEAD"
				? c.req.query("org")?.trim()
				: undefined;
		const queryOrgId = rawQueryOrg ? rawQueryOrg : undefined;
		const requestedOrgId = headerOrgId ?? queryOrgId;
		const { matched: matchedStudent } = await chooseStudentProfile(
			db,
			rows,
			requestedOrgId,
		);
		if (requestedOrgId && !matchedStudent) {
			return c.json(
				{
					error: STUDENT_ERROR_CODES.ORG_MISMATCH,
					code: STUDENT_ERROR_CODES.ORG_MISMATCH,
				},
				403,
			);
		}

		if (!matchedStudent) {
			return c.json(
				{
					error: STUDENT_ERROR_CODES.NOT_LINKED,
					code: STUDENT_ERROR_CODES.NOT_LINKED,
				},
				403,
			);
		}

		c.set("studentCtx", {
			student: matchedStudent,
			orgId: matchedStudent.orgId,
			userId: sessionUser.userId,
			sessionUser,
		});

		return next();
	};
}
function parseLearningGoals(raw: string | null): LearningGoalOption[] | null {
	if (!raw) return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return null;
		const valid = parsed.filter(
			(g): g is LearningGoalOption =>
				typeof g === "string" &&
				(LEARNING_GOAL_OPTIONS as readonly string[]).includes(g),
		);
		return valid.length === parsed.length ? valid : null;
	} catch {
		return null;
	}
}

function parseEnum<T extends string>(
	raw: string | null,
	allowed: readonly T[],
): T | null {
	return typeof raw === "string" && (allowed as readonly string[]).includes(raw)
		? (raw as T)
		: null;
}

function parseTargetScore(
	examInterest: string | null,
	raw: string | null,
): string | null {
	return parseEnum(raw, getTargetScoreOptions(examInterest));
}

/** Snapshot/prompt questions JSON → guarded AssignmentQuestion[] (same
 * fallback style as snapshot.ts parseQuestions: corrupt rows → []). Export
 * cho route tự luyện (#378) — snapshot đề practice dùng CÙNG một bộ làm
 * sạch, không lập convention thứ hai. */
export function parseQuizQuestions(
	raw: string,
	rowId: string,
): AssignmentQuestion[] {
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) {
			console.warn(`[student] invalid quiz questions JSON for ${rowId}`);
			return [];
		}
		return sanitizeAnswerSetKeys(
			parsed.flatMap((item) => {
				if (!item || typeof item !== "object") return [];
				const record = item as Record<string, unknown>;
				return [
					{
						stem: typeof record.stem === "string" ? record.stem : "",
						opts: Array.isArray(record.opts)
							? record.opts.filter(
									(option): option is string => typeof option === "string",
								)
							: null,
						answer: typeof record.answer === "string" ? record.answer : "",
						alts: typeof record.alts === "string" ? record.alts : "",
						type:
							typeof record.type === "string" && record.type.trim().length > 0
								? record.type.trim()
								: null,
						pin: parsePin(record.pin),
						// #358: forward giải thích (soạn từ #423) như `type`/`pin` —
						// thiếu dòng này thì snapshot lúc start strip mất field và
						// review không bao giờ thấy. Take payload whitelist
						// stem/opts/type/pin nên explanation không lộ trước khi nộp.
						...(typeof record.explanation === "string" &&
						record.explanation.trim().length > 0
							? { explanation: record.explanation }
							: {}),
						...(typeof record.answerSet === "string" &&
						record.answerSet.trim().length > 0
							? { answerSet: record.answerSet.trim() }
							: {}),
						...(typeof record.translation === "string" &&
						record.translation.trim().length > 0
							? { translation: record.translation.trim() }
							: {}),
						...(readShadowingTiming(record) ?? {}),
					},
				];
			}),
		);
	} catch {
		console.warn(`[student] invalid quiz questions JSON for ${rowId}`);
		return [];
	}
}

/** #358 — attempt start TRƯỚC khi parser forward `explanation` có snapshot
 * không mang giải thích. Fallback đọc giải thích từ đề hiện hành, nhưng CHỈ
 * khi đề chưa đổi so với snapshot: cùng số câu và từng câu trùng stem +
 * answer — đề đã sửa (thêm/bớt/đổi câu) thì bỏ fallback, không gắn giải
 * thích lệch câu. Câu snapshot đã có giải thích giữ nguyên. */
export function fillExplanationsFromCurrent(
	snapshot: AssignmentQuestion[],
	current: AssignmentQuestion[],
): AssignmentQuestion[] {
	if (snapshot.length !== current.length) return snapshot;
	const aligned = snapshot.every(
		(question, index) =>
			question.stem === current[index]?.stem &&
			question.answer === current[index]?.answer,
	);
	if (!aligned) return snapshot;
	return snapshot.map((question, index) => {
		if (question.explanation) return question;
		const explanation = current[index]?.explanation;
		return explanation ? { ...question, explanation } : question;
	});
}

/** answers JSON `{"<qIndex>":"<value>"}` → guarded record (corrupt → {}).
 * Export cho route tự luyện (#378) — cùng một bộ làm sạch. */
export function parseQuizAnswers(raw: string): Record<string, string> {
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return {};
		}
		const answers: Record<string, string> = {};
		for (const [key, value] of Object.entries(parsed)) {
			if (typeof value === "string") answers[key] = value;
		}
		return answers;
	} catch {
		return {};
	}
}

/** optionBank JSON string[] → guarded (corrupt/legacy → []). Export cho
 * route tự luyện (#378). */
export function parseQuizOptionBank(raw: string): string[] {
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed)
			? parsed.filter((item): item is string => typeof item === "string")
			: [];
	} catch {
		return [];
	}
}

function buildStudentMe(
	sessionUser: { userName: string; email: string },
	s: typeof student.$inferSelect,
): StudentMe {
	const examInterest = parseEnum(s.examInterest ?? null, STORED_EXAM_INTERESTS);
	return {
		user: { name: sessionUser.userName, email: sessionUser.email },
		student: {
			id: s.id,
			name: s.name,
			email: s.email,
			orgId: s.orgId,
			examInterest,
			currentLevel: parseEnum(s.currentLevel ?? null, CURRENT_LEVEL_OPTIONS),
			targetScore: parseTargetScore(examInterest, s.targetScore ?? null),
			entryScore: s.entryScore ?? null,
			learningGoals: parseLearningGoals(s.learningGoals ?? null),
			learningGoalsNote: s.learningGoalsNote ?? null,
			dailyStudyHours: parseEnum(
				s.dailyStudyHours ?? null,
				DAILY_STUDY_HOUR_OPTIONS,
			),
			onboardingCompletedAt:
				s.onboardingCompletedAt instanceof Date
					? s.onboardingCompletedAt.toISOString()
					: typeof s.onboardingCompletedAt === "number"
						? new Date(s.onboardingCompletedAt).toISOString()
						: null,
		},
	};
}

/**
 * Guard CSRF + shape JSON dùng chung cho mọi route GHI của quiz domain học
 * viên (RT#2): kiểm Origin trong allowlist, buộc Content-Type application/
 * json, cap body 4096 byte (route /essay #304 cap riêng 48KB). Chỉ PUT/
 * DELETE đúng route media bài nói (#305) được bỏ qua bước JSON + bodyLimit
 * — body raw stream đi thẳng vào R2, handler tự kiểm header + byte thật.
 * Factory dùng chung cho studentRoutes lẫn router tự luyện phase 10 (#378)
 * — router mount ngoài studentRoutes không được thừa hưởng guard.
 */
export function createQuizWriteGuard(allowedOrigins: string[]) {
	return async (
		c: Context<StudentEnv>,
		next: () => Promise<void>,
	): Promise<Response | void> => {
		const method = c.req.method;
		if (
			method === "POST" ||
			method === "PATCH" ||
			method === "PUT" ||
			method === "DELETE"
		) {
			const origin = c.req.header("Origin") ?? "";
			if (!allowedOrigins.includes(origin)) {
				return c.json({ error: "origin not allowed" }, 403);
			}
			const isRawOrEmptyMediaWrite =
				((method === "POST" || method === "PUT" || method === "DELETE") &&
					QUIZ_MEDIA_COLLECTION_PATH.test(c.req.path)) ||
				(method === "DELETE" && QUIZ_MEDIA_ITEM_PATH.test(c.req.path));
			if (isRawOrEmptyMediaWrite) {
				return next();
			}
			const contentType = c.req.header("Content-Type") ?? "";
			if (!contentType.toLowerCase().startsWith("application/json")) {
				return c.json({ error: "content-type must be application/json" }, 415);
			}
			// Cap đo TRÊN BYTE THẬT của body (chunked/malformed
			// Content-Length không lọt) — precedent POST /api/syllabus-templates (syllabus.ts).
			return bodyLimit({
				maxSize: c.req.path.endsWith("/essay") ? QUIZ_ESSAY_BODY_MAX : 4096,
				onError: (bc) => bc.json({ error: "payload too large" }, 413),
			})(c, next);
		}
		return next();
	};
}

const QUIZ_MEDIA_COLLECTION_PATH = /^\/api\/student\/attempts\/[^/]+\/media$/;
const QUIZ_MEDIA_ITEM_PATH = /^\/api\/student\/attempts\/[^/]+\/media\/[^/]+$/;

export function studentRoutes(deps: StudentRouteDeps) {
	const router = new Hono<StudentEnv>();
	const allowedOrigins = Array.isArray(deps.corsOrigin)
		? deps.corsOrigin
		: typeof deps.corsOrigin === "string"
			? [deps.corsOrigin]
			: [];

	// Cookies are SameSite=None, so CSRF defense is an explicit Origin check
	// (same contract as kernel.ts). POST bodies are JSON-only and size-capped.
	router.use("/onboarding", async (c, next) => {
		if (c.req.method === "POST") {
			const origin = c.req.header("Origin") ?? "";
			if (!allowedOrigins.includes(origin)) {
				return c.json({ error: "origin not allowed" }, 403);
			}
			const contentType = c.req.header("Content-Type") ?? "";
			if (!contentType.toLowerCase().startsWith("application/json")) {
				return c.json({ error: "content-type must be application/json" }, 415);
			}
			const contentLength = Number(c.req.header("Content-Length") ?? "0");
			if (contentLength > 4096) {
				return c.json({ error: "payload too large" }, 413);
			}
		}
		return next();
	});

	// CSRF defense cho POST accept enrollment — cùng contract với /onboarding.
	router.use("/enrollments/*", async (c, next) => {
		if (c.req.method === "POST") {
			const origin = c.req.header("Origin") ?? "";
			if (!allowedOrigins.includes(origin)) {
				return c.json({ error: "origin not allowed" }, 403);
			}
			const contentType = c.req.header("Content-Type") ?? "";
			if (!contentType.toLowerCase().startsWith("application/json")) {
				return c.json({ error: "content-type must be application/json" }, 415);
			}
		}
		return next();
	});

	// CSRF defense cho POST invitations (accept/reject) — cùng contract với
	// /enrollments/*; các handler này không đọc body nên chặn simple-request
	// cross-site (form/text/plain) bằng Origin + Content-Type check.
	router.use("/invitations/*", async (c, next) => {
		if (c.req.method === "POST") {
			const origin = c.req.header("Origin") ?? "";
			if (!allowedOrigins.includes(origin)) {
				return c.json({ error: "origin not allowed" }, 403);
			}
			const contentType = c.req.header("Content-Type") ?? "";
			if (!contentType.toLowerCase().startsWith("application/json")) {
				return c.json({ error: "content-type must be application/json" }, 415);
			}
		}
		return next();
	});

	// CSRF defense cho POST inbox mark-read — cùng contract với /invitations/*.
	router.use("/inbox/*", async (c, next) => {
		if (c.req.method === "POST") {
			const origin = c.req.header("Origin") ?? "";
			if (!allowedOrigins.includes(origin)) {
				return c.json({ error: "origin not allowed" }, 403);
			}
			const contentType = c.req.header("Content-Type") ?? "";
			if (!contentType.toLowerCase().startsWith("application/json")) {
				return c.json({ error: "content-type must be application/json" }, 415);
			}
		}
		return next();
	});

	router.use("*", async (c, next) => {
		const session = await deps.getSessionUser(c.req.raw.headers);
		if (!session) {
			return c.json({ error: "unauthorized" }, 401);
		}

		// Account-role gate (plan #260): a teacher-role session must never
		// reach the student portal.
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

		c.set("sessionUser", {
			...session,
			email,
		});

		return next();
	});

	// Notification & Multi-Org Routes (accessible even with 0 student records)
	router.get("/notifications", async (c) => {
		const sessionUser = c.get("sessionUser");
		const db = deps.getDb();
		const normalizedEmail = sessionUser.email.toLowerCase();

		const rows = await db
			.select({
				id: studentInvitation.id,
				orgId: studentInvitation.orgId,
				orgName: organization.name,
				inviterUserId: studentInvitation.inviterUserId,
				inviterName: user.name,
				email: studentInvitation.email,
				status: studentInvitation.status,
				createdAt: studentInvitation.createdAt,
				updatedAt: studentInvitation.updatedAt,
			})
			.from(studentInvitation)
			.innerJoin(organization, eq(studentInvitation.orgId, organization.id))
			.innerJoin(user, eq(studentInvitation.inviterUserId, user.id))
			.where(
				and(
					sql`lower(trim(${studentInvitation.email})) = ${normalizedEmail}`,
					eq(studentInvitation.status, "pending"),
				),
			)
			.orderBy(desc(studentInvitation.createdAt));

		return c.json(rows);
	});

	router.post("/invitations/:id/accept", async (c) => {
		const sessionUser = c.get("sessionUser");
		const id = c.req.param("id");
		const db = deps.getDb();
		const normalizedEmail = sessionUser.email.toLowerCase();

		const [invitation] = await db
			.select()
			.from(studentInvitation)
			.where(
				and(
					eq(studentInvitation.id, id),
					sql`lower(trim(${studentInvitation.email})) = ${normalizedEmail}`,
					eq(studentInvitation.status, "pending"),
				),
			);

		if (!invitation) {
			return c.json(
				{
					error: "Lời mời không tồn tại hoặc đã được xử lý",
					code: STUDENT_INVITATION_ERROR_CODES.INVITATION_NOT_FOUND,
				},
				404,
			);
		}

		const now = new Date();
		await db
			.update(studentInvitation)
			.set({ status: "accepted", updatedAt: now })
			.where(eq(studentInvitation.id, id));

		// Check if student record already exists in target org
		const [existingStudent] = await db
			.select({ id: student.id })
			.from(student)
			.where(
				and(
					eq(student.orgId, invitation.orgId),
					sql`lower(trim(${student.email})) = ${normalizedEmail}`,
				),
			);

		if (!existingStudent) {
			await db.insert(student).values({
				id: crypto.randomUUID(),
				orgId: invitation.orgId,
				name:
					sessionUser.userName || normalizedEmail.split("@")[0] || "Học viên",
				email: normalizedEmail,
				phone: "",
				zalo: "",
				parentName: "",
				parentPhone: "",
				createdAt: now,
			});
		}

		return c.json({ ok: true, orgId: invitation.orgId });
	});

	router.post("/invitations/:id/reject", async (c) => {
		const sessionUser = c.get("sessionUser");
		const id = c.req.param("id");
		const db = deps.getDb();
		const normalizedEmail = sessionUser.email.toLowerCase();

		const [invitation] = await db
			.select()
			.from(studentInvitation)
			.where(
				and(
					eq(studentInvitation.id, id),
					sql`lower(trim(${studentInvitation.email})) = ${normalizedEmail}`,
					eq(studentInvitation.status, "pending"),
				),
			);

		if (!invitation) {
			return c.json(
				{
					error: "Lời mời không tồn tại hoặc đã được xử lý",
					code: STUDENT_INVITATION_ERROR_CODES.INVITATION_NOT_FOUND,
				},
				404,
			);
		}

		await db
			.update(studentInvitation)
			.set({ status: "rejected", updatedAt: new Date() })
			.where(eq(studentInvitation.id, id));

		return c.json({ ok: true });
	});

	router.get("/orgs", async (c) => {
		const sessionUser = c.get("sessionUser");
		const db = deps.getDb();
		const normalizedEmail = sessionUser.email.toLowerCase();
		const rawHeaderOrg = c.req.header("x-student-org-id")?.trim();
		const requestedOrgId = rawHeaderOrg ? rawHeaderOrg : undefined;

		const loadStudentOrgRows = () =>
			db
				.select({
					studentId: student.id,
					orgId: student.orgId,
					orgName: organization.name,
					createdAt: student.createdAt,
				})
				.from(student)
				.innerJoin(organization, eq(student.orgId, organization.id))
				.where(
					and(
						sql`lower(trim(${student.email})) = ${normalizedEmail}`,
						notLike(student.id, "demo-student:%"),
					),
				)
				.orderBy(desc(student.createdAt), asc(student.id));

		let studentRows = await loadStudentOrgRows();

		if (studentRows.length === 0 && sessionUser.emailVerified === true) {
			try {
				await provisionMissingProfile(db, sessionUser, deps.teacherEmails);
				studentRows = await loadStudentOrgRows();
			} catch (err) {
				console.error("Failed to provision student for user", {
					userId: sessionUser.userId,
					error: err,
				});
			}
		}

		if (studentRows.length === 0) {
			return c.json([]);
		}

		// Nơi được yêu cầu nếu khớp (kể cả qua bí danh sau khi gộp), nếu không thì
		// hồ sơ mới nhất.
		const { profiles, matched } = await chooseStudentProfile(
			db,
			studentRows,
			requestedOrgId,
		);
		const activeOrgId = (matched ?? profiles[0])?.orgId;
		const orgs: StudentOrgItem[] = profiles.map((r) => ({
			id: r.orgId,
			name: r.orgName,
			isCurrent: r.orgId === activeOrgId,
		}));

		return c.json(orgs);
	});

	// Org-Scoped Middleware for /me, /overview, etc. Factory để route cùng
	// domain ở file khác (student-classmates.ts) tái dùng đúng một logic xác
	// thực học viên + chọn org (x-student-org-id).
	const requireStudent = createStudentGuard(deps);
	const getNow = () => (deps.now ? deps.now() : new Date());

	/** Mở đề đã tới giờ thi trước khi đọc, nên học viên không phải chờ lượt cron. */
	const openDueExams = async (
		c: Context<StudentEnv>,
		next: () => Promise<void>,
	) => {
		const ctx = c.get("studentCtx");
		if (ctx) {
			try {
				await openDueExamAssignments(
					deps.getDb(),
					{ orgId: ctx.orgId, studentId: ctx.student.id },
					getNow(),
					() => notificationDepsFrom(deps),
				);
			} catch (error) {
				console.error("[exam-release] opening on read failed", {
					error: error instanceof Error ? error.name : "unknown",
				});
			}
		}
		return next();
	};

	router.use("/me", requireStudent);
	router.use("/overview", requireStudent, openDueExams);
	router.use("/classes/:classId", requireStudent, openDueExams);
	router.use("/classes/:classId/sessions/:date", requireStudent, openDueExams);
	router.use("/classes/:classId/sessions/:date/zoom-join", requireStudent);
	router.use(
		"/classes/:classId/sessions/:date/recording/video",
		requireStudent,
	);
	router.use("/onboarding", requireStudent);
	router.use("/enrollments/:enrollmentId/accept", requireStudent);

	// --- Student quiz take & review (#283) --------------------------------
	// RT#1: requireStudent là closure của studentRoutes() nên mọi endpoint
	// quiz/attempt PHẢI khai báo ngay trong router này (bootstrapMiddleware
	// bỏ qua /api/student — router mount riêng sẽ không có auth).
	router.use("/assignments/:assignmentId/quiz", requireStudent, openDueExams);
	router.use("/test-deliveries/:deliveryKey", requireStudent, openDueExams);
	router.use("/assignments/:assignmentId/quiz/*", requireStudent);
	router.use("/assignments/:assignmentId/audio", requireStudent);
	router.use("/attempts/*", requireStudent);
	// #320: Hono use(path) chỉ khớp đúng path — đăng ký cả hai dạng.
	router.use("/invoices", requireStudent);
	router.use("/invoices/*", requireStudent);
	// TOS-21 D7: inbox học viên cần studentCtx (org + student id).
	router.use("/inbox", requireStudent);
	router.use("/inbox/*", requireStudent);
	// #584: Lịch học của học viên gộp mọi lớp đang học trong org
	router.use("/schedule", requireStudent);
	router.use("/schedule/*", requireStudent);

	// Chỉ bản ghi có kênh in_app mới thuộc inbox học viên; bản ghi chỉ gửi email
	// không được hiển thị trong danh sách, không tính vào unread và không đánh dấu đọc.
	const hasInAppChannel = sql`instr(',' || ${notificationRecord.channels} || ',', ',in_app,') > 0`;

	// In-app inbox học viên (plan TOS-21 D7): 50 dòng mới nhất của chính học
	// viên trong org đang chọn; không trả recipient_email/reply_to_email/last_error.
	router.get("/inbox", async (c) => {
		const ctx = c.get("studentCtx");
		const db = deps.getDb();

		const rows = await db
			.select({
				id: notificationRecord.id,
				eventType: notificationRecord.eventType,
				title: notificationRecord.title,
				body: notificationRecord.body,
				linkPath: notificationRecord.linkPath,
				status: notificationRecord.status,
				readAt: notificationRecord.readAt,
				createdAt: notificationRecord.createdAt,
			})
			.from(notificationRecord)
			.where(
				and(
					eq(notificationRecord.orgId, ctx.orgId),
					eq(notificationRecord.studentId, ctx.student.id),
					hasInAppChannel,
				),
			)
			.orderBy(desc(notificationRecord.createdAt), desc(notificationRecord.id))
			.limit(50);

		return c.json({
			items: rows.map((row) => ({
				id: row.id,
				eventType: row.eventType,
				title: row.title,
				body: row.body,
				linkPath: row.linkPath,
				status: row.status,
				readAt: row.readAt ? row.readAt.toISOString() : null,
				createdAt: row.createdAt.toISOString(),
			})),
			unread: rows.filter((row) => row.readAt === null).length,
		});
	});

	// Đánh dấu đã đọc: read_at là nguồn chân lý, status chỉ là projection
	// (queued giữ nguyên — deliver sau sẽ chuyển thẳng read khi thấy read_at).
	router.post("/inbox/:id/read", async (c) => {
		const ctx = c.get("studentCtx");
		const id = c.req.param("id");
		const db = deps.getDb();

		const [record] = await db
			.select()
			.from(notificationRecord)
			.where(
				and(
					eq(notificationRecord.id, id),
					eq(notificationRecord.orgId, ctx.orgId),
					eq(notificationRecord.studentId, ctx.student.id),
					hasInAppChannel,
				),
			);

		if (!record) {
			return c.json({ error: "Không tìm thấy thông báo" }, 404);
		}

		if (record.readAt === null) {
			await db
				.update(notificationRecord)
				.set({
					readAt: new Date(),
					...(record.status === "sent" ? { status: "read" as const } : {}),
				})
				.where(
					and(
						eq(notificationRecord.id, id),
						eq(notificationRecord.orgId, ctx.orgId),
						eq(notificationRecord.studentId, ctx.student.id),
						hasInAppChannel,
					),
				);
		}

		return c.json({ ok: true });
	});

	const quizWriteGuard = createQuizWriteGuard(allowedOrigins);
	router.use("/assignments/:assignmentId/quiz/*", quizWriteGuard);
	router.use("/attempts/*", quizWriteGuard);

	const ownedAttempt = (attemptId: string, studentId: string, orgId: string) =>
		and(
			eq(quizAttempt.id, attemptId),
			eq(quizAttempt.orgId, orgId),
			eq(quizAttempt.studentId, studentId),
		);

	/**
	 * Attempt của chính học viên + skill của đề (join class_assignment →
	 * assignment_prompt, cả hai có predicate orgId — chuẩn IDOR của quiz
	 * domain). Dùng chung cho essay (#304), media và submit (#305). Skill
	 * immutable trên PATCH prompt nên đọc một lần là đủ cho CAS sau đó.
	 * Attempt tự luyện (phase 10) KHÔNG có class_assignment — skill lấy từ
	 * `assignment_test` qua `test_id` (đề xoá/set null → skill rỗng, route
	 * gọi xử lý như attempt lạ).
	 */
	const activeAssignmentAccessGuard = (studentId: string, orgId: string) =>
		sql`(${quizAttempt.mode} = 'practice' OR EXISTS (
			SELECT 1 FROM ${classAssignmentTarget} cat
			INNER JOIN ${classAssignment} ca ON ca.id = cat.assignment_id AND ca.org_id = cat.org_id
			INNER JOIN ${enrollment} enr ON enr.org_id = ca.org_id AND enr.class_id = ca.class_id AND enr.student_id = cat.student_id
			WHERE cat.org_id = ${orgId}
				AND cat.assignment_id = ${quizAttempt.assignmentId}
				AND cat.student_id = ${studentId}
				AND enr.status = 'active'
		))`;

	const loadOwnedAttemptWithSkill = async (
		attemptId: string,
		studentId: string,
		orgId: string,
		opts?: { allowSubmittedWithoutEnrollment?: boolean },
	) => {
		const [row] = await deps
			.getDb()
			.select({
				status: quizAttempt.status,
				mode: quizAttempt.mode,
				testId: quizAttempt.testId,
				assignmentId: classAssignment.id,
				activeEnrollmentId: enrollment.id,
				targetId: classAssignmentTarget.id,
				availableAt: classAssignment.availableAt,
				classStudyPackId: classAssignment.classStudyPackId,
				skill: assignmentPrompt.skill,
				promptType: assignmentPrompt.type,
				writingPart: assignmentPrompt.writingPart,
				writingPrompt: assignmentPrompt.writingPrompt,
				testSkill: assignmentTest.skill,
				mediaKey: quizAttempt.mediaKey,
				mediaName: quizAttempt.mediaName,
				mediaType: quizAttempt.mediaType,
				mediaSize: quizAttempt.mediaSize,
				mediaUploadedAt: quizAttempt.mediaUploadedAt,
				startedAt: quizAttempt.startedAt,
			})
			.from(quizAttempt)
			.leftJoin(
				classAssignment,
				and(
					eq(classAssignment.id, quizAttempt.assignmentId),
					eq(classAssignment.orgId, orgId),
				),
			)
			.leftJoin(
				enrollment,
				and(
					eq(enrollment.orgId, orgId),
					eq(enrollment.classId, classAssignment.classId),
					eq(enrollment.studentId, studentId),
					eq(enrollment.status, "active"),
				),
			)
			.leftJoin(
				classAssignmentTarget,
				and(
					eq(classAssignmentTarget.orgId, orgId),
					eq(classAssignmentTarget.assignmentId, classAssignment.id),
					eq(classAssignmentTarget.studentId, studentId),
				),
			)
			.leftJoin(
				assignmentPrompt,
				and(
					eq(assignmentPrompt.id, classAssignment.promptId),
					eq(assignmentPrompt.orgId, orgId),
				),
			)
			.leftJoin(
				assignmentTest,
				and(
					eq(assignmentTest.id, quizAttempt.testId),
					eq(assignmentTest.orgId, orgId),
				),
			)
			.where(ownedAttempt(attemptId, studentId, orgId));
		if (!row) return row;
		if (row.mode === "practice") {
			// Đề gốc bị xoá (test_id set null) → skill rỗng: caller gate speaking
			// theo skill nên attempt rơi về luồng tự chấm an toàn.
			return {
				...row,
				skill: row.testSkill ?? "",
				promptType: null,
				writingPart: null,
				writingPrompt: "",
			};
		}
		if (
			!row.assignmentId ||
			(row.classStudyPackId === null &&
				row.availableAt !== null &&
				row.availableAt.getTime() > getNow().getTime())
		) {
			return undefined;
		}
		const hasActiveAccess = Boolean(row.activeEnrollmentId && row.targetId);
		if (
			!hasActiveAccess &&
			!(opts?.allowSubmittedWithoutEnrollment && row.status === "submitted")
		) {
			return undefined;
		}
		return row;
	};

	/** Việc dọn dẹp sau response (xoá object R2 bù trừ) — không bao giờ làm
	 * fail request; lỗi chỉ log (precedent provisioning ở trên). */
	const inBackground = (label: string, work: () => Promise<unknown>) => {
		const promise = work().catch((error: unknown) => {
			console.error(`[student-media] ${label} failed`, { error });
		});
		if (deps.runInBackground) deps.runInBackground(promise);
	};

	const ATTEMPT_SUBMITTED = {
		error: "attempt already submitted",
		code: STUDENT_MEDIA_ERROR_CODES.ATTEMPT_SUBMITTED,
	} as const;
	const MEDIA_CONFLICT = {
		error: "media changed",
		code: STUDENT_MEDIA_ERROR_CODES.MEDIA_CONFLICT,
	} as const;
	const MEDIA_LIMIT_EXCEEDED = {
		error: "media limit exceeded",
		code: STUDENT_MEDIA_ERROR_CODES.MEDIA_LIMIT_EXCEEDED,
	} as const;

	const validateSpeakingAudioUploadHeaders = async (c: Context<StudentEnv>) => {
		const lengthHeader = c.req.header("Content-Length");
		const size =
			lengthHeader !== undefined && /^\d+$/.test(lengthHeader)
				? Number(lengthHeader)
				: Number.NaN;
		if (!Number.isSafeInteger(size)) {
			return {
				ok: false as const,
				response: c.json({ error: "length required" }, 411),
			};
		}
		if (size === 0) {
			return {
				ok: false as const,
				response: c.json({ error: "empty file" }, 400),
			};
		}
		if (size > SPEAKING_AUDIO_MAX_BYTES) {
			return {
				ok: false as const,
				response: c.json({ error: "payload too large" }, 413),
			};
		}
		const contentTypeRaw = normalizeMediaType(
			c.req.header("Content-Type") ?? "",
		);
		if (!isAllowedQuizMediaType(contentTypeRaw)) {
			return {
				ok: false as const,
				response: c.json({ error: "unsupported media type" }, 415),
			};
		}
		let contentType: string = contentTypeRaw;
		let name: string | null = null;
		try {
			name = sanitizeMediaFileName(
				decodeURIComponent(c.req.header("X-File-Name") ?? ""),
			);
		} catch {
			name = null;
		}
		if (name === null) {
			return {
				ok: false as const,
				response: c.json({ error: "invalid file name" }, 400),
			};
		}
		// #681: client cũ (SPA đã cache) vẫn có thể gửi `.m4a` với MIME
		// `video/mp4` — chuẩn hoá về `audio/mp4` trước khi kiểm audio-only & đuôi file.
		if (contentType === "video/mp4" && name.toLowerCase().endsWith(".m4a")) {
			contentType = "audio/mp4";
		}
		if (!isAllowedSpeakingAudioMediaType(contentType)) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return {
				ok: false as const,
				response: c.json({ error: "unsupported media type" }, 415),
			};
		}
		if (!quizMediaExtensionMatches(name, contentType)) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return {
				ok: false as const,
				response: c.json({ error: "unsupported media type" }, 415),
			};
		}
		return { ok: true as const, size, contentType, name };
	};

	const streamValidatedSpeakingAudioToStore = async (
		c: Context<StudentEnv>,
		store: MediaStore,
		newKey: string,
		contentType: string,
		size: number,
		discardNew: () => void,
	): Promise<Response | null> => {
		const body = c.req.raw.body;
		if (body === null) {
			return c.json({ error: "empty file" }, 400);
		}
		// #681: đọc sớm tối đa 64 byte đầu (không đệm RAM) để kiểm chữ ký
		// nhị phân chống polyglot trước khi ghi kho; phát lại nguyên vẹn qua
		// `peeked.stream` với backpressure pull-based.
		let peeked: PeekedStream;
		try {
			peeked = await peekStream(
				body,
				Math.min(QUIZ_MEDIA_MAGIC_PEEK_BYTES, size + 1),
			);
		} catch (error) {
			console.error("[student] speaking media stream failed", { error });
			return c.json({ error: "upload failed" }, 500);
		}
		if (
			(peeked.ended && peeked.readBytes !== size) ||
			peeked.readBytes > size
		) {
			await peeked.abort("size mismatch");
			return c.json({ error: "size mismatch" }, 400);
		}
		if (!matchesQuizMediaMagic(contentType, peeked.head, size)) {
			await peeked.abort("unsupported media type");
			return c.json({ error: "unsupported media type" }, 415);
		}
		try {
			await store.put(newKey, peeked.stream, { contentType, size });
		} catch (error) {
			await peeked.abort("store error");
			discardNew();
			if (error instanceof MediaSizeMismatchError) {
				return c.json({ error: "size mismatch" }, 400);
			}
			throw error;
		}
		return null;
	};

	router.get("/me", (c) => {
		const { student: s, sessionUser } = c.get("studentCtx");
		return c.json(buildStudentMe(sessionUser, s));
	});

	// #320: tuition invoices of THIS student in the CURRENT org only.
	router.get("/invoices", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const db = deps.getDb();
		const rows = await db
			.select({
				id: invoice.id,
				amount: invoice.amount,
				paidAmount: invoice.paidAmount,
				status: invoice.status,
				due: invoice.due,
				type: invoice.type,
			})
			.from(invoice)
			.where(and(eq(invoice.orgId, orgId), eq(invoice.studentId, s.id)))
			.orderBy(asc(invoice.createdAt), asc(invoice.id));
		return c.json(
			rows.map((row) => ({
				id: row.id,
				invoiceCode: `INV-${row.id.slice(-8).toUpperCase()}`,
				amount: row.amount,
				paidAmount: row.paidAmount,
				amountDue: Math.max(row.amount - row.paidAmount, 0),
				status: row.status,
				due: row.due,
				type: row.type,
			})),
		);
	});

	router.get("/invoices/:id/payment", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const db = deps.getDb();
		const [row] = await db
			.select()
			.from(invoice)
			.where(
				and(
					eq(invoice.id, c.req.param("id")),
					eq(invoice.orgId, orgId),
					eq(invoice.studentId, s.id),
				),
			)
			.limit(1);
		if (!row) return c.json({ error: "invoice not found" }, 404);
		const refs = await ensurePaymentRefs(db, row.id, orgId);
		if (!refs) return c.json({ error: "invoice not found" }, 404);
		const instructions = await loadPaymentInstructions({ db, invoice: refs });
		return c.json(instructions);
	});

	router.get("/overview", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const db = deps.getDb();
		const now = deps.now ? deps.now() : new Date();

		const [enrollmentRows, teacherOf, milestoneLocks] = await Promise.all([
			db
				.select(studentClassColumns)
				.from(enrollment)
				.innerJoin(classTable, eq(enrollment.classId, classTable.id))
				.where(
					and(
						eq(enrollment.orgId, orgId),
						eq(enrollment.studentId, s.id),
						inArray(enrollment.status, ["invited", "active"]),
					),
				)
				.orderBy(asc(classTable.createdAt), asc(classTable.id)),
			loadClassTeachers(db, orgId),
			loadMilestoneLocks(db, orgId, s.id),
		]);

		const [progressByEnrollment, ...nextSessions] = await Promise.all([
			loadStudentSessionProgressByEnrollment(db, orgId, enrollmentRows),
			...enrollmentRows.map((cls) =>
				cls.status === "active" && cls.enrollmentStatus === "active"
					? loadNextSession(db, orgId, cls.id, now, cls.enrollmentId)
					: Promise.resolve(null),
			),
		]);

		const classes = enrollmentRows.map((cls, index) =>
			toStudentClass(
				cls,
				cls.status === "active" && cls.enrollmentStatus === "active"
					? redactLockedNextSession(
							nextSessions[index] ?? null,
							milestoneLocks.get(cls.id),
						)
					: null,
				teacherOf(cls.id),
				progressByEnrollment.get(cls.enrollmentId) ??
					computeStudentSessionProgress([], cls.sessionsTotal),
			),
		);

		const classAssignmentItems = await loadClassAssignmentItems(
			db,
			orgId,
			s.id,
			undefined,
			now,
			{ mode: "overview" },
		);

		const gradingRows = await db
			.select({
				id: assignment.id,
				title: assignment.title,
				due: assignment.due,
				scores: assignment.scores,
			})
			.from(assignment)
			.where(and(eq(assignment.orgId, orgId), eq(assignment.studentId, s.id)))
			.orderBy(desc(assignment.createdAt));

		const gradingItems = gradingRows.map((row) => ({
			id: row.id,
			title: row.title,
			source: "grading" as const,
			classId: null,
			className: null,
			due: row.due ?? "",
			submittedAt: null,
			scores: row.scores ?? null,
		}));

		const response: StudentOverview = {
			student: {
				id: s.id,
				name: s.name,
			},
			classes,
			assignments: [
				...withoutLockedAssignments(classAssignmentItems, milestoneLocks),
				...gradingItems,
			],
		};

		return c.json(response);
	});

	/** Các phần của một bộ đề đã giao cho chính học viên, đúng thứ tự phần. */
	router.get("/test-deliveries/:deliveryKey", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const db = deps.getDb();
		const given = await loadClassAssignmentItems(
			db,
			orgId,
			s.id,
			undefined,
			getNow(),
			{ testDeliveryKey: c.req.param("deliveryKey") },
		);
		const assignments = withoutLockedAssignments(
			given,
			await loadMilestoneLocks(db, orgId, s.id),
		);
		if (given.length > 0 && assignments.length === 0) {
			return c.json(MILESTONE_LOCKED_ERROR, 403);
		}
		assignments.sort(
			(a, b) =>
				(a.testDelivery?.position ?? 0) - (b.testDelivery?.position ?? 0),
		);
		const delivery = assignments[0]?.testDelivery;
		if (!delivery) return c.json({ error: "test not found" }, 404);
		return c.json({
			key: delivery.key,
			title: delivery.title,
			assignments,
		} satisfies StudentTestDeliveryResponse);
	});

	router.get("/classes/:classId", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const classId = c.req.param("classId");
		const db = deps.getDb();

		// IDOR guard: chỉ enrollment `active` của chính học viên trong org đang
		// chọn. Lớp org khác, lớp không ghi danh và enrollment `invited` đều 404.
		const [row] = await db
			.select({ ...studentClassColumns, startDate: classTable.startDate })
			.from(enrollment)
			.innerJoin(classTable, eq(enrollment.classId, classTable.id))
			.where(
				and(
					eq(enrollment.orgId, orgId),
					eq(enrollment.studentId, s.id),
					eq(enrollment.classId, classId),
					eq(enrollment.status, "active"),
				),
			)
			.limit(1);
		if (!row) return c.json({ error: "class not found" }, 404);

		const now = deps.now ? deps.now() : new Date();
		const curriculumLoading = loadClassCurriculumSummary(db, orgId, row.id);
		const [
			teacherOf,
			nextSession,
			lessonRows,
			meetingRows,
			visibleAssignments,
			curriculumSummary,
			directMaterialRows,
			absenceShiftMaps,
			milestoneLocks,
		] = await Promise.all([
			loadClassTeachers(db, orgId),
			row.status === "active"
				? loadNextSession(db, orgId, row.id, now, row.enrollmentId)
				: Promise.resolve(null),
			// Lọc theo enrollment (không theo lớp) để trạng thái riêng như
			// "vắng" là của chính học viên. `date` null theo cả lớp nên không
			// cần NULLS LAST; lớp legacy được sắp lại bởi orderStudentLessons.
			db
				.select({
					id: lesson.id,
					date: lesson.date,
					day: lesson.day,
					time: lesson.time,
					dur: lesson.dur,
					status: lesson.status,
					attendance: lesson.attendance,
					topic: lesson.topic,
					zoom: lesson.zoom,
				})
				.from(lesson)
				.where(
					and(
						eq(lesson.orgId, orgId),
						eq(lesson.enrollmentId, row.enrollmentId),
					),
				)
				.orderBy(
					asc(lesson.date),
					asc(lesson.day),
					asc(lesson.time),
					asc(lesson.id),
				),
			db
				.select({
					classId: classSessionMeeting.classId,
					date: classSessionMeeting.date,
					joinUrl: classSessionMeeting.joinUrl,
					recordingUrl: classSessionMeeting.recordingUrl,
					recordingPassword: classSessionMeeting.recordingPassword,
					recordingStatus: classSessionMeeting.recordingStatus,
					recordingStorageKey: classSessionMeeting.recordingStorageKey,
					recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
				})
				.from(classSessionMeeting)
				.where(
					and(
						eq(classSessionMeeting.orgId, orgId),
						eq(classSessionMeeting.classId, row.id),
					),
				),
			loadClassAssignmentItems(db, orgId, s.id, row.id, now, {
				mode: "class_detail",
			}),
			curriculumLoading,
			db
				.select({
					date: lessonMaterial.date,
					materialId: lessonMaterial.materialId,
					category: lessonMaterial.category,
				})
				.from(lessonMaterial)
				.where(
					and(
						eq(lessonMaterial.orgId, orgId),
						eq(lessonMaterial.classId, row.id),
					),
				),
			loadStudentAbsenceShiftMaps(db, orgId, [row.enrollmentId]),
			loadMilestoneLocks(db, orgId, s.id, {
				classId: row.id,
				loadCurriculum: () => curriculumLoading,
			}),
		]);
		const milestoneLock = milestoneLocks.get(row.id);
		const visibleCurriculum = (day: string) => {
			const entry = curriculumSummary.byDate.get(day);
			return milestoneLock
				? milestoneLock.visibleCurriculum(day, entry)
				: entry;
		};
		const assignments = withoutLockedAssignments(
			visibleAssignments,
			milestoneLocks,
		);

		const directByDate = new Map<
			string,
			{ lectures: Set<string>; homework: Set<string> }
		>();
		for (const item of directMaterialRows) {
			const bucket = directByDate.get(item.date) ?? {
				lectures: new Set<string>(),
				homework: new Set<string>(),
			};
			if (item.category === "homework") {
				bucket.homework.add(item.materialId);
			} else {
				bucket.lectures.add(item.materialId);
			}
			directByDate.set(item.date, bucket);
		}

		const assignmentsByDate = new Map<string, StudentAssignment[]>();
		for (const item of assignments) {
			if (!item.sessionDate) continue;
			const list = assignmentsByDate.get(item.sessionDate) ?? [];
			list.push(item);
			assignmentsByDate.set(item.sessionDate, list);
		}

		const meetingByDate = new Map(meetingRows.map((m) => [m.date, m]));
		const lessons = lessonRows.map((l) => {
			const base = toStudentClassLessonWithMeeting(
				l,
				l.date ? meetingByDate.get(l.date) : undefined,
				now,
				{
					absenceShiftedToDate:
						absenceShiftMaps.shiftedToBySourceId.get(l.id) ?? null,
					makeupFromDate:
						absenceShiftMaps.makeupFromByMakeupId.get(l.id) ?? null,
				},
			);
			const isShiftedAbsent =
				l.status === "absent" && l.attendance === "excused_shift";
			const isInactive =
				l.status === "holiday" || l.status === "cancelled" || isShiftedAbsent;
			const curr =
				l.date && l.status !== "holiday" && !isShiftedAbsent
					? visibleCurriculum(l.date)
					: undefined;
			let lectureCount = 0;
			let homeworkCount = 0;
			if (!isInactive && l.date) {
				const direct = directByDate.get(l.date);
				const lectureIds = new Set<string>(direct?.lectures ?? []);
				const homeworkIds = direct?.homework ?? new Set<string>();
				for (const bankId of curr?.bankMaterialIds ?? []) {
					if (!homeworkIds.has(bankId)) lectureIds.add(bankId);
				}
				lectureCount = lectureIds.size;
				homeworkCount = homeworkIds.size;
			}
			const assignmentCount =
				l.date && l.status !== "holiday"
					? countAssignedWork(assignmentsByDate.get(l.date) ?? [])
					: 0;
			return redactLockedLesson(
				{
					...base,
					...(curr
						? {
								moduleId: curr.moduleId,
								moduleTitle: curr.moduleTitle,
								syllabusTitle: curr.title,
								objectives: curr.objectives,
								lessonKind: curr.kind,
							}
						: {}),
					lectureCount,
					homeworkCount,
					assignmentCount,
				},
				milestoneLock,
			);
		});

		const response: StudentClassDetail = {
			class: {
				...toStudentClass(
					row,
					redactLockedNextSession(nextSession, milestoneLock),
					teacherOf(row.id),
					computeStudentSessionProgress(lessonRows, row.sessionsTotal),
				),
				startDate: row.startDate,
			},
			lessons: orderStudentLessons(lessons),
			assignments,
			syllabus: curriculumSummary.syllabus,
		};
		return c.json(response);
	});

	/**
	 * GET /api/student/classes/:classId/sessions/:date
	 *
	 * Chi tiết một buổi học của học viên: thông tin buổi, mục tiêu giáo trình,
	 * Bài giảng (tài liệu direct `lecture` + tài liệu giáo trình đã dedupe),
	 * Tài liệu mở rộng (tài liệu direct `homework` — giữ tên trường `homeworkMaterials`/`homeworkCount` để tương thích ngược),
	 * Bài tập được giao (bài tập tương tác gắn buổi theo `sessionDate`)
	 * và điều hướng buổi trước/sau trong chính enrollment hiện tại.
	 */
	router.get("/classes/:classId/sessions/:date", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const classId = c.req.param("classId");
		const date = parseStartDateStrict(c.req.param("date") ?? "");
		if (!date) return c.json({ error: "session not found" }, 404);
		const db = deps.getDb();

		const [row] = await db
			.select({ ...studentClassColumns })
			.from(enrollment)
			.innerJoin(classTable, eq(enrollment.classId, classTable.id))
			.where(
				and(
					eq(enrollment.orgId, orgId),
					eq(enrollment.studentId, s.id),
					eq(enrollment.classId, classId),
					eq(enrollment.status, "active"),
				),
			)
			.limit(1);
		if (!row) return c.json({ error: "session not found" }, 404);

		const now = deps.now ? deps.now() : new Date();
		const curriculumLoading = loadClassCurriculumSummary(db, orgId, row.id);
		const [
			teacherOf,
			allLessonRows,
			meetingRows,
			curriculumSummary,
			directMaterialRows,
			allAssignments,
			absenceShiftMaps,
			milestoneLocks,
		] = await Promise.all([
			loadClassTeachers(db, orgId),
			db
				.select({
					id: lesson.id,
					date: lesson.date,
					day: lesson.day,
					time: lesson.time,
					dur: lesson.dur,
					status: lesson.status,
					attendance: lesson.attendance,
					topic: lesson.topic,
					zoom: lesson.zoom,
				})
				.from(lesson)
				.where(
					and(
						eq(lesson.orgId, orgId),
						eq(lesson.enrollmentId, row.enrollmentId),
					),
				)
				.orderBy(
					asc(lesson.date),
					asc(lesson.day),
					asc(lesson.time),
					asc(lesson.id),
				),
			db
				.select({
					classId: classSessionMeeting.classId,
					date: classSessionMeeting.date,
					joinUrl: classSessionMeeting.joinUrl,
					recordingUrl: classSessionMeeting.recordingUrl,
					recordingPassword: classSessionMeeting.recordingPassword,
					recordingStatus: classSessionMeeting.recordingStatus,
					recordingStorageKey: classSessionMeeting.recordingStorageKey,
					recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
				})
				.from(classSessionMeeting)
				.where(
					and(
						eq(classSessionMeeting.orgId, orgId),
						eq(classSessionMeeting.classId, row.id),
						eq(classSessionMeeting.date, date),
					),
				)
				.limit(1),
			curriculumLoading,
			db
				.select({
					id: material.id,
					title: material.title,
					description: material.description,
					kind: material.kind,
					url: material.url,
					mimeType: material.mimeType,
					sizeBytes: material.sizeBytes,
					originalName: material.originalName,
					position: lessonMaterial.position,
					category: lessonMaterial.category,
					sourceTitle: lessonMaterial.sourceTitle,
					sourcePageStart: lessonMaterial.sourcePageStart,
					sourcePageEnd: lessonMaterial.sourcePageEnd,
				})
				.from(lessonMaterial)
				.innerJoin(
					material,
					and(
						eq(material.id, lessonMaterial.materialId),
						eq(material.orgId, orgId),
					),
				)
				.where(
					and(
						eq(lessonMaterial.orgId, orgId),
						eq(lessonMaterial.classId, row.id),
						eq(lessonMaterial.date, date),
					),
				)
				.orderBy(
					asc(lessonMaterial.position),
					asc(lessonMaterial.createdAt),
					asc(material.id),
				),
			loadClassAssignmentItems(db, orgId, s.id, row.id, now, {
				mode: "session_detail",
			}),
			loadStudentAbsenceShiftMaps(db, orgId, [row.enrollmentId]),
			loadMilestoneLocks(db, orgId, s.id, {
				classId: row.id,
				loadCurriculum: () => curriculumLoading,
			}),
		]);
		const milestoneLock = milestoneLocks.get(row.id);
		const visibleCurriculum = (day: string) => {
			const entry = curriculumSummary.byDate.get(day);
			return milestoneLock
				? milestoneLock.visibleCurriculum(day, entry)
				: entry;
		};
		const isLocked = milestoneLock?.covers(date) ?? false;

		const dateRows = allLessonRows.filter((l) => l.date === date);
		if (dateRows.length === 0) {
			return c.json({ error: "session not found" }, 404);
		}

		// Khi cùng ngày có nhiều ca, ưu tiên buổi đang hoạt động thay vì holiday/cancelled.
		const primaryRow =
			dateRows.find(
				(r) => r.status !== "holiday" && r.status !== "cancelled",
			) ?? dateRows[0];
		if (!primaryRow) {
			return c.json({ error: "session not found" }, 404);
		}
		const isInactive = dateRows.every(
			(r) =>
				r.status === "holiday" ||
				r.status === "cancelled" ||
				(r.status === "absent" && r.attendance === "excused_shift"),
		);
		const isAllHoliday = dateRows.every((r) => r.status === "holiday");
		const isAllHolidayOrShifted = dateRows.every(
			(r) =>
				r.status === "holiday" ||
				(r.status === "absent" && r.attendance === "excused_shift"),
		);

		// Tính buổi trước / buổi sau chỉ trên các ngày non-holiday thuộc chính enrollment này (dedupe).
		const byDate = new Map<string, typeof allLessonRows>();
		for (const item of allLessonRows) {
			if (!item.date) continue;
			const bucket = byDate.get(item.date) ?? [];
			bucket.push(item);
			byDate.set(item.date, bucket);
		}
		const teachingDates = [...byDate.keys()]
			.sort()
			.filter(
				(d) =>
					!(byDate.get(d) ?? []).every(
						(r) =>
							r.status === "holiday" ||
							(r.status === "absent" && r.attendance === "excused_shift"),
					),
			);
		const currentIndex = teachingDates.indexOf(date);
		const sessionNumber = currentIndex >= 0 ? currentIndex + 1 : null;
		let prevSessionDate: string | null = null;
		let nextSessionDate: string | null = null;
		for (const d of teachingDates) {
			if (d < date) prevSessionDate = d;
			else if (d > date && nextSessionDate === null) nextSessionDate = d;
		}

		const currEntry = !isAllHolidayOrShifted
			? visibleCurriculum(date)
			: undefined;

		let lectures: StudentLessonMaterialView[] = [];
		let homeworkMaterials: StudentLessonMaterialView[] = [];
		if (!isInactive && !isLocked) {
			const directViews: StudentLessonMaterialView[] = directMaterialRows.map(
				(r) => ({
					id: r.id,
					title: r.title,
					description: r.description,
					kind: isMaterialKind(r.kind) ? r.kind : "file",
					url: r.url,
					mimeType: r.mimeType,
					sizeBytes: r.sizeBytes,
					originalName: r.originalName,
					position: r.position,
					category: isLessonMaterialCategory(r.category)
						? r.category
						: "lecture",
					sourceTitle: r.sourceTitle ?? null,
					sourcePageStart: r.sourcePageStart ?? null,
					sourcePageEnd: r.sourcePageEnd ?? null,
				}),
			);
			const directLectures = directViews.filter(
				(item) => item.category !== "homework",
			);
			homeworkMaterials = directViews.filter(
				(item) => item.category === "homework",
			);
			const directIds = new Set(directViews.map((item) => item.id));
			const extraCurriculumIds = (currEntry?.bankMaterialIds ?? []).filter(
				(id) => !directIds.has(id),
			);
			let curriculumMaterials: StudentLessonMaterialView[] = [];
			if (extraCurriculumIds.length > 0) {
				const bankRows = await db
					.select({
						id: material.id,
						title: material.title,
						description: material.description,
						kind: material.kind,
						url: material.url,
						mimeType: material.mimeType,
						sizeBytes: material.sizeBytes,
						originalName: material.originalName,
					})
					.from(material)
					.where(
						and(
							eq(material.orgId, orgId),
							inArray(material.id, extraCurriculumIds),
						),
					);
				const byId = new Map(bankRows.map((rowItem) => [rowItem.id, rowItem]));
				curriculumMaterials = extraCurriculumIds.flatMap((id, idx) => {
					const m = byId.get(id);
					if (!m) return [];
					return [
						{
							id: m.id,
							title: m.title,
							description: m.description,
							kind: isMaterialKind(m.kind) ? m.kind : "file",
							url: m.url,
							mimeType: m.mimeType,
							sizeBytes: m.sizeBytes,
							originalName: m.originalName,
							position: idx,
							category: "lecture" as const,
							sourceTitle: null,
							sourcePageStart: null,
							sourcePageEnd: null,
						},
					];
				});
			}
			lectures = [...directLectures, ...curriculumMaterials];
		}

		const sessionAssignments = isAllHoliday
			? []
			: withoutLockedAssignments(allAssignments, milestoneLocks).filter(
					(item) => item.sessionDate === date,
				);
		const curriculum =
			currEntry && curriculumSummary.syllabus
				? {
						syllabusName: curriculumSummary.syllabus.name,
						moduleId: currEntry.moduleId,
						moduleTitle: currEntry.moduleTitle,
						title: currEntry.title,
						objectives: currEntry.objectives,
						kind: currEntry.kind,
					}
				: null;

		const meeting = meetingRows[0];
		const baseLesson = toStudentClassLessonWithMeeting(
			primaryRow,
			meeting,
			now,
			{
				absenceShiftedToDate:
					absenceShiftMaps.shiftedToBySourceId.get(primaryRow.id) ?? null,
				makeupFromDate:
					absenceShiftMaps.makeupFromByMakeupId.get(primaryRow.id) ?? null,
			},
		);

		const classType: ClassType =
			row.type === "communication" ? "communication" : "ielts";
		const response: StudentSessionDetailResponse = {
			class: {
				id: row.id,
				name: row.name,
				type: classType,
				level: normalizeClassLevel(classType, row.level),
				mode: row.mode,
				status: row.status === "paused" ? "paused" : "active",
				teacher: teacherOf(row.id),
			},
			session: {
				...redactLockedLesson(
					{
						...baseLesson,
						...(currEntry
							? {
									moduleId: currEntry.moduleId,
									moduleTitle: currEntry.moduleTitle,
									syllabusTitle: currEntry.title,
									objectives: currEntry.objectives,
									lessonKind: currEntry.kind,
								}
							: {}),
					},
					milestoneLock,
				),
				lectureCount: lectures.length,
				homeworkCount: homeworkMaterials.length,
				assignmentCount: countAssignedWork(sessionAssignments),
				sessionNumber,
				totalTeachingSessions: teachingDates.length,
			},
			curriculum,
			lectures,
			homeworkMaterials,
			assignments: sessionAssignments,
			prevSessionDate,
			nextSessionDate,
		};
		return c.json(response);
	});

	/**
	 * GET /api/student/classes/:classId/sessions/:date/zoom-join
	 *
	 * Kiểm tra cửa sổ tham gia Zoom phía server `[start - 30 phút, end)` theo
	 * giờ Việt Nam (UTC+7). Chỉ trả raw `joinUrl` khi học viên có enrollment
	 * `active`, lớp `active`, buổi chưa bị hủy/nghỉ lễ, có link `https://` hợp
	 * lệ và đang trong khung giờ mở lớp.
	 */
	router.get("/classes/:classId/sessions/:date/zoom-join", async (c) => {
		c.header("Cache-Control", "no-store");

		const { student: s, orgId } = c.get("studentCtx");
		const classId = c.req.param("classId");
		const date = parseStartDateStrict(c.req.param("date") ?? "");
		if (!date) {
			const body: StudentZoomJoinError = {
				error: formatZoomJoinWindowMessage({ status: "invalid" }),
				code: ZOOM_JOIN_ERROR_CODES.INVALID_SCHEDULE,
			};
			return c.json(body, 400);
		}

		const db = deps.getDb();
		const [cls] = await db
			.select({
				id: classTable.id,
				status: classTable.status,
				enrollmentId: enrollment.id,
			})
			.from(enrollment)
			.innerJoin(classTable, eq(enrollment.classId, classTable.id))
			.where(
				and(
					eq(enrollment.orgId, orgId),
					eq(classTable.orgId, orgId),
					eq(enrollment.studentId, s.id),
					eq(enrollment.classId, classId),
					eq(enrollment.status, "active"),
				),
			)
			.limit(1);

		if (!cls) {
			const body: StudentZoomJoinError = {
				error: "Không tìm thấy lớp học.",
				code: "CLASS_NOT_FOUND",
			};
			return c.json(body, 404);
		}

		if (cls.status === "paused") {
			const body: StudentZoomJoinError = {
				error: "Lớp học đang tạm dừng.",
				code: CLASS_ERROR_CODES.CLASS_PAUSED,
			};
			return c.json(body, 409);
		}

		const rows = await db
			.select({
				id: lesson.id,
				date: lesson.date,
				time: lesson.time,
				dur: lesson.dur,
				status: lesson.status,
				zoom: lesson.zoom,
			})
			.from(lesson)
			.where(
				and(
					eq(lesson.orgId, orgId),
					eq(lesson.enrollmentId, cls.enrollmentId),
					eq(lesson.classId, cls.id),
					eq(lesson.date, date),
				),
			)
			.orderBy(asc(lesson.time), asc(lesson.id));

		if (rows.length === 0) {
			const body: StudentZoomJoinError = {
				error: "Không tìm thấy buổi học.",
				code: ZOOM_JOIN_ERROR_CODES.NOT_AVAILABLE,
			};
			return c.json(body, 404);
		}

		const activeRows = rows.filter(
			(r) => r.status !== "cancelled" && r.status !== "holiday",
		);
		const firstActive = activeRows[0];
		if (!firstActive) {
			const body: StudentZoomJoinError = {
				error: "Buổi học đã bị hủy hoặc dời lịch nghỉ lễ.",
				code: ZOOM_JOIN_ERROR_CODES.SESSION_INACTIVE,
			};
			return c.json(body, 409);
		}
		if (await isSessionLocked(db, orgId, s.id, cls.id, date)) {
			return c.json(MILESTONE_LOCKED_ERROR, 403);
		}

		const now = deps.now ? deps.now() : new Date();
		const nowMs = now.getTime();

		const [meeting] = await db
			.select({ joinUrl: classSessionMeeting.joinUrl })
			.from(classSessionMeeting)
			.where(
				and(
					eq(classSessionMeeting.orgId, orgId),
					eq(classSessionMeeting.classId, cls.id),
					eq(classSessionMeeting.date, date),
				),
			)
			.limit(1);
		const meetingJoinUrl = meeting?.joinUrl?.trim() ?? "";

		const evaluatedRows = activeRows.map((row) => {
			const joinUrl = row.zoom.trim() || meetingJoinUrl;
			return {
				row,
				joinUrl,
				hasValidZoom: isValidZoomJoinUrl(joinUrl),
				windowResult: evaluateZoomJoinWindow({
					date: row.date,
					time: row.time,
					dur: row.dur,
					nowMs,
				}),
			};
		});

		// Khi cùng ngày có nhiều buổi active (vd sáng 08:00 và tối 19:00), chọn theo
		// thứ tự ưu tiên: (1) buổi đang mở (ưu tiên buổi có link Zoom hợp lệ),
		// (2) buổi sắp tới gần nhất (`too_early`, ưu tiên có link Zoom — khớp nút UI),
		// (3) buổi vừa kết thúc gần nhất (`ended`), rồi fallback buổi đầu tiên.
		const picked =
			evaluatedRows.find(
				(e) => e.windowResult.status === "open" && e.hasValidZoom,
			) ??
			evaluatedRows.find((e) => e.windowResult.status === "open") ??
			evaluatedRows.find(
				(e) => e.windowResult.status === "too_early" && e.hasValidZoom,
			) ??
			evaluatedRows.find((e) => e.windowResult.status === "too_early") ??
			[...evaluatedRows]
				.reverse()
				.find((e) => e.windowResult.status === "ended" && e.hasValidZoom) ??
			[...evaluatedRows]
				.reverse()
				.find((e) => e.windowResult.status === "ended") ??
			evaluatedRows[0];

		if (!picked) {
			const body: StudentZoomJoinError = {
				error: "Không tìm thấy buổi học.",
				code: ZOOM_JOIN_ERROR_CODES.NOT_AVAILABLE,
			};
			return c.json(body, 404);
		}

		const { row: target, joinUrl, windowResult } = picked;

		if (!isValidZoomJoinUrl(joinUrl)) {
			const body: StudentZoomJoinError = {
				error: "Buổi học chưa có link Zoom.",
				code: ZOOM_JOIN_ERROR_CODES.NOT_AVAILABLE,
			};
			return c.json(body, 404);
		}

		if (windowResult.status === "invalid") {
			const body: StudentZoomJoinError = {
				error: formatZoomJoinWindowMessage({ status: "invalid" }),
				code: ZOOM_JOIN_ERROR_CODES.INVALID_SCHEDULE,
			};
			return c.json(body, 409);
		}

		const openAt = new Date(windowResult.openMs).toISOString();
		const closeAt = new Date(windowResult.closeMs).toISOString();

		if (windowResult.status === "too_early") {
			const body: StudentZoomJoinError = {
				error: formatZoomJoinWindowMessage({
					status: "too_early",
					date: target.date,
					time: target.time,
					dur: target.dur,
					openAt,
					closeAt,
				}),
				code: ZOOM_JOIN_ERROR_CODES.TOO_EARLY,
				date: target.date ?? date,
				time: target.time,
				dur: target.dur,
				openAt,
				closeAt,
			};
			return c.json(body, 403);
		}

		if (windowResult.status === "ended") {
			const body: StudentZoomJoinError = {
				error: formatZoomJoinWindowMessage({
					status: "ended",
					date: target.date,
					time: target.time,
					dur: target.dur,
					openAt,
					closeAt,
				}),
				code: ZOOM_JOIN_ERROR_CODES.ENDED,
				date: target.date ?? date,
				time: target.time,
				dur: target.dur,
				openAt,
				closeAt,
			};
			return c.json(body, 403);
		}

		const response: StudentZoomJoinResponse = {
			joinUrl,
			openAt,
			closeAt,
		};
		return c.json(response, 200);
	});

	/**
	 * GET /api/student/classes/:classId/sessions/:date/recording/video
	 *
	 * Phát stream video recording từ kho R2 (hỗ trợ `Range: bytes=` trả 206).
	 * Chỉ cho phép học viên có enrollment `active` ở lớp đó và có buổi học
	 * cùng ngày không bị `cancelled`/`holiday`. Trả 410 khi đã hết hạn 90 ngày.
	 */
	router.get("/classes/:classId/sessions/:date/recording/video", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const classId = c.req.param("classId") ?? "";
		const date = parseStartDateStrict(c.req.param("date") ?? "");
		if (!date) {
			c.header("Cache-Control", "no-store");
			return c.json(
				{ error: "Ngày buổi học không hợp lệ.", reason: "invalid-date" },
				400,
			);
		}

		const store = deps.getRecordingStore?.();
		if (!store) {
			c.header("Cache-Control", "no-store");
			return c.json(
				{
					error: "Chưa cấu hình kho lưu trữ recording.",
					code: RECORDING_ERROR_CODES.DISABLED,
				},
				503,
			);
		}

		const db = deps.getDb();
		const [enr] = await db
			.select({ id: enrollment.id })
			.from(enrollment)
			.innerJoin(classTable, eq(enrollment.classId, classTable.id))
			.where(
				and(
					eq(enrollment.orgId, orgId),
					eq(classTable.orgId, orgId),
					eq(enrollment.studentId, s.id),
					eq(enrollment.classId, classId),
					eq(enrollment.status, "active"),
				),
			)
			.limit(1);

		if (!enr) {
			c.header("Cache-Control", "no-store");
			return c.json(
				{
					error: "Không tìm thấy recording.",
					code: RECORDING_ERROR_CODES.NOT_FOUND,
				},
				404,
			);
		}

		const lessonRows = await db
			.select({ id: lesson.id, status: lesson.status })
			.from(lesson)
			.where(
				and(
					eq(lesson.orgId, orgId),
					eq(lesson.enrollmentId, enr.id),
					eq(lesson.classId, classId),
					eq(lesson.date, date),
				),
			);

		const hasActiveLesson = lessonRows.some(
			(r) => r.status !== "cancelled" && r.status !== "holiday",
		);
		if (!hasActiveLesson) {
			c.header("Cache-Control", "no-store");
			return c.json(
				{
					error: "Không tìm thấy recording.",
					code: RECORDING_ERROR_CODES.NOT_FOUND,
				},
				404,
			);
		}

		if (await isSessionLocked(db, orgId, s.id, classId, date)) {
			c.header("Cache-Control", "no-store");
			return c.json(MILESTONE_LOCKED_ERROR, 403);
		}

		const [meeting] = await db
			.select({
				recordingStatus: classSessionMeeting.recordingStatus,
				recordingStorageKey: classSessionMeeting.recordingStorageKey,
				recordingMimeType: classSessionMeeting.recordingMimeType,
				recordingSizeBytes: classSessionMeeting.recordingSizeBytes,
				recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
			})
			.from(classSessionMeeting)
			.where(
				and(
					eq(classSessionMeeting.orgId, orgId),
					eq(classSessionMeeting.classId, classId),
					eq(classSessionMeeting.date, date),
				),
			)
			.limit(1);

		if (!meeting) {
			c.header("Cache-Control", "no-store");
			return c.json(
				{
					error: "Không tìm thấy recording.",
					code: RECORDING_ERROR_CODES.NOT_FOUND,
				},
				404,
			);
		}

		const now = getNow();
		const isExpired =
			meeting.recordingStatus === "expired" ||
			Boolean(
				meeting.recordingStorageKey &&
					meeting.recordingExpiresAt &&
					meeting.recordingExpiresAt.getTime() <= now.getTime(),
			);
		if (isExpired) {
			c.header("Cache-Control", "no-store");
			return c.json(
				{
					error: "Recording đã hết hạn lưu trữ (90 ngày).",
					code: RECORDING_ERROR_CODES.EXPIRED,
				},
				410,
			);
		}

		if (!meeting.recordingStorageKey) {
			c.header("Cache-Control", "no-store");
			return c.json(
				{
					error: "Buổi học chưa có video recording lưu trữ.",
					code: RECORDING_ERROR_CODES.NOT_FOUND,
				},
				404,
			);
		}

		const response = await recordingVideoResponse(
			store,
			{
				storageKey: meeting.recordingStorageKey,
				mimeType: meeting.recordingMimeType,
				sizeBytes: meeting.recordingSizeBytes,
				fileName: `recording-${date}.mp4`,
			},
			{ rangeHeader: c.req.header("Range") },
		);

		if (!response) {
			c.header("Cache-Control", "no-store");
			return c.json(
				{
					error: "Không tìm thấy file video recording trong kho lưu trữ.",
					code: RECORDING_ERROR_CODES.NOT_FOUND,
				},
				404,
			);
		}

		return response;
	});

	/**
	 * GET /api/student/schedule (#584)
	 *
	 * Lịch học gộp của tất cả các lớp mà học viên đang tham gia (enrollment active)
	 * trong tổ chức đang chọn. Lessons được sắp xếp theo trình tự thời gian (buổi có ngày
	 * sắp xếp toàn cục date/time asc, buổi legacy giữ thứ tự heuristic theo lớp).
	 */
	router.get("/schedule", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const db = deps.getDb();

		const classRows = await db
			.select(studentClassColumns)
			.from(enrollment)
			.innerJoin(classTable, eq(enrollment.classId, classTable.id))
			.where(
				and(
					eq(enrollment.orgId, orgId),
					eq(enrollment.studentId, s.id),
					eq(enrollment.status, "active"),
				),
			)
			.orderBy(asc(classTable.name), asc(classTable.id));

		if (classRows.length === 0) {
			const emptyResponse: StudentScheduleResponse = {
				classes: [],
				lessons: [],
			};
			return c.json(emptyResponse);
		}

		const now = deps.now ? deps.now() : new Date();
		const classIds = classRows.map((r) => r.id);
		const [
			teacherOf,
			milestoneLocks,
			lessonRows,
			meetingRows,
			...nextSessions
		] = await Promise.all([
			loadClassTeachers(db, orgId),
			loadMilestoneLocks(db, orgId, s.id),
			db
				.select({
					id: lesson.id,
					classId: lesson.classId,
					className: classTable.name,
					enrollmentId: lesson.enrollmentId,
					date: lesson.date,
					day: lesson.day,
					time: lesson.time,
					dur: lesson.dur,
					status: lesson.status,
					attendance: lesson.attendance,
					topic: lesson.topic,
					zoom: lesson.zoom,
				})
				.from(lesson)
				.innerJoin(enrollment, eq(lesson.enrollmentId, enrollment.id))
				.innerJoin(classTable, eq(lesson.classId, classTable.id))
				.where(
					and(
						eq(lesson.orgId, orgId),
						eq(enrollment.orgId, orgId),
						eq(enrollment.studentId, s.id),
						eq(enrollment.status, "active"),
					),
				)
				.orderBy(
					asc(lesson.date),
					asc(lesson.day),
					asc(lesson.time),
					asc(lesson.id),
				),
			db
				.select({
					classId: classSessionMeeting.classId,
					date: classSessionMeeting.date,
					joinUrl: classSessionMeeting.joinUrl,
					recordingUrl: classSessionMeeting.recordingUrl,
					recordingPassword: classSessionMeeting.recordingPassword,
					recordingStatus: classSessionMeeting.recordingStatus,
					recordingStorageKey: classSessionMeeting.recordingStorageKey,
					recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
				})
				.from(classSessionMeeting)
				.where(
					and(
						eq(classSessionMeeting.orgId, orgId),
						inArray(classSessionMeeting.classId, classIds),
					),
				),
			...classRows.map((r) =>
				r.status === "active"
					? loadNextSession(db, orgId, r.id, now, r.enrollmentId)
					: Promise.resolve(null),
			),
		]);

		// Gom bài học theo enrollment TRƯỚC khi lọc lớp paused để giữ đúng tiến độ buổi học
		// và heuristic orderStudentLessons cho lớp legacy.
		const lessonsByEnrollment = new Map<string, typeof lessonRows>();
		for (const row of lessonRows) {
			const list = lessonsByEnrollment.get(row.enrollmentId) ?? [];
			list.push(row);
			lessonsByEnrollment.set(row.enrollmentId, list);
		}

		const classes = classRows.map((row, index) =>
			toStudentClass(
				row,
				redactLockedNextSession(
					nextSessions[index] ?? null,
					milestoneLocks.get(row.id),
				),
				teacherOf(row.id),
				computeStudentSessionProgress(
					lessonsByEnrollment.get(row.enrollmentId) ?? [],
					row.sessionsTotal,
				),
			),
		);

		const absenceShiftMaps = await loadStudentAbsenceShiftMaps(
			db,
			orgId,
			lessonRows.map((l) => l.enrollmentId),
		);
		const meetingByKey = new Map(
			meetingRows.map((m) => [`${m.classId}|${m.date}`, m]),
		);

		const datedLessons: StudentScheduleLesson[] = [];
		const undatedLessons: StudentScheduleLesson[] = [];

		for (const classRow of classRows) {
			const rawClassLessons = (
				lessonsByEnrollment.get(classRow.enrollmentId) ?? []
			).filter(
				(l) =>
					classRow.status === "active" ||
					l.status === "completed" ||
					l.status === "absent",
			);
			if (rawClassLessons.length === 0) continue;

			const ordered = orderStudentLessons(
				rawClassLessons.map((l) =>
					toStudentClassLessonWithMeeting(
						l,
						l.date ? meetingByKey.get(`${classRow.id}|${l.date}`) : undefined,
						now,
						{
							absenceShiftedToDate:
								absenceShiftMaps.shiftedToBySourceId.get(l.id) ?? null,
							makeupFromDate:
								absenceShiftMaps.makeupFromByMakeupId.get(l.id) ?? null,
						},
					),
				),
			);

			for (const lessonItem of ordered) {
				const scheduleLesson: StudentScheduleLesson = {
					...redactLockedLesson(lessonItem, milestoneLocks.get(classRow.id)),
					classId: classRow.id,
					className: classRow.name,
				};
				if (scheduleLesson.date != null) {
					datedLessons.push(scheduleLesson);
				} else {
					undatedLessons.push(scheduleLesson);
				}
			}
		}

		// Sắp xếp các buổi có ngày theo thời gian toàn cục
		datedLessons.sort((a, b) => {
			const dateCmp = (a.date ?? "").localeCompare(b.date ?? "");
			if (dateCmp !== 0) return dateCmp;
			const timeCmp = a.time.localeCompare(b.time);
			if (timeCmp !== 0) return timeCmp;
			const classCmp = a.classId.localeCompare(b.classId);
			if (classCmp !== 0) return classCmp;
			return a.id.localeCompare(b.id);
		});

		const response: StudentScheduleResponse = {
			classes,
			lessons: [...datedLessons, ...undatedLessons],
		};

		return c.json(response);
	});

	router.post("/onboarding", async (c) => {
		const { student: s, sessionUser } = c.get("studentCtx");
		const db = deps.getDb();

		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		const parsed = studentOnboardingStructureSchema.safeParse(raw);
		if (!parsed.success) {
			return c.json({ error: "invalid body" }, 400);
		}

		const {
			examInterest,
			currentLevel,
			targetScore,
			learningGoals,
			learningGoalsNote,
			dailyStudyHours,
			entryScore,
		} = parsed.data;
		// Phân biệt omit (`undefined` → giữ nguyên điểm đã lưu) vs `""` (học viên xoá trắng trên UI).
		const hasExplicitEntryScore = entryScore !== undefined;
		const nextEntryScore = hasExplicitEntryScore
			? entryScore.length > 0
				? entryScore
				: null
			: undefined;
		const effectiveEntryScore = hasExplicitEntryScore
			? (nextEntryScore ?? null)
			: (s.entryScore ?? null);
		const consistencyIssues = validateOnboardingConsistency({
			examInterest,
			currentLevel,
			targetScore,
			entryScore: effectiveEntryScore,
		});
		if (consistencyIssues.length > 0) {
			return c.json(
				{
					error:
						consistencyIssues[0]?.message ??
						"Thông tin onboarding chưa nhất quán.",
					code: STUDENT_ERROR_CODES.ONBOARDING_CONTRADICTION,
					issues: consistencyIssues,
				},
				400,
			);
		}

		await db
			.update(student)
			.set({
				examInterest,
				currentLevel,
				targetScore,
				learningGoals: JSON.stringify([...learningGoals]),
				learningGoalsNote: learningGoalsNote?.length ? learningGoalsNote : null,
				dailyStudyHours,
				...(hasExplicitEntryScore ? { entryScore: nextEntryScore } : {}),
				onboardingCompletedAt: new Date(),
			})
			.where(eq(student.id, s.id));

		const [updated] = await db
			.select()
			.from(student)
			.where(eq(student.id, s.id))
			.limit(1);
		if (!updated) {
			return c.json({ error: STUDENT_ERROR_CODES.NOT_LINKED }, 403);
		}
		return c.json(buildStudentMe(sessionUser, updated), 200);
	});

	/**
	 * POST /api/student/enrollments/:enrollmentId/accept
	 *
	 * Học viên xác nhận tham gia lớp: enrollment 'invited' -> 'active' (sinh
	 * sessionPackage + lessons). Logic dùng chung với nút "Kích hoạt" của
	 * teacher nằm ở enrollment-activation.ts (idempotent, CAS).
	 * Scope: enrollment phải thuộc về chính học viên này trong org đang chọn —
	 * student không thể kích hoạt enrollment của học viên khác.
	 */
	router.post("/enrollments/:enrollmentId/accept", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const db = deps.getDb();
		const enrollmentId = c.req.param("enrollmentId");

		const [owned] = await db
			.select({ studentId: enrollment.studentId })
			.from(enrollment)
			.where(and(eq(enrollment.id, enrollmentId), eq(enrollment.orgId, orgId)));
		if (!owned || owned.studentId !== s.id) {
			return c.json({ error: "enrollment not found" }, 404);
		}

		const result = await activateEnrollment(db, orgId, enrollmentId, getNow());
		if (result.ok) {
			return c.json({ ok: true });
		}
		if (result.error === "class-paused") {
			return c.json(
				{
					error: "Lớp đang tạm dừng, chưa thể tham gia.",
					code: CLASS_ERROR_CODES.CLASS_PAUSED,
				},
				409,
			);
		}
		if (result.error === "removed") {
			return c.json(
				{
					error: "Học viên đã bị xóa khỏi lớp.",
					code: ENROLLMENT_ERROR_CODES.ALREADY_REMOVED,
				},
				409,
			);
		}
		if (result.error === "enrollment-status-changed") {
			return c.json(
				{
					error: "Trạng thái ghi danh đã thay đổi.",
					code: ENROLLMENT_ERROR_CODES.STATUS_CHANGED,
				},
				409,
			);
		}
		return c.json(
			{
				error:
					result.error === "class" ? "class not found" : "enrollment not found",
			},
			404,
		);
	});

	/**
	 * GET /api/student/assignments/:assignmentId/quiz — đề sạch cho take.
	 * Ownership: student phải là target của lượt giao (inner join target,
	 * org predicate) — không phải target → 404. Questions lấy từ snapshot
	 * khi attempt tồn tại (RT#3); answer/alts/note không bao giờ xuống wire
	 * (RT#6).
	 */
	router.get("/assignments/:assignmentId/quiz", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const assignmentId = c.req.param("assignmentId");
		const db = deps.getDb();

		const [row] = await db
			.select({
				classId: classAssignment.classId,
				classType: classTable.type,
				title: classAssignment.title,
				due: classAssignment.due,
				dueAt: classAssignment.dueAt,
				promptId: classAssignment.promptId,
				sessionDate: classAssignment.sessionDate,
			})
			.from(classAssignment)
			.innerJoin(
				classAssignmentTarget,
				and(
					eq(classAssignmentTarget.assignmentId, classAssignment.id),
					eq(classAssignmentTarget.orgId, orgId),
					eq(classAssignmentTarget.studentId, s.id),
				),
			)
			.innerJoin(
				enrollment,
				and(
					eq(enrollment.orgId, orgId),
					eq(enrollment.classId, classAssignment.classId),
					eq(enrollment.studentId, s.id),
					eq(enrollment.status, "active"),
				),
			)
			.leftJoin(
				classTable,
				and(
					eq(classTable.id, classAssignment.classId),
					eq(classTable.orgId, orgId),
				),
			)
			.where(
				and(
					eq(classAssignment.id, assignmentId),
					eq(classAssignment.orgId, orgId),
					accessibleAssignmentFilter(getNow()),
				),
			);
		if (!row) {
			return c.json({ error: "assignment not found" }, 404);
		}

		const [prompt] = await db
			.select()
			.from(assignmentPrompt)
			.where(
				and(
					eq(assignmentPrompt.id, row.promptId),
					eq(assignmentPrompt.orgId, orgId),
				),
			);
		if (!prompt) {
			return c.json({ error: "assignment not found" }, 404);
		}

		const [attempt] = await db
			.select()
			.from(quizAttempt)
			.where(
				and(
					eq(quizAttempt.assignmentId, assignmentId),
					eq(quizAttempt.orgId, orgId),
					eq(quizAttempt.studentId, s.id),
				),
			);
		if (
			attempt?.status !== "submitted" &&
			(await isSessionLocked(db, orgId, s.id, row.classId, row.sessionDate))
		) {
			c.header("Cache-Control", "no-store");
			return c.json(MILESTONE_LOCKED_ERROR, 403);
		}

		const liveQuestions = parseQuizQuestions(prompt.questions, row.promptId);
		const questions = attempt
			? withLiveShadowingTimings(
					parseQuizQuestions(attempt.questionsSnapshot, attempt.id),
					liveQuestions,
				)
			: liveQuestions;

		const liveGroups = parseStudentQuizGroups(prompt.groups);
		const liveOptionBank = parseQuizOptionBank(prompt.optionBank);
		const resolvedBanks = attempt
			? applyOptionBankSnapshot(
					liveOptionBank,
					liveGroups,
					attempt.optionBankSnapshot,
				)
			: { optionBank: liveOptionBank, groups: liveGroups };
		const promptGroups = resolvedBanks.groups;

		const wordBank =
			prompt.skill === "speaking"
				? parseWordBank(prompt.wordBank, prompt.id)
				: [];

		const speakingMediaRows =
			attempt && prompt.skill === "speaking"
				? await loadAttemptMediaList(db, orgId, attempt)
				: [];
		const includeMediaItems = shouldSerializeMediaItems(
			prompt.skill,
			c.req.query("mediaV"),
			speakingMediaRows.length,
		);

		const detail: StudentQuizDetail = {
			assignmentId,
			classId: row.classId ?? null,
			title: sanitizeStudentDisplayTitle(row.title, row.classType),
			due: row.due,
			dueAt:
				row.dueAt instanceof Date && Number.isFinite(row.dueAt.getTime())
					? row.dueAt.toISOString()
					: null,
			...buildStudentQuizContent({
				skill: prompt.skill,
				part: prompt.part,
				type: prompt.type,
				band: prompt.band,
				level: prompt.level,
				intro: prompt.intro,
				prompt: prompt.prompt,
				passage: prompt.passage,
				cueTopic: prompt.cueTopic,
				cuePoints: prompt.cuePoints,
				audioName: prompt.audioName,
				hasAudio: Boolean(prompt.audioUrl || prompt.audioKey),
				youtubeId: prompt.youtubeId,
				imageUrl: prompt.imageUrl,
				optionBank: resolvedBanks.optionBank,
				wordBank,
				note: prompt.note,
				questions,
				groups: promptGroups,
				writing:
					prompt.writingPart !== null
						? {
								part: prompt.writingPart,
								type: prompt.writingType ?? "",
								prompt: prompt.writingPrompt,
							}
						: null,
				classType: row.classType,
			}),
			attempt: attempt
				? {
						id: attempt.id,
						status: attempt.status as QuizAttemptStatus,
						answers: parseQuizAnswers(attempt.answers),
						essay:
							prompt.skill === "writing"
								? essayToPlain(attempt.essay).text
								: attempt.essay,
						media:
							prompt.skill === "speaking" && speakingMediaRows[0]
								? toQuizAttemptMediaFromRow(speakingMediaRows[0])
								: toQuizAttemptMedia(attempt),
						...(includeMediaItems
							? {
									mediaItems: speakingMediaRows.map(toQuizAttemptMediaItem),
								}
							: {}),
						startedAt: attempt.startedAt.toISOString(),
					}
				: null,
		};
		c.header("Cache-Control", "no-store");
		c.header("Vary", "Cookie, x-student-org-id");
		c.header("X-Server-Now", getNow().toISOString());
		return c.json(detail);
	});

	router.get("/assignments/:assignmentId/audio", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const assignmentId = c.req.param("assignmentId");
		const db = deps.getDb();
		const [row] = await db
			.select({
				classId: classAssignment.classId,
				sessionDate: classAssignment.sessionDate,
				submittedAt: classAssignmentTarget.submittedAt,
				audioUrl: assignmentPrompt.audioUrl,
				audioKey: assignmentPrompt.audioKey,
				audioName: assignmentPrompt.audioName,
			})
			.from(classAssignment)
			.innerJoin(
				classAssignmentTarget,
				and(
					eq(classAssignmentTarget.assignmentId, classAssignment.id),
					eq(classAssignmentTarget.orgId, orgId),
					eq(classAssignmentTarget.studentId, s.id),
				),
			)
			.innerJoin(
				assignmentPrompt,
				and(
					eq(assignmentPrompt.id, classAssignment.promptId),
					eq(assignmentPrompt.orgId, orgId),
				),
			)
			.where(
				and(
					eq(classAssignment.id, assignmentId),
					eq(classAssignment.orgId, orgId),
					accessibleAssignmentFilter(getNow()),
					sql`(EXISTS (SELECT 1 FROM ${enrollment} e WHERE e.org_id = ${orgId} AND e.class_id = ${classAssignment.classId} AND e.student_id = ${s.id} AND e.status = 'active') OR EXISTS (SELECT 1 FROM ${quizAttempt} qa WHERE qa.org_id = ${orgId} AND qa.assignment_id = ${classAssignment.id} AND qa.student_id = ${s.id} AND qa.status = 'submitted'))`,
				),
			)
			.limit(1);
		if (!row || (!row.audioUrl && !row.audioKey)) {
			return c.json({ error: "audio not found" }, 404);
		}
		if (
			row.submittedAt === null &&
			(await isSessionLocked(db, orgId, s.id, row.classId, row.sessionDate))
		) {
			c.header("Cache-Control", "no-store");
			return c.json(MILESTONE_LOCKED_ERROR, 403);
		}
		return serveStudyPackAudio({
			audioKey: row.audioKey,
			audioUrl: row.audioUrl,
			audioName: row.audioName,
			rangeHeader: c.req.header("Range"),
			ifNoneMatch: c.req.header("If-None-Match"),
			cacheControl: "private, no-cache",
			vary: "Cookie, x-student-org-id",
			getLibraryAudioStore: deps.getLibraryAudioStore,
			fetchExternalAudio: deps.fetchExternalAudio,
		});
	});

	/**
	 * POST /api/student/assignments/:assignmentId/quiz/start — snapshot đề
	 * (đầy đủ key) vào attempt lúc start. Idempotent resume: đã có attempt
	 * in_progress → trả lại cùng attemptId; unique-race → re-read (backstop
	 * enrollment-activation.ts:206-209). 409 nếu đã submit (không retake v1).
	 */
	router.post("/assignments/:assignmentId/quiz/start", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const assignmentId = c.req.param("assignmentId");
		const db = deps.getDb();

		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		if (!quizAttemptActionSchema.safeParse(raw).success) {
			return c.json({ error: "invalid body" }, 400);
		}

		const [target] = await db
			.select({
				promptId: classAssignment.promptId,
				classId: classAssignment.classId,
				sessionDate: classAssignment.sessionDate,
			})
			.from(classAssignment)
			.innerJoin(
				classAssignmentTarget,
				and(
					eq(classAssignmentTarget.assignmentId, classAssignment.id),
					eq(classAssignmentTarget.orgId, orgId),
					eq(classAssignmentTarget.studentId, s.id),
				),
			)
			.innerJoin(
				enrollment,
				and(
					eq(enrollment.orgId, orgId),
					eq(enrollment.classId, classAssignment.classId),
					eq(enrollment.studentId, s.id),
					eq(enrollment.status, "active"),
				),
			)
			.where(
				and(
					eq(classAssignment.id, assignmentId),
					eq(classAssignment.orgId, orgId),
					accessibleAssignmentFilter(getNow()),
				),
			);
		if (!target) {
			return c.json({ error: "assignment not found" }, 404);
		}

		const attemptFilter = and(
			eq(quizAttempt.assignmentId, assignmentId),
			eq(quizAttempt.orgId, orgId),
			eq(quizAttempt.studentId, s.id),
		);
		const [existing] = await db.select().from(quizAttempt).where(attemptFilter);
		if (existing?.status === "submitted") {
			return c.json({ error: "attempt already submitted" }, 409);
		}
		if (
			await isSessionLocked(db, orgId, s.id, target.classId, target.sessionDate)
		) {
			return c.json(MILESTONE_LOCKED_ERROR, 403);
		}
		if (existing) {
			return c.json({ attemptId: existing.id }, 200);
		}

		const [prompt] = await db
			.select({
				skill: assignmentPrompt.skill,
				questions: assignmentPrompt.questions,
				optionBank: assignmentPrompt.optionBank,
				groups: assignmentPrompt.groups,
			})
			.from(assignmentPrompt)
			.where(
				and(
					eq(assignmentPrompt.id, target.promptId),
					eq(assignmentPrompt.orgId, orgId),
				),
			);
		if (!prompt) {
			return c.json({ error: "assignment not found" }, 404);
		}

		const optionBankSnapshot = buildPromptOptionBankSnapshot(
			parseQuizOptionBank(prompt.optionBank),
			parseStudentQuizGroups(prompt.groups),
		);
		const parsedQuestions = parseQuizQuestions(
			prompt.questions,
			target.promptId,
		);

		const attemptId = crypto.randomUUID();
		try {
			await db.insert(quizAttempt).values({
				id: attemptId,
				orgId,
				assignmentId,
				studentId: s.id,
				mode: sql<string>`CASE WHEN EXISTS (SELECT 1 FROM ${enrollment} WHERE ${enrollment.orgId} = ${orgId} AND ${enrollment.classId} = ${target.classId} AND ${enrollment.studentId} = ${s.id} AND ${enrollment.status} = 'active') AND EXISTS (SELECT 1 FROM ${classAssignmentTarget} WHERE ${classAssignmentTarget.orgId} = ${orgId} AND ${classAssignmentTarget.assignmentId} = ${assignmentId} AND ${classAssignmentTarget.studentId} = ${s.id}) AND EXISTS (SELECT 1 FROM ${classAssignment} WHERE ${classAssignment.id} = ${assignmentId} AND ${classAssignment.promptId} = ${target.promptId}) THEN 'assignment' ELSE NULL END`,
				questionsSnapshot: JSON.stringify(parsedQuestions),
				totalQuestions: isAutoGradableSkill(prompt.skill)
					? parsedQuestions.length
					: 0,
				optionBankSnapshot,
				answers: "{}",
				startedAt: getNow(),
			});
			return c.json({ attemptId }, 201);
		} catch (err) {
			// Unique (assignmentId, studentId) race — request đồng thời khác
			// đã insert: re-read và resume attempt đó.
			const [raced] = await db.select().from(quizAttempt).where(attemptFilter);
			if (raced) {
				if (raced.status === "submitted") {
					return c.json({ error: "attempt already submitted" }, 409);
				}
				return c.json({ attemptId: raced.id }, 200);
			}
			if (
				isRollbackableConstraintError(err) ||
				(err instanceof Error && isRollbackableConstraintError(err.cause))
			) {
				// Giáo viên vừa đổi đề của lượt giao: 409 để client tải lại đề mới.
				const [current] = await db
					.select({ promptId: classAssignment.promptId })
					.from(classAssignment)
					.where(
						and(
							eq(classAssignment.id, assignmentId),
							eq(classAssignment.orgId, orgId),
						),
					);
				if (current && current.promptId !== target.promptId) {
					return c.json({ error: "assignment prompt changed" }, 409);
				}
				return c.json({ error: "assignment not found" }, 404);
			}
			throw err;
		}
	});

	/**
	 * PATCH /api/student/attempts/:attemptId/answer — autosave 1 câu.
	 * Atomic json_set (D1 không có transaction — KHÔNG read-modify-write):
	 * ownership = WHERE predicate org+student (IDOR guard, RT#4); path dạng
	 * '$."<q>"' string key nhất quán với JSON lưu. 0 rows → phân biệt 404/409
	 * qua status read sau đó.
	 */
	router.patch("/attempts/:attemptId/answer", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const attemptId = c.req.param("attemptId");
		const db = deps.getDb();

		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		const parsed = quizAnswerPatchSchema.safeParse(raw);
		if (!parsed.success) {
			return c.json({ error: "invalid body" }, 400);
		}
		const { q, value } = parsed.data;

		const owner = and(
			eq(quizAttempt.id, attemptId),
			eq(quizAttempt.orgId, orgId),
			eq(quizAttempt.studentId, s.id),
		);
		const ownedHeader = await loadOwnedAttemptWithSkill(attemptId, s.id, orgId);
		if (!ownedHeader) {
			return c.json({ error: "attempt not found" }, 404);
		}
		const [attempt] = await db
			.select({
				status: quizAttempt.status,
				questionsSnapshot: quizAttempt.questionsSnapshot,
			})
			.from(quizAttempt)
			.where(owner);
		if (!attempt) {
			return c.json({ error: "attempt not found" }, 404);
		}
		if (attempt.status === "submitted") {
			return c.json({ error: "attempt already submitted" }, 409);
		}

		const questions = parseQuizQuestions(attempt.questionsSnapshot, attemptId);
		if (q >= questions.length) {
			return c.json({ error: "question index out of range" }, 400);
		}

		const updated = await db
			.update(quizAttempt)
			.set({
				// q binds as TEXT: a number param renders "3.0" in SQLite string
				// concat and would corrupt the JSON key.
				answers: sql`json_set(${quizAttempt.answers}, '$."' || ${String(q)} || '"', json_quote(${value}))`,
			})
			.where(
				and(
					owner,
					eq(quizAttempt.status, "in_progress"),
					activeAssignmentAccessGuard(s.id, orgId),
				),
			)
			.returning({ id: quizAttempt.id });

		if (updated.length === 0) {
			// Submit hoặc revoke xảy ra giữa read và write — kiểm tra access trước.
			const accessible = await loadOwnedAttemptWithSkill(
				attemptId,
				s.id,
				orgId,
			);
			if (!accessible) {
				return c.json({ error: "attempt not found" }, 404);
			}
			const [reread] = await db
				.select({ status: quizAttempt.status })
				.from(quizAttempt)
				.where(owner);
			if (!reread) {
				return c.json({ error: "attempt not found" }, 404);
			}
			return c.json({ error: "attempt already submitted" }, 409);
		}
		return c.json({ ok: true });
	});

	/**
	 * PATCH /api/student/attempts/:attemptId/essay — autosave bài viết
	 * Writing (#304). Tách khỏi PATCH /answer và map `answers` vì map đó
	 * gắn index câu hỏi, cap 500 ký tự và đi vào gradeQuiz, trong khi đề
	 * Writing luôn có `questions: []` (key `0` của essay không bao giờ đụng
	 * namespace answer thật). Chỉ đề Writing ghi được: skill đọc từ
	 * `assignment_prompt` qua join class_assignment (invariant "skill
	 * immutable trên PATCH prompt" — đã pin bởi test của route assignments).
	 * Body cap 48KB riêng cho route này (quizWriteGuard); UPDATE có điều
	 * kiện `status = 'in_progress'` (CAS, cùng precedent PATCH answer — D1
	 * không có transaction).
	 */
	router.patch("/attempts/:attemptId/essay", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const attemptId = c.req.param("attemptId");
		const db = deps.getDb();

		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		const parsed = quizEssayPatchSchema.safeParse(raw);
		if (!parsed.success) {
			return c.json({ error: "invalid body" }, 400);
		}

		const owner = ownedAttempt(attemptId, s.id, orgId);
		const attempt = await loadOwnedAttemptWithSkill(attemptId, s.id, orgId);
		if (!attempt) {
			return c.json({ error: "attempt not found" }, 404);
		}
		if (attempt.status === "submitted") {
			return c.json({ error: "attempt already submitted" }, 409);
		}
		if (essayTaskOf(attempt) === null) {
			return c.json({ error: "essay not allowed" }, 400);
		}

		const updated = await db
			.update(quizAttempt)
			.set({ essay: parsed.data.text })
			.where(
				and(
					owner,
					eq(quizAttempt.status, "in_progress"),
					activeAssignmentAccessGuard(s.id, orgId),
				),
			)
			.returning({ id: quizAttempt.id });

		if (updated.length === 0) {
			const accessible = await loadOwnedAttemptWithSkill(
				attemptId,
				s.id,
				orgId,
			);
			if (!accessible) {
				return c.json({ error: "attempt not found" }, 404);
			}
			// Submit xảy ra giữa read và write — phân biệt qua status read.
			const [reread] = await db
				.select({ status: quizAttempt.status })
				.from(quizAttempt)
				.where(owner);
			if (!reread) {
				return c.json({ error: "attempt not found" }, 404);
			}
			return c.json({ error: "attempt already submitted" }, 409);
		}
		return c.json({ ok: true });
	});

	/**
	 * POST /api/student/attempts/:attemptId/media — tải lên thêm 1 file bài nói
	 * Speaking (tối đa 10 file/attempt, mỗi file audio-only tối đa 50 MB).
	 * Dùng atomic 3-statement `db.batch` (promote legacy → conditional
	 * `INSERT ... SELECT ... WHERE COUNT < 10` → sync mirror `quiz_attempt.media_*`),
	 * thua race thì xoá bù object R2 vừa put qua `runInBackground`.
	 */
	router.post("/attempts/:attemptId/media", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const attemptId = c.req.param("attemptId");
		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json({ error: "media storage unavailable" }, 503);
		}

		const headerCheck = await validateSpeakingAudioUploadHeaders(c);
		if (!headerCheck.ok) return headerCheck.response;
		const { size, contentType, name } = headerCheck;

		const attempt = await loadOwnedAttemptWithSkill(attemptId, s.id, orgId);
		if (!attempt) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json({ error: "attempt not found" }, 404);
		}
		if (attempt.status === "submitted") {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json(ATTEMPT_SUBMITTED, 409);
		}
		if (attempt.skill !== "speaking") {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json({ error: "media not allowed" }, 400);
		}

		const db = deps.getDb();
		const existingMedia = await loadAttemptMediaList(db, orgId, {
			id: attemptId,
			mediaKey: attempt.mediaKey,
			mediaName: attempt.mediaName,
			mediaType: attempt.mediaType,
			mediaSize: attempt.mediaSize,
			mediaUploadedAt: attempt.mediaUploadedAt,
			startedAt: attempt.startedAt,
		});
		if (existingMedia.length >= SPEAKING_MEDIA_MAX_FILES) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json(MEDIA_LIMIT_EXCEEDED, 409);
		}

		const mediaId = crypto.randomUUID();
		const newKey = `quiz-media/${orgId}/${attemptId}/${mediaId}`;
		const discardNew = () =>
			inBackground("discard new object", () => store.delete(newKey));
		const streamErr = await streamValidatedSpeakingAudioToStore(
			c,
			store,
			newKey,
			contentType,
			size,
			discardNew,
		);
		if (streamErr) return streamErr;

		const owner = ownedAttempt(attemptId, s.id, orgId);
		const uploadedAt = getNow();
		let insertedRows: Array<typeof quizAttemptMedia.$inferSelect>;
		try {
			const [, inserted] = await db.batch([
				buildPromoteLegacyMediaStmt(
					db,
					orgId,
					attemptId,
					eq(quizAttempt.status, "in_progress"),
				),
				db
					.insert(quizAttemptMedia)
					.select(
						db
							.select({
								id: sql<string>`${mediaId}`.as("id"),
								attemptId: quizAttempt.id,
								orgId: quizAttempt.orgId,
								position:
									sql<number>`COALESCE((SELECT MAX(m.position) FROM ${quizAttemptMedia} m WHERE m.attempt_id = ${attemptId}), 0) + 1`.as(
										"position",
									),
								mediaKey: sql<string>`${newKey}`.as("media_key"),
								mediaName: sql<string>`${name}`.as("media_name"),
								mediaType: sql<string>`${contentType}`.as("media_type"),
								mediaSize: sql<number>`${size}`.as("media_size"),
								uploadedAt: sql<Date>`${uploadedAt.getTime()}`.as(
									"uploaded_at",
								),
							})
							.from(quizAttempt)
							.where(
								and(
									owner,
									eq(quizAttempt.status, "in_progress"),
									activeAssignmentAccessGuard(s.id, orgId),
									sql`(SELECT COUNT(*) FROM ${quizAttemptMedia} m WHERE m.attempt_id = ${attemptId}) < ${SPEAKING_MEDIA_MAX_FILES}`,
								),
							),
					)
					.returning(),
				buildSyncAttemptMediaMirrorStmt(
					db,
					orgId,
					attemptId,
					and(
						eq(quizAttempt.status, "in_progress"),
						sql`EXISTS (SELECT 1 FROM ${quizAttemptMedia} m WHERE m.attempt_id = ${attemptId} AND m.org_id = ${orgId})`,
					),
				),
			]);
			insertedRows = inserted;
		} catch (error) {
			discardNew();
			throw error;
		}

		const inserted = insertedRows[0];
		if (!inserted) {
			discardNew();
			const reread = await loadOwnedAttemptWithSkill(attemptId, s.id, orgId);
			if (!reread) {
				return c.json({ error: "attempt not found" }, 404);
			}
			if (reread.status === "submitted") {
				return c.json(ATTEMPT_SUBMITTED, 409);
			}
			const currentMedia = await loadAttemptMediaList(db, orgId, {
				id: attemptId,
				mediaKey: reread.mediaKey,
				mediaName: reread.mediaName,
				mediaType: reread.mediaType,
				mediaSize: reread.mediaSize,
				mediaUploadedAt: reread.mediaUploadedAt,
				startedAt: reread.startedAt,
			});
			if (currentMedia.length >= SPEAKING_MEDIA_MAX_FILES) {
				return c.json(MEDIA_LIMIT_EXCEEDED, 409);
			}
			return c.json({ error: "attempt not found" }, 404);
		}

		const allRows = await db
			.select({
				id: quizAttemptMedia.id,
				position: quizAttemptMedia.position,
				mediaName: quizAttemptMedia.mediaName,
				mediaType: quizAttemptMedia.mediaType,
				mediaSize: quizAttemptMedia.mediaSize,
				uploadedAt: quizAttemptMedia.uploadedAt,
			})
			.from(quizAttemptMedia)
			.where(
				and(
					eq(quizAttemptMedia.orgId, orgId),
					eq(quizAttemptMedia.attemptId, attemptId),
				),
			)
			.orderBy(
				asc(quizAttemptMedia.position),
				asc(quizAttemptMedia.uploadedAt),
				asc(quizAttemptMedia.id),
			);
		const firstRow = allRows[0] ?? inserted;
		const payload: QuizMediaItemUploadResponse = {
			item: toQuizAttemptMediaItem(inserted),
			media: toQuizAttemptMediaFromRow(firstRow),
			count: Math.max(1, allRows.length),
		};
		return c.json(payload, 201);
	});

	/**
	 * DELETE /api/student/attempts/:attemptId/media/:mediaId — xoá 1 file bài nói
	 * trước khi nộp (idempotent khi double-click, đồng bộ mirror sang file nhỏ nhất
	 * kế tiếp hoặc NULL).
	 */
	router.delete("/attempts/:attemptId/media/:mediaId", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const attemptId = c.req.param("attemptId");
		const mediaId = c.req.param("mediaId");
		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json({ error: "media storage unavailable" }, 503);
		}
		const attempt = await loadOwnedAttemptWithSkill(attemptId, s.id, orgId);
		if (!attempt) {
			return c.json({ error: "attempt not found" }, 404);
		}
		if (attempt.status === "submitted") {
			return c.json(ATTEMPT_SUBMITTED, 409);
		}
		if (attempt.skill !== "speaking") {
			return c.json({ error: "media not allowed" }, 400);
		}

		const db = deps.getDb();
		const owner = ownedAttempt(attemptId, s.id, orgId);
		const [, deleted] = await db.batch([
			buildPromoteLegacyMediaStmt(
				db,
				orgId,
				attemptId,
				eq(quizAttempt.status, "in_progress"),
			),
			db
				.delete(quizAttemptMedia)
				.where(
					and(
						eq(quizAttemptMedia.id, mediaId),
						eq(quizAttemptMedia.attemptId, attemptId),
						eq(quizAttemptMedia.orgId, orgId),
						sql`EXISTS (SELECT 1 FROM ${quizAttempt} WHERE ${owner} AND ${quizAttempt.status} = 'in_progress' AND ${activeAssignmentAccessGuard(s.id, orgId)})`,
					),
				)
				.returning({ mediaKey: quizAttemptMedia.mediaKey }),
			buildSyncAttemptMediaMirrorStmt(
				db,
				orgId,
				attemptId,
				eq(quizAttempt.status, "in_progress"),
			),
		]);

		const deletedRow = deleted[0];
		if (deletedRow) {
			inBackground("delete removed speaking media", () =>
				store.delete(deletedRow.mediaKey),
			);
		} else {
			const reread = await loadOwnedAttemptWithSkill(attemptId, s.id, orgId);
			if (!reread) {
				return c.json({ error: "attempt not found" }, 404);
			}
			if (reread.status === "submitted") {
				return c.json(ATTEMPT_SUBMITTED, 409);
			}
		}

		const remaining = await db
			.select({
				id: quizAttemptMedia.id,
				position: quizAttemptMedia.position,
				mediaName: quizAttemptMedia.mediaName,
				mediaType: quizAttemptMedia.mediaType,
				mediaSize: quizAttemptMedia.mediaSize,
				uploadedAt: quizAttemptMedia.uploadedAt,
			})
			.from(quizAttemptMedia)
			.where(
				and(
					eq(quizAttemptMedia.orgId, orgId),
					eq(quizAttemptMedia.attemptId, attemptId),
				),
			)
			.orderBy(
				asc(quizAttemptMedia.position),
				asc(quizAttemptMedia.uploadedAt),
				asc(quizAttemptMedia.id),
			);
		const payload: QuizMediaItemDeleteResponse = {
			ok: true,
			media: remaining[0] ? toQuizAttemptMediaFromRow(remaining[0]) : null,
			count: remaining.length,
		};
		return c.json(payload);
	});

	/**
	 * GET /api/student/attempts/:attemptId/media/:mediaId — stream phát lại
	 * 1 file bài nói cụ thể (hỗ trợ HTTP `Range` 206/416 cho Safari/iOS).
	 */
	router.get("/attempts/:attemptId/media/:mediaId", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const attemptId = c.req.param("attemptId");
		const mediaId = c.req.param("mediaId");
		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json({ error: "media storage unavailable" }, 503);
		}
		const attempt = await loadOwnedAttemptWithSkill(attemptId, s.id, orgId, {
			allowSubmittedWithoutEnrollment: true,
		});
		if (!attempt) {
			return c.json({ error: "attempt not found" }, 404);
		}
		if (attempt.skill !== "speaking") {
			return c.json({ error: "media not found" }, 404);
		}
		const mediaRows = await loadAttemptMediaList(deps.getDb(), orgId, {
			id: attemptId,
			mediaKey: attempt.mediaKey,
			mediaName: attempt.mediaName,
			mediaType: attempt.mediaType,
			mediaSize: attempt.mediaSize,
			mediaUploadedAt: attempt.mediaUploadedAt,
			startedAt: attempt.startedAt,
		});
		const target = mediaRows.find((row) => row.id === mediaId);
		if (!target) {
			return c.json({ error: "media not found" }, 404);
		}
		return serveSpeakingMediaObject({
			store,
			key: target.mediaKey,
			mediaType: target.mediaType,
			mediaName: target.mediaName,
			totalSize: target.mediaSize,
			rangeHeader: c.req.header("Range"),
			vary: "Cookie, x-student-org-id",
		});
	});

	/**
	 * PUT /api/student/attempts/:attemptId/media — route legacy (tab SPA cũ)
	 * tải lên/thay thế file bài nói Speaking (#305). Đồng bộ cả `quiz_attempt_media`
	 * lẫn 5 cột mirror `quiz_attempt.media_*` trong 1 `db.batch`, giới hạn 50 MB audio-only.
	 */
	router.put("/attempts/:attemptId/media", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const attemptId = c.req.param("attemptId");
		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json({ error: "media storage unavailable" }, 503);
		}

		const headerCheck = await validateSpeakingAudioUploadHeaders(c);
		if (!headerCheck.ok) return headerCheck.response;
		const { size, contentType, name } = headerCheck;

		const attempt = await loadOwnedAttemptWithSkill(attemptId, s.id, orgId);
		if (!attempt) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json({ error: "attempt not found" }, 404);
		}
		if (attempt.status === "submitted") {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json(ATTEMPT_SUBMITTED, 409);
		}
		if (attempt.skill !== "speaking") {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json({ error: "media not allowed" }, 400);
		}

		const oldKey = attempt.mediaKey;
		const mediaId = crypto.randomUUID();
		const newKey = `quiz-media/${orgId}/${attemptId}/${mediaId}`;
		const discardNew = () =>
			inBackground("discard new object", () => store.delete(newKey));
		const streamErr = await streamValidatedSpeakingAudioToStore(
			c,
			store,
			newKey,
			contentType,
			size,
			discardNew,
		);
		if (streamErr) return streamErr;

		const db = deps.getDb();
		const owner = ownedAttempt(attemptId, s.id, orgId);
		const oldKeyPred =
			oldKey === null
				? isNull(quizAttempt.mediaKey)
				: eq(quizAttempt.mediaKey, oldKey);
		const casWhere = and(
			owner,
			eq(quizAttempt.status, "in_progress"),
			oldKeyPred,
			activeAssignmentAccessGuard(s.id, orgId),
		);
		const uploadedAt = getNow();
		let deletedRows: Array<{ mediaKey: string }>;
		let updated: { id: string }[];
		try {
			const [deleted, , mirrorUpdated] = await db.batch([
				db
					.delete(quizAttemptMedia)
					.where(
						and(
							eq(quizAttemptMedia.attemptId, attemptId),
							eq(quizAttemptMedia.orgId, orgId),
							sql`EXISTS (SELECT 1 FROM ${quizAttempt} WHERE ${casWhere})`,
						),
					)
					.returning({ mediaKey: quizAttemptMedia.mediaKey }),
				db.insert(quizAttemptMedia).select(
					db
						.select({
							id: sql<string>`${mediaId}`.as("id"),
							attemptId: quizAttempt.id,
							orgId: quizAttempt.orgId,
							position: sql<number>`1`.as("position"),
							mediaKey: sql<string>`${newKey}`.as("media_key"),
							mediaName: sql<string>`${name}`.as("media_name"),
							mediaType: sql<string>`${contentType}`.as("media_type"),
							mediaSize: sql<number>`${size}`.as("media_size"),
							uploadedAt: sql<Date>`${uploadedAt.getTime()}`.as("uploaded_at"),
						})
						.from(quizAttempt)
						.where(casWhere),
				),
				db
					.update(quizAttempt)
					.set({
						mediaKey: newKey,
						mediaName: name,
						mediaType: contentType,
						mediaSize: size,
						mediaUploadedAt: uploadedAt,
					})
					.where(casWhere)
					.returning({ id: quizAttempt.id }),
			]);
			deletedRows = deleted;
			updated = mirrorUpdated;
		} catch (error) {
			discardNew();
			throw error;
		}

		if (updated.length === 0) {
			discardNew();
			const reread = await loadOwnedAttemptWithSkill(attemptId, s.id, orgId);
			if (!reread) {
				return c.json({ error: "attempt not found" }, 404);
			}
			if (reread.status === "submitted") {
				return c.json(ATTEMPT_SUBMITTED, 409);
			}
			return c.json(MEDIA_CONFLICT, 409);
		}

		const oldKeysToDelete = Array.from(
			new Set(
				[oldKey, ...deletedRows.map((row) => row.mediaKey)].filter(
					(key): key is string =>
						typeof key === "string" && key.length > 0 && key !== newKey,
				),
			),
		);
		for (const key of oldKeysToDelete) {
			inBackground("delete replaced object", () => store.delete(key));
		}
		const media: QuizAttemptMedia = {
			name,
			type: contentType,
			size,
			uploadedAt: uploadedAt.toISOString(),
		};
		return c.json({ media });
	});

	/**
	 * DELETE /api/student/attempts/:attemptId/media — route legacy gỡ toàn bộ
	 * file bài nói trước khi nộp (#305). Idempotent khi chưa có file.
	 */
	router.delete("/attempts/:attemptId/media", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const attemptId = c.req.param("attemptId");
		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json({ error: "media storage unavailable" }, 503);
		}
		const attempt = await loadOwnedAttemptWithSkill(attemptId, s.id, orgId);
		if (!attempt) {
			return c.json({ error: "attempt not found" }, 404);
		}
		if (attempt.status === "submitted") {
			return c.json(ATTEMPT_SUBMITTED, 409);
		}
		if (attempt.skill !== "speaking") {
			return c.json({ error: "media not allowed" }, 400);
		}

		const db = deps.getDb();
		const existingMedia = await loadAttemptMediaList(db, orgId, {
			id: attemptId,
			mediaKey: attempt.mediaKey,
			mediaName: attempt.mediaName,
			mediaType: attempt.mediaType,
			mediaSize: attempt.mediaSize,
			mediaUploadedAt: attempt.mediaUploadedAt,
			startedAt: attempt.startedAt,
		});
		const oldKey = attempt.mediaKey;
		if (oldKey === null && existingMedia.length === 0) {
			return c.json({ ok: true });
		}

		const oldKeyPred =
			oldKey === null
				? isNull(quizAttempt.mediaKey)
				: eq(quizAttempt.mediaKey, oldKey);
		const casWhere = and(
			ownedAttempt(attemptId, s.id, orgId),
			eq(quizAttempt.status, "in_progress"),
			oldKeyPred,
			activeAssignmentAccessGuard(s.id, orgId),
		);
		const [deletedRows, updated] = await db.batch([
			db
				.delete(quizAttemptMedia)
				.where(
					and(
						eq(quizAttemptMedia.attemptId, attemptId),
						eq(quizAttemptMedia.orgId, orgId),
						sql`EXISTS (SELECT 1 FROM ${quizAttempt} WHERE ${casWhere})`,
					),
				)
				.returning({ mediaKey: quizAttemptMedia.mediaKey }),
			db
				.update(quizAttempt)
				.set({
					mediaKey: null,
					mediaName: null,
					mediaType: null,
					mediaSize: null,
					mediaUploadedAt: null,
				})
				.where(casWhere)
				.returning({ id: quizAttempt.id }),
		]);
		if (updated.length === 0) {
			const reread = await loadOwnedAttemptWithSkill(attemptId, s.id, orgId);
			if (!reread) {
				return c.json({ error: "attempt not found" }, 404);
			}
			if (reread.status === "submitted") {
				return c.json(ATTEMPT_SUBMITTED, 409);
			}
			const remainingMedia = await loadAttemptMediaList(db, orgId, {
				id: attemptId,
				mediaKey: reread.mediaKey,
				mediaName: reread.mediaName,
				mediaType: reread.mediaType,
				mediaSize: reread.mediaSize,
				mediaUploadedAt: reread.mediaUploadedAt,
				startedAt: reread.startedAt,
			});
			// DELETE song song (2 tab / double-click) đã gỡ file — trạng thái
			// mong muốn đã đạt, giữ idempotent thay vì báo conflict.
			if (remainingMedia.length === 0 && reread.mediaKey === null) {
				return c.json({ ok: true });
			}
			return c.json(MEDIA_CONFLICT, 409);
		}
		const keysToDelete = Array.from(
			new Set(
				[oldKey, ...deletedRows.map((row) => row.mediaKey)].filter(
					(key): key is string => typeof key === "string" && key.length > 0,
				),
			),
		);
		for (const key of keysToDelete) {
			inBackground("delete removed object", () => store.delete(key));
		}
		return c.json({ ok: true });
	});

	/**
	 * GET /api/student/attempts/:attemptId/media — phát lại file bài nói đầu tiên
	 * cho chủ attempt ở mọi trạng thái (#305), hỗ trợ HTTP `Range` (206/416).
	 */
	router.get("/attempts/:attemptId/media", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const attemptId = c.req.param("attemptId");
		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json({ error: "media storage unavailable" }, 503);
		}
		const attempt = await loadOwnedAttemptWithSkill(attemptId, s.id, orgId, {
			allowSubmittedWithoutEnrollment: true,
		});
		if (!attempt) {
			return c.json({ error: "attempt not found" }, 404);
		}
		const mediaRows = await loadAttemptMediaList(deps.getDb(), orgId, {
			id: attemptId,
			mediaKey: attempt.mediaKey,
			mediaName: attempt.mediaName,
			mediaType: attempt.mediaType,
			mediaSize: attempt.mediaSize,
			mediaUploadedAt: attempt.mediaUploadedAt,
			startedAt: attempt.startedAt,
		});
		const first = mediaRows[0];
		if (!first) {
			return c.json({ error: "media not found" }, 404);
		}
		return serveSpeakingMediaObject({
			store,
			key: first.mediaKey,
			mediaType: first.mediaType,
			mediaName: first.mediaName,
			totalSize: first.mediaSize,
			rangeHeader: c.req.header("Range"),
			vary: "Cookie, x-student-org-id",
		});
	});

	/**
	 * GET /api/student/attempts/:attemptId/feedback-audio — phát lại bản ghi âm
	 * nhận xét của giáo viên sau khi đã công bố điểm (BR-AUDIO-01: tuyệt đối
	 * chỉ đọc cột đã công bố trên `quiz_attempt`, không chạm bảng staging).
	 */
	router.get("/attempts/:attemptId/feedback-audio", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const attemptId = c.req.param("attemptId");
		const db = deps.getDb();

		const [attempt] = await db
			.select({
				id: quizAttempt.id,
				mode: quizAttempt.mode,
				assignmentId: quizAttempt.assignmentId,
				gradeScores: quizAttempt.gradeScores,
				gradeScale: quizAttempt.gradeScale,
				gradedAt: quizAttempt.gradedAt,
				feedbackAudioKey: quizAttempt.feedbackAudioKey,
				feedbackAudioType: quizAttempt.feedbackAudioType,
				feedbackAudioSize: quizAttempt.feedbackAudioSize,
			})
			.from(quizAttempt)
			.where(
				and(
					ownedAttempt(attemptId, s.id, orgId),
					eq(quizAttempt.status, "submitted"),
				),
			)
			.limit(1);

		if (!attempt) {
			return c.json({ error: "feedback audio not found" }, 404);
		}

		let classType: string | null = null;
		if (attempt.mode !== "practice") {
			const [header] = await db
				.select({ classType: classTable.type })
				.from(classAssignment)
				.leftJoin(
					classTable,
					and(
						eq(classTable.id, classAssignment.classId),
						eq(classTable.orgId, orgId),
					),
				)
				.where(
					and(
						eq(classAssignment.id, attempt.assignmentId ?? ""),
						eq(classAssignment.orgId, orgId),
						accessibleAssignmentFilter(getNow()),
					),
				)
				.limit(1);
			if (!header) {
				return c.json({ error: "feedback audio not found" }, 404);
			}
			classType = header.classType ?? null;
		}

		const hasScores =
			attempt.gradeScores !== null &&
			Object.values(attempt.gradeScores).length > 0;
		const hiddenLegacyComm =
			classType === "communication" &&
			attempt.gradeScale !== "communication_100";
		if (
			attempt.gradedAt === null ||
			!hasScores ||
			hiddenLegacyComm ||
			attempt.feedbackAudioKey === null
		) {
			return c.json({ error: "feedback audio not found" }, 404);
		}

		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json({ error: "media storage unavailable" }, 503);
		}

		return servePrivateAudioObject({
			store,
			key: attempt.feedbackAudioKey,
			mediaType: attempt.feedbackAudioType,
			mediaName: feedbackAudioDownloadFilename(attempt.feedbackAudioType ?? ""),
			totalSize: attempt.feedbackAudioSize,
			rangeHeader: c.req.header("Range"),
			vary: "Cookie, x-student-org-id",
			notFoundMessage: "feedback audio not found",
		});
	});

	/**
	 * POST /api/student/attempts/:attemptId/submit — flip-first idempotent
	 * (RT#5): CAS UPDATE status in_progress → submitted; thắng CAS mới chấm
	 * từ snapshot + ghi counts + stamp class_assignment_target.submittedAt
	 * trong MỘT db.batch. Thua CAS (double submit) → counts từ data đã
	 * freeze; nếu stamp submittedAt còn thiếu (batch hỏng sau flip ở request
	 * trước) → re-stamp idempotent để tự chữa.
	 */
	router.post("/attempts/:attemptId/submit", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const attemptId = c.req.param("attemptId");
		const db = deps.getDb();

		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		if (!quizAttemptActionSchema.safeParse(raw).success) {
			return c.json({ error: "invalid body" }, 400);
		}

		const owner = ownedAttempt(attemptId, s.id, orgId);

		// Đề Speaking (#305) chỉ nộp được khi đã có file: predicate nằm ngay
		// trong câu UPDATE flip nên atomic với DELETE media song song. Attempt
		// không tồn tại → skill undefined → giữ luồng cũ (404 ở re-read).
		const header = await loadOwnedAttemptWithSkill(attemptId, s.id, orgId);
		if (!header) {
			return c.json({ error: "attempt not found" }, 404);
		}
		const requiresMedia = header.skill === "speaking";
		const hasAnyMediaSql = sql`(${quizAttempt.mediaKey} IS NOT NULL OR EXISTS (SELECT 1 FROM ${quizAttemptMedia} m WHERE m.attempt_id = ${attemptId} AND m.org_id = ${orgId}))`;
		const submittedAt = getNow();
		const flipped = await db
			.update(quizAttempt)
			.set({ status: "submitted", submittedAt })
			.where(
				and(
					owner,
					eq(quizAttempt.status, "in_progress"),
					requiresMedia ? hasAnyMediaSql : undefined,
					activeAssignmentAccessGuard(s.id, orgId),
				),
			)
			.returning({
				id: quizAttempt.id,
				mediaKey: quizAttempt.mediaKey,
				mediaName: quizAttempt.mediaName,
				mediaType: quizAttempt.mediaType,
				mediaSize: quizAttempt.mediaSize,
				mediaUploadedAt: quizAttempt.mediaUploadedAt,
				startedAt: quizAttempt.startedAt,
			});

		// TOS-30: nộp Writing/Speaking → chấm nháp AI chạy nền (waitUntil).
		// CHỈ flip thắng mới kích hoạt — double-submit không dựng draft lần 2
		// (pipeline còn tự chống bằng ON CONFLICT DO NOTHING). `header.skill`
		// đã normalize (practice → skill của đề tự luyện).
		if (flipped.length > 0 && header !== undefined && hasGradableTask(header)) {
			void scheduleAiGrading(deps, attemptId);
		}
		if (flipped.length > 0 && header?.skill === "speaking" && flipped[0]) {
			const submittedMedia = await loadAttemptMediaList(db, orgId, flipped[0]);
			if (submittedMedia.length > 0) {
				const fingerprint =
					await computeSpeakingMediaFingerprint(submittedMedia);
				void triggerSpeakingAnalysisOnSubmit(deps, {
					attemptId,
					orgId,
					mediaKey: fingerprint,
				});
			}
		}
		if (flipped.length === 0) {
			const accessible = await loadOwnedAttemptWithSkill(
				attemptId,
				s.id,
				orgId,
			);
			if (!accessible) {
				return c.json({ error: "attempt not found" }, 404);
			}
		}

		const [attempt] = await db
			.select({
				status: quizAttempt.status,
				mediaKey: quizAttempt.mediaKey,
				mediaName: quizAttempt.mediaName,
				mediaType: quizAttempt.mediaType,
				mediaSize: quizAttempt.mediaSize,
				mediaUploadedAt: quizAttempt.mediaUploadedAt,
				startedAt: quizAttempt.startedAt,
				mode: quizAttempt.mode,
				testId: quizAttempt.testId,
				assignmentId: quizAttempt.assignmentId,
				questionsSnapshot: quizAttempt.questionsSnapshot,
				answers: quizAttempt.answers,
			})
			.from(quizAttempt)
			.where(owner);
		if (!attempt) {
			return c.json({ error: "attempt not found" }, 404);
		}
		// Thua flip mà attempt vẫn đang làm (chỉ xảy ra với predicate media):
		// trả lỗi TRƯỚC nhánh self-heal — nhánh đó stamp submittedAt của lượt
		// giao và chỉ đúng khi attempt thật sự đã submitted.
		if (flipped.length === 0 && attempt.status !== "submitted") {
			const remainingMedia = await loadAttemptMediaList(db, orgId, {
				id: attemptId,
				mediaKey: attempt.mediaKey,
				mediaName: attempt.mediaName,
				mediaType: attempt.mediaType,
				mediaSize: attempt.mediaSize,
				mediaUploadedAt: attempt.mediaUploadedAt,
				startedAt: attempt.startedAt,
			});
			return remainingMedia.length === 0
				? c.json(
						{
							error: "media required",
							code: STUDENT_MEDIA_ERROR_CODES.MEDIA_REQUIRED,
						},
						400,
					)
				: c.json(MEDIA_CONFLICT, 409);
		}

		const questions = parseQuizQuestions(attempt.questionsSnapshot, attemptId);
		const answers = parseQuizAnswers(attempt.answers);
		const gradingPromptType =
			attempt.mode === "practice" ? undefined : header.promptType || undefined;
		const grade = gradeQuiz(questions, answers, {
			promptType: gradingPromptType,
		});

		// Đóng non-goal #208: write-path đánh dấu đã nộp (ISO datetime).
		// Attempt tự luyện (phase 10) KHÔNG có class_assignment_target — chỉ ghi
		// correctCount, không đụng trạng thái nộp của lượt giao.
		const isPractice = attempt.mode === "practice";
		const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			db
				.update(quizAttempt)
				.set({ correctCount: grade.correctCount })
				.where(owner),
		];
		if (!isPractice && attempt.assignmentId !== null) {
			statements.push(
				db
					.update(classAssignmentTarget)
					.set({ submittedAt: submittedAt.toISOString() })
					.where(
						and(
							eq(classAssignmentTarget.orgId, orgId),
							eq(classAssignmentTarget.assignmentId, attempt.assignmentId),
							eq(classAssignmentTarget.studentId, s.id),
						),
					),
			);
		}

		let selfHealed = false;
		if (flipped.length > 0) {
			await db.batch(statements);
		} else if (isPractice) {
			// Double-submit practice: grade thuần từ data đã freeze — ghi lặp vô
			// hại, không có target stamp nào cần tự chữa.
			await db.batch(statements);
		} else {
			// Request trước có thể đã thắng flip nhưng db.batch hỏng ngay sau
			// đó (D1 transient) — stamp mất vĩnh viễn nếu không tự chữa. Grade
			// thuần từ data đã freeze nên ghi lặp vô hại.
			const assignmentId = attempt.assignmentId;
			if (assignmentId === null) {
				return c.json({ error: "attempt not found" }, 404);
			}
			const [target] = await db
				.select({ submittedAt: classAssignmentTarget.submittedAt })
				.from(classAssignmentTarget)
				.where(
					and(
						eq(classAssignmentTarget.orgId, orgId),
						eq(classAssignmentTarget.assignmentId, assignmentId),
						eq(classAssignmentTarget.studentId, s.id),
					),
				);
			if (target && target.submittedAt === null) {
				await db.batch(statements);
				selfHealed = true;
			}
		}

		if (
			!isPractice &&
			attempt.assignmentId !== null &&
			(flipped.length > 0 || selfHealed) &&
			!s.id.startsWith("demo-student:")
		) {
			try {
				const [assignmentMeta] = await db
					.select({
						title: classAssignment.title,
						classStudyPackId: classAssignment.classStudyPackId,
						className: classTable.name,
					})
					.from(classAssignment)
					.leftJoin(
						classTable,
						and(
							eq(classTable.id, classAssignment.classId),
							eq(classTable.orgId, classAssignment.orgId),
						),
					)
					.where(
						and(
							eq(classAssignment.id, attempt.assignmentId),
							eq(classAssignment.orgId, orgId),
						),
					)
					.limit(1);

				await emitTeacherSubmissionNotification(
					deps,
					buildAssignmentSubmissionNotification({
						orgId,
						attemptId,
						studentId: s.id,
						studentName: s.name,
						assignmentTitle: assignmentMeta?.title,
						className: assignmentMeta?.className,
						isStudyPack:
							assignmentMeta?.classStudyPackId !== null &&
							assignmentMeta?.classStudyPackId !== undefined,
						needsManualGrading: hasGradableTask(header),
						correctCount: grade.correctCount,
						totalCount: grade.totalCount,
					}),
				);
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				console.error(
					"[teacher-notifications] assignment metadata notify failed (submission unaffected):",
					sanitizeDeliveryError(message).rawError,
				);
			}
		}

		if (
			flipped.length > 0 &&
			header.skill !== null &&
			isAutoGradableSkill(header.skill) &&
			deps.getQuizExplanationGenerator?.()
		) {
			const explanationDeps = {
				getDb: deps.getDb,
				getQuizExplanationGenerator: deps.getQuizExplanationGenerator,
				runInBackground: deps.runInBackground,
				now: deps.now,
				retryCooldownMs: deps.quizExplanationRetryCooldownMs,
			};
			scheduleAttemptExplanations(explanationDeps, async () => {
				const parts = await loadAttemptPartSources(
					{
						mode: attempt.mode,
						testId: attempt.testId,
						assignmentId: attempt.assignmentId,
					},
					orgId,
				);
				await resolveAttemptExplanations(explanationDeps, {
					parts,
					snapshotQuestions: questions,
					triggerIfMissing: true,
				});
			});
		}

		return c.json({
			correctCount: grade.correctCount,
			totalCount: grade.totalCount,
			wrongCount: grade.wrongCount,
			skippedCount: grade.skippedCount,
		});
	});

	/**
	 * Loader chung cho summary/detail: ownership predicate + gate 409 khi
	 * in_progress (RT#6) + grade từ snapshot (RT#3). Title/note từ snapshot
	 * của lượt giao + prompt hiện tại.
	 */
	const loadAttemptForReview = async (
		attemptId: string,
		s: typeof student.$inferSelect,
		orgId: string,
	) => {
		const db = deps.getDb();
		const owner = and(
			eq(quizAttempt.id, attemptId),
			eq(quizAttempt.orgId, orgId),
			eq(quizAttempt.studentId, s.id),
		);
		const [attempt] = await db.select().from(quizAttempt).where(owner);
		if (!attempt) return { error: 404 } as const;
		// Header đề: luồng assignment join class_assignment → prompt như cũ;
		// luồng tự luyện (phase 10) lấy title/skill từ assignment_test và
		// note/type/part từ prompt của part ĐẦU (position thấp nhất) — phần
		// chrome hiển thị của review. Đề đã xoá (test_id set null) → leftJoin
		// trả 1 row null → title/skill rỗng, attempt vẫn review được.
		const header = await (attempt.mode === "practice"
			? deps
					.getDb()
					.select({
						title: assignmentTest.title,
						note: assignmentPrompt.note,
						type: assignmentPrompt.type,
						skill: assignmentTest.skill,
						part: assignmentPrompt.part,
						testPart: assignmentTestPart.part,
						promptId: assignmentPrompt.id,
						questions: assignmentPrompt.questions,
						audioUrl: assignmentPrompt.audioUrl,
						audioKey: assignmentPrompt.audioKey,
						transcript: assignmentPrompt.transcript,
						optionBank: assignmentPrompt.optionBank,
						groups: assignmentPrompt.groups,
					})
					.from(assignmentTest)
					.leftJoin(
						assignmentTestPart,
						eq(assignmentTestPart.testId, assignmentTest.id),
					)
					.leftJoin(
						assignmentPrompt,
						and(
							eq(assignmentPrompt.id, assignmentTestPart.promptId),
							eq(assignmentPrompt.orgId, orgId),
						),
					)
					.where(
						and(
							// CHECK DB ép practice ⇒ test_id NOT NULL — `?? ""` chỉ
							// để thu hẹp kiểu, id "" không khớp row nào.
							eq(assignmentTest.id, attempt.testId ?? ""),
							eq(assignmentTest.orgId, orgId),
						),
					)
					.orderBy(asc(assignmentTestPart.position))
			: deps
					.getDb()
					.select({
						classId: classAssignment.classId,
						title: classAssignment.title,
						classType: classTable.type,
						note: assignmentPrompt.note,
						type: assignmentPrompt.type,
						skill: assignmentPrompt.skill,
						part: assignmentPrompt.part,
						audioUrl: assignmentPrompt.audioUrl,
						audioKey: assignmentPrompt.audioKey,
						transcript: assignmentPrompt.transcript,
						optionBank: assignmentPrompt.optionBank,
						groups: assignmentPrompt.groups,
						writingPart: assignmentPrompt.writingPart,
						writingType: assignmentPrompt.writingType,
						writingPrompt: assignmentPrompt.writingPrompt,
					})
					.from(classAssignment)
					.leftJoin(
						classTable,
						and(
							eq(classTable.id, classAssignment.classId),
							eq(classTable.orgId, orgId),
						),
					)
					.innerJoin(
						assignmentPrompt,
						and(
							eq(assignmentPrompt.id, classAssignment.promptId),
							eq(assignmentPrompt.orgId, orgId),
						),
					)
					.where(
						and(
							// Attempt assignment luôn có lượt giao (CHECK DB) —
							// `?? ""` chỉ để thu hẹp kiểu.
							eq(classAssignment.id, attempt.assignmentId ?? ""),
							eq(classAssignment.orgId, orgId),
							accessibleAssignmentFilter(getNow()),
						),
					));
		if (attempt.mode !== "practice" && header.length === 0) {
			return { error: 404 } as const;
		}
		if (attempt.status !== "submitted") return { error: 409 } as const;

		const questions = parseQuizQuestions(attempt.questionsSnapshot, attempt.id);
		const answers = parseQuizAnswers(attempt.answers);
		const gradingPromptType =
			attempt.mode === "practice" ? undefined : header[0]?.type || undefined;
		const grade = gradeQuiz(questions, answers, {
			promptType: gradingPromptType,
		});
		const rawLiveGroups = (() => {
			if (attempt.mode === "practice") {
				const practiceParts: PracticePartSnapshotSource[] = [];
				for (const row of header) {
					if ("promptId" in row && row.promptId !== null) {
						practiceParts.push({
							part: row.testPart ?? row.part ?? "",
							prompt: {
								id: row.promptId,
								type: row.type ?? "",
								optionBank: row.optionBank ?? "[]",
								groups: row.groups ?? "[]",
								questions: row.questions ?? "[]",
							},
						});
					}
				}
				if (practiceParts.length !== header.length) return [];
				return resolvePracticeLiveGroups(
					practiceParts,
					parseQuizOptionBank,
					parseQuizQuestions,
					attempt.testId ?? attempt.id,
					{
						skill: header[0]?.skill ?? "",
						hasClassify: hasClassifyQuestion(questions),
					},
				);
			}
			return parseStudentQuizGroups(header[0]?.groups);
		})();
		const alignedLiveGroups =
			!attempt.optionBankSnapshot &&
			rawLiveGroups.length > 0 &&
			!hasContiguousGroupCoverage(rawLiveGroups, questions.length)
				? []
				: rawLiveGroups;
		const resolvedBanks = applyOptionBankSnapshot(
			parseQuizOptionBank(header[0]?.optionBank ?? "[]"),
			alignedLiveGroups,
			attempt.optionBankSnapshot,
		);
		return {
			attempt,
			questions,
			answers,
			grade,
			resolvedBanks,
			classId:
				attempt.mode !== "practice" &&
				header[0] &&
				"classId" in header[0] &&
				header[0].classId
					? header[0].classId
					: null,
			classType:
				attempt.mode !== "practice" &&
				header[0] &&
				"classType" in header[0] &&
				header[0].classType
					? header[0].classType
					: null,
			title: header[0]?.title ?? "",
			note: header[0]?.note ?? "",
			promptType: header[0]?.type ?? "",
			skill: header[0]?.skill ?? "",
			part: header[0]?.part ?? "",
			hasAudio: Boolean(header[0]?.audioUrl || header[0]?.audioKey),
			transcript: header[0]?.transcript ?? "",
			writing:
				attempt.mode !== "practice" &&
				header[0] &&
				"writingPart" in header[0] &&
				header[0].writingPart
					? {
							part: header[0].writingPart,
							type: header[0].writingType ?? "",
							prompt: header[0].writingPrompt ?? "",
						}
					: null,
		};
	};

	const loadAttemptPartSources = async (
		attempt: Pick<
			typeof quizAttempt.$inferSelect,
			"mode" | "testId" | "assignmentId"
		>,
		orgId: string,
	): Promise<ExplanationPartSource[]> => {
		const db = deps.getDb();
		if (attempt.mode === "practice") {
			if (!attempt.testId) return [];
			const rows = await db
				.select({
					promptId: assignmentPrompt.id,
					libraryRef: assignmentPrompt.libraryRef,
					skill: assignmentPrompt.skill,
					part: assignmentPrompt.part,
					type: assignmentPrompt.type,
					title: assignmentPrompt.title,
					intro: assignmentPrompt.intro,
					passage: assignmentPrompt.passage,
					transcript: assignmentPrompt.transcript,
					optionBank: assignmentPrompt.optionBank,
					groups: assignmentPrompt.groups,
					questions: assignmentPrompt.questions,
				})
				.from(assignmentTestPart)
				.innerJoin(
					assignmentTest,
					and(
						eq(assignmentTest.id, assignmentTestPart.testId),
						eq(assignmentTest.orgId, orgId),
					),
				)
				.innerJoin(
					assignmentPrompt,
					and(
						eq(assignmentPrompt.id, assignmentTestPart.promptId),
						eq(assignmentPrompt.orgId, orgId),
					),
				)
				.where(eq(assignmentTestPart.testId, attempt.testId))
				.orderBy(asc(assignmentTestPart.position));
			return rows.map((row) => ({
				promptId: row.promptId,
				libraryRef: row.libraryRef,
				skill: row.skill,
				part: row.part,
				type: row.type,
				title: row.title,
				intro: row.intro,
				passage: row.passage,
				transcript: row.transcript,
				optionBank: parseQuizOptionBank(row.optionBank),
				groups: parseStudentQuizGroups(row.groups),
				questions: parseQuizQuestions(row.questions, row.promptId),
			}));
		}
		if (!attempt.assignmentId) return [];
		const [row] = await db
			.select({
				promptId: assignmentPrompt.id,
				libraryRef: assignmentPrompt.libraryRef,
				skill: assignmentPrompt.skill,
				part: assignmentPrompt.part,
				type: assignmentPrompt.type,
				title: assignmentPrompt.title,
				intro: assignmentPrompt.intro,
				passage: assignmentPrompt.passage,
				transcript: assignmentPrompt.transcript,
				optionBank: assignmentPrompt.optionBank,
				groups: assignmentPrompt.groups,
				questions: assignmentPrompt.questions,
			})
			.from(classAssignment)
			.innerJoin(
				assignmentPrompt,
				and(
					eq(assignmentPrompt.id, classAssignment.promptId),
					eq(assignmentPrompt.orgId, orgId),
				),
			)
			.where(
				and(
					eq(classAssignment.id, attempt.assignmentId),
					eq(classAssignment.orgId, orgId),
					accessibleAssignmentFilter(getNow()),
				),
			);
		return row
			? [
					{
						promptId: row.promptId,
						libraryRef: row.libraryRef,
						skill: row.skill,
						part: row.part,
						type: row.type,
						title: row.title,
						intro: row.intro,
						passage: row.passage,
						transcript: row.transcript,
						optionBank: parseQuizOptionBank(row.optionBank),
						groups: parseStudentQuizGroups(row.groups),
						questions: parseQuizQuestions(row.questions, row.promptId),
					},
				]
			: [];
	};

	/** GET /api/student/attempts/:attemptId — summary sau nộp (409 in_progress). */
	router.get("/attempts/:attemptId", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const loaded = await loadAttemptForReview(
			c.req.param("attemptId"),
			s,
			orgId,
		);
		if ("error" in loaded) {
			return loaded.error === 404
				? c.json({ error: "attempt not found" }, 404)
				: c.json({ error: "attempt not yet submitted" }, 409);
		}
		const {
			attempt,
			questions,
			answers,
			grade,
			title,
			skill,
			part,
			promptType,
			writing,
		} = loaded;
		const gradingPromptType =
			attempt.mode === "practice" ? undefined : promptType || undefined;
		const summaryKeys = resolveSummaryAnswerKeys(questions, {
			promptType: gradingPromptType,
		});
		const detailPromptType = attempt.mode === "practice" ? "" : promptType;
		const effectiveTypes = inferQuestionTypes(questions, detailPromptType);
		const resolveOptionBankForQuestion = createOptionBankResolver(
			loaded.resolvedBanks,
		);
		const essayTask = essayTaskOf({ skill, part, writing });
		const essayView = essayTask ? essayToPlain(attempt.essay) : null;
		const speakingMedia =
			skill === "speaking"
				? await loadAttemptMediaList(deps.getDb(), orgId, attempt)
				: [];
		const includeMediaItems = shouldSerializeMediaItems(
			skill,
			c.req.query("mediaV"),
			speakingMedia.length,
		);
		const summary: QuizAttemptSummary = {
			id: attempt.id,
			// Tự luyện không có lượt giao — chuỗi rỗng; client dùng cặp
			// practice/testId bên dưới để dựng điều hướng.
			assignmentId: attempt.assignmentId ?? "",
			title: sanitizeStudentDisplayTitle(title, loaded.classType),
			status: "submitted",
			correctCount: grade.correctCount,
			wrongCount: grade.wrongCount,
			skippedCount: grade.skippedCount,
			totalCount: grade.totalCount,
			startedAt: attempt.startedAt.toISOString(),
			submittedAt: attempt.submittedAt ? attempt.submittedAt.toISOString() : "",
			items: buildQuizReviewItems({
				questions,
				answers,
				verdicts: grade.verdicts,
				summaryKeys,
				effectiveTypes,
				fallbackType: detailPromptType,
				resolveOptionBankForQuestion,
				includeStems: true,
			}),
			// Bài Writing lộ kèm số từ ở summary (#304); đề khác luôn null.
			essay: essayView ? essayView.text : null,
			// Bài nói Speaking (#305) — summary rẽ nhánh theo skill.
			skill,
			media:
				skill === "speaking"
					? speakingMedia[0]
						? toQuizAttemptMediaFromRow(speakingMedia[0])
						: toQuizAttemptMedia(attempt)
					: null,
			...(includeMediaItems
				? { mediaItems: speakingMedia.map(toQuizAttemptMediaItem) }
				: {}),
		};
		if (isShadowingQuiz(questions, gradingPromptType)) {
			summary.type = "shadowing";
		} else if (isClassifyQuiz(questions, gradingPromptType)) {
			summary.type = CLASSIFY_TYPE;
		}
		// Tự luyện (phase 10): CHỈ thêm cặp key khi là attempt practice —
		// bundle cũ (strict) không vỡ với attempt assignment.
		if (attempt.mode === "practice") {
			summary.practice = true;
			if (attempt.testId) summary.testId = attempt.testId;
		} else if (loaded.classId) {
			summary.classId = loaded.classId;
		}
		// CHỈ phát classType khi là lớp Giao tiếp để client ẩn Band IELTS ước tính
		// mà vẫn an toàn trước `.strict()` ở bundle cũ cho lớp IELTS/tự luyện.
		if (loaded.classType === "communication") {
			summary.classType = "communication";
		}
		// Điểm giáo viên chấm: CHỈ thêm key khi đã chấm — bundle cũ (schema
		// strict) không vỡ ở attempt chưa chấm. Bài lớp Giao tiếp từng chấm
		// theo IELTS (legacy) giữ ẩn Band giống danh sách lớp và lịch sử.
		const teacherGrade =
			loaded.classType === "communication" &&
			attempt.gradeScale !== "communication_100"
				? null
				: toQuizAttemptGrade(attempt);
		if (!teacherGrade) return c.json(summary);
		summary.grade = teacherGrade;
		summary.part = essayTask ? essayTask.part : part;
		// Highlight + ghi chú (#332): CHỈ thêm khi đã chấm + có phần Writing + có
		// ít nhất 1 highlight — học viên không thấy highlight dở dang;
		// bundle cũ (strict) chỉ lỗi parse ở đúng attempt này.
		if (essayTask && essayView) {
			const rawAnnotations = await loadEssayAnnotations(
				deps.getDb(),
				attempt.id,
				orgId,
			);
			const annotations = rawAnnotations
				.map((a) => toPlainAnnotation(essayView, a))
				.filter((a): a is EssayAnnotation => a !== null);
			if (annotations.length > 0) summary.annotations = annotations;
		}
		return c.json(summary);
	});

	/**
	 * GET /api/student/attempts/:attemptId/detail — review đầy đủ sau nộp:
	 * paper từ snapshot + key/alts/verdict/đáp án học viên + note đề
	 * (409 in_progress).
	 */
	router.get("/attempts/:attemptId/detail", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const loaded = await loadAttemptForReview(
			c.req.param("attemptId"),
			s,
			orgId,
		);
		if ("error" in loaded) {
			return loaded.error === 404
				? c.json({ error: "attempt not found" }, 404)
				: c.json({ error: "attempt not yet submitted" }, 409);
		}
		const {
			attempt,
			questions,
			answers,
			grade,
			title,
			note,
			promptType,
			skill,
			part,
			hasAudio,
			transcript,
			writing,
		} = loaded;
		const detailPromptType = attempt.mode === "practice" ? "" : promptType;
		const effectiveTypes = inferQuestionTypes(questions, detailPromptType);
		const explanationResult = await resolveAttemptExplanations(
			{
				getDb: deps.getDb,
				getQuizExplanationGenerator: deps.getQuizExplanationGenerator,
				runInBackground: deps.runInBackground,
				now: deps.now,
				retryCooldownMs: deps.quizExplanationRetryCooldownMs,
			},
			{
				parts: await loadAttemptPartSources(attempt, orgId),
				snapshotQuestions: questions,
				triggerIfMissing: true,
			},
		);
		const includeRefs = c.req.query("includeRefs") === "1";
		const reviewQuestions = explanationResult.questions;
		const detailEssayTask = essayTaskOf({ skill, part, writing });
		const detailEssayView = detailEssayTask
			? essayToPlain(attempt.essay)
			: null;
		const gradingPromptType =
			attempt.mode === "practice" ? undefined : promptType || undefined;
		const pureShadowing = isShadowingQuiz(questions, gradingPromptType);
		const pureClassify =
			!pureShadowing && isClassifyQuiz(questions, gradingPromptType);
		const containsClassify =
			hasClassifyQuestion(questions, gradingPromptType) ||
			effectiveTypes.includes(CLASSIFY_TYPE);
		const speakingMedia =
			skill === "speaking"
				? await loadAttemptMediaList(deps.getDb(), orgId, attempt)
				: [];
		const includeMediaItems = shouldSerializeMediaItems(
			skill,
			c.req.query("mediaV"),
			speakingMedia.length,
		);
		const detail: QuizAttemptDetail = {
			id: attempt.id,
			// Tự luyện không có lượt giao — chuỗi rỗng; cặp practice/testId bên
			// dưới là nguồn điều hướng của client.
			assignmentId: attempt.assignmentId ?? "",
			title: sanitizeStudentDisplayTitle(title, loaded.classType),
			status: "submitted",
			correctCount: grade.correctCount,
			wrongCount: grade.wrongCount,
			skippedCount: grade.skippedCount,
			totalCount: grade.totalCount,
			startedAt: attempt.startedAt.toISOString(),
			submittedAt: attempt.submittedAt ? attempt.submittedAt.toISOString() : "",
			note: skill === "speaking" ? stripSpeakingAnswerKeyLines(note) : note,
			// Bài Writing lộ ở review-detail (#304); đề khác luôn null.
			essay: detailEssayView ? detailEssayView.text : null,
			skill,
			media:
				skill === "speaking"
					? speakingMedia[0]
						? toQuizAttemptMediaFromRow(speakingMedia[0])
						: toQuizAttemptMedia(attempt)
					: null,
			...(includeMediaItems
				? { mediaItems: speakingMedia.map(toQuizAttemptMediaItem) }
				: {}),
			...(pureShadowing
				? { type: "shadowing" }
				: pureClassify
					? { type: CLASSIFY_TYPE }
					: {}),
			...(hasAudio ? { hasAudio: true } : {}),
			...(transcript ? { transcript } : {}),
			...(writing ? { writing } : {}),
			...(containsClassify ||
			loaded.resolvedBanks.optionBank.length > 0 ||
			loaded.resolvedBanks.groups.length > 0
				? {
						optionBank: loaded.resolvedBanks.optionBank,
						...(loaded.resolvedBanks.groups.length > 0
							? { groups: loaded.resolvedBanks.groups }
							: {}),
					}
				: {}),
			...(explanationResult.explanationStatus
				? { explanationStatus: explanationResult.explanationStatus }
				: {}),
			questions: reviewQuestions.map((question, index) => {
				const given = answers[String(index)];
				return {
					stem: question.stem,
					opts: question.opts,
					// Type hiệu dụng như take payload (gồm suy luận tfng/ynng) —
					// review screen phân cụm cùng cấu trúc bài làm.
					type: effectiveTypes[index] ?? detailPromptType,
					pin: question.pin ?? null,
					...(question.answerSet ? { answerSet: question.answerSet } : {}),
					...(question.translation
						? { translation: question.translation }
						: {}),
					key: question.answer,
					alts: question.alts,
					verdict: grade.verdicts[index] ?? "skipped",
					answer: given !== undefined && given.trim().length > 0 ? given : null,
					// CHỈ thêm key khi câu có giải thích — câu/đề cũ giữ shape.
					...(question.explanation
						? { explanation: question.explanation }
						: {}),
					...(includeRefs &&
					question.explanationRefs &&
					question.explanationRefs.length > 0
						? { explanationRefs: question.explanationRefs }
						: {}),
				};
			}),
		};
		if (attempt.mode === "practice") {
			detail.practice = true;
			if (attempt.testId) detail.testId = attempt.testId;
		}
		const teacherGrade =
			loaded.classType === "communication" &&
			attempt.gradeScale !== "communication_100"
				? null
				: toQuizAttemptGrade(attempt);
		if (teacherGrade) {
			detail.grade = teacherGrade;
			detail.part = detailEssayTask ? detailEssayTask.part : part;
			if (detailEssayTask && detailEssayView) {
				const rawAnnotations = await loadEssayAnnotations(
					deps.getDb(),
					attempt.id,
					orgId,
				);
				const annotations = rawAnnotations
					.map((a) => toPlainAnnotation(detailEssayView, a))
					.filter((a): a is EssayAnnotation => a !== null);
				if (annotations.length > 0) detail.annotations = annotations;
			}
		}
		return c.json(detail);
	});

	registerVocabRoutes(router, deps, requireStudent, allowedOrigins);

	return router;
}
