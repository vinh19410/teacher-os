import {
	ASSIGNMENT_SKILLS,
	type AssignmentQuestion,
	PRACTICE_CATALOG_PAGE_SIZE,
	PRACTICE_FILTER_MAX_LENGTH,
	PRACTICE_SKILLS,
	type PracticeCatalogFacets,
	type PracticeCatalogResponse,
	type PracticeSkill,
	parsePracticePageParam,
	quizAttemptActionSchema,
	type StartPracticeResponse,
	type StudentQuizDetail,
	startPracticeResponseSchema,
	studentQuizDetailSchema,
} from "@teacher-os/api/contracts";
import { CLASSIFY_TYPE, isClassifyQuiz } from "@teacher-os/api/lib/classify";
import { resolveAnswerSetGroups } from "@teacher-os/api/lib/grade-quiz";
import {
	estimateObjectiveIeltsBand,
	formatBand,
	formatObjectiveScoreWithBand,
	ieltsOverallBand,
	isAutoGradableSkill,
} from "@teacher-os/api/lib/ielts-band";
import { inferQuestionTypes } from "@teacher-os/api/lib/infer-question-types";
import {
	expandPracticeTypeFilter,
	sortPracticeBands,
	sortPracticeParts,
	sortPracticeTypes,
} from "@teacher-os/api/lib/practice-type-catalog";
import {
	isShadowingQuiz,
	resolveShadowingMedia,
	withLiveShadowingTimings,
} from "@teacher-os/api/lib/shadowing";
import { stripSpeakingAnswerKeyLines } from "@teacher-os/api/lib/speaking-word-bank";
import {
	assignmentPrompt,
	assignmentTest,
	assignmentTestPart,
	classAssignment,
	classAssignmentTarget,
	quizAttempt,
} from "@teacher-os/db/schema/index";
import { and, asc, count, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { type Context, Hono } from "hono";
import type { Db } from "../app";
import { isSharedTestSql } from "../lib/access/class-scope";
import { isConstraintError } from "../lib/assignments/class-assignment-service";
import { EXAM_LOCKED_UNTIL } from "../lib/assignments/exam-release";
import {
	type AttemptMediaRow,
	loadAttemptMediaList,
	shouldSerializeMediaItems,
	toQuizAttemptMediaFromRow,
	toQuizAttemptMediaItem,
} from "../lib/attempt-media";
import { syncLibraryTestsToOrg } from "../lib/library-test-sync";
import { toQuizAttemptMedia } from "../lib/media-response";
import {
	applyOptionBankSnapshot,
	buildPracticeOptionBankSnapshot,
	hasContiguousGroupCoverage,
	resolvePracticeLiveGroups,
} from "../lib/quiz-review";
import { serveStudyPackAudio } from "../lib/study-pack-audio";
import { parseWordBank } from "./snapshot";
import {
	createQuizWriteGuard,
	createStudentGuard,
	parseQuizAnswers,
	parseQuizOptionBank,
	parseQuizQuestions,
	type StudentEnv,
	type StudentRouteDeps,
} from "./student";

type PracticeRouteDeps = StudentRouteDeps;

/** Đề luyện tập + các part đã ghép (prompt theo position) — nguồn của cả
 * catalog lẫn take screen. `status='ready'` + cùng org là điều kiện bắt
 * buộc: đề draft là bản nháp riêng tư của giáo viên, học viên không thấy
 * (404 như đề lạ, không lộ sự tồn tại). Nội dung riêng chưa chia sẻ cũng vậy,
 * dù đã "ready". */
type PracticeTestWithParts = {
	test: typeof assignmentTest.$inferSelect;
	parts: {
		part: string;
		position: number;
		prompt: typeof assignmentPrompt.$inferSelect;
	}[];
};

function invalidParam(c: Context<StudentEnv>, message: string) {
	return c.json({ error: message }, 400);
}

/** Chuẩn hoá thời lượng đề tự luyện: chỉ chấp nhận số nguyên dương (giây),
 * còn null hoặc dữ liệu cũ <= 0 được coi như không giới hạn thời gian. */
function normalizeTimeLimitSeconds(
	raw: number | null | undefined,
): number | null {
	return typeof raw === "number" && Number.isInteger(raw) && raw > 0
		? raw
		: null;
}

/** Fast-path + nested CASE JSON1: luôn trả mảng JSON hợp lệ (hoặc '[]'),
 * tránh lỗi `malformed JSON` khi cột text rỗng/hỏng trên SQLite/D1. */
function safeJsonArraySql(col: SQLiteColumn): SQL {
	return sql`CASE
		WHEN ${col} IN ('', '[]') THEN '[]'
		WHEN json_valid(${col}) = 1 THEN
			CASE WHEN json_type(${col}) = 'array' THEN ${col} ELSE '[]' END
		ELSE '[]'
	END`;
}

function safeJsonArrayLengthSql(col: SQLiteColumn): SQL {
	return sql`CASE
		WHEN ${col} IN ('', '[]') THEN 0
		WHEN json_valid(${col}) = 1 THEN
			CASE WHEN json_type(${col}) = 'array' THEN json_array_length(${col}) ELSE 0 END
		ELSE 0
	END`;
}

/** Trích `$.type` dạng string đã trim từ phần tử `json_each` — nested CASE
 * chặn tuyệt đối `malformed JSON` khi phần tử mảng là scalar/text trần và
 * loại bỏ giá trị `$.type` không phải text (number/array/object). */
function safeElementTypeSql(alias: "g" | "q"): SQL {
	const ref = sql.raw(alias);
	return sql`CASE
		WHEN ${ref}.type = 'object' THEN
			CASE
				WHEN json_type(${ref}.value, '$.type') = 'text'
				THEN trim(json_extract(${ref}.value, '$.type'))
			END
	END`;
}

function partMatchesTypeSql(expandedTypes: readonly string[]): SQL {
	const typeList = sql.join(
		expandedTypes.map((value) => sql`${value}`),
		sql`, `,
	);
	const safeGroups = safeJsonArraySql(assignmentPrompt.groups);
	const safeGroupsLen = safeJsonArrayLengthSql(assignmentPrompt.groups);
	const safeQuestions = safeJsonArraySql(assignmentPrompt.questions);
	const groupTypeExpr = safeElementTypeSql("g");
	const questionTypeExpr = safeElementTypeSql("q");
	return sql`(
		trim(${assignmentPrompt.type}) IN (${typeList})
		OR exists (
			select 1 from json_each(${safeGroups}) as g
			where ${groupTypeExpr} IN (${typeList})
		)
		OR (
			${safeGroupsLen} = 0
			and exists (
				select 1 from json_each(${safeQuestions}) as q
				where ${questionTypeExpr} IN (${typeList})
			)
		)
	)`;
}

function parseJsonStringList(raw: string | null | undefined): string[] {
	if (!raw || raw === "[]") return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((item): item is string => typeof item === "string");
	} catch {
		return [];
	}
}

