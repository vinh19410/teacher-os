/**
 * Pipeline audit & đồng bộ buổi học cho một lớp `auto` đang học dở khi giáo
 * viên đổi/cập nhật bản copy giáo trình (`syllabus.class_id = <classId>`).
 *
 * Nguyên tắc an toàn:
 * - Mặc định read-only (`dry-run`); ghi dữ liệu chỉ qua `applySyncClassSessionsPlan`.
 * - Chỉ thao tác trên đúng 1 lớp trong đúng `targetOrgId` (`class.id = ? AND class.org_id = ?`).
 *   Tuyệt đối không đụng template dùng chung (`syllabus.class_id IS NULL`), lớp khác,
 *   lịch sử `lesson` của enrollment `removed`, bảng `invoice` hay `payment_transaction`.
 * - Fail-closed nếu không có bản copy giáo trình, số bài học `0` hoặc `> 52`,
 *   `scheduling_mode = 'manual'`, có `class_session`, có `lesson` legacy `date IS NULL`,
 *   `schedule` / `start_date` không hợp lệ, `M < protectedDates.length`,
 *   hoặc ngày sắp cắt dính `attendance_absence_shift`, `class_assignment.session_date`,
 *   `lesson_material`, hoặc chuỗi `holiday_session_shift` chồng phức tạp.
 *   Riêng `lesson_material` có thể gỡ chủ động bằng `detachTrimmedMaterials`: chỉ
 *   xóa liên kết ở ngày bị cắt, không bao giờ đụng bảng `material` hay file R2.
 * - Với `class_session_meeting` trên ngày sắp cắt: giữ nguyên bản ghi có recording
 *   (`recording_storage_key IS NOT NULL`, `trim(recording_url) != ''`, hoặc
 *   `recording_status = 'expired'`) và chỉ clear metadata Zoom; không có recording
 *   thì xóa bản ghi meeting (cảnh báo nếu có `zoom_meeting_id` cần dọn thủ công).
 * - Chụp preimage JSON + sinh rollback SQL đầy đủ theo đúng thứ tự FK trước khi apply,
 *   chạy live preflight SHA-256 `stateHash` chống TOCTOU, và hậu kiểm toàn diện sau apply.
 */
import { createHash, randomUUID } from "node:crypto";
import { planHolidayShift } from "@teacher-os/api/holiday-plan";
import {
	isoToLessonWeekday,
	parseStartDateStrict,
	parseStoredSchedule,
	scheduleDurationMinutes,
} from "@teacher-os/api/skeleton";
import {
	addDaysISO,
	vietnamSessionEndMs,
	vietnamTodayISO,
} from "@teacher-os/api/vietnam-date";
import {
	createD1VocabPromoteRunner,
	createLibsqlVocabPromoteRunner,
	resolveTargetTeacherOrgId,
	resolveVocabD1Database,
	type SqlStatement,
	type VocabPromoteSqlRunner,
} from "../seed/promote-vocab";
import { redactSensitive } from "./orphan-materials";
import {
	normalizeClassName,
	normalizeClassNamePunctuationFree,
} from "./restructure-class-syllabus";

export type SyncClassSessionsSqlRunner = VocabPromoteSqlRunner;

const ID_CHUNK_SIZE = 70;
const MAX_D1_BIND_PARAMS = 100;
const MAX_SYLLABUS_LESSONS = 52;
const SCAN_CAP_DAYS = 7 * 52 * 4;
const LESSON_INSERT_CHUNK = 5; // 5 * 16 = 80 <= 100
const HOLIDAY_SHIFT_INSERT_CHUNK = 10; // 10 * 7 = 70 <= 100
const HOLIDAY_CANCEL_INSERT_CHUNK = 12; // 12 * 6 = 72 <= 100
// 2 + 20 * 2 = 42 bind; chuỗi OR ngắn để không chạm trần độ sâu biểu thức của D1.
const MATERIAL_DELETE_CHUNK = 20;

const REQUIRED_TABLES = [
	"class",
	"syllabus",
	"syllabus_module",
	"syllabus_lesson",
	"lesson",
	"enrollment",
	"session_package",
	"organization_holiday",
	"organization_holiday_class",
	"holiday_session_shift",
	"holiday_session_cancel",
	"attendance_absence_shift",
	"class_session_meeting",
	"class_session",
	"class_assignment",
	"lesson_material",
	"invoice",
	"payment_transaction",
] as const;

const SETTLED_STATUSES = new Set(["completed", "absent", "cancelled"]);
const PROTECTED_STATUSES = new Set(["completed", "absent", "cancelled"]);

export type CutoffMode = "as-of-ms" | "today-date";
export type TimelineClassification = "non-teaching" | "protected" | "trimmable";

export interface SyncClassRow {
	id: string;
	orgId: string;
	name: string;
	level: string;
	type: string;
	mode: string;
	status: string;
	schedulingMode: string;
	schedule: string;
	startDate: string;
	syllabusId: string | null;
	sessionsTotal: number;
	sessionsDone: number;
}

export interface SyncSyllabusRow {
	id: string;
	orgId: string;
	name: string;
	level: string;
	type: string;
	skills: string;
	description: string;
	totalLessons: number;
	classId: string | null;
	sourceTemplateId: string | null;
	createdAt: number;
}

export interface SyncSyllabusModuleRow {
	id: string;
	orgId: string;
	syllabusId: string;
	title: string;
	description: string;
	position: number;
	createdAt: number;
}

export interface SyncSyllabusLessonRow {
	id: string;
	orgId: string;
	moduleId: string;
	title: string;
	objectives: string;
	materials: string;
	kind: string;
	status: string;
	position: number;
	createdAt: number;
}

export interface SyncFlatSyllabusLesson {
	ordinal: number;
	lesson: SyncSyllabusLessonRow;
	moduleId: string;
	moduleIndex: number;
}

export interface SyncEnrollmentRow {
	id: string;
	orgId: string;
	classId: string;
	studentId: string;
	status: string;
	removedAt: number | null;
	createdAt: number;
}

export interface SyncSessionPackageRow {
	id: string;
	orgId: string;
	studentId: string;
	enrollmentId: string | null;
	total: number;
	price: number;
	mode: string;
	start: string;
	expiry: string;
	status: string;
	createdAt: number;
}

export interface SyncLessonRow {
	id: string;
	orgId: string;
	classId: string;
	enrollmentId: string;
	day: number;
	time: string;
	dur: number;
	date: string | null;
	type: string;
	status: string;
	attendance: string | null;
	attendanceNote: string | null;
	completedAt: number | null;
	topic: string;
	zoom: string;
	createdAt: number;
}

export interface SyncClassSessionRow {
	id: string;
	orgId: string;
	classId: string;
	date: string;
	time: string;
	dur: number;
}

export interface SyncHolidayRow {
	id: string;
	orgId: string;
	name: string;
	fromDate: string;
	toDate: string;
	scope: string;
	mode: "shift" | "cancel";
	createdAt: number;
}

export interface SyncHolidayShiftRow {
	id: string;
	orgId: string;
	holidayId: string;
	classId: string;
	originalDate: string;
	makeupDate: string;
	createdAt: number;
}

export interface SyncHolidayCancelRow {
	id: string;
	orgId: string;
	holidayId: string;
	classId: string;
	date: string;
	createdAt: number;
}

export interface SyncAbsenceShiftRow {
	id: string;
	orgId: string;
	classId: string;
	enrollmentId: string;
	sourceLessonId: string;
	makeupLessonId: string;
	originalDate: string;
	makeupDate: string;
	createdAt: number;
}

export interface SyncClassSessionMeetingRow {
	id: string;
	orgId: string;
	classId: string;
	date: string;
	joinUrl: string;
	zoomMeetingId: string | null;
	zoomAccountId: string | null;
	scheduledStartMs: number | null;
	scheduledEndMs: number | null;
	recordingPassword: string | null;
	recordingUrl: string;
	recordingStatus: string;
	recordingError: string | null;
	recordingSyncedAt: number | null;
	recordingStorageKey: string | null;
	recordingSizeBytes: number | null;
	recordingMimeType: string | null;
	recordingUploadedAt: number | null;
	recordingExpiresAt: number | null;
	recordingZoomTrashStatus: string;
	recordingZoomTrashAttempts: number;
	recordingZoomTrashNextRetryAt: number | null;
	recordingReupAttempts: number;
	recordingReupLeaseUntil: number | null;
	recordingNextRetryAt: number | null;
	recordingPartial: number;
	recordingZoomMeetingUuid: string | null;
	createdAt: number;
	updatedAt: number;
}

export interface SyncClassAssignmentDateRow {
	id: string;
	orgId: string;
	classId: string;
	sessionDate: string;
}

export interface SyncLessonMaterialDateRow {
	orgId: string;
	classId: string;
	date: string;
	materialId: string;
	position: number;
	category: string;
	sourceTitle: string | null;
	sourcePageStart: number | null;
	sourcePageEnd: number | null;
	createdAt: number;
}

export interface TimelineEntry {
	ordinal: number;
	date: string;
	isPast: boolean;
	isNonTeaching: boolean;
	classification: TimelineClassification;
	protectionReasons: string[];
	completed: number;
	absent: number;
	upcoming: number;
	cancelled: number;
	holiday: number;
	hasZoom: boolean;
	hasRecording: boolean;
	hasAssignments: boolean;
	hasMaterials: boolean;
	rows: SyncLessonRow[];
}

export interface StatusDistribution {
	done: number;
	current: number;
	upcoming: number;
	other: number;
}

export interface ClassSessionsAuditResult {
	targetOrgId: string;
	matchedVia:
		| "class_id"
		| "exact_normalized"
		| "punctuation_normalized"
		| "token_subset";
	cutoffMode: CutoffMode;
	cutoffAsOfMs: number | null;
	cutoffTodayISO: string;
	classInfo: SyncClassRow;
	syllabus: SyncSyllabusRow | null;
	modules: SyncSyllabusModuleRow[];
	flatLessons: SyncFlatSyllabusLesson[];
	syllabusStatusBefore: StatusDistribution;
	enrollments: SyncEnrollmentRow[];
	activeEnrollments: SyncEnrollmentRow[];
	invitedEnrollments: SyncEnrollmentRow[];
	removedEnrollments: SyncEnrollmentRow[];
	slotLabelByEnrollmentId: Record<string, string>;
	sessionPackages: SyncSessionPackageRow[];
	lessons: SyncLessonRow[];
	activeLessons: SyncLessonRow[];
	removedLessons: SyncLessonRow[];
	undatedLessonCount: number;
	classSessions: SyncClassSessionRow[];
	applicableHolidays: SyncHolidayRow[];
	holidaySessionShifts: SyncHolidayShiftRow[];
	holidaySessionCancels: SyncHolidayCancelRow[];
	attendanceAbsenceShifts: SyncAbsenceShiftRow[];
	meetings: SyncClassSessionMeetingRow[];
	classAssignments: SyncClassAssignmentDateRow[];
	lessonMaterials: SyncLessonMaterialDateRow[];
	timeline: TimelineEntry[];
	teachingDatesCount: number;
	stateHash: string;
	removedLessonsHash: string;
	invoiceStateHash: string;
}

export interface PlannedPastLessonUpdate {
	lessonId: string;
	date: string;
	enrollmentId: string;
	oldStatus: string;
	oldCompletedAt: number | null;
	newStatus: "completed";
	newCompletedAt: number | null;
}

export interface PlannedMeetingClear {
	before: SyncClassSessionMeetingRow;
	newRecordingStatus: string;
	newUpdatedAt: number;
}

export interface ZoomManualCleanupWarning {
	date: string;
	zoomMeetingId: string;
	preservedRecording: boolean;
}

export interface PlannedSyllabusStatusChange {
	syllabusLessonId: string;
	ordinal: number;
	fromStatus: string;
	toStatus: "done" | "upcoming";
}

export interface PlannedPackageTotalChange {
	packageId: string;
	enrollmentId: string;
	slotLabel: string;
	fromTotal: number;
	toTotal: number;
}

export interface SyncClassSessionsPreimage {
	capturedAt: string;
	targetOrgId: string;
	classInfo: SyncClassRow;
	syllabus: SyncSyllabusRow;
	syllabusLessons: SyncSyllabusLessonRow[];
	enrollments: SyncEnrollmentRow[];
	sessionPackages: SyncSessionPackageRow[];
	lessons: SyncLessonRow[];
	holidaySessionShifts: SyncHolidayShiftRow[];
	holidaySessionCancels: SyncHolidayCancelRow[];
	attendanceAbsenceShifts: SyncAbsenceShiftRow[];
	meetings: SyncClassSessionMeetingRow[];
	lessonMaterials: SyncLessonMaterialDateRow[];
	stateHash: string;
	removedLessonsHash: string;
	invoiceStateHash: string;
}

export interface SyncClassSessionsPlanOptions {
	markPastCompleted: boolean;
	syncSyllabusStatus: boolean;
	detachTrimmedMaterials: boolean;
}

export interface SyncClassSessionsPlan {
	audit: ClassSessionsAuditResult;
	options: SyncClassSessionsPlanOptions;
	direction: "expand" | "trim" | "keep";
	targetLessonsCount: number;
	currentTeachingDatesCount: number;
	protectedDates: string[];
	trimmableDates: string[];
	doneCount: number;
	syllabusStatusBefore: StatusDistribution;
	syllabusStatusAfter: StatusDistribution;
	pastMarkedLessons: PlannedPastLessonUpdate[];
	pastMarkedDates: string[];
	trimmedTeachingDates: string[];
	allDeletedDates: string[];
	lessonsToDelete: SyncLessonRow[];
	holidayShiftsToDelete: SyncHolidayShiftRow[];
	holidayCancelsToDelete: SyncHolidayCancelRow[];
	meetingsToDelete: SyncClassSessionMeetingRow[];
	meetingsToClearZoom: PlannedMeetingClear[];
	zoomManualCleanupWarnings: ZoomManualCleanupWarning[];
	materialsToDetach: SyncLessonMaterialDateRow[];
	/**
	 * SHA-256 của toàn bộ câu rollback: hai lượt chạy cùng mã thì dùng chung được file
	 * rollback. Kế hoạch thêm buổi sinh id mới nên mã khác nhau ở mỗi lượt.
	 */
	rollbackDigest: string;
	addedTeachingDates: string[];
	lessonsToInsert: SyncLessonRow[];
	holidayShiftsToInsert: SyncHolidayShiftRow[];
	holidayCancelsToInsert: SyncHolidayCancelRow[];
	syllabusStatusChanges: PlannedSyllabusStatusChange[];
	updateSyllabusTotalLessonsTo: number | null;
	updateClassSessionsTotalTo: number | null;
	updateClassSyllabusIdTo: string | null;
	packageTotalChanges: PlannedPackageTotalChange[];
	missingSessionPackageSlots: string[];
	preimage: SyncClassSessionsPreimage;
	markPastStatements: SqlStatement[];
	deleteHolidayStatements: SqlStatement[];
	meetingCleanupStatements: SqlStatement[];
	detachMaterialStatements: SqlStatement[];
	deleteLessonStatements: SqlStatement[];
	insertLessonStatements: SqlStatement[];
	insertHolidayStatements: SqlStatement[];
	syllabusLessonStatusStatements: SqlStatement[];
	syllabusMetaStatements: SqlStatement[];
	classMetaStatements: SqlStatement[];
	sessionPackageStatements: SqlStatement[];
	rollbackStatements: SqlStatement[];
	expectedStateHash: string;
	consumed?: boolean;
}

export interface VerifySyncClassSessionsResult {
	ok: boolean;
	classSessionsTotal: number;
	expectedSessionsTotal: number;
	classSyllabusIdMatches: boolean;
	syllabusTotalLessons: number;
	teachingDatesCount: number;
	activeEnrollmentsCount: number;
	pastUpcomingEligibleCount: number;
	mismatchedPackages: number;
	syllabusStatusMismatches: number;
	removedLessonsUnchanged: boolean;
	invoiceUnchanged: boolean;
	preservedRecordingsIntact: boolean;
	expectedStateHash: string;
	actualStateHash: string;
	mismatches: string[];
}

function toNullableString(value: unknown): string | null {
	if (value === null || value === undefined) return null;
	return String(value);
}

