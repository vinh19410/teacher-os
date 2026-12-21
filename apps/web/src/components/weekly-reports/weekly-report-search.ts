import {
	hasUnsafeEmailControlChars,
	WEEKLY_REPORT_DEFAULT_SEND_HOUR_VN,
	WEEKLY_REPORT_SLOT_MINUTES,
	type WeeklyReportSlotMinute,
	type WeeklyReportStudentItem,
	type WeeklyReportWindowDto,
} from "@teacher-os/api/weekly-student-report-contracts";
import type { QuestionTypeStatsSearchParams } from "@/components/analytics/question-type-stats-search";

export type AnalyticsTab = "question-types" | "weekly-report";
export type WeeklyReportFilterMode = "all" | "attention";

export interface WeeklyReportSearchParams {
	tab: "weekly-report";
	filter?: "attention";
	classId?: string;
	q?: string;
	historyPage?: number;
}

export type AnalyticsSearchParams =
	| QuestionTypeStatsSearchParams
	| WeeklyReportSearchParams;

export interface WeeklyReportFilterState {
	filter: WeeklyReportFilterMode;
	classId: string;
	q: string;
	historyPage: number;
}

export const WEEKLY_REPORT_STUDENTS_PAGE_SIZE = 15;

const MAX_CLASS_ID_LENGTH = 128;
const MAX_SEARCH_QUERY_LENGTH = 100;
const MAX_HISTORY_PAGE = 1000;
const ERROR_CAUSE_MAX_LENGTH = 80;
const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const WEEKLY_REPORT_SEND_HOUR_OPTIONS: ReadonlyArray<{
	value: string;
	hour: number;
	minute: WeeklyReportSlotMinute;
	label: string;
}> = Array.from({ length: 15 }, (_, idx) => {
	const hour = 8 + idx;
	const hh = String(hour).padStart(2, "0");
	const value = `${hh}:00`;
	return {
		value,
		hour,
		minute: 0 as WeeklyReportSlotMinute,
		label:
			hour === WEEKLY_REPORT_DEFAULT_SEND_HOUR_VN
				? `${value} (Khuyến nghị)`
				: value,
	};
});

function parseTrimmedBounded(raw: unknown, maxLen: number): string | undefined {
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	if (trimmed.length === 0 || trimmed.length > maxLen) return undefined;
	return trimmed;
}

function parseHistoryPage(raw: unknown): number | undefined {
	const value =
		typeof raw === "number"
			? raw
			: typeof raw === "string" && raw.trim() !== ""
				? Number(raw)
				: Number.NaN;
	if (!Number.isInteger(value) || value < 2 || value > MAX_HISTORY_PAGE) {
		return undefined;
	}
	return value;
}

/**
 * Parse URL search params khi `tab === "weekly-report"`.
 * Tách ngoài `apps/web/src/routes/` để tuân thủ `code-splitting-guard.test.ts`.
 */
export function parseWeeklyReportSearch(
	search: Record<string, unknown>,
): WeeklyReportSearchParams {
	const out: WeeklyReportSearchParams = { tab: "weekly-report" };
	if (search.filter === "attention") {
		out.filter = "attention";
	}
	const classId = parseTrimmedBounded(search.classId, MAX_CLASS_ID_LENGTH);
	if (classId) out.classId = classId;
	const q = parseTrimmedBounded(search.q, MAX_SEARCH_QUERY_LENGTH);
	if (q) out.q = q;
	const historyPage = parseHistoryPage(search.historyPage);
	if (historyPage !== undefined) out.historyPage = historyPage;
	return out;
}

export function resolveWeeklyReportFilterState(
	search: WeeklyReportSearchParams,
): WeeklyReportFilterState {
	return {
		filter: search.filter === "attention" ? "attention" : "all",
		classId: search.classId ?? "",
		q: search.q ?? "",
		historyPage:
			typeof search.historyPage === "number" && search.historyPage >= 2
				? search.historyPage
				: 1,
	};
}

export function serializeWeeklyReportSearch(
	state: WeeklyReportFilterState,
): WeeklyReportSearchParams {
	const out: WeeklyReportSearchParams = { tab: "weekly-report" };
	if (state.filter === "attention") out.filter = "attention";
	const classId = state.classId.trim();
	if (classId) out.classId = classId.slice(0, MAX_CLASS_ID_LENGTH);
	const q = state.q.trim();
	if (q) out.q = q.slice(0, MAX_SEARCH_QUERY_LENGTH);
	if (Number.isInteger(state.historyPage) && state.historyPage >= 2) {
		out.historyPage = Math.min(state.historyPage, MAX_HISTORY_PAGE);
	}
	return out;
}

export function countActiveWeeklyReportFilters(
	state: Pick<WeeklyReportFilterState, "filter" | "classId" | "q">,
): number {
	let count = 0;
	if (state.filter === "attention") count += 1;
	if (state.classId.trim() !== "") count += 1;
	if (state.q.trim() !== "") count += 1;
	return count;
}

export function formatTimeSlotValue(hour: number, minute: number): string {
	const hh = String(Math.max(0, Math.min(23, Math.trunc(hour)))).padStart(
		2,
		"0",
	);
	const mm = String(Math.max(0, Math.min(59, Math.trunc(minute)))).padStart(
		2,
		"0",
	);
	return `${hh}:${mm}`;
}