function buildPracticeFacets(
	skill: PracticeSkill,
	collectionRows: ReadonlyArray<{ collection: string | null }>,
	partRows: ReadonlyArray<{
		part: string;
		band: string;
		promptType: string;
		groupTypesJson: string | null;
		questionTypesJson: string | null;
	}>,
): PracticeCatalogFacets {
	const collectionSet = new Set<string>();
	for (const row of collectionRows) {
		const trimmed = row.collection?.trim() ?? "";
		if (trimmed) collectionSet.add(trimmed);
	}
	const collections = [...collectionSet].sort((a, b) =>
		a.localeCompare(b, "en", { sensitivity: "base", numeric: true }),
	);

	const parts: string[] = [];
	const bands: string[] = [];
	const rawTypes: string[] = [];
	for (const row of partRows) {
		if (row.part) parts.push(row.part);
		if (row.band) bands.push(row.band);
		if (row.promptType) rawTypes.push(row.promptType);
		rawTypes.push(...parseJsonStringList(row.groupTypesJson));
		rawTypes.push(...parseJsonStringList(row.questionTypesJson));
	}

	return {
		collections,
		types: sortPracticeTypes(skill, rawTypes),
		parts: sortPracticeParts(skill, parts),
		bands: sortPracticeBands(bands),
	};
}

/**
 * Bộ đề học viên được tự luyện: đã soạn xong, cùng một kỹ năng, thuộc kho chung
 * của trung tâm và không chứa đề thi đang giữ kín với chính học viên này.
 */
function openPracticeTestConditions(orgId: string, studentId: string): SQL[] {
	return [
		eq(assignmentTest.status, "ready"),
		inArray(assignmentTest.skill, ASSIGNMENT_SKILLS),
		isSharedTestSql(orgId, assignmentTest.id),
		sql`not exists (
			select 1 from ${classAssignmentTarget}
			inner join ${classAssignment}
				on ${classAssignment.id} = ${classAssignmentTarget.assignmentId}
				and ${classAssignment.orgId} = ${orgId}
				and ${classAssignment.availableAt} = ${EXAM_LOCKED_UNTIL.getTime()}
			inner join ${assignmentTestPart}
				on ${assignmentTestPart.promptId} = ${classAssignment.promptId}
			where ${classAssignmentTarget.orgId} = ${orgId}
				and ${classAssignmentTarget.studentId} = ${studentId}
				and ${assignmentTestPart.testId} = ${assignmentTest.id}
		)`,
	];
}

