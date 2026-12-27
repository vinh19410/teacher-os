import { CLASS_SCOPED_ROLE, isClassScopedRole } from "@teacher-os/auth/role";
import { assignment } from "@teacher-os/db/schema/assignment";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import {
	assignmentTest,
	assignmentTestPart,
} from "@teacher-os/db/schema/assignment-test";
import { classTable } from "@teacher-os/db/schema/class";
import { classAssignment } from "@teacher-os/db/schema/class-assignment";
import { classTeacherAssignment } from "@teacher-os/db/schema/class-teacher-assignment";
import { enrollment } from "@teacher-os/db/schema/enrollment";
import { lesson } from "@teacher-os/db/schema/lesson";
import {
	classMaterial,
	lessonMaterial,
	material,
	syllabusLessonMaterial,
} from "@teacher-os/db/schema/material";
import { membership } from "@teacher-os/db/schema/membership";
import {
	type PromptOwnerKind,
	promptOwner,
} from "@teacher-os/db/schema/prompt-owner";
import { quizAttempt } from "@teacher-os/db/schema/quiz-attempt";
import { student } from "@teacher-os/db/schema/student";
import { classStudyPack } from "@teacher-os/db/schema/study-pack";
import {
	syllabus,
	syllabusLesson,
	syllabusModule,
} from "@teacher-os/db/schema/syllabus";
import {
	vocabDeck,
	vocabSuggestion,
	vocabWord,
} from "@teacher-os/db/schema/vocab";
import { vocabLibraryDeck } from "@teacher-os/db/schema/vocab-library";
import { and, eq, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db, KernelCtx } from "../../app";

/**
 * Phạm vi của một giáo viên đứng lớp trong đúng một request. `classIds` là
 * truy vấn con trả về id lớp; mọi điều kiện bên dưới dùng nó nên cùng một điều
 * kiện chạy được cả khi middleware còn chưa biết danh sách lớp lẫn khi handler
 * đã có danh sách.
 */
export interface ClassScope {
	readonly orgId: string;
	readonly userId: string;
	readonly assignedClassIds: readonly string[];
	readonly classIds: SQL;
}

type ScopeOwner = Pick<KernelCtx, "orgId" | "userId">;

/** Danh sách id dưới dạng một tham số duy nhất, không chạm trần 100 của D1. */
export function idListSql(ids: readonly string[]): SQL {
	return sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;
}

/**
 * Lớp được phân công, đọc thẳng từ DB. Nối với `membership` để người đã đổi vai
 * trò hoặc rời trung tâm mất quyền ngay, dù cookie phiên còn ghi vai trò cũ.
 */
function assignedClassIdsSql(owner: ScopeOwner): SQL {
	return sql`(
		SELECT cta.class_id FROM ${classTeacherAssignment} cta
		JOIN ${membership} m ON m.org_id = cta.org_id AND m.user_id = cta.user_id
		JOIN ${classTable} c ON c.id = cta.class_id AND c.org_id = cta.org_id
		WHERE cta.org_id = ${owner.orgId}
			AND cta.user_id = ${owner.userId}
			AND m.role = ${CLASS_SCOPED_ROLE}
	)`;
}

export function buildClassScope(
	owner: ScopeOwner,
	assignedClassIds: readonly string[],
): ClassScope {
	return {
		orgId: owner.orgId,
		userId: owner.userId,
		assignedClassIds,
		classIds: idListSql(assignedClassIds),
	};
}

/**
 * `null` nghĩa là vai trò không bị giới hạn theo lớp. Vai trò bị giới hạn mà
 * chưa qua middleware thì nhận phạm vi rỗng, không bao giờ nhận cả trung tâm.
 */
export function classScopeOf(
	ctx: ScopeOwner & Pick<KernelCtx, "role" | "classScope">,
): ClassScope | null {
	if (!isClassScopedRole(ctx.role)) return null;
	return ctx.classScope ?? buildClassScope(ctx, []);
}

