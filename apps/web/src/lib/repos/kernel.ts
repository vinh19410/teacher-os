/**
 * Kernel repo — pure mapping between the kernel API and the MockData shape
 * the 13 screens still consume. No env imports here so every function is
 * unit-testable in isolation; the provider wires the transports (POST
 * endpoint base URL + the QueryClient refetch behind the bus).
 */
import { queryOptions } from "@tanstack/react-query";
import {
	ACCOUNT_ERROR_CODES,
	CLASS_SCOPE_FORBIDDEN_CODE,
	type ClassAssignmentExamLock,
	type KernelAssignmentPromptRow,
	type KernelSnapshot,
	type KernelWritePatch,
} from "@teacher-os/api/contracts";
import { MAINTENANCE_CODE } from "@teacher-os/api/maintenance-contracts";
import type { CurriculumTarget, KernelAction } from "@/lib/data-actions";
import {
	HttpError,
	type HttpErrorOptions,
	isHttpError,
	MalformedSnapshotError,
} from "@/lib/kernel-load-state";
import type { KernelHydratedData } from "@/lib/mock-data";
import {
	parsePrivateMaterialsError,
	parsePrivatePromptsError,
} from "@/lib/private-parts-error";
import { mapAssignmentPrompts } from "./assignment-prompts";
import { mapAssignmentTests } from "./assignment-tests";
import { mapAssignments } from "./assignments";
import { mapClassAssignments } from "./class-assignments";
import { mapClasses } from "./classes";
import { mapCommentBank } from "./comment-bank";
import { mapEnrollments } from "./enrollments";
import { mapInvoices } from "./invoices";
import { mapLessons } from "./lessons";
import { mapNotifs } from "./notifs";
import { mapReports } from "./reports";
import { mapStudents } from "./students";
import { mapSyllabi } from "./syllabus";

export type KernelSlice = KernelHydratedData;

export interface KernelRequest {
	path: string;
	method?: "POST" | "PUT" | "PATCH" | "DELETE";
	body: unknown;
}