export function parseTimeSlotValue(raw: string): {
	sendHourVn: number;
	sendMinuteVn: WeeklyReportSlotMinute;
} | null {
	const match = /^(\d{2}):(\d{2})$/.exec(raw.trim());
	if (!match?.[1] || !match[2]) return null;
	const hour = Number.parseInt(match[1], 10);
	const minute = Number.parseInt(match[2], 10);
	if (hour < 0 || hour > 23) return null;
	if (!(WEEKLY_REPORT_SLOT_MINUTES as readonly number[]).includes(minute)) {
		return null;
	}
	return {
		sendHourVn: hour,
		sendMinuteVn: minute as WeeklyReportSlotMinute,
	};
}

export function validateWeeklyReportEmailDraft(
	raw: string,
	opts: { enabled: boolean; fallbackEmail: string | null },
): { ok: true; normalized: string | null } | { ok: false; error: string } {
	if (hasUnsafeEmailControlChars(raw)) {
		return { ok: false, error: "Email chứa ký tự không hợp lệ." };
	}
	const normalized = raw.trim().toLowerCase();
	if (normalized.length === 0) {
		if (opts.enabled && !opts.fallbackEmail) {
			return {
				ok: false,
				error:
					"Cần nhập email nhận báo cáo trước khi bật gửi tự động mỗi Thứ 7.",
			};
		}
		return { ok: true, normalized: null };
	}
	if (
		normalized.length > 254 ||
		/\s/.test(normalized) ||
		!SIMPLE_EMAIL_RE.test(normalized)
	) {
		return { ok: false, error: "Địa chỉ email không hợp lệ." };
	}
	return { ok: true, normalized };
}

function getVietnamDateParts(iso: string): Record<string, string> | null {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return null;
	const parts = new Intl.DateTimeFormat("en-GB", {
		timeZone: "Asia/Ho_Chi_Minh",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	}).formatToParts(date);
	const map: Record<string, string> = {};
	for (const part of parts) {
		map[part.type] = part.value;
	}
	return map;
}

function formatDayMonthFromIso(isoDate: string): string {
	const parts = isoDate.split("-");
	if (parts.length !== 3) return isoDate;
	return `${parts[2]}/${parts[1]}`;
}

function formatDayMonthYearFromIso(isoDate: string): string {
	const parts = isoDate.split("-");
	if (parts.length !== 3) return isoDate;
	return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatWeeklyReportPeriod(
	window: Pick<WeeklyReportWindowDto, "weekStartISO" | "weekEndISO">,
): string {
	return `T2 ${formatDayMonthFromIso(window.weekStartISO)} – T7 ${formatDayMonthYearFromIso(window.weekEndISO)} · Giờ VN`;
}

export function formatShortPeriodRange(
	weekStartIso: string,
	weekEndIso: string,
): string {
	return `${formatDayMonthFromIso(weekStartIso)} – ${formatDayMonthYearFromIso(weekEndIso)}`;
}

export function formatPartialWeekCutoff(periodEndAtIso: string): string {
	const p = getVietnamDateParts(periodEndAtIso);
	if (!p) return "Tạm tính đến hiện tại (giờ VN)";
	return `Tạm tính đến ${p.hour}:${p.minute} ${p.day}/${p.month} (giờ VN)`;
}

export function formatVietnamDateTime(iso: string | null): string {
	if (!iso) return "—";
	const p = getVietnamDateParts(iso);
	if (!p) return "—";
	return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

export function formatNextSaturdayRunLabel(iso: string): string {
	const p = getVietnamDateParts(iso);
	if (!p) return "—";
	return `Thứ 7, ${p.day}/${p.month}/${p.year} lúc ${p.hour}:${p.minute} (giờ VN)`;
}

export function normalizeViSearch(value: string): string {
	return value
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.replace(/đ/g, "d")
		.replace(/Đ/g, "d")
		.toLowerCase()
		.trim();
}

export interface ActiveClassOption {
	classId: string;
	className: string;
}

export function extractActiveClassOptions(
	students: readonly WeeklyReportStudentItem[],
): ActiveClassOption[] {
	const map = new Map<string, string>();
	for (const st of students) {
		for (const cls of st.classes) {
			if (!map.has(cls.classId)) {
				map.set(cls.classId, cls.className);
			}
		}
	}
	return Array.from(map.entries())
		.map(([classId, className]) => ({ classId, className }))
		.sort((a, b) =>
			a.className.localeCompare(b.className, "vi", { sensitivity: "base" }),
		);
}

export function filterWeeklyReportStudents(
	students: readonly WeeklyReportStudentItem[],
	filter: Pick<WeeklyReportFilterState, "filter" | "classId" | "q">,
): WeeklyReportStudentItem[] {
	const normalizedQuery = normalizeViSearch(filter.q);
	const classId = filter.classId.trim();
	return students.filter((st) => {
		if (filter.filter === "attention" && st.group !== "attention") {
			return false;
		}
		if (classId && !st.classes.some((cls) => cls.classId === classId)) {
			return false;
		}
		if (
			normalizedQuery &&
			!normalizeViSearch(st.studentName).includes(normalizedQuery)
		) {
			return false;
		}
		return true;
	});
}

export function getStudentInitials(name: string): string {
	const words = name.trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return "HV";
	if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
	const secondLast = words[words.length - 2] ?? "";
	const last = words[words.length - 1] ?? "";
	return `${secondLast.charAt(0)}${last.charAt(0)}`.toUpperCase();
}

export function formatWeeklyReportRunError(
	lastError: string | null | undefined,
): { shortText: string; fullText: string } | null {
	const cleaned = (lastError ?? "").trim();
	if (!cleaned) return null;
	const shortText =
		cleaned.length > ERROR_CAUSE_MAX_LENGTH
			? `${cleaned.slice(0, ERROR_CAUSE_MAX_LENGTH)}…`
			: cleaned;
	return { shortText, fullText: cleaned };
}