export function inScopeClass(scope: ClassScope, classId: SQLWrapper): SQL {
	return sql`${classId} IN ${scope.classIds}`;
}

/** Học viên đang học hoặc từng học một lớp được phân công. */
export function inScopeStudent(scope: ClassScope, studentId: SQLWrapper): SQL {
	return sql`${studentId} IN (
		SELECT se.student_id FROM ${enrollment} se
		WHERE se.org_id = ${scope.orgId} AND se.class_id IN ${scope.classIds}
	)`;
}

/** Bài làm của lượt giao thuộc lớp được phân công; bài tự luyện không thuộc lớp nào. */
export function inScopeAttempt(
	scope: ClassScope,
	assignmentId: SQLWrapper,
): SQL {
	return sql`${assignmentId} IN (
		SELECT sca.id FROM ${classAssignment} sca
		WHERE sca.org_id = ${scope.orgId} AND sca.class_id IN ${scope.classIds}
	)`;
}

/**
 * Nội dung riêng mà người này xem được: tự soạn hoặc thuộc lớp được phân công.
 * Mục không có dòng sở hữu thuộc kho chung của trung tâm, kể cả khi chính người
 * này từng thêm. Quyền sửa hẹp hơn, xem `canEditOwnedSql`.
 */
function ownedIds(scope: ClassScope, kind: PromptOwnerKind): SQL {
	return sql`(
		SELECT po.item_id FROM ${promptOwner} po
		WHERE po.org_id = ${scope.orgId}
			AND po.kind = ${kind}
			AND po.shared_at IS NULL
			AND (po.owner_user_id = ${scope.userId} OR po.class_id IN ${scope.classIds})
	)`;
}

/** Nội dung riêng của mọi người trong trung tâm, chưa đưa vào kho chung. */
export function privateIds(orgId: string, kind: PromptOwnerKind): SQL {
	return sql`(
		SELECT po.item_id FROM ${promptOwner} po
		WHERE po.org_id = ${orgId} AND po.kind = ${kind} AND po.shared_at IS NULL
	)`;
}

/** Bộ đề thuộc kho chung: không có dòng sở hữu hoặc đã được chia sẻ. */
export function isBankTestSql(orgId: string, testId: SQLWrapper): SQL {
	return sql`${testId} NOT IN ${privateIds(orgId, "test")}`;
}

/** Bộ đề đang chứa ít nhất một đề riêng. */
export function testHasPrivatePromptSql(
	orgId: string,
	testId: SQLWrapper,
): SQL {
	return sql`EXISTS (
		SELECT 1 FROM ${assignmentTestPart} xtp
		WHERE xtp.test_id = ${testId}
			AND xtp.prompt_id IN ${privateIds(orgId, "prompt")}
	)`;
}

/**
 * Bộ đề mở cho mọi học viên tự luyện: không phải nội dung riêng và không chứa đề
 * riêng nào. Trạng thái "ready" chỉ nói bộ đề đã soạn xong, không nói ai được
 * thấy, nên mọi chỗ mở đề theo trạng thái phải kèm điều kiện này.
 */
export function isSharedTestSql(orgId: string, testId: SQLWrapper): SQL {
	return sql`(
		${isBankTestSql(orgId, testId)}
		AND NOT ${testHasPrivatePromptSql(orgId, testId)}
	)`;
}

export function canReadTestSql(scope: ClassScope, testId: SQLWrapper): SQL {
	return sql`(
		${testId} NOT IN ${privateIds(scope.orgId, "test")}
		OR ${testId} IN ${ownedIds(scope, "test")}
	)`;
}

/**
 * Đề đọc được: thuộc kho chung, của mình hoặc của lớp mình, đang giao cho lớp
 * mình, hoặc nằm trong một bộ đề đọc được.
 */
