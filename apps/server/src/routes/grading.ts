import {
	AI_GRADING_CONFLICT_CODE,
	type AiGradingDraftView,
	type AiGradingStatus,
	aiDraftPatchSchema,
	aiGradingDraftViewSchema,
	type EssayAnnotation,
	essayAnnotationCreateSchema,
	essayAnnotationPatchSchema,
	GRADING_FEEDBACK_AUDIO_ERROR_CODES,
	type GradingFeedbackAudioDraftView,
	type GradingQueueItem,
	type GradingQueueItemV2,
	type GradingQueueResponse,
	type GradingQueueV2Response,
	gradingCommentSuggestInputSchema,
	isAiGradingMode,
	isAiGradingRetryableError,
	isAiGradingStatus,
	QUIZ_ANNOTATIONS_MAX,
	quizGradeInputSchema,
	SPEAKING_ANALYSIS_ERROR_CODES,
	speakingAnalysisPatchInputSchema,
	speakingAnalysisTriggerInputSchema,
	type TeacherAutoSubmission,
	type TeacherSubmission,
	type TeacherSubmissionPromptPart,
	teacherAutoSubmissionSchema,
} from "@teacher-os/api/contracts";
import { hasClassifyQuestion } from "@teacher-os/api/lib/classify";
import {
	isValidAnnotationSpan,
	overlapsAny,
} from "@teacher-os/api/lib/essay-annotations";
import { essayToPlain, plainToRaw } from "@teacher-os/api/lib/essay-plain";
import {
	extensionForFeedbackAudioMime,
	feedbackAudioDownloadFilename,
	GRADING_FEEDBACK_AUDIO_MAX_BYTES,
	GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC,
	GRADING_FEEDBACK_AUDIO_MIN_DURATION_SEC,
	normalizeFeedbackAudioMime,
} from "@teacher-os/api/lib/feedback-audio";
import {
	AUTO_GRADABLE_SKILLS,
	essayTaskOf,
	type GradableSkill,
	type GradingScale,
	gradingScaleForClassType,
	isAutoGradableSkill,
	isGradableSkill,
} from "@teacher-os/api/lib/ielts-band";
import {
	matchesLibraryAudioMagic,
	QUIZ_MEDIA_MAGIC_PEEK_BYTES,
} from "@teacher-os/api/lib/quiz-media";
import { parseSpeakingGuidance } from "@teacher-os/api/lib/speaking-word-bank";
import { canPublishGrade, canReviewGrade } from "@teacher-os/auth/role";
import {
	aiGradingDraft,
	assignmentPrompt,
	assignmentTest,
	assignmentTestPart,
	classAssignment,
	classTable,
	gradingFeedbackAudioDraft,
	quizAttempt,
	quizAttemptAnnotation,
	quizAttemptMedia,
	student,
} from "@teacher-os/db/schema/index";
import {
	and,
	asc,
	desc,
	eq,
	inArray,
	isNotNull,
	isNull,
	or,
	sql,
} from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { ZodType } from "zod";
import type { Db, KernelCtx } from "../app";
import {
	type ClassScope,
	classScopeOf,
	inScopeClass,
} from "../lib/access/class-scope";
import type { AiGrader } from "../lib/ai-grading/grader";
import {
	releaseStaleGradings,
	releaseUnsettledOccasions,
} from "../lib/ai-grading/release-stale";
import { scheduleAiGrading } from "../lib/ai-grading/run-grading";
import {
	type AttemptMediaRow,
	loadAttemptMediaList,
	serveSpeakingMediaObject,
	shouldSerializeMediaItems,
	toQuizAttemptMediaFromRow,
	toQuizAttemptMediaItem,
} from "../lib/attempt-media";
import { BRAND_NAME } from "../lib/brand";
import {
	type CommentSuggestionRateLimiter,
	createCommentSuggestionRateLimiter,
} from "../lib/comment-suggestion/rate-limit";
import {
	buildGradingCommentContext,
	executeCommentSuggestionResponse,
} from "../lib/comment-suggestion/service";
import type { CommentSuggester } from "../lib/comment-suggestion/suggester";
import { servePrivateAudioObject } from "../lib/feedback-audio-response";
import { toQuizAttemptMedia } from "../lib/media-response";
import { MediaSizeMismatchError, type MediaStore } from "../lib/media-store";
import {
	emitNotifications,
	notificationDepsFrom,
} from "../lib/notifications/emit";
import { gradeReturnedEvent } from "../lib/notifications/templates";
import { peekStream } from "../lib/peek-stream";
import {
	loadEssayAnnotations,
	toEssayAnnotation,
	toEssayView,
	toPlainAnnotation,
} from "../lib/quiz-annotation";
import type { QuizExplanationGenerator } from "../lib/quiz-explanation/generator";
import {
	type ExplanationPartSource,
	resolveAttemptExplanations,
} from "../lib/quiz-explanation/service";
import {
	parseGradeScores,
	parsePartialGradeScores,
	toQuizAttemptGrade,
} from "../lib/quiz-grade";
import {
	applyOptionBankSnapshot,
	buildQuizReviewEvaluation,
	createOptionBankResolver,
	hasContiguousGroupCoverage,
	type PracticePartSnapshotSource,
	parseStudentQuizGroups,
	resolvePracticeLiveGroups,
} from "../lib/quiz-review";
import type { SpeakingTranscriptAnalyzer } from "../lib/speaking-analysis/analyzer";
import {
	createSpeakingAnalysisRateLimiter,
	type SpeakingAnalysisRateLimiter,
} from "../lib/speaking-analysis/rate-limit";
import {
	loadSpeakingAnalysis,
	patchSpeakingAnalysis,
	resolveSpeakingAnalysisForGrading,
	retriggerSpeakingAnalysis,
} from "../lib/speaking-analysis/service";
import { serveStudyPackAudio } from "../lib/study-pack-audio";
import { parseWordBank } from "./snapshot";
import {
	parseQuizAnswers,
	parseQuizOptionBank,
	parseQuizQuestions,
} from "./student";

type Env = { Variables: { kernelCtx: KernelCtx } };
type GradingContext = Context<Env>;

/** Giới hạn an toàn mỗi nhánh hàng chờ chấm (#383). Bài chờ chấm luôn được
 * sắp trước bài đã chấm trong SQL nên giới hạn này không bao giờ cắt mất bài
 * đang chờ giáo viên chấm. */
const GRADING_QUEUE_BRANCH_LIMIT = 500;
/** Chia nhỏ inArray theo ngưỡng 50 để tránh trần bind parameter của Cloudflare D1 (#366 RT-F2). */
const D1_IN_ARRAY_CHUNK = 50;

export const DEMO_ATTEMPT_PREFIX = "demo-attempt:";

function demoIdsForOrg(orgId: string) {
	return {
		studentId: `demo-student:${orgId}`,
		promptId: `demo-prompt:${orgId}`,
		testId: `demo-test:${orgId}`,
		partId: `demo-test-part:${orgId}`,
		attemptId: `${DEMO_ATTEMPT_PREFIX}${orgId}`,
	};
}

const DEMO_SAMPLE_ESSAY = `<p>In recent years, rapid advances in artificial intelligence have sparked a heated debate over whether machines could eventually replace human teachers in the classroom. While AI tools offer remarkable benefits for personalized instruction, I strongly disagree that they can ever fully substitute the role of teachers.</p><p>On the one hand, AI-powered platforms can adapt learning materials to each student's pace and provide instant feedback on grammar, vocabulary, and pronunciation. For instance, language learners can practice writing essays at home and receive automated suggestions within seconds, which reduces the routine workload of educators.</p><p>On the other hand, education is fundamentally a human process that extends far beyond knowledge transmission. Teachers inspire curiosity, cultivate critical thinking, and provide emotional support when students face difficulties. Empathy, moral guidance, and classroom collaboration cannot be replicated by algorithms.</p><p>In conclusion, although artificial intelligence is a valuable assistant in modern education, human teachers remain irreplaceable mentors in shaping well-rounded individuals.</p>`;

const DEMO_SAMPLE_AI_FEEDBACK = `Nhận xét tổng quan (Bản nháp AI mẫu):
- Task Achievement (6.5): Bài viết trả lời trực tiếp câu hỏi, nêu rõ quan điểm ngay mở bài và duy trì xuyên suốt. Luận điểm ở hai đoạn thân bài hợp lý, tuy nhiên ví dụ ở đoạn thân bài thứ hai có thể cụ thể hơn.
- Coherence & Cohesion (6.5): Bố cục 4 đoạn rõ ràng, sử dụng tốt các cụm nối ("On the one hand", "On the other hand", "In conclusion"). Liên kết câu tự nhiên.
- Lexical Resource (6.0): Từ vựng đúng chủ đề giáo dục và công nghệ ("personalized instruction", "routine workload", "knowledge transmission"). Có thể nâng cấp thêm collocations học thuật để đạt 7.0+.
- Grammatical Range & Accuracy (6.0): Sử dụng đan xen câu đơn và câu phức mệnh đề quan hệ/trạng ngữ chính xác, hầu như không có lỗi ngữ pháp cản trở nghĩa.`;

/** `ai_grading_draft.status` (string|null) → union an toàn cho wire. */
function toAiStatus(value: string | null): AiGradingStatus | null {
	return value !== null && isAiGradingStatus(value) ? value : null;
}

/**
 * Tải hàng chờ chấm Writing/Speaking của tổ chức (#383) — hợp nhất cả bài
 * giao theo lớp (`mode='assignment'`) và tự luyện (`mode='practice'`).
 *
 * - Cùng nguồn `skill` với `loadGradableAttempt`: `assignmentPrompt.skill`
 *   cho `assignment`, `assignmentTest.skill` cho `practice`.
 * - Truy vấn `assignmentPrompt.part` qua `assignmentTestPart` tách riêng theo
 *   từng chunk 50 `testId` để đề nhiều part không nhân bản dòng attempt và đề
 *   không có part vẫn hiện với `part: ""`.
 * - Ưu tiên bài chưa chấm (`grade === null`) lên đầu trong cả SQL lẫn khi
 *   gộp 2 nhánh trong bộ nhớ; cùng nhóm sắp theo `submittedAt` giảm dần,
 *   tie-break `attemptId` giảm dần.
 */
