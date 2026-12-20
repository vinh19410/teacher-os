import type {
	KernelEnrollmentRow,
	KernelHolidayShiftRow,
	KernelVocabDeckRow,
	KernelVocabGroupRow,
	KernelVocabSuggestionRow,
} from "@teacher-os/api/contracts";
import { isNonTeachingBucket } from "@teacher-os/api/curriculum-session-sync";
import {
	parseSchedule,
	SCHEDULE_DAY_NAMES,
} from "@teacher-os/api/format-schedule";
import {
	compareVocabDecksByLesson,
	extractLessonNumberFromTitle,
} from "@teacher-os/api/lib/vocab-sort";
import {
	extractTemplateVariables,
	type MessageTemplateDto,
	WEEKLY_LESSON_DEFAULT_SLUG,
	WEEKLY_TEMPLATE_VARIABLE_KEYS,
} from "@teacher-os/api/message-template-contracts";
import {
	type ClassSession,
	resolveClassSessions,
	type SessionLessonInfo,
	sessionLessonInfo,
	sessionStatus,
	sessionTimeRange,
} from "@/lib/class-sessions";
import type {
	ClassGroup,
	ClassSessionItem,
	Lesson,
	Syllabus,
} from "@/lib/mock-data";
import { normalizeVi } from "@/lib/normalize-vi";
import { makeupDateForShift } from "@/lib/repos/holidays";
import {
	buildStudentClassSessionUrl,
	buildStudentVocabDeckUrl,
	buildStudentVocabGroupUrl,
} from "@/lib/student-portal-url";
import {
	addDays,
	formatDayMonth,
	formatWeekRange,
	isoDayNumber,
	isValidISODate,
	startOfWeekMonday,
	todayISOVietnam,
} from "@/lib/week-grid";

export const VI_NUMERIC_COLLATOR = new Intl.Collator("vi", {
	numeric: true,
	sensitivity: "base",
});

const EXPLICIT_LESSON_RE =
	/\b(?:lesson|buổi|bài|unit|day|chủ\s*đề)\s*#?\s*0*(\d+)\b/iu;