async function loadPracticeTestWithParts(
	db: Db,
	orgId: string,
	testId: string,
	options: { studentId: string } | { forReview: true },
): Promise<PracticeTestWithParts | null> {
	const testConditions: SQL[] = [
		eq(assignmentTest.id, testId),
		eq(assignmentTest.orgId, orgId),
	];
	if ("studentId" in options) {
		testConditions.push(
			...openPracticeTestConditions(orgId, options.studentId),
		);
	}
	const [test] = await db
		.select()
		.from(assignmentTest)
		.where(and(...testConditions))
		.limit(1);
	if (!test) return null;

	const partRows = await db
		.select({
			part: assignmentTestPart.part,
			position: assignmentTestPart.position,
			prompt: assignmentPrompt,
		})
		.from(assignmentTestPart)
		.innerJoin(
			assignmentPrompt,
			and(
				eq(assignmentPrompt.id, assignmentTestPart.promptId),
				// Org-scoping của assignment_test_part đi qua testId (bảng không
				// có orgId) — predicate này chặn prompt org khác lọt qua part.
				eq(assignmentPrompt.orgId, orgId),
			),
		)
		.where(eq(assignmentTestPart.testId, testId))
		.orderBy(asc(assignmentTestPart.position));

	return { test, parts: partRows };
}

/** Tải đề cho học viên: ưu tiên đề đang mở tự luyện.
 *
 * Đề không còn mở vẫn đọc được khi học viên đã từng nộp lượt tự luyện cho đúng đề
 * đó, để màn xem chi tiết bài làm và phát audio lịch sử không bị 404.
 *
 * Bộ đề vừa thành nội dung riêng, ví dụ khi giáo viên vào trung tâm, thì học viên
 * đang làm dở được làm tiếp (`canResume`) cho tới khi nộp. Bộ đề bị hạ `draft` thì
 * không: giáo viên đã rút nó. Lượt mới chỉ mở khi `openForPractice`. */
async function loadPracticeTestForStudent(
	db: Db,
	orgId: string,
	studentId: string,
	testId: string,
): Promise<
	| (PracticeTestWithParts & { openForPractice: boolean; canResume: boolean })
	| null
> {
	const open = await loadPracticeTestWithParts(db, orgId, testId, {
		studentId,
	});
	if (open) return { ...open, openForPractice: true, canResume: true };

	const own = await db
		.selectDistinct({ status: quizAttempt.status })
		.from(quizAttempt)
		.where(
			and(
				eq(quizAttempt.orgId, orgId),
				eq(quizAttempt.studentId, studentId),
				eq(quizAttempt.testId, testId),
				eq(quizAttempt.mode, "practice"),
			),
		);
	if (own.length === 0) return null;

	const closed = await loadPracticeTestWithParts(db, orgId, testId, {
		forReview: true,
	});
	if (!closed) return null;
	const has = (status: string) => own.some((row) => row.status === status);
	const canResume = closed.test.status === "ready" && has("in_progress");
	if (!canResume && !has("submitted")) return null;
	return { ...closed, openForPractice: false, canResume };
}

/** Gộp questions của mọi part thành MỘT snapshot theo thứ tự position —
 * cùng bộ làm sạch với luồng assignment (`parseQuizQuestions`, giữ nguyên
 * answer/alts: snapshot là bản chụp ĐẦY ĐỦ KEY, RT#3). Đánh số hiển thị
 * theo index toàn cục; `qStartOverride` của part chỉ là nhãn hiển thị và
 * KHÔNG ảnh hưởng chấm (grading theo index). */
function buildMergedQuestions(
	parts: PracticeTestWithParts["parts"],
	testId: string,
): AssignmentQuestion[] {
	return parts.flatMap((row, partIndex) => {
		const parsed = parseQuizQuestions(
			row.prompt.questions,
			`${testId}:${row.part}`,
		);
		const effectiveTypes = inferQuestionTypes(parsed, row.prompt.type);
		const partQuestions = parsed.map((q, index) => ({
			...q,
			type: effectiveTypes[index] ?? row.prompt.type,
		}));
		if (parts.length <= 1) {
			return partQuestions;
		}
		const { unorderedGroups, positional } = resolveAnswerSetGroups(
			partQuestions,
			{ promptType: row.prompt.type },
		);
		const scopedKeyByIndex = new Map<number, string>();
		let seq = 0;
		for (const group of unorderedGroups) {
			seq += 1;
			const scopedKey = `p${partIndex + 1}-s${seq}`;
			for (const member of group) {
				scopedKeyByIndex.set(member.index, scopedKey);
			}
		}
		for (const member of positional) {
			const rawKey = member.question.answerSet?.trim();
			const effectiveType =
				member.question.type?.trim() || row.prompt.type?.trim();
			if (rawKey || effectiveType === "mcq_many") {
				seq += 1;
				scopedKeyByIndex.set(member.index, `p${partIndex + 1}-s${seq}`);
			}
		}
		return partQuestions.map((q, index) => {
			const { answerSet: _drop, ...rest } = q;
			const scopedKey = scopedKeyByIndex.get(index);
			return scopedKey ? { ...rest, answerSet: scopedKey } : rest;
		});
	});
}

/** Nhãn điểm lượt nộp gần nhất cho catalog: đã chấm → "Band x.x" (cùng
 * derive với API chấm), tự chấm → "đúng/tổng" từ snapshot, còn lại null
 * (Writing/Speaking chưa chấm → "Chờ chấm" ở client). */