export async function loadGradingQueue(
	db: Db,
	orgId: string,
	branchLimit?: number,
	opts?: { includeAuto?: false; classScope?: ClassScope | null },
): Promise<GradingQueueItem[]>;
export async function loadGradingQueue(
	db: Db,
	orgId: string,
	branchLimit: number,
	opts: { includeAuto: true; classScope?: ClassScope | null },
): Promise<GradingQueueItemV2[]>;
export async function loadGradingQueue(
	db: Db,
	orgId: string,
	branchLimit?: number,
	opts?: { includeAuto?: boolean; classScope?: ClassScope | null },
): Promise<GradingQueueItem[] | GradingQueueItemV2[]>;
export async function loadGradingQueue(
	db: Db,
	orgId: string,
	branchLimit: number = GRADING_QUEUE_BRANCH_LIMIT,
	opts?: { includeAuto?: boolean; classScope?: ClassScope | null },
): Promise<GradingQueueItem[] | GradingQueueItemV2[]> {
	const includeAuto = opts?.includeAuto === true;
	const classScope = opts?.classScope ?? null;
	const allSkills: readonly string[] = [
		"writing",
		"speaking",
		...AUTO_GRADABLE_SKILLS,
	];

	// 2-bucket order (#383, #978):
	// Bucket 0 = Chờ chấm tay (Writing/Speaking/Hybrid chưa có gradeScores + gradedAt)
	// Bucket 1 = Đã chấm + Tự chấm (strictly sau Chờ chấm để không bao giờ bị cắt bởi branchLimit)
	const assignmentOrderExpr = includeAuto
		? sql<number>`case when (${inArray(assignmentPrompt.skill, ["writing", "speaking"])} or ${isNotNull(assignmentPrompt.writingPart)}) and (${quizAttempt.gradeScores} is null or ${quizAttempt.gradedAt} is null) then 0 else 1 end`
		: sql<number>`case when ${quizAttempt.gradeScores} is not null and ${quizAttempt.gradedAt} is not null then 1 else 0 end`;
	const practiceOrderExpr = includeAuto
		? sql<number>`case when ${inArray(assignmentTest.skill, ["writing", "speaking"])} and (${quizAttempt.gradeScores} is null or ${quizAttempt.gradedAt} is null) then 0 else 1 end`
		: sql<number>`case when ${quizAttempt.gradeScores} is not null and ${quizAttempt.gradedAt} is not null then 1 else 0 end`;
	const buildQuestionCountExpr = (
		skillCol: typeof assignmentPrompt.skill | typeof assignmentTest.skill,
		extraZeroCondition?: ReturnType<typeof isNotNull>,
	) => {
		if (!includeAuto) {
			return sql<number>`0`.mapWith(Number).as("total_count");
		}
		const jsonCountExpr = sql<number>`CASE
			WHEN ${quizAttempt.totalQuestions} IS NOT NULL THEN ${quizAttempt.totalQuestions}
			WHEN ${quizAttempt.questionsSnapshot} IN ('', '[]') THEN 0
			WHEN json_valid(${quizAttempt.questionsSnapshot}) = 1 THEN
				CASE
					WHEN json_type(${quizAttempt.questionsSnapshot}) = 'array' THEN
						(SELECT COUNT(*) FROM json_each(${quizAttempt.questionsSnapshot}) AS je WHERE je.type = 'object')
					ELSE 0
				END
			ELSE 0
		END`;
		if (extraZeroCondition) {
			return sql<number>`CASE WHEN ${extraZeroCondition} THEN 0 WHEN ${inArray(skillCol, [...AUTO_GRADABLE_SKILLS])} THEN ${jsonCountExpr} ELSE 0 END`
				.mapWith(Number)
				.as("total_count");
		}
		return sql<number>`CASE WHEN ${inArray(skillCol, [...AUTO_GRADABLE_SKILLS])} THEN ${jsonCountExpr} ELSE 0 END`
			.mapWith(Number)
			.as("total_count");
	};

	// Cloudflare D1 batch() returns object-keyed rows flattened via Object.keys,
	// so joined columns sharing SQL names (`id`, `name`) need explicit unique aliases.
	const [assignmentRows, practiceRows] = await db.batch([
		db
			.select({
				id: quizAttempt.id,
				submittedAt: quizAttempt.submittedAt,
				correctCount: quizAttempt.correctCount,
				totalCount: buildQuestionCountExpr(
					assignmentPrompt.skill,
					isNotNull(assignmentPrompt.writingPart),
				),
				gradeScores: quizAttempt.gradeScores,
				gradeScale: quizAttempt.gradeScale,
				gradeFeedback: quizAttempt.gradeFeedback,
				gradedAt: quizAttempt.gradedAt,
				aiStatus: aiGradingDraft.status,
				aiGradingMode: aiGradingDraft.gradingMode,
				classId: classAssignment.classId,
				className: sql<string>`${classTable.name}`.as("class_name"),
				classType: classTable.type,
				title: classAssignment.title,
				due: classAssignment.due,
				studentId: sql<string>`${student.id}`.as("student_id"),
				studentName: sql<string>`${student.name}`.as("student_name"),
				skill: assignmentPrompt.skill,
				part: assignmentPrompt.part,
				writingPart: assignmentPrompt.writingPart,
			})
			.from(quizAttempt)
			.leftJoin(aiGradingDraft, eq(aiGradingDraft.attemptId, quizAttempt.id))
			.innerJoin(
				classAssignment,
				and(
					eq(classAssignment.id, quizAttempt.assignmentId),
					eq(classAssignment.orgId, orgId),
					isNull(classAssignment.classStudyPackId),
				),
			)
			.innerJoin(
				assignmentPrompt,
				and(
					eq(assignmentPrompt.id, classAssignment.promptId),
					eq(assignmentPrompt.orgId, orgId),
				),
			)
			.innerJoin(
				classTable,
				and(
					eq(classTable.id, classAssignment.classId),
					eq(classTable.orgId, orgId),
				),
			)
			.innerJoin(
				student,
				and(eq(student.id, quizAttempt.studentId), eq(student.orgId, orgId)),
			)
			.where(
				and(
					eq(quizAttempt.orgId, orgId),
					eq(quizAttempt.status, "submitted"),
					eq(quizAttempt.mode, "assignment"),
					classScope
						? inScopeClass(classScope, classAssignment.classId)
						: undefined,
					includeAuto
						? inArray(assignmentPrompt.skill, [...allSkills])
						: or(
								inArray(assignmentPrompt.skill, ["writing", "speaking"]),
								isNotNull(assignmentPrompt.writingPart),
							),
				),
			)
			.orderBy(
				asc(assignmentOrderExpr),
				desc(quizAttempt.submittedAt),
				desc(quizAttempt.id),
			)
			.limit(branchLimit),
		db
			.select({
				id: quizAttempt.id,
				testId: quizAttempt.testId,
				submittedAt: quizAttempt.submittedAt,
				correctCount: quizAttempt.correctCount,
				totalCount: buildQuestionCountExpr(assignmentTest.skill),
				gradeScores: quizAttempt.gradeScores,
				gradeScale: quizAttempt.gradeScale,
				gradeFeedback: quizAttempt.gradeFeedback,
				gradedAt: quizAttempt.gradedAt,
				aiStatus: aiGradingDraft.status,
				aiGradingMode: aiGradingDraft.gradingMode,
				title: assignmentTest.title,
				skill: assignmentTest.skill,
				studentId: sql<string>`${student.id}`.as("student_id"),
				studentName: sql<string>`${student.name}`.as("student_name"),
			})
			.from(quizAttempt)
			.leftJoin(aiGradingDraft, eq(aiGradingDraft.attemptId, quizAttempt.id))
			.innerJoin(
				assignmentTest,
				and(
					eq(assignmentTest.id, quizAttempt.testId),
					eq(assignmentTest.orgId, orgId),
				),
			)
			.innerJoin(
				student,
				and(eq(student.id, quizAttempt.studentId), eq(student.orgId, orgId)),
			)
			.where(
				and(
					eq(quizAttempt.orgId, orgId),
					eq(quizAttempt.status, "submitted"),
					eq(quizAttempt.mode, "practice"),
					// Bài tự luyện không gắn lớp nào nên không vào phạm vi theo lớp.
					classScope ? sql`0` : undefined,
					inArray(
						assignmentTest.skill,
						includeAuto ? [...allSkills] : ["writing", "speaking"],
					),
				),
			)
			.orderBy(
				asc(practiceOrderExpr),
				desc(quizAttempt.submittedAt),
				desc(quizAttempt.id),
			)
			.limit(branchLimit),
	]);

	const firstPartByTestId: Record<string, string> = {};
	const distinctTestIds = Array.from(
		new Set(
			practiceRows
				.map((r) => r.testId)
				.filter((id): id is string => typeof id === "string" && id.length > 0),
		),
	);
	const partQueries = [];
	for (let i = 0; i < distinctTestIds.length; i += D1_IN_ARRAY_CHUNK) {
		const chunk = distinctTestIds.slice(i, i + D1_IN_ARRAY_CHUNK);
		partQueries.push(
			db
				.select({
					testId: assignmentTestPart.testId,
					part: assignmentPrompt.part,
				})
				.from(assignmentTestPart)
				.innerJoin(
					assignmentPrompt,
					and(
						eq(assignmentPrompt.id, assignmentTestPart.promptId),
						eq(assignmentPrompt.orgId, orgId),
					),
				)
				.where(inArray(assignmentTestPart.testId, chunk))
				.orderBy(asc(assignmentTestPart.position)),
		);
	}
	const [firstPartQuery, ...restPartQueries] = partQueries;
	const partChunks = firstPartQuery
		? await db.batch([firstPartQuery, ...restPartQueries])
		: [];
	for (const partRows of partChunks) {
		for (const pr of partRows) {
			if (!Object.hasOwn(firstPartByTestId, pr.testId)) {
				firstPartByTestId[pr.testId] = pr.part ?? "";
			}
		}
	}

	const items: GradingQueueItemV2[] = [];
	for (const row of assignmentRows) {
		const hybridWriting = essayTaskOf(row)?.hybrid === true;
		const effectiveSkill = hybridWriting ? "writing" : row.skill;
		if (isGradableSkill(effectiveSkill)) {
			items.push({
				attemptId: row.id,
				mode: "assignment",
				classId: row.classId,
				className: row.className,
				title: row.title,
				due: row.due,
				student: { id: row.studentId, name: row.studentName },
				skill: effectiveSkill,
				part: hybridWriting ? (row.writingPart ?? "") : (row.part ?? ""),
				submittedAt: row.submittedAt ? row.submittedAt.toISOString() : "",
				grade: toQuizAttemptGrade(row),
				aiStatus: toAiStatus(row.aiStatus),
				aiGradingMode:
					row.aiGradingMode !== null && isAiGradingMode(row.aiGradingMode)
						? row.aiGradingMode
						: null,
				...(row.classType === "communication"
					? { classType: "communication" as const }
					: {}),
			});
			continue;
		}
		if (includeAuto && isAutoGradableSkill(row.skill)) {
			items.push({
				attemptId: row.id,
				mode: "assignment",
				classId: row.classId,
				className: row.className,
				title: row.title,
				due: row.due,
				student: { id: row.studentId, name: row.studentName },
				skill: row.skill,
				part: row.part ?? "",
				submittedAt: row.submittedAt ? row.submittedAt.toISOString() : "",
				grade: null,
				aiStatus: null,
				aiGradingMode: null,
				autoScore:
					row.correctCount !== null
						? {
								correctCount: Math.max(0, row.correctCount),
								totalCount: Math.max(0, Number(row.totalCount ?? 0)),
							}
						: null,
				...(row.classType === "communication"
					? { classType: "communication" as const }
					: {}),
			});
		}
	}
	for (const row of practiceRows) {
		if (isGradableSkill(row.skill)) {
			items.push({
				attemptId: row.id,
				mode: "practice",
				classId: "",
				className: "Luyện tập",
				title: row.title,
				due: "",
				student: { id: row.studentId, name: row.studentName },
				skill: row.skill,
				part: (row.testId ? firstPartByTestId[row.testId] : undefined) ?? "",
				submittedAt: row.submittedAt ? row.submittedAt.toISOString() : "",
				grade: toQuizAttemptGrade(row),
				aiStatus: toAiStatus(row.aiStatus),
				aiGradingMode:
					row.aiGradingMode !== null && isAiGradingMode(row.aiGradingMode)
						? row.aiGradingMode
						: null,
			});
			continue;
		}
		if (includeAuto && isAutoGradableSkill(row.skill)) {
			items.push({
				attemptId: row.id,
				mode: "practice",
				classId: "",
				className: "Luyện tập",
				title: row.title,
				due: "",
				student: { id: row.studentId, name: row.studentName },
				skill: row.skill,
				part: (row.testId ? firstPartByTestId[row.testId] : undefined) ?? "",
				submittedAt: row.submittedAt ? row.submittedAt.toISOString() : "",
				grade: null,
				aiStatus: null,
				aiGradingMode: null,
				autoScore:
					row.correctCount !== null
						? {
								correctCount: Math.max(0, row.correctCount),
								totalCount: Math.max(0, Number(row.totalCount ?? 0)),
							}
						: null,
			});
		}
	}

	items.sort((a, b) => {
		const aBucket = isGradableSkill(a.skill) && a.grade === null ? 0 : 1;
		const bBucket = isGradableSkill(b.skill) && b.grade === null ? 0 : 1;
		if (aBucket !== bBucket) return aBucket - bBucket;
		const subCmp = b.submittedAt.localeCompare(a.submittedAt);
		if (subCmp !== 0) return subCmp;
		return b.attemptId.localeCompare(a.attemptId);
	});
	return includeAuto ? items : (items as GradingQueueItem[]);
}
type GradableAttemptRow = {
	id: string;
	status: string;
	essay: string;
	mediaKey: string | null;
	mediaName: string | null;
	mediaType: string | null;
	mediaSize: number | null;
	mediaUploadedAt: Date | null;
	startedAt: Date;
	submittedAt: Date | null;
	gradeScores: Record<string, number> | null;
	gradeScale: string;
	gradeFeedback: string;
	gradedAt: Date | null;
	feedbackAudioKey: string | null;
	feedbackAudioType: string | null;
	feedbackAudioSize: number | null;
	feedbackAudioDurationSec: number | null;
	feedbackAudioUploadedAt: Date | null;
	/** Bài tự luyện (phase 10) không gắn lượt giao — id/classId/due rỗng,
	 * className là nhãn "Luyện tập" cho hàng chờ chấm. */
	practice: boolean;
	caId: string;
	classId: string;
	classType?: string | null;
	title: string;
	due: string;
	className: string;
	studentId: string;
	studentName: string;
	skill: string;
	part: string;
	intro: string;
	prompt: string;
	imageUrl: string;
	cueTopic: string;
	cuePoints: string;
	note: string;
	wordBank: string[];
	promptParts: TeacherSubmissionPromptPart[];
	objective?: { correctCount: number; totalCount: number };
};

/**
 * Router chấm bài Writing/Speaking (#319). Mount TRONG kernelRoutes
 * (`kernel.route("/grading", …)`) để thừa hưởng Origin guard + guard JSON
 * POST — không mount standalone. TOS-33 (#481): gate vai tự gắn trong các
 * route GHI (`canReviewGrade` PATCH draft, `canPublishGrade` publish +
 * ai-retry); GET mở cho mọi staff (TA đọc bài để rà).
 */