/** Map a kernel write action to its POST endpoint and JSON body. */
export function kernelCommand(action: KernelAction): KernelRequest {
	switch (action.type) {
		case "add-student":
			return {
				path: "/api/students",
				body: {
					...action.payload,
				},
			};
		case "enroll-student":
			// Issue #122 / #251 / #508: enroll an EXISTING student into the viewed class.
			return {
				path: `/api/classes/${action.classId}/enroll`,
				body: {
					studentId: action.studentId,
					...(action.activateNow !== undefined
						? { activateNow: action.activateNow }
						: {}),
				},
			};
		case "add-class":
			return {
				path: "/api/classes",
				body: {
					...action.payload,
					tuitionFee: action.payload.tuitionFee ?? null,
				},
			};
		case "update-class":
			return {
				path: `/api/classes/${encodeURIComponent(action.classId)}`,
				method: "PATCH",
				body: { ...action.payload },
			};
		case "update-class-status":
			return {
				path: `/api/classes/${encodeURIComponent(action.classId)}/status`,
				method: "POST",
				body: { status: action.status },
			};
		case "add-invoice":
			// Issue #61: invoiceCreateSchema is .strict() — the body must carry
			// exactly these fields; note always rides along ("" default) and
			// installment only when the amount was derived from the class fee.
			return {
				path: "/api/invoices",
				body: {
					enrollmentId: action.payload.enrollmentId,
					amount: action.payload.amount,
					due: action.payload.due,
					note: action.payload.note ?? "",
					...(action.payload.installment !== undefined
						? { installment: action.payload.installment }
						: {}),
				},
			};
		case "add-syllabus":
			return {
				path: "/api/syllabus-templates",
				body: {
					name: action.payload.name,
					type: action.payload.type,
					level: action.payload.level,
					skills: action.payload.skills,
					description: action.payload.description,
					totalLessons: action.payload.totalLessons,
					modules: action.payload.modules,
				},
			};
		case "import-curriculum":
			return {
				path: `/api/classes/${encodeURIComponent(action.classId)}/curriculum/import`,
				body: action.overwriteManualSessions
					? {
							templateId: action.templateId,
							overwriteManualSessions: true,
							...(action.overwriteHash
								? { overwriteHash: action.overwriteHash }
								: {}),
						}
					: { templateId: action.templateId },
			};
		case "sync-curriculum":
			return {
				path: `/api/classes/${encodeURIComponent(action.classId)}/curriculum/sync`,
				body:
					action.syncSessions === true
						? {
								...(action.templateId ? { templateId: action.templateId } : {}),
								syncSessions: true,
								...(action.markPastCompleted !== undefined
									? { markPastCompleted: action.markPastCompleted }
									: {}),
								...(action.syncHash ? { syncHash: action.syncHash } : {}),
							}
						: action.templateId
							? { templateId: action.templateId }
							: {},
			};
		case "sync-class-sessions":
			return {
				path: `/api/classes/${encodeURIComponent(action.classId)}/curriculum/sync-sessions`,
				body: {
					mode: "apply",
					source: "class-copy",
					markPastCompleted: action.markPastCompleted,
					syncHash: action.syncHash,
				},
			};
		case "remove-curriculum":
			// Body must stay exactly {} — same CSRF-safe convention as
			// check-in/cancel.
			return {
				path: `/api/classes/${action.classId}/curriculum/remove`,
				body: {},
			};
		case "update-class-notes":
			return {
				path: `/api/classes/${action.classId}/notes`,
				body: { notes: action.notes },
			};
		case "update-class-tuition-fee":
			return {
				path: `/api/classes/${action.payload.classId}/tuition-fee`,
				body: { tuitionFee: action.payload.tuitionFee },
			};
		case "check-in":
			// Body must stay exactly {} — the server rejects anything else so
			// a forged status can never ride along.
			return { path: `/api/lessons/${action.lessonId}/check-in`, body: {} };
		case "set-lesson-attendance":
			return {
				path: `/api/lessons/${encodeURIComponent(action.lessonId)}/attendance`,
				method: "PUT",
				body: { attendance: action.attendance, note: action.note },
			};
		case "cancel-lesson":
			return { path: `/api/lessons/${action.lessonId}/cancel`, body: {} };
		case "lesson-edit":
			// Full-replace endpoint: the body must carry all five fields —
			// an omitted optional would reset that field to "".
			return {
				path: `/api/lessons/${action.lessonId}/edit`,
				body: { ...action.payload },
			};
		case "session-edit":
			// Occurrence edit (#98): partial payload, server derives weekday.
			return {
				path: `/api/classes/${action.classId}/sessions/${action.date}/edit`,
				body: { ...action.payload },
			};
		case "session-check-in":
			// Body stays exactly {} — the endpoint addresses the whole bucket.
			return {
				path: `/api/classes/${action.classId}/sessions/${action.date}/check-in`,
				body: {},
			};
		case "session-cancel":
			return {
				path: `/api/classes/${action.classId}/sessions/${action.date}/cancel`,
				body: {},
			};
		case "add-manual-session":
			return {
				path: `/api/classes/${action.classId}/sessions`,
				body: action.payload,
			};
		case "delete-session-occurrence":
			return {
				path: `/api/classes/${action.classId}/sessions/${action.date}`,
				method: "DELETE",
				body: undefined,
			};
		case "mark-invoice-paid":
			return {
				path: `/api/invoices/${action.invoiceId}/mark-paid`,
				body: { method: action.method },
			};
		case "record-invoice-payment":
			// #450: invoicePaymentCreateSchema is .strict() — the payload is the
			// entire body (clientRequestId, amount, method, note).
			return {
				path: `/api/invoices/${action.invoiceId}/payments`,
				body: { ...action.payload },
			};
		case "grade-assignment":
			return {
				path: `/api/assignments/${action.assignmentId}/grade`,
				body: { scores: action.scores },
			};
		case "add-comment-bank":
			return {
				path: "/api/comment-bank",
				body: { text: action.text, operationId: action.operationId },
			};
		case "create-report":
			// #173: reportCreateSchema is .strict() — exactly these five fields.
			return {
				path: "/api/reports",
				body: { ...action.payload },
			};
		case "create-assignment-prompt":
			// #218: assignmentPromptCreateSchema is .strict() — v2 payload is
			// the entire body and is posted verbatim.
			return {
				path: "/api/assignments/prompts",
				body: { ...action.payload },
			};
		case "assign-class-prompt":
			// #208: classAssignmentCreateSchema is .strict() — the payload is
			// the entire body (promptId, due, dueTime?, note, studentIds, targetScope?).
			return {
				path: `/api/classes/${action.payload.classId}/assignments`,
				body: {
					promptId: action.payload.promptId,
					due: action.payload.due,
					...(action.payload.dueTime
						? { dueTime: action.payload.dueTime }
						: {}),
					...(action.payload.sessionDate
						? { sessionDate: action.payload.sessionDate }
						: {}),
					note: action.payload.note,
					studentIds: action.payload.studentIds,
					...(action.payload.targetScope
						? { targetScope: action.payload.targetScope }
						: {}),
				},
			};
		case "assign-class-prompts-bulk":
			return {
				path: `/api/classes/${encodeURIComponent(action.payload.classId)}/assignments/bulk`,
				body: {
					promptIds: action.payload.promptIds,
					due: action.payload.due,
					...(action.payload.dueTime
						? { dueTime: action.payload.dueTime }
						: {}),
					...(action.payload.sessionDate
						? { sessionDate: action.payload.sessionDate }
						: {}),
					note: action.payload.note ?? "",
					studentIds: action.payload.studentIds,
					...(action.payload.targetScope
						? { targetScope: action.payload.targetScope }
						: {}),
				},
			};
		case "assign-class-test": {
			const { classId, dueTime, sessionDate, note, targetScope, ...rest } =
				action.payload;
			return {
				path: `/api/classes/${encodeURIComponent(classId)}/assignments/test`,
				body: {
					...rest,
					note: note ?? "",
					...(dueTime ? { dueTime } : {}),
					...(sessionDate ? { sessionDate } : {}),
					...(targetScope ? { targetScope } : {}),
				},
			};
		}
		case "add-class-assignment-targets":
			return {
				path: `/api/classes/${encodeURIComponent(action.classId)}/assignments/${encodeURIComponent(action.assignmentId)}/targets`,
				body: { studentIds: action.studentIds },
			};
		case "recall-class-assignment":
			return {
				path: `/api/classes/${encodeURIComponent(action.classId)}/assignments/${encodeURIComponent(action.assignmentId)}${action.deliveryKey ? `?delivery=${encodeURIComponent(action.deliveryKey)}` : ""}`,
				method: "DELETE",
				body: undefined,
			};
		case "release-class-assignments":
			return {
				path: `/api/classes/${encodeURIComponent(action.classId)}/assignments/release`,
				body: { assignmentIds: action.assignmentIds },
			};
		case "update-class-assignment-deadline":
			return {
				path: `/api/classes/${encodeURIComponent(action.classId)}/assignments/${encodeURIComponent(action.assignmentId)}`,
				method: "PATCH",
				body: {
					due: action.due,
					...(action.dueTime ? { dueTime: action.dueTime } : {}),
					...(action.notifyStudents !== undefined
						? { notifyStudents: action.notifyStudents }
						: {}),
				},
			};
		case "add-module":
			return {
				path: `${curriculumBase(action.target)}/modules`,
				body: { ...action.payload },
			};
		case "edit-module":
			return {
				path: `${curriculumBase(action.target)}/modules/${action.moduleId}`,
				body: { ...action.payload },
			};
		case "add-lesson":
			return {
				path: `${curriculumBase(action.target)}/modules/${action.moduleId}/lessons`,
				body: { ...action.payload },
			};
		case "edit-lesson":
			// Spread để key `status` undefined tự rơi khỏi JSON — server sẽ
			// preserve status cũ khi body không có key này.
			return {
				path: `${curriculumBase(action.target)}/modules/${action.moduleId}/lessons/${action.lessonId}`,
				body: { ...action.payload },
			};
		case "replace-syllabus-content":
			return {
				path: `/api/syllabus-templates/${action.syllabusId}/replace-content`,
				body: { modules: action.modules },
			};
		case "delete-module":
			return {
				path: `${curriculumBase(action.target)}/modules/${action.moduleId}/remove`,
				body: {},
			};
		case "delete-lesson":
			return {
				path: `${curriculumBase(action.target)}/modules/${action.moduleId}/lessons/${action.lessonId}/remove`,
				body: {},
			};
		case "delete-syllabus":
			// Body phải stay exactly {} — same CSRF-safe convention as
			// remove-curriculum (server schema là z.object({}).strict()).
			return {
				path: `/api/syllabus-templates/${action.syllabusId}/remove`,
				body: {},
			};
		case "duplicate-syllabus":
			return {
				path: `/api/syllabus-templates/${encodeURIComponent(action.syllabusId)}/duplicate`,
				body: {
					name: action.payload.name,
					...(action.payload.type !== undefined
						? { type: action.payload.type }
						: {}),
					...(action.payload.level !== undefined
						? { level: action.payload.level }
						: {}),
					...(action.payload.skills !== undefined
						? { skills: action.payload.skills }
						: {}),
					...(action.payload.description !== undefined
						? { description: action.payload.description }
						: {}),
				},
			};
		case "reorder-modules":
			return {
				path: `${curriculumBase(action.target)}/modules/reorder`,
				body: { moduleIds: action.moduleIds },
			};
		case "reorder-lessons":
			return {
				path: `${curriculumBase(action.target)}/modules/${action.moduleId}/lessons/reorder`,
				body: { lessonIds: action.lessonIds },
			};
		case "activate-enrollment":
			return {
				path: `/api/enrollments/${action.enrollmentId}/accept`,
				body: {},
			};
		case "delete-enrollment":
			return {
				path: `/api/enrollments/${action.enrollmentId}`,
				method: "DELETE",
				body: undefined,
			};
		case "set-milestone-two":
			return {
				path: `/api/classes/${encodeURIComponent(action.classId)}/students/${encodeURIComponent(action.studentId)}/milestone-two`,
				method: "PUT",
				body: { unlocked: action.unlocked },
			};
		case "create-assignment-test":
			// assignmentTestCreateSchema là .strict() — payload là toàn bộ
			// body; key optional undefined rơi khỏi JSON.stringify, server
			// tự `?? null`.
			return {
				path: "/api/assignments/tests",
				body: { ...action.payload },
			};
		case "update-assignment-test":
			// Partial payload — key nào không gửi giữ nguyên giá trị cũ.
			return {
				path: `/api/assignments/tests/${action.testId}`,
				method: "PATCH",
				body: { ...action.payload },
			};
		case "delete-assignment-test":
			return {
				path: `/api/assignments/tests/${action.testId}`,
				method: "DELETE",
				body: undefined,
			};
		case "set-assignment-test-parts":
			// Replace-all: body là đúng mảng parts (max 4, .strict() từng item).
			return {
				path: `/api/assignments/tests/${action.testId}/parts`,
				method: "PUT",
				body: action.parts,
			};
		case "update-assignment-prompt":
			// Nút Apply (phase-5): partial — skill/part không có trong update
			// schema nên không bao giờ nằm trên wire.
			return {
				path: `/api/assignments/prompts/${action.promptId}`,
				method: "PATCH",
				body: { ...action.payload },
			};
		case "delete-assignment-prompt":
			return {
				path: `/api/assignments/prompts/${encodeURIComponent(action.promptId)}`,
				method: "DELETE",
				body: undefined,
			};
		case "replace-assignment-prompt":
			return {
				path: `/api/assignments/prompts/${encodeURIComponent(action.promptId)}/replace`,
				body: { ...action.payload },
			};
		case "create-vocab-group":
			return {
				path: "/api/kernel/vocab/groups",
				body: { ...action.payload },
			};
		case "rename-vocab-group":
			return {
				path: "/api/kernel/vocab/groups/rename",
				body: { ...action.payload },
			};
		case "delete-vocab-group":
			return {
				path: "/api/kernel/vocab/groups/delete",
				body: { groupId: action.groupId },
			};
		case "create-vocab-deck":
			// #359: vocabDeckCreateSchema .strict() — id optional không gửi
			// (server tự sinh), lang default "en" server-side.
			return {
				path: "/api/kernel/vocab/decks",
				body: { ...action.payload },
			};
		case "rename-vocab-deck":
			return {
				path: "/api/kernel/vocab/decks/rename",
				body: { ...action.payload },
			};
		case "move-vocab-decks-group":
			return {
				path: "/api/kernel/vocab/decks/move-group",
				body: { ...action.payload },
			};
		case "delete-vocab-deck":
			return {
				path: "/api/kernel/vocab/decks/delete",
				body: { deckId: action.deckId },
			};
		case "delete-vocab-decks-bulk":
			return {
				path: "/api/kernel/vocab/decks/delete-bulk",
				body: { ...action.payload },
			};
		case "upsert-vocab-word":
			return {
				path: "/api/kernel/vocab/words/upsert",
				body: { ...action.payload },
			};
		case "import-vocab-csv-decks":
			return {
				path: "/api/kernel/vocab/decks/import-csv",
				body: { ...action.payload },
			};
		case "import-vocab-deck-words":
			return {
				path: `/api/kernel/vocab/decks/${action.deckId}/words/import`,
				body: { words: action.words },
			};
		case "remove-vocab-word":
			return {
				path: "/api/kernel/vocab/words/remove",
				body: { wordId: action.wordId },
			};
		case "clone-vocab-library-decks":
			return {
				path: "/api/kernel/vocab-library/clone",
				body: { ...action.payload },
			};
		case "clone-vocab-teacher-decks":
			return {
				path: "/api/kernel/vocab/decks/clone",
				body: { ...action.payload },
			};
		case "suggest-vocab-deck":
			return {
				path: "/api/kernel/vocab/suggestions",
				body: { ...action.payload },
			};
		case "revoke-vocab-suggestion":
			return {
				path: "/api/kernel/vocab/suggestions/revoke",
				body: { suggestionId: action.suggestionId },
			};
	}
}