const WEEK_NUMBER_RE = /\b(?:week|tuần|tuan|wk)\s*#?\s*0*(\d+)\b/iu;
const VOCAB_PREFIX_RE = /^(?:vocabulary|vocab|từ\s*vựng)(?:\b|[\s:(\-–—])/iu;
const NORMALIZED_VOCAB_PREFIX_RE =
	/^(?:vocabulary|vocab|tu\s*vung)(?:\b|[\s:(\-–—])+/i;

export interface WeeklySessionEntry {
	session: ClassSession;
	lessonInfo: SessionLessonInfo;
}

export interface ClassWeeklyBucket {
	weekStartISO: string;
	weekEndISO: string;
	weekRangeLabel: string;
	weekOrdinal: number;
	sessions: WeeklySessionEntry[];
}

export interface BuildClassWeeklyBucketsResult {
	buckets: ClassWeeklyBucket[];
	isProjected: boolean;
	supportsSessionLinks: boolean;
}

export type WeeklyVocabTargetScope =
	| "class"
	| "suggested_pending"
	| "other_org";

export type WeeklyVocabAccessWarning =
	| "pending_suggestion"
	| "not_assigned_to_class";

export interface WeeklyVocabTarget {
	key: `group:${string}` | `deck:${string}`;
	kind: "group" | "deck";
	id: string;
	name: string;
	url: string;
	scope: WeeklyVocabTargetScope;
	accessWarning: WeeklyVocabAccessWarning | null;
}

export interface ResolvedWeeklyVocabulary {
	matchedBy: "lesson" | "module_or_week" | "manual" | "none";
	targets: WeeklyVocabTarget[];
	text: string;
	accessWarning: WeeklyVocabAccessWarning | null;
}

export interface WeeklyVocabPickerOption {
	value: `group:${string}` | `deck:${string}`;
	label: string;
	scope: WeeklyVocabTargetScope;
	accessWarning: WeeklyVocabAccessWarning | null;
	target: WeeklyVocabTarget;
}

export interface BuildWeeklyVocabPickerOptionsInput {
	cls: Pick<ClassGroup, "id" | "studentIds">;
	vocabGroups: readonly KernelVocabGroupRow[];
	vocabDecks: readonly KernelVocabDeckRow[];
	vocabSuggestions?: readonly KernelVocabSuggestionRow[];
	enrollments?: readonly KernelEnrollmentRow[];
	selectedStudentId?: string | null;
	origin?: string;
}

export interface ResolveWeeklyVocabularyInput
	extends BuildWeeklyVocabPickerOptionsInput {
	bucket: ClassWeeklyBucket | null;
	selectedVocabValue?: string | null;
}

/**
 * Nhận diện mẫu tin nhắn theo tuần học: khớp `defaultSlug` mặc định hoặc có
 * chứa ít nhất một biến thuộc `WEEKLY_TEMPLATE_VARIABLE_KEYS`.
 */
export function isWeeklyMessageTemplate(
	tpl: Pick<MessageTemplateDto, "defaultSlug" | "body"> | null | undefined,
): boolean {
	if (!tpl) return false;
	if (tpl.defaultSlug === WEEKLY_LESSON_DEFAULT_SLUG) return true;
	return extractTemplateVariables(tpl.body).some((key) =>
		(WEEKLY_TEMPLATE_VARIABLE_KEYS as readonly string[]).includes(key),
	);
}

/**
 * Xác định một buổi học có diễn ra thực tế để đưa vào lịch tuần hay không:
 * loại buổi ngày không hợp lệ, `cancelled`, `holiday`, toàn bộ `excused_shift`
 * (`isNonTeachingBucket`), và buổi manual 0-row đã bị dời nghỉ lễ (#665).
 */
export function isActiveWeeklySession(
	session: ClassSession,
	classId: string,
	holidayShifts?: readonly KernelHolidayShiftRow[],
): boolean {
	if (!session.dateISO || !isValidISODate(session.dateISO)) return false;
	const status = sessionStatus(session);
	if (status === "cancelled" || status === "holiday") return false;
	if (session.rows.some((row) => row.status === "holiday")) return false;
	if (isNonTeachingBucket(session.rows)) return false;
	if (
		session.rows.length === 0 &&
		makeupDateForShift(
			{ holidayShifts: [...(holidayShifts ?? [])] },
			classId,
			session.dateISO,
		) !== null
	) {
		return false;
	}
	return true;
}

/**
 * Gom toàn bộ buổi dạy hoạt động của lớp theo tuần ISO (Thứ Hai → Chủ Nhật).
 */
export function buildClassWeeklyBuckets(input: {
	cls: Pick<
		ClassGroup,
		"id" | "schedule" | "startDate" | "sessionsTotal" | "schedulingMode"
	>;
	lessons: Lesson[];
	syllabus: Syllabus | null;
	classSessions?: ClassSessionItem[];
	holidayShifts?: readonly KernelHolidayShiftRow[];
}): BuildClassWeeklyBucketsResult {
	const { sessions, isManual } = resolveClassSessions({
		cls: input.cls,
		lessons: input.lessons,
		syllabus: input.syllabus,
		classSessions: input.classSessions,
	});
	if (sessions === null || sessions.length === 0) {
		return { buckets: [], isProjected: false, supportsSessionLinks: false };
	}

	const isProjected = !isManual && input.lessons.length === 0;
	const supportsSessionLinks =
		!isProjected && sessions.every((s) => s.mode === "v2");

	const grouped = new Map<string, ClassSession[]>();
	for (const session of sessions) {
		if (!isActiveWeeklySession(session, input.cls.id, input.holidayShifts)) {
			continue;
		}
		const weekStartISO = startOfWeekMonday(session.dateISO);
		const list = grouped.get(weekStartISO) ?? [];
		list.push(session);
		grouped.set(weekStartISO, list);
	}

	const sortedWeekStarts = [...grouped.keys()].sort((a, b) =>
		a.localeCompare(b),
	);
	const buckets: ClassWeeklyBucket[] = sortedWeekStarts.map(
		(weekStartISO, idx) => {
			const weekSessions = [...(grouped.get(weekStartISO) ?? [])].sort(
				(a, b) => {
					const dateCmp = a.dateISO.localeCompare(b.dateISO);
					if (dateCmp !== 0) return dateCmp;
					const timeCmp = a.time.localeCompare(b.time);
					if (timeCmp !== 0) return timeCmp;
					return a.index - b.index;
				},
			);
			return {
				weekStartISO,
				weekEndISO: addDays(weekStartISO, 6),
				weekRangeLabel: formatWeekRange(weekStartISO),
				weekOrdinal: idx + 1,
				sessions: weekSessions.map((session) => ({
					session,
					lessonInfo: sessionLessonInfo(session, input.syllabus),
				})),
			};
		},
	);

	return { buckets, isProjected, supportsSessionLinks };
}

/**
 * Chọn tuần mặc định: ưu tiên `anchorDateISO` hợp lệ; kế tiếp tuần sớm nhất
 * có buổi hoạt động `dateISO >= todayISO`; fallback tuần cuối cùng.
 */
export function pickDefaultWeeklyBucket(
	buckets: readonly ClassWeeklyBucket[],
	todayISO: string = todayISOVietnam(),
	anchorDateISO?: string | null,
): ClassWeeklyBucket | null {
	if (buckets.length === 0) return null;
	if (anchorDateISO && isValidISODate(anchorDateISO)) {
		const anchorWeekStart = startOfWeekMonday(anchorDateISO);
		const anchored = buckets.find((b) => b.weekStartISO === anchorWeekStart);
		if (anchored) return anchored;
	}
	const upcoming = buckets.find((bucket) =>
		bucket.sessions.some((entry) => entry.session.dateISO >= todayISO),
	);
	return upcoming ?? buckets[buckets.length - 1] ?? null;
}

/**
 * Format nhãn option trong dropdown tuần học:
 * `Tuần 21–27/12 · Lesson 20–21 (2 buổi)`.
 */
export function formatWeeklyBucketOptionLabel(
	bucket: ClassWeeklyBucket,
): string {
	const count = bucket.sessions.length;
	const indices = [
		...new Set(
			bucket.sessions
				.map((entry) => entry.session.index)
				.filter((index) => index > 0),
		),
	].sort((a, b) => a - b);

	if (indices.length === 0) {
		return `Tuần ${bucket.weekRangeLabel} (${count} buổi)`;
	}

	let lessonSpan: string;
	if (indices.length === 1) {
		lessonSpan = `${indices[0]}`;
	} else {
		let isContiguous = true;
		for (let i = 1; i < indices.length; i += 1) {
			if (indices[i] !== indices[i - 1] + 1) {
				isContiguous = false;
				break;
			}
		}
		lessonSpan = isContiguous
			? `${indices[0]}–${indices[indices.length - 1]}`
			: indices.join(", ");
	}
	return `Tuần ${bucket.weekRangeLabel} · Lesson ${lessonSpan} (${count} buổi)`;
}

/**
 * Format lịch học trong tuần:
 * - Cùng khung giờ: `19:00–20:30 (T2+T4)` (en-dash `–`, không khoảng trắng quanh `+`).
 * - Đa khung giờ: `19:00–20:30 (T2), 20:00–21:30 (T5)`.
 * - Fallback khi không có buổi hoạt động: `parseSchedule(fallbackScheduleRaw)`
 *   (chú ý `days` là 0-based `0=T2..6=CN`), hoặc chuỗi gốc.
 */
export function formatWeeklySchedule(
	bucket: ClassWeeklyBucket | null,
	fallbackScheduleRaw: string,
): string {
	if (bucket && bucket.sessions.length > 0) {
		const daysByRange = new Map<string, Set<number>>();
		for (const entry of bucket.sessions) {
			const timeRange = sessionTimeRange(entry.session);
			const day =
				entry.session.day >= 1 && entry.session.day <= 7
					? entry.session.day
					: isoDayNumber(entry.session.dateISO);
			const set = daysByRange.get(timeRange) ?? new Set<number>();
			set.add(day);
			daysByRange.set(timeRange, set);
		}
		const parts: string[] = [];
		for (const [timeRange, daySet] of daysByRange) {
			const dayLabels = [...daySet]
				.sort((a, b) => a - b)
				.map((day) => SCHEDULE_DAY_NAMES[day - 1] ?? `T${day}`);
			parts.push(`${timeRange} (${dayLabels.join("+")})`);
		}
		return parts.join(", ");
	}

	const raw = fallbackScheduleRaw.trim();
	if (!raw) return "";
	const parsed = parseSchedule(raw);
	if (!parsed) return raw;
	const dayLabels = parsed.days.map(
		(day) => SCHEDULE_DAY_NAMES[day] ?? `T${day + 2}`,
	);
	return `${parsed.start}–${parsed.end} (${dayLabels.join("+")})`;
}

/**
 * Format danh sách bài giảng từng buổi trong tuần:
 * `Lesson <index>: <url>` (fallback `Buổi dd/MM` khi `index <= 0`), fail-closed
 * khi `supportsSessionLinks === false` hoặc URL không hợp lệ.
 */
export function formatWeeklyLessons(
	classId: string,
	bucket: ClassWeeklyBucket | null,
	opts?: { origin?: string; supportsSessionLinks?: boolean },
): string {
	if (
		!bucket ||
		bucket.sessions.length === 0 ||
		opts?.supportsSessionLinks === false
	) {
		return "";
	}
	const seenDates = new Set<string>();
	const lines: string[] = [];
	for (const entry of bucket.sessions) {
		const dateISO = entry.session.dateISO;
		if (seenDates.has(dateISO)) continue;
		seenDates.add(dateISO);
		const url = buildStudentClassSessionUrl(classId, dateISO, opts?.origin);
		if (!url) continue;
		const label =
			entry.session.index > 0
				? `Lesson ${entry.session.index}`
				: `Buổi ${formatDayMonth(dateISO)}`;
		lines.push(`${label}: ${url}`);
	}
	return lines.join("\n");
}

/**
 * Trích số bài của deck từ `lessonNumber` hoặc tiêu đề.
 * Chặn từ khóa `"Week 7"` / `"Tuần 7"` bị `extractLessonNumberFromTitle` nhầm
 * thành `Lesson 7`, đồng thời vẫn nhận đúng `"WEEK 7 — Lesson 20"` là `20`.
 */
export function resolveDeckLessonNumber(
	deck: Pick<KernelVocabDeckRow, "lessonNumber" | "title">,
): number | null {
	if (
		typeof deck.lessonNumber === "number" &&
		Number.isInteger(deck.lessonNumber) &&
		deck.lessonNumber > 0
	) {
		return deck.lessonNumber;
	}
	const explicit = EXPLICIT_LESSON_RE.exec(deck.title);
	if (explicit?.[1]) {
		const parsed = Number.parseInt(explicit[1], 10);
		return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
	}
	if (WEEK_NUMBER_RE.test(deck.title)) {
		return null;
	}
	const parsed = extractLessonNumberFromTitle(deck.title);
	return parsed !== null && parsed > 0 ? parsed : null;
}

/**
 * Format dòng từ vựng chống lặp tiền tố `Vocabulary` / `Vocab` / `Từ vựng`.
 */
export function formatWeeklyVocabEntry(name: string, url: string): string {
	const trimmed = name.trim();
	const label = VOCAB_PREFIX_RE.test(trimmed)
		? trimmed
		: `Vocabulary (${trimmed})`;
	return `${label}: ${url}`;
}

function extractWeekNumber(raw: string): number | null {
	const match = WEEK_NUMBER_RE.exec(raw);
	if (!match?.[1]) return null;
	const parsed = Number.parseInt(match[1], 10);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeVocabMatchKey(raw: string): string {
	return normalizeVi(raw)
		.replace(NORMALIZED_VOCAB_PREFIX_RE, "")
		.replace(/[()[\]{}:.,;\-–—_/]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function makeGroupTarget(
	group: KernelVocabGroupRow,
	scope: WeeklyVocabTargetScope,
	accessWarning: WeeklyVocabAccessWarning | null,
	origin?: string,
): WeeklyVocabTarget | null {
	const url = buildStudentVocabGroupUrl(group.id, origin);
	if (!url) return null;
	return {
		key: `group:${group.id}`,
		kind: "group",
		id: group.id,
		name: group.name,
		url,
		scope,
		accessWarning,
	};
}

function makeDeckTarget(
	deck: KernelVocabDeckRow,
	scope: WeeklyVocabTargetScope,
	accessWarning: WeeklyVocabAccessWarning | null,
	origin?: string,
): WeeklyVocabTarget | null {
	const url = buildStudentVocabDeckUrl(deck.id, origin);
	if (!url) return null;
	return {
		key: `deck:${deck.id}`,
		kind: "deck",
		id: deck.id,
		name: deck.title,
		url,
		scope,
		accessWarning,
	};
}

/**
 * Dựng danh sách option cho dropdown chọn từ vựng theo 3 `<optgroup>` tách biệt:
 * 1. `class` — từ vựng gắn trực tiếp cho lớp (duy nhất scope được autofill).
 * 2. `suggested_pending` — đang gợi ý chờ học viên chấp nhận.
 * 3. `other_org` — nhóm/bộ từ khác trong trung tâm chưa giao cho lớp.
 */
export function buildWeeklyVocabPickerOptions(
	input: BuildWeeklyVocabPickerOptionsInput,
): WeeklyVocabPickerOption[] {
	const {
		cls,
		vocabGroups,
		vocabDecks,
		vocabSuggestions = [],
		enrollments = [],
		selectedStudentId,
		origin,
	} = input;

	const groupById = new Map(vocabGroups.map((g) => [g.id, g]));
	const deckById = new Map(vocabDecks.map((d) => [d.id, d]));

	const totalDeckCountByGroup = new Map<string, number>();
	const classDecks: KernelVocabDeckRow[] = [];
	const classDeckCountByGroup = new Map<string, number>();
	const classGroupIds = new Set<string>();

	for (const deck of vocabDecks) {
		if (deck.groupId && groupById.has(deck.groupId)) {
			totalDeckCountByGroup.set(
				deck.groupId,
				(totalDeckCountByGroup.get(deck.groupId) ?? 0) + 1,
			);
		}
		if (deck.classId === cls.id) {
			classDecks.push(deck);
			if (deck.groupId && groupById.has(deck.groupId)) {
				classGroupIds.add(deck.groupId);
				classDeckCountByGroup.set(
					deck.groupId,
					(classDeckCountByGroup.get(deck.groupId) ?? 0) + 1,
				);
			}
		}
	}

	const options: WeeklyVocabPickerOption[] = [];

	// Scope 1: class
	const classGroups = [...classGroupIds]
		.map((id) => groupById.get(id))
		.filter((g): g is KernelVocabGroupRow => Boolean(g))
		.sort((a, b) => VI_NUMERIC_COLLATOR.compare(a.name, b.name));

	for (const group of classGroups) {
		const target = makeGroupTarget(group, "class", null, origin);
		if (!target) continue;
		const count = classDeckCountByGroup.get(group.id) ?? 0;
		options.push({
			value: target.key,
			label: `${group.name} (${count} bộ từ)`,
			scope: "class",
			accessWarning: null,
			target,
		});
	}

	const classUngroupedDecks = classDecks
		.filter((d) => !d.groupId || !groupById.has(d.groupId))
		.sort((a, b) =>
			compareVocabDecksByLesson(
				{ deckId: a.id, title: a.title, lessonNumber: a.lessonNumber },
				{ deckId: b.id, title: b.title, lessonNumber: b.lessonNumber },
			),
		);

	for (const deck of classUngroupedDecks) {
		const target = makeDeckTarget(deck, "class", null, origin);
		if (!target) continue;
		options.push({
			value: target.key,
			label: deck.title,
			scope: "class",
			accessWarning: null,
			target,
		});
	}

	// Scope 2: suggested_pending
	const targetStudentIds = new Set<string>();
	const trimmedStudentId = selectedStudentId?.trim() ?? "";
	if (trimmedStudentId) {
		targetStudentIds.add(trimmedStudentId);
	} else {
		const activeEnrolledIds = enrollments
			.filter((enr) => enr.classId === cls.id && enr.status === "active")
			.map((enr) => enr.studentId);
		const fallbackIds =
			activeEnrolledIds.length > 0 ? activeEnrolledIds : cls.studentIds;
		for (const sid of fallbackIds) {
			targetStudentIds.add(sid);
		}
	}

	const suggestedGroupIds = new Set<string>();
	const suggestedDeckIds = new Set<string>();
	for (const suggestion of vocabSuggestions) {
		if (!targetStudentIds.has(suggestion.studentId)) continue;
		const deck = deckById.get(suggestion.deckId);
		if (!deck || deck.classId === cls.id) continue;
		if (deck.groupId && groupById.has(deck.groupId)) {
			if (!classGroupIds.has(deck.groupId)) {
				suggestedGroupIds.add(deck.groupId);
			}
		} else {
			suggestedDeckIds.add(deck.id);
		}
	}

	const suggestedGroups = [...suggestedGroupIds]
		.map((id) => groupById.get(id))
		.filter((g): g is KernelVocabGroupRow => Boolean(g))
		.sort((a, b) => VI_NUMERIC_COLLATOR.compare(a.name, b.name));

	for (const group of suggestedGroups) {
		const target = makeGroupTarget(
			group,
			"suggested_pending",
			"pending_suggestion",
			origin,
		);
		if (!target) continue;
		options.push({
			value: target.key,
			label: `${group.name} (Gợi ý)`,
			scope: "suggested_pending",
			accessWarning: "pending_suggestion",
			target,
		});
	}

	const suggestedUngroupedDecks = [...suggestedDeckIds]
		.map((id) => deckById.get(id))
		.filter((d): d is KernelVocabDeckRow => Boolean(d))
		.sort((a, b) =>
			compareVocabDecksByLesson(
				{ deckId: a.id, title: a.title, lessonNumber: a.lessonNumber },
				{ deckId: b.id, title: b.title, lessonNumber: b.lessonNumber },
			),
		);

	for (const deck of suggestedUngroupedDecks) {
		const target = makeDeckTarget(
			deck,
			"suggested_pending",
			"pending_suggestion",
			origin,
		);
		if (!target) continue;
		options.push({
			value: target.key,
			label: `${deck.title} (Gợi ý)`,
			scope: "suggested_pending",
			accessWarning: "pending_suggestion",
			target,
		});
	}

	// Scope 3: other_org
	const otherGroups = vocabGroups
		.filter(
			(g) =>
				(totalDeckCountByGroup.get(g.id) ?? 0) > 0 &&
				!classGroupIds.has(g.id) &&
				!suggestedGroupIds.has(g.id),
		)
		.sort((a, b) => VI_NUMERIC_COLLATOR.compare(a.name, b.name));

	for (const group of otherGroups) {
		const target = makeGroupTarget(
			group,
			"other_org",
			"not_assigned_to_class",
			origin,
		);
		if (!target) continue;
		const totalCount = totalDeckCountByGroup.get(group.id) ?? 0;
		options.push({
			value: target.key,
			label: `${group.name} (${totalCount} bộ từ)`,
			scope: "other_org",
			accessWarning: "not_assigned_to_class",
			target,
		});
	}

	const otherUngroupedDecks = vocabDecks
		.filter(
			(d) =>
				d.classId !== cls.id &&
				!suggestedDeckIds.has(d.id) &&
				(!d.groupId || !groupById.has(d.groupId)),
		)
		.sort((a, b) =>
			compareVocabDecksByLesson(
				{ deckId: a.id, title: a.title, lessonNumber: a.lessonNumber },
				{ deckId: b.id, title: b.title, lessonNumber: b.lessonNumber },
			),
		);

	for (const deck of otherUngroupedDecks) {
		const target = makeDeckTarget(
			deck,
			"other_org",
			"not_assigned_to_class",
			origin,
		);
		if (!target) continue;
		options.push({
			value: target.key,
			label: deck.title,
			scope: "other_org",
			accessWarning: "not_assigned_to_class",
			target,
		});
	}

	return options;
}

interface MatchCandidate {
	target: WeeklyVocabTarget;
	name: string;
}

function matchCandidatesByModuleOrWeek(
	candidates: readonly MatchCandidate[],
	moduleKeys: readonly string[],
	moduleWeekNums: ReadonlySet<number>,
	weekOrdinal: number,
): WeeklyVocabTarget[] {
	if (candidates.length === 0) return [];

	// 2a: Khớp tên moduleTitle
	if (moduleKeys.length > 0) {
		const matchedByTitle = candidates.filter((candidate) => {
			const itemKey = normalizeVocabMatchKey(candidate.name);
			if (!itemKey) return false;
			return moduleKeys.some(
				(mk) =>
					itemKey === mk ||
					(Math.min(itemKey.length, mk.length) >= 4 &&
						(itemKey.includes(mk) || mk.includes(itemKey))),
			);
		});
		if (matchedByTitle.length > 0) {
			return matchedByTitle.map((c) => c.target);
		}
	}

	// 2b: Khớp số tuần ghi trong moduleTitle
	if (moduleWeekNums.size > 0) {
		const matchedByModuleWeek = candidates.filter((candidate) => {
			const num = extractWeekNumber(candidate.name);
			return num !== null && moduleWeekNums.has(num);
		});
		if (matchedByModuleWeek.length > 0) {
			return matchedByModuleWeek.map((c) => c.target);
		}
		return [];
	}

	// 2c: Chỉ chạy khi moduleTitle không có số tuần
	const matchedByOrdinal = candidates.filter(
		(candidate) => extractWeekNumber(candidate.name) === weekOrdinal,
	);
	return matchedByOrdinal.map((c) => c.target);
}

/**
 * Tự khớp hoặc lấy lựa chọn thủ công cho biến `{{week_vocabulary}}`:
 * - `"none"`: không kèm từ vựng.
 * - `"group:<id>"` / `"deck:<id>"`: lấy đúng option từ 3 scope (kèm cảnh báo nếu ngoài lớp).
 * - `"auto"`: CHỈ tự khớp 2 tầng trên `scope: "class"`.
 */
export function resolveWeeklyVocabulary(
	input: ResolveWeeklyVocabularyInput,
): ResolvedWeeklyVocabulary {
	const value = input.selectedVocabValue?.trim() || "auto";
	if (value === "none") {
		return {
			matchedBy: "none",
			targets: [],
			text: "",
			accessWarning: null,
		};
	}

	if (value.startsWith("group:") || value.startsWith("deck:")) {
		const options = buildWeeklyVocabPickerOptions(input);
		const picked = options.find((opt) => opt.value === value);
		if (!picked) {
			return {
				matchedBy: "none",
				targets: [],
				text: "",
				accessWarning: null,
			};
		}
		return {
			matchedBy: "manual",
			targets: [picked.target],
			text: formatWeeklyVocabEntry(picked.target.name, picked.target.url),
			accessWarning: picked.accessWarning,
		};
	}

	// Auto mode — strictly scope: "class"
	const { bucket, cls, vocabGroups, vocabDecks, origin } = input;
	if (!bucket || bucket.sessions.length === 0) {
		return { matchedBy: "none", targets: [], text: "", accessWarning: null };
	}

	const groupById = new Map(vocabGroups.map((g) => [g.id, g]));
	const classDecks = vocabDecks
		.filter((d) => d.classId === cls.id)
		.sort((a, b) =>
			compareVocabDecksByLesson(
				{ deckId: a.id, title: a.title, lessonNumber: a.lessonNumber },
				{ deckId: b.id, title: b.title, lessonNumber: b.lessonNumber },
			),
		);
	if (classDecks.length === 0) {
		return { matchedBy: "none", targets: [], text: "", accessWarning: null };
	}

	// Tầng 1: khớp session.index
	const sessionIndexes = bucket.sessions
		.map((entry) => entry.session.index)
		.filter((idx) => idx > 0);
	const tier1Targets: WeeklyVocabTarget[] = [];
	const seenKeys = new Set<string>();
	for (const idx of sessionIndexes) {
		const matchingDecks = classDecks.filter(
			(deck) => resolveDeckLessonNumber(deck) === idx,
		);
		for (const deck of matchingDecks) {
			const group =
				deck.groupId && groupById.has(deck.groupId)
					? groupById.get(deck.groupId)
					: undefined;
			const target = group
				? makeGroupTarget(group, "class", null, origin)
				: makeDeckTarget(deck, "class", null, origin);
			if (!target || seenKeys.has(target.key)) continue;
			seenKeys.add(target.key);
			tier1Targets.push(target);
		}
	}
	if (tier1Targets.length > 0) {
		return {
			matchedBy: "lesson",
			targets: tier1Targets,
			text: tier1Targets
				.map((t) => formatWeeklyVocabEntry(t.name, t.url))
				.join("\n"),
			accessWarning: null,
		};
	}

	// Tầng 2: khớp moduleTitle / số tuần / weekOrdinal (chỉ trên scope "class")
	const moduleTitles = bucket.sessions
		.map((entry) => entry.lessonInfo.moduleTitle?.trim() ?? "")
		.filter(Boolean);
	const moduleKeys = [
		...new Set(moduleTitles.map(normalizeVocabMatchKey).filter(Boolean)),
	];
	const moduleWeekNums = new Set<number>();
	for (const title of moduleTitles) {
		const num = extractWeekNumber(title);
		if (num !== null) moduleWeekNums.add(num);
	}

	const classGroupIds = new Set<string>();
	for (const deck of classDecks) {
		if (deck.groupId && groupById.has(deck.groupId)) {
			classGroupIds.add(deck.groupId);
		}
	}
	const groupCandidates: MatchCandidate[] = [...classGroupIds]
		.map((id) => groupById.get(id))
		.filter((g): g is KernelVocabGroupRow => Boolean(g))
		.sort((a, b) => VI_NUMERIC_COLLATOR.compare(a.name, b.name))
		.flatMap((group) => {
			const target = makeGroupTarget(group, "class", null, origin);
			return target ? [{ target, name: group.name }] : [];
		});

	const matchedGroups = matchCandidatesByModuleOrWeek(
		groupCandidates,
		moduleKeys,
		moduleWeekNums,
		bucket.weekOrdinal,
	);
	if (matchedGroups.length > 0) {
		return {
			matchedBy: "module_or_week",
			targets: matchedGroups,
			text: matchedGroups
				.map((t) => formatWeeklyVocabEntry(t.name, t.url))
				.join("\n"),
			accessWarning: null,
		};
	}

	const ungroupedCandidates: MatchCandidate[] = classDecks
		.filter((d) => !d.groupId || !groupById.has(d.groupId))
		.flatMap((deck) => {
			const target = makeDeckTarget(deck, "class", null, origin);
			return target ? [{ target, name: deck.title }] : [];
		});

	const matchedDecks = matchCandidatesByModuleOrWeek(
		ungroupedCandidates,
		moduleKeys,
		moduleWeekNums,
		bucket.weekOrdinal,
	);
	if (matchedDecks.length > 0) {
		return {
			matchedBy: "module_or_week",
			targets: matchedDecks,
			text: matchedDecks
				.map((t) => formatWeeklyVocabEntry(t.name, t.url))
				.join("\n"),
			accessWarning: null,
		};
	}

	return { matchedBy: "none", targets: [], text: "", accessWarning: null };
}
