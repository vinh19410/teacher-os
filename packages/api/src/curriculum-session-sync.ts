import {
	type CurriculumOverwriteHoliday,
	projectCurriculumDates,
} from "./curriculum-overwrite";
import { planHolidayShift } from "./holiday-plan";
import {
	isoToLessonWeekday,
	parseStartDateStrict,
	parseStoredSchedule,
	scheduleDurationMinutes,
} from "./skeleton";
import {
	addDaysISO,
	vietnamDateTimeMs,
	vietnamSessionEndMs,
} from "./vietnam-date";

export type SyllabusLessonStatus = "done" | "current" | "upcoming";

export const MAX_CURRICULUM_SYNC_SESSIONS = 52;
export const SYNC_HASH_ALGO = "SHA-256";
export const SYNC_HASH_VERSION = 1;

const SCAN_CAP_DAYS = 7 * 52;

export type SyncBucketProtectedReason =
	| "settled"
	| "past-ended"
	| "in-progress"
	| "cancelled-manual"
	| "invalid-time";

export interface SyncLessonInput {
	id: string;
	enrollmentId: string;
	date: string | null;
	day: number;
	time: string;
	dur: number;
	status: string;
	attendance: string | null;
	attendanceNote: string | null;
	topic: string;
}

export interface SyncHolidayShiftInput {
	id: string;
	holidayId: string;
	originalDate: string;
	makeupDate: string;
}

export interface SyncHolidayCancelInput {
	id: string;
	holidayId: string;
	date: string;
}

export interface SyncAbsenceShiftInput {
	id: string;
	enrollmentId: string;
	sourceLessonId: string;
	makeupLessonId: string;
	originalDate: string;
	makeupDate: string;
}

export interface SyncMeetingInput {
	id: string;
	date: string;
	joinUrl: string;
	zoomMeetingId: string | null;
	zoomAccountId: string | null;
	recordingUrl: string;
	recordingStorageKey: string | null;
	recordingStatus: string;
}

export interface SyncEnrollmentInput {
	id: string;
	studentId: string;
	currentPackageTotal: number | null;
	hasLessons: boolean;
}

export interface SyncTargetLessonMeta {
	id: string;
	title: string;
	currentStatus: SyllabusLessonStatus;
}

export interface PlanCurriculumSessionSyncInput {
	classId: string;
	schedule: string;
	startDate: string;
	currentSessionsTotal: number;
	targetLessons: ReadonlyArray<SyncTargetLessonMeta>;
	activeEnrollments: ReadonlyArray<SyncEnrollmentInput>;
	activeLessons: ReadonlyArray<SyncLessonInput>;
	priorDatesByEnrollment?: ReadonlyMap<string, ReadonlySet<string>>;
	allOccupiedDates: ReadonlySet<string> | ReadonlyArray<string>;
	holidays: ReadonlyArray<CurriculumOverwriteHoliday>;
	holidayShifts: ReadonlyArray<SyncHolidayShiftInput>;
	holidayCancels: ReadonlyArray<SyncHolidayCancelInput>;
	absenceShifts: ReadonlyArray<SyncAbsenceShiftInput>;
	meetings: ReadonlyArray<SyncMeetingInput>;
	materialCountsByDate: ReadonlyMap<string, number>;
	assignmentCountsByDate: ReadonlyMap<string, number>;
	markPastCompleted: boolean;
	nowMs: number;
	todayVN: string;
	syllabusTopicsChanged?: boolean;
	previousLessonTitles?: ReadonlyArray<string>;
}

export type PlanCurriculumSessionSyncFailReason =
	| "empty-template"
	| "too-many-lessons"
	| "legacy-undated"
	| "invalid-schedule"
	| "invalid-start-date"
	| "holiday-scan-cap"
	| "target-below-protected"
	| "trim-has-assignments"
	| "trim-has-materials"
	| "trim-has-absence-shift";

export interface PlannedAddedSlot {
	date: string;
	day: number;
	time: string;
	dur: number;
	status: "upcoming" | "holiday" | "cancelled";
	joinUrl: string;
}

export interface PlannedPastCompletion {
	date: string;
	completedAtMs: number;
	lessonIds: string[];
}

export interface CurriculumSessionSyncPlan {
	isZeroLessonClass: boolean;
	direction: "grow" | "shrink" | "same";
	currentTeachingCount: number;
	targetLessonCount: number;
	nonTeachingCount: number;
	protectedTeachingCount: number;
	finalTeachingDates: string[];
	pastUpcomingSessions: Array<{
		date: string;
		time: string;
		dur: number;
		unmarkedActiveCount: number;
		willMarkCompleted: boolean;
		completedAtMs: number | null;
	}>;
	pastCompletions: PlannedPastCompletion[];
	protectedSessions: Array<{
		date: string;
		reason: SyncBucketProtectedReason;
	}>;
	addedSlots: PlannedAddedSlot[];
	newHolidayShifts: Array<{
		holidayId: string;
		originalDate: string;
		makeupDate: string;
	}>;
	newHolidayCancels: Array<{
		holidayId: string;
		date: string;
	}>;
	trimmedTeachingDates: string[];
	trimmedTrailingHolidayDates: string[];
	allRemovedDates: string[];
	deletedHolidayShiftIds: string[];
	deletedHolidayCancelIds: string[];
	meetingDatesToDelete: string[];
	meetingDatesToClearJoin: string[];
	preservedRecordingDates: string[];
	zoomDeletedMeetings: Array<{
		zoomMeetingId: string;
		zoomAccountId: string | null;
		dateISO: string;
	}>;
	zoomUpdatedMeetings: Array<{
		zoomMeetingId: string;
		zoomAccountId: string | null;
		newDateISO: string;
		time: string;
		dur: number;
		topic: string;
	}>;
	syllabusLessonStatuses: Array<{
		id: string;
		nextStatus: SyllabusLessonStatus;
		changed: boolean;
	}>;
	packageImpact: {
		affectedEnrollmentCount: number;
		beforeMin: number | null;
		beforeMax: number | null;
		afterMin: number | null;
		afterMax: number | null;
		items: Array<{
			enrollmentId: string;
			beforeTotal: number | null;
			afterTotal: number;
		}>;
	};
	surplusProjectedDates: string[];
	isNoOp: boolean;
}