/**
 * Adapter: kernel snapshot → MockData kernel slice.
 * - Student mapping (incl. pkg derivation) lives in repos/students.ts.
 * - Class mapping (roster + sessionsDone derive) lives in repos/classes.ts.
 * - Syllabus mapping (incl. totalLessons recompute) lives in repos/syllabus.ts.
 * - Lesson mapping (incl. sid resolve) lives in repos/lessons.ts.
 * - Assignment mapping (studentId→sid) lives in repos/assignments.ts.
 * - Assignment-test mapping (defensive defaults) lives in
 *   repos/assignment-tests.ts.
 */
export function mapKernelSnapshot(snapshot: KernelSnapshot): KernelSlice {
	return {
		students: mapStudents(snapshot),
		historyStudents: mapStudents({
			...snapshot,
			students: (snapshot.historyStudents ?? []).map((row) => ({
				...row,
				phone: "",
				email: "",
				zalo: "",
				parentName: "",
				parentPhone: "",
			})),
		}),
		classes: mapClasses(snapshot),
		syllabi: mapSyllabi(snapshot),
		lessons: mapLessons(snapshot),
		assignments: mapAssignments(snapshot),
		invoices: mapInvoices(snapshot),
		reports: mapReports(snapshot),
		assignmentPrompts: mapAssignmentPrompts(snapshot),
		notifs: mapNotifs(snapshot),
		commentBank: mapCommentBank(snapshot),
		enrollments: mapEnrollments(snapshot),
		classAssignments: mapClassAssignments(snapshot),
		assignmentTests: mapAssignmentTests(snapshot),
		vocabGroups: snapshot.vocabGroups ?? [],
		vocabDecks: snapshot.vocabDecks ?? [],
		vocabSuggestions: snapshot.vocabSuggestions ?? [],
		holidays: snapshot.holidays ?? [],
		holidayShifts: snapshot.holidayShifts ?? [],
		holidayCancels: snapshot.holidayCancels ?? [],
		absenceShifts: snapshot.absenceShifts ?? [],
		events: snapshot.events ?? [],
		classSessions: snapshot.classSessions ?? [],
		sessionMeetings: snapshot.sessionMeetings ?? [],
		viewer: snapshot.viewer ?? { role: "teacher", canAccessFinance: true },
	};
}

/**
 * Truthful outcome of one kernel write (phase-5 contract).
 * - `refreshed` — 2xx acknowledged and the snapshot was re-applied. The only
 *   state that permits close/reset/navigate.
 * - `committed` — 2xx acknowledged but the refresh failed. The write IS saved;
 *   `id` rides along as metadata. Never navigate a stale store on this.
 * - `definite-failure` — 4xx: the server did not commit. Safe to retry.
 * - `outcome-unknown` — 5xx/408/429 or transport loss: a committed write may
 *   have lost its response. Reconcile the snapshot before any retry.
 */
/**
 * Occurrence-count honesty channel (#98 N2): refreshed/committed results may
 * carry `{updated, skipped}` parsed from the response envelope so UI can tell
 * "x/y học viên" truthfully instead of counting client-side snapshots.
 */
export interface KernelCommandPayload {
	ids?: string[];
	/** Đề thật sự được gắn vào bộ đề, đúng thứ tự đã gửi; có thể là bản sao. */
	promptIds?: string[];
	count?: number;
	updated?: number;
	skipped?: number;
	added?: number;
	deleted?: number;
	deletedDraftCount?: number;
	releasedIds?: string[];
	/** Giao bài: null là học viên thấy đề ngay; vắng mặt là server không báo. */
	examLock?: ClassAssignmentExamLock | null;
	duplicates?: string[];
	inviteEmailSent?: boolean;
	makeupDate?: string | null;
	due?: string;
	dueAt?: string;
	changed?: boolean;
	notifiedStudentCount?: number;
}
export type KernelCommandResult =
	| ({ kind: "refreshed"; id?: string } & KernelCommandPayload)
	| ({ kind: "committed"; id?: string } & KernelCommandPayload)
	| {
			kind: "definite-failure";
			status: number;
			error: unknown;
			reason?: string;
			code?: string;
	  }
	| { kind: "outcome-unknown"; error: unknown };

