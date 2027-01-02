/**
 * Org-scoped kernel snapshot loader — shared by the kernel routes and the
 * assignments sub-router (kept in its own module to avoid a circular import
 * between the two route files).
 */
import {
	ASSIGNMENT_WORD_BANK_ITEM_MAX,
	ASSIGNMENT_WORD_BANK_MAX,
	CLASS_TYPES,
	type ClassType,
	type EnrollmentPaymentStatus,
	type KernelLessonRow,
	type KernelSnapshot,
	normalizeClassLevel,
	type RecordingSource,
} from "@teacher-os/api/contracts";
import { sanitizeAnswerSetKeys } from "@teacher-os/api/lib/grade-quiz";
import {
	AUTO_GRADABLE_SKILLS,
	hasGradableTask,
} from "@teacher-os/api/lib/ielts-band";
import { normalizeObjectiveScore } from "@teacher-os/api/lib/objective-score";
import { readShadowingTiming } from "@teacher-os/api/lib/shadowing";
import {
	isMaterialKind,
	type SyllabusBankMaterialRef,
} from "@teacher-os/api/material-contracts";
import { isTuitionMilestoneLocked } from "@teacher-os/api/tuition-milestone";
import { canAccessFinance } from "@teacher-os/auth/role";
import { assignment } from "@teacher-os/db/schema/assignment";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import {
	assignmentTest,
	assignmentTestPart,
} from "@teacher-os/db/schema/assignment-test";
import { center } from "@teacher-os/db/schema/center";
import { classTable } from "@teacher-os/db/schema/class";
import {
	classAssignment,
	classAssignmentTarget,
} from "@teacher-os/db/schema/class-assignment";
import { classSession } from "@teacher-os/db/schema/class-session";
import { classSessionMeeting } from "@teacher-os/db/schema/class-session-meeting";
import { enrollment } from "@teacher-os/db/schema/enrollment";
import { invoice } from "@teacher-os/db/schema/invoice";
import { attendanceAbsenceShift, lesson } from "@teacher-os/db/schema/lesson";
import {
	material,
	syllabusLessonMaterial,
} from "@teacher-os/db/schema/material";
import { notificationRecord } from "@teacher-os/db/schema/notification-record";
import { orgEvent } from "@teacher-os/db/schema/org-event";
import {
	holidaySessionCancel,
	holidaySessionShift,
	organizationHoliday,
	organizationHolidayClass,
} from "@teacher-os/db/schema/organization-holiday";
import type { PromptOwnerKind } from "@teacher-os/db/schema/prompt-owner";
import { quizAttempt } from "@teacher-os/db/schema/quiz-attempt";
import { sessionPackage } from "@teacher-os/db/schema/session-package";
import { student } from "@teacher-os/db/schema/student";
import {
	syllabus,
	syllabusLesson,
	syllabusModule,
} from "@teacher-os/db/schema/syllabus";
import { teacherUiMode } from "@teacher-os/db/schema/teacher-ui-mode";
import {
	vocabDeck,
	vocabGroup,
	vocabSuggestion,
	vocabWord,
} from "@teacher-os/db/schema/vocab";
import {
	and,
	asc,
	desc,
	eq,
	inArray,
	isNull,
	notLike,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import type { Db, KernelCtx } from "../app";
import {
	type ClassScope,
	canReadDeckSql,
	canReadMaterialSql,
	canReadPromptSql,
	canReadSuggestionSql,
	canReadSyllabusSql,
	canReadTestSql,
	classScopeOf,
	inScopeClass,
	inScopeStudent,
} from "../lib/access/class-scope";
import {
	buildContentOwnersQuery,
	toContentOwnership,
} from "../lib/access/content-ownership";
import { describeExamLocks } from "../lib/assignments/exam-release";
import { testDeliveryOf } from "../lib/assignments/test-delivery";
import { buildClassPaidQuery } from "../lib/milestone-lock";
import { isOpeningStudentNotified } from "../lib/notifications/templates";
import { toQuizAttemptGrade } from "../lib/quiz-grade";
import { isHistoryStudent } from "../lib/students/listed-students";
import { resolveTeacherUiMode } from "../lib/teacher-ui-mode";
import {
	buildCommentBankQuery,
	buildNotifsQuery,
	buildReportsQuery,
} from "./reporting/loaders";

/** Shared explicit projection for the list endpoint and kernel snapshot. */
export function buildInvoicesQuery(db: Db, orgId: string) {
	return db
		.select({
			id: invoice.id,
			studentId: invoice.studentId,
			due: invoice.due,
			note: invoice.note,
			enrollmentId: invoice.enrollmentId,
			amount: invoice.amount,
			status: invoice.status,
			date: invoice.date,
			type: invoice.type,
			method: invoice.method,
			paidAmount: invoice.paidAmount,
			createdAt: invoice.createdAt,
		})
		.from(invoice)
		.innerJoin(
			student,
			and(eq(invoice.studentId, student.id), eq(invoice.orgId, student.orgId)),
		)
		.where(eq(invoice.orgId, orgId))
		.orderBy(asc(invoice.createdAt), asc(invoice.id));
}

function mapInvoiceRow(
	row: Awaited<ReturnType<typeof buildInvoicesQuery>>[number],
): KernelSnapshot["invoices"][number] {
	// #343 — `timestamp_ms` lands as a JS Date; the wire convention is an
	// explicit ISO string (same as the other createdAt projections below).
	return {
		...row,
		createdAt: row.createdAt.toISOString(),
	};
}

export async function loadInvoices(
	db: Db,
	orgId: string,
): Promise<KernelSnapshot["invoices"]> {
	const rows = await buildInvoicesQuery(db, orgId);
	return rows.map(mapInvoiceRow);
}

/** Sự kiện vận hành của org (TOS-14 / #447) — tách riêng khỏi lesson. */
export function buildEventsQuery(db: Db, orgId: string) {
	return db
		.select()
		.from(orgEvent)
		.where(eq(orgEvent.orgId, orgId))
		.orderBy(asc(orgEvent.date), asc(orgEvent.startTime), asc(orgEvent.id));
}

function mapEventRow(
	row: Awaited<ReturnType<typeof buildEventsQuery>>[number],
): NonNullable<KernelSnapshot["events"]>[number] {
	return {
		id: row.id,
		title: row.title,
		date: row.date,
		startTime: row.startTime,
		endTime: row.endTime,
		note: row.note,
		createdByUserId: row.createdByUserId,
		createdAt: row.createdAt.toISOString(),
	};
}

export async function loadEvents(
	db: Db,
	orgId: string,
): Promise<KernelSnapshot["events"]> {
	const rows = await buildEventsQuery(db, orgId);
	return rows.map(mapEventRow);
}

/**
 * `class.skills` is a JSON array string; corrupted or legacy values fall
 * back to an empty array so the snapshot shape stays `string[]`.
 */
function parseSkills(raw: string): string[] {
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed)
			? parsed.filter((s) => typeof s === "string")
			: [];
	} catch {
		return [];
	}
}