export type PlanCurriculumSessionSyncResult =
	| { ok: true; plan: CurriculumSessionSyncPlan }
	| {
			ok: false;
			reason: PlanCurriculumSessionSyncFailReason;
			blockingDates?: string[];
			protectedCount?: number;
			targetLessonCount?: number;
			pastUnmarkedCount?: number;
			settledCount?: number;
	  };

export interface SyncHashPayloadInput {
	classId: string;
	classStatus: string;
	schedulingMode: string;
	schedule: string;
	startDate: string;
	sessionsTotal: number;
	source: "class-copy" | "template";
	targetSyllabusId: string;
	targetSyllabusDigest: string;
	copySyllabusId: string;
	copyLessonStatusesDigest: string;
	markPastCompleted: boolean;
	manualSessionCount: number;
	activeEnrollmentFingerprints: string[];
	activeLessonFingerprints: string[];
	holidayFingerprints: string[];
	holidayShiftFingerprints: string[];
	holidayCancelFingerprints: string[];
	absenceShiftFingerprints: string[];
	meetingFingerprints: string[];
	materialDateFingerprints: string[];
	assignmentDateFingerprints: string[];
	planDigest: string;
}

export interface SessionSyncDriftSummary {
	supported: boolean;
	unsupportedReason: "manual" | "legacy-undated" | "invalid-schedule" | null;
	hasRealSessions: boolean;
	currentTeachingCount: number;
	targetLessonCount: number;
	countMismatch: boolean;
	pastUpcomingCount: number;
	lessonStatusMismatch: boolean;
	hasSessionDrift: boolean;
}