function practiceScoreLabel(
	row: {
		questionsSnapshot: string;
		correctCount: number | null;
		gradeScores: Record<string, number> | null;
		gradedAt: Date | null;
	},
	rowId: string,
	skill: string,
): string | null {
	if (row.gradeScores && row.gradedAt) {
		return `Band ${formatBand(ieltsOverallBand(Object.values(row.gradeScores)))}`;
	}
	if (row.correctCount === null) return null;
	const questions = parseQuizQuestions(row.questionsSnapshot, rowId);
	const isShadowing = isShadowingQuiz(questions);
	const isClassify = isClassifyQuiz(questions);
	const estimatedBand = estimateObjectiveIeltsBand({
		skill,
		correctCount: row.correctCount,
		totalCount: questions.length,
		isShadowing,
		isClassify,
	});
	return formatObjectiveScoreWithBand(
		row.correctCount,
		questions.length,
		estimatedBand,
	);
}

function toPracticeQuizDetail(
	loaded: PracticeTestWithParts,
	questions: AssignmentQuestion[],
	attempt: typeof quizAttempt.$inferSelect | null,
	speakingMedia?: {
		rows: AttemptMediaRow[];
		includeMediaItems: boolean;
	},
): StudentQuizDetail {
	const header = loaded.parts[0]?.prompt;
	const effectiveDefaults = {
		type: header?.type ?? "",
		band: header?.band ?? "7.0",
	};
	const hasClassify = questions.some((q) => q.type === CLASSIFY_TYPE);
	const liveOptionBank = parseQuizOptionBank(header?.optionBank ?? "[]");
	const liveGroups = resolvePracticeLiveGroups(
		loaded.parts,
		parseQuizOptionBank,
		parseQuizQuestions,
		loaded.test.id,
		{ skill: loaded.test.skill, hasClassify },
	);
	const alignedLiveGroups =
		attempt &&
		!attempt.optionBankSnapshot &&
		!hasContiguousGroupCoverage(liveGroups, questions.length)
			? []
			: liveGroups;
	const resolvedBanks = attempt
		? applyOptionBankSnapshot(
				liveOptionBank,
				alignedLiveGroups,
				attempt.optionBankSnapshot,
			)
		: { optionBank: liveOptionBank, groups: liveGroups };
	const groups = resolvedBanks.groups;
	const timeLimitSeconds = normalizeTimeLimitSeconds(
		loaded.test.timeLimitSeconds,
	);
	const isSpeaking = loaded.test.skill === "speaking";
	const speakingWordBank =
		isSpeaking && header ? parseWordBank(header.wordBank, header.id) : [];
	// Video và MP3 của đề là của phần đầu, nên đề nhiều phần không dùng được mốc.
	const media =
		header && loaded.parts.length === 1
			? resolveShadowingMedia(
					attempt
						? withLiveShadowingTimings(
								questions,
								parseQuizQuestions(header.questions, header.id),
							)
						: questions,
					effectiveDefaults.type,
					header.youtubeId,
				)
			: null;
	return {
		// Tự luyện không có lượt giao — trường giữ shape contract, client điều
		// hướng qua testId.
		assignmentId: "",
		title: loaded.test.title,
		// Practice không có hạn nộp.
		due: "",
		dueAt: null,
		timeLimitSeconds,
		partsCount: loaded.parts.length,
		collection: loaded.test.collection ?? null,
		testGroup: loaded.test.testGroup ?? null,
		description: loaded.test.description ?? null,
		skill: loaded.test.skill,
		part: loaded.parts[0]?.part ?? "",
		...effectiveDefaults,
		intro: isSpeaking
			? stripSpeakingAnswerKeyLines(header?.intro ?? "")
			: (header?.intro ?? ""),
		prompt: header?.prompt ?? "",
		passage: header?.passage ?? "",
		cueTopic: header?.cueTopic ?? "",
		cuePoints: header?.cuePoints ?? "",
		audioName: header?.audioName ?? "",
		...(header?.audioUrl || header?.audioKey ? { hasAudio: true } : {}),
		...(media?.youtubeId ? { youtubeId: media.youtubeId } : {}),
		imageUrl: header?.imageUrl ?? "",
		optionBank: resolvedBanks.optionBank,
		...(speakingWordBank.length > 0 ? { wordBank: speakingWordBank } : {}),
		// Speaking (#305) không có đáp án — note là hướng dẫn cho học viên;
		// lọc ẩn dòng Answer key / Teacher's note khỏi học viên.
		...(isSpeaking
			? { note: stripSpeakingAnswerKeyLines(header?.note ?? "") }
			: {}),
		questions: questions.map((question, index) => ({
			stem: question.stem,
			opts: question.opts,
			// Type hiệu dụng per-câu đã resolve lúc snapshot; giữ nguyên để
			// client phân cụm đúng đề trộn dạng.
			type: question.type ?? effectiveDefaults.type,
			pin: question.pin ?? null,
			...(question.answerSet ? { answerSet: question.answerSet } : {}),
			...(question.translation ? { translation: question.translation } : {}),
			...(media?.timings[index] ?? {}),
		})),
		...(groups.length > 0 ? { groups } : {}),
		attempt: attempt
			? {
					id: attempt.id,
					status: attempt.status as "in_progress" | "submitted",
					answers: parseQuizAnswers(attempt.answers),
					essay: attempt.essay,
					media:
						isSpeaking && speakingMedia?.rows[0]
							? toQuizAttemptMediaFromRow(speakingMedia.rows[0])
							: toQuizAttemptMedia(attempt),
					...(isSpeaking && speakingMedia?.includeMediaItems
						? { mediaItems: speakingMedia.rows.map(toQuizAttemptMediaItem) }
						: {}),
					startedAt: attempt.startedAt.toISOString(),
				}
			: null,
	};
}