/**
 * Only a 4xx response proves the server did NOT commit the write. A 5xx from
 * an edge/proxy can arrive after the origin already committed, and 408/429
 * responses sit in the same ambiguity — all classify as outcome-unknown, as do
 * fetch rejections and timeouts (native errors). The maintenance 503 is the one
 * exception: the API answers it before any handler runs, so nothing was written.
 */
export function classifyWriteFailure(
	error: unknown,
): { kind: "definite-failure"; status: number } | { kind: "outcome-unknown" } {
	if (isHttpError(error)) {
		if (error.code === MAINTENANCE_CODE) {
			return { kind: "definite-failure", status: error.status };
		}
		if (error.status === 408 || error.status === 429 || error.status >= 500) {
			return { kind: "outcome-unknown" };
		}
		return { kind: "definite-failure", status: error.status };
	}
	return { kind: "outcome-unknown" };
}

/**
 * Successful-write wire shape (#98 N2): legacy endpoints answer `{id}`,
 * occurrence mutations answer `{updated, skipped}`. Parsed defensively — a
 * foreign 2xx body degrades to an empty envelope instead of poisoning callers.
 */
export interface KernelWriteEnvelope {
	id?: string;
	ids?: string[];
	/** Đề thật sự được gắn vào bộ đề, đúng thứ tự đã gửi; có thể là bản sao. */
	promptIds?: string[];
	count?: number;
	updated?: number;
	skipped?: number;
	added?: number;
	deleted?: number;
	deletedDraftCount?: number;
	releasedIds?: string[];
	/** Giao bài: null là học viên thấy đề ngay; vắng mặt là server không báo. */
	examLock?: ClassAssignmentExamLock | null;
	duplicates?: string[];
	inviteEmailSent?: boolean;
	makeupDate?: string | null;
	due?: string;
	dueAt?: string;
	changed?: boolean;
	notifiedStudentCount?: number;
	patch?: KernelWritePatch;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === "string" && value.length > 0;
}

function isStringOrNull(value: unknown): value is string | null {
	return value === null || typeof value === "string";
}

function isNullableFiniteNumber(value: unknown): value is number | null {
	return (
		value === null || (typeof value === "number" && Number.isFinite(value))
	);
}

function isPromptRow(value: unknown): value is KernelAssignmentPromptRow {
	if (!isPlainRecord(value)) return false;
	const requiredStrings = [
		"id",
		"task",
		"genre",
		"skill",
		"part",
		"type",
		"title",
		"band",
		"source",
		"prompt",
		"intro",
		"passage",
		"transcript",
		"cueTopic",
		"cuePoints",
		"audioName",
		"imageUrl",
		"note",
		"status",
		"createdAt",
	] as const;
	for (const key of requiredStrings) {
		if (typeof value[key] !== "string") return false;
	}
	if (!isNonEmptyString(value.id)) return false;
	if (!Array.isArray(value.questions) || !Array.isArray(value.optionBank)) {
		return false;
	}
	if (
		!value.questions.every(
			(item) =>
				isPlainRecord(item) &&
				typeof item.stem === "string" &&
				typeof item.answer === "string" &&
				typeof item.alts === "string",
		)
	) {
		return false;
	}
	if (
		!value.optionBank.every((item): item is string => typeof item === "string")
	) {
		return false;
	}
	if (
		value.wordBank !== undefined &&
		(!Array.isArray(value.wordBank) ||
			!value.wordBank.every((item): item is string => typeof item === "string"))
	) {
		return false;
	}
	if (value.level !== undefined && typeof value.level !== "string") {
		return false;
	}
	if (value.audioUrl !== undefined && typeof value.audioUrl !== "string") {
		return false;
	}
	if (value.hasAudio !== undefined && typeof value.hasAudio !== "boolean") {
		return false;
	}
	if (value.writing !== undefined && value.writing !== null) {
		if (!isPlainRecord(value.writing)) return false;
		if (
			typeof value.writing.part !== "string" ||
			typeof value.writing.type !== "string" ||
			typeof value.writing.prompt !== "string"
		) {
			return false;
		}
	}
	return true;
}

export function parseKernelWritePatch(
	raw: unknown,
): KernelWritePatch | undefined {
	if (!isPlainRecord(raw) || typeof raw.kind !== "string") {
		return undefined;
	}
	switch (raw.kind) {
		case "prompt-status":
			if (
				!isNonEmptyString(raw.id) ||
				(raw.status !== "draft" && raw.status !== "ready")
			) {
				return undefined;
			}
			return { kind: "prompt-status", id: raw.id, status: raw.status };
		case "prompt":
			if (!isPromptRow(raw.prompt)) {
				return undefined;
			}
			return { kind: "prompt", prompt: raw.prompt };
		case "prompt-deleted":
			if (!isNonEmptyString(raw.id)) return undefined;
			return { kind: "prompt-deleted", id: raw.id };
		case "test-meta":
			if (
				!isNonEmptyString(raw.id) ||
				typeof raw.title !== "string" ||
				typeof raw.status !== "string" ||
				!isStringOrNull(raw.description) ||
				!isNullableFiniteNumber(raw.timeLimitSeconds) ||
				!isStringOrNull(raw.collection) ||
				!isStringOrNull(raw.testGroup)
			) {
				return undefined;
			}
			return {
				kind: "test-meta",
				id: raw.id,
				title: raw.title,
				description: raw.description,
				timeLimitSeconds: raw.timeLimitSeconds,
				collection: raw.collection,
				testGroup: raw.testGroup,
				status: raw.status,
			};
		case "test-deleted":
			if (!isNonEmptyString(raw.id)) return undefined;
			return { kind: "test-deleted", id: raw.id };
		case "vocab-group-renamed":
			if (
				!isNonEmptyString(raw.id) ||
				typeof raw.name !== "string" ||
				typeof raw.updatedAt !== "string"
			) {
				return undefined;
			}
			return {
				kind: "vocab-group-renamed",
				id: raw.id,
				name: raw.name,
				updatedAt: raw.updatedAt,
			};
		case "vocab-group-deleted":
			if (!isNonEmptyString(raw.id)) return undefined;
			return { kind: "vocab-group-deleted", id: raw.id };
		case "vocab-deck-meta":
			if (
				!isNonEmptyString(raw.id) ||
				typeof raw.title !== "string" ||
				typeof raw.lang !== "string" ||
				!isStringOrNull(raw.groupId) ||
				!isNullableFiniteNumber(raw.lessonNumber) ||
				!isStringOrNull(raw.topic)
			) {
				return undefined;
			}
			return {
				kind: "vocab-deck-meta",
				id: raw.id,
				title: raw.title,
				groupId: raw.groupId,
				lessonNumber: raw.lessonNumber,
				topic: raw.topic,
				lang: raw.lang,
			};
		case "vocab-decks-group-moved":
			if (
				!Array.isArray(raw.deckIds) ||
				!raw.deckIds.every((item): item is string => isNonEmptyString(item)) ||
				!isStringOrNull(raw.groupId)
			) {
				return undefined;
			}
			return {
				kind: "vocab-decks-group-moved",
				deckIds: raw.deckIds,
				groupId: raw.groupId,
			};
		case "vocab-decks-deleted":
			if (
				!Array.isArray(raw.deckIds) ||
				!raw.deckIds.every((item): item is string => isNonEmptyString(item))
			) {
				return undefined;
			}
			return {
				kind: "vocab-decks-deleted",
				deckIds: raw.deckIds,
			};
		case "vocab-suggestion-revoked":
			if (!isNonEmptyString(raw.id)) return undefined;
			return { kind: "vocab-suggestion-revoked", id: raw.id };
		default:
			return undefined;
	}
}