function compareISO(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

function isBlankNote(note: string | null | undefined): boolean {
	return (note ?? "").trim() === "";
}

function isCountsTowardPackage(row: {
	status: string;
	attendance?: string | null;
}): boolean {
	return (
		row.status !== "holiday" &&
		!(row.status === "absent" && row.attendance === "excused_shift")
	);
}

/**
 * Single source of truth shared by server, web, and CLI:
 * - All `holiday` rows (shifted by organization_holiday)
 * - OR all `absent + excused_shift` rows (personal absence shift #948)
 * do NOT consume a syllabus lesson slot.
 */
export function isNonTeachingBucket(
	rows: ReadonlyArray<{ status: string; attendance?: string | null }>,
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

/**
 * Preservation rule matching #995 (`apps/server/src/routes/syllabus.ts`):
 * preserve R2 objects, external URLs, and expired recording metadata.
 */
export function hasPreservedRecording(meeting: {
	recordingUrl: string;
	recordingStorageKey: string | null;
	recordingStatus: string;
}): boolean {
	return (
		meeting.recordingStorageKey !== null ||
		meeting.recordingUrl.trim() !== "" ||
		meeting.recordingStatus === "expired"
	);
}

function sortedCopy(values: ReadonlyArray<string>): string[] {
	return [...values].sort((a, b) => a.localeCompare(b));
}

export function buildSyncHashPayload(input: SyncHashPayloadInput): string {
	return JSON.stringify({
		v: SYNC_HASH_VERSION,
		classId: input.classId,
		classStatus: input.classStatus,
		schedulingMode: input.schedulingMode,
		schedule: input.schedule,
		startDate: input.startDate,
		sessionsTotal: input.sessionsTotal,
		source: input.source,
		targetSyllabusId: input.targetSyllabusId,
		targetSyllabusDigest: input.targetSyllabusDigest,
		copySyllabusId: input.copySyllabusId,
		copyLessonStatusesDigest: input.copyLessonStatusesDigest,
		markPastCompleted: input.markPastCompleted,
		manualSessionCount: input.manualSessionCount,
		activeEnrollmentFingerprints: sortedCopy(
			input.activeEnrollmentFingerprints,
		),
		activeLessonFingerprints: sortedCopy(input.activeLessonFingerprints),
		holidayFingerprints: sortedCopy(input.holidayFingerprints),
		holidayShiftFingerprints: sortedCopy(input.holidayShiftFingerprints),
		holidayCancelFingerprints: sortedCopy(input.holidayCancelFingerprints),
		absenceShiftFingerprints: sortedCopy(input.absenceShiftFingerprints),
		meetingFingerprints: sortedCopy(input.meetingFingerprints),
		materialDateFingerprints: sortedCopy(input.materialDateFingerprints),
		assignmentDateFingerprints: sortedCopy(input.assignmentDateFingerprints),
		planDigest: input.planDigest,
	});
}

export async function sha256Hex(raw: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		SYNC_HASH_ALGO,
		new TextEncoder().encode(raw),
	);
	return [...new Uint8Array(digest)]
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
}

export async function computeCurriculumSessionSyncHash(
	input: SyncHashPayloadInput,
): Promise<string> {
	return sha256Hex(buildSyncHashPayload(input));
}

export function buildPlanDigest(plan: CurriculumSessionSyncPlan): string {
	return JSON.stringify({
		isZeroLessonClass: plan.isZeroLessonClass,
		direction: plan.direction,
		targetLessonCount: plan.targetLessonCount,
		pastCompletions: plan.pastCompletions.map((pc) => ({
			date: pc.date,
			completedAtMs: pc.completedAtMs,
			lessonIds: sortedCopy(pc.lessonIds),
		})),
		addedSlots: plan.addedSlots,
		newHolidayShifts: plan.newHolidayShifts,
		newHolidayCancels: plan.newHolidayCancels,
		trimmedTeachingDates: plan.trimmedTeachingDates,
		trimmedTrailingHolidayDates: plan.trimmedTrailingHolidayDates,
		allRemovedDates: plan.allRemovedDates,
		deletedHolidayShiftIds: sortedCopy(plan.deletedHolidayShiftIds),
		deletedHolidayCancelIds: sortedCopy(plan.deletedHolidayCancelIds),
		meetingDatesToDelete: sortedCopy(plan.meetingDatesToDelete),
		meetingDatesToClearJoin: sortedCopy(plan.meetingDatesToClearJoin),
		preservedRecordingDates: sortedCopy(plan.preservedRecordingDates),
		syllabusLessonStatuses: plan.syllabusLessonStatuses,
		packageItems: [...plan.packageImpact.items].sort((a, b) =>
			a.enrollmentId.localeCompare(b.enrollmentId),
		),
	});
}

interface TeachingBucket {
	date: string;
	rows: SyncLessonInput[];
	minStartMs: number;
	maxEndMs: number;
	timeValid: boolean;
	tier: SyncBucketProtectedReason | "trimmable-future";
	headTime: string;
	headDur: number;
	unmarkedUpcomingIds: string[];
	hasSettledStatus: boolean;
}

function minMax(values: number[]): { min: number | null; max: number | null } {
	if (values.length === 0) return { min: null, max: null };
	let min = values[0] ?? 0;
	let max = values[0] ?? 0;
	for (const value of values) {
		if (value < min) min = value;
		if (value > max) max = value;
	}
	return { min, max };
}

function checkAbsenceShiftDates(
	dates: ReadonlyArray<string>,
	rowsByDate: ReadonlyMap<string, ReadonlyArray<SyncLessonInput>>,
	absenceShifts: ReadonlyArray<SyncAbsenceShiftInput>,
): string[] {
	const lessonIdToDate = new Map<string, string>();
	for (const [date, rows] of rowsByDate) {
		for (const row of rows) {
			lessonIdToDate.set(row.id, date);
		}
	}
	const hit = new Set<string>();
	const dateSet = new Set(dates);
	for (const shift of absenceShifts) {
		if (dateSet.has(shift.originalDate)) hit.add(shift.originalDate);
		if (dateSet.has(shift.makeupDate)) hit.add(shift.makeupDate);
		const srcDate = lessonIdToDate.get(shift.sourceLessonId);
		if (srcDate && dateSet.has(srcDate)) hit.add(srcDate);
		const mkDate = lessonIdToDate.get(shift.makeupLessonId);
		if (mkDate && dateSet.has(mkDate)) hit.add(mkDate);
	}
	return [...hit].sort(compareISO);
}

/**
 * Maximum bipartite matching (Kuhn's algorithm) prioritizing earliest makeupDates:
 * each nonTeaching originalDate can be claimed by at most 1 all-makeup bucket, and
 * each all-makeup bucket claims at most 1 nonTeaching originalDate. Any remaining
 * all-makeup bucket is a group personal makeup session that does not consume a
 * syllabus teaching slot.
 */
function classifyGroupPersonalMakeupDates(
	sortedDates: ReadonlyArray<string>,
	rowsByDate: ReadonlyMap<string, ReadonlyArray<{ id?: string }>>,
	nonTeachingDates: ReadonlySet<string>,
	absenceByMakeupId: ReadonlyMap<string, string>,
): Set<string> {
	const groupPersonalMakeupDates = new Set<string>();
	if (absenceByMakeupId.size === 0) return groupPersonalMakeupDates;

	const allAbsenceMakeupDates: string[] = [];
	const adjByMakeup = new Map<string, string[]>();

	for (const date of sortedDates) {
		if (nonTeachingDates.has(date)) continue;
		const rows = rowsByDate.get(date) ?? [];
		if (rows.length === 0) continue;
		const allMakeup = rows.every(
			(row) => row.id !== undefined && absenceByMakeupId.has(row.id),
		);
		if (!allMakeup) continue;

		allAbsenceMakeupDates.push(date);
		const origSet = new Set<string>();
		for (const row of rows) {
			const orig = row.id ? absenceByMakeupId.get(row.id) : undefined;
			if (orig !== undefined && nonTeachingDates.has(orig)) {
				origSet.add(orig);
			}
		}
		adjByMakeup.set(date, [...origSet].sort(compareISO));
	}

	const matchByOrig = new Map<string, string>();
	function tryMatch(makeupDate: string, visitedOrig: Set<string>): boolean {
		for (const orig of adjByMakeup.get(makeupDate) ?? []) {
			if (visitedOrig.has(orig)) continue;
			visitedOrig.add(orig);
			const prev = matchByOrig.get(orig);
			if (prev === undefined || tryMatch(prev, visitedOrig)) {
				matchByOrig.set(orig, makeupDate);
				return true;
			}
		}
		return false;
	}

	for (const makeupDate of allAbsenceMakeupDates) {
		tryMatch(makeupDate, new Set<string>());
	}

	const claimedMakeupDates = new Set<string>(matchByOrig.values());
	for (const makeupDate of allAbsenceMakeupDates) {
		if (!claimedMakeupDates.has(makeupDate)) {
			groupPersonalMakeupDates.add(makeupDate);
		}
	}
	return groupPersonalMakeupDates;
}

export function planCurriculumSessionSync(
	input: PlanCurriculumSessionSyncInput,
): PlanCurriculumSessionSyncResult {
	const targetLessonCount = input.targetLessons.length;
	if (targetLessonCount === 0) {
		return { ok: false, reason: "empty-template" };
	}
	if (targetLessonCount > MAX_CURRICULUM_SYNC_SESSIONS) {
		return { ok: false, reason: "too-many-lessons" };
	}
	if (
		input.activeLessons.some(
			(row) => row.date === null || row.date.trim() === "",
		)
	) {
		return { ok: false, reason: "legacy-undated" };
	}

	const syllabusTopicsChanged = Boolean(input.syllabusTopicsChanged);

	// Zero-lesson branch: update sessions_total / syllabus.total_lessons, keep existing syllabus_lesson.status.
	if (input.activeLessons.length === 0) {
		let surplusProjectedDates: string[] = [];
		const parsedSchedule = parseStoredSchedule(input.schedule);
		const parsedStart = parseStartDateStrict(input.startDate);
		if (parsedSchedule && parsedStart) {
			const targetProjection = projectCurriculumDates({
				schedule: input.schedule,
				startDate: input.startDate,
				lessonCount: targetLessonCount,
				holidays: input.holidays,
				todayISO: input.todayVN,
			});
			if (
				!targetProjection.ok &&
				targetProjection.reason === "holiday-scan-cap"
			) {
				return { ok: false, reason: "holiday-scan-cap" };
			}
			if (
				targetProjection.ok &&
				input.currentSessionsTotal > targetLessonCount &&
				input.currentSessionsTotal <= MAX_CURRICULUM_SYNC_SESSIONS
			) {
				const currentProjection = projectCurriculumDates({
					schedule: input.schedule,
					startDate: input.startDate,
					lessonCount: input.currentSessionsTotal,
					holidays: input.holidays,
					todayISO: input.todayVN,
				});
				if (
					!currentProjection.ok &&
					currentProjection.reason === "holiday-scan-cap"
				) {
					return { ok: false, reason: "holiday-scan-cap" };
				}
				if (currentProjection.ok) {
					const targetActiveSet = new Set(targetProjection.activeDates);
					surplusProjectedDates = currentProjection.activeDates.filter(
						(d) => !targetActiveSet.has(d),
					);
				}
			}
		}

		const direction =
			targetLessonCount > input.currentSessionsTotal
				? "grow"
				: targetLessonCount < input.currentSessionsTotal
					? "shrink"
					: "same";

		const syllabusLessonStatuses = input.targetLessons.map((lesson) => ({
			id: lesson.id,
			nextStatus: lesson.currentStatus,
			changed: false,
		}));

		return {
			ok: true,
			plan: {
				isZeroLessonClass: true,
				direction,
				currentTeachingCount: 0,
				targetLessonCount,
				nonTeachingCount: 0,
				protectedTeachingCount: 0,
				finalTeachingDates: [],
				pastUpcomingSessions: [],
				pastCompletions: [],
				protectedSessions: [],
				addedSlots: [],
				newHolidayShifts: [],
				newHolidayCancels: [],
				trimmedTeachingDates: [],
				trimmedTrailingHolidayDates: [],
				allRemovedDates: [],
				deletedHolidayShiftIds: [],
				deletedHolidayCancelIds: [],
				meetingDatesToDelete: [],
				meetingDatesToClearJoin: [],
				preservedRecordingDates: [],
				zoomDeletedMeetings: [],
				zoomUpdatedMeetings: [],
				syllabusLessonStatuses,
				packageImpact: {
					affectedEnrollmentCount: 0,
					beforeMin: null,
					beforeMax: null,
					afterMin: null,
					afterMax: null,
					items: [],
				},
				surplusProjectedDates,
				isNoOp:
					input.currentSessionsTotal === targetLessonCount &&
					!syllabusTopicsChanged,
			},
		};
	}

	// Non-zero-lesson branch: group active lessons by occurrence date.
	const rowsByDate = new Map<string, SyncLessonInput[]>();
	for (const row of input.activeLessons) {
		const date = row.date as string;
		const bucket = rowsByDate.get(date);
		if (bucket) bucket.push(row);
		else rowsByDate.set(date, [row]);
	}
	for (const rows of rowsByDate.values()) {
		rows.sort((a, b) => a.id.localeCompare(b.id));
	}

	const sortedDates = [...rowsByDate.keys()].sort(compareISO);
	const absenceOrigByMakeupId = new Map<string, string>();
	for (const shift of input.absenceShifts) {
		absenceOrigByMakeupId.set(shift.makeupLessonId, shift.originalDate);
	}
	const holidayCancelByDate = new Map<string, SyncHolidayCancelInput>();
	for (const cancel of input.holidayCancels) {
		holidayCancelByDate.set(cancel.date, cancel);
	}

	const nonTeachingDates = new Set<string>();
	for (const date of sortedDates) {
		const rows = rowsByDate.get(date) ?? [];
		if (isNonTeachingBucket(rows)) {
			nonTeachingDates.add(date);
		}
	}

	const groupPersonalMakeupDates = classifyGroupPersonalMakeupDates(
		sortedDates,
		rowsByDate,
		nonTeachingDates,
		absenceOrigByMakeupId,
	);
	const teachingBuckets: TeachingBucket[] = [];
	const pastUpcomingSessions: CurriculumSessionSyncPlan["pastUpcomingSessions"] =
		[];
	const pastCompletions: PlannedPastCompletion[] = [];
	const protectedSessions: CurriculumSessionSyncPlan["protectedSessions"] = [];

	for (const date of sortedDates) {
		const rows = rowsByDate.get(date) ?? [];
		if (nonTeachingDates.has(date)) continue;

		let minStartMs = Number.POSITIVE_INFINITY;
		let maxEndMs = Number.NEGATIVE_INFINITY;
		let timeValid = true;
		for (const row of rows) {
			const startMs = vietnamDateTimeMs(date, row.time);
			const endMs = vietnamSessionEndMs(date, row.time, row.dur);
			if (!Number.isFinite(startMs) || endMs === null) {
				timeValid = false;
			} else {
				if (startMs < minStartMs) minStartMs = startMs;
				if (endMs > maxEndMs) maxEndMs = endMs;
			}
		}

		const head = rows[0] as SyncLessonInput;
		const hasAttendanceOrNote = rows.some(
			(row) => row.attendance !== null || !isBlankNote(row.attendanceNote),
		);
		const hasManualCancel =
			rows.some((row) => row.status === "cancelled") &&
			!holidayCancelByDate.has(date);
		const hasSettledStatus = rows.some(
			(row) => row.status === "completed" || row.status === "absent",
		);
		const unmarkedUpcomingIds = rows
			.filter(
				(row) =>
					row.status === "upcoming" &&
					row.attendance === null &&
					isBlankNote(row.attendanceNote),
			)
			.map((row) => row.id);

		// ADR-6: personal makeup in a group class does not consume a teaching slot,
		// but past-ended unmarked makeup rows still participate in pastCompletions.
		if (groupPersonalMakeupDates.has(date)) {
			const eligiblePastCompletion =
				timeValid &&
				maxEndMs <= input.nowMs &&
				unmarkedUpcomingIds.length > 0 &&
				(hasSettledStatus ||
					hasAttendanceOrNote ||
					(!hasManualCancel && !holidayCancelByDate.has(date)));
			if (eligiblePastCompletion) {
				pastUpcomingSessions.push({
					date,
					time: head.time,
					dur: head.dur,
					unmarkedActiveCount: unmarkedUpcomingIds.length,
					willMarkCompleted: input.markPastCompleted,
					completedAtMs: maxEndMs,
				});
				if (input.markPastCompleted) {
					pastCompletions.push({
						date,
						completedAtMs: maxEndMs,
						lessonIds: unmarkedUpcomingIds,
					});
				}
			}
			continue;
		}

		let tier: SyncBucketProtectedReason | "trimmable-future";
		if (hasSettledStatus || hasAttendanceOrNote) {
			tier = "settled";
			if (
				timeValid &&
				maxEndMs <= input.nowMs &&
				unmarkedUpcomingIds.length > 0
			) {
				pastUpcomingSessions.push({
					date,
					time: head.time,
					dur: head.dur,
					unmarkedActiveCount: unmarkedUpcomingIds.length,
					willMarkCompleted: input.markPastCompleted,
					completedAtMs: maxEndMs,
				});
				if (input.markPastCompleted) {
					pastCompletions.push({
						date,
						completedAtMs: maxEndMs,
						lessonIds: unmarkedUpcomingIds,
					});
				}
			}
		} else if (hasManualCancel) {
			tier = "cancelled-manual";
		} else if (!timeValid) {
			tier = "invalid-time";
		} else if (maxEndMs <= input.nowMs) {
			if (holidayCancelByDate.has(date)) {
				tier = "settled";
			} else {
				tier = "past-ended";
				if (unmarkedUpcomingIds.length > 0) {
					pastUpcomingSessions.push({
						date,
						time: head.time,
						dur: head.dur,
						unmarkedActiveCount: unmarkedUpcomingIds.length,
						willMarkCompleted: input.markPastCompleted,
						completedAtMs: maxEndMs,
					});
					if (input.markPastCompleted) {
						pastCompletions.push({
							date,
							completedAtMs: maxEndMs,
							lessonIds: unmarkedUpcomingIds,
						});
					}
				}
			}
		} else if (minStartMs <= input.nowMs) {
			tier = "in-progress";
		} else {
			tier = "trimmable-future";
		}

		if (tier !== "trimmable-future") {
			protectedSessions.push({ date, reason: tier });
		}

		teachingBuckets.push({
			date,
			rows,
			minStartMs,
			maxEndMs,
			timeValid,
			tier,
			headTime: head.time,
			headDur: head.dur,
			unmarkedUpcomingIds,
			hasSettledStatus:
				hasSettledStatus || rows.some((row) => row.status === "cancelled"),
		});
	}

	const currentTeachingCount = teachingBuckets.length;
	const protectedBuckets = teachingBuckets.filter(
		(bucket) => bucket.tier !== "trimmable-future",
	);
	const protectedTeachingCount = protectedBuckets.length;
	const nonTeachingCount = nonTeachingDates.size;

	const direction =
		targetLessonCount > currentTeachingCount
			? "grow"
			: targetLessonCount < currentTeachingCount
				? "shrink"
				: "same";

	let trimmedTeachingDates: string[] = [];
	let trimmedTrailingHolidayDates: string[] = [];
	let allRemovedDates: string[] = [];
	let deletedHolidayShiftIds: string[] = [];
	let deletedHolidayCancelIds: string[] = [];
	let addedSlots: PlannedAddedSlot[] = [];
	const newHolidayShifts: CurriculumSessionSyncPlan["newHolidayShifts"] = [];
	const newHolidayCancels: CurriculumSessionSyncPlan["newHolidayCancels"] = [];
	const meetingDatesToDelete: string[] = [];
	const meetingDatesToClearJoin: string[] = [];
	const preservedRecordingDates: string[] = [];
	const zoomDeletedMeetings: CurriculumSessionSyncPlan["zoomDeletedMeetings"] =
		[];
	let keptTeachingDates = teachingBuckets.map((b) => b.date);

	const meetingsByDate = new Map<string, SyncMeetingInput>();
	for (const meeting of input.meetings) {
		meetingsByDate.set(meeting.date, meeting);
	}

	if (direction === "shrink") {
		const delta = currentTeachingCount - targetLessonCount;
		const settledCount = protectedBuckets.filter(
			(b) => b.tier !== "past-ended",
		).length;
		const pastUnmarkedCount = protectedBuckets.filter(
			(b) => b.tier === "past-ended",
		).length;

		if (targetLessonCount < protectedTeachingCount) {
			return {
				ok: false,
				reason: "target-below-protected",
				protectedCount: protectedTeachingCount,
				targetLessonCount,
				blockingDates: protectedBuckets.map((b) => b.date),
				settledCount,
				pastUnmarkedCount,
			};
		}

		const trimmableDesc = teachingBuckets
			.filter((bucket) => bucket.tier === "trimmable-future")
			.map((bucket) => bucket.date)
			.sort((a, b) => compareISO(b, a));
		trimmedTeachingDates = trimmableDesc.slice(0, delta).sort(compareISO);

		const absenceBlocking = checkAbsenceShiftDates(
			trimmedTeachingDates,
			rowsByDate,
			input.absenceShifts,
		);
		if (absenceBlocking.length > 0) {
			return {
				ok: false,
				reason: "trim-has-absence-shift",
				blockingDates: absenceBlocking,
			};
		}

		const assignmentBlocking = trimmedTeachingDates.filter(
			(date) => (input.assignmentCountsByDate.get(date) ?? 0) > 0,
		);
		if (assignmentBlocking.length > 0) {
			return {
				ok: false,
				reason: "trim-has-assignments",
				blockingDates: assignmentBlocking,
			};
		}

		const materialBlocking = trimmedTeachingDates.filter(
			(date) => (input.materialCountsByDate.get(date) ?? 0) > 0,
		);
		if (materialBlocking.length > 0) {
			return {
				ok: false,
				reason: "trim-has-materials",
				blockingDates: materialBlocking,
			};
		}

		const trimmedSet = new Set(trimmedTeachingDates);
		keptTeachingDates = teachingBuckets
			.filter((bucket) => !trimmedSet.has(bucket.date))
			.map((bucket) => bucket.date);
		const maxKeptTeachingDate = keptTeachingDates.at(-1) ?? "";

		const allRemovedSet = new Set<string>(trimmedTeachingDates);
		const trailingHolidaySet = new Set<string>();
		const deletedShiftIdSet = new Set<string>();

		// ADR-6 fixed-point cleanup for trailing holiday_session_shift chains.
		let changed = true;
		while (changed) {
			changed = false;
			for (const shift of input.holidayShifts) {
				if (!allRemovedSet.has(shift.makeupDate)) continue;
				if (!deletedShiftIdSet.has(shift.id)) {
					deletedShiftIdSet.add(shift.id);
					changed = true;
				}
				if (
					shift.originalDate > maxKeptTeachingDate &&
					!allRemovedSet.has(shift.originalDate)
				) {
					const origAbsence = checkAbsenceShiftDates(
						[shift.originalDate],
						rowsByDate,
						input.absenceShifts,
					);
					if (origAbsence.length > 0) {
						return {
							ok: false,
							reason: "trim-has-absence-shift",
							blockingDates: origAbsence,
						};
					}
					if ((input.assignmentCountsByDate.get(shift.originalDate) ?? 0) > 0) {
						return {
							ok: false,
							reason: "trim-has-assignments",
							blockingDates: [shift.originalDate],
						};
					}
					if ((input.materialCountsByDate.get(shift.originalDate) ?? 0) > 0) {
						return {
							ok: false,
							reason: "trim-has-materials",
							blockingDates: [shift.originalDate],
						};
					}
					const origRows = rowsByDate.get(shift.originalDate) ?? [];
					const isCleanHoliday =
						origRows.length === 0 ||
						origRows.every(
							(row) =>
								row.status === "holiday" &&
								row.attendance === null &&
								isBlankNote(row.attendanceNote),
						);
					if (!isCleanHoliday) {
						return {
							ok: false,
							reason: "target-below-protected",
							protectedCount: protectedTeachingCount,
							targetLessonCount,
							blockingDates: [shift.originalDate],
							settledCount,
							pastUnmarkedCount,
						};
					}
					trailingHolidaySet.add(shift.originalDate);
					allRemovedSet.add(shift.originalDate);
					changed = true;
				}
			}
		}

		trimmedTrailingHolidayDates = [...trailingHolidaySet].sort(compareISO);
		allRemovedDates = [...allRemovedSet].sort(compareISO);
		deletedHolidayShiftIds = [...deletedShiftIdSet].sort((a, b) =>
			a.localeCompare(b),
		);
		deletedHolidayCancelIds = input.holidayCancels
			.filter((cancel) => allRemovedSet.has(cancel.date))
			.map((cancel) => cancel.id)
			.sort((a, b) => a.localeCompare(b));

		for (const date of allRemovedDates) {
			const meeting = meetingsByDate.get(date);
			if (!meeting) continue;
			if (meeting.zoomMeetingId && meeting.recordingStatus !== "pending") {
				zoomDeletedMeetings.push({
					zoomMeetingId: meeting.zoomMeetingId,
					zoomAccountId: meeting.zoomAccountId,
					dateISO: meeting.date,
				});
			}
			if (hasPreservedRecording(meeting)) {
				meetingDatesToClearJoin.push(meeting.date);
				preservedRecordingDates.push(meeting.date);
			} else {
				meetingDatesToDelete.push(meeting.date);
			}
		}
		meetingDatesToDelete.sort(compareISO);
		meetingDatesToClearJoin.sort(compareISO);
		preservedRecordingDates.sort(compareISO);
		zoomDeletedMeetings.sort((a, b) => compareISO(a.dateISO, b.dateISO));
	} else if (direction === "grow") {
		const delta = targetLessonCount - currentTeachingCount;
		const parsed = parseStoredSchedule(input.schedule);
		if (!parsed) {
			return { ok: false, reason: "invalid-schedule" };
		}
		const dur = scheduleDurationMinutes(parsed);
		if (dur <= 0) {
			return { ok: false, reason: "invalid-schedule" };
		}

		const occupiedSet = new Set<string>();
		for (const date of input.allOccupiedDates) {
			if (date) occupiedSet.add(date);
		}
		for (const row of input.activeLessons) {
			if (row.date) occupiedSet.add(row.date);
		}
		for (const shift of input.holidayShifts) {
			occupiedSet.add(shift.originalDate);
			occupiedSet.add(shift.makeupDate);
		}
		for (const cancel of input.holidayCancels) {
			occupiedSet.add(cancel.date);
		}

		let maxOccupiedDate: string | null = null;
		for (const date of occupiedSet) {
			if (maxOccupiedDate === null || date > maxOccupiedDate) {
				maxOccupiedDate = date;
			}
		}

		let cursor =
			maxOccupiedDate !== null && maxOccupiedDate > input.todayVN
				? addDaysISO(maxOccupiedDate, 1)
				: addDaysISO(input.todayVN, 1);

		const scheduledDays = new Set(parsed.days);
		const candidateDates: string[] = [];
		for (let i = 0; i < delta; i += 1) {
			let scanned = 0;
			for (;;) {
				if (scanned >= SCAN_CAP_DAYS) {
					return { ok: false, reason: "holiday-scan-cap" };
				}
				scanned += 1;
				const dayIndex = isoToLessonWeekday(cursor) - 1;
				if (!scheduledDays.has(dayIndex) || occupiedSet.has(cursor)) {
					cursor = addDaysISO(cursor, 1);
					continue;
				}
				break;
			}
			candidateDates.push(cursor);
			occupiedSet.add(cursor);
			cursor = addDaysISO(cursor, 1);
		}

		const virtualRows: Array<{
			date: string;
			status: "upcoming" | "holiday" | "cancelled" | "completed";
			enrollmentId: string;
		}> = [];
		for (const date of occupiedSet) {
			if (candidateDates.includes(date)) continue;
			virtualRows.push({
				date,
				status: nonTeachingDates.has(date) ? "holiday" : "completed",
				enrollmentId: "__existing__",
			});
		}
		const addedStatusByDate = new Map<
			string,
			"upcoming" | "holiday" | "cancelled"
		>();
		for (const date of candidateDates) {
			virtualRows.push({
				date,
				status: "upcoming",
				enrollmentId: "__new__",
			});
			addedStatusByDate.set(date, "upcoming");
		}

		if (input.holidays.length > 0) {
			const datesByName = new Map<string, string>();
			for (const holiday of input.holidays) {
				for (
					let d = holiday.fromDate;
					d <= holiday.toDate;
					d = addDaysISO(d, 1)
				) {
					if (!datesByName.has(d)) datesByName.set(d, holiday.name);
				}
			}

			try {
				for (const holiday of input.holidays) {
					const planned = planHolidayShift({
						range: {
							fromDate: holiday.fromDate,
							toDate: holiday.toDate,
						},
						classes: [
							{
								id: input.classId,
								name: input.classId,
								schedule: input.schedule,
								lessons: virtualRows.map((row) => ({
									date: row.date,
									status: row.status,
									enrollmentId: row.enrollmentId,
								})),
							},
						],
						existingHolidayDates: new Map([[input.classId, datesByName]]),
						todayISO: input.todayVN,
						mode: holiday.mode,
					});

					for (const shift of planned.shifts) {
						newHolidayShifts.push({
							holidayId: holiday.id,
							originalDate: shift.originalDate,
							makeupDate: shift.makeupDate,
						});
						for (const row of virtualRows) {
							if (
								row.enrollmentId === "__new__" &&
								row.date === shift.originalDate
							) {
								row.status = "holiday";
							}
						}
						addedStatusByDate.set(shift.originalDate, "holiday");
						virtualRows.push({
							date: shift.makeupDate,
							status: "upcoming",
							enrollmentId: "__new__",
						});
						addedStatusByDate.set(shift.makeupDate, "upcoming");
					}

					for (const cancel of planned.cancellations) {
						newHolidayCancels.push({
							holidayId: holiday.id,
							date: cancel.date,
						});
						for (const row of virtualRows) {
							if (
								row.enrollmentId === "__new__" &&
								row.date === cancel.date &&
								row.status === "upcoming"
							) {
								row.status = "cancelled";
							}
						}
						addedStatusByDate.set(cancel.date, "cancelled");
					}
				}
			} catch {
				return { ok: false, reason: "holiday-scan-cap" };
			}
		}

		addedSlots = [...addedStatusByDate.entries()]
			.sort(([a], [b]) => compareISO(a, b))
			.map(([date, status]) => ({
				date,
				day: isoToLessonWeekday(date),
				time: parsed.start,
				dur,
				status,
				joinUrl:
					status === "upcoming"
						? (meetingsByDate.get(date)?.joinUrl ?? "")
						: "",
			}));
		newHolidayShifts.sort(
			(a, b) =>
				compareISO(a.originalDate, b.originalDate) ||
				a.holidayId.localeCompare(b.holidayId),
		);
		newHolidayCancels.sort(
			(a, b) =>
				compareISO(a.date, b.date) || a.holidayId.localeCompare(b.holidayId),
		);
	}

	const addedTeachingSlots = addedSlots.filter(
		(slot) => slot.status !== "holiday",
	);
	const finalTeachingDates = [
		...keptTeachingDates,
		...addedTeachingSlots.map((slot) => slot.date),
	].sort(compareISO);

	const pastCompletionDateSet = new Set(pastCompletions.map((pc) => pc.date));
	const addedSlotByDate = new Map(addedSlots.map((slot) => [slot.date, slot]));

	const syllabusLessonStatuses = input.targetLessons.map((lesson, idx) => {
		const date = finalTeachingDates[idx];
		let isDone = false;
		if (date !== undefined) {
			const existingRows = rowsByDate.get(date) ?? [];
			const addedSlot = addedSlotByDate.get(date);
			isDone =
				existingRows.some(
					(row) =>
						row.status === "completed" ||
						row.status === "absent" ||
						row.status === "cancelled",
				) ||
				pastCompletionDateSet.has(date) ||
				addedSlot?.status === "cancelled";
		}
		const nextStatus: "done" | "upcoming" = isDone ? "done" : "upcoming";
		return {
			id: lesson.id,
			nextStatus,
			changed: nextStatus !== lesson.currentStatus,
		};
	});

	const allRemovedSet = new Set(allRemovedDates);
	const packageItems: CurriculumSessionSyncPlan["packageImpact"]["items"] = [];
	const beforeTotals: number[] = [];
	const afterTotals: number[] = [];
	for (const enr of [...input.activeEnrollments].sort((a, b) =>
		a.id.localeCompare(b.id),
	)) {
		if (!enr.hasLessons) continue;
		let total = 0;
		for (const row of input.activeLessons) {
			if (row.enrollmentId !== enr.id) continue;
			if (!isCountsTowardPackage(row)) continue;
			if (row.date && allRemovedSet.has(row.date)) continue;
			total += 1;
		}
		const priorDates = input.priorDatesByEnrollment?.get(enr.id);
		for (const slot of addedTeachingSlots) {
			if (priorDates?.has(slot.date)) continue;
			total += 1;
		}
		packageItems.push({
			enrollmentId: enr.id,
			beforeTotal: enr.currentPackageTotal,
			afterTotal: total,
		});
		if (enr.currentPackageTotal !== null) {
			beforeTotals.push(enr.currentPackageTotal);
		}
		afterTotals.push(total);
	}
	const beforeRange = minMax(beforeTotals);
	const afterRange = minMax(afterTotals);

	const zoomUpdatedMeetings: CurriculumSessionSyncPlan["zoomUpdatedMeetings"] =
		[];
	if (syllabusTopicsChanged && input.previousLessonTitles) {
		const keptSet = new Set(keptTeachingDates);
		const bucketByDate = new Map(teachingBuckets.map((b) => [b.date, b]));
		for (let i = 0; i < finalTeachingDates.length; i += 1) {
			const date = finalTeachingDates[i] as string;
			if (!keptSet.has(date)) continue;
			const meeting = meetingsByDate.get(date);
			if (!meeting?.zoomMeetingId) continue;
			const bucket = bucketByDate.get(date);
			if (!bucket?.timeValid || bucket.minStartMs <= input.nowMs) {
				continue;
			}
			const hasCustomTopic = bucket.rows.some((row) => row.topic.trim() !== "");
			if (hasCustomTopic) continue;
			const nextTitle = input.targetLessons[i]?.title ?? "";
			const prevTitle = input.previousLessonTitles[i] ?? "";
			if (nextTitle !== prevTitle) {
				zoomUpdatedMeetings.push({
					zoomMeetingId: meeting.zoomMeetingId,
					zoomAccountId: meeting.zoomAccountId,
					newDateISO: date,
					time: bucket.headTime,
					dur: bucket.headDur,
					topic: nextTitle,
				});
			}
		}
	}

	const isNoOp =
		pastCompletions.length === 0 &&
		addedSlots.length === 0 &&
		allRemovedDates.length === 0 &&
		deletedHolidayShiftIds.length === 0 &&
		deletedHolidayCancelIds.length === 0 &&
		syllabusLessonStatuses.every((item) => !item.changed) &&
		input.currentSessionsTotal === targetLessonCount &&
		packageItems.every((item) => item.beforeTotal === item.afterTotal) &&
		!syllabusTopicsChanged;

	return {
		ok: true,
		plan: {
			isZeroLessonClass: false,
			direction,
			currentTeachingCount,
			targetLessonCount,
			nonTeachingCount,
			protectedTeachingCount,
			finalTeachingDates,
			pastUpcomingSessions,
			pastCompletions,
			protectedSessions,
			addedSlots,
			newHolidayShifts,
			newHolidayCancels,
			trimmedTeachingDates,
			trimmedTrailingHolidayDates,
			allRemovedDates,
			deletedHolidayShiftIds,
			deletedHolidayCancelIds,
			meetingDatesToDelete,
			meetingDatesToClearJoin,
			preservedRecordingDates,
			zoomDeletedMeetings,
			zoomUpdatedMeetings,
			syllabusLessonStatuses,
			packageImpact: {
				affectedEnrollmentCount: packageItems.length,
				beforeMin: beforeRange.min,
				beforeMax: beforeRange.max,
				afterMin: afterRange.min,
				afterMax: afterRange.max,
				items: packageItems,
			},
			surplusProjectedDates: [],
			isNoOp,
		},
	};
}

export interface ComputeSessionSyncDriftInput {
	schedulingMode: string;
	schedule: string;
	startDate: string;
	sessionsTotal: number;
	lessons: ReadonlyArray<{
		id?: string;
		date: string | null;
		time: string;
		dur: number;
		status: string;
		attendance?: string | null;
		attendanceNote?: string | null;
	}>;
	classSessionsCount: number;
	curriculumLessons: ReadonlyArray<{ status: string }>;
	absenceShifts?: ReadonlyArray<{
		makeupLessonId: string;
		originalDate: string;
	}>;
	nowMs: number;
	todayVN: string;
}

export function computeSessionSyncDrift(
	input: ComputeSessionSyncDriftInput,
): SessionSyncDriftSummary {
	const targetLessonCount = input.curriculumLessons.length;
	const hasRealSessions = input.lessons.length > 0;

	if (input.schedulingMode === "manual" || input.classSessionsCount > 0) {
		return {
			supported: false,
			unsupportedReason: "manual",
			hasRealSessions,
			currentTeachingCount: 0,
			targetLessonCount,
			countMismatch: false,
			pastUpcomingCount: 0,
			lessonStatusMismatch: false,
			hasSessionDrift: false,
		};
	}

	if (
		input.lessons.some((row) => row.date === null || row.date.trim() === "")
	) {
		return {
			supported: false,
			unsupportedReason: "legacy-undated",
			hasRealSessions,
			currentTeachingCount: 0,
			targetLessonCount,
			countMismatch: false,
			pastUpcomingCount: 0,
			lessonStatusMismatch: false,
			hasSessionDrift: false,
		};
	}

	if (
		parseStoredSchedule(input.schedule) === null ||
		parseStartDateStrict(input.startDate) === null
	) {
		return {
			supported: false,
			unsupportedReason: "invalid-schedule",
			hasRealSessions,
			currentTeachingCount: 0,
			targetLessonCount,
			countMismatch: false,
			pastUpcomingCount: 0,
			lessonStatusMismatch: false,
			hasSessionDrift: false,
		};
	}

	if (!hasRealSessions) {
		const countMismatch = input.sessionsTotal !== targetLessonCount;
		return {
			supported: true,
			unsupportedReason: null,
			hasRealSessions: false,
			currentTeachingCount: 0,
			targetLessonCount,
			countMismatch,
			pastUpcomingCount: 0,
			lessonStatusMismatch: false,
			hasSessionDrift: countMismatch,
		};
	}

	const rowsByDate = new Map<string, Array<(typeof input.lessons)[number]>>();
	for (const row of input.lessons) {
		const date = row.date as string;
		const bucket = rowsByDate.get(date);
		if (bucket) bucket.push(row);
		else rowsByDate.set(date, [row]);
	}

	const nonTeachingDates = new Set<string>();
	for (const [date, rows] of rowsByDate) {
		if (isNonTeachingBucket(rows)) {
			nonTeachingDates.add(date);
		}
	}

	const absenceByMakeupId = new Map<string, string>();
	for (const shift of input.absenceShifts ?? []) {
		absenceByMakeupId.set(shift.makeupLessonId, shift.originalDate);
	}

	const sortedDates = [...rowsByDate.keys()].sort(compareISO);
	const groupPersonalMakeupDates = classifyGroupPersonalMakeupDates(
		sortedDates,
		rowsByDate,
		nonTeachingDates,
		absenceByMakeupId,
	);

	const teachingDates: string[] = [];
	let pastUpcomingCount = 0;
	const bucketSettled: boolean[] = [];

	for (const date of sortedDates) {
		if (nonTeachingDates.has(date)) continue;
		const rows = rowsByDate.get(date) ?? [];

		let maxEndMs = Number.NEGATIVE_INFINITY;
		let timeValid = true;
		for (const row of rows) {
			const endMs = vietnamSessionEndMs(date, row.time, row.dur);
			if (endMs === null) {
				timeValid = false;
			} else if (endMs > maxEndMs) {
				maxEndMs = endMs;
			}
		}
		const hasUnmarkedUpcoming = rows.some(
			(row) =>
				row.status === "upcoming" &&
				(row.attendance ?? null) === null &&
				isBlankNote(row.attendanceNote),
		);
		if (timeValid && maxEndMs <= input.nowMs && hasUnmarkedUpcoming) {
			pastUpcomingCount += 1;
		}
		if (groupPersonalMakeupDates.has(date)) continue;

		teachingDates.push(date);
		bucketSettled.push(
			rows.some(
				(row) =>
					row.status === "completed" ||
					row.status === "absent" ||
					row.status === "cancelled",
			),
		);
	}

	const currentTeachingCount = teachingDates.length;
	const countMismatch =
		currentTeachingCount !== targetLessonCount ||
		input.sessionsTotal !== targetLessonCount;

	let lessonStatusMismatch = input.curriculumLessons.some(
		(lesson) => lesson.status === "current",
	);
	if (!lessonStatusMismatch) {
		for (let i = 0; i < targetLessonCount; i += 1) {
			const expectedDone = bucketSettled[i] ?? false;
			const actualDone = input.curriculumLessons[i]?.status === "done";
			if (expectedDone !== actualDone) {
				lessonStatusMismatch = true;
				break;
			}
		}
	}

	return {
		supported: true,
		unsupportedReason: null,
		hasRealSessions: true,
		currentTeachingCount,
		targetLessonCount,
		countMismatch,
		pastUpcomingCount,
		lessonStatusMismatch,
		hasSessionDrift:
			countMismatch || pastUpcomingCount > 0 || lessonStatusMismatch,
	};
}