export function canReadPromptSql(scope: ClassScope, promptId: SQLWrapper): SQL {
	return sql`(
		${promptId} NOT IN ${privateIds(scope.orgId, "prompt")}
		OR ${promptId} IN ${ownedIds(scope, "prompt")}
		OR ${promptId} IN (
			SELECT pca.prompt_id FROM ${classAssignment} pca
			WHERE pca.org_id = ${scope.orgId} AND pca.class_id IN ${scope.classIds}
		)
		OR ${promptId} IN (
			SELECT ptp.prompt_id FROM ${assignmentTestPart} ptp
			JOIN ${assignmentTest} pt ON pt.id = ptp.test_id
			WHERE pt.org_id = ${scope.orgId} AND ${canReadTestSql(scope, sql`pt.id`)}
		)
	)`;
}

/**
 * Đề đang giao cho lớp ngoài phạm vi, hoặc nằm trong bộ đề của lớp đó. Bộ đề không
 * gắn lớp nào phải loại ra trước: với người chưa có lớp, `classIds` rỗng nên
 * `NULL NOT IN` cho kết quả đúng.
 */
function promptUsedOutsideSql(scope: ClassScope, promptId: SQL): SQL {
	return sql`(
		EXISTS (
			SELECT 1 FROM ${classAssignment} oca
			WHERE oca.prompt_id = ${promptId}
				AND oca.org_id = ${scope.orgId}
				AND oca.class_id NOT IN ${scope.classIds}
		)
		OR EXISTS (
			SELECT 1 FROM ${assignmentTestPart} otp
			JOIN ${promptOwner} oto ON oto.kind = 'test' AND oto.item_id = otp.test_id
			WHERE otp.prompt_id = ${promptId}
				AND oto.org_id = ${scope.orgId}
				AND oto.class_id IS NOT NULL
				AND oto.class_id NOT IN ${scope.classIds}
		)
	)`;
}

/**
 * Bộ đề được giao bằng cách giao từng đề trong bộ. Chỉ xét đề riêng, vì đề kho
 * chung vốn được giao cho nhiều lớp mà không làm bộ đề thuộc các lớp đó.
 */
function testUsedOutsideSql(scope: ClassScope, testId: SQL): SQL {
	return sql`EXISTS (
		SELECT 1 FROM ${assignmentTestPart} otp
		JOIN ${classAssignment} oca ON oca.prompt_id = otp.prompt_id
		WHERE otp.test_id = ${testId}
			AND otp.prompt_id IN ${privateIds(scope.orgId, "prompt")}
			AND oca.org_id = ${scope.orgId}
			AND oca.class_id NOT IN ${scope.classIds}
	)`;
}

/**
 * Tài liệu đang gắn vào lớp, buổi học hoặc giáo trình của lớp ngoài phạm vi. Giáo
 * trình mẫu không gắn lớp nào nên không tính là của lớp khác.
 */
function materialUsedOutsideSql(scope: ClassScope, materialId: SQL): SQL {
	return sql`(
		EXISTS (
			SELECT 1 FROM ${classMaterial} ocm
			WHERE ocm.material_id = ${materialId}
				AND ocm.org_id = ${scope.orgId}
				AND ocm.class_id NOT IN ${scope.classIds}
		)
		OR EXISTS (
			SELECT 1 FROM ${lessonMaterial} olm
			WHERE olm.material_id = ${materialId}
				AND olm.org_id = ${scope.orgId}
				AND olm.class_id NOT IN ${scope.classIds}
		)
		OR EXISTS (
			SELECT 1 FROM ${syllabusLessonMaterial} osm
			JOIN ${syllabusLesson} osl ON osl.id = osm.syllabus_lesson_id
			JOIN ${syllabusModule} omo ON omo.id = osl.module_id
			JOIN ${syllabus} osy ON osy.id = omo.syllabus_id
			WHERE osm.material_id = ${materialId}
				AND osy.org_id = ${scope.orgId}
				AND osy.class_id IS NOT NULL
				AND osy.class_id NOT IN ${scope.classIds}
		)
	)`;
}