function assertValidDetail(raw: unknown): StudentQuizDetail | null {
	const parsed = studentQuizDetailSchema.safeParse(raw);
	return parsed.success ? parsed.data : null;
}

/**
 * Router tự luyện (phase 10, #378) — mount cạnh các router học viên khác
 * (`app.route("/api/student", …)`): bootstrapMiddleware bỏ qua /api/student
 * nên router PHẢI tự gắn `createStudentGuard`. Mọi đề lấy từ thư viện
 * `assignment_test` status ready của org đang chọn; attempt tạo ra
 * `mode='practice'`, `assignment_id` NULL (CHECK DB ép `test_id` NOT NULL).
 */
export function studentPracticeRoutes(deps: PracticeRouteDeps) {
	const router = new Hono<StudentEnv>();
	const requireStudent = createStudentGuard(deps);
	const getNow = () => (deps.now ? deps.now() : new Date());

	router.use("/practice", requireStudent);
	router.use("/practice/*", requireStudent);

	// POST start là route ghi duy nhất — cùng guard CSRF/JSON/bodyLimit với
	// quiz domain (factory dùng chung, RT#2).
	const allowedOrigins = Array.isArray(deps.corsOrigin)
		? deps.corsOrigin
		: typeof deps.corsOrigin === "string"
			? [deps.corsOrigin]
			: [];
	router.use(
		"/practice/:testId/attempts",
		createQuizWriteGuard(allowedOrigins),
	);

	/**
	 * GET /api/student/practice?skill=&collection=&part=&type=&band=&q=&page=&facets=1
	 * — catalog đề ready của org đang chọn, phân trang 12 (PRACTICE_CATALOG_PAGE_SIZE).
	 * `q` tìm theo tiêu đề (instr, không LIKE nên ký tự %/_ của học viên
	 * không thành wildcard); `collection` lọc khớp sau trim; `part`/`type`/`band`
	 * giao trên cùng 1 part qua 1 EXISTS duy nhất; `facets=1` trả bộ lọc toàn
	 * catalog `(orgId, skill)` độc lập trang/filter đang chọn.
	 */
	router.get("/practice", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const db: Db = deps.getDb();

		const rawSkill = c.req.query("skill");
		if (
			typeof rawSkill !== "string" ||
			!(PRACTICE_SKILLS as readonly string[]).includes(rawSkill)
		) {
			return invalidParam(c, "invalid skill");
		}
		const skill = rawSkill as PracticeSkill;

		const rawCollection = c.req.query("collection");
		const rawPart = c.req.query("part");
		const rawType = c.req.query("type");
		const rawBand = c.req.query("band");
		const rawQ = c.req.query("q");
		for (const [label, value] of [
			["collection", rawCollection],
			["part", rawPart],
			["type", rawType],
			["band", rawBand],
			["query", rawQ],
		] as const) {
			if (value !== undefined && value.length > PRACTICE_FILTER_MAX_LENGTH) {
				return invalidParam(c, `invalid ${label}`);
			}
		}

		const collection = (rawCollection ?? "").trim();
		const part = (rawPart ?? "").trim();
		const type = (rawType ?? "").trim();
		const band = (rawBand ?? "").trim();
		const q = (rawQ ?? "").trim().toLowerCase();

		const rawPageParam = c.req.query("page");
		const page =
			rawPageParam === undefined ? 1 : parsePracticePageParam(rawPageParam);
		if (page === null) {
			return invalidParam(c, "invalid page");
		}

		const rawFacets = c.req.query("facets");
		const includeFacets = rawFacets === "1" || rawFacets === "true";

		// Đề thư viện (admin xuất bản) chỉ vào catalog sau khi có bản sao org.
		await syncLibraryTestsToOrg(db, orgId, skill);

		const testHeaderFilters: SQL[] = [
			eq(assignmentTest.orgId, orgId),
			...openPracticeTestConditions(orgId, s.id),
			eq(assignmentTest.skill, skill),
		];
		const validPartExists = sql`exists (
			select 1 from ${assignmentTestPart}
			inner join ${assignmentPrompt}
				on ${assignmentPrompt.id} = ${assignmentTestPart.promptId}
				and ${assignmentPrompt.orgId} = ${orgId}
			where ${assignmentTestPart.testId} = ${assignmentTest.id}
		)`;

		const catalogFilters: SQL[] = [...testHeaderFilters];
		if (collection) {
			catalogFilters.push(
				sql`trim(coalesce(${assignmentTest.collection}, '')) = ${collection}`,
			);
		}
		if (q) {
			// instr thay LIKE: ký tự %/_ trong từ khoá học viên không thành
			// wildcard; q đã lowercase nên so khớp không phân biệt hoa/thường.
			catalogFilters.push(sql`instr(lower(${assignmentTest.title}), ${q}) > 0`);
		}

		if (part || band || type) {
			const partConditions: SQL[] = [
				eq(assignmentTestPart.testId, assignmentTest.id),
			];
			if (part) {
				partConditions.push(sql`trim(${assignmentTestPart.part}) = ${part}`);
			}
			if (band) {
				partConditions.push(sql`trim(${assignmentPrompt.band}) = ${band}`);
			}
			if (type) {
				const expandedTypes = expandPracticeTypeFilter(skill, type);
				if (expandedTypes.length > 0) {
					partConditions.push(partMatchesTypeSql(expandedTypes));
				}
			}
			catalogFilters.push(sql`exists (
				select 1 from ${assignmentTestPart}
				inner join ${assignmentPrompt}
					on ${assignmentPrompt.id} = ${assignmentTestPart.promptId}
					and ${assignmentPrompt.orgId} = ${orgId}
				where ${and(...partConditions)}
			)`);
		} else {
			catalogFilters.push(validPartExists);
		}

		const where = and(...catalogFilters);
		const totalQuery = db
			.select({ total: count() })
			.from(assignmentTest)
			.where(where);
		const rowsQuery = db
			.select()
			.from(assignmentTest)
			.where(where)
			.orderBy(desc(assignmentTest.createdAt), desc(assignmentTest.id))
			.limit(PRACTICE_CATALOG_PAGE_SIZE)
			.offset((page - 1) * PRACTICE_CATALOG_PAGE_SIZE);

		let totalRows: Array<{ total: number }>;
		let rows: Array<typeof assignmentTest.$inferSelect>;
		let facets: PracticeCatalogFacets | undefined;

		if (includeFacets) {
			const safeGroups = safeJsonArraySql(assignmentPrompt.groups);
			const safeGroupsLen = safeJsonArrayLengthSql(assignmentPrompt.groups);
			const safeQuestions = safeJsonArraySql(assignmentPrompt.questions);
			const groupTypeExpr = safeElementTypeSql("g");
			const questionTypeExpr = safeElementTypeSql("q");

			const collectionFacetQuery = db
				.selectDistinct({
					collection: sql<string>`trim(${assignmentTest.collection})`,
				})
				.from(assignmentTest)
				.where(
					and(
						...testHeaderFilters,
						validPartExists,
						sql`${assignmentTest.collection} IS NOT NULL AND trim(${assignmentTest.collection}) <> ''`,
					),
				);

			const partFacetQuery = db
				.selectDistinct({
					part: sql<string>`trim(${assignmentTestPart.part})`,
					band: sql<string>`trim(${assignmentPrompt.band})`,
					promptType: sql<string>`trim(${assignmentPrompt.type})`,
					groupTypesJson: sql<string>`(
						select json_group_array(distinct ${groupTypeExpr})
						from json_each(${safeGroups}) as g
						where ${groupTypeExpr} is not null and ${groupTypeExpr} <> ''
					)`,
					questionTypesJson: sql<string>`CASE
						WHEN ${safeGroupsLen} = 0 THEN (
							select json_group_array(distinct ${questionTypeExpr})
							from json_each(${safeQuestions}) as q
							where ${questionTypeExpr} is not null and ${questionTypeExpr} <> ''
						)
						ELSE '[]'
					END`,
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
						eq(assignmentPrompt.orgId, orgId),
					),
				)
				.where(and(...testHeaderFilters));

			const [tRows, pageRows, colRows, partRows] = await db.batch([
				totalQuery,
				rowsQuery,
				collectionFacetQuery,
				partFacetQuery,
			]);
			totalRows = tRows;
			rows = pageRows;
			facets = buildPracticeFacets(skill, colRows, partRows);
		} else {
			const [tRows, pageRows] = await db.batch([totalQuery, rowsQuery]);
			totalRows = tRows;
			rows = pageRows;
		}

		const total = Number(totalRows[0]?.total ?? 0);

		// parts count + lượt nộp gần nhất chỉ cho các đề trên trang hiện tại.
		const testIds = rows.map((row) => row.id);
		const partCounts = new Map<string, number>();
		if (testIds.length > 0) {
			const grouped = await db
				.select({ testId: assignmentTestPart.testId, n: count() })
				.from(assignmentTestPart)
				.where(inArray(assignmentTestPart.testId, testIds))
				.groupBy(assignmentTestPart.testId);
			for (const row of grouped) {
				partCounts.set(row.testId, Number(row.n));
			}
		}
		const lastAttemptByTest = new Map<
			string,
			typeof quizAttempt.$inferSelect
		>();
		if (testIds.length > 0) {
			const attemptRows = await db
				.select()
				.from(quizAttempt)
				.where(
					and(
						eq(quizAttempt.orgId, orgId),
						eq(quizAttempt.studentId, s.id),
						eq(quizAttempt.mode, "practice"),
						eq(quizAttempt.status, "submitted"),
						inArray(quizAttempt.testId, testIds),
					),
				)
				.orderBy(desc(quizAttempt.submittedAt), desc(quizAttempt.id));
			for (const row of attemptRows) {
				// Đã sắp mới nhất trước — lần đầu gặp testId là lượt gần nhất.
				if (row.testId && !lastAttemptByTest.has(row.testId)) {
					lastAttemptByTest.set(row.testId, row);
				}
			}
		}

		const items = rows.map((row) => {
			const lastAttempt = lastAttemptByTest.get(row.id) ?? null;
			const normalizedLimit = normalizeTimeLimitSeconds(row.timeLimitSeconds);
			return {
				testId: row.id,
				title: row.title,
				skill: row.skill as PracticeSkill,
				parts: partCounts.get(row.id) ?? 0,
				collection: row.collection ?? null,
				testGroup: row.testGroup ?? null,
				durationMin:
					normalizedLimit === null
						? null
						: Math.max(1, Math.round(normalizedLimit / 60)),
				lastAttempt: lastAttempt
					? {
							submittedAt: lastAttempt.submittedAt
								? lastAttempt.submittedAt.toISOString()
								: "",
							// Cùng ngữ nghĩa "đã chấm" với toQuizAttemptGrade: cần cả
							// scores lẫn gradedAt.
							status:
								lastAttempt.gradeScores && lastAttempt.gradedAt
									? ("graded" as const)
									: ("submitted" as const),
							score: practiceScoreLabel(lastAttempt, lastAttempt.id, row.skill),
						}
					: null,
			};
		});

		const response: PracticeCatalogResponse = {
			items,
			page,
			pages: Math.max(1, Math.ceil(total / PRACTICE_CATALOG_PAGE_SIZE)),
			total,
			...(facets ? { facets } : {}),
		};
		c.header("Cache-Control", "no-store");
		c.header("Vary", "Cookie, x-student-org-id");
		return c.json(response);
	});

	/**
	 * GET /api/student/practice/:testId/quiz — đề sạch cho take screen, cùng
	 * shape StudentQuizDetail với luồng assignment. `attempt` là lượt ĐANG
	 * LÀM gần nhất (resume); lượt đã nộp KHÔNG trả về ở đây — practice làm
	 * lại được nên client start lượt mới thay vì chặn 409.
	 */
	router.get("/practice/:testId/quiz", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const db: Db = deps.getDb();
		const testId = c.req.param("testId");

		const loaded = await loadPracticeTestForStudent(db, orgId, s.id, testId);
		if (!loaded || loaded.parts.length === 0) {
			return c.json({ error: "test not found" }, 404);
		}

		const [attempt] = loaded.canResume
			? await db
					.select()
					.from(quizAttempt)
					.where(
						and(
							eq(quizAttempt.orgId, orgId),
							eq(quizAttempt.studentId, s.id),
							eq(quizAttempt.testId, testId),
							eq(quizAttempt.mode, "practice"),
							eq(quizAttempt.status, "in_progress"),
						),
					)
					.orderBy(asc(quizAttempt.startedAt), asc(quizAttempt.id))
					.limit(1)
			: [];

		const questions = attempt
			? parseQuizQuestions(attempt.questionsSnapshot, attempt.id)
			: buildMergedQuestions(loaded.parts, testId);
		const speakingMediaRows =
			attempt && loaded.test.skill === "speaking"
				? await loadAttemptMediaList(db, orgId, attempt)
				: [];
		const includeMediaItems = shouldSerializeMediaItems(
			loaded.test.skill,
			c.req.query("mediaV"),
			speakingMediaRows.length,
		);
		const detail = toPracticeQuizDetail(loaded, questions, attempt ?? null, {
			rows: speakingMediaRows,
			includeMediaItems,
		});
		const verified = assertValidDetail(detail);
		if (!verified) {
			// Snapshot/đề hỏng không bao giờ xuống wire dưới shape sai — cùng
			// chính sách guard với luồng assignment (parse fallback []).
			return c.json({ error: "test not found" }, 404);
		}
		c.header("Cache-Control", "no-store");
		c.header("Vary", "Cookie, x-student-org-id");
		c.header("X-Server-Now", getNow().toISOString());
		return c.json(verified);
	});

	/**
	 * GET /api/student/practice/:testId/audio — stream audio Listening của đề
	 * tự luyện (part đầu, ưu tiên R2 `audioKey` rồi `audioUrl`, dùng chung
	 * `serveStudyPackAudio` với luồng assignment).
	 */
	router.get("/practice/:testId/audio", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const db: Db = deps.getDb();
		const testId = c.req.param("testId");

		const loaded = await loadPracticeTestForStudent(db, orgId, s.id, testId);
		const header = loaded?.parts[0]?.prompt;
		if (!header || (!header.audioUrl && !header.audioKey)) {
			return c.json({ error: "audio not found" }, 404);
		}
		return serveStudyPackAudio({
			audioKey: header.audioKey,
			audioUrl: header.audioUrl,
			audioName: header.audioName,
			rangeHeader: c.req.header("Range"),
			ifNoneMatch: c.req.header("If-None-Match"),
			cacheControl: "private, no-cache",
			vary: "Cookie, x-student-org-id",
			getLibraryAudioStore: deps.getLibraryAudioStore,
			fetchExternalAudio: deps.fetchExternalAudio,
		});
	});

	/**
	 * POST /api/student/practice/:testId/attempts — tạo lượt tự luyện
	 * (mode=practice, snapshot đề đầy đủ key lúc start). Idempotent resume:
	 * lượt đang làm → trả lại cùng attemptId (200); KHÔNG có 409 submitted
	 * như luồng assignment vì practice làm lại được (unique index coi NULL
	 * khác nhau, mỗi lượt là 1 row mới).
	 */
	router.post("/practice/:testId/attempts", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const db: Db = deps.getDb();
		const testId = c.req.param("testId");

		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		if (!quizAttemptActionSchema.safeParse(raw).success) {
			return c.json({ error: "invalid body" }, 400);
		}

		const loaded = await loadPracticeTestForStudent(db, orgId, s.id, testId);
		if (!loaded?.canResume || loaded.parts.length === 0) {
			return c.json({ error: "test not found" }, 404);
		}

		const practiceFilter = and(
			eq(quizAttempt.orgId, orgId),
			eq(quizAttempt.studentId, s.id),
			eq(quizAttempt.testId, testId),
			eq(quizAttempt.mode, "practice"),
			eq(quizAttempt.status, "in_progress"),
		);
		const [existing] = await db
			.select({ id: quizAttempt.id })
			.from(quizAttempt)
			.where(practiceFilter)
			.orderBy(asc(quizAttempt.startedAt), asc(quizAttempt.id))
			.limit(1);
		if (existing) {
			const resume: StartPracticeResponse = { attemptId: existing.id };
			return c.json(resume, 200);
		}
		if (!loaded.openForPractice) {
			return c.json({ error: "test not found" }, 404);
		}

		const attemptId = crypto.randomUUID();
		const optionBankSnapshot = buildPracticeOptionBankSnapshot(
			loaded.parts,
			parseQuizOptionBank,
			parseQuizQuestions,
			testId,
			loaded.test.skill,
		);
		const mergedQuestions = buildMergedQuestions(loaded.parts, testId);
		// Giáo viên có thể đổi part giữa lúc đọc và lúc ghi: chỉ tạo lượt làm khi
		// bộ đề vẫn đúng các part vừa chụp, nếu không câu hỏi sẽ lệch bài đọc.
		const partsUnchanged = sql`(SELECT count(*) FROM ${assignmentTestPart} WHERE ${assignmentTestPart.testId} = ${testId}) = ${loaded.parts.length} AND (SELECT count(*) FROM ${assignmentTestPart} WHERE ${assignmentTestPart.testId} = ${testId} AND (${sql.join(
			loaded.parts.map(
				(row) =>
					sql`(${assignmentTestPart.part} = ${row.part} AND ${assignmentTestPart.promptId} = ${row.prompt.id})`,
			),
			sql` OR `,
		)})) = ${loaded.parts.length}`;
		try {
			await db.insert(quizAttempt).values({
				id: attemptId,
				orgId,
				assignmentId: null,
				studentId: s.id,
				testId,
				mode: sql<string>`CASE WHEN ${partsUnchanged} THEN 'practice' ELSE NULL END`,
				questionsSnapshot: JSON.stringify(mergedQuestions),
				totalQuestions: isAutoGradableSkill(loaded.test.skill)
					? mergedQuestions.length
					: 0,
				optionBankSnapshot,
				answers: "{}",
				startedAt: getNow(),
			});
			const created: StartPracticeResponse = startPracticeResponseSchema.parse({
				attemptId,
			});
			return c.json(created, 201);
		} catch (err) {
			// Partial unique index (org_id, student_id, test_id) WHERE
			// mode='practice' AND status='in_progress' bắt request đồng thời:
			// đọc lại bản ghi duy nhất đang mở thay vì trả 500.
			const [raced] = await db
				.select({ id: quizAttempt.id })
				.from(quizAttempt)
				.where(practiceFilter)
				.orderBy(asc(quizAttempt.startedAt), asc(quizAttempt.id))
				.limit(1);
			if (raced) {
				const resumed: StartPracticeResponse =
					startPracticeResponseSchema.parse({ attemptId: raced.id });
				return c.json(resumed, 200);
			}
			if (isConstraintError(err)) {
				return c.json({ error: "test parts changed" }, 409);
			}
			throw err;
		}
	});

	return router;
}