function parseWriteEnvelope(json: unknown): KernelWriteEnvelope {
	if (typeof json !== "object" || json === null || Array.isArray(json)) {
		return {};
	}
	const record = json as Record<string, unknown>;
	const envelope: KernelWriteEnvelope = {};
	if (typeof record.id === "string") envelope.id = record.id;
	if (
		Array.isArray(record.ids) &&
		record.ids.every((item): item is string => typeof item === "string")
	) {
		envelope.ids = record.ids;
	}
	if (
		Array.isArray(record.promptIds) &&
		record.promptIds.every((item): item is string => isNonEmptyString(item))
	) {
		envelope.promptIds = record.promptIds;
	}
	if (typeof record.count === "number") envelope.count = record.count;
	if (typeof record.updated === "number") envelope.updated = record.updated;
	if (typeof record.skipped === "number") envelope.skipped = record.skipped;
	if (typeof record.added === "number") envelope.added = record.added;
	if (typeof record.deleted === "number") envelope.deleted = record.deleted;
	if (typeof record.deletedDraftCount === "number") {
		envelope.deletedDraftCount = record.deletedDraftCount;
	}
	if (
		Array.isArray(record.releasedIds) &&
		record.releasedIds.every((item): item is string => isNonEmptyString(item))
	) {
		envelope.releasedIds = record.releasedIds;
	}
	if (
		record.examLock === null ||
		(isPlainRecord(record.examLock) &&
			(record.examLock.opensAt === null ||
				typeof record.examLock.opensAt === "string"))
	) {
		envelope.examLock = record.examLock as ClassAssignmentExamLock | null;
	}
	if (
		Array.isArray(record.duplicates) &&
		record.duplicates.every((item): item is string => typeof item === "string")
	) {
		envelope.duplicates = record.duplicates;
	}
	if (typeof record.inviteEmailSent === "boolean") {
		envelope.inviteEmailSent = record.inviteEmailSent;
	}
	if (typeof record.makeupDate === "string" || record.makeupDate === null) {
		envelope.makeupDate = record.makeupDate;
	}
	if (typeof record.due === "string") envelope.due = record.due;
	if (typeof record.dueAt === "string") envelope.dueAt = record.dueAt;
	if (typeof record.changed === "boolean") envelope.changed = record.changed;
	if (typeof record.notifiedStudentCount === "number") {
		envelope.notifiedStudentCount = record.notifiedStudentCount;
	}
	const patch = parseKernelWritePatch(record.patch);
	if (patch !== undefined) {
		envelope.patch = patch;
	}
	return envelope;
}

/**
 * Extract the machine reason and structured conflict fields from an error body
 * (`body.error ?? body.reason`, plus #570 duplicate-student fields).
 * Silently skips non-JSON/garbage.
 */
export async function parseErrorOptions(
	res: Response,
): Promise<HttpErrorOptions> {
	try {
		const json: unknown = await res.json();
		if (typeof json === "object" && json !== null && !Array.isArray(json)) {
			const record = json as Record<string, unknown>;
			const candidate = record.error ?? record.reason;
			const options: HttpErrorOptions = {};
			if (typeof candidate === "string") options.reason = candidate;
			if (typeof record.code === "string") options.code = record.code;
			const privatePrompts = parsePrivatePromptsError(record);
			if (privatePrompts) options.privatePrompts = privatePrompts;
			const privateMaterials = parsePrivateMaterialsError(record);
			if (privateMaterials) options.privateMaterials = privateMaterials;
			if (typeof record.existingStudentId === "string") {
				options.existingStudentId = record.existingStudentId;
			}
			if (typeof record.existingStudentName === "string") {
				options.existingStudentName = record.existingStudentName;
			}
			if (typeof record.portalLinked === "boolean") {
				options.portalLinked = record.portalLinked;
			}
			if (Array.isArray(record.parts)) {
				options.parts = record.parts.filter(
					(label): label is string => typeof label === "string",
				);
			}
			if (Array.isArray(record.conflictingDates)) {
				options.conflictingDates = record.conflictingDates.filter(
					(item): item is string => typeof item === "string",
				);
			}
			if (Array.isArray(record.otherManualDates)) {
				options.otherManualDates = record.otherManualDates.filter(
					(item): item is string => typeof item === "string",
				);
			}
			if (
				typeof record.manualSessionCount === "number" &&
				Number.isInteger(record.manualSessionCount) &&
				record.manualSessionCount >= 0
			) {
				options.manualSessionCount = record.manualSessionCount;
			}
			if (
				typeof record.overwriteHash === "string" &&
				record.overwriteHash.length > 0
			) {
				options.overwriteHash = record.overwriteHash;
			}
			if (Array.isArray(record.completedDates)) {
				options.completedDates = record.completedDates.filter(
					(item): item is string => typeof item === "string",
				);
			}
			if (Array.isArray(record.blockingDates)) {
				options.blockingDates = record.blockingDates.filter(
					(item): item is string => typeof item === "string",
				);
			}
			if (
				typeof record.protectedCount === "number" &&
				Number.isInteger(record.protectedCount) &&
				record.protectedCount >= 0
			) {
				options.protectedCount = record.protectedCount;
			}
			if (
				typeof record.targetLessonCount === "number" &&
				Number.isInteger(record.targetLessonCount) &&
				record.targetLessonCount >= 0
			) {
				options.targetLessonCount = record.targetLessonCount;
			}
			if (
				typeof record.settledCount === "number" &&
				Number.isInteger(record.settledCount) &&
				record.settledCount >= 0
			) {
				options.settledCount = record.settledCount;
			}
			if (
				typeof record.pastUnmarkedCount === "number" &&
				Number.isInteger(record.pastUnmarkedCount) &&
				record.pastUnmarkedCount >= 0
			) {
				options.pastUnmarkedCount = record.pastUnmarkedCount;
			}
			return options;
		}
	} catch {
		// Body-rác/không-JSON: reason stays undefined; status still classifies.
	}
	return {};
}

/**
 * Base path cho tám thao tác module/lesson theo phạm vi của `target`
 * (design D7, issue #394): template scope hoặc giáo trình của lớp.
 */
function curriculumBase(target: CurriculumTarget): string {
	return target.kind === "template"
		? `/api/syllabus-templates/${target.syllabusId}`
		: `/api/classes/${target.classId}/curriculum`;
}

/** Transport: POST a kernel write and resolve its parsed 2xx envelope. */
export async function postKernelCommand(
	baseUrl: string,
	action: KernelAction,
): Promise<KernelWriteEnvelope> {
	const req = kernelCommand(action);
	const method = req.method ?? "POST";
	const res = await fetch(`${baseUrl}${req.path}`, {
		method,
		credentials: "include",
		headers: { "content-type": "application/json" },
		body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
		// Serialized bus: a hung request would block every later write.
		signal: AbortSignal.timeout(15000),
	});
	if (!res.ok) {
		const details = await parseErrorOptions(res);
		throw new HttpError(
			res.status,
			`${method} ${req.path} failed: ${res.status}`,
			details,
		);
	}
	let json: unknown;
	try {
		json = await res.json();
	} catch {
		return {};
	}
	return parseWriteEnvelope(json);
}