function studyPackUsedOutsideSql(scope: ClassScope, packId: SQL): SQL {
	return sql`EXISTS (
		SELECT 1 FROM ${classStudyPack} osp
		WHERE osp.pack_id = ${packId}
			AND osp.org_id = ${scope.orgId}
			AND osp.class_id NOT IN ${scope.classIds}
	)`;
}

/** Lớp thường dùng bản sao riêng; chỉ lớp cũ còn trỏ thẳng vào giáo trình mẫu. */
function syllabusUsedOutsideSql(scope: ClassScope, syllabusId: SQL): SQL {
	return sql`EXISTS (
		SELECT 1 FROM ${classTable} osc
		WHERE osc.syllabus_id = ${syllabusId}
			AND osc.org_id = ${scope.orgId}
			AND osc.id NOT IN ${scope.classIds}
	)`;
}

function deckUsedOutsideSql(scope: ClassScope, deckId: SQL): SQL {
	return sql`EXISTS (
		SELECT 1 FROM ${vocabDeck} odk
		WHERE odk.id = ${deckId}
			AND odk.class_id IS NOT NULL
			AND odk.class_id NOT IN ${scope.classIds}
	)`;
}

const USED_OUTSIDE_SQL: Record<
	PromptOwnerKind,
	(scope: ClassScope, itemId: SQL) => SQL
> = {
	prompt: promptUsedOutsideSql,
	test: testUsedOutsideSql,
	material: materialUsedOutsideSql,
	study_pack: studyPackUsedOutsideSql,
	syllabus: syllabusUsedOutsideSql,
	vocab_deck: deckUsedOutsideSql,
};

/**
 * Sửa, xóa, đổi trạng thái được: nội dung riêng của mình hoặc của lớp mình, và
 * mọi lớp mà nội dung thuộc về hay đang được giao đều là lớp được phân công. Rời
 * một lớp thì vẫn xem được bài mình soạn, nhưng không sửa được bài lớp đó đang
 * dùng.
 */
export function canEditOwnedSql(
	scope: ClassScope,
	kind: PromptOwnerKind,
	itemId: SQLWrapper,
): SQL {
	return sql`${itemId} IN (
		SELECT eo.item_id FROM ${promptOwner} eo
		WHERE eo.org_id = ${scope.orgId}
			AND eo.kind = ${kind}
			AND eo.shared_at IS NULL
			AND (
				eo.class_id IN ${scope.classIds}
				OR (eo.class_id IS NULL AND eo.owner_user_id = ${scope.userId})
			)
			AND NOT ${USED_OUTSIDE_SQL[kind](scope, sql`eo.item_id`)}
	)`;
}

/**
 * Tài liệu đọc được: thuộc kho chung, của mình hoặc của lớp mình, hoặc đang gắn
 * vào lớp, buổi học, giáo trình của lớp mình.
 */
export function canReadMaterialSql(
	scope: ClassScope,
	materialId: SQLWrapper,
): SQL {
	return sql`(
		${materialId} NOT IN ${privateIds(scope.orgId, "material")}
		OR ${materialId} IN ${ownedIds(scope, "material")}
		OR ${materialId} IN (
			SELECT cm.material_id FROM ${classMaterial} cm
			WHERE cm.org_id = ${scope.orgId} AND cm.class_id IN ${scope.classIds}
		)
		OR ${materialId} IN (
			SELECT lm.material_id FROM ${lessonMaterial} lm
			WHERE lm.org_id = ${scope.orgId} AND lm.class_id IN ${scope.classIds}
		)
		OR ${materialId} IN (
			SELECT slm.material_id FROM ${syllabusLessonMaterial} slm
			JOIN ${syllabusLesson} sl ON sl.id = slm.syllabus_lesson_id
			JOIN ${syllabusModule} sm ON sm.id = sl.module_id
			JOIN ${syllabus} sy ON sy.id = sm.syllabus_id
			WHERE sy.org_id = ${scope.orgId} AND sy.class_id IN ${scope.classIds}
		)
	)`;
}