function toInt(value: unknown, fallback = 0): number {
	const n = Number(value);
	return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function toNullableInt(value: unknown): number | null {
	if (value === null || value === undefined) return null;
	const n = Number(value);
	return Number.isFinite(n) ? Math.trunc(n) : null;
}

function compareString(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

function assertBindLimit(stmt: SqlStatement): SqlStatement {
	const count = stmt.args?.length ?? 0;
	const placeholders = stmt.sql.match(/\?/g)?.length ?? 0;
	if (placeholders !== count) {
		throw new Error(
			`Internal error: SQL bind param mismatch (placeholders=${placeholders}, args=${count}).`,
		);
	}
	if (count > MAX_D1_BIND_PARAMS) {
		throw new Error(
			`Internal error: SQL statement exceeds D1 bind param cap (${count} > ${MAX_D1_BIND_PARAMS}).`,
		);
	}
	return stmt;
}

function sqlLiteral(value: unknown): string {
	if (value === null || value === undefined) return "NULL";
	if (typeof value === "boolean") return value ? "1" : "0";
	if (typeof value === "bigint") return value.toString();
	if (typeof value === "number") {
		return Number.isFinite(value) ? String(Math.trunc(value)) : "0";
	}
	return `'${String(value).replace(/'/g, "''")}'`;
}

async function queryRowsInIdChunks(
	runner: SyncClassSessionsSqlRunner,
	ids: readonly string[],
	sqlBuilder: (placeholders: string) => string,
	extraPrefixParams: readonly unknown[] = [],
): Promise<Array<Record<string, unknown>>> {
	if (ids.length === 0) return [];
	const uniqueIds = [...new Set(ids)];
	const out: Array<Record<string, unknown>> = [];
	for (let i = 0; i < uniqueIds.length; i += ID_CHUNK_SIZE) {
		const chunk = uniqueIds.slice(i, i + ID_CHUNK_SIZE);
		const placeholders = chunk.map(() => "?").join(", ");
		const sql = sqlBuilder(placeholders);
		const args = [...extraPrefixParams, ...chunk];
		assertBindLimit({ sql, args });
		const rows = await runner.queryRows(sql, args);
		out.push(...rows);
	}
	return out;
}

async function assertRequiredTablesExist(
	runner: SyncClassSessionsSqlRunner,
): Promise<void> {
	const placeholders = REQUIRED_TABLES.map(() => "?").join(", ");
	const rows = await runner.queryRows(
		`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${placeholders})`,
		[...REQUIRED_TABLES],
	);
	const present = new Set(rows.map((r) => String(r.name)));
	const missing = REQUIRED_TABLES.filter((t) => !present.has(t));
	if (missing.length > 0) {
		throw new Error(
			`Target database is missing required table(s): ${missing.join(", ")}`,
		);
	}
}

export function isNonTeachingBucket(
	rows: ReadonlyArray<{ status: string; attendance: string | null }>,
): boolean {
	return (
		rows.length > 0 &&
		rows.every(
			(row) =>
				row.status === "holiday" ||
				(row.status === "absent" && row.attendance === "excused_shift"),
		)
	);
}

function resolveRootAbsenceShiftOrigin(
	lessonId: string,
	shiftByMakeupLessonId: ReadonlyMap<string, SyncAbsenceShiftRow>,
): SyncAbsenceShiftRow | null {
	let current = shiftByMakeupLessonId.get(lessonId) ?? null;
	if (!current) return null;
	const visited = new Set<string>([lessonId]);
	while (true) {
		if (visited.has(current.sourceLessonId)) return current;
		visited.add(current.sourceLessonId);
		const parent = shiftByMakeupLessonId.get(current.sourceLessonId);
		if (!parent) return current;
		current = parent;
	}
}

export function classifyAbsenceMakeupBucket(
	rows: ReadonlyArray<SyncLessonRow>,
	activeByDate: ReadonlyMap<string, ReadonlyArray<SyncLessonRow>>,
	shiftByMakeupLessonId: ReadonlyMap<string, SyncAbsenceShiftRow>,
): "none" | "individual-makeup" | "mixed-ambiguous" {
	if (rows.length === 0 || isNonTeachingBucket(rows)) return "none";
	let teachingOrigCount = 0;
	let nonTeachingOrigCount = 0;
	for (const row of rows) {
		const rootShift = resolveRootAbsenceShiftOrigin(
			row.id,
			shiftByMakeupLessonId,
		);
		if (!rootShift) return "none";
		const origRows = activeByDate.get(rootShift.originalDate);
		if (origRows && !isNonTeachingBucket(origRows)) {
			teachingOrigCount += 1;
		} else {
			nonTeachingOrigCount += 1;
		}
	}
	if (teachingOrigCount > 0 && nonTeachingOrigCount === 0) {
		return "individual-makeup";
	}
	if (teachingOrigCount > 0 && nonTeachingOrigCount > 0) {
		return "mixed-ambiguous";
	}
	return "none";
}

export function hasPreservedRecording(meeting: {
	recordingStorageKey: string | null;
	recordingUrl: string;
	recordingStatus: string;
}): boolean {
	return (
		meeting.recordingStorageKey !== null ||
		meeting.recordingUrl.trim() !== "" ||
		meeting.recordingStatus === "expired"
	);
}

function isRowPastCutoff(
	row: { date: string | null; time: string; dur: number },
	cutoffMode: CutoffMode,
	cutoffAsOfMs: number | null,
	cutoffTodayISO: string,
): boolean {
	if (!row.date) return false;
	if (cutoffMode === "today-date" || cutoffAsOfMs === null) {
		return row.date < cutoffTodayISO;
	}
	const endMs = vietnamSessionEndMs(row.date, row.time, row.dur);
	return endMs !== null ? endMs <= cutoffAsOfMs : row.date < cutoffTodayISO;
}

function computeStatusDistribution(
	lessons: ReadonlyArray<{ status: string }>,
): StatusDistribution {
	const dist: StatusDistribution = {
		done: 0,
		current: 0,
		upcoming: 0,
		other: 0,
	};
	for (const l of lessons) {
		if (l.status === "done") dist.done += 1;
		else if (l.status === "current") dist.current += 1;
		else if (l.status === "upcoming") dist.upcoming += 1;
		else dist.other += 1;
	}
	return dist;
}

function sha256Canonical(value: unknown): string {
	return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function computeRemovedLessonsHash(
	lessons: ReadonlyArray<SyncLessonRow>,
): string {
	const sorted = [...lessons]
		.sort((a, b) => compareString(a.id, b.id))
		.map((l) => ({
			id: l.id,
			enrollmentId: l.enrollmentId,
			date: l.date,
			day: l.day,
			time: l.time,
			dur: l.dur,
			status: l.status,
			attendance: l.attendance,
			attendanceNote: l.attendanceNote,
			completedAt: l.completedAt,
			topic: l.topic,
			zoom: l.zoom,
		}));
	return sha256Canonical(sorted);
}

export function computeSyncClassSessionsStateHash(input: {
	classInfo: SyncClassRow;
	syllabus: SyncSyllabusRow | null;
	modules: ReadonlyArray<SyncSyllabusModuleRow>;
	flatLessons: ReadonlyArray<SyncFlatSyllabusLesson>;
	lessons: ReadonlyArray<SyncLessonRow>;
	enrollments: ReadonlyArray<SyncEnrollmentRow>;
	sessionPackages: ReadonlyArray<SyncSessionPackageRow>;
	holidaySessionShifts: ReadonlyArray<SyncHolidayShiftRow>;
	holidaySessionCancels: ReadonlyArray<SyncHolidayCancelRow>;
	attendanceAbsenceShifts: ReadonlyArray<SyncAbsenceShiftRow>;
	meetings: ReadonlyArray<SyncClassSessionMeetingRow>;
	classSessions: ReadonlyArray<SyncClassSessionRow>;
	classAssignments: ReadonlyArray<SyncClassAssignmentDateRow>;
	lessonMaterials: ReadonlyArray<SyncLessonMaterialDateRow>;
	applicableHolidays: ReadonlyArray<SyncHolidayRow>;
}): string {
	const canonical = {
		classInfo: {
			id: input.classInfo.id,
			orgId: input.classInfo.orgId,
			status: input.classInfo.status,
			schedulingMode: input.classInfo.schedulingMode,
			schedule: input.classInfo.schedule,
			startDate: input.classInfo.startDate,
			syllabusId: input.classInfo.syllabusId,
			sessionsTotal: input.classInfo.sessionsTotal,
			sessionsDone: input.classInfo.sessionsDone,
		},
		syllabus: input.syllabus
			? {
					id: input.syllabus.id,
					classId: input.syllabus.classId,
					sourceTemplateId: input.syllabus.sourceTemplateId,
					totalLessons: input.syllabus.totalLessons,
				}
			: null,
		modules: [...input.modules]
			.sort((a, b) => compareString(a.id, b.id))
			.map((m) => ({
				id: m.id,
				position: m.position,
				createdAt: m.createdAt,
			})),
		syllabusLessons: [...input.flatLessons]
			.sort((a, b) => compareString(a.lesson.id, b.lesson.id))
			.map((f) => ({
				id: f.lesson.id,
				moduleId: f.moduleId,
				position: f.lesson.position,
				status: f.lesson.status,
				createdAt: f.lesson.createdAt,
			})),
		lessons: [...input.lessons]
			.sort((a, b) => compareString(a.id, b.id))
			.map((l) => ({
				id: l.id,
				enrollmentId: l.enrollmentId,
				day: l.day,
				time: l.time,
				dur: l.dur,
				date: l.date,
				type: l.type,
				status: l.status,
				attendance: l.attendance,
				attendanceNote: l.attendanceNote,
				completedAt: l.completedAt,
				topic: l.topic,
				zoom: l.zoom,
			})),
		enrollments: [...input.enrollments]
			.sort((a, b) => compareString(a.id, b.id))
			.map((e) => ({
				id: e.id,
				studentId: e.studentId,
				status: e.status,
			})),
		sessionPackages: [...input.sessionPackages]
			.sort((a, b) => compareString(a.id, b.id))
			.map((p) => ({
				id: p.id,
				enrollmentId: p.enrollmentId,
				total: p.total,
				status: p.status,
			})),
		holidaySessionShifts: [...input.holidaySessionShifts]
			.sort((a, b) => compareString(a.id, b.id))
			.map((s) => ({
				id: s.id,
				holidayId: s.holidayId,
				originalDate: s.originalDate,
				makeupDate: s.makeupDate,
			})),
		holidaySessionCancels: [...input.holidaySessionCancels]
			.sort((a, b) => compareString(a.id, b.id))
			.map((c) => ({
				id: c.id,
				holidayId: c.holidayId,
				date: c.date,
			})),
		attendanceAbsenceShifts: [...input.attendanceAbsenceShifts]
			.sort((a, b) => compareString(a.id, b.id))
			.map((a) => ({
				id: a.id,
				enrollmentId: a.enrollmentId,
				sourceLessonId: a.sourceLessonId,
				makeupLessonId: a.makeupLessonId,
				originalDate: a.originalDate,
				makeupDate: a.makeupDate,
			})),
		meetings: [...input.meetings]
			.sort((a, b) => compareString(a.id, b.id))
			.map((m) => ({
				id: m.id,
				date: m.date,
				joinUrl: m.joinUrl,
				zoomMeetingId: m.zoomMeetingId,
				zoomAccountId: m.zoomAccountId,
				scheduledStartMs: m.scheduledStartMs,
				scheduledEndMs: m.scheduledEndMs,
				recordingUrl: m.recordingUrl,
				recordingStorageKey: m.recordingStorageKey,
				recordingStatus: m.recordingStatus,
				recordingZoomTrashNextRetryAt: m.recordingZoomTrashNextRetryAt,
			})),
		classSessions: [...input.classSessions]
			.sort((a, b) => compareString(a.id, b.id))
			.map((cs) => ({
				id: cs.id,
				date: cs.date,
				time: cs.time,
				dur: cs.dur,
			})),
		classAssignments: [...input.classAssignments]
			.sort((a, b) => compareString(a.id, b.id))
			.map((a) => ({
				id: a.id,
				sessionDate: a.sessionDate,
			})),
		lessonMaterials: [...input.lessonMaterials]
			.sort(
				(a, b) =>
					compareString(a.date, b.date) ||
					compareString(a.materialId, b.materialId),
			)
			.map((m) => ({
				date: m.date,
				materialId: m.materialId,
				position: m.position,
				category: m.category,
				sourceTitle: m.sourceTitle,
				sourcePageStart: m.sourcePageStart,
				sourcePageEnd: m.sourcePageEnd,
				createdAt: m.createdAt,
			})),
		applicableHolidays: [...input.applicableHolidays]
			.sort((a, b) => compareString(a.id, b.id))
			.map((h) => ({
				id: h.id,
				fromDate: h.fromDate,
				toDate: h.toDate,
				mode: h.mode,
				scope: h.scope,
			})),
	};
	return sha256Canonical(canonical);
}

function parseClassRow(row: Record<string, unknown>): SyncClassRow {
	return {
		id: String(row.id),
		orgId: String(row.org_id),
		name: String(row.name ?? ""),
		level: String(row.level ?? ""),
		type: String(row.type ?? ""),
		mode: String(row.mode ?? ""),
		status: String(row.status ?? ""),
		schedulingMode: String(row.scheduling_mode ?? ""),
		schedule: String(row.schedule ?? ""),
		startDate: String(row.start_date ?? ""),
		syllabusId: toNullableString(row.syllabus_id),
		sessionsTotal: toInt(row.sessions_total, 0),
		sessionsDone: toInt(row.sessions_done, 0),
	};
}

function parseSyllabusRow(row: Record<string, unknown>): SyncSyllabusRow {
	return {
		id: String(row.id),
		orgId: String(row.org_id),
		name: String(row.name ?? ""),
		level: String(row.level ?? ""),
		type: String(row.type ?? ""),
		skills: String(row.skills ?? "[]"),
		description: String(row.description ?? ""),
		totalLessons: toInt(row.total_lessons, 0),
		classId: toNullableString(row.class_id),
		sourceTemplateId: toNullableString(row.source_template_id),
		createdAt: toInt(row.created_at, 0),
	};
}

function parseModuleRow(row: Record<string, unknown>): SyncSyllabusModuleRow {
	return {
		id: String(row.id),
		orgId: String(row.org_id),
		syllabusId: String(row.syllabus_id),
		title: String(row.title ?? ""),
		description: String(row.description ?? ""),
		position: toInt(row.position, 0),
		createdAt: toInt(row.created_at, 0),
	};
}

function parseSyllabusLessonRow(
	row: Record<string, unknown>,
): SyncSyllabusLessonRow {
	return {
		id: String(row.id),
		orgId: String(row.org_id),
		moduleId: String(row.module_id),
		title: String(row.title ?? ""),
		objectives: String(row.objectives ?? ""),
		materials: String(row.materials ?? ""),
		kind: String(row.kind ?? "lesson"),
		status: String(row.status ?? "upcoming"),
		position: toInt(row.position, 0),
		createdAt: toInt(row.created_at, 0),
	};
}

function parseEnrollmentRow(row: Record<string, unknown>): SyncEnrollmentRow {
	return {
		id: String(row.id),
		orgId: String(row.org_id),
		classId: String(row.class_id),
		studentId: String(row.student_id),
		status: String(row.status ?? ""),
		removedAt: toNullableInt(row.removed_at),
		createdAt: toInt(row.created_at, 0),
	};
}

function parseSessionPackageRow(
	row: Record<string, unknown>,
): SyncSessionPackageRow {
	return {
		id: String(row.id),
		orgId: String(row.org_id),
		studentId: String(row.student_id),
		enrollmentId: toNullableString(row.enrollment_id),
		total: toInt(row.total, 0),
		price: toInt(row.price, 0),
		mode: String(row.mode ?? ""),
		start: String(row.start ?? ""),
		expiry: String(row.expiry ?? ""),
		status: String(row.status ?? ""),
		createdAt: toInt(row.created_at, 0),
	};
}

function parseLessonRow(row: Record<string, unknown>): SyncLessonRow {
	return {
		id: String(row.id),
		orgId: String(row.org_id),
		classId: String(row.class_id),
		enrollmentId: String(row.enrollment_id),
		day: toInt(row.day, 0),
		time: String(row.time ?? ""),
		dur: toInt(row.dur, 0),
		date: toNullableString(row.date),
		type: String(row.type ?? "1:1"),
		status: String(row.status ?? "upcoming"),
		attendance: toNullableString(row.attendance),
		attendanceNote: toNullableString(row.attendance_note),
		completedAt: toNullableInt(row.completed_at),
		topic: String(row.topic ?? ""),
		zoom: String(row.zoom ?? ""),
		createdAt: toInt(row.created_at, 0),
	};
}

function parseClassSessionRow(
	row: Record<string, unknown>,
): SyncClassSessionRow {
	return {
		id: String(row.id),
		orgId: String(row.org_id),
		classId: String(row.class_id),
		date: String(row.date ?? ""),
		time: String(row.time ?? ""),
		dur: toInt(row.dur, 0),
	};
}

function parseHolidayRow(row: Record<string, unknown>): SyncHolidayRow {
	return {
		id: String(row.id),
		orgId: String(row.org_id),
		name: String(row.name ?? ""),
		fromDate: String(row.from_date ?? ""),
		toDate: String(row.to_date ?? ""),
		scope: String(row.scope ?? "org"),
		mode: String(row.mode) === "cancel" ? "cancel" : "shift",
		createdAt: toInt(row.created_at, 0),
	};
}

function parseHolidayShiftRow(
	row: Record<string, unknown>,
): SyncHolidayShiftRow {
	return {
		id: String(row.id),
		orgId: String(row.org_id),
		holidayId: String(row.holiday_id),
		classId: String(row.class_id),
		originalDate: String(row.original_date ?? ""),
		makeupDate: String(row.makeup_date ?? ""),
		createdAt: toInt(row.created_at, 0),
	};
}

function parseHolidayCancelRow(
	row: Record<string, unknown>,
): SyncHolidayCancelRow {
	return {
		id: String(row.id),
		orgId: String(row.org_id),
		holidayId: String(row.holiday_id),
		classId: String(row.class_id),
		date: String(row.date ?? ""),
		createdAt: toInt(row.created_at, 0),
	};
}

function parseAbsenceShiftRow(
	row: Record<string, unknown>,
): SyncAbsenceShiftRow {
	return {
		id: String(row.id),
		orgId: String(row.org_id),
		classId: String(row.class_id),
		enrollmentId: String(row.enrollment_id),
		sourceLessonId: String(row.source_lesson_id),
		makeupLessonId: String(row.makeup_lesson_id),
		originalDate: String(row.original_date ?? ""),
		makeupDate: String(row.makeup_date ?? ""),
		createdAt: toInt(row.created_at, 0),
	};
}

function parseMeetingRow(
	row: Record<string, unknown>,
): SyncClassSessionMeetingRow {
	return {
		id: String(row.id),
		orgId: String(row.org_id),
		classId: String(row.class_id),
		date: String(row.date ?? ""),
		joinUrl: String(row.join_url ?? ""),
		zoomMeetingId: toNullableString(row.zoom_meeting_id),
		zoomAccountId: toNullableString(row.zoom_account_id),
		scheduledStartMs: toNullableInt(row.scheduled_start_ms),
		scheduledEndMs: toNullableInt(row.scheduled_end_ms),
		recordingPassword: toNullableString(row.recording_password),
		recordingUrl: String(row.recording_url ?? ""),
		recordingStatus: String(row.recording_status ?? "none"),
		recordingError: toNullableString(row.recording_error),
		recordingSyncedAt: toNullableInt(row.recording_synced_at),
		recordingStorageKey: toNullableString(row.recording_storage_key),
		recordingSizeBytes: toNullableInt(row.recording_size_bytes),
		recordingMimeType: toNullableString(row.recording_mime_type),
		recordingUploadedAt: toNullableInt(row.recording_uploaded_at),
		recordingExpiresAt: toNullableInt(row.recording_expires_at),
		recordingZoomTrashStatus: String(row.recording_zoom_trash_status ?? "none"),
		recordingZoomTrashAttempts: toInt(row.recording_zoom_trash_attempts, 0),
		recordingZoomTrashNextRetryAt: toNullableInt(
			row.recording_zoom_trash_next_retry_at,
		),
		recordingReupAttempts: toInt(row.recording_reup_attempts, 0),
		recordingReupLeaseUntil: toNullableInt(row.recording_reup_lease_until),
		recordingNextRetryAt: toNullableInt(row.recording_next_retry_at),
		recordingPartial: toInt(row.recording_partial, 0),
		recordingZoomMeetingUuid: toNullableString(row.recording_zoom_meeting_uuid),
		createdAt: toInt(row.created_at, 0),
		updatedAt: toInt(row.updated_at, 0),
	};
}

async function resolveTargetClass(
	runner: SyncClassSessionsSqlRunner,
	options: {
		targetOrgId: string;
		classId?: string;
		className?: string;
	},
): Promise<{
	classInfo: SyncClassRow;
	matchedVia: ClassSessionsAuditResult["matchedVia"];
}> {
	const classId = options.classId?.trim();
	const className = options.className?.trim();
	if (!classId && !className) {
		throw new Error("Specify either --class <name> or --class-id <id>.");
	}

	const selectCols =
		"id, org_id, name, level, type, mode, status, scheduling_mode, schedule, start_date, syllabus_id, sessions_total, sessions_done";

	if (classId) {
		const rows = await runner.queryRows(
			`SELECT ${selectCols} FROM class WHERE id = ? AND org_id = ?`,
			[classId, options.targetOrgId],
		);
		if (rows.length === 0) {
			throw new Error("Target class ID not found in target organization.");
		}
		return {
			classInfo: parseClassRow(rows[0] as Record<string, unknown>),
			matchedVia: "class_id",
		};
	}

	const allRows = await runner.queryRows(
		`SELECT ${selectCols} FROM class WHERE org_id = ? ORDER BY created_at ASC, id ASC`,
		[options.targetOrgId],
	);
	const allClasses = allRows.map(parseClassRow);

	const queryExact = normalizeClassName(className ?? "");
	const exactMatches = allClasses.filter(
		(c) => normalizeClassName(c.name) === queryExact,
	);
	if (exactMatches.length === 1) {
		return {
			classInfo: exactMatches[0] as SyncClassRow,
			matchedVia: "exact_normalized",
		};
	}
	if (exactMatches.length > 1) {
		throw new Error(
			`Ambiguous exact match: ${exactMatches.length} classes match the given name in target organization. Pass --class-id to disambiguate.`,
		);
	}

	const queryPunctFree = normalizeClassNamePunctuationFree(className ?? "");
	const punctMatches = allClasses.filter(
		(c) => normalizeClassNamePunctuationFree(c.name) === queryPunctFree,
	);
	if (punctMatches.length === 1) {
		return {
			classInfo: punctMatches[0] as SyncClassRow,
			matchedVia: "punctuation_normalized",
		};
	}
	if (punctMatches.length > 1) {
		throw new Error(
			`Ambiguous punctuation-free match: ${punctMatches.length} classes match in target organization. Pass --class-id to disambiguate.`,
		);
	}

	const queryTokens = queryPunctFree.split(" ").filter((t) => t.length > 0);
	const tokenMatches =
		queryTokens.length > 0
			? allClasses.filter((c) => {
					const classTokens = new Set(
						normalizeClassNamePunctuationFree(c.name).split(" "),
					);
					return queryTokens.every((t) => classTokens.has(t));
				})
			: [];
	if (tokenMatches.length === 1) {
		return {
			classInfo: tokenMatches[0] as SyncClassRow,
			matchedVia: "token_subset",
		};
	}
	if (tokenMatches.length > 1) {
		throw new Error(
			`Ambiguous token match: ${tokenMatches.length} classes contain all query tokens in target organization. Pass --class-id to disambiguate.`,
		);
	}

	throw new Error(
		`Class not found in target organization (searched ${allClasses.length} class(es)).`,
	);
}

/**
 * Audit read-only toàn diện một lớp học và toàn bộ bảng liên quan để phục vụ
 * dry-run report, build plan đồng bộ, preflight anti-TOCTOU, và hậu kiểm.
 */
export async function auditClassSessions(
	runner: SyncClassSessionsSqlRunner,
	options: {
		targetOrgId: string;
		classId?: string;
		className?: string;
		asOfMs?: number;
		todayISO?: string;
	},
): Promise<ClassSessionsAuditResult> {
	if (options.asOfMs !== undefined && options.todayISO !== undefined) {
		throw new Error("Cannot specify both asOfMs and todayISO.");
	}

	let cutoffMode: CutoffMode;
	let cutoffAsOfMs: number | null;
	let cutoffTodayISO: string;
	if (options.todayISO !== undefined) {
		const validToday = parseStartDateStrict(options.todayISO);
		if (!validToday) {
			throw new Error(
				`Invalid todayISO "${options.todayISO}": expected strict yyyy-mm-dd.`,
			);
		}
		cutoffMode = "today-date";
		cutoffAsOfMs = null;
		cutoffTodayISO = validToday;
	} else {
		const nowMs = options.asOfMs ?? Date.now();
		if (!Number.isFinite(nowMs) || nowMs <= 0) {
			throw new Error(`Invalid asOfMs "${String(nowMs)}": expected > 0.`);
		}
		cutoffMode = "as-of-ms";
		cutoffAsOfMs = Math.trunc(nowMs);
		cutoffTodayISO = vietnamTodayISO(new Date(cutoffAsOfMs));
	}

	await assertRequiredTablesExist(runner);

	const { classInfo, matchedVia } = await resolveTargetClass(runner, options);

	const [
		syllabusRowsRaw,
		enrollmentRowsRaw,
		lessonRowsRaw,
		classSessionRowsRaw,
		orgHolidayRowsRaw,
		classHolidayRowsRaw,
		holidayShiftRowsRaw,
		holidayCancelRowsRaw,
		absenceShiftRowsRaw,
		meetingRowsRaw,
		assignmentRowsRaw,
		lessonMaterialRowsRaw,
	] = await Promise.all([
		runner.queryRows(
			`SELECT id, org_id, name, level, type, skills, description, total_lessons, class_id, source_template_id, created_at
			   FROM syllabus
			  WHERE class_id = ? AND org_id = ?`,
			[classInfo.id, options.targetOrgId],
		),
		runner.queryRows(
			`SELECT id, org_id, class_id, student_id, status, removed_at, created_at
			   FROM enrollment
			  WHERE org_id = ? AND class_id = ?
			  ORDER BY created_at ASC, id ASC`,
			[options.targetOrgId, classInfo.id],
		),
		runner.queryRows(
			`SELECT id, org_id, class_id, enrollment_id, day, time, dur, date, type, status, attendance, attendance_note, completed_at, topic, zoom, created_at
			   FROM lesson
			  WHERE org_id = ? AND class_id = ?
			  ORDER BY date ASC, created_at ASC, id ASC`,
			[options.targetOrgId, classInfo.id],
		),
		runner.queryRows(
			`SELECT id, org_id, class_id, date, time, dur
			   FROM class_session
			  WHERE org_id = ? AND class_id = ?
			  ORDER BY date ASC, id ASC`,
			[options.targetOrgId, classInfo.id],
		),
		runner.queryRows(
			`SELECT id, org_id, name, from_date, to_date, scope, mode, created_at
			   FROM organization_holiday
			  WHERE org_id = ? AND scope = 'org'
			  ORDER BY created_at ASC, id ASC`,
			[options.targetOrgId],
		),
		runner.queryRows(
			`SELECT h.id, h.org_id, h.name, h.from_date, h.to_date, h.scope, h.mode, h.created_at
			   FROM organization_holiday h
			   INNER JOIN organization_holiday_class hc ON hc.holiday_id = h.id
			  WHERE h.org_id = ? AND hc.class_id = ?
			  ORDER BY h.created_at ASC, h.id ASC`,
			[options.targetOrgId, classInfo.id],
		),
		runner.queryRows(
			`SELECT id, org_id, holiday_id, class_id, original_date, makeup_date, created_at
			   FROM holiday_session_shift
			  WHERE org_id = ? AND class_id = ?
			  ORDER BY created_at ASC, id ASC`,
			[options.targetOrgId, classInfo.id],
		),
		runner.queryRows(
			`SELECT id, org_id, holiday_id, class_id, date, created_at
			   FROM holiday_session_cancel
			  WHERE org_id = ? AND class_id = ?
			  ORDER BY created_at ASC, id ASC`,
			[options.targetOrgId, classInfo.id],
		),
		runner.queryRows(
			`SELECT id, org_id, class_id, enrollment_id, source_lesson_id, makeup_lesson_id, original_date, makeup_date, created_at
			   FROM attendance_absence_shift
			  WHERE org_id = ? AND class_id = ?
			  ORDER BY created_at ASC, id ASC`,
			[options.targetOrgId, classInfo.id],
		),
		runner.queryRows(
			`SELECT id, org_id, class_id, date, join_url, zoom_meeting_id, zoom_account_id,
			        scheduled_start_ms, scheduled_end_ms, recording_password, recording_url,
			        recording_status, recording_error, recording_synced_at, recording_storage_key,
			        recording_size_bytes, recording_mime_type, recording_uploaded_at, recording_expires_at,
			        recording_zoom_trash_status, recording_zoom_trash_attempts, recording_zoom_trash_next_retry_at,
			        recording_reup_attempts, recording_reup_lease_until, recording_next_retry_at,
			        recording_partial, recording_zoom_meeting_uuid, created_at, updated_at
			   FROM class_session_meeting
			  WHERE org_id = ? AND class_id = ?
			  ORDER BY date ASC, id ASC`,
			[options.targetOrgId, classInfo.id],
		),
		runner.queryRows(
			`SELECT id, org_id, class_id, session_date
			   FROM class_assignment
			  WHERE org_id = ? AND class_id = ? AND session_date IS NOT NULL
			  ORDER BY session_date ASC, id ASC`,
			[options.targetOrgId, classInfo.id],
		),
		runner.queryRows(
			`SELECT org_id, class_id, date, material_id, position, category,
			        source_title, source_page_start, source_page_end, created_at
			   FROM lesson_material
			  WHERE org_id = ? AND class_id = ?
			  ORDER BY date ASC, position ASC, material_id ASC`,
			[options.targetOrgId, classInfo.id],
		),
	]);

	if (syllabusRowsRaw.length > 1) {
		throw new Error(
			`Invariant violation: found ${syllabusRowsRaw.length} syllabus copies for target class.`,
		);
	}
	const syllabus =
		syllabusRowsRaw.length === 1
			? parseSyllabusRow(syllabusRowsRaw[0] as Record<string, unknown>)
			: null;

	let modules: SyncSyllabusModuleRow[] = [];
	const flatLessons: SyncFlatSyllabusLesson[] = [];
	if (syllabus) {
		const modRowsRaw = await runner.queryRows(
			`SELECT id, org_id, syllabus_id, title, description, position, created_at
			   FROM syllabus_module
			  WHERE syllabus_id = ? AND org_id = ?
			  ORDER BY position ASC, created_at ASC, id ASC`,
			[syllabus.id, options.targetOrgId],
		);
		modules = modRowsRaw.map(parseModuleRow);
		const moduleIds = modules.map((m) => m.id);
		const syllabusLessonRowsRaw =
			moduleIds.length > 0
				? await queryRowsInIdChunks(
						runner,
						moduleIds,
						(ph) =>
							`SELECT id, org_id, module_id, title, objectives, materials, kind, status, position, created_at
							   FROM syllabus_lesson
							  WHERE org_id = ? AND module_id IN (${ph})
							  ORDER BY position ASC, created_at ASC, id ASC`,
						[options.targetOrgId],
					)
				: [];
		const syllabusLessonsRaw = syllabusLessonRowsRaw.map(
			parseSyllabusLessonRow,
		);
		const byModuleId = new Map<string, SyncSyllabusLessonRow[]>();
		for (const sl of syllabusLessonsRaw) {
			const list = byModuleId.get(sl.moduleId) ?? [];
			list.push(sl);
			byModuleId.set(sl.moduleId, list);
		}
		for (const list of byModuleId.values()) {
			list.sort(
				(a, b) =>
					a.position - b.position ||
					a.createdAt - b.createdAt ||
					compareString(a.id, b.id),
			);
		}
		let ordinal = 0;
		for (const [mIdx, mod] of modules.entries()) {
			const list = byModuleId.get(mod.id) ?? [];
			for (const sl of list) {
				ordinal += 1;
				flatLessons.push({
					ordinal,
					lesson: sl,
					moduleId: mod.id,
					moduleIndex: mIdx,
				});
			}
		}
	}

	const enrollments = enrollmentRowsRaw.map(parseEnrollmentRow);
	const activeEnrollments = enrollments.filter((e) => e.status === "active");
	const invitedEnrollments = enrollments.filter((e) => e.status === "invited");
	const removedEnrollments = enrollments.filter((e) => e.status === "removed");
	const activeEnrollmentIds = new Set(activeEnrollments.map((e) => e.id));
	const removedEnrollmentIds = new Set(removedEnrollments.map((e) => e.id));
	const slotLabelByEnrollmentId: Record<string, string> = {};
	activeEnrollments.forEach((enr, idx) => {
		slotLabelByEnrollmentId[enr.id] = `[E${idx + 1}]`;
	});

	const allEnrollmentIds = enrollments.map((e) => e.id);
	const [sessionPackageRowsRaw, invoiceRowsRaw] = await Promise.all([
		queryRowsInIdChunks(
			runner,
			allEnrollmentIds,
			(ph) =>
				`SELECT id, org_id, student_id, enrollment_id, total, price, mode, start, expiry, status, created_at
				   FROM session_package
				  WHERE org_id = ? AND enrollment_id IN (${ph})
				  ORDER BY created_at ASC, id ASC`,
			[options.targetOrgId],
		),
		queryRowsInIdChunks(
			runner,
			allEnrollmentIds,
			(ph) =>
				`SELECT id, student_id, enrollment_id, amount, status, paid_amount
				   FROM invoice
				  WHERE org_id = ? AND enrollment_id IN (${ph})
				  ORDER BY id ASC`,
			[options.targetOrgId],
		),
	]);
	const sessionPackages = sessionPackageRowsRaw.map(parseSessionPackageRow);
	const invoiceIds = invoiceRowsRaw.map((r) => String(r.id));
	const paymentTxnRowsRaw = await queryRowsInIdChunks(
		runner,
		invoiceIds,
		(ph) =>
			`SELECT id, invoice_id, amount, match_status
			   FROM payment_transaction
			  WHERE org_id = ? AND invoice_id IN (${ph})
			  ORDER BY id ASC`,
		[options.targetOrgId],
	);
	const invoiceStateHash = sha256Canonical({
		invoices: [...invoiceRowsRaw]
			.sort((a, b) => compareString(String(a.id), String(b.id)))
			.map((r) => ({
				id: String(r.id),
				studentId: String(r.student_id ?? ""),
				enrollmentId: String(r.enrollment_id ?? ""),
				amount: toInt(r.amount, 0),
				status: String(r.status ?? ""),
				paidAmount: toInt(r.paid_amount, 0),
			})),
		paymentTransactions: [...paymentTxnRowsRaw]
			.sort((a, b) => compareString(String(a.id), String(b.id)))
			.map((r) => ({
				id: String(r.id),
				invoiceId: toNullableString(r.invoice_id),
				amount: toInt(r.amount, 0),
				matchStatus: String(r.match_status ?? ""),
			})),
	});

	const lessons = lessonRowsRaw.map(parseLessonRow);
	const activeLessons = lessons.filter((l) =>
		activeEnrollmentIds.has(l.enrollmentId),
	);
	const removedLessons = lessons.filter((l) =>
		removedEnrollmentIds.has(l.enrollmentId),
	);
	const undatedLessonCount = lessons.filter(
		(l) => l.date === null || l.date.trim() === "",
	).length;

	const classSessions = classSessionRowsRaw.map(parseClassSessionRow);
	const holidayMap = new Map<string, SyncHolidayRow>();
	for (const r of [...orgHolidayRowsRaw, ...classHolidayRowsRaw]) {
		const parsed = parseHolidayRow(r);
		if (!holidayMap.has(parsed.id)) {
			holidayMap.set(parsed.id, parsed);
		}
	}
	const applicableHolidays = [...holidayMap.values()].sort(
		(a, b) => a.createdAt - b.createdAt || compareString(a.id, b.id),
	);
	const holidaySessionShifts = holidayShiftRowsRaw.map(parseHolidayShiftRow);
	const holidaySessionCancels = holidayCancelRowsRaw.map(parseHolidayCancelRow);
	const attendanceAbsenceShifts = absenceShiftRowsRaw.map(parseAbsenceShiftRow);
	const meetings = meetingRowsRaw.map(parseMeetingRow);
	const classAssignments: SyncClassAssignmentDateRow[] = assignmentRowsRaw.map(
		(r) => ({
			id: String(r.id),
			orgId: String(r.org_id),
			classId: String(r.class_id),
			sessionDate: String(r.session_date),
		}),
	);
	const lessonMaterials: SyncLessonMaterialDateRow[] =
		lessonMaterialRowsRaw.map((r) => ({
			orgId: String(r.org_id),
			classId: String(r.class_id),
			date: String(r.date),
			materialId: String(r.material_id),
			position: toInt(r.position, 0),
			category: String(r.category),
			sourceTitle: toNullableString(r.source_title),
			sourcePageStart: toNullableInt(r.source_page_start),
			sourcePageEnd: toNullableInt(r.source_page_end),
			createdAt: toInt(r.created_at, 0),
		}));

	// Dựng timeline theo ngày từ active enrollments.
	const absenceShiftDates = new Set<string>();
	const absenceShiftLessonIds = new Set<string>();
	const shiftByMakeupLessonId = new Map<string, SyncAbsenceShiftRow>();
	for (const sh of attendanceAbsenceShifts) {
		absenceShiftDates.add(sh.originalDate);
		absenceShiftDates.add(sh.makeupDate);
		absenceShiftLessonIds.add(sh.sourceLessonId);
		absenceShiftLessonIds.add(sh.makeupLessonId);
		shiftByMakeupLessonId.set(sh.makeupLessonId, sh);
	}
	const meetingByDate = new Map<string, SyncClassSessionMeetingRow>();
	for (const m of meetings) meetingByDate.set(m.date, m);
	const assignmentDates = new Set(classAssignments.map((a) => a.sessionDate));
	const materialDates = new Set(lessonMaterials.map((m) => m.date));

	const activeByDate = new Map<string, SyncLessonRow[]>();
	for (const row of activeLessons) {
		if (!row.date || row.date.trim() === "") continue;
		const list = activeByDate.get(row.date) ?? [];
		list.push(row);
		activeByDate.set(row.date, list);
	}
	const sortedDates = [...activeByDate.keys()].sort(compareString);
	const timeline: TimelineEntry[] = [];
	let teachingOrdinal = 0;

	for (const date of sortedDates) {
		const rows = [...(activeByDate.get(date) ?? [])].sort((a, b) =>
			compareString(a.id, b.id),
		);
		const rawNonTeaching = isNonTeachingBucket(rows);
		const makeupBucketKind = rawNonTeaching
			? "none"
			: classifyAbsenceMakeupBucket(rows, activeByDate, shiftByMakeupLessonId);
		const nonTeaching =
			rawNonTeaching || makeupBucketKind === "individual-makeup";
		if (!nonTeaching) teachingOrdinal += 1;

		let completed = 0;
		let absent = 0;
		let upcoming = 0;
		let cancelled = 0;
		let holiday = 0;
		let hasZoom = Boolean(meetingByDate.get(date)?.joinUrl.trim());
		for (const r of rows) {
			if (r.status === "completed") completed += 1;
			else if (r.status === "absent") absent += 1;
			else if (r.status === "upcoming") upcoming += 1;
			else if (r.status === "cancelled") cancelled += 1;
			else if (r.status === "holiday") holiday += 1;
			if (r.zoom.trim().length > 0) hasZoom = true;
		}
		const isPast = rows.some((r) =>
			isRowPastCutoff(r, cutoffMode, cutoffAsOfMs, cutoffTodayISO),
		);
		const protectionReasons: string[] = [];
		if (makeupBucketKind === "individual-makeup") {
			protectionReasons.push("individual-absence-makeup");
		} else if (!nonTeaching) {
			if (isPast) protectionReasons.push("past");
			if (rows.some((r) => PROTECTED_STATUSES.has(r.status))) {
				protectionReasons.push("settled-status");
			}
			if (rows.some((r) => r.attendance !== null)) {
				protectionReasons.push("attendance");
			}
			if (rows.some((r) => (r.attendanceNote ?? "").trim() !== "")) {
				protectionReasons.push("attendance-note");
			}
			if (
				absenceShiftDates.has(date) ||
				rows.some((r) => absenceShiftLessonIds.has(r.id))
			) {
				protectionReasons.push("attendance-absence-shift");
			}
			if (makeupBucketKind === "mixed-ambiguous") {
				protectionReasons.push("ambiguous-absence-makeup");
			}
		}

		const classification: TimelineClassification = nonTeaching
			? "non-teaching"
			: protectionReasons.length > 0
				? "protected"
				: "trimmable";

		const meeting = meetingByDate.get(date);
		timeline.push({
			ordinal: nonTeaching ? 0 : teachingOrdinal,
			date,
			isPast,
			isNonTeaching: nonTeaching,
			classification,
			protectionReasons,
			completed,
			absent,
			upcoming,
			cancelled,
			holiday,
			hasZoom,
			hasRecording: meeting ? hasPreservedRecording(meeting) : false,
			hasAssignments: assignmentDates.has(date),
			hasMaterials: materialDates.has(date),
			rows,
		});
	}

	const syllabusStatusBefore = computeStatusDistribution(
		flatLessons.map((f) => f.lesson),
	);
	const stateHash = computeSyncClassSessionsStateHash({
		classInfo,
		syllabus,
		modules,
		flatLessons,
		lessons,
		enrollments,
		sessionPackages,
		holidaySessionShifts,
		holidaySessionCancels,
		attendanceAbsenceShifts,
		meetings,
		classSessions,
		classAssignments,
		lessonMaterials,
		applicableHolidays,
	});
	const removedLessonsHash = computeRemovedLessonsHash(removedLessons);

	return {
		targetOrgId: options.targetOrgId,
		matchedVia,
		cutoffMode,
		cutoffAsOfMs,
		cutoffTodayISO,
		classInfo,
		syllabus,
		modules,
		flatLessons,
		syllabusStatusBefore,
		enrollments,
		activeEnrollments,
		invitedEnrollments,
		removedEnrollments,
		slotLabelByEnrollmentId,
		sessionPackages,
		lessons,
		activeLessons,
		removedLessons,
		undatedLessonCount,
		classSessions,
		applicableHolidays,
		holidaySessionShifts,
		holidaySessionCancels,
		attendanceAbsenceShifts,
		meetings,
		classAssignments,
		lessonMaterials,
		timeline,
		teachingDatesCount: teachingOrdinal,
		stateHash,
		removedLessonsHash,
		invoiceStateHash,
	};
}

function buildHolidayDatesByName(
	holidays: ReadonlyArray<SyncHolidayRow>,
): Map<string, string> {
	const map = new Map<string, string>();
	for (const h of holidays) {
		for (let d = h.fromDate; d <= h.toDate; d = addDaysISO(d, 1)) {
			if (!map.has(d)) map.set(d, h.name);
		}
	}
	return map;
}

function findTouchedShiftComponents(
	shifts: ReadonlyArray<SyncHolidayShiftRow>,
	seedDates: ReadonlySet<string>,
): SyncHolidayShiftRow[][] {
	const dateToShiftIndices = new Map<string, number[]>();
	for (const [idx, sh] of shifts.entries()) {
		const origList = dateToShiftIndices.get(sh.originalDate) ?? [];
		origList.push(idx);
		dateToShiftIndices.set(sh.originalDate, origList);
		const mkList = dateToShiftIndices.get(sh.makeupDate) ?? [];
		mkList.push(idx);
		dateToShiftIndices.set(sh.makeupDate, mkList);
	}

	const visited = new Set<number>();
	const components: SyncHolidayShiftRow[][] = [];
	for (const [startIdx, sh] of shifts.entries()) {
		if (visited.has(startIdx)) continue;
		if (!seedDates.has(sh.originalDate) && !seedDates.has(sh.makeupDate)) {
			continue;
		}
		const queue = [startIdx];
		const comp: SyncHolidayShiftRow[] = [];
		visited.add(startIdx);
		while (queue.length > 0) {
			const idx = queue.shift() as number;
			const cur = shifts[idx] as SyncHolidayShiftRow;
			comp.push(cur);
			for (const d of [cur.originalDate, cur.makeupDate]) {
				for (const nextIdx of dateToShiftIndices.get(d) ?? []) {
					if (!visited.has(nextIdx)) {
						visited.add(nextIdx);
						queue.push(nextIdx);
					}
				}
			}
		}
		components.push(comp);
	}
	return components;
}

function chunkItems<T>(items: readonly T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		out.push(items.slice(i, i + size));
	}
	return out;
}

function buildLessonInsertStatements(
	rows: ReadonlyArray<SyncLessonRow>,
	orIgnore = false,
): SqlStatement[] {
	const stmts: SqlStatement[] = [];
	const verb = orIgnore ? "INSERT OR IGNORE" : "INSERT";
	for (const chunk of chunkItems(rows, LESSON_INSERT_CHUNK)) {
		const placeholders = chunk
			.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
			.join(", ");
		const args: unknown[] = [];
		for (const r of chunk) {
			args.push(
				r.id,
				r.orgId,
				r.classId,
				r.enrollmentId,
				r.day,
				r.time,
				r.dur,
				r.date,
				r.type,
				r.status,
				r.attendance,
				r.attendanceNote,
				r.completedAt,
				r.topic,
				r.zoom,
				r.createdAt,
			);
		}
		stmts.push(
			assertBindLimit({
				sql: `${verb} INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, type, status, attendance, attendance_note, completed_at, topic, zoom, created_at) VALUES ${placeholders}`,
				args,
			}),
		);
	}
	return stmts;
}

function buildHolidayShiftInsertStatements(
	rows: ReadonlyArray<SyncHolidayShiftRow>,
	orIgnore = false,
): SqlStatement[] {
	const stmts: SqlStatement[] = [];
	const verb = orIgnore ? "INSERT OR IGNORE" : "INSERT";
	for (const chunk of chunkItems(rows, HOLIDAY_SHIFT_INSERT_CHUNK)) {
		const placeholders = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?)").join(", ");
		const args: unknown[] = [];
		for (const r of chunk) {
			args.push(
				r.id,
				r.orgId,
				r.holidayId,
				r.classId,
				r.originalDate,
				r.makeupDate,
				r.createdAt,
			);
		}
		stmts.push(
			assertBindLimit({
				sql: `${verb} INTO holiday_session_shift (id, org_id, holiday_id, class_id, original_date, makeup_date, created_at) VALUES ${placeholders}`,
				args,
			}),
		);
	}
	return stmts;
}

function buildHolidayCancelInsertStatements(
	rows: ReadonlyArray<SyncHolidayCancelRow>,
	orIgnore = false,
): SqlStatement[] {
	const stmts: SqlStatement[] = [];
	const verb = orIgnore ? "INSERT OR IGNORE" : "INSERT";
	for (const chunk of chunkItems(rows, HOLIDAY_CANCEL_INSERT_CHUNK)) {
		const placeholders = chunk.map(() => "(?, ?, ?, ?, ?, ?)").join(", ");
		const args: unknown[] = [];
		for (const r of chunk) {
			args.push(r.id, r.orgId, r.holidayId, r.classId, r.date, r.createdAt);
		}
		stmts.push(
			assertBindLimit({
				sql: `${verb} INTO holiday_session_cancel (id, org_id, holiday_id, class_id, date, created_at) VALUES ${placeholders}`,
				args,
			}),
		);
	}
	return stmts;
}

/**
 * Mỗi liên kết một câu và chỉ khôi phục khi tài liệu còn trong kho: `OR IGNORE`
 * không bỏ qua lỗi khóa ngoại, nên một file đã bị xóa sau khi gỡ không được phép
 * làm hỏng các liên kết còn lại.
 */
function buildLessonMaterialRestoreStatements(
	rows: readonly SyncLessonMaterialDateRow[],
): SqlStatement[] {
	return rows.map((m) =>
		assertBindLimit({
			sql: `INSERT OR IGNORE INTO lesson_material (
				org_id, class_id, date, material_id, position, category,
				source_title, source_page_start, source_page_end, created_at
			) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
			  WHERE EXISTS (SELECT 1 FROM material WHERE id = ? AND org_id = ?)`,
			args: [
				m.orgId,
				m.classId,
				m.date,
				m.materialId,
				m.position,
				m.category,
				m.sourceTitle,
				m.sourcePageStart,
				m.sourcePageEnd,
				m.createdAt,
				m.materialId,
				m.orgId,
			],
		}),
	);
}

function buildMeetingRestoreInsertStatement(
	m: SyncClassSessionMeetingRow,
): SqlStatement {
	return assertBindLimit({
		sql: `INSERT OR IGNORE INTO class_session_meeting (
			id, org_id, class_id, date, join_url, zoom_meeting_id, zoom_account_id,
			scheduled_start_ms, scheduled_end_ms, recording_password, recording_url,
			recording_status, recording_error, recording_synced_at, recording_storage_key,
			recording_size_bytes, recording_mime_type, recording_uploaded_at, recording_expires_at,
			recording_zoom_trash_status, recording_zoom_trash_attempts, recording_zoom_trash_next_retry_at,
			recording_reup_attempts, recording_reup_lease_until, recording_next_retry_at,
			recording_partial, recording_zoom_meeting_uuid, created_at, updated_at
		) VALUES (
			?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
		)`,
		args: [
			m.id,
			m.orgId,
			m.classId,
			m.date,
			m.joinUrl,
			m.zoomMeetingId,
			m.zoomAccountId,
			m.scheduledStartMs,
			m.scheduledEndMs,
			m.recordingPassword,
			m.recordingUrl,
			m.recordingStatus,
			m.recordingError,
			m.recordingSyncedAt,
			m.recordingStorageKey,
			m.recordingSizeBytes,
			m.recordingMimeType,
			m.recordingUploadedAt,
			m.recordingExpiresAt,
			m.recordingZoomTrashStatus,
			m.recordingZoomTrashAttempts,
			m.recordingZoomTrashNextRetryAt,
			m.recordingReupAttempts,
			m.recordingReupLeaseUntil,
			m.recordingNextRetryAt,
			m.recordingPartial,
			m.recordingZoomMeetingUuid,
			m.createdAt,
			m.updatedAt,
		],
	});
}

/**
 * Xây dựng kế hoạch đồng bộ toàn diện (fail-closed) kèm preimage + rollback SQL.
 */
export function buildSyncClassSessionsPlan(
	audit: ClassSessionsAuditResult,
	options?: {
		markPastCompleted?: boolean;
		syncSyllabusStatus?: boolean;
		detachTrimmedMaterials?: boolean;
		nowMs?: number;
		generateId?: () => string;
	},
): SyncClassSessionsPlan {
	const markPastCompleted = options?.markPastCompleted ?? true;
	const syncSyllabusStatus = options?.syncSyllabusStatus ?? true;
	const detachTrimmedMaterials = options?.detachTrimmedMaterials ?? false;
	const nowMs = Math.trunc(options?.nowMs ?? audit.cutoffAsOfMs ?? Date.now());
	const genId = options?.generateId ?? (() => randomUUID());

	// --- Fail-closed preconditions ---
	if (!audit.syllabus || audit.syllabus.classId !== audit.classInfo.id) {
		throw new Error(
			"Refusing to sync: target class does not have its own syllabus copy (syllabus.class_id = class.id).",
		);
	}
	const targetLessonsCount = audit.flatLessons.length;
	if (targetLessonsCount === 0 || targetLessonsCount > MAX_SYLLABUS_LESSONS) {
		throw new Error(
			`Refusing to sync: class syllabus copy must have between 1 and ${MAX_SYLLABUS_LESSONS} lessons (found ${targetLessonsCount}).`,
		);
	}
	if (audit.classInfo.schedulingMode === "manual") {
		throw new Error(
			"Refusing to sync: class scheduling_mode is 'manual' (only 'auto' classes are supported).",
		);
	}
	if (audit.classSessions.length > 0) {
		throw new Error(
			`Refusing to sync: class has ${audit.classSessions.length} class_session row(s).`,
		);
	}
	if (audit.undatedLessonCount > 0) {
		throw new Error(
			`Refusing to sync: class has ${audit.undatedLessonCount} legacy lesson row(s) with NULL/empty date.`,
		);
	}
	const parsedSchedule = parseStoredSchedule(audit.classInfo.schedule);
	if (!parsedSchedule) {
		throw new Error(
			"Refusing to sync: class.schedule is not a valid structured JSON schedule.",
		);
	}
	const startISO = parseStartDateStrict(audit.classInfo.startDate);
	if (!startISO) {
		throw new Error(
			"Refusing to sync: class.start_date is not a valid strict yyyy-mm-dd date.",
		);
	}
	const ambiguousMakeupDates = audit.timeline
		.filter((t) => t.protectionReasons.includes("ambiguous-absence-makeup"))
		.map((t) => t.date);
	if (ambiguousMakeupDates.length > 0) {
		throw new Error(
			`Refusing to sync: ambiguous attendance_absence_shift makeup bucket(s) on ${ambiguousMakeupDates.join(", ")} mix teaching and non-teaching original dates.`,
		);
	}

	const teachingBuckets = audit.timeline.filter((t) => !t.isNonTeaching);
	const protectedBuckets = teachingBuckets.filter(
		(t) => t.classification === "protected",
	);
	const trimmableBuckets = teachingBuckets.filter(
		(t) => t.classification === "trimmable",
	);
	const currentTeachingDatesCount =
		audit.activeEnrollments.length === 0 ? 0 : teachingBuckets.length;

	// --- Step B: Past upcoming -> completed ---
	const pastMarkedLessons: PlannedPastLessonUpdate[] = [];
	const pastMarkedById = new Map<string, PlannedPastLessonUpdate>();
	const pastMarkedDateSet = new Set<string>();
	if (markPastCompleted) {
		for (const row of audit.activeLessons) {
			if (row.status === "holiday") continue;
			if (row.status !== "upcoming") continue;
			if (row.attendance !== null) continue;
			if ((row.attendanceNote ?? "").trim() !== "") continue;
			if (
				!isRowPastCutoff(
					row,
					audit.cutoffMode,
					audit.cutoffAsOfMs,
					audit.cutoffTodayISO,
				)
			) {
				continue;
			}
			const endMs = vietnamSessionEndMs(row.date as string, row.time, row.dur);
			const upd: PlannedPastLessonUpdate = {
				lessonId: row.id,
				date: row.date as string,
				enrollmentId: row.enrollmentId,
				oldStatus: row.status,
				oldCompletedAt: row.completedAt,
				newStatus: "completed",
				newCompletedAt: endMs ?? null,
			};
			pastMarkedLessons.push(upd);
			pastMarkedById.set(row.id, upd);
			pastMarkedDateSet.add(upd.date);
		}
	}

	// --- Step C: Reconcile K_current vs M ---
	let direction: "expand" | "trim" | "keep" = "keep";
	const trimmedTeachingDates: string[] = [];
	const allDeletedDatesSet = new Set<string>();
	const holidayShiftsToDelete: SyncHolidayShiftRow[] = [];
	const holidayCancelsToDelete: SyncHolidayCancelRow[] = [];
	const lessonsToDelete: SyncLessonRow[] = [];
	const meetingsToDelete: SyncClassSessionMeetingRow[] = [];
	const meetingsToClearZoom: PlannedMeetingClear[] = [];
	const zoomManualCleanupWarnings: ZoomManualCleanupWarning[] = [];

	const addedTeachingDates: string[] = [];
	const lessonsToInsert: SyncLessonRow[] = [];
	const holidayShiftsToInsert: SyncHolidayShiftRow[] = [];
	const holidayCancelsToInsert: SyncHolidayCancelRow[] = [];

	const hasActiveEnrollments = audit.activeEnrollments.length > 0;
	const absenceShiftDates = new Set<string>();
	const absenceShiftLessonIds = new Set<string>();
	for (const sh of audit.attendanceAbsenceShifts) {
		absenceShiftDates.add(sh.originalDate);
		absenceShiftDates.add(sh.makeupDate);
		absenceShiftLessonIds.add(sh.sourceLessonId);
		absenceShiftLessonIds.add(sh.makeupLessonId);
	}
	const assignmentDateSet = new Set(
		audit.classAssignments.map((a) => a.sessionDate),
	);
	const materialDateSet = new Set(audit.lessonMaterials.map((m) => m.date));
	const materialsToDetach: SyncLessonMaterialDateRow[] = [];

	if (hasActiveEnrollments && targetLessonsCount < currentTeachingDatesCount) {
		direction = "trim";
		if (targetLessonsCount < protectedBuckets.length) {
			const reasonCounts = new Map<string, number>();
			for (const b of protectedBuckets) {
				for (const r of b.protectionReasons) {
					reasonCounts.set(r, (reasonCounts.get(r) ?? 0) + 1);
				}
			}
			const summary = [...reasonCounts.entries()]
				.map(([k, v]) => `${k}=${v}`)
				.join(", ");
			throw new Error(
				`Refusing to trim: syllabus has M=${targetLessonsCount} lesson(s), which is less than protectedDates=${protectedBuckets.length} (${summary}).`,
			);
		}
		const keepTrimmableCount = targetLessonsCount - protectedBuckets.length;
		const keptBuckets = [
			...protectedBuckets,
			...trimmableBuckets.slice(0, keepTrimmableCount),
		];
		const keptDateSet = new Set(keptBuckets.map((b) => b.date));
		const maxKeptTeachingDate =
			keptBuckets.length > 0
				? (keptBuckets
						.map((b) => b.date)
						.sort(compareString)
						.at(-1) ?? "")
				: "";

		const toTrimBuckets = trimmableBuckets.slice(keepTrimmableCount);
		for (const b of toTrimBuckets) {
			trimmedTeachingDates.push(b.date);
			allDeletedDatesSet.add(b.date);
		}
		const trimmedDateSet = new Set(trimmedTeachingDates);
		const timelineByDate = new Map(audit.timeline.map((t) => [t.date, t]));

		const touchedComponents = findTouchedShiftComponents(
			audit.holidaySessionShifts,
			trimmedDateSet,
		);
		const shiftDeleteIdSet = new Set<string>();
		for (const comp of touchedComponents) {
			const touchesKeptOrProtected = comp.some(
				(s) => keptDateSet.has(s.originalDate) || keptDateSet.has(s.makeupDate),
			);
			const origDatesInComp = new Set(comp.map((s) => s.originalDate));
			const hasMultiHopOrCycle =
				comp.length >= 2 && comp.some((s) => origDatesInComp.has(s.makeupDate));
			if (hasMultiHopOrCycle && touchesKeptOrProtected) {
				throw new Error(
					"Refusing to trim: complex overlapping holiday_session_shift chain touches protected/kept date(s).",
				);
			}
			for (const sh of comp) {
				if (
					trimmedDateSet.has(sh.originalDate) &&
					keptDateSet.has(sh.makeupDate)
				) {
					throw new Error(
						`Refusing to trim: holiday_session_shift maps trimmed date ${sh.originalDate} to kept/protected makeup date ${sh.makeupDate}.`,
					);
				}
				if (trimmedDateSet.has(sh.makeupDate) && !hasMultiHopOrCycle) {
					const origEntry = timelineByDate.get(sh.originalDate);
					const origIsPureHoliday =
						origEntry !== undefined &&
						origEntry.rows.length > 0 &&
						origEntry.rows.every((r) => r.status === "holiday");
					if (!origIsPureHoliday) {
						throw new Error(
							`Refusing to trim: holiday_session_shift original date ${sh.originalDate} for trimmed makeup ${sh.makeupDate} is not a pure holiday bucket.`,
						);
					}
					if (!shiftDeleteIdSet.has(sh.id)) {
						shiftDeleteIdSet.add(sh.id);
						holidayShiftsToDelete.push(sh);
					}
					const canDeleteOrigHoliday =
						origEntry !== undefined &&
						!origEntry.isPast &&
						sh.originalDate > maxKeptTeachingDate &&
						!absenceShiftDates.has(sh.originalDate) &&
						!assignmentDateSet.has(sh.originalDate) &&
						!materialDateSet.has(sh.originalDate);
					if (canDeleteOrigHoliday) {
						allDeletedDatesSet.add(sh.originalDate);
					}
				} else if (hasMultiHopOrCycle) {
					// Mọi date của multi-hop component không chạm kept/protected -> chỉ cho phép nếu tất cả makeup nằm trong trimmedDateSet.
					if (
						!trimmedDateSet.has(sh.makeupDate) &&
						!allDeletedDatesSet.has(sh.makeupDate)
					) {
						throw new Error(
							"Refusing to trim: complex overlapping holiday_session_shift chain involves dates outside trimmed range.",
						);
					}
					if (!shiftDeleteIdSet.has(sh.id)) {
						shiftDeleteIdSet.add(sh.id);
						holidayShiftsToDelete.push(sh);
					}
					const origEntry = timelineByDate.get(sh.originalDate);
					if (
						origEntry &&
						!origEntry.isPast &&
						origEntry.rows.every((r) => r.status === "holiday") &&
						sh.originalDate > maxKeptTeachingDate &&
						!absenceShiftDates.has(sh.originalDate) &&
						!assignmentDateSet.has(sh.originalDate) &&
						!materialDateSet.has(sh.originalDate)
					) {
						allDeletedDatesSet.add(sh.originalDate);
					}
				}
			}
		}

		for (const c of audit.holidaySessionCancels) {
			if (allDeletedDatesSet.has(c.date)) {
				holidayCancelsToDelete.push(c);
			}
		}

		for (const row of audit.activeLessons) {
			if (row.date && allDeletedDatesSet.has(row.date)) {
				lessonsToDelete.push(row);
			}
		}
		const deletedLessonIds = new Set(lessonsToDelete.map((l) => l.id));

		// Belt-and-suspenders fail-closed checks on deleted dates & lesson IDs.
		for (const sh of audit.attendanceAbsenceShifts) {
			if (
				allDeletedDatesSet.has(sh.makeupDate) ||
				allDeletedDatesSet.has(sh.originalDate) ||
				deletedLessonIds.has(sh.makeupLessonId) ||
				deletedLessonIds.has(sh.sourceLessonId)
			) {
				throw new Error(
					`Refusing to trim: attendance_absence_shift references trimmed date (${sh.originalDate} -> ${sh.makeupDate}).`,
				);
			}
		}
		for (const a of audit.classAssignments) {
			if (allDeletedDatesSet.has(a.sessionDate)) {
				throw new Error(
					`Refusing to trim: class_assignment exists on trimmed session date ${a.sessionDate}.`,
				);
			}
		}
		for (const m of audit.lessonMaterials) {
			if (!allDeletedDatesSet.has(m.date)) continue;
			if (!detachTrimmedMaterials) {
				throw new Error(
					`Refusing to trim: lesson_material exists on trimmed session date ${m.date}. Pass --detach-trimmed-materials to unlink materials from trimmed sessions (files stay in the material bank).`,
				);
			}
			materialsToDetach.push(m);
		}

		for (const meeting of audit.meetings) {
			if (!allDeletedDatesSet.has(meeting.date)) continue;
			const preserved = hasPreservedRecording(meeting);
			if (meeting.zoomMeetingId && meeting.zoomMeetingId.trim() !== "") {
				zoomManualCleanupWarnings.push({
					date: meeting.date,
					zoomMeetingId: meeting.zoomMeetingId,
					preservedRecording: preserved,
				});
			}
			if (preserved) {
				meetingsToClearZoom.push({
					before: meeting,
					newRecordingStatus:
						meeting.recordingStatus === "expired" ? "expired" : "ready",
					newUpdatedAt: nowMs,
				});
			} else {
				meetingsToDelete.push(meeting);
			}
		}
	} else if (
		hasActiveEnrollments &&
		targetLessonsCount > currentTeachingDatesCount
	) {
		direction = "expand";
		const delta = targetLessonsCount - currentTeachingDatesCount;
		const existingDates = new Set<string>();
		let maxExistingDate: string | null = null;
		const existingEnrollmentDateKeys = new Set<string>();
		for (const l of audit.lessons) {
			if (l.date) {
				existingDates.add(l.date);
				if (maxExistingDate === null || l.date > maxExistingDate) {
					maxExistingDate = l.date;
				}
				existingEnrollmentDateKeys.add(`${l.enrollmentId}|${l.date}`);
			}
		}
		for (const sh of audit.holidaySessionShifts) {
			existingDates.add(sh.originalDate);
			existingDates.add(sh.makeupDate);
		}
		for (const c of audit.holidaySessionCancels) {
			existingDates.add(c.date);
		}

		let cursor = maxExistingDate ? addDaysISO(maxExistingDate, 1) : startISO;
		const scheduleDur = scheduleDurationMinutes(parsedSchedule);
		const candidateDates: string[] = [];
		let scanned = 0;
		while (candidateDates.length < delta) {
			if (scanned >= SCAN_CAP_DAYS) {
				throw new Error(
					`Cannot generate ${delta} additional session date(s): exceeded ${SCAN_CAP_DAYS}-day scan cap.`,
				);
			}
			scanned += 1;
			const weekday = isoToLessonWeekday(cursor);
			if (
				parsedSchedule.days.includes(weekday - 1) &&
				!existingDates.has(cursor)
			) {
				candidateDates.push(cursor);
				existingDates.add(cursor);
			}
			cursor = addDaysISO(cursor, 1);
		}

		let workingNewRows: SyncLessonRow[] = [];
		for (const date of candidateDates) {
			const weekday = isoToLessonWeekday(date);
			for (const enr of audit.activeEnrollments) {
				const key = `${enr.id}|${date}`;
				if (existingEnrollmentDateKeys.has(key)) continue;
				existingEnrollmentDateKeys.add(key);
				workingNewRows.push({
					id: genId(),
					orgId: audit.targetOrgId,
					classId: audit.classInfo.id,
					enrollmentId: enr.id,
					day: weekday,
					time: parsedSchedule.start,
					dur: scheduleDur,
					date,
					type: "1:1",
					status: "upcoming",
					attendance: null,
					attendanceNote: null,
					completedAt: null,
					topic: "",
					zoom: "",
					createdAt: nowMs,
				});
			}
		}

		// Áp dụng các kỳ nghỉ organization_holiday bằng planHolidayShift chỉ trên workingNewRows.
		if (audit.applicableHolidays.length > 0 && workingNewRows.length > 0) {
			const datesByName = buildHolidayDatesByName(audit.applicableHolidays);
			const existingShiftOrigs = new Set(
				audit.holidaySessionShifts.map((s) => s.originalDate),
			);
			const existingShiftMakeups = new Set(
				audit.holidaySessionShifts.map((s) => s.makeupDate),
			);
			const existingCancelDates = new Set(
				audit.holidaySessionCancels.map((c) => c.date),
			);
			const anchorEnrollmentId =
				audit.activeEnrollments[0]?.id ?? "anchor-enrollment";

			for (const holiday of audit.applicableHolidays) {
				const existingPlanRows = audit.lessons
					.filter((l) => l.date !== null)
					.map((l) => ({
						id: l.id,
						date: l.date,
						status: l.status,
						enrollmentId: l.enrollmentId,
						isAbsenceMakeup: true,
					}));
				for (const sh of audit.holidaySessionShifts) {
					existingPlanRows.push({
						id: `existing-shift-orig-${sh.id}`,
						date: sh.originalDate,
						status: "holiday",
						enrollmentId: anchorEnrollmentId,
						isAbsenceMakeup: true,
					});
					existingPlanRows.push({
						id: `existing-shift-mk-${sh.id}`,
						date: sh.makeupDate,
						status: "holiday",
						enrollmentId: anchorEnrollmentId,
						isAbsenceMakeup: true,
					});
				}
				for (const c of audit.holidaySessionCancels) {
					existingPlanRows.push({
						id: `existing-cancel-${c.id}`,
						date: c.date,
						status: "cancelled",
						enrollmentId: anchorEnrollmentId,
						isAbsenceMakeup: true,
					});
				}
				const newPlanRows = workingNewRows.map((l) => ({
					id: l.id,
					date: l.date,
					status: l.status,
					enrollmentId: l.enrollmentId,
					isAbsenceMakeup: false,
				}));

				const planned = planHolidayShift({
					range: { fromDate: holiday.fromDate, toDate: holiday.toDate },
					classes: [
						{
							id: audit.classInfo.id,
							name: audit.classInfo.id,
							schedule: audit.classInfo.schedule,
							lessons: [...existingPlanRows, ...newPlanRows],
						},
					],
					existingHolidayDates: new Map([[audit.classInfo.id, datesByName]]),
					todayISO: audit.cutoffTodayISO,
					mode: holiday.mode,
				});

				for (const shift of planned.shifts) {
					if (existingShiftOrigs.has(shift.originalDate)) {
						throw new Error(
							`Holiday shift collision: original date ${shift.originalDate} already exists in holiday_session_shift.`,
						);
					}
					if (existingShiftMakeups.has(shift.makeupDate)) {
						throw new Error(
							`Holiday shift collision: makeup date ${shift.makeupDate} already exists in holiday_session_shift.`,
						);
					}
					existingShiftOrigs.add(shift.originalDate);
					existingShiftMakeups.add(shift.makeupDate);
					holidayShiftsToInsert.push({
						id: genId(),
						orgId: audit.targetOrgId,
						holidayId: holiday.id,
						classId: audit.classInfo.id,
						originalDate: shift.originalDate,
						makeupDate: shift.makeupDate,
						createdAt: nowMs,
					});
					const makeups: SyncLessonRow[] = [];
					for (const row of workingNewRows) {
						if (row.date !== shift.originalDate) continue;
						row.status = "holiday";
						const mkKey = `${row.enrollmentId}|${shift.makeupDate}`;
						if (existingEnrollmentDateKeys.has(mkKey)) continue;
						existingEnrollmentDateKeys.add(mkKey);
						makeups.push({
							id: genId(),
							orgId: audit.targetOrgId,
							classId: audit.classInfo.id,
							enrollmentId: row.enrollmentId,
							day: isoToLessonWeekday(shift.makeupDate),
							time: parsedSchedule.start,
							dur: scheduleDur,
							date: shift.makeupDate,
							type: row.type,
							status: "upcoming",
							attendance: null,
							attendanceNote: null,
							completedAt: null,
							topic: "",
							zoom: "",
							createdAt: nowMs,
						});
					}
					workingNewRows = [...workingNewRows, ...makeups];
				}

				for (const cancel of planned.cancellations) {
					if (existingCancelDates.has(cancel.date)) {
						throw new Error(
							`Holiday cancel collision: date ${cancel.date} already exists in holiday_session_cancel.`,
						);
					}
					existingCancelDates.add(cancel.date);
					holidayCancelsToInsert.push({
						id: genId(),
						orgId: audit.targetOrgId,
						holidayId: holiday.id,
						classId: audit.classInfo.id,
						date: cancel.date,
						createdAt: nowMs,
					});
					for (const row of workingNewRows) {
						if (row.date === cancel.date && row.status === "upcoming") {
							row.status = "cancelled";
						}
					}
				}
			}
		}

		// Điền zoom từ class_session_meeting.join_url cho ngày không holiday/cancelled.
		const joinUrlByDate = new Map<string, string>();
		for (const m of audit.meetings) {
			const trimmed = m.joinUrl.trim();
			if (trimmed !== "") joinUrlByDate.set(m.date, trimmed);
		}
		for (const row of workingNewRows) {
			if (
				row.date &&
				row.status !== "holiday" &&
				row.status !== "cancelled" &&
				!row.zoom
			) {
				row.zoom = joinUrlByDate.get(row.date) ?? "";
			}
			// Đảm bảo invariant "không còn buổi quá khứ upcoming" nếu mở rộng lùi vào quá khứ.
			if (
				markPastCompleted &&
				row.status === "upcoming" &&
				isRowPastCutoff(
					row,
					audit.cutoffMode,
					audit.cutoffAsOfMs,
					audit.cutoffTodayISO,
				)
			) {
				row.status = "completed";
				row.completedAt =
					vietnamSessionEndMs(row.date as string, row.time, row.dur) ?? null;
				pastMarkedDateSet.add(row.date as string);
			}
		}

		lessonsToInsert.push(...workingNewRows);
		const teachingNewDates = new Set<string>();
		const newByDate = new Map<string, SyncLessonRow[]>();
		for (const r of workingNewRows) {
			if (!r.date) continue;
			const list = newByDate.get(r.date) ?? [];
			list.push(r);
			newByDate.set(r.date, list);
		}
		for (const [d, rows] of newByDate.entries()) {
			if (!isNonTeachingBucket(rows)) teachingNewDates.add(d);
		}
		addedTeachingDates.push(...[...teachingNewDates].sort(compareString));
	}

	// --- Step D: Simulate post-sync state for doneCount, syllabus & packages ---
	const deletedLessonIdSet = new Set(lessonsToDelete.map((l) => l.id));
	const postSyncLessons: SyncLessonRow[] = [];
	for (const l of audit.lessons) {
		if (deletedLessonIdSet.has(l.id)) continue;
		const pastUpd = pastMarkedById.get(l.id);
		if (pastUpd) {
			postSyncLessons.push({
				...l,
				status: pastUpd.newStatus,
				completedAt: pastUpd.newCompletedAt,
			});
		} else {
			postSyncLessons.push({ ...l });
		}
	}
	postSyncLessons.push(...lessonsToInsert.map((l) => ({ ...l })));

	const activeEnrollmentIdSet = new Set(
		audit.activeEnrollments.map((e) => e.id),
	);
	const postActiveByDate = new Map<string, SyncLessonRow[]>();
	for (const l of postSyncLessons) {
		if (!activeEnrollmentIdSet.has(l.enrollmentId) || !l.date) continue;
		const list = postActiveByDate.get(l.date) ?? [];
		list.push(l);
		postActiveByDate.set(l.date, list);
	}
	const sortedPostDates = [...postActiveByDate.keys()].sort(compareString);
	const shiftByMakeupLessonId = new Map<string, SyncAbsenceShiftRow>();
	for (const sh of audit.attendanceAbsenceShifts) {
		shiftByMakeupLessonId.set(sh.makeupLessonId, sh);
	}
	let doneCount = 0;
	for (const d of sortedPostDates) {
		const rows = postActiveByDate.get(d) ?? [];
		if (
			isNonTeachingBucket(rows) ||
			classifyAbsenceMakeupBucket(
				rows,
				postActiveByDate,
				shiftByMakeupLessonId,
			) === "individual-makeup"
		) {
			continue;
		}
		const allSettled = rows.every((r) => SETTLED_STATUSES.has(r.status));
		const isDoneBucket =
			allSettled &&
			(rows.some((r) =>
				isRowPastCutoff(
					r,
					audit.cutoffMode,
					audit.cutoffAsOfMs,
					audit.cutoffTodayISO,
				),
			) ||
				rows.some((r) => r.status === "completed" || r.status === "absent"));
		if (isDoneBucket) doneCount += 1;
	}
	if (doneCount > targetLessonsCount) doneCount = targetLessonsCount;

	const syllabusStatusChanges: PlannedSyllabusStatusChange[] = [];
	const postFlatLessons = audit.flatLessons.map((f) => {
		if (!syncSyllabusStatus) return f;
		const target: "done" | "upcoming" =
			f.ordinal <= doneCount ? "done" : "upcoming";
		if (f.lesson.status !== target) {
			syllabusStatusChanges.push({
				syllabusLessonId: f.lesson.id,
				ordinal: f.ordinal,
				fromStatus: f.lesson.status,
				toStatus: target,
			});
		}
		return {
			...f,
			lesson: {
				...f.lesson,
				status: target,
			},
		};
	});
	const syllabusStatusAfter = computeStatusDistribution(
		postFlatLessons.map((f) => f.lesson),
	);

	const updateSyllabusTotalLessonsTo =
		audit.syllabus.totalLessons !== targetLessonsCount
			? targetLessonsCount
			: null;

	// --- Step E: Class meta & session_package.total ---
	const updateClassSessionsTotalTo =
		audit.classInfo.sessionsTotal !== targetLessonsCount
			? targetLessonsCount
			: null;
	const updateClassSyllabusIdTo =
		audit.classInfo.syllabusId !== audit.syllabus.id ? audit.syllabus.id : null;

	const packageByEnrollmentId = new Map<string, SyncSessionPackageRow>();
	for (const pkg of audit.sessionPackages) {
		if (pkg.enrollmentId) packageByEnrollmentId.set(pkg.enrollmentId, pkg);
	}
	const billableCountByEnrollmentId = new Map<string, number>();
	for (const l of postSyncLessons) {
		if (!activeEnrollmentIdSet.has(l.enrollmentId)) continue;
		const isExcluded =
			l.status === "holiday" ||
			(l.status === "absent" && l.attendance === "excused_shift");
		if (isExcluded) continue;
		billableCountByEnrollmentId.set(
			l.enrollmentId,
			(billableCountByEnrollmentId.get(l.enrollmentId) ?? 0) + 1,
		);
	}

	const packageTotalChanges: PlannedPackageTotalChange[] = [];
	const missingSessionPackageSlots: string[] = [];
	for (const enr of audit.activeEnrollments) {
		const pkg = packageByEnrollmentId.get(enr.id);
		const slotLabel = audit.slotLabelByEnrollmentId[enr.id] ?? "[E?]";
		if (!pkg) {
			missingSessionPackageSlots.push(slotLabel);
			continue;
		}
		const newTotal = billableCountByEnrollmentId.get(enr.id) ?? 0;
		if (pkg.total !== newTotal) {
			packageTotalChanges.push({
				packageId: pkg.id,
				enrollmentId: enr.id,
				slotLabel,
				fromTotal: pkg.total,
				toTotal: newTotal,
			});
		}
	}

	// --- Step F: Build apply SQL statements (<= 100 bind params each) ---
	const markPastStatements: SqlStatement[] = pastMarkedLessons.map((u) =>
		assertBindLimit({
			sql: `UPDATE lesson
			         SET status = ?, completed_at = ?
			       WHERE id = ? AND org_id = ? AND class_id = ? AND status = 'upcoming' AND attendance IS NULL AND (attendance_note IS NULL OR trim(attendance_note) = '')`,
			args: [
				u.newStatus,
				u.newCompletedAt,
				u.lessonId,
				audit.targetOrgId,
				audit.classInfo.id,
			],
		}),
	);

	const deleteHolidayStatements: SqlStatement[] = [];
	for (const chunk of chunkItems(holidayShiftsToDelete, ID_CHUNK_SIZE)) {
		const ph = chunk.map(() => "?").join(", ");
		deleteHolidayStatements.push(
			assertBindLimit({
				sql: `DELETE FROM holiday_session_shift WHERE org_id = ? AND class_id = ? AND id IN (${ph})`,
				args: [
					audit.targetOrgId,
					audit.classInfo.id,
					...chunk.map((s) => s.id),
				],
			}),
		);
	}
	for (const chunk of chunkItems(holidayCancelsToDelete, ID_CHUNK_SIZE)) {
		const ph = chunk.map(() => "?").join(", ");
		deleteHolidayStatements.push(
			assertBindLimit({
				sql: `DELETE FROM holiday_session_cancel WHERE org_id = ? AND class_id = ? AND id IN (${ph})`,
				args: [
					audit.targetOrgId,
					audit.classInfo.id,
					...chunk.map((c) => c.id),
				],
			}),
		);
	}

	const meetingCleanupStatements: SqlStatement[] = [];
	for (const chunk of chunkItems(meetingsToDelete, ID_CHUNK_SIZE)) {
		const ph = chunk.map(() => "?").join(", ");
		meetingCleanupStatements.push(
			assertBindLimit({
				sql: `DELETE FROM class_session_meeting
				       WHERE org_id = ? AND class_id = ? AND id IN (${ph})
				         AND trim(recording_url) = '' AND recording_storage_key IS NULL AND recording_status != 'expired'`,
				args: [
					audit.targetOrgId,
					audit.classInfo.id,
					...chunk.map((m) => m.id),
				],
			}),
		);
	}
	for (const clr of meetingsToClearZoom) {
		meetingCleanupStatements.push(
			assertBindLimit({
				sql: `UPDATE class_session_meeting
				         SET zoom_meeting_id = NULL,
				             zoom_account_id = NULL,
				             scheduled_start_ms = NULL,
				             scheduled_end_ms = NULL,
				             join_url = '',
				             recording_zoom_trash_next_retry_at = NULL,
				             recording_status = CASE WHEN recording_status = 'expired' THEN 'expired' ELSE 'ready' END,
				             updated_at = ?
				       WHERE id = ? AND org_id = ? AND class_id = ?`,
				args: [
					clr.newUpdatedAt,
					clr.before.id,
					audit.targetOrgId,
					audit.classInfo.id,
				],
			}),
		);
	}

	const detachMaterialStatements = chunkItems(
		materialsToDetach,
		MATERIAL_DELETE_CHUNK,
	).map((chunk) =>
		assertBindLimit({
			sql: `DELETE FROM lesson_material
			       WHERE org_id = ? AND class_id = ?
			         AND (${chunk.map(() => "(date = ? AND material_id = ?)").join(" OR ")})`,
			args: [
				audit.targetOrgId,
				audit.classInfo.id,
				...chunk.flatMap((m) => [m.date, m.materialId]),
			],
		}),
	);

	const deleteLessonStatements: SqlStatement[] = [];
	for (const chunk of chunkItems(lessonsToDelete, ID_CHUNK_SIZE)) {
		const ph = chunk.map(() => "?").join(", ");
		deleteLessonStatements.push(
			assertBindLimit({
				sql: `DELETE FROM lesson
				       WHERE org_id = ? AND class_id = ? AND id IN (${ph})
				         AND EXISTS (SELECT 1 FROM enrollment e WHERE e.id = lesson.enrollment_id AND e.status = 'active')`,
				args: [
					audit.targetOrgId,
					audit.classInfo.id,
					...chunk.map((l) => l.id),
				],
			}),
		);
	}

	const insertLessonStatements = buildLessonInsertStatements(
		lessonsToInsert,
		false,
	);
	const insertHolidayStatements = [
		...buildHolidayShiftInsertStatements(holidayShiftsToInsert, false),
		...buildHolidayCancelInsertStatements(holidayCancelsToInsert, false),
	];

	const syllabusLessonStatusStatements: SqlStatement[] =
		syllabusStatusChanges.map((ch) =>
			assertBindLimit({
				sql: "UPDATE syllabus_lesson SET status = ? WHERE id = ? AND org_id = ?",
				args: [ch.toStatus, ch.syllabusLessonId, audit.targetOrgId],
			}),
		);

	const syllabusMetaStatements: SqlStatement[] = [];
	if (updateSyllabusTotalLessonsTo !== null) {
		syllabusMetaStatements.push(
			assertBindLimit({
				sql: "UPDATE syllabus SET total_lessons = ? WHERE id = ? AND class_id = ? AND org_id = ?",
				args: [
					updateSyllabusTotalLessonsTo,
					audit.syllabus.id,
					audit.classInfo.id,
					audit.targetOrgId,
				],
			}),
		);
	}

	const classMetaStatements: SqlStatement[] = [];
	if (updateClassSessionsTotalTo !== null || updateClassSyllabusIdTo !== null) {
		classMetaStatements.push(
			assertBindLimit({
				sql: "UPDATE class SET sessions_total = ?, syllabus_id = ? WHERE id = ? AND org_id = ?",
				args: [
					updateClassSessionsTotalTo ?? audit.classInfo.sessionsTotal,
					updateClassSyllabusIdTo ?? audit.classInfo.syllabusId,
					audit.classInfo.id,
					audit.targetOrgId,
				],
			}),
		);
	}

	const sessionPackageStatements: SqlStatement[] = packageTotalChanges.map(
		(ch) =>
			assertBindLimit({
				sql: "UPDATE session_package SET total = ? WHERE id = ? AND org_id = ? AND enrollment_id = ?",
				args: [ch.toTotal, ch.packageId, audit.targetOrgId, ch.enrollmentId],
			}),
	);

	// --- Build lossless rollback SQL in strict reverse FK order ---
	const rollbackStatements: SqlStatement[] = [];
	for (const ch of packageTotalChanges) {
		rollbackStatements.push(
			assertBindLimit({
				sql: "UPDATE session_package SET total = ? WHERE id = ? AND org_id = ? AND enrollment_id = ?",
				args: [ch.fromTotal, ch.packageId, audit.targetOrgId, ch.enrollmentId],
			}),
		);
	}
	if (updateClassSessionsTotalTo !== null || updateClassSyllabusIdTo !== null) {
		rollbackStatements.push(
			assertBindLimit({
				sql: "UPDATE class SET sessions_total = ?, syllabus_id = ? WHERE id = ? AND org_id = ?",
				args: [
					audit.classInfo.sessionsTotal,
					audit.classInfo.syllabusId,
					audit.classInfo.id,
					audit.targetOrgId,
				],
			}),
		);
	}
	if (updateSyllabusTotalLessonsTo !== null) {
		rollbackStatements.push(
			assertBindLimit({
				sql: "UPDATE syllabus SET total_lessons = ? WHERE id = ? AND class_id = ? AND org_id = ?",
				args: [
					audit.syllabus.totalLessons,
					audit.syllabus.id,
					audit.classInfo.id,
					audit.targetOrgId,
				],
			}),
		);
	}
	for (const ch of syllabusStatusChanges) {
		rollbackStatements.push(
			assertBindLimit({
				sql: "UPDATE syllabus_lesson SET status = ? WHERE id = ? AND org_id = ?",
				args: [ch.fromStatus, ch.syllabusLessonId, audit.targetOrgId],
			}),
		);
	}
	for (const chunk of chunkItems(holidayCancelsToInsert, ID_CHUNK_SIZE)) {
		const ph = chunk.map(() => "?").join(", ");
		rollbackStatements.push(
			assertBindLimit({
				sql: `DELETE FROM holiday_session_cancel WHERE org_id = ? AND class_id = ? AND id IN (${ph})`,
				args: [
					audit.targetOrgId,
					audit.classInfo.id,
					...chunk.map((c) => c.id),
				],
			}),
		);
	}
	for (const chunk of chunkItems(holidayShiftsToInsert, ID_CHUNK_SIZE)) {
		const ph = chunk.map(() => "?").join(", ");
		rollbackStatements.push(
			assertBindLimit({
				sql: `DELETE FROM holiday_session_shift WHERE org_id = ? AND class_id = ? AND id IN (${ph})`,
				args: [
					audit.targetOrgId,
					audit.classInfo.id,
					...chunk.map((s) => s.id),
				],
			}),
		);
	}
	for (const chunk of chunkItems(lessonsToInsert, ID_CHUNK_SIZE)) {
		const ph = chunk.map(() => "?").join(", ");
		rollbackStatements.push(
			assertBindLimit({
				sql: `DELETE FROM lesson WHERE org_id = ? AND class_id = ? AND id IN (${ph})`,
				args: [
					audit.targetOrgId,
					audit.classInfo.id,
					...chunk.map((l) => l.id),
				],
			}),
		);
	}
	if (lessonsToDelete.length > 0) {
		rollbackStatements.push(
			...buildLessonInsertStatements(lessonsToDelete, true),
		);
	}
	for (const m of meetingsToDelete) {
		rollbackStatements.push(buildMeetingRestoreInsertStatement(m));
	}
	for (const clr of meetingsToClearZoom) {
		const b = clr.before;
		rollbackStatements.push(
			assertBindLimit({
				sql: `UPDATE class_session_meeting
				         SET zoom_meeting_id = ?,
				             zoom_account_id = ?,
				             scheduled_start_ms = ?,
				             scheduled_end_ms = ?,
				             join_url = ?,
				             recording_zoom_trash_next_retry_at = ?,
				             recording_status = ?,
				             updated_at = ?
				       WHERE id = ? AND org_id = ? AND class_id = ?`,
				args: [
					b.zoomMeetingId,
					b.zoomAccountId,
					b.scheduledStartMs,
					b.scheduledEndMs,
					b.joinUrl,
					b.recordingZoomTrashNextRetryAt,
					b.recordingStatus,
					b.updatedAt,
					b.id,
					audit.targetOrgId,
					audit.classInfo.id,
				],
			}),
		);
	}
	if (holidayCancelsToDelete.length > 0) {
		rollbackStatements.push(
			...buildHolidayCancelInsertStatements(holidayCancelsToDelete, true),
		);
	}
	if (holidayShiftsToDelete.length > 0) {
		rollbackStatements.push(
			...buildHolidayShiftInsertStatements(holidayShiftsToDelete, true),
		);
	}
	for (const u of pastMarkedLessons) {
		rollbackStatements.push(
			assertBindLimit({
				sql: "UPDATE lesson SET status = ?, completed_at = ? WHERE id = ? AND org_id = ? AND class_id = ?",
				args: [
					u.oldStatus,
					u.oldCompletedAt,
					u.lessonId,
					audit.targetOrgId,
					audit.classInfo.id,
				],
			}),
		);
	}

	rollbackStatements.push(
		...buildLessonMaterialRestoreStatements(materialsToDetach),
	);

	// --- Simulated expectedStateHash ---
	const deletedMeetingIdSet = new Set(meetingsToDelete.map((m) => m.id));
	const clearedMeetingById = new Map(
		meetingsToClearZoom.map((c) => [c.before.id, c]),
	);
	const postMeetings: SyncClassSessionMeetingRow[] = [];
	for (const m of audit.meetings) {
		if (deletedMeetingIdSet.has(m.id)) continue;
		const clr = clearedMeetingById.get(m.id);
		if (clr) {
			postMeetings.push({
				...m,
				zoomMeetingId: null,
				zoomAccountId: null,
				scheduledStartMs: null,
				scheduledEndMs: null,
				joinUrl: "",
				recordingZoomTrashNextRetryAt: null,
				recordingStatus: clr.newRecordingStatus,
				updatedAt: clr.newUpdatedAt,
			});
		} else {
			postMeetings.push(m);
		}
	}
	const detachedMaterialSet = new Set(materialsToDetach);
	const postLessonMaterials = audit.lessonMaterials.filter(
		(m) => !detachedMaterialSet.has(m),
	);
	const deletedShiftIdSet = new Set(holidayShiftsToDelete.map((s) => s.id));
	const postShifts = [
		...audit.holidaySessionShifts.filter((s) => !deletedShiftIdSet.has(s.id)),
		...holidayShiftsToInsert,
	];
	const deletedCancelIdSet = new Set(holidayCancelsToDelete.map((c) => c.id));
	const postCancels = [
		...audit.holidaySessionCancels.filter((c) => !deletedCancelIdSet.has(c.id)),
		...holidayCancelsToInsert,
	];
	const pkgChangeById = new Map(
		packageTotalChanges.map((c) => [c.packageId, c.toTotal]),
	);
	const postPackages = audit.sessionPackages.map((p) => {
		const nextTotal = pkgChangeById.get(p.id);
		return nextTotal !== undefined ? { ...p, total: nextTotal } : p;
	});
	const postClassInfo: SyncClassRow = {
		...audit.classInfo,
		sessionsTotal: updateClassSessionsTotalTo ?? audit.classInfo.sessionsTotal,
		syllabusId: updateClassSyllabusIdTo ?? audit.classInfo.syllabusId,
	};
	const postSyllabus: SyncSyllabusRow = {
		...audit.syllabus,
		totalLessons: updateSyllabusTotalLessonsTo ?? audit.syllabus.totalLessons,
	};

	const expectedStateHash = computeSyncClassSessionsStateHash({
		classInfo: postClassInfo,
		syllabus: postSyllabus,
		modules: audit.modules,
		flatLessons: postFlatLessons,
		lessons: postSyncLessons,
		enrollments: audit.enrollments,
		sessionPackages: postPackages,
		holidaySessionShifts: postShifts,
		holidaySessionCancels: postCancels,
		attendanceAbsenceShifts: audit.attendanceAbsenceShifts,
		meetings: postMeetings,
		classSessions: audit.classSessions,
		classAssignments: audit.classAssignments,
		lessonMaterials: postLessonMaterials,
		applicableHolidays: audit.applicableHolidays,
	});

	const preimage: SyncClassSessionsPreimage = {
		capturedAt: new Date(nowMs).toISOString(),
		targetOrgId: audit.targetOrgId,
		classInfo: audit.classInfo,
		syllabus: audit.syllabus,
		syllabusLessons: audit.flatLessons.map((f) => f.lesson),
		enrollments: audit.enrollments,
		sessionPackages: audit.sessionPackages,
		lessons: audit.lessons,
		holidaySessionShifts: audit.holidaySessionShifts,
		holidaySessionCancels: audit.holidaySessionCancels,
		attendanceAbsenceShifts: audit.attendanceAbsenceShifts,
		meetings: audit.meetings,
		lessonMaterials: audit.lessonMaterials,
		stateHash: audit.stateHash,
		removedLessonsHash: audit.removedLessonsHash,
		invoiceStateHash: audit.invoiceStateHash,
	};

	return {
		audit,
		options: { markPastCompleted, syncSyllabusStatus, detachTrimmedMaterials },
		direction,
		targetLessonsCount,
		currentTeachingDatesCount,
		protectedDates: protectedBuckets.map((b) => b.date),
		trimmableDates: trimmableBuckets.map((b) => b.date),
		doneCount,
		syllabusStatusBefore: audit.syllabusStatusBefore,
		syllabusStatusAfter,
		pastMarkedLessons,
		pastMarkedDates: [...pastMarkedDateSet].sort(compareString),
		trimmedTeachingDates,
		allDeletedDates: [...allDeletedDatesSet].sort(compareString),
		lessonsToDelete,
		holidayShiftsToDelete,
		holidayCancelsToDelete,
		meetingsToDelete,
		meetingsToClearZoom,
		zoomManualCleanupWarnings,
		materialsToDetach,
		rollbackDigest: sha256Canonical(rollbackStatements),
		addedTeachingDates,
		lessonsToInsert,
		holidayShiftsToInsert,
		holidayCancelsToInsert,
		syllabusStatusChanges,
		updateSyllabusTotalLessonsTo,
		updateClassSessionsTotalTo,
		updateClassSyllabusIdTo,
		packageTotalChanges,
		missingSessionPackageSlots,
		preimage,
		markPastStatements,
		deleteHolidayStatements,
		meetingCleanupStatements,
		detachMaterialStatements,
		deleteLessonStatements,
		insertLessonStatements,
		insertHolidayStatements,
		syllabusLessonStatusStatements,
		syllabusMetaStatements,
		classMetaStatements,
		sessionPackageStatements,
		rollbackStatements,
		expectedStateHash,
	};
}

/**
 * Thực thi kế hoạch đồng bộ với single-use guard, live preflight SHA-256
 * chống TOCTOU, và live pre-DELETE guard cho `attendance_absence_shift`.
 */
/** Từ chối trước khi ghi nếu dữ liệu sống đã khác lượt xem trước mà người vận hành đã duyệt. */
export function assertExpectedRollbackDigest(
	plan: Pick<SyncClassSessionsPlan, "rollbackDigest">,
	expected: string,
): void {
	const actual = plan.rollbackDigest.slice(0, 16);
	if (actual !== expected) {
		throw new Error(
			`Refusing to apply: rollback digest is ${actual}, expected ${expected}. Data changed since the reviewed dry-run; nothing was written.`,
		);
	}
}

export async function applySyncClassSessionsPlan(
	runner: SyncClassSessionsSqlRunner,
	plan: SyncClassSessionsPlan,
): Promise<{ statementsExecuted: number }> {
	if (plan.consumed) {
		throw new Error(
			"SyncClassSessionsPlan has already been consumed; rebuild a fresh plan before retrying.",
		);
	}
	plan.consumed = true;

	const live = await auditClassSessions(runner, {
		targetOrgId: plan.audit.targetOrgId,
		classId: plan.audit.classInfo.id,
		...(plan.audit.cutoffMode === "today-date"
			? { todayISO: plan.audit.cutoffTodayISO }
			: { asOfMs: plan.audit.cutoffAsOfMs ?? Date.now() }),
	});
	if (
		!live.syllabus ||
		!plan.audit.syllabus ||
		live.syllabus.id !== plan.audit.syllabus.id
	) {
		throw new Error(
			"Live preflight failed: class syllabus copy changed since audit.",
		);
	}
	if (live.stateHash !== plan.audit.stateHash) {
		throw new Error(
			"Live preflight failed: class session state changed since audit (stateHash mismatch). Re-run dry-run before applying.",
		);
	}

	let statementsExecuted = 0;

	if (plan.markPastStatements.length > 0) {
		await runner.run(plan.markPastStatements);
		statementsExecuted += plan.markPastStatements.length;
	}
	if (plan.deleteHolidayStatements.length > 0) {
		await runner.run(plan.deleteHolidayStatements);
		statementsExecuted += plan.deleteHolidayStatements.length;
	}
	if (plan.meetingCleanupStatements.length > 0) {
		await runner.run(plan.meetingCleanupStatements);
		statementsExecuted += plan.meetingCleanupStatements.length;
	}
	if (plan.deleteLessonStatements.length > 0) {
		const deletedIdSet = new Set(plan.lessonsToDelete.map((l) => l.id));
		const allClassShifts = await runner.queryRows(
			`SELECT id, source_lesson_id, makeup_lesson_id
			   FROM attendance_absence_shift
			  WHERE org_id = ? AND class_id = ?`,
			[plan.audit.targetOrgId, plan.audit.classInfo.id],
		);
		const shiftRefs = allClassShifts.filter(
			(row) =>
				deletedIdSet.has(String(row.source_lesson_id ?? "")) ||
				deletedIdSet.has(String(row.makeup_lesson_id ?? "")),
		);
		if (shiftRefs.length > 0) {
			throw new Error(
				`Safety abort before DELETE lesson: ${shiftRefs.length} attendance_absence_shift row(s) reference lessons scheduled for deletion.`,
			);
		}
		if (plan.detachMaterialStatements.length > 0) {
			await runner.run(plan.detachMaterialStatements);
			statementsExecuted += plan.detachMaterialStatements.length;
		}
		await runner.run(plan.deleteLessonStatements);
		statementsExecuted += plan.deleteLessonStatements.length;
	}
	if (plan.insertLessonStatements.length > 0) {
		await runner.run(plan.insertLessonStatements);
		statementsExecuted += plan.insertLessonStatements.length;
	}
	if (plan.insertHolidayStatements.length > 0) {
		await runner.run(plan.insertHolidayStatements);
		statementsExecuted += plan.insertHolidayStatements.length;
	}
	if (plan.syllabusLessonStatusStatements.length > 0) {
		await runner.run(plan.syllabusLessonStatusStatements);
		statementsExecuted += plan.syllabusLessonStatusStatements.length;
	}
	if (plan.syllabusMetaStatements.length > 0) {
		await runner.run(plan.syllabusMetaStatements);
		statementsExecuted += plan.syllabusMetaStatements.length;
	}
	if (plan.classMetaStatements.length > 0) {
		await runner.run(plan.classMetaStatements);
		statementsExecuted += plan.classMetaStatements.length;
	}
	if (plan.sessionPackageStatements.length > 0) {
		await runner.run(plan.sessionPackageStatements);
		statementsExecuted += plan.sessionPackageStatements.length;
	}

	return { statementsExecuted };
}

/**
 * Hậu kiểm toàn diện sau khi apply đồng bộ buổi học.
 */
export async function verifySyncedClassSessions(
	runner: SyncClassSessionsSqlRunner,
	plan: SyncClassSessionsPlan,
): Promise<VerifySyncClassSessionsResult> {
	const after = await auditClassSessions(runner, {
		targetOrgId: plan.audit.targetOrgId,
		classId: plan.audit.classInfo.id,
		...(plan.audit.cutoffMode === "today-date"
			? { todayISO: plan.audit.cutoffTodayISO }
			: { asOfMs: plan.audit.cutoffAsOfMs ?? Date.now() }),
	});
	const mismatches: string[] = [];
	const expectedM = plan.targetLessonsCount;

	if (!after.syllabus || after.syllabus.id !== plan.audit.syllabus?.id) {
		mismatches.push("Syllabus copy ID changed after sync.");
	}
	if (after.classInfo.sessionsTotal !== expectedM) {
		mismatches.push(
			`class.sessions_total mismatch: actual=${after.classInfo.sessionsTotal}, expected=${expectedM}.`,
		);
	}
	const classSyllabusIdMatches =
		after.syllabus !== null && after.classInfo.syllabusId === after.syllabus.id;
	if (!classSyllabusIdMatches) {
		mismatches.push("class.syllabus_id does not point to class syllabus copy.");
	}
	const syllabusTotalLessons = after.syllabus?.totalLessons ?? -1;
	if (syllabusTotalLessons !== expectedM) {
		mismatches.push(
			`syllabus.total_lessons mismatch: actual=${syllabusTotalLessons}, expected=${expectedM}.`,
		);
	}
	if (
		after.activeEnrollments.length > 0 &&
		after.teachingDatesCount !== expectedM
	) {
		mismatches.push(
			`Active teaching dates mismatch: actual=${after.teachingDatesCount}, expected=${expectedM}.`,
		);
	}

	let pastUpcomingEligibleCount = 0;
	if (plan.options.markPastCompleted) {
		for (const l of after.activeLessons) {
			if (
				l.status === "upcoming" &&
				l.attendance === null &&
				(l.attendanceNote ?? "").trim() === "" &&
				isRowPastCutoff(
					l,
					after.cutoffMode,
					after.cutoffAsOfMs,
					after.cutoffTodayISO,
				)
			) {
				pastUpcomingEligibleCount += 1;
			}
		}
		if (pastUpcomingEligibleCount > 0) {
			mismatches.push(
				`Found ${pastUpcomingEligibleCount} past upcoming lesson row(s) not marked completed.`,
			);
		}
	}

	const afterPkgByEnrId = new Map<string, SyncSessionPackageRow>();
	for (const p of after.sessionPackages) {
		if (p.enrollmentId) afterPkgByEnrId.set(p.enrollmentId, p);
	}
	let mismatchedPackages = 0;
	for (const enr of after.activeEnrollments) {
		const pkg = afterPkgByEnrId.get(enr.id);
		if (!pkg) continue;
		const cntRows = await runner.queryRows(
			`SELECT COUNT(*) AS cnt
			   FROM lesson
			  WHERE org_id = ? AND enrollment_id = ?
			    AND status != 'holiday'
			    AND NOT (status = 'absent' AND COALESCE(attendance, '') = 'excused_shift')`,
			[after.targetOrgId, enr.id],
		);
		const expectedTotal = toInt(cntRows[0]?.cnt, 0);
		if (pkg.total !== expectedTotal) {
			mismatchedPackages += 1;
			mismatches.push(
				`session_package.total mismatch for ${after.slotLabelByEnrollmentId[enr.id] ?? "[E?]"}: actual=${pkg.total}, expected=${expectedTotal}.`,
			);
		}
	}

	let syllabusStatusMismatches = 0;
	if (plan.options.syncSyllabusStatus) {
		for (const f of after.flatLessons) {
			const expected = f.ordinal <= plan.doneCount ? "done" : "upcoming";
			if (f.lesson.status !== expected) {
				syllabusStatusMismatches += 1;
			}
		}
		if (syllabusStatusMismatches > 0) {
			mismatches.push(
				`Found ${syllabusStatusMismatches} syllabus_lesson status mismatch(es) (expected 1..${plan.doneCount}=done, rest=upcoming).`,
			);
		}
	}

	const removedLessonsUnchanged =
		after.removedLessonsHash === plan.audit.removedLessonsHash;
	if (!removedLessonsUnchanged) {
		mismatches.push("Historical lessons for removed enrollment(s) changed.");
	}

	const invoiceUnchanged =
		after.invoiceStateHash === plan.audit.invoiceStateHash;
	if (!invoiceUnchanged) {
		mismatches.push("Invoice / payment_transaction state changed.");
	}

	const afterMeetingById = new Map(after.meetings.map((m) => [m.id, m]));
	let preservedRecordingsIntact = true;
	for (const m of plan.audit.meetings) {
		if (!hasPreservedRecording(m)) continue;
		const afterM = afterMeetingById.get(m.id);
		if (
			!afterM ||
			afterM.recordingStorageKey !== m.recordingStorageKey ||
			afterM.recordingUrl !== m.recordingUrl ||
			(m.recordingStatus === "expired" && afterM.recordingStatus !== "expired")
		) {
			preservedRecordingsIntact = false;
			mismatches.push(
				`Preserved recording record was altered or lost on ${m.date}.`,
			);
		}
	}

	if (after.stateHash !== plan.expectedStateHash) {
		mismatches.push(
			`State SHA-256 mismatch: actual=${after.stateHash.slice(0, 12)}..., expected=${plan.expectedStateHash.slice(0, 12)}....`,
		);
	}

	return {
		ok: mismatches.length === 0,
		classSessionsTotal: after.classInfo.sessionsTotal,
		expectedSessionsTotal: expectedM,
		classSyllabusIdMatches,
		syllabusTotalLessons,
		teachingDatesCount: after.teachingDatesCount,
		activeEnrollmentsCount: after.activeEnrollments.length,
		pastUpcomingEligibleCount,
		mismatchedPackages,
		syllabusStatusMismatches,
		removedLessonsUnchanged,
		invoiceUnchanged,
		preservedRecordingsIntact,
		expectedStateHash: plan.expectedStateHash,
		actualStateHash: after.stateHash,
		mismatches,
	};
}

export function formatSyncClassSessionsRollbackSql(
	plan: SyncClassSessionsPlan,
): string {
	const lines = [
		"-- Rollback SQL for class sessions sync",
		`-- Captured at: ${plan.preimage.capturedAt}`,
		`-- Direction: ${plan.direction}, targetLessons=${plan.targetLessonsCount}, previousTeachingDates=${plan.currentTeachingDatesCount}`,
		`-- Scope: pastMarked=${plan.pastMarkedLessons.length}, deletedLessons=${plan.lessonsToDelete.length}, insertedLessons=${plan.lessonsToInsert.length}, deletedShifts=${plan.holidayShiftsToDelete.length}, insertedShifts=${plan.holidayShiftsToInsert.length}, deletedCancels=${plan.holidayCancelsToDelete.length}, insertedCancels=${plan.holidayCancelsToInsert.length}, deletedMeetings=${plan.meetingsToDelete.length}, clearedMeetings=${plan.meetingsToClearZoom.length}, detachedMaterials=${plan.materialsToDetach.length}, syllabusStatusChanges=${plan.syllabusStatusChanges.length}, packageChanges=${plan.packageTotalChanges.length}`,
		"-- Note: never modifies template syllabus, removed enrollments, invoice, or payment_transaction.",
		"",
	];
	for (const stmt of plan.rollbackStatements) {
		const args = stmt.args ?? [];
		let argIdx = 0;
		const rendered = stmt.sql.replace(/\?/g, () => {
			const val = args[argIdx];
			argIdx += 1;
			return sqlLiteral(val);
		});
		lines.push(`${rendered};`);
	}
	lines.push("");
	return lines.join("\n");
}

function formatStatusDist(dist: StatusDistribution): string {
	return `done=${dist.done}, current=${dist.current}, upcoming=${dist.upcoming}, other=${dist.other}`;
}

export function formatClassSessionsAuditReport(
	audit: ClassSessionsAuditResult,
	options?: { publicLogs?: boolean },
): string {
	const publicLogs = options?.publicLogs ?? false;
	const classHeader = publicLogs
		? `matchedVia=${audit.matchedVia}`
		: `class="${audit.classInfo.name}" [classId=${audit.classInfo.id}, orgId=${audit.targetOrgId}, matchedVia=${audit.matchedVia}]`;
	const syllabusInfo = audit.syllabus
		? `${publicLogs ? "" : `syllabusId=${audit.syllabus.id}, `}totalLessons=${audit.syllabus.totalLessons}, actualLessons=${audit.flatLessons.length}, status=(${formatStatusDist(audit.syllabusStatusBefore)})`
		: "MISSING";
	const cutoffDesc =
		audit.cutoffMode === "today-date"
			? `mode=today-date, today=${audit.cutoffTodayISO}`
			: `mode=as-of-ms, asOfMs=${audit.cutoffAsOfMs}, todayVN=${audit.cutoffTodayISO}`;

	const lines: string[] = [
		`=== Class Sessions Audit (${classHeader}) ===`,
		`Cutoff: ${cutoffDesc}`,
		`Class: status=${audit.classInfo.status}, schedulingMode=${audit.classInfo.schedulingMode}, startDate=${audit.classInfo.startDate || "(empty)"}, schedule=${audit.classInfo.schedule || "(empty)"}, sessionsTotal=${audit.classInfo.sessionsTotal}, sessionsDone=${audit.classInfo.sessionsDone}, stateHash=${audit.stateHash.slice(0, 12)}`,
		`Syllabus copy: ${syllabusInfo}`,
		`Enrollments: active=${audit.activeEnrollments.length}, invited=${audit.invitedEnrollments.length}, removed=${audit.removedEnrollments.length}, teachingDates=${audit.teachingDatesCount}, undatedLessons=${audit.undatedLessonCount}, classSessions=${audit.classSessions.length}, holidays=${audit.applicableHolidays.length}, shifts=${audit.holidaySessionShifts.length}, cancels=${audit.holidaySessionCancels.length}, absenceShifts=${audit.attendanceAbsenceShifts.length}`,
		"",
		`-- Timeline (${audit.timeline.length} date bucket(s) across active enrollments) --`,
	];

	for (const t of audit.timeline) {
		const ord =
			t.ordinal === 0
				? t.protectionReasons.includes("individual-absence-makeup")
					? "MKP"
					: "HOL"
				: `#${t.ordinal}`;
		const when = t.isPast ? "past" : "future";
		const reasons =
			t.protectionReasons.length > 0
				? ` [${t.protectionReasons.join(",")}]`
				: "";
		lines.push(
			`  ${ord.padEnd(4)} ${t.date} | ${when.padEnd(6)} | ${t.classification.padEnd(12)}${reasons} | c=${t.completed} a=${t.absent} u=${t.upcoming} x=${t.cancelled} h=${t.holiday} | hasZoom=${t.hasZoom} hasRecording=${t.hasRecording} hasAssignments=${t.hasAssignments} hasMaterials=${t.hasMaterials}`,
		);
	}

	return lines.join("\n");
}

export function formatSyncClassSessionsPlanPreview(
	plan: SyncClassSessionsPlan,
	options?: { publicLogs?: boolean },
): string {
	const publicLogs = options?.publicLogs ?? false;
	const lines: string[] = [
		"=== Sync Class Sessions Plan Preview ===",
		`Summary: direction=${plan.direction}, K_current=${plan.currentTeachingDatesCount} -> M=${plan.targetLessonsCount}, protected=${plan.protectedDates.length}, trimmable=${plan.trimmableDates.length}, markPastCompleted=${plan.options.markPastCompleted}, syncSyllabusStatus=${plan.options.syncSyllabusStatus}, doneCount=${plan.doneCount}, expectedHash=${plan.expectedStateHash.slice(0, 12)}`,
		`Rollback digest: ${plan.rollbackDigest.slice(0, 16)}`,
		`Syllabus status: (${formatStatusDist(plan.syllabusStatusBefore)}) -> (${formatStatusDist(plan.syllabusStatusAfter)}), statusUpdates=${plan.syllabusStatusChanges.length}, totalLessons=${plan.audit.syllabus?.totalLessons ?? "N/A"} -> ${plan.updateSyllabusTotalLessonsTo ?? plan.audit.syllabus?.totalLessons ?? "N/A"}`,
		`Class meta: sessionsTotal=${plan.audit.classInfo.sessionsTotal} -> ${plan.updateClassSessionsTotalTo ?? plan.audit.classInfo.sessionsTotal}, updateSyllabusPointer=${plan.updateClassSyllabusIdTo !== null}`,
		`Past marked completed: rows=${plan.pastMarkedLessons.length}, dates=[${plan.pastMarkedDates.join(", ")}]`,
	];

	if (plan.addedTeachingDates.length > 0) {
		lines.push(
			`Added teaching dates (${plan.addedTeachingDates.length}): [${plan.addedTeachingDates.join(", ")}], newLessonRows=${plan.lessonsToInsert.length}, newHolidayShifts=${plan.holidayShiftsToInsert.length}, newHolidayCancels=${plan.holidayCancelsToInsert.length}`,
		);
		for (const sh of plan.holidayShiftsToInsert) {
			lines.push(`  + holiday shift: ${sh.originalDate} -> ${sh.makeupDate}`);
		}
		for (const c of plan.holidayCancelsToInsert) {
			lines.push(`  + holiday cancel: ${c.date}`);
		}
	}

	if (plan.trimmedTeachingDates.length > 0) {
		lines.push(
			`Trimmed teaching dates (${plan.trimmedTeachingDates.length}): [${plan.trimmedTeachingDates.join(", ")}], allDeletedDates=[${plan.allDeletedDates.join(", ")}], deletedLessonRows=${plan.lessonsToDelete.length}, deletedShifts=${plan.holidayShiftsToDelete.length}, deletedCancels=${plan.holidayCancelsToDelete.length}`,
		);
		lines.push(
			`Meetings on trimmed dates: deleted=${plan.meetingsToDelete.length}, clearedZoomRecordingPreserved=${plan.meetingsToClearZoom.length}`,
		);
		const linksByDate = new Map<string, number>();
		for (const m of plan.materialsToDetach) {
			linksByDate.set(m.date, (linksByDate.get(m.date) ?? 0) + 1);
		}
		lines.push(
			`Detached material links: ${plan.materialsToDetach.length} on [${[...linksByDate].map(([date, n]) => `${date} (${n})`).join(", ")}], files stay in the material bank`,
		);
		for (const w of plan.zoomManualCleanupWarnings) {
			const idPart = publicLogs ? "[REDACTED]" : w.zoomMeetingId;
			lines.push(
				`  ! WARNING manual Zoom cleanup needed: date=${w.date}, zoomMeetingId=${idPart}, preservedRecording=${w.preservedRecording}`,
			);
		}
	}

	if (plan.packageTotalChanges.length > 0) {
		lines.push("Session package total updates:");
		for (const ch of plan.packageTotalChanges) {
			const idPart = publicLogs ? "" : ` (enrollmentId=${ch.enrollmentId})`;
			lines.push(
				`  ${ch.slotLabel}${idPart}: ${ch.fromTotal} -> ${ch.toTotal}`,
			);
		}
	} else {
		lines.push("Session package total updates: none");
	}

	if (plan.missingSessionPackageSlots.length > 0) {
		lines.push(
			`WARNING active enrollment(s) without session_package row: ${plan.missingSessionPackageSlots.join(", ")}`,
		);
	}

	return lines.join("\n");
}

export {
	createD1VocabPromoteRunner,
	createLibsqlVocabPromoteRunner,
	redactSensitive,
	resolveTargetTeacherOrgId,
	resolveVocabD1Database,
};