/** Every kernel snapshot collection, per the API contract. */
const SNAPSHOT_COLLECTION_KEYS = [
	"students",
	"classes",
	"syllabi",
	"enrollments",
	"packages",
	"lessons",
	"assignments",
	"assignmentPrompts",
	"classAssignments",
	"assignmentTests",
	"invoices",
	"reports",
	"notifs",
	"commentBank",
	"vocabDecks",
] as const satisfies ReadonlyArray<keyof KernelSnapshot>;

/**
 * Optional snapshot collections (#363 RT-F8/F23): tolerated when absent on older
 * server payloads so deploy skew never blanks the teacher workspace, while still
 * verified as an array when present.
 */
const OPTIONAL_SNAPSHOT_COLLECTION_KEYS = [
	"vocabGroups",
	"vocabSuggestions",
	"holidays",
	"holidayShifts",
	"holidayCancels",
	"absenceShifts",
	// TOS-14 (#447): events — optional để deploy skew (web mới + server cũ)
	// không làm trắng workspace, precedent vocabSuggestions #363 RT-F8.
	"events",
	"classSessions",
	"sessionMeetings",
	"historyStudents",
] as const satisfies ReadonlyArray<keyof KernelSnapshot>;

// Compile-time completeness: every KernelSnapshot collection must appear in
// SNAPSHOT_COLLECTION_KEYS or OPTIONAL_SNAPSHOT_COLLECTION_KEYS, or a new
// contract field would silently skip the shape guard below.
type MissingSnapshotKey = Exclude<
	keyof KernelSnapshot,
	| (typeof SNAPSHOT_COLLECTION_KEYS)[number]
	| (typeof OPTIONAL_SNAPSHOT_COLLECTION_KEYS)[number]
	| "viewer"
>;
const allSnapshotKeysPresent: MissingSnapshotKey extends never ? true : never =
	true;
void allSnapshotKeysPresent;

/**
 * Minimal shape guard: a `200` body only counts as a snapshot when every
 * required contract collection is present and is an array, and every optional
 * collection is either absent or an array.
 */
export function isSnapshotShape(value: unknown): value is KernelSnapshot {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}
	const record = value as Record<string, unknown>;
	return (
		SNAPSHOT_COLLECTION_KEYS.every((key) => Array.isArray(record[key])) &&
		OPTIONAL_SNAPSHOT_COLLECTION_KEYS.every(
			(key) => record[key] === undefined || Array.isArray(record[key]),
		) &&
		(record.viewer === undefined ||
			(typeof record.viewer === "object" &&
				record.viewer !== null &&
				!Array.isArray(record.viewer) &&
				typeof (record.viewer as Record<string, unknown>).role === "string" &&
				typeof (record.viewer as Record<string, unknown>).canAccessFinance ===
					"boolean"))
	);
}

/** Transport: fetch the org-scoped kernel snapshot. */
export async function fetchKernelSnapshot(
	baseUrl: string,
	signal?: AbortSignal,
): Promise<KernelSnapshot> {
	const timeout = AbortSignal.timeout(15000);
	// Feature-detect: browsers without AbortSignal.any (Safari <17.4) fall
	// back to timeout-only — the pre-query behavior, not a silent floor raise.
	const composed =
		signal && typeof AbortSignal.any === "function"
			? AbortSignal.any([signal, timeout])
			: timeout;
	const res = await fetch(`${baseUrl}/api/kernel`, {
		credentials: "include",
		signal: composed,
	});
	if (!res.ok) {
		// Parse the body (plan #260): the account-role 403 carries
		// `error: ACCOUNT_STUDENT_ROLE` and QueryCache.onError must see it —
		// the machine code rides on `reason`; the message stays descriptive.
		const details = await parseErrorOptions(res);
		throw new HttpError(
			res.status,
			`GET /api/kernel failed: ${res.status}`,
			details,
		);
	}
	let json: unknown;
	try {
		json = await res.json();
	} catch (cause) {
		throw new MalformedSnapshotError("GET /api/kernel returned invalid JSON", {
			cause,
		});
	}
	if (!isSnapshotShape(json)) {
		throw new MalformedSnapshotError(
			"GET /api/kernel 200 response did not match the snapshot shape",
		);
	}
	return json;
}

/**
 * The one and only kernel query key — every GET (initial load, bus refresh,
 * manual reconcile) shares this single cache entry, so a newer fetch always
 * supersedes an older one and a stale apply can never overwrite fresh data.
 */
export const kernelQueryKey = ["kernel"] as const;

interface SpeculativeKernelSlot {
	token: symbol;
	baseUrl: string;
	controller: AbortController;
	promise: Promise<KernelSnapshot>;
}

let speculativeKernelSlot: SpeculativeKernelSlot | null = null;

/**
 * Start a raw `/api/kernel` fetch before `QueryCache` sees it, so unauthenticated
 * or non-teacher `beforeLoad` exits can abort and discard it without firing
 * `QueryCache.onError` (`reauth()` / `markRoleBlocked()`).
 */
export function startSpeculativeKernelFetch(baseUrl: string): symbol {
	if (speculativeKernelSlot) {
		speculativeKernelSlot.controller.abort();
		speculativeKernelSlot = null;
	}
	const token = Symbol("speculative-kernel");
	const controller = new AbortController();
	const promise = fetchKernelSnapshot(baseUrl, controller.signal);
	// Attach a no-op rejection observer so an early 401/403 never emits an
	// unhandled rejection before `beforeLoad` settles and either discards or
	// hands off the promise to TanStack Query.
	void promise.catch(() => undefined);
	speculativeKernelSlot = { token, baseUrl, controller, promise };
	return token;
}

/** Abort and clear the speculative fetch only if `token` still owns the slot. */
export function discardSpeculativeKernelFetch(token: symbol): void {
	if (speculativeKernelSlot?.token !== token) return;
	speculativeKernelSlot.controller.abort();
	speculativeKernelSlot = null;
}

/**
 * Hand off an in-flight/settled speculative fetch to TanStack Query once the
 * caller confirms the session is an authorized teacher.
 */
export function consumeSpeculativeKernelFetch(
	baseUrl: string,
	signal?: AbortSignal,
): Promise<KernelSnapshot> | null {
	if (speculativeKernelSlot?.baseUrl !== baseUrl) return null;
	const slot = speculativeKernelSlot;
	speculativeKernelSlot = null;
	if (!signal) return slot.promise;
	if (signal.aborted) {
		slot.controller.abort(signal.reason);
		return slot.promise;
	}
	const onAbort = () => slot.controller.abort(signal.reason);
	signal.addEventListener("abort", onAbort, { once: true });
	return slot.promise.finally(() => {
		signal.removeEventListener("abort", onAbort);
	});
}

export function resetSpeculativeKernelFetchForTest(): void {
	speculativeKernelSlot?.controller.abort();
	speculativeKernelSlot = null;
}

/** Query options for the kernel snapshot: abort-aware GET with shape guard. */
export function kernelQueryOptions(baseUrl: string) {
	return queryOptions({
		queryKey: kernelQueryKey,
		queryFn: ({ signal }) =>
			consumeSpeculativeKernelFetch(baseUrl, signal) ??
			fetchKernelSnapshot(baseUrl, signal),
		staleTime: Number.POSITIVE_INFINITY,
		// Người vừa đổi khỏi vai trò giáo viên đứng lớp bị từ chối đúng một lần vì
		// cookie ngữ cảnh cũ; máy chủ xóa cookie ngay trong lần từ chối đó.
		retry: (failureCount, error) =>
			failureCount < 1 &&
			isHttpError(error) &&
			error.code === CLASS_SCOPE_FORBIDDEN_CODE,
		retryDelay: 0,
	});
}