/** Bộ từ không gắn lớp là kho chung; bộ gắn lớp chỉ thuộc giáo viên lớp đó. */
export function canReadDeckSql(scope: ClassScope, classId: SQLWrapper): SQL {
	return sql`(${classId} IS NULL OR ${inScopeClass(scope, classId)})`;
}

/** Gợi ý từ vựng: cả học viên lẫn bộ từ được gợi ý đều phải thuộc phạm vi. */
export function canReadSuggestionSql(
	scope: ClassScope,
	columns: { studentId: SQLWrapper; deckId: SQLWrapper },
): SQL {
	return sql`(
		${inScopeStudent(scope, columns.studentId)}
		AND ${columns.deckId} IN ${readableDeckIds(scope)}
	)`;
}

function readableDeckIds(scope: ClassScope): SQL {
	return sql`(
		SELECT rd.id FROM ${vocabDeck} rd
		WHERE rd.org_id = ${scope.orgId} AND ${canReadDeckSql(scope, sql`rd.class_id`)}
	)`;
}

/**
 * Lượt ôn từ của bộ từ đọc được hoặc của thư viện. Lượt ôn của bộ đã xóa không
 * còn biết thuộc lớp nào nên không tính.
 */
export function canReadReviewLogSql(
	scope: ClassScope,
	deckId: SQLWrapper,
): SQL {
	return sql`(
		${deckId} IN ${readableDeckIds(scope)}
		OR ${deckId} IN (SELECT ld.id FROM ${vocabLibraryDeck} ld)
	)`;
}

/**
 * Loại ID mà route nhận vào. Mỗi loại có một cách phân giải về lớp được phân
 * công trong `SCOPED_ID_RESOLVERS`.
 */
export type ScopedIdKind =
	| "class"
	| "student"
	| "lesson"
	| "class-assignment"
	| "attempt"
	| "student-assignment"
	| "prompt-read"
	| "prompt-edit"
	| "test-edit"
	| "prompt-audio-file"
	| "material-read"
	| "material-edit"
	| "deck-read"
	| "deck-edit"
	| "word-read"
	| "word-edit"
	| "suggestion";

/** `allowed`: id có trong kết quả thì được. `denied`: id có trong kết quả thì chặn. */
interface ScopedIdResolver {
	result: "allowed" | "denied";
	query(db: Db, scope: ClassScope, ids: readonly string[]): BatchItem<"sqlite">;
}

/** Tên file trong khóa `assignment-audio/<org>/<file>`. */
const promptAudioFileName = sql<string>`substr(${assignmentPrompt.audioKey}, 18 + instr(substr(${assignmentPrompt.audioKey}, 18), '/'))`;

const inIds = (column: SQLWrapper, ids: readonly string[]) =>
	sql`${column} IN ${idListSql(ids)}`;

/**
 * Giới hạn đã chấp nhận: `report` và `assignment` kiểu cũ không có cột lớp nên
 * chỉ phân giải theo học viên. Hai giáo viên đứng lớp cùng dạy một học viên ở hai
 * lớp khác nhau đều thấy báo cáo và bài tập cũ của học viên đó.
 */