export function gradingRoutes(
	deps: {
		getDb(): Db;
		getMediaStore?(): MediaStore | undefined;
		getLibraryAudioStore?(): MediaStore | undefined;
		fetchExternalAudio?: typeof fetch;
		/** #454 phase 3: phát grade_returned sau khi chấm thành công. */
		mailer?: Parameters<typeof emitNotifications>[0]["mailer"];
		runInBackground?: Parameters<
			typeof emitNotifications
		>[0]["runInBackground"];
		/** #454: origin cổng học viên cho link tuyệt đối trong thư (notificationDepsFrom). */
		studentOrigin?: Parameters<typeof emitNotifications>[0]["studentOrigin"];
		/** #463: khoảng chờ giữa các lượt retry email thông báo (test/E2E truyền [0, 0]). */
		notificationRetryDelaysMs?: number[];
		/** #1110: khoảng giãn (ms) giữa hai email liên tiếp khi gửi nền. */
		notificationSendIntervalMs?: number;
		/** TOS-33 D3: grader + tham số pipeline cho "Thử chấm lại AI" —
		 * cùng nguồn DI với submit route (buildApp); `runInBackground` dùng
		 * chung field #454 ở trên. */
		getAiGrader?(): AiGrader | undefined;
		/** Khoảng chờ giữa các lượt retry trong vòng grader (mặc định [1s, 2s];
		 * test/E2E truyền [0, 0]). */
		aiRetryDelaysMs?: number[];
		/** Test đụng: hạ timeout AI cho nhanh. */
		aiGradingTimeoutMs?: number;
		/** Giải thích đáp án AI (chỉ đọc/poll từ cache ở màn giáo viên). */
		getQuizExplanationGenerator?(): QuizExplanationGenerator | undefined;
		quizExplanationRetryCooldownMs?: number;
		/** #1180: gợi ý nhận xét tổng quan AI on-demand (zero DB mutation). */
		getCommentSuggester?(): CommentSuggester | undefined;
		commentSuggestionRateLimiter?: CommentSuggestionRateLimiter;
		/** Speaking Transcript & Grammar/Idea Analysis. */
		getSpeakingTranscriptAnalyzer?(): SpeakingTranscriptAnalyzer | undefined;
		speakingAnalysisRateLimiter?: SpeakingAnalysisRateLimiter;
		speakingAnalysisRetryCooldownMs?: number;
		now?: () => Date;
	},
	options?: {
		commentSuggestionRateLimiter?: CommentSuggestionRateLimiter;
		speakingAnalysisRateLimiter?: SpeakingAnalysisRateLimiter;
	},
) {
	const routes = new Hono<Env>();
	const commentSuggestionRateLimiter =
		options?.commentSuggestionRateLimiter ??
		deps.commentSuggestionRateLimiter ??
		createCommentSuggestionRateLimiter({
			now: deps.now ? () => deps.now?.().getTime() ?? Date.now() : undefined,
		});
	const speakingAnalysisRateLimiter =
		options?.speakingAnalysisRateLimiter ??
		deps.speakingAnalysisRateLimiter ??
		createSpeakingAnalysisRateLimiter({
			now: deps.now ? () => deps.now?.().getTime() ?? Date.now() : undefined,
		});

	const inBackground = (label: string, work: () => Promise<unknown>) => {
		const promise = work().catch((error: unknown) => {
			console.error(`[grading] ${label} failed`, { error });
		});
		if (deps.runInBackground) deps.runInBackground(promise);
	};

	const STALE_POST_PUBLISH_AUDIO_MS = 24 * 60 * 60 * 1000;
	const STALE_POST_PUBLISH_AUDIO_LIMIT = 20;

	async function sweepStalePostPublishAudioDrafts(
		db: Db,
		orgId: string,
	): Promise<void> {
		const store = deps.getMediaStore?.();
		const nowMs = (deps.now?.() ?? new Date()).getTime();
		const cutoff = new Date(nowMs - STALE_POST_PUBLISH_AUDIO_MS);
		const staleRows = await db
			.select({
				attemptId: gradingFeedbackAudioDraft.attemptId,
				version: gradingFeedbackAudioDraft.version,
			})
			.from(gradingFeedbackAudioDraft)
			.innerJoin(
				quizAttempt,
				and(
					eq(quizAttempt.id, gradingFeedbackAudioDraft.attemptId),
					eq(quizAttempt.orgId, orgId),
				),
			)
			.where(
				and(
					eq(gradingFeedbackAudioDraft.orgId, orgId),
					isNotNull(quizAttempt.gradedAt),
					sql`${gradingFeedbackAudioDraft.updatedAt} < ${cutoff.getTime()}`,
				),
			)
			.limit(STALE_POST_PUBLISH_AUDIO_LIMIT);

		if (staleRows.length === 0) return;

		for (const stale of staleRows) {
			const [deleted] = await db
				.delete(gradingFeedbackAudioDraft)
				.where(
					and(
						eq(gradingFeedbackAudioDraft.attemptId, stale.attemptId),
						eq(gradingFeedbackAudioDraft.orgId, orgId),
						eq(gradingFeedbackAudioDraft.version, stale.version),
						sql`EXISTS (SELECT 1 FROM ${quizAttempt} qa WHERE qa.id = ${stale.attemptId} AND qa.org_id = ${orgId} AND qa.graded_at IS NOT NULL)`,
					),
				)
				.returning({ audioKey: gradingFeedbackAudioDraft.audioKey });
			if (store && deleted?.audioKey) {
				await store.delete(deleted.audioKey);
			}
		}
	}

	function toFeedbackAudioDraftView(
		row: typeof gradingFeedbackAudioDraft.$inferSelect,
	): GradingFeedbackAudioDraftView {
		const hasAudio =
			row.action === "replace" &&
			typeof row.audioKey === "string" &&
			row.audioKey.length > 0;
		return {
			action: row.action,
			audio: hasAudio
				? {
						type: row.audioType ?? "",
						size: row.audioSize ?? 0,
						durationSec: row.durationSec ?? null,
						uploadedAt: row.uploadedAt ? row.uploadedAt.toISOString() : "",
					}
				: null,
			version: row.version,
			updatedAt: row.updatedAt.toISOString(),
		};
	}

	async function loadFeedbackAudioDraft(
		db: Db,
		attemptId: string,
		orgId: string,
	): Promise<typeof gradingFeedbackAudioDraft.$inferSelect | null> {
		const [row] = await db
			.select()
			.from(gradingFeedbackAudioDraft)
			.where(
				and(
					eq(gradingFeedbackAudioDraft.attemptId, attemptId),
					eq(gradingFeedbackAudioDraft.orgId, orgId),
				),
			)
			.limit(1);
		return row ?? null;
	}

	function unauthorized(c: GradingContext) {
		return c.json({ error: "unauthorized" }, 401);
	}

	/** Parse JSON body theo schema — cùng pattern try/catch + safeParse với
	 * student.ts: 400 "invalid json" khi body không phải JSON, 400 "invalid
	 * body" khi fail schema. */
	async function parseJsonBody<T>(
		c: GradingContext,
		schema: ZodType<T>,
	): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return { ok: false, response: c.json({ error: "invalid json" }, 400) };
		}
		const body = schema.safeParse(raw);
		if (!body.success) {
			return { ok: false, response: c.json({ error: "invalid body" }, 400) };
		}
		return { ok: true, data: body.data };
	}

	/** Draft state cho phép "Lưu bản nháp": AI xong (hoặc hỏng) và chưa
	 * trả bài. `ai_processing` chặn (AI chưa có kết quả), `published` chặn
	 * (đã trả bài — sửa điểm dùng POST /grade). */
	const EDITABLE_DRAFT_STATUSES: readonly AiGradingStatus[] = [
		"ai_drafted",
		"teacher_reviewing",
		"manual_pending",
	];

	/** Row draft → view giáo viên; `null` khi status lạ (không bao giờ với
	 * dữ liệu mình ghi). */
	function toDraftView(
		row: typeof aiGradingDraft.$inferSelect,
	): AiGradingDraftView | null {
		if (!isAiGradingStatus(row.status)) return null;
		return aiGradingDraftViewSchema.parse({
			status: row.status,
			aiScores: row.aiScores ?? null,
			aiFeedback: row.aiFeedback,
			reviewedScores: row.reviewedScores ?? null,
			reviewedFeedback: row.reviewedFeedback,
			gradingMode: row.gradingMode,
			version: row.version,
			errorCode: row.errorCode,
			publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
			...(row.gradeScale === "communication_100"
				? { gradeScale: "communication_100" as const }
				: {}),
		});
	}

	/** Draft chấm AI của một attempt; `null` khi bài không có draft (chấm
	 * tay cũ) — mọi query có predicate orgId (chuẩn IDOR). */
	async function loadAiDraft(
		db: Db,
		attemptId: string,
		orgId: string,
	): Promise<AiGradingDraftView | null> {
		const [row] = await db
			.select()
			.from(aiGradingDraft)
			.where(
				and(
					eq(aiGradingDraft.attemptId, attemptId),
					eq(aiGradingDraft.orgId, orgId),
				),
			)
			.limit(1);
		return row ? toDraftView(row) : null;
	}

	/** Attempt + đề + học viên theo org — mọi join có predicate orgId
	 * (cùng chuẩn IDOR với `loadAttemptForReview` ở student.ts). */
	async function loadGradableAttempt(
		db: Db,
		attemptId: string,
		orgId: string,
	): Promise<
		| { error: 404 | 409 | 400 }
		| {
				row: GradableAttemptRow;
				skill: GradableSkill;
				gradingScale: GradingScale;
		  }
	> {
		// Attempt gốc + học viên trước — nhánh header (lượt giao vs tự luyện
		// phase 10) chọn query phù hợp; cả hai đều có predicate orgId (chuẩn
		// IDOR như bản innerJoin cũ).
		const [base] = await db
			.select({
				id: quizAttempt.id,
				status: quizAttempt.status,
				mode: quizAttempt.mode,
				testId: quizAttempt.testId,
				assignmentId: quizAttempt.assignmentId,
				essay: quizAttempt.essay,
				questionsSnapshot: quizAttempt.questionsSnapshot,
				correctCount: quizAttempt.correctCount,
				mediaKey: quizAttempt.mediaKey,
				mediaName: quizAttempt.mediaName,
				mediaType: quizAttempt.mediaType,
				mediaSize: quizAttempt.mediaSize,
				mediaUploadedAt: quizAttempt.mediaUploadedAt,
				startedAt: quizAttempt.startedAt,
				submittedAt: quizAttempt.submittedAt,
				gradeScores: quizAttempt.gradeScores,
				gradeScale: quizAttempt.gradeScale,
				gradeFeedback: quizAttempt.gradeFeedback,
				gradedAt: quizAttempt.gradedAt,
				feedbackAudioKey: quizAttempt.feedbackAudioKey,
				feedbackAudioType: quizAttempt.feedbackAudioType,
				feedbackAudioSize: quizAttempt.feedbackAudioSize,
				feedbackAudioDurationSec: quizAttempt.feedbackAudioDurationSec,
				feedbackAudioUploadedAt: quizAttempt.feedbackAudioUploadedAt,
				studentId: student.id,
				studentName: student.name,
			})
			.from(quizAttempt)
			.innerJoin(
				student,
				and(eq(student.id, quizAttempt.studentId), eq(student.orgId, orgId)),
			)
			.where(and(eq(quizAttempt.id, attemptId), eq(quizAttempt.orgId, orgId)));
		if (!base) return { error: 404 };
		if (base.status !== "submitted") return { error: 409 };

		const practice = base.mode === "practice";
		/** Shape chung của header đề — fields chỉ có ở nhánh assignment là
		 * optional; nhánh practice để undefined. */
		type GradingHeader = {
			caId?: string;
			classId?: string;
			due?: string;
			className?: string;
			classType?: string | null;
			title: string | null;
			promptId?: string | null;
			promptTitle?: string | null;
			skill: string | null;
			part: string | null;
			intro: string | null;
			prompt: string | null;
			imageUrl: string | null;
			cueTopic: string | null;
			cuePoints: string | null;
			note: string | null;
			wordBank: string | null;
			writingPart?: string | null;
			writingPrompt?: string | null;
		};
		// Tự luyện: title/skill từ assignment_test, tải đầy đủ tất cả part
		// (theo thứ tự position) để giữ tương thích ngược cho `prompt` (part đầu)
		// đồng thời trả trọn bộ `promptParts[]` không bị cắt bởi `.limit(1)`.
		// Đề đã xoá (test_id set null) → FROM assignmentTest không khớp row nào →
		// header undefined, skill="" → trả 400 SKILL_NOT_GRADABLE.
		const practiceRows: GradingHeader[] = practice
			? await db
					.select({
						title: assignmentTest.title,
						skill: assignmentTest.skill,
						promptId: assignmentPrompt.id,
						promptTitle: assignmentPrompt.title,
						part: assignmentPrompt.part,
						intro: assignmentPrompt.intro,
						prompt: assignmentPrompt.prompt,
						imageUrl: assignmentPrompt.imageUrl,
						cueTopic: assignmentPrompt.cueTopic,
						cuePoints: assignmentPrompt.cuePoints,
						note: assignmentPrompt.note,
						wordBank: assignmentPrompt.wordBank,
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
							// CHECK DB ép practice ⇒ test_id NOT NULL — `?? ""`
							// chỉ để thu hẹp kiểu, id "" không bao giờ khớp.
							eq(assignmentTest.id, base.testId ?? ""),
							eq(assignmentTest.orgId, orgId),
						),
					)
					.orderBy(asc(assignmentTestPart.position))
			: [];
		const header: GradingHeader | undefined = practice
			? practiceRows[0]
			: (
					await db
						.select({
							caId: classAssignment.id,
							classId: classAssignment.classId,
							title: classAssignment.title,
							due: classAssignment.due,
							className: classTable.name,
							classType: classTable.type,
							promptId: assignmentPrompt.id,
							promptTitle: assignmentPrompt.title,
							skill: assignmentPrompt.skill,
							part: assignmentPrompt.part,
							intro: assignmentPrompt.intro,
							prompt: assignmentPrompt.prompt,
							imageUrl: assignmentPrompt.imageUrl,
							cueTopic: assignmentPrompt.cueTopic,
							cuePoints: assignmentPrompt.cuePoints,
							note: assignmentPrompt.note,
							wordBank: assignmentPrompt.wordBank,
							writingPart: assignmentPrompt.writingPart,
							writingPrompt: assignmentPrompt.writingPrompt,
						})
						.from(classAssignment)
						.innerJoin(
							assignmentPrompt,
							and(
								eq(assignmentPrompt.id, classAssignment.promptId),
								eq(assignmentPrompt.orgId, orgId),
							),
						)
						.innerJoin(
							classTable,
							and(
								eq(classTable.id, classAssignment.classId),
								eq(classTable.orgId, orgId),
							),
						)
						.where(
							and(
								// Attempt assignment luôn có lượt giao (CHECK DB) —
								// `?? ""` chỉ để thu hẹp kiểu.
								eq(classAssignment.id, base.assignmentId ?? ""),
								eq(classAssignment.orgId, orgId),
							),
						)
						.limit(1)
				)[0];

		const hybridWriting =
			!practice && header !== undefined && essayTaskOf(header)?.hybrid === true;
		const effectiveSkill = hybridWriting ? "writing" : (header?.skill ?? "");
		const buildPromptPart = (
			item: GradingHeader,
			isHybrid: boolean,
		): TeacherSubmissionPromptPart => {
			const partIntro = isHybrid ? "" : (item.intro ?? "");
			const partWordBank =
				!isHybrid && effectiveSkill === "speaking"
					? parseWordBank(item.wordBank)
					: [];
			const partLegacyIntro =
				effectiveSkill === "speaking" &&
				partWordBank.length === 0 &&
				partIntro !== "" &&
				parseSpeakingGuidance({
					intro: partIntro,
					hideTeacherAnswerKey: false,
				}).chunks.length >= 2;
			const partTitle = item.promptTitle?.trim() ?? "";
			return {
				part: isHybrid ? (item.writingPart ?? "") : (item.part ?? ""),
				...(partTitle !== "" ? { title: partTitle } : {}),
				...(partLegacyIntro ? { intro: partIntro } : {}),
				prompt: isHybrid ? (item.writingPrompt ?? "") : (item.prompt ?? ""),
				imageUrl: item.imageUrl ?? "",
				cueTopic: item.cueTopic ?? "",
				cuePoints: item.cuePoints ?? "",
				note: item.note ?? "",
				...(partWordBank.length > 0 ? { wordBank: partWordBank } : {}),
			};
		};
		const promptParts: TeacherSubmissionPromptPart[] = practice
			? practiceRows
					.filter((item) => item.promptId !== null)
					.map((item) => buildPromptPart(item, false))
			: header
				? [buildPromptPart(header, hybridWriting)]
				: [];
		const row: GradableAttemptRow = {
			id: base.id,
			status: base.status,
			essay: base.essay,
			mediaKey: base.mediaKey,
			mediaName: base.mediaName,
			mediaType: base.mediaType,
			mediaSize: base.mediaSize,
			mediaUploadedAt: base.mediaUploadedAt,
			startedAt: base.startedAt,
			submittedAt: base.submittedAt,
			gradeScores: base.gradeScores,
			gradeScale: base.gradeScale,
			gradeFeedback: base.gradeFeedback,
			gradedAt: base.gradedAt,
			feedbackAudioKey: base.feedbackAudioKey,
			feedbackAudioType: base.feedbackAudioType,
			feedbackAudioSize: base.feedbackAudioSize,
			feedbackAudioDurationSec: base.feedbackAudioDurationSec,
			feedbackAudioUploadedAt: base.feedbackAudioUploadedAt,
			practice,
			// Tự luyện: id lớp/lượt giao + hạn không tồn tại → rỗng; className là
			// nhãn "Luyện tập" cho hàng chờ chấm giáo viên (filter riêng).
			caId: practice ? "" : (header?.caId ?? ""),
			classId: practice ? "" : (header?.classId ?? ""),
			classType: practice ? null : (header?.classType ?? null),
			title: header?.title ?? "",
			due: practice ? "" : (header?.due ?? ""),
			className: practice ? "Luyện tập" : (header?.className ?? ""),
			studentId: base.studentId,
			studentName: base.studentName,
			skill: effectiveSkill,
			part: hybridWriting ? (header?.writingPart ?? "") : (header?.part ?? ""),
			intro: hybridWriting ? "" : (header?.intro ?? ""),
			// Cột prompt có thể rỗng ở dữ liệu cũ — bọc `?? ""` cho từng field.
			prompt: hybridWriting
				? (header?.writingPrompt ?? "")
				: (header?.prompt ?? ""),
			imageUrl: header?.imageUrl ?? "",
			cueTopic: header?.cueTopic ?? "",
			cuePoints: header?.cuePoints ?? "",
			note: header?.note ?? "",
			wordBank:
				!hybridWriting && header?.skill === "speaking"
					? parseWordBank(header?.wordBank)
					: [],
			promptParts,
			...(hybridWriting
				? {
						objective: {
							correctCount: base.correctCount ?? 0,
							totalCount: parseQuizQuestions(base.questionsSnapshot, base.id)
								.length,
						},
					}
				: {}),
		};
		if (!isGradableSkill(row.skill)) return { error: 400 };
		return {
			row,
			skill: row.skill,
			gradingScale: gradingScaleForClassType(row.classType),
		};
	}

	function errorResponse(c: GradingContext, code: 404 | 409 | 400) {
		if (code === 404) {
			return c.json({ error: "attempt not found" }, 404);
		}
		if (code === 409) {
			return c.json(
				{ error: "attempt not yet submitted", code: "NOT_SUBMITTED" },
				409,
			);
		}
		return c.json(
			{ error: "skill not gradable", code: "SKILL_NOT_GRADABLE" },
			400,
		);
	}

	/** Cột prompt đã được bọc `?? ""` ở loader — payload chỉ map phẳng. */
	function toSubmission(
		row: GradableAttemptRow,
		skill: GradableSkill,
		annotations: EssayAnnotation[],
		speakingMedia?: {
			rows: AttemptMediaRow[];
			includeMediaItems: boolean;
		},
	): TeacherSubmission {
		const essayView =
			skill === "writing" ? toEssayView(row.essay, annotations) : null;
		const legacyChunksFromIntro =
			skill === "speaking" &&
			row.wordBank.length === 0 &&
			row.intro !== "" &&
			parseSpeakingGuidance({
				intro: row.intro,
				hideTeacherAnswerKey: false,
			}).chunks.length >= 2;
		return {
			attemptId: row.id,
			classAssignmentId: row.caId,
			classId: row.classId,
			className: row.className,
			title: row.title,
			due: row.due,
			student: { id: row.studentId, name: row.studentName },
			skill,
			part: row.part,
			prompt: {
				...(legacyChunksFromIntro ? { intro: row.intro } : {}),
				prompt: row.prompt,
				imageUrl: row.imageUrl,
				cueTopic: row.cueTopic,
				cuePoints: row.cuePoints,
				note: row.note,
				...(row.wordBank.length > 0 ? { wordBank: row.wordBank } : {}),
			},
			// Chỉ phát `promptParts` cho đề nhiều phần (≥ 2): UI SubmissionView đã
			// fallback `[sub.prompt]` cho bài 1 phần, giúp tab cũ dùng Zod `.strict()`
			// không lỗi parse khi deploy `serverWorker` trước `lmsWorker` (LMS-FB-17).
			...(row.promptParts.length > 1 ? { promptParts: row.promptParts } : {}),
			startedAt: row.startedAt.toISOString(),
			submittedAt: row.submittedAt ? row.submittedAt.toISOString() : "",
			essay: essayView ? essayView.essay : null,
			media:
				skill === "speaking"
					? speakingMedia?.rows[0]
						? toQuizAttemptMediaFromRow(speakingMedia.rows[0])
						: toQuizAttemptMedia(row)
					: null,
			...(skill === "speaking" && speakingMedia?.includeMediaItems
				? { mediaItems: speakingMedia.rows.map(toQuizAttemptMediaItem) }
				: {}),
			grade: toQuizAttemptGrade(row),
			// Speaking không có highlight (#332) — luôn rỗng.
			annotations: essayView ? essayView.annotations : [],
			// Bài tự luyện (phase 10): CHỈ thêm key khi practice — bundle cũ
			// (strict) không vỡ với bài nộp lượt giao.
			...(row.practice ? { practice: true as const } : {}),
			...(row.objective ? { objective: row.objective } : {}),
			...(row.classType === "communication"
				? {
						classType: "communication" as const,
						gradingScale: "communication_100" as const,
					}
				: {}),
		};
	}

	routes.get("/", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const db = deps.getDb();
		// Dọn lười draft `ai_processing` treo (TOS-30) — mở hàng chờ là cơ
		// hội giải tỏa Credit giữ bởi runner chết.
		await releaseStaleGradings(db, ctx.orgId);
		inBackground("sweep stale post-publish feedback audio drafts", () =>
			sweepStalePostPublishAudioDrafts(db, ctx.orgId),
		);
		const includeAuto = c.req.query("includeAuto") === "1";
		const classScope = classScopeOf(ctx);
		if (includeAuto) {
			const items = await loadGradingQueue(
				db,
				ctx.orgId,
				GRADING_QUEUE_BRANCH_LIMIT,
				{ includeAuto: true, classScope },
			);
			const response: GradingQueueV2Response = { items };
			return c.json(response);
		}
		const items = await loadGradingQueue(
			db,
			ctx.orgId,
			GRADING_QUEUE_BRANCH_LIMIT,
			{ classScope },
		);
		const response: GradingQueueResponse = { items };
		return c.json(response);
	});

	routes.post("/demo-sample", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden" }, 403);
		}
		const ids = demoIdsForOrg(ctx.orgId);
		const now = new Date();
		const db = deps.getDb();
		const store = deps.getMediaStore?.();
		const [existingAttemptAudio, existingDraftAudio] = await Promise.all([
			db
				.select({ feedbackAudioKey: quizAttempt.feedbackAudioKey })
				.from(quizAttempt)
				.where(
					and(
						eq(quizAttempt.id, ids.attemptId),
						eq(quizAttempt.orgId, ctx.orgId),
					),
				)
				.limit(1),
			db
				.select({ audioKey: gradingFeedbackAudioDraft.audioKey })
				.from(gradingFeedbackAudioDraft)
				.where(
					and(
						eq(gradingFeedbackAudioDraft.attemptId, ids.attemptId),
						eq(gradingFeedbackAudioDraft.orgId, ctx.orgId),
					),
				)
				.limit(1),
		]);
		const keysToDelete = Array.from(
			new Set(
				[
					existingAttemptAudio[0]?.feedbackAudioKey,
					existingDraftAudio[0]?.audioKey,
				].filter((k): k is string => typeof k === "string" && k.length > 0),
			),
		);
		const demoScores = {
			task: 6.5,
			coherence: 6.5,
			lexical: 6.0,
			grammar: 6.0,
		};

		await db.batch([
			db
				.insert(student)
				.values({
					id: ids.studentId,
					orgId: ctx.orgId,
					name: "Nguyễn Minh Anh (Học viên mẫu)",
					email: "",
					phone: "",
					zalo: "",
					parentName: "",
					parentPhone: "",
					createdAt: now,
				})
				.onConflictDoNothing(),
			db
				.insert(assignmentPrompt)
				.values({
					id: ids.promptId,
					orgId: ctx.orgId,
					task: "task2",
					genre: "opinion",
					skill: "writing",
					part: "task2",
					type: "opinion",
					title: "[Mẫu dùng thử] IELTS Writing Task 2 — AI in Education",
					band: "6.5",
					source: `${BRAND_NAME} Demo`,
					prompt:
						"<p>Some people believe that artificial intelligence will soon replace teachers in the classroom. To what extent do you agree or disagree?</p>",
					intro: "",
					passage: "",
					transcript: "",
					cueTopic: "",
					cuePoints: "",
					audioName: "",
					imageUrl: "",
					questions: "[]",
					optionBank: "[]",
					note: "Đề mẫu giúp giáo viên trải nghiệm giao diện chấm bài và gợi ý AI.",
					status: "draft",
					createdAt: now,
				})
				.onConflictDoNothing(),
			db
				.insert(assignmentTest)
				.values({
					id: ids.testId,
					orgId: ctx.orgId,
					title: "[Mẫu dùng thử] IELTS Writing Task 2 — AI in Education",
					description: "Bài nộp mẫu dùng thử tính năng chấm điểm",
					skill: "writing",
					status: "draft",
					createdAt: now,
					updatedAt: now,
				})
				.onConflictDoNothing(),
			db
				.insert(assignmentTestPart)
				.values({
					id: ids.partId,
					testId: ids.testId,
					promptId: ids.promptId,
					part: "task2",
					position: 0,
				})
				.onConflictDoNothing(),
			db
				.insert(quizAttempt)
				.values({
					id: ids.attemptId,
					orgId: ctx.orgId,
					assignmentId: null,
					studentId: ids.studentId,
					testId: ids.testId,
					mode: "practice",
					status: "submitted",
					questionsSnapshot: "[]",
					totalQuestions: 0,
					answers: "{}",
					essay: DEMO_SAMPLE_ESSAY,
					gradeScores: null,
					gradeFeedback: "",
					gradedAt: null,
					startedAt: now,
					submittedAt: now,
				})
				.onConflictDoUpdate({
					target: quizAttempt.id,
					set: {
						status: "submitted",
						totalQuestions: 0,
						essay: DEMO_SAMPLE_ESSAY,
						gradeScores: null,
						gradeFeedback: "",
						gradedAt: null,
						feedbackAudioKey: null,
						feedbackAudioType: null,
						feedbackAudioSize: null,
						feedbackAudioDurationSec: null,
						feedbackAudioUploadedAt: null,
						submittedAt: now,
					},
				}),
			db
				.delete(gradingFeedbackAudioDraft)
				.where(
					and(
						eq(gradingFeedbackAudioDraft.attemptId, ids.attemptId),
						eq(gradingFeedbackAudioDraft.orgId, ctx.orgId),
					),
				),
			db
				.insert(aiGradingDraft)
				.values({
					attemptId: ids.attemptId,
					orgId: ctx.orgId,
					skill: "writing",
					status: "ai_drafted",
					aiScores: demoScores,
					aiFeedback: DEMO_SAMPLE_AI_FEEDBACK,
					reviewedScores: null,
					reviewedFeedback: "",
					gradingMode: "standard",
					creditCost: 0,
					version: 1,
					retryCount: 0,
					startedAt: now,
					draftedAt: now,
					publishedAt: null,
				})
				.onConflictDoUpdate({
					target: aiGradingDraft.attemptId,
					set: {
						status: "ai_drafted",
						aiScores: demoScores,
						aiFeedback: DEMO_SAMPLE_AI_FEEDBACK,
						reviewedScores: null,
						reviewedFeedback: "",
						creditCost: 0,
						version: 1,
						publishedAt: null,
						draftedAt: now,
					},
				}),
		]);

		if (store && keysToDelete.length > 0) {
			inBackground("cleanup demo-sample reset feedback audio", () =>
				Promise.allSettled(keysToDelete.map((key) => store.delete(key))),
			);
		}

		return c.json({ attemptId: ids.attemptId }, 201);
	});

	routes.delete("/demo-sample", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden" }, 403);
		}
		const ids = demoIdsForOrg(ctx.orgId);
		const db = deps.getDb();
		const store = deps.getMediaStore?.();

		const batchResults = await db.batch([
			db
				.delete(quizAttemptAnnotation)
				.where(
					and(
						eq(quizAttemptAnnotation.attemptId, ids.attemptId),
						eq(quizAttemptAnnotation.orgId, ctx.orgId),
					),
				),
			db
				.delete(gradingFeedbackAudioDraft)
				.where(
					and(
						eq(gradingFeedbackAudioDraft.attemptId, ids.attemptId),
						eq(gradingFeedbackAudioDraft.orgId, ctx.orgId),
					),
				)
				.returning({ audioKey: gradingFeedbackAudioDraft.audioKey }),
			db
				.delete(aiGradingDraft)
				.where(
					and(
						eq(aiGradingDraft.attemptId, ids.attemptId),
						eq(aiGradingDraft.orgId, ctx.orgId),
					),
				),
			db
				.delete(quizAttemptMedia)
				.where(
					and(
						eq(quizAttemptMedia.attemptId, ids.attemptId),
						eq(quizAttemptMedia.orgId, ctx.orgId),
					),
				)
				.returning({ mediaKey: quizAttemptMedia.mediaKey }),
			db
				.delete(quizAttempt)
				.where(
					and(
						eq(quizAttempt.id, ids.attemptId),
						eq(quizAttempt.orgId, ctx.orgId),
					),
				)
				.returning({
					mediaKey: quizAttempt.mediaKey,
					feedbackAudioKey: quizAttempt.feedbackAudioKey,
				}),
			db
				.delete(assignmentTestPart)
				.where(eq(assignmentTestPart.id, ids.partId)),
			db
				.delete(assignmentTest)
				.where(
					and(
						eq(assignmentTest.id, ids.testId),
						eq(assignmentTest.orgId, ctx.orgId),
					),
				),
			db
				.delete(assignmentPrompt)
				.where(
					and(
						eq(assignmentPrompt.id, ids.promptId),
						eq(assignmentPrompt.orgId, ctx.orgId),
					),
				),
			db
				.delete(student)
				.where(
					and(eq(student.id, ids.studentId), eq(student.orgId, ctx.orgId)),
				),
		]);

		const [, deletedDraftsRaw, , deletedAttemptMediaRaw, deletedAttemptsRaw] =
			batchResults;
		const deletedDrafts =
			(deletedDraftsRaw as Array<{ audioKey: string | null }> | undefined) ??
			[];
		const deletedAttemptMedia =
			(deletedAttemptMediaRaw as Array<{ mediaKey: string }> | undefined) ?? [];
		const deletedAttempts =
			(deletedAttemptsRaw as
				| Array<{
						mediaKey: string | null;
						feedbackAudioKey: string | null;
				  }>
				| undefined) ?? [];
		const keysToDelete = Array.from(
			new Set(
				[
					...deletedDrafts.map((r) => r.audioKey),
					...deletedAttemptMedia.map((r) => r.mediaKey),
					...deletedAttempts.flatMap((r) => [r.mediaKey, r.feedbackAudioKey]),
				].filter((k): k is string => typeof k === "string" && k.length > 0),
			),
		);
		if (store && keysToDelete.length > 0) {
			inBackground("cleanup demo-sample delete feedback audio", () =>
				Promise.allSettled(keysToDelete.map((key) => store.delete(key))),
			);
		}

		return c.json({ ok: true });
	});

	async function loadAutoGradableAttempt(
		db: Db,
		attemptId: string,
		orgId: string,
		options?: { includeRefs?: boolean },
	): Promise<
		{ error: 404 | 409 | 400 } | { submission: TeacherAutoSubmission }
	> {
		const [base] = await db
			.select({
				id: quizAttempt.id,
				status: quizAttempt.status,
				mode: quizAttempt.mode,
				testId: quizAttempt.testId,
				assignmentId: quizAttempt.assignmentId,
				questionsSnapshot: quizAttempt.questionsSnapshot,
				optionBankSnapshot: quizAttempt.optionBankSnapshot,
				answers: quizAttempt.answers,
				startedAt: quizAttempt.startedAt,
				submittedAt: quizAttempt.submittedAt,
				studentId: student.id,
				studentName: student.name,
			})
			.from(quizAttempt)
			.innerJoin(
				student,
				and(eq(student.id, quizAttempt.studentId), eq(student.orgId, orgId)),
			)
			.where(and(eq(quizAttempt.id, attemptId), eq(quizAttempt.orgId, orgId)));
		if (!base) return { error: 404 };
		if (base.status !== "submitted") return { error: 409 };

		const practice = base.mode === "practice";
		let skill = "";
		let part = "";
		let classId = "";
		let classAssignmentId = "";
		let className = "";
		let classType: string | null = null;
		let title = "";
		let due = "";
		let promptType = "";
		let band = "";
		let level = "";
		let intro = "";
		let prompt = "";
		let passage = "";
		let cueTopic = "";
		let cuePoints = "";
		let audioName = "";
		let hasAudio = false;
		let imageUrl = "";
		let optionBank: string[] = [];
		let note = "";
		let transcript = "";
		let groups: ReturnType<typeof parseStudentQuizGroups> = [];
		let partSources: ExplanationPartSource[] = [];
		let practiceParts: PracticePartSnapshotSource[] = [];
		let practiceTestId = "";

		if (practice) {
			const [testRow] = await db
				.select({
					id: assignmentTest.id,
					title: assignmentTest.title,
					skill: assignmentTest.skill,
				})
				.from(assignmentTest)
				.where(
					and(
						eq(assignmentTest.id, base.testId ?? ""),
						eq(assignmentTest.orgId, orgId),
					),
				)
				.limit(1);
			if (!testRow || !isAutoGradableSkill(testRow.skill)) {
				return { error: 400 };
			}
			const partRows = await db
				.select({
					part: assignmentTestPart.part,
					promptId: assignmentPrompt.id,
					libraryRef: assignmentPrompt.libraryRef,
					promptTitle: assignmentPrompt.title,
					type: assignmentPrompt.type,
					band: assignmentPrompt.band,
					level: assignmentPrompt.level,
					intro: assignmentPrompt.intro,
					prompt: assignmentPrompt.prompt,
					passage: assignmentPrompt.passage,
					cueTopic: assignmentPrompt.cueTopic,
					cuePoints: assignmentPrompt.cuePoints,
					audioName: assignmentPrompt.audioName,
					audioUrl: assignmentPrompt.audioUrl,
					audioKey: assignmentPrompt.audioKey,
					imageUrl: assignmentPrompt.imageUrl,
					optionBank: assignmentPrompt.optionBank,
					note: assignmentPrompt.note,
					transcript: assignmentPrompt.transcript,
					groups: assignmentPrompt.groups,
					questions: assignmentPrompt.questions,
				})
				.from(assignmentTestPart)
				.innerJoin(
					assignmentPrompt,
					and(
						eq(assignmentPrompt.id, assignmentTestPart.promptId),
						eq(assignmentPrompt.orgId, orgId),
					),
				)
				.where(eq(assignmentTestPart.testId, testRow.id))
				.orderBy(asc(assignmentTestPart.position));
			const header = partRows[0];
			skill = testRow.skill;
			part = header?.part ?? "";
			className = "Luyện tập";
			title = testRow.title;
			promptType = header?.type ?? "";
			band = header?.band ?? "7.0";
			level = header?.level ?? "";
			intro = header?.intro ?? "";
			prompt = header?.prompt ?? "";
			passage = header?.passage ?? "";
			cueTopic = header?.cueTopic ?? "";
			cuePoints = header?.cuePoints ?? "";
			audioName = header?.audioName ?? "";
			hasAudio = Boolean(header?.audioUrl || header?.audioKey);
			imageUrl = header?.imageUrl ?? "";
			optionBank = header ? parseQuizOptionBank(header.optionBank) : [];
			note = header?.note ?? "";
			transcript = header?.transcript ?? "";
			practiceTestId = testRow.id;
			practiceParts = partRows.map((row) => ({
				part: row.part,
				prompt: {
					id: row.promptId,
					type: row.type,
					optionBank: row.optionBank,
					groups: row.groups,
					questions: row.questions,
				},
			}));
			groups = [];
			partSources = partRows.map((row) => ({
				promptId: row.promptId,
				libraryRef: row.libraryRef,
				skill: testRow.skill,
				part: row.part,
				type: row.type,
				title: row.promptTitle,
				intro: row.intro,
				passage: row.passage,
				transcript: row.transcript,
				optionBank: parseQuizOptionBank(row.optionBank),
				groups: parseStudentQuizGroups(row.groups),
				questions: parseQuizQuestions(row.questions, row.promptId),
			}));
		} else {
			const [header] = await db
				.select({
					caId: classAssignment.id,
					classId: classAssignment.classId,
					title: classAssignment.title,
					due: classAssignment.due,
					className: classTable.name,
					classType: classTable.type,
					promptId: assignmentPrompt.id,
					libraryRef: assignmentPrompt.libraryRef,
					promptTitle: assignmentPrompt.title,
					skill: assignmentPrompt.skill,
					part: assignmentPrompt.part,
					type: assignmentPrompt.type,
					band: assignmentPrompt.band,
					level: assignmentPrompt.level,
					intro: assignmentPrompt.intro,
					prompt: assignmentPrompt.prompt,
					passage: assignmentPrompt.passage,
					cueTopic: assignmentPrompt.cueTopic,
					cuePoints: assignmentPrompt.cuePoints,
					audioName: assignmentPrompt.audioName,
					audioUrl: assignmentPrompt.audioUrl,
					audioKey: assignmentPrompt.audioKey,
					imageUrl: assignmentPrompt.imageUrl,
					optionBank: assignmentPrompt.optionBank,
					note: assignmentPrompt.note,
					transcript: assignmentPrompt.transcript,
					groups: assignmentPrompt.groups,
					questions: assignmentPrompt.questions,
					writingPart: assignmentPrompt.writingPart,
				})
				.from(classAssignment)
				.innerJoin(
					assignmentPrompt,
					and(
						eq(assignmentPrompt.id, classAssignment.promptId),
						eq(assignmentPrompt.orgId, orgId),
					),
				)
				.innerJoin(
					classTable,
					and(
						eq(classTable.id, classAssignment.classId),
						eq(classTable.orgId, orgId),
					),
				)
				.where(
					and(
						eq(classAssignment.id, base.assignmentId ?? ""),
						eq(classAssignment.orgId, orgId),
					),
				)
				.limit(1);
			if (
				!header ||
				essayTaskOf(header) !== null ||
				!isAutoGradableSkill(header.skill)
			) {
				return { error: 400 };
			}
			skill = header.skill;
			part = header.part ?? "";
			classId = header.classId;
			classAssignmentId = header.caId;
			className = header.className;
			classType = header.classType ?? null;
			title = header.title;
			due = header.due;
			promptType = header.type ?? "";
			band = header.band ?? "7.0";
			level = header.level ?? "";
			intro = header.intro ?? "";
			prompt = header.prompt ?? "";
			passage = header.passage ?? "";
			cueTopic = header.cueTopic ?? "";
			cuePoints = header.cuePoints ?? "";
			audioName = header.audioName ?? "";
			hasAudio = Boolean(header.audioUrl || header.audioKey);
			imageUrl = header.imageUrl ?? "";
			optionBank = parseQuizOptionBank(header.optionBank);
			note = header.note ?? "";
			transcript = header.transcript ?? "";
			groups = parseStudentQuizGroups(header.groups);
			partSources = [
				{
					promptId: header.promptId,
					libraryRef: header.libraryRef,
					skill: header.skill,
					part: header.part,
					type: header.type,
					title: header.promptTitle,
					intro: header.intro,
					passage: header.passage,
					transcript: header.transcript,
					optionBank,
					groups,
					questions: parseQuizQuestions(header.questions, header.promptId),
				},
			];
		}

		if (!isAutoGradableSkill(skill)) return { error: 400 };
		const snapshotQuestions = parseQuizQuestions(
			base.questionsSnapshot,
			base.id,
		);
		const { questions: reviewQuestions, explanationStatus } =
			await resolveAttemptExplanations(
				{
					getDb: deps.getDb,
					getQuizExplanationGenerator: deps.getQuizExplanationGenerator,
					runInBackground: deps.runInBackground,
					retryCooldownMs: deps.quizExplanationRetryCooldownMs,
				},
				{
					parts: partSources,
					snapshotQuestions,
					triggerIfMissing: true,
				},
			);
		const rawLiveGroups = practice
			? resolvePracticeLiveGroups(
					practiceParts,
					parseQuizOptionBank,
					parseQuizQuestions,
					practiceTestId,
					{
						skill,
						hasClassify: hasClassifyQuestion(snapshotQuestions),
					},
				)
			: groups;
		const alignedLiveGroups =
			!base.optionBankSnapshot &&
			rawLiveGroups.length > 0 &&
			!hasContiguousGroupCoverage(rawLiveGroups, snapshotQuestions.length)
				? []
				: rawLiveGroups;
		const resolvedBanks = applyOptionBankSnapshot(
			optionBank,
			alignedLiveGroups,
			base.optionBankSnapshot,
		);
		optionBank = resolvedBanks.optionBank;
		groups = resolvedBanks.groups;
		const answers = parseQuizAnswers(base.answers);
		const evaluated = buildQuizReviewEvaluation({
			questions: reviewQuestions,
			answers,
			promptType,
			isPractice: practice,
			includeRefs: options?.includeRefs,
			resolveOptionBankForQuestion: createOptionBankResolver(resolvedBanks),
		});

		const payload = teacherAutoSubmissionSchema.parse({
			kind: "auto",
			attemptId: base.id,
			classAssignmentId,
			classId,
			className,
			title,
			due,
			student: { id: base.studentId, name: base.studentName },
			skill,
			part,
			startedAt: base.startedAt.toISOString(),
			submittedAt: base.submittedAt ? base.submittedAt.toISOString() : "",
			...(practice ? { practice: true as const } : {}),
			correctCount: evaluated.grade.correctCount,
			wrongCount: evaluated.grade.wrongCount,
			skippedCount: evaluated.grade.skippedCount,
			totalCount: evaluated.grade.totalCount,
			items: evaluated.items,
			detail: {
				skill,
				type: promptType,
				band,
				...(level ? { level } : {}),
				intro,
				prompt,
				passage,
				cueTopic,
				cuePoints,
				audioName,
				...(hasAudio ? { hasAudio: true } : {}),
				imageUrl,
				optionBank,
				note,
			},
			...(groups.length > 0 ? { groups } : {}),
			...(transcript ? { transcript } : {}),
			questions: evaluated.questions,
			...(explanationStatus ? { explanationStatus } : {}),
			...(classType === "communication"
				? { classType: "communication" as const }
				: {}),
		});
		return { submission: payload };
	}

	routes.get("/:attemptId", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const db = deps.getDb();
		const attemptId = c.req.param("attemptId");
		// Sweep trước khi trả — badge draft không hiện trạng `ai_processing` ma.
		await releaseStaleGradings(db, ctx.orgId);
		const loaded = await loadGradableAttempt(db, attemptId, ctx.orgId);
		if ("error" in loaded) {
			if (loaded.error === 400 && c.req.query("v") === "2") {
				const autoLoaded = await loadAutoGradableAttempt(
					db,
					attemptId,
					ctx.orgId,
					{ includeRefs: c.req.query("includeRefs") === "1" },
				);
				if ("error" in autoLoaded) return errorResponse(c, autoLoaded.error);
				return c.json(autoLoaded.submission);
			}
			return errorResponse(c, loaded.error);
		}
		const mediaRows =
			loaded.skill === "speaking"
				? await loadAttemptMediaList(db, ctx.orgId, loaded.row)
				: [];
		const includeMediaItems = shouldSerializeMediaItems(
			loaded.skill,
			c.req.query("mediaV"),
			mediaRows.length,
		);
		const [annotations, aiDraft, audioDraft, speakingAnalysis] =
			await Promise.all([
				loaded.skill === "writing"
					? loadEssayAnnotations(db, loaded.row.id, ctx.orgId)
					: Promise.resolve([]),
				loadAiDraft(db, loaded.row.id, ctx.orgId),
				loadFeedbackAudioDraft(db, loaded.row.id, ctx.orgId),
				loaded.skill === "speaking"
					? resolveSpeakingAnalysisForGrading(
							{
								getDb: deps.getDb,
								getMediaStore: deps.getMediaStore,
								getSpeakingTranscriptAnalyzer:
									deps.getSpeakingTranscriptAnalyzer,
								speakingAnalysisRateLimiter,
								speakingAnalysisRetryCooldownMs:
									deps.speakingAnalysisRetryCooldownMs,
								runInBackground: deps.runInBackground,
								now: deps.now,
							},
							{
								id: loaded.row.id,
								mediaKey: loaded.row.mediaKey,
								mediaType: loaded.row.mediaType,
								gradedAt: loaded.row.gradedAt,
								mediaItems: mediaRows,
							},
							ctx.orgId,
							{ autoTrigger: c.req.query("autoAnalyze") !== "0" },
						)
					: Promise.resolve(undefined),
			]);
		if (
			speakingAnalysis &&
			(speakingAnalysis.status === "processing" ||
				speakingAnalysis.status === "transcribed")
		) {
			c.header("Cache-Control", "no-store");
		}
		return c.json({
			...toSubmission(loaded.row, loaded.skill, annotations, {
				rows: mediaRows,
				includeMediaItems,
			}),
			aiDraft,
			...(loaded.row.gradedAt === null && audioDraft !== null
				? { feedbackAudioDraft: toFeedbackAudioDraftView(audioDraft) }
				: {}),
			...(loaded.skill === "speaking" ? { speakingAnalysis } : {}),
		});
	});

	/**
	 * POST /api/grading/:attemptId/speaking-analysis — khởi chạy / phân tích lại
	 * transcript & gợi ý Speaking (quyền `canReviewGrade`, khoá `409` nếu đã chốt điểm).
	 */
	routes.post("/:attemptId/speaking-analysis", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canReviewGrade(ctx.role)) {
			return c.json(
				{ error: "grade review forbidden", code: "GRADE_REVIEW_FORBIDDEN" },
				403,
			);
		}
		const body = await parseJsonBody(c, speakingAnalysisTriggerInputSchema);
		if (!body.ok) return body.response;
		const loaded = await loadGradableAttempt(
			deps.getDb(),
			c.req.param("attemptId"),
			ctx.orgId,
		);
		if ("error" in loaded) return errorResponse(c, loaded.error);
		if (loaded.skill !== "speaking") {
			return c.json(
				{ error: "skill not speaking", code: "SKILL_NOT_SPEAKING" },
				400,
			);
		}

		const mediaRows = await loadAttemptMediaList(
			deps.getDb(),
			ctx.orgId,
			loaded.row,
		);
		const result = await retriggerSpeakingAnalysis(
			{
				getDb: deps.getDb,
				getMediaStore: deps.getMediaStore,
				getSpeakingTranscriptAnalyzer: deps.getSpeakingTranscriptAnalyzer,
				speakingAnalysisRateLimiter,
				speakingAnalysisRetryCooldownMs: deps.speakingAnalysisRetryCooldownMs,
				runInBackground: deps.runInBackground,
				now: deps.now,
			},
			{
				id: loaded.row.id,
				mediaKey: loaded.row.mediaKey,
				gradedAt: loaded.row.gradedAt,
				gradeScores: loaded.row.gradeScores,
				mediaItems: mediaRows,
			},
			ctx.orgId,
			ctx.userId,
			body.data.mode,
		);

		if (!result.ok) {
			if (result.status === 429 && result.retryAfterSeconds !== undefined) {
				c.header("Retry-After", String(result.retryAfterSeconds));
				return c.json(
					{
						error: result.error,
						code: result.code,
						retryAfterSeconds: result.retryAfterSeconds,
					},
					429,
				);
			}
			return c.json({ error: result.error, code: result.code }, result.status);
		}

		c.header("Cache-Control", "no-store");
		return c.json(result.view, 202);
	});

	/**
	 * PATCH /api/grading/:attemptId/speaking-analysis — lưu chỉnh sửa/thêm/xoá
	 * lỗi ngữ pháp và gợi ý mở rộng ý Speaking (tuyệt đối không đụng `ai_grading_draft`).
	 */
	routes.patch("/:attemptId/speaking-analysis", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canReviewGrade(ctx.role)) {
			return c.json(
				{ error: "grade review forbidden", code: "GRADE_REVIEW_FORBIDDEN" },
				403,
			);
		}
		const body = await parseJsonBody(c, speakingAnalysisPatchInputSchema);
		if (!body.ok) return body.response;
		const loaded = await loadGradableAttempt(
			deps.getDb(),
			c.req.param("attemptId"),
			ctx.orgId,
		);
		if ("error" in loaded) return errorResponse(c, loaded.error);
		if (loaded.skill !== "speaking") {
			return c.json(
				{ error: "skill not speaking", code: "SKILL_NOT_SPEAKING" },
				400,
			);
		}
		if (loaded.row.gradedAt !== null && loaded.row.gradeScores !== null) {
			return c.json(
				{
					error: "speaking analysis locked after publish",
					code: SPEAKING_ANALYSIS_ERROR_CODES.LOCKED,
				},
				409,
			);
		}

		const result = await patchSpeakingAnalysis(
			{
				getDb: deps.getDb,
				now: deps.now,
			},
			{
				id: loaded.row.id,
				gradedAt: loaded.row.gradedAt,
				gradeScores: loaded.row.gradeScores,
			},
			ctx.orgId,
			body.data,
		);

		if (!result.ok) {
			return c.json({ error: result.error, code: result.code }, result.status);
		}
		return c.json(result.view);
	});

	/**
	 * GET /api/grading/:attemptId/audio — phát file nghe Listening khi giáo viên
	 * xem lại bài làm tự chấm (#978), hỗ trợ cả assignment lẫn practice.
	 */
	routes.get("/:attemptId/audio", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const db = deps.getDb();
		const [base] = await db
			.select({
				id: quizAttempt.id,
				status: quizAttempt.status,
				mode: quizAttempt.mode,
				testId: quizAttempt.testId,
				assignmentId: quizAttempt.assignmentId,
			})
			.from(quizAttempt)
			.where(
				and(
					eq(quizAttempt.id, c.req.param("attemptId")),
					eq(quizAttempt.orgId, ctx.orgId),
				),
			)
			.limit(1);
		if (!base) return errorResponse(c, 404);
		if (base.status !== "submitted") return errorResponse(c, 409);

		const [row] =
			base.mode === "practice"
				? await db
						.select({
							audioUrl: assignmentPrompt.audioUrl,
							audioKey: assignmentPrompt.audioKey,
							audioName: assignmentPrompt.audioName,
						})
						.from(assignmentTest)
						.innerJoin(
							assignmentTestPart,
							eq(assignmentTestPart.testId, assignmentTest.id),
						)
						.innerJoin(
							assignmentPrompt,
							and(
								eq(assignmentPrompt.id, assignmentTestPart.promptId),
								eq(assignmentPrompt.orgId, ctx.orgId),
							),
						)
						.where(
							and(
								eq(assignmentTest.id, base.testId ?? ""),
								eq(assignmentTest.orgId, ctx.orgId),
							),
						)
						.orderBy(asc(assignmentTestPart.position))
						.limit(1)
				: await db
						.select({
							audioUrl: assignmentPrompt.audioUrl,
							audioKey: assignmentPrompt.audioKey,
							audioName: assignmentPrompt.audioName,
						})
						.from(classAssignment)
						.innerJoin(
							assignmentPrompt,
							and(
								eq(assignmentPrompt.id, classAssignment.promptId),
								eq(assignmentPrompt.orgId, ctx.orgId),
							),
						)
						.where(
							and(
								eq(classAssignment.id, base.assignmentId ?? ""),
								eq(classAssignment.orgId, ctx.orgId),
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
			cacheControl: "private, no-cache",
			vary: "Cookie",
			getLibraryAudioStore: deps.getLibraryAudioStore,
			fetchExternalAudio: deps.fetchExternalAudio,
		});
	});

	/**
	 * GET /api/grading/:attemptId/media — phát lại file bài nói đầu tiên cho giáo viên
	 * chấm (hỗ trợ `Range` 206/416). Header dựng từ cùng helper với route học viên;
	 * CORP `same-site` được set ở app.ts (secureHeaders global ghi đè header của handler).
	 */
	routes.get("/:attemptId/media", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json({ error: "media storage unavailable" }, 503);
		}
		const db = deps.getDb();
		const loaded = await loadGradableAttempt(
			db,
			c.req.param("attemptId"),
			ctx.orgId,
		);
		if ("error" in loaded) return errorResponse(c, loaded.error);
		if (loaded.skill !== "speaking") {
			return c.json({ error: "media not found" }, 404);
		}
		const mediaRows = await loadAttemptMediaList(db, ctx.orgId, loaded.row);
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
			vary: "Cookie",
		});
	});

	/**
	 * GET /api/grading/:attemptId/media/:mediaId — phát lại từng file bài nói
	 * cho giáo viên chấm (hỗ trợ HTTP `Range` 206/416).
	 */
	routes.get("/:attemptId/media/:mediaId", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json({ error: "media storage unavailable" }, 503);
		}
		const db = deps.getDb();
		const loaded = await loadGradableAttempt(
			db,
			c.req.param("attemptId"),
			ctx.orgId,
		);
		if ("error" in loaded) return errorResponse(c, loaded.error);
		if (loaded.skill !== "speaking") {
			return c.json({ error: "media not found" }, 404);
		}
		const mediaRows = await loadAttemptMediaList(db, ctx.orgId, loaded.row);
		const target = mediaRows.find((row) => row.id === c.req.param("mediaId"));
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
			vary: "Cookie",
		});
	});

	/**
	 * GET /api/grading/:attemptId/feedback-audio — phát lại bản ghi âm nhận xét
	 * giáo viên (`?source=effective|draft|published`, hỗ trợ HTTP Range `206`).
	 */
	routes.get("/:attemptId/feedback-audio", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json(
				{
					error: "media storage unavailable",
					code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.MEDIA_STORAGE_UNAVAILABLE,
				},
				503,
			);
		}
		const db = deps.getDb();
		const loaded = await loadGradableAttempt(
			db,
			c.req.param("attemptId"),
			ctx.orgId,
		);
		if ("error" in loaded) return errorResponse(c, loaded.error);

		const sourceParam = c.req.query("source");
		const source =
			sourceParam === "draft" || sourceParam === "published"
				? sourceParam
				: "effective";
		const isPublished =
			loaded.row.gradedAt !== null && loaded.row.gradeScores !== null;
		const stagingRow =
			source === "published"
				? null
				: await loadFeedbackAudioDraft(db, loaded.row.id, ctx.orgId);

		let key: string | null = null;
		let mediaType: string | null = null;
		let totalSize: number | null = null;
		if (source === "draft") {
			if (stagingRow?.action === "replace" && stagingRow.audioKey) {
				key = stagingRow.audioKey;
				mediaType = stagingRow.audioType;
				totalSize = stagingRow.audioSize;
			}
		} else if (source === "published") {
			if (loaded.row.feedbackAudioKey) {
				key = loaded.row.feedbackAudioKey;
				mediaType = loaded.row.feedbackAudioType;
				totalSize = loaded.row.feedbackAudioSize;
			}
		} else if (!isPublished) {
			if (stagingRow?.action === "replace" && stagingRow.audioKey) {
				key = stagingRow.audioKey;
				mediaType = stagingRow.audioType;
				totalSize = stagingRow.audioSize;
			}
		} else if (stagingRow) {
			if (stagingRow.action === "replace" && stagingRow.audioKey) {
				key = stagingRow.audioKey;
				mediaType = stagingRow.audioType;
				totalSize = stagingRow.audioSize;
			}
		} else if (loaded.row.feedbackAudioKey) {
			key = loaded.row.feedbackAudioKey;
			mediaType = loaded.row.feedbackAudioType;
			totalSize = loaded.row.feedbackAudioSize;
		}

		if (!key) {
			return c.json({ error: "feedback audio not found" }, 404);
		}
		return servePrivateAudioObject({
			store,
			key,
			mediaType,
			mediaName: feedbackAudioDownloadFilename(mediaType ?? ""),
			totalSize,
			rangeHeader: c.req.header("Range"),
			vary: "Cookie",
		});
	});

	/**
	 * PUT /api/grading/:attemptId/feedback-audio — tải bản ghi âm nhận xét lên
	 * vùng staging (`grading_feedback_audio_draft`), tách biệt khỏi `ai_grading_draft`
	 * và tuyệt đối cô lập khỏi cổng học viên (`BR-AUDIO-01`).
	 */
	routes.put("/:attemptId/feedback-audio", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json(
				{
					error: "media storage unavailable",
					code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.MEDIA_STORAGE_UNAVAILABLE,
				},
				503,
			);
		}

		const abortIncomingBody = async () => {
			await c.req.raw.body?.cancel().catch(() => undefined);
		};

		const lengthHeader = c.req.header("Content-Length");
		const size =
			lengthHeader !== undefined && /^\d+$/.test(lengthHeader)
				? Number(lengthHeader)
				: Number.NaN;
		if (!Number.isSafeInteger(size)) {
			await abortIncomingBody();
			return c.json({ error: "length required" }, 411);
		}
		if (size === 0) {
			await abortIncomingBody();
			return c.json({ error: "empty audio" }, 400);
		}
		if (size > GRADING_FEEDBACK_AUDIO_MAX_BYTES) {
			await abortIncomingBody();
			return c.json(
				{
					error: "audio too large",
					code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.AUDIO_TOO_LARGE,
				},
				413,
			);
		}

		const contentType = normalizeFeedbackAudioMime(
			c.req.header("Content-Type") ?? "",
		);
		if (!contentType) {
			await abortIncomingBody();
			return c.json(
				{
					error: "unsupported audio type",
					code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.UNSUPPORTED_AUDIO_TYPE,
				},
				415,
			);
		}

		let durationSec: number | null = null;
		const rawDuration = c.req.header("X-Audio-Duration");
		if (rawDuration !== undefined) {
			const trimmedDuration = rawDuration.trim();
			if (!/^\d+$/.test(trimmedDuration)) {
				await abortIncomingBody();
				return c.json(
					{
						error: "invalid audio duration",
						code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.INVALID_AUDIO_DURATION,
					},
					400,
				);
			}
			const parsedDuration = Number(trimmedDuration);
			if (
				!Number.isSafeInteger(parsedDuration) ||
				parsedDuration < GRADING_FEEDBACK_AUDIO_MIN_DURATION_SEC
			) {
				await abortIncomingBody();
				return c.json(
					{
						error: "audio too short",
						code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.AUDIO_TOO_SHORT,
					},
					400,
				);
			}
			if (parsedDuration > GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC) {
				await abortIncomingBody();
				return c.json(
					{
						error: "audio too long",
						code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.AUDIO_TOO_LONG,
					},
					400,
				);
			}
			durationSec = parsedDuration;
		}

		const db = deps.getDb();
		const loaded = await loadGradableAttempt(
			db,
			c.req.param("attemptId"),
			ctx.orgId,
		);
		if ("error" in loaded) {
			await abortIncomingBody();
			return errorResponse(c, loaded.error);
		}

		const isPublished =
			loaded.row.gradedAt !== null && loaded.row.gradeScores !== null;
		if (!isPublished && !canReviewGrade(ctx.role)) {
			await abortIncomingBody();
			return c.json(
				{ error: "grade review forbidden", code: "GRADE_REVIEW_FORBIDDEN" },
				403,
			);
		}
		if (isPublished && !canPublishGrade(ctx.role)) {
			await abortIncomingBody();
			return c.json(
				{ error: "grade publish forbidden", code: "GRADE_PUBLISH_FORBIDDEN" },
				403,
			);
		}

		const body = c.req.raw.body;
		if (!body) {
			return c.json({ error: "empty audio" }, 400);
		}

		const oldStaging = await loadFeedbackAudioDraft(
			db,
			loaded.row.id,
			ctx.orgId,
		);
		const peeked = await peekStream(
			body,
			Math.min(QUIZ_MEDIA_MAGIC_PEEK_BYTES, size + 1),
		);
		if (
			(peeked.ended && peeked.readBytes !== size) ||
			peeked.readBytes > size
		) {
			await peeked.abort("size mismatch");
			return c.json(
				{
					error: "size mismatch",
					code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.SIZE_MISMATCH,
				},
				400,
			);
		}
		if (!matchesLibraryAudioMagic(contentType, peeked.head, size)) {
			await peeked.abort("unsupported audio type");
			return c.json(
				{
					error: "unsupported audio type",
					code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.UNSUPPORTED_AUDIO_TYPE,
				},
				415,
			);
		}

		const ext = extensionForFeedbackAudioMime(contentType);
		const newKey = `grading-feedback-audio/${ctx.orgId}/${loaded.row.id}/${crypto.randomUUID()}.${ext}`;
		const discardNew = () =>
			inBackground("discard grading feedback audio object", () =>
				store.delete(newKey),
			);
		try {
			await store.put(newKey, peeked.stream, { contentType, size });
		} catch (error) {
			discardNew();
			if (error instanceof MediaSizeMismatchError) {
				return c.json(
					{
						error: "size mismatch",
						code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.SIZE_MISMATCH,
					},
					400,
				);
			}
			throw error;
		}

		const now = deps.now?.() ?? new Date();
		const publishedGuardSql = isPublished
			? sql`EXISTS (SELECT 1 FROM ${quizAttempt} qa WHERE qa.id = ${loaded.row.id} AND qa.org_id = ${ctx.orgId} AND qa.status = 'submitted' AND qa.graded_at IS NOT NULL)`
			: sql`EXISTS (SELECT 1 FROM ${quizAttempt} qa WHERE qa.id = ${loaded.row.id} AND qa.org_id = ${ctx.orgId} AND qa.status = 'submitted' AND qa.graded_at IS NULL)`;

		let savedRow: typeof gradingFeedbackAudioDraft.$inferSelect | undefined;
		try {
			if (!oldStaging) {
				const [insertedRows, rolledBackRows] = await db.batch([
					db
						.insert(gradingFeedbackAudioDraft)
						.values({
							attemptId: loaded.row.id,
							orgId: ctx.orgId,
							action: "replace",
							audioKey: newKey,
							audioType: contentType,
							audioSize: size,
							durationSec,
							uploadedAt: now,
							version: 1,
							updatedAt: now,
							updatedBy: ctx.userId,
						})
						.onConflictDoNothing()
						.returning(),
					db
						.delete(gradingFeedbackAudioDraft)
						.where(
							and(
								eq(gradingFeedbackAudioDraft.attemptId, loaded.row.id),
								eq(gradingFeedbackAudioDraft.orgId, ctx.orgId),
								eq(gradingFeedbackAudioDraft.audioKey, newKey),
								sql`NOT ${publishedGuardSql}`,
							),
						)
						.returning({ attemptId: gradingFeedbackAudioDraft.attemptId }),
				]);
				if (insertedRows.length === 1 && rolledBackRows.length === 0) {
					savedRow = insertedRows[0];
				}
			} else {
				const updatedRows = await db
					.update(gradingFeedbackAudioDraft)
					.set({
						action: "replace",
						audioKey: newKey,
						audioType: contentType,
						audioSize: size,
						durationSec,
						uploadedAt: now,
						version: oldStaging.version + 1,
						updatedAt: now,
						updatedBy: ctx.userId,
					})
					.where(
						and(
							eq(gradingFeedbackAudioDraft.attemptId, loaded.row.id),
							eq(gradingFeedbackAudioDraft.orgId, ctx.orgId),
							eq(gradingFeedbackAudioDraft.version, oldStaging.version),
							publishedGuardSql,
						),
					)
					.returning();
				if (updatedRows.length === 1) {
					savedRow = updatedRows[0];
				}
			}
		} catch (error) {
			discardNew();
			throw error;
		}

		if (!savedRow) {
			discardNew();
			const [rereadAttempt] = await db
				.select({ gradedAt: quizAttempt.gradedAt })
				.from(quizAttempt)
				.where(
					and(
						eq(quizAttempt.id, loaded.row.id),
						eq(quizAttempt.orgId, ctx.orgId),
					),
				)
				.limit(1);
			if (!isPublished && rereadAttempt?.gradedAt !== null) {
				if (!canPublishGrade(ctx.role)) {
					return c.json(
						{
							error: "grade publish forbidden",
							code: "GRADE_PUBLISH_FORBIDDEN",
						},
						403,
					);
				}
				return c.json(
					{
						error: "attempt already published",
						code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.FEEDBACK_AUDIO_LOCKED_PUBLISHED,
					},
					409,
				);
			}
			return c.json(
				{
					error: "feedback audio conflict",
					code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.FEEDBACK_AUDIO_CONFLICT,
				},
				409,
			);
		}

		if (oldStaging?.audioKey && oldStaging.audioKey !== newKey) {
			const oldKey = oldStaging.audioKey;
			inBackground("delete replaced feedback audio draft", () =>
				store.delete(oldKey),
			);
		}
		return c.json({ draft: toFeedbackAudioDraftView(savedRow) });
	});

	/**
	 * DELETE /api/grading/:attemptId/feedback-audio — xoá bản ghi staging hoặc
	 * đánh dấu gỡ (`action = 'delete'`) khi bài đã công bố (`?scope=effective|draft`).
	 */
	routes.delete("/:attemptId/feedback-audio", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const db = deps.getDb();
		const loaded = await loadGradableAttempt(
			db,
			c.req.param("attemptId"),
			ctx.orgId,
		);
		if ("error" in loaded) return errorResponse(c, loaded.error);

		const isPublished =
			loaded.row.gradedAt !== null && loaded.row.gradeScores !== null;
		if (!isPublished && !canReviewGrade(ctx.role)) {
			return c.json(
				{ error: "grade review forbidden", code: "GRADE_REVIEW_FORBIDDEN" },
				403,
			);
		}
		if (isPublished && !canPublishGrade(ctx.role)) {
			return c.json(
				{ error: "grade publish forbidden", code: "GRADE_PUBLISH_FORBIDDEN" },
				403,
			);
		}

		const scope = c.req.query("scope") === "draft" ? "draft" : "effective";
		const store = deps.getMediaStore?.();
		const oldStaging = await loadFeedbackAudioDraft(
			db,
			loaded.row.id,
			ctx.orgId,
		);
		const publishedGuardSql = isPublished
			? sql`EXISTS (SELECT 1 FROM ${quizAttempt} qa WHERE qa.id = ${loaded.row.id} AND qa.org_id = ${ctx.orgId} AND qa.status = 'submitted' AND qa.graded_at IS NOT NULL)`
			: sql`EXISTS (SELECT 1 FROM ${quizAttempt} qa WHERE qa.id = ${loaded.row.id} AND qa.org_id = ${ctx.orgId} AND qa.status = 'submitted' AND qa.graded_at IS NULL)`;

		if (
			!isPublished ||
			scope === "draft" ||
			loaded.row.feedbackAudioKey === null
		) {
			if (!oldStaging) {
				return c.json({ draft: null });
			}
			const deletedRows = await db
				.delete(gradingFeedbackAudioDraft)
				.where(
					and(
						eq(gradingFeedbackAudioDraft.attemptId, loaded.row.id),
						eq(gradingFeedbackAudioDraft.orgId, ctx.orgId),
						eq(gradingFeedbackAudioDraft.version, oldStaging.version),
						publishedGuardSql,
					),
				)
				.returning({ audioKey: gradingFeedbackAudioDraft.audioKey });
			if (deletedRows.length === 0) {
				const [rereadAttempt] = await db
					.select({ gradedAt: quizAttempt.gradedAt })
					.from(quizAttempt)
					.where(
						and(
							eq(quizAttempt.id, loaded.row.id),
							eq(quizAttempt.orgId, ctx.orgId),
						),
					)
					.limit(1);
				if (!isPublished && rereadAttempt?.gradedAt !== null) {
					if (!canPublishGrade(ctx.role)) {
						return c.json(
							{
								error: "grade publish forbidden",
								code: "GRADE_PUBLISH_FORBIDDEN",
							},
							403,
						);
					}
					return c.json(
						{
							error: "attempt already published",
							code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.FEEDBACK_AUDIO_LOCKED_PUBLISHED,
						},
						409,
					);
				}
				const rereadDraft = await loadFeedbackAudioDraft(
					db,
					loaded.row.id,
					ctx.orgId,
				);
				if (!rereadDraft) {
					return c.json({ draft: null });
				}
				return c.json(
					{
						error: "feedback audio conflict",
						code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.FEEDBACK_AUDIO_CONFLICT,
					},
					409,
				);
			}
			const removedKey = deletedRows[0]?.audioKey;
			if (store && removedKey) {
				inBackground("delete removed feedback audio draft", () =>
					store.delete(removedKey),
				);
			}
			return c.json({ draft: null });
		}

		// Bài đã publish + scope=effective + đang có audio công bố -> stage action='delete'.
		const now = deps.now?.() ?? new Date();
		let savedRow: typeof gradingFeedbackAudioDraft.$inferSelect | undefined;
		if (!oldStaging) {
			const [insertedRows, rolledBackRows] = await db.batch([
				db
					.insert(gradingFeedbackAudioDraft)
					.values({
						attemptId: loaded.row.id,
						orgId: ctx.orgId,
						action: "delete",
						audioKey: null,
						audioType: null,
						audioSize: null,
						durationSec: null,
						uploadedAt: null,
						version: 1,
						updatedAt: now,
						updatedBy: ctx.userId,
					})
					.onConflictDoNothing()
					.returning(),
				db
					.delete(gradingFeedbackAudioDraft)
					.where(
						and(
							eq(gradingFeedbackAudioDraft.attemptId, loaded.row.id),
							eq(gradingFeedbackAudioDraft.orgId, ctx.orgId),
							eq(gradingFeedbackAudioDraft.action, "delete"),
							sql`NOT ${publishedGuardSql}`,
						),
					)
					.returning({ attemptId: gradingFeedbackAudioDraft.attemptId }),
			]);
			if (insertedRows.length === 1 && rolledBackRows.length === 0) {
				savedRow = insertedRows[0];
			}
		} else {
			const updatedRows = await db
				.update(gradingFeedbackAudioDraft)
				.set({
					action: "delete",
					audioKey: null,
					audioType: null,
					audioSize: null,
					durationSec: null,
					uploadedAt: null,
					version: oldStaging.version + 1,
					updatedAt: now,
					updatedBy: ctx.userId,
				})
				.where(
					and(
						eq(gradingFeedbackAudioDraft.attemptId, loaded.row.id),
						eq(gradingFeedbackAudioDraft.orgId, ctx.orgId),
						eq(gradingFeedbackAudioDraft.version, oldStaging.version),
						publishedGuardSql,
					),
				)
				.returning();
			if (updatedRows.length === 1) {
				savedRow = updatedRows[0];
			}
		}

		if (!savedRow) {
			return c.json(
				{
					error: "feedback audio conflict",
					code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.FEEDBACK_AUDIO_CONFLICT,
				},
				409,
			);
		}
		if (store && oldStaging?.audioKey) {
			const oldKey = oldStaging.audioKey;
			inBackground(
				"delete superseded feedback audio draft on delete-mark",
				() => store.delete(oldKey),
			);
		}
		return c.json({ draft: toFeedbackAudioDraftView(savedRow) });
	});

	routes.post("/:attemptId/grade", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		// TOS-33 D1: chỉ vai chốt được publish — `ta` 403 (UI disable + API
		// không tin client).
		if (!canPublishGrade(ctx.role)) {
			return c.json(
				{ error: "grade publish forbidden", code: "GRADE_PUBLISH_FORBIDDEN" },
				403,
			);
		}
		const body = await parseJsonBody(c, quizGradeInputSchema);
		if (!body.ok) return body.response;
		const loaded = await loadGradableAttempt(
			deps.getDb(),
			c.req.param("attemptId"),
			ctx.orgId,
		);
		if ("error" in loaded) return errorResponse(c, loaded.error);
		const scores = parseGradeScores(
			loaded.skill,
			body.data.scores,
			loaded.gradingScale,
		);
		if (!scores) {
			return c.json({ error: "invalid scores" }, 400);
		}
		const now = deps.now?.() ?? new Date();
		const db = deps.getDb();
		const [[draft], stagingRow] = await Promise.all([
			db
				.select({ version: aiGradingDraft.version })
				.from(aiGradingDraft)
				.where(
					and(
						eq(aiGradingDraft.attemptId, loaded.row.id),
						eq(aiGradingDraft.orgId, ctx.orgId),
					),
				)
				.limit(1),
			loadFeedbackAudioDraft(db, loaded.row.id, ctx.orgId),
		]);

		const requestedAction = body.data.feedbackAudioAction;
		const audioAction: "keep" | "commit_draft" | "delete" =
			requestedAction ??
			(loaded.row.gradedAt !== null
				? "keep"
				: stagingRow?.action === "replace"
					? "commit_draft"
					: stagingRow?.action === "delete"
						? "delete"
						: "keep");

		if (audioAction === "commit_draft") {
			if (stagingRow?.action !== "replace" || !stagingRow.audioKey) {
				return c.json(
					{
						error: "feedback audio conflict",
						code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.FEEDBACK_AUDIO_CONFLICT,
					},
					409,
				);
			}
			if (
				body.data.feedbackAudioVersion !== undefined &&
				body.data.feedbackAudioVersion !== stagingRow.version
			) {
				return c.json(
					{
						error: "feedback audio conflict",
						code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.FEEDBACK_AUDIO_CONFLICT,
					},
					409,
				);
			}
		} else if (
			audioAction === "delete" &&
			stagingRow?.action === "delete" &&
			body.data.feedbackAudioVersion !== undefined &&
			body.data.feedbackAudioVersion !== null &&
			body.data.feedbackAudioVersion !== stagingRow.version
		) {
			return c.json(
				{
					error: "feedback audio conflict",
					code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.FEEDBACK_AUDIO_CONFLICT,
				},
				409,
			);
		} else if (
			audioAction === "keep" &&
			requestedAction === "keep" &&
			loaded.row.gradedAt === null &&
			stagingRow !== null
		) {
			return c.json(
				{
					error: "feedback audio conflict",
					code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.FEEDBACK_AUDIO_CONFLICT,
				},
				409,
			);
		}

		const oldPublishedKey = loaded.row.feedbackAudioKey;
		const effectiveAudioCols =
			audioAction === "commit_draft" && stagingRow
				? {
						feedbackAudioKey: stagingRow.audioKey,
						feedbackAudioType: stagingRow.audioType,
						feedbackAudioSize: stagingRow.audioSize,
						feedbackAudioDurationSec: stagingRow.durationSec,
						feedbackAudioUploadedAt: stagingRow.uploadedAt,
					}
				: audioAction === "delete"
					? {
							feedbackAudioKey: null,
							feedbackAudioType: null,
							feedbackAudioSize: null,
							feedbackAudioDurationSec: null,
							feedbackAudioUploadedAt: null,
						}
					: {
							feedbackAudioKey: loaded.row.feedbackAudioKey,
							feedbackAudioType: loaded.row.feedbackAudioType,
							feedbackAudioSize: loaded.row.feedbackAudioSize,
							feedbackAudioDurationSec: loaded.row.feedbackAudioDurationSec,
							feedbackAudioUploadedAt: loaded.row.feedbackAudioUploadedAt,
						};

		const publishInput = {
			gradeScores: scores,
			gradeScale: loaded.gradingScale,
			gradeFeedback: body.data.feedback,
			gradedAt: now,
			...(audioAction === "keep" ? {} : effectiveAudioCols),
		};

		const publishedAudioGuard =
			oldPublishedKey === null
				? isNull(quizAttempt.feedbackAudioKey)
				: eq(quizAttempt.feedbackAudioKey, oldPublishedKey);
		const publishedAudioGuardSubquery =
			oldPublishedKey === null
				? sql`EXISTS (SELECT 1 FROM ${quizAttempt} qa WHERE qa.id = ${loaded.row.id} AND qa.org_id = ${ctx.orgId} AND qa.status = 'submitted' AND qa.feedback_audio_key IS NULL)`
				: sql`EXISTS (SELECT 1 FROM ${quizAttempt} qa WHERE qa.id = ${loaded.row.id} AND qa.org_id = ${ctx.orgId} AND qa.status = 'submitted' AND qa.feedback_audio_key = ${oldPublishedKey})`;
		const stagingGuardSql = stagingRow
			? sql`EXISTS (SELECT 1 FROM ${gradingFeedbackAudioDraft} gfad WHERE gfad.attempt_id = ${loaded.row.id} AND gfad.org_id = ${ctx.orgId} AND gfad.version = ${stagingRow.version} AND gfad.action = ${stagingRow.action})`
			: sql`NOT EXISTS (SELECT 1 FROM ${gradingFeedbackAudioDraft} gfad WHERE gfad.attempt_id = ${loaded.row.id} AND gfad.org_id = ${ctx.orgId})`;

		const attemptWhere = and(
			eq(quizAttempt.id, loaded.row.id),
			eq(quizAttempt.orgId, ctx.orgId),
			eq(quizAttempt.status, "submitted"),
		);

		const deleteStagingStatement = stagingRow
			? [
					db
						.delete(gradingFeedbackAudioDraft)
						.where(
							and(
								eq(gradingFeedbackAudioDraft.attemptId, loaded.row.id),
								eq(gradingFeedbackAudioDraft.orgId, ctx.orgId),
								eq(gradingFeedbackAudioDraft.version, stagingRow.version),
								sql`(SELECT changes() = 1)`,
							),
						)
						.returning({ attemptId: gradingFeedbackAudioDraft.attemptId }),
				]
			: [];

		// BẮT BUỘC: Ở nhánh `draft === null`, `DELETE FROM grading_feedback_audio_draft`
		// với `(SELECT changes() = 1)` phải đặt TRƯỚC `UPDATE ai_grading_draft` vì
		// statement catch-up đó có thể trả 0 dòng làm reset `changes()` về 0.
		const [updated] = draft
			? await db.batch([
					db
						.update(aiGradingDraft)
						.set({
							status: "published",
							publishedAt: now,
							gradeScale: loaded.gradingScale,
							reviewedScores: scores,
							reviewedFeedback: body.data.feedback,
							version: sql`${aiGradingDraft.version} + 1`,
						})
						.where(
							and(
								eq(aiGradingDraft.attemptId, loaded.row.id),
								eq(aiGradingDraft.orgId, ctx.orgId),
								eq(aiGradingDraft.version, body.data.version ?? 1),
								publishedAudioGuardSubquery,
								stagingGuardSql,
							),
						)
						.returning({ attemptId: aiGradingDraft.attemptId }),
					db
						.update(quizAttempt)
						.set(publishInput)
						.where(and(attemptWhere, sql`(SELECT changes() = 1)`))
						.returning({ id: quizAttempt.id }),
					...deleteStagingStatement,
				])
			: await db.batch([
					db
						.update(quizAttempt)
						.set(publishInput)
						.where(
							and(
								attemptWhere,
								publishedAudioGuard,
								stagingGuardSql,
								sql`NOT EXISTS (SELECT 1 FROM ai_grading_draft WHERE attempt_id = ${loaded.row.id} AND version != 1)`,
							),
						)
						.returning({ id: quizAttempt.id }),
					...deleteStagingStatement,
					db
						.update(aiGradingDraft)
						.set({
							status: "published",
							publishedAt: now,
							gradeScale: loaded.gradingScale,
							reviewedScores: scores,
							reviewedFeedback: body.data.feedback,
							version: sql`${aiGradingDraft.version} + 1`,
						})
						.where(
							and(
								eq(aiGradingDraft.attemptId, loaded.row.id),
								eq(aiGradingDraft.orgId, ctx.orgId),
								sql`(SELECT changes() = 1)`,
							),
						),
				]);

		if (updated.length === 0) {
			const [[rereadAiDraft], rereadStaging, [rereadAttempt]] =
				await Promise.all([
					db
						.select({ version: aiGradingDraft.version })
						.from(aiGradingDraft)
						.where(
							and(
								eq(aiGradingDraft.attemptId, loaded.row.id),
								eq(aiGradingDraft.orgId, ctx.orgId),
							),
						)
						.limit(1),
					loadFeedbackAudioDraft(db, loaded.row.id, ctx.orgId),
					db
						.select({ feedbackAudioKey: quizAttempt.feedbackAudioKey })
						.from(quizAttempt)
						.where(
							and(
								eq(quizAttempt.id, loaded.row.id),
								eq(quizAttempt.orgId, ctx.orgId),
							),
						)
						.limit(1),
				]);
			if (
				draft &&
				rereadAiDraft &&
				rereadAiDraft.version !== (body.data.version ?? 1)
			) {
				return c.json(
					{
						error: "draft version conflict",
						code: AI_GRADING_CONFLICT_CODE,
					},
					409,
				);
			}
			if (!draft && rereadAiDraft !== undefined) {
				return c.json(
					{
						error: "draft version conflict",
						code: AI_GRADING_CONFLICT_CODE,
					},
					409,
				);
			}
			if (
				(rereadAttempt?.feedbackAudioKey ?? null) !== oldPublishedKey ||
				(rereadStaging?.version ?? null) !== (stagingRow?.version ?? null) ||
				(rereadStaging?.action ?? null) !== (stagingRow?.action ?? null)
			) {
				return c.json(
					{
						error: "feedback audio conflict",
						code: GRADING_FEEDBACK_AUDIO_ERROR_CODES.FEEDBACK_AUDIO_CONFLICT,
					},
					409,
				);
			}
			if (draft) {
				return c.json(
					{
						error: "draft version conflict",
						code: AI_GRADING_CONFLICT_CODE,
					},
					409,
				);
			}
			return errorResponse(c, 409);
		}

		const store = deps.getMediaStore?.();
		const newPublishedKey = effectiveAudioCols.feedbackAudioKey;
		if (store) {
			const keysToClean = Array.from(
				new Set(
					[oldPublishedKey, stagingRow?.audioKey].filter(
						(k): k is string =>
							typeof k === "string" && k.length > 0 && k !== newPublishedKey,
					),
				),
			);
			if (keysToClean.length > 0) {
				inBackground("cleanup superseded feedback audio on grade publish", () =>
					Promise.allSettled(keysToClean.map((k) => store.delete(k))),
				);
			}
		}

		const grade = toQuizAttemptGrade({
			gradeScores: scores,
			gradeScale: loaded.gradingScale,
			gradeFeedback: body.data.feedback,
			gradedAt: now,
			...effectiveAudioCols,
		});
		if (!grade) {
			return c.json({ error: "grade persistence failed" }, 500);
		}
		// #454 phase 3: phát grade_returned theo attempt sau khi chấm thành
		// công (fail-open — lỗi thông báo không đổi response chấm bài).
		if (!loaded.row.id.startsWith(DEMO_ATTEMPT_PREFIX)) {
			await emitNotifications(notificationDepsFrom(deps), ctx.orgId, [
				gradeReturnedEvent({
					attemptId: loaded.row.id,
					studentId: loaded.row.studentId,
					title: loaded.row.title,
					// Attempt gắn lượt giao → xem bài đã chấm tại
					// /learn/quizzes/attempt/$attemptId (CR I1 — portal không có
					// /assignments/$id); attempt tự luyện (phase 10) → /practice.
					linkPath:
						loaded.row.caId !== null
							? `/learn/quizzes/attempt/${loaded.row.id}`
							: "/practice",
				}),
			]);
		}
		return c.json(grade);
	});

	/**
	 * PATCH /api/grading/:attemptId/draft — "Lưu bản nháp" (TOS-30 D5):
	 * điểm + nhận xét giáo viên đang rà, draft sang `teacher_reviewing`,
	 * `version + 1`. Optimistic concurrency theo `version` client gửi —
	 * lệch → 409 E-selfomy-alignment-011 (TOS-33 D4).
	 * Chỉ đụng draft đang EDITABLE (không `ai_processing`, không `published`);
	 * bài không draft → 404 DRAFT_NOT_FOUND.
	 */
	routes.patch("/:attemptId/draft", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		// TOS-33 D1: `ta` ĐƯỢC lưu bản nháp (canReviewGrade) — gate này chặn
		// vai lạ/student sót.
		if (!canReviewGrade(ctx.role)) {
			return c.json(
				{ error: "grade review forbidden", code: "GRADE_REVIEW_FORBIDDEN" },
				403,
			);
		}
		const body = await parseJsonBody(c, aiDraftPatchSchema);
		if (!body.ok) return body.response;
		const loaded = await loadGradableAttempt(
			deps.getDb(),
			c.req.param("attemptId"),
			ctx.orgId,
		);
		if ("error" in loaded) return errorResponse(c, loaded.error);
		const scores = parsePartialGradeScores(
			loaded.skill,
			body.data.scores,
			loaded.gradingScale,
		);
		if (!scores) {
			return c.json({ error: "invalid scores" }, 400);
		}
		const db = deps.getDb();
		const [draft] = await db
			.select()
			.from(aiGradingDraft)
			.where(
				and(
					eq(aiGradingDraft.attemptId, loaded.row.id),
					eq(aiGradingDraft.orgId, ctx.orgId),
				),
			)
			.limit(1);
		if (!draft) {
			if (loaded.row.gradedAt !== null && loaded.row.gradeScores !== null) {
				return c.json(
					{ error: "draft not editable", code: "DRAFT_NOT_EDITABLE" },
					409,
				);
			}
			if (body.data.version !== undefined && body.data.version !== 0) {
				return c.json(
					{ error: "draft not found", code: "DRAFT_NOT_FOUND" },
					404,
				);
			}
			const nowMs = Date.now();
			const inserted = (await db.all(sql`
				INSERT INTO ai_grading_draft (
					attempt_id, org_id, skill, grade_scale, status, ai_scores, ai_feedback,
					reviewed_scores, reviewed_feedback, grading_mode, credit_cost,
					version, retry_count, started_at
				)
				SELECT
					${loaded.row.id}, ${ctx.orgId}, ${loaded.skill}, ${loaded.gradingScale}, 'teacher_reviewing',
					NULL, '', ${JSON.stringify(scores)}, ${body.data.feedback},
					'manual', 0, 2, 0, ${nowMs}
				FROM quiz_attempt
				WHERE id = ${loaded.row.id}
					AND org_id = ${ctx.orgId}
					AND status = 'submitted'
					AND graded_at IS NULL
				ON CONFLICT(attempt_id) DO NOTHING
				RETURNING attempt_id
			`)) as Array<{ attempt_id: string }>;
			if (inserted.length === 0) {
				const raceDraft = await loadAiDraft(db, loaded.row.id, ctx.orgId);
				const raceEditable =
					raceDraft !== null &&
					EDITABLE_DRAFT_STATUSES.includes(raceDraft.status);
				if (!raceEditable) {
					return c.json(
						{ error: "draft not editable", code: "DRAFT_NOT_EDITABLE" },
						409,
					);
				}
				return c.json(
					{ error: "draft version conflict", code: AI_GRADING_CONFLICT_CODE },
					409,
				);
			}
			const createdView = await loadAiDraft(db, loaded.row.id, ctx.orgId);
			if (!createdView) {
				return c.json({ error: "draft persistence failed" }, 500);
			}
			return c.json(createdView);
		}
		const editable =
			isAiGradingStatus(draft.status) &&
			EDITABLE_DRAFT_STATUSES.includes(draft.status);
		if (!editable || draft.version !== body.data.version) {
			return c.json(
				{
					error: editable ? "draft version conflict" : "draft not editable",
					code: editable ? AI_GRADING_CONFLICT_CODE : "DRAFT_NOT_EDITABLE",
				},
				409,
			);
		}
		const updated = await db
			.update(aiGradingDraft)
			.set({
				status: "teacher_reviewing",
				gradeScale: loaded.gradingScale,
				reviewedScores: scores,
				reviewedFeedback: body.data.feedback,
				version: draft.version + 1,
			})
			.where(
				and(
					eq(aiGradingDraft.attemptId, loaded.row.id),
					eq(aiGradingDraft.orgId, ctx.orgId),
					eq(aiGradingDraft.version, draft.version),
					// Chặn cả `published` lẫn `ai_processing` (ai-retry đặt `ai_processing`
					// mà không tăng version).
					inArray(aiGradingDraft.status, [...EDITABLE_DRAFT_STATUSES]),
				),
			)
			.returning();
		const updatedRow = updated[0];
		const view = updatedRow ? toDraftView(updatedRow) : null;
		if (!view) {
			return c.json(
				{ error: "draft version conflict", code: AI_GRADING_CONFLICT_CODE },
				409,
			);
		}
		return c.json(view);
	});

	/**
	 * POST /api/grading/:attemptId/suggest-comment — gợi ý nhận xét tổng quan
	 * bằng AI on-demand (#1180, Human-in-the-Loop, zero DB mutation).
	 * Quyền `canReviewGrade` (GV & TA đều được xem/nháp nhận xét; khóa publish
	 * của TA trên POST /:attemptId/grade giữ nguyên). Hỗ trợ cả thang `ielts`
	 * lẫn `communication_100`.
	 */
	routes.post("/:attemptId/suggest-comment", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canReviewGrade(ctx.role)) {
			return c.json(
				{ error: "grade review forbidden", code: "GRADE_REVIEW_FORBIDDEN" },
				403,
			);
		}
		const body = await parseJsonBody(c, gradingCommentSuggestInputSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();
		const loaded = await loadGradableAttempt(
			db,
			c.req.param("attemptId"),
			ctx.orgId,
		);
		if ("error" in loaded) return errorResponse(c, loaded.error);

		const [annotations, aiDraft, speakingAnalysis, speakingMedia] =
			await Promise.all([
				loaded.skill === "writing"
					? loadEssayAnnotations(db, loaded.row.id, ctx.orgId)
					: Promise.resolve([]),
				loadAiDraft(db, loaded.row.id, ctx.orgId),
				loaded.skill === "speaking"
					? loadSpeakingAnalysis(db, loaded.row.id, ctx.orgId)
					: Promise.resolve(null),
				loaded.skill === "speaking"
					? loadAttemptMediaList(db, ctx.orgId, loaded.row)
					: Promise.resolve([]),
			]);

		const draftMatchesScale =
			aiDraft !== null &&
			(aiDraft.gradeScale ?? "ielts") === loaded.gradingScale;
		const aiDraftScores = draftMatchesScale
			? (aiDraft.reviewedScores ?? aiDraft.aiScores)
			: null;
		const aiDraftFeedback =
			aiDraft !== null ? aiDraft.reviewedFeedback || aiDraft.aiFeedback : "";

		const context = buildGradingCommentContext({
			skill: loaded.skill,
			part: loaded.row.part,
			gradingScale: loaded.gradingScale,
			title: loaded.row.title,
			prompt: loaded.row.prompt,
			cueTopic: loaded.row.cueTopic,
			cuePoints: loaded.row.cuePoints,
			essay: loaded.row.essay,
			hasSpeakingMedia: speakingMedia.length > 0,
			storedScores: loaded.row.gradeScores,
			storedFeedback: loaded.row.gradeFeedback,
			aiDraftScores,
			aiDraftFeedback,
			annotations: annotations.map((a) => ({
				start: a.start,
				end: a.end,
				note: a.note,
			})),
			speakingAnalysis,
			input: body.data,
		});

		return executeCommentSuggestionResponse(
			c,
			{
				getCommentSuggester: deps.getCommentSuggester,
				commentSuggestionRateLimiter,
			},
			{
				userId: ctx.userId,
				targetKey: `grading:${loaded.row.id}`,
				context,
			},
		);
	});

	/**
	 * POST /api/grading/:attemptId/ai-retry — "Thử chấm lại AI" (TOS-33
	 * D3/D5): draft phải `manual_pending` với `error_code` retryable
	 * (TIMEOUT/FAILED — hai mã sinh SAU khi đã reserve, Credit đã hoàn
	 * 100%). Chỉ `canPublishGrade` (retry tiêu Credit org — TA 403).
	 *
	 * Trình tự nguyên tử an toàn ví (kongming R1): release idempotent lượt
	 * n−1 TRƯỚC → CAS `manual_pending → ai_processing` (+ reset
	 * `started_at`, `retry_count + 1`, xoá `error_code`) → pipeline entry
	 * retry chạy nền với bộ key `r<n>` riêng. Bấm trùng / đang xử lý →
	 * 409 E-011; CAS trượt → 409 (chỉ 1 request reserve được).
	 */
	routes.post("/:attemptId/ai-retry", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canPublishGrade(ctx.role)) {
			return c.json(
				{ error: "ai retry forbidden", code: "AI_RETRY_FORBIDDEN" },
				403,
			);
		}
		const loaded = await loadGradableAttempt(
			deps.getDb(),
			c.req.param("attemptId"),
			ctx.orgId,
		);
		if ("error" in loaded) return errorResponse(c, loaded.error);
		const db = deps.getDb();
		const [draft] = await db
			.select()
			.from(aiGradingDraft)
			.where(
				and(
					eq(aiGradingDraft.attemptId, loaded.row.id),
					eq(aiGradingDraft.orgId, ctx.orgId),
				),
			)
			.limit(1);
		if (!draft) {
			return c.json({ error: "draft not found", code: "DRAFT_NOT_FOUND" }, 404);
		}
		if (draft.status !== "manual_pending") {
			return c.json(
				{
					error: "draft is being processed",
					code: AI_GRADING_CONFLICT_CODE,
				},
				409,
			);
		}
		if (!isAiGradingRetryableError(draft.errorCode)) {
			return c.json(
				{ error: "draft not retryable", code: "DRAFT_NOT_RETRYABLE" },
				409,
			);
		}
		const nextRetryCount = draft.retryCount + 1;
		// Release idempotent mọi lượt 0..retryCount còn `reserved` chưa giải
		// tỏa (nếu crash trước đó đã để held treo). Dùng `releaseUnsettledOccasions`
		// thay vì `releaseCredits` thẳng: draft bị sweep gán TIMEOUT trước khi
		// kịp reserve không có log `reserved` — gọi thẳng sẽ ném
		// `InsufficientCreditsError` làm 500 route.
		await releaseUnsettledOccasions(
			db,
			ctx.orgId,
			loaded.row.id,
			draft.retryCount,
			draft.creditCost,
		);
		const updated = await db
			.update(aiGradingDraft)
			.set({
				status: "ai_processing",
				gradeScale: loaded.gradingScale,
				errorCode: null,
				retryCount: nextRetryCount,
				startedAt: new Date(),
			})
			.where(
				and(
					eq(aiGradingDraft.attemptId, loaded.row.id),
					eq(aiGradingDraft.status, "manual_pending"),
				),
			)
			.returning();
		const retryRow = updated[0];
		if (!retryRow) {
			// Thua CAS (request song song / sweep đã chạm) → không reserve.
			return c.json(
				{
					error: "draft is being processed",
					code: AI_GRADING_CONFLICT_CODE,
				},
				409,
			);
		}
		const view = toDraftView(retryRow);
		if (!view) {
			return c.json({ error: "draft state invalid" }, 500);
		}
		scheduleAiGrading(
			{
				getDb: deps.getDb,
				getAiGrader: deps.getAiGrader,
				runInBackground: deps.runInBackground,
				retryDelaysMs: deps.aiRetryDelaysMs,
				aiGradingTimeoutMs: deps.aiGradingTimeoutMs,
			},
			loaded.row.id,
			{ retryCount: nextRetryCount },
		);
		return c.json(view);
	});

	/**
	 * POST /api/grading/:attemptId/annotations — tạo highlight mới (#332).
	 * Mỗi highlight lưu ngay, không gắn nút "Lưu điểm". Thứ tự kiểm cùng
	 * pattern route /grade; server không bắt dính từ (client gửi đoạn đã
	 * snap), chỉ đảm bảo đoạn hợp lệ, không chồng, không vượt hạn mức.
	 */
	routes.post("/:attemptId/annotations", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await parseJsonBody(c, essayAnnotationCreateSchema);
		if (!body.ok) return body.response;
		const loaded = await loadGradableAttempt(
			deps.getDb(),
			c.req.param("attemptId"),
			ctx.orgId,
		);
		if ("error" in loaded) return errorResponse(c, loaded.error);
		if (loaded.skill !== "writing") {
			return c.json(
				{ error: "skill not annotatable", code: "SKILL_NOT_ANNOTATABLE" },
				400,
			);
		}
		const { start, end, note } = body.data;
		const view = essayToPlain(loaded.row.essay);
		if (!isValidAnnotationSpan(view.text, start, end)) {
			return c.json(
				{ error: "invalid annotation span", code: "INVALID_SPAN" },
				400,
			);
		}
		const rawSpan = plainToRaw(view, start, end);
		if (!rawSpan) {
			return c.json(
				{ error: "invalid annotation span", code: "INVALID_SPAN" },
				400,
			);
		}
		const db = deps.getDb();
		const existing = await loadEssayAnnotations(db, loaded.row.id, ctx.orgId);
		if (existing.length >= QUIZ_ANNOTATIONS_MAX) {
			return c.json(
				{ error: "too many annotations", code: "TOO_MANY_ANNOTATIONS" },
				400,
			);
		}
		if (overlapsAny(existing, rawSpan.start, rawSpan.end)) {
			return c.json(
				{ error: "annotation overlaps existing", code: "OVERLAP" },
				409,
			);
		}
		const [row] = await db
			.insert(quizAttemptAnnotation)
			.values({
				id: crypto.randomUUID(),
				orgId: ctx.orgId,
				attemptId: loaded.row.id,
				startOffset: rawSpan.start,
				endOffset: rawSpan.end,
				note,
			})
			.returning();
		if (!row) {
			return c.json({ error: "annotation persistence failed" }, 500);
		}
		const rawAnn = toEssayAnnotation(row);
		return c.json(
			toPlainAnnotation(view, rawAnn) ?? { ...rawAnn, start, end },
			201,
		);
	});

	/** PATCH /api/grading/:attemptId/annotations/:annotationId — đổi ghi chú.
	 * Không kiểm skill: annotation chỉ tồn tại trên attempt Writing (POST đã
	 * chặn) và predicate attemptId đủ chặn chéo. */
	routes.patch("/:attemptId/annotations/:annotationId", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await parseJsonBody(c, essayAnnotationPatchSchema);
		if (!body.ok) return body.response;
		const loaded = await loadGradableAttempt(
			deps.getDb(),
			c.req.param("attemptId"),
			ctx.orgId,
		);
		if ("error" in loaded) return errorResponse(c, loaded.error);
		const [row] = await deps
			.getDb()
			.update(quizAttemptAnnotation)
			.set({ note: body.data.note, updatedAt: new Date() })
			.where(
				and(
					eq(quizAttemptAnnotation.id, c.req.param("annotationId")),
					eq(quizAttemptAnnotation.attemptId, loaded.row.id),
					eq(quizAttemptAnnotation.orgId, ctx.orgId),
				),
			)
			.returning();
		if (!row) {
			return c.json({ error: "annotation not found" }, 404);
		}
		const view = essayToPlain(loaded.row.essay);
		const rawAnn = toEssayAnnotation(row);
		return c.json(toPlainAnnotation(view, rawAnn) ?? rawAnn);
	});

	/** DELETE /api/grading/:attemptId/annotations/:annotationId — gỡ highlight. */
	routes.delete("/:attemptId/annotations/:annotationId", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const loaded = await loadGradableAttempt(
			deps.getDb(),
			c.req.param("attemptId"),
			ctx.orgId,
		);
		if ("error" in loaded) return errorResponse(c, loaded.error);
		const deleted = await deps
			.getDb()
			.delete(quizAttemptAnnotation)
			.where(
				and(
					eq(quizAttemptAnnotation.id, c.req.param("annotationId")),
					eq(quizAttemptAnnotation.attemptId, loaded.row.id),
					eq(quizAttemptAnnotation.orgId, ctx.orgId),
				),
			)
			.returning({ id: quizAttemptAnnotation.id });
		if (!deleted[0]) {
			return c.json({ error: "annotation not found" }, 404);
		}
		return c.body(null, 204);
	});

	return routes;
}