export function applyKernelWritePatch(
	snapshot: KernelSnapshot,
	patch: KernelWritePatch,
): KernelSnapshot | null {
	switch (patch.kind) {
		case "prompt-status": {
			let found = false;
			const assignmentPrompts = snapshot.assignmentPrompts.map((row) => {
				if (row.id !== patch.id) return row;
				found = true;
				return { ...row, status: patch.status };
			});
			if (!found) return null;
			return { ...snapshot, assignmentPrompts };
		}
		case "prompt": {
			let found = false;
			const assignmentPrompts = snapshot.assignmentPrompts.map((row) => {
				if (row.id !== patch.prompt.id) return row;
				found = true;
				// Phản hồi sửa đề không kèm người soạn; giữ lại từ snapshot.
				return row.ownership && !patch.prompt.ownership
					? { ...patch.prompt, ownership: row.ownership }
					: patch.prompt;
			});
			if (!found) return null;
			return { ...snapshot, assignmentPrompts };
		}
		case "prompt-deleted":
			return {
				...snapshot,
				assignmentPrompts: snapshot.assignmentPrompts.filter(
					(row) => row.id !== patch.id,
				),
			};
		case "test-meta": {
			let found = false;
			const assignmentTests = snapshot.assignmentTests.map((row) => {
				if (row.id !== patch.id) return row;
				found = true;
				return {
					...row,
					title: patch.title,
					description: patch.description,
					timeLimitSeconds: patch.timeLimitSeconds,
					collection: patch.collection,
					testGroup: patch.testGroup,
					status: patch.status,
				};
			});
			if (!found) return null;
			return { ...snapshot, assignmentTests };
		}
		case "test-deleted":
			return {
				...snapshot,
				assignmentTests: snapshot.assignmentTests.filter(
					(row) => row.id !== patch.id,
				),
			};
		case "vocab-group-renamed": {
			if (!Array.isArray(snapshot.vocabGroups)) return null;
			let found = false;
			const vocabGroups = snapshot.vocabGroups.map((group) => {
				if (group.id !== patch.id) return group;
				found = true;
				return { ...group, name: patch.name, updatedAt: patch.updatedAt };
			});
			if (!found) return null;
			return { ...snapshot, vocabGroups };
		}
		case "vocab-group-deleted": {
			const vocabGroups = (snapshot.vocabGroups ?? []).filter(
				(group) => group.id !== patch.id,
			);
			const vocabDecks = snapshot.vocabDecks.map((deck) =>
				deck.groupId === patch.id ? { ...deck, groupId: null } : deck,
			);
			return { ...snapshot, vocabGroups, vocabDecks };
		}
		case "vocab-deck-meta": {
			let found = false;
			const vocabDecks = snapshot.vocabDecks.map((deck) => {
				if (deck.id !== patch.id) return deck;
				found = true;
				return {
					...deck,
					title: patch.title,
					groupId: patch.groupId,
					lessonNumber: patch.lessonNumber,
					topic: patch.topic,
					lang: patch.lang,
				};
			});
			if (!found) return null;
			return { ...snapshot, vocabDecks };
		}
		case "vocab-decks-group-moved": {
			const movedSet = new Set(patch.deckIds);
			const foundIds = new Set<string>();
			const vocabDecks = snapshot.vocabDecks.map((deck) => {
				if (!movedSet.has(deck.id)) return deck;
				foundIds.add(deck.id);
				return { ...deck, groupId: patch.groupId };
			});
			if (foundIds.size !== movedSet.size) return null;
			return { ...snapshot, vocabDecks };
		}
		case "vocab-decks-deleted": {
			const deletedSet = new Set(patch.deckIds);
			const vocabDecks = snapshot.vocabDecks.filter(
				(deck) => !deletedSet.has(deck.id),
			);
			const vocabSuggestions = (snapshot.vocabSuggestions ?? []).filter(
				(suggestion) => !deletedSet.has(suggestion.deckId),
			);
			return { ...snapshot, vocabDecks, vocabSuggestions };
		}
		case "vocab-suggestion-revoked":
			return {
				...snapshot,
				vocabSuggestions: (snapshot.vocabSuggestions ?? []).filter(
					(suggestion) => suggestion.id !== patch.id,
				),
			};
	}
}

export const SIDE_QUERY_EXEMPT_ACTION_TYPES = new Set<KernelAction["type"]>([
	// Prompt bank
	"create-assignment-prompt",
	"update-assignment-prompt",
	"delete-assignment-prompt",
	// Test bank
	"create-assignment-test",
	"update-assignment-test",
	"delete-assignment-test",
	"set-assignment-test-parts",
	// Vocab bank
	"create-vocab-group",
	"rename-vocab-group",
	"delete-vocab-group",
	"create-vocab-deck",
	"rename-vocab-deck",
	"move-vocab-decks-group",
	"delete-vocab-deck",
	"delete-vocab-decks-bulk",
	"upsert-vocab-word",
	"import-vocab-csv-decks",
	"import-vocab-deck-words",
	"remove-vocab-word",
	"clone-vocab-library-decks",
	"clone-vocab-teacher-decks",
	"suggest-vocab-deck",
	"revoke-vocab-suggestion",
	// Comment bank
	"add-comment-bank",
]);

export const VOCAB_PROGRESS_AFFECTING_ACTION_TYPES = new Set<
	KernelAction["type"]
>([
	"create-vocab-deck",
	"rename-vocab-deck",
	"move-vocab-decks-group",
	"delete-vocab-deck",
	"delete-vocab-decks-bulk",
	"upsert-vocab-word",
	"import-vocab-csv-decks",
	"import-vocab-deck-words",
	"remove-vocab-word",
	"clone-vocab-library-decks",
	"clone-vocab-teacher-decks",
	"suggest-vocab-deck",
	"revoke-vocab-suggestion",
]);

export function isVocabProgressAffectingAction(action?: KernelAction): boolean {
	return (
		action !== undefined &&
		VOCAB_PROGRESS_AFFECTING_ACTION_TYPES.has(action.type)
	);
}

export function isSideQueryExemptAction(action?: KernelAction): boolean {
	return (
		action !== undefined && SIDE_QUERY_EXEMPT_ACTION_TYPES.has(action.type)
	);
}

export interface KernelCommandBusDeps {
	postCommand(action: KernelAction): Promise<KernelWriteEnvelope>;
	/**
	 * Refetch the kernel snapshot through the shared `['kernel']` query.
	 * Resolves when the fresh snapshot landed in the cache; throws on any
	 * transport/HTTP failure (upstream is `refetchQueries` with
	 * `throwOnError: true`).
	 */
	refetch(action?: KernelAction): Promise<void>;
	/**
	 * Apply a server-returned patch in-place into the cached `['kernel']`
	 * snapshot. Resolves true when applied; false falls back to `refetch`.
	 */
	applyPatch?(
		action: KernelAction,
		patch: KernelWritePatch,
	): boolean | Promise<boolean>;
	/**
	 * `true` once a write may have landed that the cached snapshot does not show,
	 * `false` again when a full reload succeeded. A patch is no full reload.
	 */
	onSnapshotOutdated?(outdated: boolean): void;
	/**
	 * A typed `401` reached the bus — the session died mid-flight. Retrying
	 * cannot help; the host must re-authenticate (sign out + login redirect).
	 */
	onAuthLost(): void;
	/**
	 * A `403 ACCOUNT_STUDENT_ROLE` reached the bus — the account is a student
	 * on the teacher app (plan #260); the host swaps the UI for the blocked
	 * view. Optional so ad-hoc test buses can omit it.
	 */
	onRoleBlocked?(reason?: string): void;
}