const SCOPED_ID_RESOLVERS: Record<ScopedIdKind, ScopedIdResolver> = {
	class: {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: classTable.id })
				.from(classTable)
				.where(
					and(
						inIds(classTable.id, ids),
						eq(classTable.orgId, scope.orgId),
						inScopeClass(scope, classTable.id),
					),
				),
	},
	student: {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: student.id })
				.from(student)
				.where(
					and(
						inIds(student.id, ids),
						eq(student.orgId, scope.orgId),
						inScopeStudent(scope, student.id),
					),
				),
	},
	lesson: {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: lesson.id })
				.from(lesson)
				.where(
					and(
						inIds(lesson.id, ids),
						eq(lesson.orgId, scope.orgId),
						inScopeClass(scope, lesson.classId),
					),
				),
	},
	"class-assignment": {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: classAssignment.id })
				.from(classAssignment)
				.where(
					and(
						inIds(classAssignment.id, ids),
						eq(classAssignment.orgId, scope.orgId),
						inScopeClass(scope, classAssignment.classId),
					),
				),
	},
	attempt: {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: quizAttempt.id })
				.from(quizAttempt)
				.where(
					and(
						inIds(quizAttempt.id, ids),
						eq(quizAttempt.orgId, scope.orgId),
						inScopeAttempt(scope, quizAttempt.assignmentId),
					),
				),
	},
	"student-assignment": {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: assignment.id })
				.from(assignment)
				.where(
					and(
						inIds(assignment.id, ids),
						eq(assignment.orgId, scope.orgId),
						inScopeStudent(scope, assignment.studentId),
					),
				),
	},
	"prompt-read": {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: assignmentPrompt.id })
				.from(assignmentPrompt)
				.where(
					and(
						inIds(assignmentPrompt.id, ids),
						eq(assignmentPrompt.orgId, scope.orgId),
						canReadPromptSql(scope, assignmentPrompt.id),
					),
				),
	},
	"prompt-edit": {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: assignmentPrompt.id })
				.from(assignmentPrompt)
				.where(
					and(
						inIds(assignmentPrompt.id, ids),
						eq(assignmentPrompt.orgId, scope.orgId),
						canEditOwnedSql(scope, "prompt", assignmentPrompt.id),
					),
				),
	},
	"test-edit": {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: assignmentTest.id })
				.from(assignmentTest)
				.where(
					and(
						inIds(assignmentTest.id, ids),
						eq(assignmentTest.orgId, scope.orgId),
						canEditOwnedSql(scope, "test", assignmentTest.id),
					),
				),
	},
	/**
	 * File vừa tải lên chưa gắn đề nào nên chỉ người tải biết id (UUID ngẫu
	 * nhiên). Khi file đã gắn đề thì phải đọc được ít nhất một đề dùng nó. So
	 * theo tên file: khóa của file tải lên trước khi gộp vẫn mang mã nơi cũ.
	 */
	"prompt-audio-file": {
		result: "denied",
		query: (db, scope, fileIds) =>
			db
				.select({ id: promptAudioFileName })
				.from(assignmentPrompt)
				.where(
					and(
						inIds(promptAudioFileName, fileIds),
						sql`NOT EXISTS (
							SELECT 1 FROM ${assignmentPrompt} visible
							WHERE visible.org_id = ${scope.orgId}
								AND visible.audio_key = ${assignmentPrompt.audioKey}
								AND ${canReadPromptSql(scope, sql`visible.id`)}
						)`,
					),
				),
	},
	"material-read": {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: material.id })
				.from(material)
				.where(
					and(
						inIds(material.id, ids),
						eq(material.orgId, scope.orgId),
						canReadMaterialSql(scope, material.id),
					),
				),
	},
	"material-edit": {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: material.id })
				.from(material)
				.where(
					and(
						inIds(material.id, ids),
						eq(material.orgId, scope.orgId),
						canEditOwnedSql(scope, "material", material.id),
					),
				),
	},
	"deck-read": {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: vocabDeck.id })
				.from(vocabDeck)
				.where(
					and(
						inIds(vocabDeck.id, ids),
						eq(vocabDeck.orgId, scope.orgId),
						canReadDeckSql(scope, vocabDeck.classId),
					),
				),
	},
	"deck-edit": {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: vocabDeck.id })
				.from(vocabDeck)
				.where(
					and(
						inIds(vocabDeck.id, ids),
						eq(vocabDeck.orgId, scope.orgId),
						inScopeClass(scope, vocabDeck.classId),
					),
				),
	},
	"word-read": {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: vocabWord.id })
				.from(vocabWord)
				.innerJoin(vocabDeck, eq(vocabDeck.id, vocabWord.deckId))
				.where(
					and(
						inIds(vocabWord.id, ids),
						eq(vocabDeck.orgId, scope.orgId),
						canReadDeckSql(scope, vocabDeck.classId),
					),
				),
	},
	"word-edit": {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: vocabWord.id })
				.from(vocabWord)
				.innerJoin(vocabDeck, eq(vocabDeck.id, vocabWord.deckId))
				.where(
					and(
						inIds(vocabWord.id, ids),
						eq(vocabDeck.orgId, scope.orgId),
						inScopeClass(scope, vocabDeck.classId),
					),
				),
	},
	suggestion: {
		result: "allowed",
		query: (db, scope, ids) =>
			db
				.select({ id: vocabSuggestion.id })
				.from(vocabSuggestion)
				.where(
					and(
						inIds(vocabSuggestion.id, ids),
						eq(vocabSuggestion.orgId, scope.orgId),
						canReadSuggestionSql(scope, vocabSuggestion),
					),
				),
	},
};