/** Phase-04 FR1 — pin guard: a valid pin is an object with numeric 0–100
 * percents; anything else (legacy rows, corrupt JSON) falls back to null so
 * the snapshot shape stays `pin | null` (never `undefined` — the web shape
 * guards check for null). */
export function parsePin(raw: unknown): { x: number; y: number } | null {
	if (!raw || typeof raw !== "object") return null;
	const record = raw as Record<string, unknown>;
	const { x, y } = record;
	return typeof x === "number" &&
		Number.isFinite(x) &&
		x >= 0 &&
		x <= 100 &&
		typeof y === "number" &&
		Number.isFinite(y) &&
		y >= 0 &&
		y <= 100
		? { x, y }
		: null;
}

export function parseQuestions(
	raw: string,
	rowId: string,
): KernelSnapshot["assignmentPrompts"][number]["questions"] {
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) {
			console.warn(
				`[kernel] invalid assignment prompt questions JSON for row ${rowId}`,
			);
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
						// Per-question type (#286) — forward như pin: write path persist
						// field này trong cùng JSON, đây là read path duy nhất; strip nó
						// thì mọi edit/Apply qua test-builder xoá âm thầm type đã soạn.
						type:
							typeof record.type === "string" && record.type.trim().length > 0
								? record.type.trim()
								: null,
						// Phase-04 FR7 — forward the pin or the image labels vanish on
						// the first reload (the write path persists them inside this
						// same JSON; this destructure is the only read path).
						pin: parsePin(record.pin),
						// TOS-26 (#472): forward explanation khi có để giải thích đáp án
						// không bị rơi lúc load snapshot ngân hàng đề.
						...(typeof record.explanation === "string"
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
		console.warn(
			`[kernel] invalid assignment prompt questions JSON for row ${rowId}`,
		);
		return [];
	}
}

/** Phase-02 FR7 — same guard style as parseQuestions: legacy rows carry the
 * `"[]"` column default; corrupted JSON or non-string items fall back to []
 * so the snapshot shape stays `string[]`. */
export function parseOptionBank(
	raw: string,
	rowId: string,
): KernelSnapshot["assignmentPrompts"][number]["optionBank"] {
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) {
			console.warn(
				`[kernel] invalid assignment prompt option bank JSON for row ${rowId}`,
			);
			return [];
		}
		// Read-path defense in depth: the contract caps banks at 8 on write;
		// a corrupt row with more items would render empty `bankLabel`s.
		return parsed
			.filter((item): item is string => typeof item === "string")
			.slice(0, 8);
	} catch {
		console.warn(
			`[kernel] invalid assignment prompt option bank JSON for row ${rowId}`,
		);
		return [];
	}
}

/** Parse and sanitize `word_bank` JSON column with length and item bounds. */
export function parseWordBank(
	raw: string | null | undefined,
	rowId = "unknown",
): string[] {
	if (!raw || raw === "[]") return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) {
			console.warn(
				`[kernel] invalid assignment prompt word bank JSON for row ${rowId}`,
			);
			return [];
		}
		const out: string[] = [];
		for (const item of parsed) {
			if (typeof item !== "string") continue;
			const trimmed = item.trim();
			if (!trimmed) continue;
			out.push(
				trimmed.length > ASSIGNMENT_WORD_BANK_ITEM_MAX
					? trimmed.slice(0, ASSIGNMENT_WORD_BANK_ITEM_MAX).trim()
					: trimmed,
			);
			if (out.length >= ASSIGNMENT_WORD_BANK_MAX) break;
		}
		return out;
	} catch {
		console.warn(
			`[kernel] invalid assignment prompt word bank JSON for row ${rowId}`,
		);
		return [];
	}
}

/** DB text column guard: unknown type values fall back to "ielts". */
const knownClassTypes = new Set<string>(CLASS_TYPES);

/**
 * Người đang xem snapshot. `role` và `userId` bắt buộc: thiếu vai trò mà đoán
 * là giáo viên thì một lời gọi quên truyền sẽ trả dữ liệu cả trung tâm.
 */
export interface SnapshotViewer {
	role: string;
	userId: string;
	classScope?: ClassScope;
	now?: Date;
}

export function snapshotViewer(ctx: KernelCtx, now?: Date): SnapshotViewer {
	return {
		role: ctx.role ?? "",
		userId: ctx.userId,
		...(ctx.classScope ? { classScope: ctx.classScope } : {}),
		...(now ? { now } : {}),
	};
}

/**
 * Nhãn đóng phí của từng cặp học viên–lớp, không kèm số tiền. Còn một hóa đơn
 * chưa đóng đủ thì là `unpaid`; cặp không có hóa đơn nào thì không có dòng.
 */
function buildPaymentStatusQuery(db: Db, scope: ClassScope) {
	return db
		.select({
			classId: enrollment.classId,
			studentId: enrollment.studentId,
			unpaidCount: sql<number>`sum(${invoice.status} <> 'paid')`
				.mapWith(Number)
				.as("unpaid_count"),
		})
		.from(invoice)
		.innerJoin(
			enrollment,
			and(
				eq(enrollment.id, invoice.enrollmentId),
				eq(enrollment.orgId, invoice.orgId),
			),
		)
		.where(
			and(
				eq(invoice.orgId, scope.orgId),
				inScopeClass(scope, enrollment.classId),
			),
		)
		.groupBy(enrollment.classId, enrollment.studentId);
}