export interface KernelCommandRunOptions {
	/**
	 * Skip the post-write snapshot refetch so multi-batch callers can execute
	 * sequential writes and call `refresh()` once at the end.
	 */
	skipRefresh?: boolean;
}

export interface KernelCommandBus {
	run(
		action: KernelAction,
		options?: KernelCommandRunOptions,
	): Promise<KernelCommandResult>;
	/**
	 * Serialized snapshot refresh — the reconcile path callers use after a
	 * `committed` or `outcome-unknown` result. Chaining on the write queue
	 * guarantees a stale snapshot can never overwrite a newer write's apply.
	 * Resolves false when the snapshot is unreachable.
	 */
	refresh(): Promise<boolean>;
}

/**
 * Only the exact account-role / teacher-allowlist / membership codes trigger the blocked
 * exit — never a bare 403 (e.g. the legacy "no membership after bootstrap").
 * Shared with the QueryCache read path (query-client.ts) so both gates stay in
 * lockstep.
 */
export function isStudentRoleRejected(error: unknown): error is HttpError {
	return (
		isHttpError(error) &&
		error.status === 403 &&
		(error.reason === ACCOUNT_ERROR_CODES.STUDENT_ON_TEACHER_APP ||
			error.reason === ACCOUNT_ERROR_CODES.TEACHER_NOT_ALLOWED ||
			error.reason === ACCOUNT_ERROR_CODES.TEACHER_EMAIL_UNVERIFIED ||
			error.reason === ACCOUNT_ERROR_CODES.STAFF_INVITATION_PENDING ||
			error.reason === ACCOUNT_ERROR_CODES.MEMBERSHIP_SUSPENDED)
	);
}

/**
 * Serialized command bus: kernel writes run one at a time, each followed by
 * a snapshot refetch through the QueryClient. Serialization removes every
 * interleaving hole — a later write's POST always lands after the previous
 * write's refresh settled, so no snapshot can be applied stale and no
 * successful write can be dropped.
 *
 * An identical action dispatched while one is still pending shares the
 * in-flight result instead of queueing a second POST (double-click guard).
 */
export function createKernelCommandBus(
	deps: KernelCommandBusDeps,
): KernelCommandBus {
	const REFRESH_ATTEMPTS = 2;
	let queue: Promise<unknown> | null = null;
	const inFlight = new Map<string, Promise<KernelCommandResult>>();

	function enqueue<T>(start: () => Promise<T>): Promise<T> {
		// Start immediately when idle; chain behind the previous operation
		// otherwise so POSTs and snapshot refetches stay strictly serialized.
		const result = queue ? queue.then(start) : start();
		queue = result.catch(() => undefined);
		return result;
	}

	async function reload(action?: KernelAction): Promise<void> {
		await deps.refetch(action);
		deps.onSnapshotOutdated?.(false);
	}

	async function runOne(
		action: KernelAction,
		options?: KernelCommandRunOptions,
	): Promise<KernelCommandResult> {
		const result = await writeAndReload(action, options);
		if (result.kind === "committed" || result.kind === "outcome-unknown") {
			deps.onSnapshotOutdated?.(true);
		}
		return result;
	}

	async function writeAndReload(
		action: KernelAction,
		options?: KernelCommandRunOptions,
	): Promise<KernelCommandResult> {
		let envelope: KernelWriteEnvelope;
		try {
			envelope = await deps.postCommand(action);
		} catch (error) {
			// A dead session rejects the write before commit — the host must
			// re-authenticate; a retry would hit the same dead session.
			if (isHttpError(error) && error.status === 401) {
				deps.onAuthLost();
			}
			// A student-role session is likewise beyond retry (plan #260).
			if (isStudentRoleRejected(error)) {
				deps.onRoleBlocked?.(error.reason);
			}
			const classified = classifyWriteFailure(error);
			return classified.kind === "definite-failure"
				? {
						kind: "definite-failure",
						status: classified.status,
						error,
						reason: isHttpError(error) ? error.reason : undefined,
						code: isHttpError(error) ? error.code : undefined,
					}
				: { kind: "outcome-unknown", error };
		}
		const {
			id,
			ids,
			promptIds,
			count,
			updated,
			skipped,
			added,
			deleted,
			deletedDraftCount,
			releasedIds,
			examLock,
			duplicates,
			inviteEmailSent,
			makeupDate,
			due,
			dueAt,
			changed,
			notifiedStudentCount,
		} = envelope;
		const payload: { id?: string } & KernelCommandPayload = {
			id,
			...(ids !== undefined ? { ids } : {}),
			...(promptIds !== undefined ? { promptIds } : {}),
			...(count !== undefined ? { count } : {}),
			updated,
			skipped,
			...(added !== undefined ? { added } : {}),
			...(deleted !== undefined ? { deleted } : {}),
			...(deletedDraftCount !== undefined ? { deletedDraftCount } : {}),
			...(releasedIds !== undefined ? { releasedIds } : {}),
			...(examLock !== undefined ? { examLock } : {}),
			duplicates,
			...(inviteEmailSent !== undefined ? { inviteEmailSent } : {}),
			...(makeupDate !== undefined ? { makeupDate } : {}),
			...(due !== undefined ? { due } : {}),
			...(dueAt !== undefined ? { dueAt } : {}),
			...(changed !== undefined ? { changed } : {}),
			...(notifiedStudentCount !== undefined ? { notifiedStudentCount } : {}),
		};
		if (options?.skipRefresh) {
			return { kind: "committed", ...payload };
		}
		if (envelope.patch !== undefined && deps.applyPatch) {
			try {
				const applied = await deps.applyPatch(action, envelope.patch);
				if (applied) {
					return { kind: "refreshed", ...payload };
				}
			} catch {
				// Fallback to full snapshot refetch if in-place patch fails unexpectedly.
			}
		}
		for (let attempt = 1; attempt <= REFRESH_ATTEMPTS; attempt++) {
			try {
				await reload(action);
				return { kind: "refreshed", ...payload };
			} catch (error) {
				if (isHttpError(error) && error.status === 401) {
					deps.onAuthLost();
					return { kind: "committed", ...payload };
				}
				if (isStudentRoleRejected(error)) {
					deps.onRoleBlocked?.(error.reason);
					return { kind: "committed", ...payload };
				}
			}
		}
		return { kind: "committed", ...payload };
	}

	return {
		run(action, options) {
			const key = `${options?.skipRefresh ? "no-refresh:" : ""}${JSON.stringify(action)}`;
			const pending = inFlight.get(key);
			if (pending) return pending;
			const result = enqueue(() => runOne(action, options));
			inFlight.set(key, result);
			void result.finally(() => {
				if (inFlight.get(key) === result) inFlight.delete(key);
			});
			return result;
		},
		refresh() {
			return enqueue(async () => {
				try {
					await reload();
					return true;
				} catch (error) {
					// A dead session cannot reconcile either — route it to
					// re-auth instead of reporting a misleading "unreachable".
					if (isHttpError(error) && error.status === 401) {
						deps.onAuthLost();
					}
					if (isStudentRoleRejected(error)) {
						deps.onRoleBlocked?.(error.reason);
					}
					return false;
				}
			});
		},
	};
}