export interface ScopedIdRequest {
	readonly kind: ScopedIdKind;
	readonly id: string;
}

function readIds(rows: unknown): string[] {
	if (!Array.isArray(rows))
		throw new Error("class scope: kết quả không hợp lệ");
	return rows.flatMap((row: { id?: unknown }) =>
		typeof row.id === "string" ? [row.id] : [],
	);
}

export type ScopeResolution =
	| { status: "ok"; scope: ClassScope }
	| { status: "denied"; request: ScopedIdRequest }
	| { status: "not-a-member" };

/**
 * Đọc tư cách thành viên, các lớp được phân công và phân giải mọi ID của request
 * trong một lượt gọi D1. Vai trò trong phiên có thể cũ vài phút, nên người đã
 * rời trung tâm hoặc đổi vai trò nhận `not-a-member` thay vì vẫn đọc được kho
 * chung và bài mình soạn.
 */
export async function resolveClassScope(
	db: Db,
	owner: ScopeOwner,
	requests: readonly ScopedIdRequest[],
): Promise<ScopeResolution> {
	const pending: ClassScope = {
		...buildClassScope(owner, []),
		classIds: assignedClassIdsSql(owner),
	};
	const idsByKind = new Map<ScopedIdKind, Set<string>>();
	for (const { kind, id } of requests) {
		const ids = idsByKind.get(kind) ?? new Set<string>();
		ids.add(id);
		idsByKind.set(kind, ids);
	}
	const kinds = [...idsByKind.keys()];

	const [memberRows, assignedRows, ...resolvedRows] = await db.batch([
		db
			.select({ id: membership.id })
			.from(membership)
			.where(
				and(
					eq(membership.orgId, owner.orgId),
					eq(membership.userId, owner.userId),
					eq(membership.role, CLASS_SCOPED_ROLE),
				),
			),
		db
			.select({ id: classTable.id })
			.from(classTable)
			.where(
				and(
					eq(classTable.orgId, owner.orgId),
					inScopeClass(pending, classTable.id),
				),
			)
			.orderBy(classTable.id),
		...kinds.map((kind) =>
			SCOPED_ID_RESOLVERS[kind].query(db, pending, [
				...(idsByKind.get(kind) ?? []),
			]),
		),
	]);

	if (readIds(memberRows).length === 0) return { status: "not-a-member" };

	const foundByKind = new Map(
		kinds.map((kind, index) => [kind, new Set(readIds(resolvedRows[index]))]),
	);
	const denied = requests.find(({ kind, id }) => {
		const found = foundByKind.get(kind)?.has(id) ?? false;
		return SCOPED_ID_RESOLVERS[kind].result === "allowed" ? !found : found;
	});
	if (denied) return { status: "denied", request: denied };
	return {
		status: "ok",
		scope: buildClassScope(owner, readIds(assignedRows)),
	};
}