/** Shared by the kernel routes and the assignments sub-router. */
export async function loadSnapshot(
	db: Db,
	orgId: string,
	viewer: SnapshotViewer,
): Promise<KernelSnapshot> {
	const viewerRole = viewer.role;
	const financeAllowed = canAccessFinance(viewerRole);
	const now = viewer.now ?? new Date();
	const scope = classScopeOf({ orgId, ...viewer });
	/** Không có phạm vi lớp thì không thêm điều kiện nào vào câu truy vấn. */
	const scoped = (condition: (scope: ClassScope) => SQL): SQL | undefined =>
		scope ? condition(scope) : undefined;
	const inClasses = (classId: SQLWrapper) =>
		scoped((s) => inScopeClass(s, classId));
	const ofStudents = (studentId: SQLWrapper) =>
		scoped((s) => inScopeStudent(s, studentId));
	const visibleSyllabusIds = (s: ClassScope) => sql`(
		SELECT vs.id FROM ${syllabus} vs
		WHERE vs.org_id = ${orgId}
			AND ${canReadSyllabusSql(s, { id: sql`vs.id`, classId: sql`vs.class_id` })}
	)`;
	// #960: gộp toàn bộ query đọc snapshot vào 1 db.batch([...]) duy nhất
	// để giảm D1 HTTP round-trips từ 31 xuống 1. ClassAssignment header nằm
	// trước target & submittedAttemptRows trong cùng batch để giữ đúng thứ tự
	// đọc tuần tự (#208) trên cùng snapshot primary.
	const baseQueries = [
		db
			.select()
			.from(student)
			.where(
				and(
					eq(student.orgId, orgId),
					notLike(student.id, "demo-student:%"),
					ofStudents(student.id),
				),
			)
			.orderBy(asc(student.createdAt)),
		db
			.select()
			.from(classTable)
			.where(and(eq(classTable.orgId, orgId), inClasses(classTable.id)))
			.orderBy(asc(classTable.createdAt)),
		db
			.select()
			.from(enrollment)
			.where(and(eq(enrollment.orgId, orgId), inClasses(enrollment.classId)))
			.orderBy(asc(enrollment.createdAt)),
		db
			.select({
				id: sessionPackage.id,
				enrollmentId: sessionPackage.enrollmentId,
				classId: enrollment.classId,
				studentId: sessionPackage.studentId,
				total: sessionPackage.total,
				price: sessionPackage.price,
				mode: sessionPackage.mode,
				start: sessionPackage.start,
				expiry: sessionPackage.expiry,
				status: sessionPackage.status,
				createdAt: sessionPackage.createdAt,
			})
			.from(sessionPackage)
			// LEFT JOIN (issue #104): parked packages have no enrollment yet but
			// must still reach the snapshot; classId then comes out null. The
			// org predicate on the join keeps a hypothetical cross-org
			// enrollment_id from leaking a classId across tenants.
			.leftJoin(
				enrollment,
				and(
					eq(sessionPackage.enrollmentId, enrollment.id),
					eq(enrollment.orgId, sessionPackage.orgId),
				),
			)
			.where(
				and(eq(sessionPackage.orgId, orgId), inClasses(enrollment.classId)),
			)
			.orderBy(asc(sessionPackage.createdAt)),
		db
			.select()
			.from(syllabus)
			.where(
				and(
					eq(syllabus.orgId, orgId),
					scoped((s) => sql`${syllabus.id} IN ${visibleSyllabusIds(s)}`),
				),
			)
			.orderBy(asc(syllabus.createdAt)),
		db
			.select()
			.from(syllabusModule)
			.where(
				and(
					eq(syllabusModule.orgId, orgId),
					scoped(
						(s) =>
							sql`${syllabusModule.syllabusId} IN ${visibleSyllabusIds(s)}`,
					),
				),
			)
			.orderBy(asc(syllabusModule.position), asc(syllabusModule.createdAt)),
		db
			.select()
			.from(syllabusLesson)
			.where(
				and(
					eq(syllabusLesson.orgId, orgId),
					scoped(
						(s) => sql`${syllabusLesson.moduleId} IN (
				SELECT vm.id FROM ${syllabusModule} vm
				WHERE vm.syllabus_id IN ${visibleSyllabusIds(s)}
			)`,
					),
				),
			)
			.orderBy(asc(syllabusLesson.position), asc(syllabusLesson.createdAt)),
		db
			.select()
			.from(lesson)
			.where(and(eq(lesson.orgId, orgId), inClasses(lesson.classId)))
			.orderBy(asc(lesson.day), asc(lesson.time), asc(lesson.createdAt)),
		db
			.select()
			.from(assignment)
			.where(and(eq(assignment.orgId, orgId), ofStudents(assignment.studentId)))
			.orderBy(asc(assignment.createdAt)),
		db
			.select()
			.from(assignmentPrompt)
			.where(
				and(
					eq(assignmentPrompt.orgId, orgId),
					notLike(assignmentPrompt.id, "demo-prompt:%"),
					sql`likely(${assignmentPrompt.libraryRef} IS NULL)`,
					scoped((s) => canReadPromptSql(s, assignmentPrompt.id)),
				),
			)
			.orderBy(asc(assignmentPrompt.createdAt), asc(assignmentPrompt.id)),
		buildReportsQuery(db, orgId, scope),
		buildNotifsQuery(db, orgId, scope),
		buildCommentBankQuery(db, orgId),
		db
			.select()
			.from(assignmentTest)
			.where(
				and(
					eq(assignmentTest.orgId, orgId),
					notLike(assignmentTest.id, "demo-test:%"),
					scoped((s) => canReadTestSql(s, assignmentTest.id)),
				),
			)
			.orderBy(asc(assignmentTest.createdAt), asc(assignmentTest.id)),
		db
			.select({
				testId: assignmentTestPart.testId,
				promptId: assignmentTestPart.promptId,
				part: assignmentTestPart.part,
				position: assignmentTestPart.position,
				qStartOverride: assignmentTestPart.qStartOverride,
			})
			.from(assignmentTestPart)
			// Org scope qua join với test (part không có orgId — schema
			// phase-01); KHÔNG join prompt: DTO test không nhúng
			// passage/transcript, UI tự tra assignmentPrompts theo promptId.
			.innerJoin(
				assignmentTest,
				eq(assignmentTestPart.testId, assignmentTest.id),
			)
			.where(
				and(
					eq(assignmentTest.orgId, orgId),
					notLike(assignmentTest.id, "demo-test:%"),
					scoped((s) => canReadTestSql(s, assignmentTest.id)),
				),
			)
			.orderBy(asc(assignmentTestPart.position)),
		db
			.select()
			.from(vocabGroup)
			.where(eq(vocabGroup.orgId, orgId))
			.orderBy(asc(vocabGroup.createdAt), asc(vocabGroup.id)),
		db
			.select()
			.from(vocabDeck)
			.where(
				and(
					eq(vocabDeck.orgId, orgId),
					scoped((s) => canReadDeckSql(s, vocabDeck)),
				),
			)
			.orderBy(asc(vocabDeck.createdAt), asc(vocabDeck.id)),
		db
			.select({
				deckId: vocabWord.deckId,
				wordCount: sql<number>`count(*)`.mapWith(Number),
			})
			.from(vocabWord)
			.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
			.where(
				and(
					eq(vocabDeck.orgId, orgId),
					scoped((s) => canReadDeckSql(s, vocabDeck)),
				),
			)
			.groupBy(vocabWord.deckId),
		db
			.select({
				id: vocabSuggestion.id,
				deckId: vocabSuggestion.deckId,
				studentId: vocabSuggestion.studentId,
				note: vocabSuggestion.note,
				createdAt: vocabSuggestion.createdAt,
			})
			.from(vocabSuggestion)
			.where(
				and(
					eq(vocabSuggestion.orgId, orgId),
					eq(vocabSuggestion.status, "pending"),
					scoped((s) => canReadSuggestionSql(s, vocabSuggestion)),
				),
			)
			.orderBy(asc(vocabSuggestion.createdAt), asc(vocabSuggestion.id)),
		db
			.select({
				id: organizationHoliday.id,
				name: organizationHoliday.name,
				fromDate: organizationHoliday.fromDate,
				toDate: organizationHoliday.toDate,
				scope: organizationHoliday.scope,
				mode: organizationHoliday.mode,
			})
			.from(organizationHoliday)
			.where(
				and(
					eq(organizationHoliday.orgId, orgId),
					scoped(
						(s) => sql`(
							${organizationHoliday.scope} <> 'classes'
							OR ${organizationHoliday.id} IN (
								SELECT hc.holiday_id FROM ${organizationHolidayClass} hc
								WHERE hc.class_id IN ${s.classIds}
							)
						)`,
					),
				),
			)
			.orderBy(asc(organizationHoliday.fromDate)),
		db
			.select({
				holidayId: holidaySessionShift.holidayId,
				classId: holidaySessionShift.classId,
				originalDate: holidaySessionShift.originalDate,
				makeupDate: holidaySessionShift.makeupDate,
			})
			.from(holidaySessionShift)
			.where(
				and(
					eq(holidaySessionShift.orgId, orgId),
					inClasses(holidaySessionShift.classId),
				),
			),
		db
			.select({
				holidayId: holidaySessionCancel.holidayId,
				classId: holidaySessionCancel.classId,
				date: holidaySessionCancel.date,
			})
			.from(holidaySessionCancel)
			.where(
				and(
					eq(holidaySessionCancel.orgId, orgId),
					inClasses(holidaySessionCancel.classId),
				),
			),
		buildEventsQuery(db, orgId),
		db
			.select()
			.from(classSession)
			.where(
				and(eq(classSession.orgId, orgId), inClasses(classSession.classId)),
			)
			.orderBy(asc(classSession.date)),
		db
			.select()
			.from(classSessionMeeting)
			.where(
				and(
					eq(classSessionMeeting.orgId, orgId),
					inClasses(classSessionMeeting.classId),
				),
			)
			.orderBy(asc(classSessionMeeting.date)),
		// #655: links tài liệu ngân hàng trên bài học giáo trình — đọc một lần
		// cho cả template lẫn copy của lớp, projection teacher-safe.
		db
			.select({
				syllabusLessonId: syllabusLessonMaterial.syllabusLessonId,
				position: syllabusLessonMaterial.position,
				id: material.id,
				title: material.title,
				description: material.description,
				kind: material.kind,
				url: material.url,
				mimeType: material.mimeType,
				sizeBytes: material.sizeBytes,
				originalName: material.originalName,
			})
			.from(syllabusLessonMaterial)
			.innerJoin(
				material,
				and(
					eq(material.id, syllabusLessonMaterial.materialId),
					eq(material.orgId, orgId),
				),
			)
			.where(
				and(
					eq(syllabusLessonMaterial.orgId, orgId),
					scoped((s) => canReadMaterialSql(s, material.id)),
					scoped(
						(s) => sql`${syllabusLessonMaterial.syllabusLessonId} IN (
							SELECT vl.id FROM ${syllabusLesson} vl
							JOIN ${syllabusModule} vlm ON vlm.id = vl.module_id
							WHERE vlm.syllabus_id IN ${visibleSyllabusIds(s)}
						)`,
					),
				),
			)
			.orderBy(
				asc(syllabusLessonMaterial.syllabusLessonId),
				asc(syllabusLessonMaterial.position),
				asc(syllabusLessonMaterial.createdAt),
			),
		db
			.selectDistinct({
				refId: notificationRecord.refId,
				studentId: notificationRecord.studentId,
				channels: notificationRecord.channels,
			})
			.from(notificationRecord)
			.where(
				and(
					eq(notificationRecord.orgId, orgId),
					eq(notificationRecord.eventType, "class_opening_confirmed"),
					eq(notificationRecord.refType, "class"),
					inClasses(notificationRecord.refId),
				),
			),
		// #977: leftJoin assignmentPrompt (không lọc libraryRef) với projection tường
		// minh để tính hasGradableTask ngay cả khi prompt được materialize từ thư viện.
		db
			.select({
				id: classAssignment.id,
				classId: classAssignment.classId,
				promptId: classAssignment.promptId,
				title: classAssignment.title,
				due: classAssignment.due,
				dueAt: classAssignment.dueAt,
				targetScope: classAssignment.targetScope,
				note: classAssignment.note,
				sessionDate: classAssignment.sessionDate,
				availableAt: classAssignment.availableAt,
				testDeliveryKey: classAssignment.testDeliveryKey,
				testTitle: classAssignment.testTitle,
				testPosition: classAssignment.testPosition,
				createdAt: classAssignment.createdAt,
				promptSkill: assignmentPrompt.skill,
				promptWritingPart: assignmentPrompt.writingPart,
			})
			.from(classAssignment)
			.leftJoin(
				assignmentPrompt,
				and(
					eq(assignmentPrompt.id, classAssignment.promptId),
					eq(assignmentPrompt.orgId, orgId),
				),
			)
			.where(
				and(
					eq(classAssignment.orgId, orgId),
					isNull(classAssignment.classStudyPackId),
					inClasses(classAssignment.classId),
				),
			)
			.orderBy(desc(classAssignment.createdAt), desc(classAssignment.id)),
		db
			.select({
				id: classAssignmentTarget.id,
				orgId: classAssignmentTarget.orgId,
				assignmentId: classAssignmentTarget.assignmentId,
				studentId: classAssignmentTarget.studentId,
				submittedAt: classAssignmentTarget.submittedAt,
			})
			.from(classAssignmentTarget)
			.innerJoin(
				classAssignment,
				and(
					eq(classAssignment.id, classAssignmentTarget.assignmentId),
					eq(classAssignment.orgId, orgId),
					isNull(classAssignment.classStudyPackId),
					inClasses(classAssignment.classId),
				),
			)
			.where(
				and(
					eq(classAssignmentTarget.orgId, orgId),
					notLike(classAssignmentTarget.studentId, "demo-student:%"),
				),
			),
		// Trạng thái chấm theo target: chỉ attempt đã nộp của LUỢT GIAO, không kéo
		// essay/answers/questionsSnapshot về Node.js. Phase 10 (#378): attempt
		// `mode='practice'` không gắn target và không được lọt bảng điểm lớp.
		// #533: loại trừ bài bộ đề tự học (`isNull(classAssignment.classStudyPackId)`) ở tầng SQL.
		// #977: chỉ đánh giá JSON1 trên kỹ năng tự chấm và đếm phần tử `type = 'object'`
		// để khớp 100% `parseQuizQuestions` mà không đọc overflow page bài Writing/Speaking.
		db
			.select({
				id: quizAttempt.id,
				assignmentId: quizAttempt.assignmentId,
				studentId: quizAttempt.studentId,
				submittedAt: quizAttempt.submittedAt,
				gradeScores: quizAttempt.gradeScores,
				gradeScale: quizAttempt.gradeScale,
				gradedAt: quizAttempt.gradedAt,
				correctCount: quizAttempt.correctCount,
				totalQuestions: sql<number>`CASE
				WHEN ${inArray(assignmentPrompt.skill, [...AUTO_GRADABLE_SKILLS])} THEN
					CASE
						WHEN ${quizAttempt.totalQuestions} IS NOT NULL THEN ${quizAttempt.totalQuestions}
						WHEN ${quizAttempt.questionsSnapshot} IN ('', '[]') THEN 0
						WHEN json_valid(${quizAttempt.questionsSnapshot}) = 1 THEN
							CASE
								WHEN json_type(${quizAttempt.questionsSnapshot}) = 'array' THEN
									(SELECT COUNT(*) FROM json_each(${quizAttempt.questionsSnapshot}) AS je WHERE je.type = 'object')
								ELSE 0
							END
						ELSE 0
					END
				ELSE 0
			END`
					.mapWith(Number)
					.as("total_questions"),
			})
			.from(quizAttempt)
			.innerJoin(
				classAssignment,
				and(
					eq(classAssignment.id, quizAttempt.assignmentId),
					eq(classAssignment.orgId, orgId),
					isNull(classAssignment.classStudyPackId),
					inClasses(classAssignment.classId),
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
					eq(quizAttempt.orgId, orgId),
					eq(quizAttempt.status, "submitted"),
					eq(quizAttempt.mode, "assignment"),
					notLike(quizAttempt.studentId, "demo-student:%"),
				),
			),
		db
			.select({
				id: attendanceAbsenceShift.id,
				classId: attendanceAbsenceShift.classId,
				enrollmentId: attendanceAbsenceShift.enrollmentId,
				sourceLessonId: attendanceAbsenceShift.sourceLessonId,
				makeupLessonId: attendanceAbsenceShift.makeupLessonId,
				originalDate: attendanceAbsenceShift.originalDate,
				makeupDate: attendanceAbsenceShift.makeupDate,
			})
			.from(attendanceAbsenceShift)
			.where(
				and(
					eq(attendanceAbsenceShift.orgId, orgId),
					inClasses(attendanceAbsenceShift.classId),
				),
			),
		db
			.select({
				assignmentId: quizAttempt.assignmentId,
				count: sql<number>`count(*)`.mapWith(Number),
			})
			.from(quizAttempt)
			.innerJoin(
				classAssignment,
				and(
					eq(classAssignment.id, quizAttempt.assignmentId),
					eq(classAssignment.orgId, orgId),
					isNull(classAssignment.classStudyPackId),
					inClasses(classAssignment.classId),
				),
			)
			.innerJoin(
				classAssignmentTarget,
				and(
					eq(classAssignmentTarget.orgId, orgId),
					eq(classAssignmentTarget.assignmentId, quizAttempt.assignmentId),
					eq(classAssignmentTarget.studentId, quizAttempt.studentId),
					isNull(classAssignmentTarget.submittedAt),
				),
			)
			.where(
				and(
					eq(quizAttempt.orgId, orgId),
					eq(quizAttempt.status, "in_progress"),
					eq(quizAttempt.mode, "assignment"),
					notLike(quizAttempt.studentId, "demo-student:%"),
				),
			)
			.groupBy(quizAttempt.assignmentId),
		db
			.select({ mode: teacherUiMode.mode })
			.from(teacherUiMode)
			.where(eq(teacherUiMode.userId, viewer.userId)),
		db
			.select({
				displayName: center.displayName,
				status: center.status,
				portalEnabled: center.portalEnabled,
			})
			.from(center)
			.where(eq(center.orgId, orgId)),
		buildContentOwnersQuery(
			db,
			orgId,
			["prompt", "test", "syllabus", "vocab_deck"],
			scope,
		),
		buildClassPaidQuery(db, orgId, inClasses(enrollment.classId)),
	] as const;

	// Vai trò theo lớp nhận nhãn đóng phí, vai trò tài chính nhận hóa đơn; không
	// lần gọi nào đọc cả hai.
	const scopedBatch = scope
		? await db.batch([...baseQueries, buildPaymentStatusQuery(db, scope)])
		: null;
	const financeBatch =
		!scope && financeAllowed
			? await db.batch([...baseQueries, buildInvoicesQuery(db, orgId)])
			: null;
	const batchResult =
		scopedBatch ?? financeBatch ?? (await db.batch([...baseQueries]));

	const [
		studentRows,
		classRows,
		enrollmentRows,
		packageRows,
		syllabusRows,
		moduleRows,
		lessonRows,
		scheduledRows,
		assignmentRows,
		assignmentPromptRows,
		reportRows,
		notifRows,
		commentBankRows,
		assignmentTestRows,
		assignmentTestPartRows,
		vocabGroupRows,
		vocabDeckRows,
		vocabWordCounts,
		vocabSuggestionRows,
		holidayRows,
		holidayShiftRows,
		holidayCancelRows,
		rawEventRows,
		classSessionRows,
		classSessionMeetingRows,
		bankMaterialLinkRows,
		openingNotifRows,
		classAssignmentRows,
		classAssignmentTargetRows,
		submittedAttemptRows,
		absenceShiftRows,
		inProgressAttemptCounts,
		uiModeRows,
		centerRows,
		contentOwnerRows,
		classPaidRows,
	] = batchResult;
	const invoiceRows = (financeBatch?.[baseQueries.length] ?? []).map(
		mapInvoiceRow,
	);
	const paymentStatusByPair = new Map<string, EnrollmentPaymentStatus>(
		(scopedBatch?.[baseQueries.length] ?? []).map((row) => [
			`${row.classId}:${row.studentId}`,
			row.unpaidCount > 0 ? "unpaid" : "paid",
		]),
	);
	const ownershipByItem = new Map(
		contentOwnerRows.map((row) => [
			`${row.kind}:${row.itemId}`,
			toContentOwnership(row, {
				userId: viewer.userId,
				scope,
				// Route sửa các loại này không phân biệt vai trò trong trung tâm.
				canEditBank: true,
			}),
		]),
	);
	const paymentStatusOf = (row: { classId: string; studentId: string }) => {
		const paymentStatus = paymentStatusByPair.get(
			`${row.classId}:${row.studentId}`,
		);
		return paymentStatus ? { paymentStatus } : {};
	};
	const tuitionFeeByClass = new Map(
		classRows.map((row) => [row.id, row.tuitionFee ?? null]),
	);
	const paidByPair = new Map(
		classPaidRows.map((row) => [`${row.classId}:${row.studentId}`, row.paid]),
	);
	/** Mọi vai trò chỉ nhận trạng thái khóa, không nhận số tiền. */
	const milestoneTwoOf = (row: (typeof enrollmentRows)[number]) =>
		row.status === "active"
			? {
					milestoneTwo: {
						feeLocked: isTuitionMilestoneLocked({
							tuitionFee: tuitionFeeByClass.get(row.classId) ?? null,
							paid: paidByPair.get(`${row.classId}:${row.studentId}`) ?? 0,
						}),
						unlockedByTeacher: row.milestoneTwoUnlockedAt !== null,
					},
				}
			: {};
	/** Trường `ownership` chỉ xuất hiện trên nội dung do giáo viên đứng lớp thêm. */
	const visibleSyllabi = new Set(syllabusRows.map((row) => row.id));
	const visibleDecks = new Set(vocabDeckRows.map((row) => row.id));
	/** Với giáo viên đứng lớp, mã nguồn chỉ hiện khi họ đọc được chính nguồn đó. */
	const visibleIdOf = (visible: ReadonlySet<string>, id: string | null) =>
		id === null || (scope && !visible.has(id)) ? null : id;
	const ownershipOf = (kind: PromptOwnerKind, itemId: string) => {
		const ownership = ownershipByItem.get(`${kind}:${itemId}`);
		return ownership ? { ownership } : {};
	};
	// Ghi chú sự kiện là chữ tự do của trung tâm, có thể kèm số tiền.
	const eventRows = rawEventRows
		.map(mapEventRow)
		.map((event) => (scope ? { ...event, note: "" } : event));
	const vocabWordCountByDeck = new Map(
		vocabWordCounts.map((row) => [row.deckId, row.wordCount]),
	);
	const inProgressCountByAssignment = new Map<string, number>();
	for (const row of inProgressAttemptCounts) {
		if (row.assignmentId) {
			inProgressCountByAssignment.set(row.assignmentId, row.count);
		}
	}
	const attemptByTarget = new Map(
		submittedAttemptRows.map((row) => [
			`${row.assignmentId}:${row.studentId}`,
			row,
		]),
	);
	const targetsByAssignment = new Map<
		string,
		KernelSnapshot["classAssignments"][number]["targets"]
	>();
	for (const target of classAssignmentTargetRows) {
		const list = targetsByAssignment.get(target.assignmentId) ?? [];
		const attempt = attemptByTarget.get(
			`${target.assignmentId}:${target.studentId}`,
		);
		// Một nguồn duy nhất quyết định "đã chấm" — cùng hàm với API chấm và
		// summary học viên.
		const graded = attempt
			? toQuizAttemptGrade({
					gradeScores: attempt.gradeScores,
					gradeScale: attempt.gradeScale,
					gradeFeedback: "",
					gradedAt: attempt.gradedAt,
				})
			: null;
		const objective = attempt
			? normalizeObjectiveScore(attempt.correctCount, attempt.totalQuestions)
			: null;
		list.push({
			studentId: target.studentId,
			submittedAt:
				target.submittedAt ??
				(attempt?.submittedAt ? attempt.submittedAt.toISOString() : null),
			attemptId: attempt?.id ?? null,
			gradedAt: graded?.gradedAt ?? null,
			band: graded?.band ?? null,
			...(graded?.scale === "communication_100"
				? { gradeScale: "communication_100" as const }
				: {}),
			correctCount: objective?.correctCount ?? null,
			totalQuestions: objective?.totalQuestions ?? null,
		});
		targetsByAssignment.set(target.assignmentId, list);
	}

	// Full-test builder: parts group theo testId (mẫu targetsByAssignment),
	// thứ tự position do query đảm bảo.
	const partsByTest = new Map<
		string,
		KernelSnapshot["assignmentTests"][number]["parts"]
	>();
	for (const part of assignmentTestPartRows) {
		const list = partsByTest.get(part.testId) ?? [];
		list.push({
			testId: part.testId,
			promptId: part.promptId,
			part: part.part,
			position: part.position,
			qStartOverride: part.qStartOverride ?? null,
		});
		partsByTest.set(part.testId, list);
	}

	const examLocks = await describeExamLocks(
		db,
		orgId,
		classAssignmentRows,
		now,
	);

	/**
	 * #655: lesson của tree view kèm `bankMaterials` — payload thêm field,
	 * type snapshot chưa khai báo (KernelSyllabusLessonRow không có) nên dựng
	 * type cục bộ mở rộng; field optional trên wire nên snapshot cũ phía web
	 * vẫn parse được.
	 */
	type SnapshotSyllabusLesson =
		KernelSnapshot["syllabi"][number]["modules"][number]["lessons"][number] & {
			bankMaterials: SyllabusBankMaterialRef[];
		};
	const bankMaterialsByLesson = new Map<string, SyllabusBankMaterialRef[]>();
	for (const row of bankMaterialLinkRows) {
		const list = bankMaterialsByLesson.get(row.syllabusLessonId) ?? [];
		list.push({
			id: row.id,
			title: row.title,
			description: row.description,
			kind: (isMaterialKind(row.kind)
				? row.kind
				: "file") as SyllabusBankMaterialRef["kind"],
			url: row.url,
			mimeType: row.mimeType,
			sizeBytes: row.sizeBytes,
			originalName: row.originalName,
			position: row.position,
		});
		bankMaterialsByLesson.set(row.syllabusLessonId, list);
	}
	const lessonsByModule = new Map<string, SnapshotSyllabusLesson[]>();
	for (const lesson of lessonRows) {
		const list = lessonsByModule.get(lesson.moduleId) ?? [];
		list.push({
			id: lesson.id,
			title: lesson.title,
			objectives: lesson.objectives,
			materials: lesson.materials,
			kind: lesson.kind,
			status: lesson.status,
			bankMaterials: bankMaterialsByLesson.get(lesson.id) ?? [],
		});
		lessonsByModule.set(lesson.moduleId, list);
	}
	const modulesBySyllabus = new Map<
		string,
		KernelSnapshot["syllabi"][number]["modules"]
	>();
	for (const mod of moduleRows) {
		const list = modulesBySyllabus.get(mod.syllabusId) ?? [];
		list.push({
			id: mod.id,
			title: mod.title,
			description: mod.description,
			lessons: lessonsByModule.get(mod.id) ?? [],
		});
		modulesBySyllabus.set(mod.syllabusId, list);
	}

	const emailByStudentId = new Map<string, string>();
	for (const row of studentRows) {
		emailByStudentId.set(row.id, row.email);
	}
	const openingChannelsByClass = new Map<string, Map<string, Set<string>>>();
	for (const row of openingNotifRows) {
		let byStudent = openingChannelsByClass.get(row.refId);
		if (!byStudent) {
			byStudent = new Map();
			openingChannelsByClass.set(row.refId, byStudent);
		}
		let channels = byStudent.get(row.studentId);
		if (!channels) {
			channels = new Set();
			byStudent.set(row.studentId, channels);
		}
		channels.add(row.channels);
	}
	const openingNotifiedByClass = new Map<string, string[]>();
	for (const [classId, byStudent] of openingChannelsByClass) {
		const notifiedIds: string[] = [];
		for (const [studentId, channels] of byStudent) {
			if (
				isOpeningStudentNotified(
					emailByStudentId.get(studentId) ?? "",
					channels,
				)
			) {
				notifiedIds.push(studentId);
			}
		}
		openingNotifiedByClass.set(classId, notifiedIds);
	}

	const historyStudents = studentRows
		.filter((row) => isHistoryStudent(row.id))
		.map(({ id, name }) => ({ id, name }));
	const listedStudents = studentRows.filter((row) => !isHistoryStudent(row.id));
	return {
		...(historyStudents.length > 0 ? { historyStudents } : {}),
		students: listedStudents.map((row) => ({
			id: row.id,
			name: row.name,
			phone: row.phone,
			email: row.email,
			zalo: row.zalo,
			parentName: row.parentName,
			parentPhone: row.parentPhone,
			entryScore: row.entryScore ?? "",
			portalLinked: row.onboardingCompletedAt != null,
		})),
		classes: classRows.map((row) => {
			const type: ClassType = knownClassTypes.has(row.type)
				? (row.type as ClassType)
				: "ielts";
			return {
				id: row.id,
				name: row.name,
				level: normalizeClassLevel(type, row.level),
				type,
				skills: parseSkills(row.skills),
				mode: row.mode,
				syllabusId: row.syllabusId,
				schedule: row.schedule,
				sessionsTotal: row.sessionsTotal,
				sessionsDone: row.sessionsDone,
				status:
					row.status === "paused" ? ("paused" as const) : ("active" as const),
				startDate: row.startDate,
				tuitionFee: scope ? null : (row.tuitionFee ?? null),
				schedulingMode: row.schedulingMode ?? "auto",
				notes: row.notes,
				openingConfirmedAt: row.openingConfirmedAt
					? row.openingConfirmedAt.toISOString()
					: null,
				openingNote: row.openingNote ?? "",
				openingAnnouncementVersion: row.openingAnnouncementVersion ?? 0,
				openingNotifiedStudentIds: openingNotifiedByClass.get(row.id) ?? [],
			};
		}),
		enrollments: enrollmentRows.map((row) => ({
			id: row.id,
			classId: row.classId,
			studentId: row.studentId,
			status: row.status,
			removedAt: row.removedAt ? row.removedAt.toISOString() : null,
			createdAt: row.createdAt.toISOString(),
			...paymentStatusOf(row),
			...milestoneTwoOf(row),
		})),
		packages: packageRows.map((row) => ({
			id: row.id,
			enrollmentId: row.enrollmentId,
			classId: row.classId,
			studentId: row.studentId,
			total: row.total,
			price: scope ? 0 : row.price,
			mode: row.mode,
			start: row.start,
			expiry: row.expiry,
			status: row.status,
			createdAt: row.createdAt.toISOString(),
		})),
		syllabi: syllabusRows.map((row) => {
			const type: ClassType = knownClassTypes.has(row.type)
				? (row.type as ClassType)
				: "ielts";
			return {
				id: row.id,
				name: row.name,
				level: normalizeClassLevel(type, row.level),
				type,
				skills: parseSkills(row.skills),
				description: row.description,
				classId: row.classId,
				sourceTemplateId: visibleIdOf(visibleSyllabi, row.sourceTemplateId),
				totalLessons: row.totalLessons,
				modules: modulesBySyllabus.get(row.id) ?? [],
				...ownershipOf("syllabus", row.id),
			};
		}),
		lessons: scheduledRows.map((row) => ({
			id: row.id,
			classId: row.classId,
			enrollmentId: row.enrollmentId,
			day: row.day,
			time: row.time,
			dur: row.dur,
			date: row.date ?? null,
			type: row.type,
			status: row.status,
			attendance: (row.attendance ?? null) as KernelLessonRow["attendance"],
			attendanceNote: (row.attendanceNote ??
				null) as KernelLessonRow["attendanceNote"],
			topic: row.topic,
			zoom: row.zoom,
		})),
		classSessions: classSessionRows.map((row) => ({
			id: row.id,
			classId: row.classId,
			date: row.date,
			time: row.time,
			dur: row.dur,
			topic: row.topic,
			zoom: row.zoom,
		})),
		events: eventRows,
		assignments: assignmentRows.map((row) => ({
			id: row.id,
			studentId: row.studentId,
			title: row.title,
			type: row.type,
			due: row.due,
			status: row.status,
			scores: row.scores,
		})),
		invoices: invoiceRows,
		reports: reportRows,
		assignmentPrompts: assignmentPromptRows.map(
			({
				id,
				task,
				genre,
				skill,
				part,
				type,
				title,
				band,
				level,
				source,
				prompt,
				intro,
				passage,
				transcript,
				cueTopic,
				cuePoints,
				audioName,
				audioUrl,
				audioKey,
				youtubeId,
				imageUrl,
				questions,
				optionBank,
				wordBank,
				note,
				status,
				writingPart,
				writingType,
				writingPrompt,
				createdAt,
			}) => ({
				id,
				task,
				genre,
				skill,
				part,
				type,
				title,
				band,
				level: typeof level === "string" ? level : "",
				source,
				prompt,
				intro,
				passage,
				transcript,
				cueTopic,
				cuePoints,
				audioName,
				audioUrl: typeof audioUrl === "string" ? audioUrl : "",
				hasAudio: Boolean(
					audioKey?.trim() ||
						(typeof audioUrl === "string" ? audioUrl.trim() : ""),
				),
				...(youtubeId ? { youtubeId } : {}),
				// Legacy rows predate image_url; defensive default matches the
				// parseQuestions style for corrupted/missing values.
				imageUrl: typeof imageUrl === "string" ? imageUrl : "",
				questions: parseQuestions(questions, id),
				// Phase-02 FR7: legacy rows predate option_bank — parseOptionBank
				// defaults corrupted/missing values to [].
				optionBank: parseOptionBank(optionBank, id),
				wordBank: parseWordBank(wordBank, id),
				note,
				status,
				writing: writingPart
					? {
							part: writingPart,
							type: writingType ?? "",
							prompt: writingPrompt ?? "",
						}
					: null,
				createdAt: createdAt.toISOString(),
				...ownershipOf("prompt", id),
			}),
		),
		notifs: notifRows,
		commentBank: commentBankRows,
		classAssignments: classAssignmentRows.map((row) => ({
			id: row.id,
			classId: row.classId,
			promptId: row.promptId,
			title: row.title,
			due: row.due,
			dueAt: row.dueAt ? row.dueAt.toISOString() : null,
			targetScope: row.targetScope === "selected" ? "selected" : "class",
			hasGradableTask: hasGradableTask({
				skill: row.promptSkill,
				writingPart: row.promptWritingPart,
			}),
			note: row.note,
			sessionDate: row.sessionDate ?? null,
			examLock: examLocks.get(row.id) ?? null,
			...testDeliveryOf(row),
			inProgressCount: inProgressCountByAssignment.get(row.id) ?? 0,
			createdAt: row.createdAt.toISOString(),
			targets: targetsByAssignment.get(row.id) ?? [],
		})),
		// Full-test builder (phase-02 Task 2.3): org-scoped load + parts đã
		// group; test chưa ghép part nào giữ `parts: []`.
		assignmentTests: assignmentTestRows.map((row) => ({
			id: row.id,
			title: row.title,
			description: row.description ?? null,
			skill: row.skill,
			timeLimitSeconds: row.timeLimitSeconds ?? null,
			collection: row.collection ?? null,
			testGroup: row.testGroup ?? null,
			status: row.status,
			parts: partsByTest.get(row.id) ?? [],
			...ownershipOf("test", row.id),
		})),
		vocabGroups: vocabGroupRows.map((row) => ({
			id: row.id,
			name: row.name,
			createdAt: row.createdAt.toISOString(),
			updatedAt: row.updatedAt.toISOString(),
		})),
		vocabDecks: vocabDeckRows.map((row) => ({
			id: row.id,
			classId: row.classId,
			groupId: row.groupId ?? null,
			title: row.title,
			lessonNumber: row.lessonNumber ?? null,
			topic: row.topic ?? null,
			lang: row.lang,
			wordCount: vocabWordCountByDeck.get(row.id) ?? 0,
			createdAt: row.createdAt.toISOString(),
			sourceLibraryDeckId: row.sourceLibraryDeckId ?? null,
			sourceDeckId: visibleIdOf(visibleDecks, row.sourceDeckId),
			...ownershipOf("vocab_deck", row.id),
		})),
		vocabSuggestions: vocabSuggestionRows.map((row) => ({
			id: row.id,
			deckId: row.deckId,
			studentId: row.studentId,
			note: row.note ?? null,
			createdAt: row.createdAt.toISOString(),
		})),
		holidays: holidayRows.map((row) => ({
			id: row.id,
			name: row.name,
			fromDate: row.fromDate,
			toDate: row.toDate,
			scope: row.scope === "classes" ? "classes" : "org",
			mode: row.mode === "cancel" ? "cancel" : "shift",
		})),
		holidayShifts: holidayShiftRows.map((row) => ({
			holidayId: row.holidayId,
			classId: row.classId,
			originalDate: row.originalDate,
			makeupDate: row.makeupDate,
		})),
		holidayCancels: holidayCancelRows.map((row) => ({
			holidayId: row.holidayId,
			classId: row.classId,
			date: row.date,
		})),
		absenceShifts: absenceShiftRows.map((row) => ({
			id: row.id,
			classId: row.classId,
			enrollmentId: row.enrollmentId,
			sourceLessonId: row.sourceLessonId,
			makeupLessonId: row.makeupLessonId,
			originalDate: row.originalDate,
			makeupDate: row.makeupDate,
		})),
		viewer: {
			role: viewerRole,
			canAccessFinance: financeAllowed,
			uiMode: resolveTeacherUiMode(viewerRole, uiModeRows[0]?.mode),
			...(centerRows[0] ? { centerName: centerRows[0].displayName } : {}),
			portal:
				viewerRole === "owner" &&
				centerRows[0]?.status === "active" &&
				centerRows[0].portalEnabled
					? "center"
					: "teacher",
		},
		sessionMeetings: classSessionMeetingRows.map((row) => {
			const isExpired =
				row.recordingStatus === "expired" ||
				Boolean(
					row.recordingStorageKey &&
						row.recordingExpiresAt &&
						row.recordingExpiresAt.getTime() <= now.getTime(),
				);
			const hasRecordingVideo = Boolean(row.recordingStorageKey) && !isExpired;
			const isPartialR2 = hasRecordingVideo && Boolean(row.recordingPartial);
			const exposeZoomLink = !isExpired && (!hasRecordingVideo || isPartialR2);
			const effectiveStatus = isExpired ? "expired" : row.recordingStatus;
			const recordingSource: RecordingSource | null = hasRecordingVideo
				? "r2"
				: !isExpired && row.recordingUrl
					? "external"
					: null;
			return {
				id: row.id,
				classId: row.classId,
				date: row.date,
				joinUrl: row.joinUrl,
				zoomMeetingId: row.zoomMeetingId ?? null,
				recordingPassword: exposeZoomLink
					? (row.recordingPassword ?? null)
					: null,
				recordingUrl: exposeZoomLink ? row.recordingUrl : "",
				recordingStatus: effectiveStatus,
				recordingError: isExpired ? null : (row.recordingError ?? null),
				recordingSyncedAt: row.recordingSyncedAt
					? row.recordingSyncedAt.toISOString()
					: null,
				recordingSource,
				hasRecordingVideo,
				recordingSizeBytes: hasRecordingVideo
					? (row.recordingSizeBytes ?? null)
					: null,
				recordingUploadedAt: row.recordingUploadedAt
					? row.recordingUploadedAt.toISOString()
					: null,
				recordingExpiresAt: row.recordingExpiresAt
					? row.recordingExpiresAt.toISOString()
					: null,
				recordingZoomTrashStatus: row.recordingZoomTrashStatus,
				recordingPartial: isPartialR2,
			};
		}),
	};
}
