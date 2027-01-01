import {
	ASSIGNMENT_PROMPT_ERROR_CODES,
	ASSIGNMENT_TEST_OTHER_SKILL,
	ASSIGNMENT_TEST_OTHER_SLOTS,
	type AssignmentPromptReplace,
	type AssignmentPromptReplaceResponse,
	type AssignmentPromptUsage,
	CLASS_ASSIGNMENT_ERROR_CODES,
} from "@teacher-os/api/contracts";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import {
	assignmentTest,
	assignmentTestPart,
} from "@teacher-os/db/schema/assignment-test";
import { classTable } from "@teacher-os/db/schema/class";
import {
	classAssignment,
	classAssignmentTarget,
} from "@teacher-os/db/schema/class-assignment";
import { gradingFeedbackAudioDraft } from "@teacher-os/db/schema/grading-feedback-audio-draft";
import { promptOwner } from "@teacher-os/db/schema/prompt-owner";
import { quizAttempt } from "@teacher-os/db/schema/quiz-attempt";
import { quizAttemptMedia } from "@teacher-os/db/schema/quiz-attempt-media";
import {
	classStudyPack,
	studyPack,
	studyPackItem,
} from "@teacher-os/db/schema/study-pack";
import {
	and,
	asc,
	eq,
	inArray,
	isNull,
	notLike,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../../app";
import { isBankTestSql } from "../access/class-scope";
import { deletedContentOwnerCleanup } from "../access/content-ownership";
import {
	findPrivatePrompts,
	hasPrivatePromptSql,
	privatePromptsFailure,
} from "../access/private-prompts";
import type { MediaStore } from "../media-store";
import {
	type AssignmentPromptMediaDeps,
	type AssignmentServiceFailure,
	type AssignmentServiceResult,
	scheduleUnreferencedAudioCleanup,
	unreferencedDraftPromptFilter,
} from "./assignment-service";
import {
	hasValidPromptOptionBank,
	isConstraintError,
} from "./class-assignment-service";

export interface ReplacePromptDeps extends AssignmentPromptMediaDeps {
	/** Bucket file bài làm của học viên, khác với kho audio của đề. */
	getMediaStore?: () => MediaStore | undefined;
}

/** Lượt giao (alias `ca`) đã có bài nộp: cùng luật với thu hồi bài tập. */
const assignmentSubmittedSql = sql`(
	EXISTS (
		SELECT 1 FROM ${classAssignmentTarget} cat_s
		WHERE cat_s.assignment_id = ca.id
			AND cat_s.submitted_at IS NOT NULL
			AND cat_s.student_id NOT LIKE 'demo-student:%'
	)
	OR EXISTS (
		SELECT 1 FROM ${quizAttempt} qa_s
		WHERE qa_s.assignment_id = ca.id
			AND qa_s.status = 'submitted'
			AND qa_s.student_id NOT LIKE 'demo-student:%'
	)
)`;

const inProgressCountSql = sql`(
	SELECT count(*) FROM ${quizAttempt} qa_p
	WHERE qa_p.assignment_id = ca.id
		AND qa_p.status <> 'submitted'
		AND qa_p.student_id NOT LIKE 'demo-student:%'
)`;

function ownPromptFilter(orgId: string, promptId: string): SQL | undefined {
	return and(
		eq(assignmentPrompt.id, promptId),
		eq(assignmentPrompt.orgId, orgId),
		isNull(assignmentPrompt.libraryRef),
		notLike(assignmentPrompt.id, "demo-prompt:%"),
	);
}

/** Mọi nơi đang gắn một đề của trung tâm; `null` khi đề không thuộc trung tâm. */
export async function loadPromptUsage(
	db: Db,
	orgId: string,
	promptId: string,
): Promise<AssignmentPromptUsage | null> {
	const [prompt] = await db
		.select({ id: assignmentPrompt.id })
		.from(assignmentPrompt)
		.where(ownPromptFilter(orgId, promptId))
		.limit(1);
	if (!prompt) return null;

	const [assignmentRows, testRows, packRows] = await Promise.all([
		db.all<{
			id: string;
			class_id: string;
			class_name: string;
			session_date: string | null;
			due: string;
			pack_title: string | null;
			locked: number;
			in_progress: number;
		}>(sql`
			SELECT ca.id AS id, ca.class_id AS class_id, c.name AS class_name,
				ca.session_date AS session_date, ca.due AS due, csp.title AS pack_title,
				${assignmentSubmittedSql} AS locked, ${inProgressCountSql} AS in_progress
			FROM ${classAssignment} ca
			INNER JOIN ${classTable} c ON c.id = ca.class_id
			LEFT JOIN ${classStudyPack} csp ON csp.id = ca.class_study_pack_id
			WHERE ca.prompt_id = ${promptId} AND ca.org_id = ${orgId}
			ORDER BY c.name, ca.due, ca.id
		`),
		db
			.select({
				id: assignmentTestPart.id,
				title: assignmentTest.title,
				part: assignmentTestPart.part,
				locked: sql<number>`EXISTS (SELECT 1 FROM ${quizAttempt} qa_t WHERE qa_t.org_id = ${orgId} AND qa_t.test_id = ${assignmentTest.id})`,
			})
			.from(assignmentTestPart)
			.innerJoin(
				assignmentTest,
				and(
					eq(assignmentTest.id, assignmentTestPart.testId),
					eq(assignmentTest.orgId, orgId),
				),
			)
			.where(eq(assignmentTestPart.promptId, promptId))
			.orderBy(asc(assignmentTest.title), asc(assignmentTestPart.position)),
		// Không lọc theo trung tâm của bộ: giáo viên đặt được đề của mình vào bộ
		// hệ thống (org_id IS NULL) và lệnh xóa đề cũng tính các bộ đó.
		db
			.select({
				id: studyPackItem.id,
				title: studyPack.title,
				packOrgId: studyPack.orgId,
				dayIndex: studyPackItem.dayIndex,
			})
			.from(studyPackItem)
			.innerJoin(studyPack, eq(studyPack.id, studyPackItem.packId))
			.where(
				and(
					eq(studyPackItem.sourceKind, "org_prompt"),
					eq(studyPackItem.sourceId, promptId),
				),
			)
			.orderBy(asc(studyPack.title), asc(studyPackItem.dayIndex)),
	]);

	return {
		classAssignments: assignmentRows.map((row) => ({
			id: row.id,
			classId: row.class_id,
			className: row.class_name,
			sessionDate: row.session_date,
			due: row.due,
			studyPackTitle: row.pack_title,
			locked: Number(row.locked) === 1,
			inProgressCount: Number(row.in_progress),
		})),
		tests: testRows.map((row) => ({
			...row,
			locked: Number(row.locked) === 1,
		})),
		studyPacks: packRows.map(({ packOrgId, title, ...row }) => ({
			...row,
			title: packOrgId === null || packOrgId === orgId ? title : null,
		})),
	};
}

/**
 * Bản nháp đang nằm ở một nơi dùng chung mà lệnh thay thế sẽ chuyển: Self Study
 * Plan, hoặc bộ đề kho chung chưa có lượt làm. Bộ đề riêng của một người khác chủ
 * đề thay thế cũng tính: người đó sẽ đọc được đề riêng của đồng nghiệp.
 */
function movesSharedContentSql(
	orgId: string,
	promptId: string,
	replacementId: string,
): SQL {
	return sql`(
		EXISTS (
			SELECT 1 FROM ${studyPackItem} spi_s
			WHERE spi_s.source_kind = 'org_prompt' AND spi_s.source_id = ${promptId}
		)
		OR EXISTS (
			SELECT 1 FROM ${assignmentTestPart} tp_s
			JOIN ${assignmentTest} t_s ON t_s.id = tp_s.test_id
			WHERE tp_s.prompt_id = ${promptId}
				AND t_s.org_id = ${orgId}
				AND (
					${isBankTestSql(orgId, sql`t_s.id`)}
					OR EXISTS (
						SELECT 1 FROM ${promptOwner} test_mark
						JOIN ${promptOwner} new_mark ON new_mark.kind = 'prompt' AND new_mark.item_id = ${replacementId}
						WHERE test_mark.kind = 'test' AND test_mark.item_id = t_s.id
							AND test_mark.owner_user_id IS NOT new_mark.owner_user_id
					)
				)
				AND NOT EXISTS (
					SELECT 1 FROM ${quizAttempt} qa_ts
					WHERE qa_ts.org_id = ${orgId} AND qa_ts.test_id = t_s.id
				)
		)
	)`;
}

/**
 * Bài thay thế đã nằm ở một phần khác của chính bộ đề tự do đang chứa bản nháp,
 * hoặc của chính lần giao bộ đề đó: chuyển sang nó thì một đề nằm ở hai phần. Bộ theo kỹ năng không gặp, vì mỗi
 * phần chỉ nhận đề đúng phần đó.
 */
function duplicatesInTestSql(
	orgId: string,
	promptId: string,
	replacementId: string,
): SQL {
	return sql`(EXISTS (
		SELECT 1 FROM ${assignmentTestPart} tp_old
		JOIN ${assignmentTestPart} tp_new
			ON tp_new.test_id = tp_old.test_id AND tp_new.prompt_id = ${replacementId}
		JOIN ${assignmentTest} t_d ON t_d.id = tp_old.test_id
		WHERE tp_old.prompt_id = ${promptId}
			AND t_d.org_id = ${orgId}
			AND t_d.skill = ${ASSIGNMENT_TEST_OTHER_SKILL}
			AND NOT EXISTS (
				SELECT 1 FROM ${quizAttempt} qa_d
				WHERE qa_d.org_id = ${orgId} AND qa_d.test_id = t_d.id
			)
	) OR EXISTS (
		SELECT 1 FROM ${classAssignment} ca
		JOIN ${classAssignment} ca_new
			ON ca_new.class_id = ca.class_id
			AND ca_new.test_delivery_key = ca.test_delivery_key
			AND ca_new.prompt_id = ${replacementId}
		WHERE ca.prompt_id = ${promptId}
			AND ca.org_id = ${orgId}
			AND NOT ${assignmentSubmittedSql}
	))`;
}

function usageTotal(usage: AssignmentPromptUsage): number {
	return (
		usage.classAssignments.length + usage.tests.length + usage.studyPacks.length
	);
}

function conflict(
	code: (typeof ASSIGNMENT_PROMPT_ERROR_CODES)[keyof typeof ASSIGNMENT_PROMPT_ERROR_CODES],
	error: string,
): AssignmentServiceFailure {
	return { ok: false, status: 409, error, code };
}

/** Đọc trạng thái hiện tại và trả lỗi nghiệp vụ đầu tiên chặn việc thay thế. */
async function checkReplaceable(
	db: Db,
	orgId: string,
	promptId: string,
	input: AssignmentPromptReplace,
): Promise<
	AssignmentServiceResult<{
		replacement: { id: string; title: string; part: string; plain: boolean };
	}>
> {
	const [[prompt], [replacement], usage] = await Promise.all([
		db
			.select({
				status: assignmentPrompt.status,
				skill: assignmentPrompt.skill,
			})
			.from(assignmentPrompt)
			.where(ownPromptFilter(orgId, promptId))
			.limit(1),
		db
			.select({
				id: assignmentPrompt.id,
				title: assignmentPrompt.title,
				status: assignmentPrompt.status,
				skill: assignmentPrompt.skill,
				part: assignmentPrompt.part,
				type: assignmentPrompt.type,
				questions: assignmentPrompt.questions,
				optionBank: assignmentPrompt.optionBank,
				writingPart: assignmentPrompt.writingPart,
				libraryRef: assignmentPrompt.libraryRef,
			})
			.from(assignmentPrompt)
			.where(ownPromptFilter(orgId, input.replacementId))
			.limit(1),
		loadPromptUsage(db, orgId, promptId),
	]);
	if (!prompt || !usage) {
		return { ok: false, status: 404, error: "prompt not found" };
	}
	if (prompt.status !== "draft") {
		return conflict(
			ASSIGNMENT_PROMPT_ERROR_CODES.DELETE_NOT_DRAFT,
			"only draft prompts can be replaced",
		);
	}

	const openAssignments = usage.classAssignments.filter((row) => !row.locked);
	const openTests = usage.tests.filter((row) => !row.locked);
	const openTotal =
		openAssignments.length + openTests.length + usage.studyPacks.length;
	if (openTotal === 0 && usageTotal(usage) > 0) {
		return conflict(
			ASSIGNMENT_PROMPT_ERROR_CODES.REPLACEMENT_LOCKED,
			"every usage already has student work",
		);
	}

	// Bộ đề tự do nhận mọi đề; bộ theo kỹ năng chỉ nhận đề đúng phần, không kèm
	// Writing.
	const presetTests = openTests.filter(
		(row) => !ASSIGNMENT_TEST_OTHER_SLOTS.includes(row.part),
	);
	const [duplicate] = await db.all<{ found: number }>(
		sql`SELECT ${duplicatesInTestSql(orgId, promptId, input.replacementId)} AS found`,
	);
	const plain = replacement?.writingPart === null;
	const needsPlain =
		presetTests.length > 0 ||
		usage.studyPacks.length > 0 ||
		openAssignments.some((row) => row.studyPackTitle !== null);
	if (
		!replacement ||
		replacement.id === promptId ||
		replacement.status !== "ready" ||
		replacement.skill !== prompt.skill ||
		presetTests.some((row) => row.part !== replacement.part) ||
		(needsPlain && !plain) ||
		Number(duplicate?.found) === 1
	) {
		return {
			ok: false,
			status: 400,
			error: "replacement prompt cannot be used here",
			code: ASSIGNMENT_PROMPT_ERROR_CODES.REPLACEMENT_INVALID,
		};
	}
	if (!hasValidPromptOptionBank(replacement)) {
		return {
			ok: false,
			status: 400,
			error: "prompt option bank incomplete",
			code: CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_OPTION_BANK_INVALID,
		};
	}
	const privatePrompts = await findPrivatePrompts(
		db,
		orgId,
		[replacement.id],
		movesSharedContentSql(orgId, promptId, replacement.id),
	);
	if (privatePrompts.length > 0) return privatePromptsFailure(privatePrompts);
	const inProgress = openAssignments.reduce(
		(total, row) => total + row.inProgressCount,
		0,
	);
	if (inProgress > input.confirmedInProgressCount) {
		return conflict(
			ASSIGNMENT_PROMPT_ERROR_CODES.REPLACEMENT_IN_PROGRESS,
			"more students started than were confirmed",
		);
	}
	return {
		ok: true,
		data: {
			replacement: {
				id: replacement.id,
				title: replacement.title,
				part: replacement.part,
				plain,
			},
		},
	};
}

/**
 * Chuyển mọi nơi đang dùng một bản nháp sang bài thay thế rồi xóa bản nháp,
 * tất cả trong một `db.batch` (không chia nhỏ: lỗi ở bất kỳ câu nào phải trả
 * lại cả bản làm dở). Lượt giao đã có bài nộp và bộ đề đã có lượt làm giữ đề
 * cũ, vì attempt chỉ chụp câu hỏi còn bài đọc/audio đọc từ đề đang gắn; khi đó
 * bản nháp cũng được giữ. Mỗi câu lệnh tự kiểm lại điều kiện để chịu được học
 * viên bắt đầu hoặc nộp bài song song.
 */
export async function replaceAssignmentPrompt(
	db: Db,
	orgId: string,
	promptId: string,
	input: AssignmentPromptReplace,
	deps?: ReplacePromptDeps,
): Promise<AssignmentServiceResult<AssignmentPromptReplaceResponse>> {
	const check = await checkReplaceable(db, orgId, promptId, input);
	if (!check.ok) return check;
	const { replacement } = check.data;

	const openAssignmentIds = sql`(
		SELECT ca.id FROM ${classAssignment} ca
		WHERE ca.prompt_id = ${promptId}
			AND ca.org_id = ${orgId}
			AND NOT ${assignmentSubmittedSql}
	)`;
	const guard = sql`(
		EXISTS (
			SELECT 1 FROM ${assignmentPrompt} ap_old
			WHERE ap_old.id = ${promptId}
				AND ap_old.org_id = ${orgId}
				AND ap_old.status = 'draft'
		)
		AND EXISTS (
			SELECT 1 FROM ${assignmentPrompt} ap_new
			WHERE ap_new.id = ${replacement.id}
				AND ap_new.org_id = ${orgId}
				AND ap_new.status = 'ready'
				AND (ap_new.writing_part IS NULL) = ${replacement.plain ? 1 : 0}
		)
		AND (
			SELECT count(*) FROM ${quizAttempt} qa_c
			WHERE qa_c.assignment_id IN ${openAssignmentIds}
				AND qa_c.status <> 'submitted'
				AND qa_c.student_id NOT LIKE 'demo-student:%'
		) <= ${input.confirmedInProgressCount}
		AND NOT ${duplicatesInTestSql(orgId, promptId, replacement.id)}
		AND NOT (
			${hasPrivatePromptSql(orgId, [replacement.id])}
			AND ${movesSharedContentSql(orgId, promptId, replacement.id)}
		)
	)`;
	const openAttemptIds = db
		.select({ id: quizAttempt.id })
		.from(quizAttempt)
		.where(sql`${quizAttempt.assignmentId} IN ${openAssignmentIds}`);

	// Các bảng con còn lại của quiz_attempt không giữ khóa file nên để FK cascade.
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		db
			.delete(gradingFeedbackAudioDraft)
			.where(
				and(
					inArray(gradingFeedbackAudioDraft.attemptId, openAttemptIds),
					guard,
				),
			)
			.returning({ key: gradingFeedbackAudioDraft.audioKey }),
		db
			.delete(quizAttemptMedia)
			.where(and(inArray(quizAttemptMedia.attemptId, openAttemptIds), guard))
			.returning({ key: quizAttemptMedia.mediaKey }),
		db
			.delete(quizAttempt)
			.where(
				and(sql`${quizAttempt.assignmentId} IN ${openAssignmentIds}`, guard),
			)
			.returning({
				id: quizAttempt.id,
				studentId: quizAttempt.studentId,
				mediaKey: quizAttempt.mediaKey,
				feedbackAudioKey: quizAttempt.feedbackAudioKey,
			}),
		db
			.update(classAssignment)
			.set({ promptId: replacement.id, title: replacement.title })
			.where(and(sql`${classAssignment.id} IN ${openAssignmentIds}`, guard))
			.returning({ id: classAssignment.id }),
		db
			.update(assignmentTestPart)
			.set({ promptId: replacement.id })
			.where(
				and(
					eq(assignmentTestPart.promptId, promptId),
					or(
						inArray(assignmentTestPart.part, [...ASSIGNMENT_TEST_OTHER_SLOTS]),
						and(
							eq(assignmentTestPart.part, replacement.part),
							sql`${replacement.plain ? 1 : 0} = 1`,
						),
					),
					sql`${assignmentTestPart.testId} IN (
						SELECT t.id FROM ${assignmentTest} t
						WHERE t.org_id = ${orgId}
							AND NOT EXISTS (
								SELECT 1 FROM ${quizAttempt} qa_t
								WHERE qa_t.org_id = ${orgId} AND qa_t.test_id = t.id
							)
					)`,
					guard,
				),
			)
			.returning({ id: assignmentTestPart.id }),
		db
			.update(studyPackItem)
			.set({ sourceId: replacement.id })
			.where(
				and(
					eq(studyPackItem.sourceKind, "org_prompt"),
					eq(studyPackItem.sourceId, promptId),
					sql`${replacement.plain ? 1 : 0} = 1`,
					guard,
				),
			)
			.returning({ id: studyPackItem.id }),
		db
			.delete(assignmentPrompt)
			.where(and(unreferencedDraftPromptFilter(orgId, promptId), guard))
			.returning({
				id: assignmentPrompt.id,
				audioKey: assignmentPrompt.audioKey,
			}),
		deletedContentOwnerCleanup(db, orgId, "prompt", promptId),
	];

	let results: unknown[];
	try {
		results = await db.batch(statements);
	} catch (error) {
		// Unique index duy nhất có thể trùng là (pack, day, kind, source).
		if (isConstraintError(error)) {
			return conflict(
				ASSIGNMENT_PROMPT_ERROR_CODES.REPLACEMENT_CONFLICT,
				"replacement is already in the same study pack day",
			);
		}
		throw error;
	}

	const [audioDrafts, media, attempts, assignments, parts, items, deleted] =
		results as [
			{ key: string | null }[],
			{ key: string }[],
			{
				id: string;
				studentId: string;
				mediaKey: string | null;
				feedbackAudioKey: string | null;
			}[],
			{ id: string }[],
			{ id: string }[],
			{ id: string }[],
			{ id: string; audioKey: string | null }[],
		];
	const updated = assignments.length + parts.length + items.length;
	const deletedPrompt = deleted[0];
	if (updated === 0 && !deletedPrompt) {
		// Trạng thái đổi giữa lúc kiểm và lúc ghi: đọc lại để trả đúng lý do.
		const recheck = await checkReplaceable(db, orgId, promptId, input);
		return recheck.ok
			? conflict(
					ASSIGNMENT_PROMPT_ERROR_CODES.REPLACEMENT_LOCKED,
					"usage changed while replacing",
				)
			: recheck;
	}

	// Bản làm dở bị xóa hẳn: giữ dấu vết để khôi phục đúng dòng từ bản sao lưu.
	console.info("[assignments] draft prompt replaced", {
		orgId,
		promptId,
		replacementId: replacement.id,
		promptDeleted: Boolean(deletedPrompt),
		classAssignmentIds: assignments.map((row) => row.id),
		testPartIds: parts.map((row) => row.id),
		studyPackItemIds: items.map((row) => row.id),
		deletedAttemptIds: attempts.map((row) => row.id),
	});

	const store = deps?.getMediaStore?.();
	const mediaKeys = [
		...new Set(
			[
				...audioDrafts.map((row) => row.key),
				...media.map((row) => row.key),
				...attempts.flatMap((row) => [row.mediaKey, row.feedbackAudioKey]),
			].filter((key): key is string => Boolean(key)),
		),
	];
	if (store && mediaKeys.length > 0) {
		const cleanup = Promise.all(
			mediaKeys.map((key) =>
				store.delete(key).catch((error: unknown) => {
					console.error("[assignments] replace media cleanup failed", {
						key,
						error,
					});
				}),
			),
		);
		if (deps?.runInBackground) deps.runInBackground(cleanup);
		else await cleanup;
	}
	if (deletedPrompt) {
		scheduleUnreferencedAudioCleanup(db, deletedPrompt.audioKey, deps);
	}

	let skipped = 0;
	if (!deletedPrompt) {
		const remaining = await loadPromptUsage(db, orgId, promptId);
		skipped = remaining ? usageTotal(remaining) : 0;
	}
	return {
		ok: true,
		data: {
			id: promptId,
			updated,
			skipped,
			deleted: deletedPrompt ? 1 : 0,
			deletedDraftCount: attempts.filter(
				(row) => !row.studentId.startsWith("demo-student:"),
			).length,
		},
	};
}
