import type {
	VocabProgressOverviewStudent,
	VocabStudentProgressActivityDay,
	VocabStudentProgressDeck,
} from "@teacher-os/api/contracts";
import { roundHalfAwayFromZero } from "@teacher-os/api/srs/scheduler";
import {
	daysBetweenInclusiveISO,
	vietnamDateKeyOf,
} from "@teacher-os/api/vietnam-date";
import {
	normalizeViSearch,
	stripUnsafeSearchChars,
} from "@/components/assignments/assignment-bank-helpers";

export type VocabTab = "decks" | "progress";
export type VocabProgressMode = "class" | "student";
export type VocabProgressRange = 7 | 30;
export type VocabProgressFilter = "all" | "attention" | "danger" | "idle";
export type VocabProgressSortKey =
	| "name"
	| "status"
	| "mastery"
	| "act"
	| "due"
	| "acc"
	| "last";
export type VocabProgressSortDir = "asc" | "desc";
export type VocabProgressStatus = "ok" | "warn" | "danger" | "idle";

export const UNASSIGNED_CLASS_SCOPE = "unassigned";

export interface VocabSearchParams {
	tab?: VocabTab;
	classId?: string;
	mode?: VocabProgressMode;
	range?: VocabProgressRange;
	studentId?: string;
	filter?: VocabProgressFilter;
	q?: string;
	sort?: VocabProgressSortKey;
	dir?: VocabProgressSortDir;
}

const VALID_MODES = new Set<string>(["class", "student"]);
const VALID_FILTERS = new Set<string>(["all", "attention", "danger", "idle"]);
const VALID_SORT_KEYS = new Set<string>([
	"name",
	"status",
	"mastery",
	"act",
	"due",
	"acc",
	"last",
]);
const VALID_SORT_DIRS = new Set<string>(["asc", "desc"]);
const MAX_SEARCH_LENGTH = 200;

function readNonEmptyParam(value: unknown, maxLen = 128): string | undefined {
	if (typeof value !== "string") return undefined;
	const cleaned = stripUnsafeSearchChars(value).trim();
	if (!cleaned || cleaned.length > maxLen) return undefined;
	return cleaned;
}

export function validateVocabSearch(
	input: Record<string, unknown> = {},
): VocabSearchParams {
	const tab = input.tab === "progress" ? "progress" : undefined;
	const classId = readNonEmptyParam(input.classId);
	const mode =
		typeof input.mode === "string" && VALID_MODES.has(input.mode)
			? (input.mode as VocabProgressMode)
			: undefined;
	const rawRange =
		typeof input.range === "number"
			? input.range
			: typeof input.range === "string"
				? Number(input.range)
				: Number.NaN;
	const range = rawRange === 30 ? 30 : rawRange === 7 ? 7 : undefined;
	const studentId = readNonEmptyParam(input.studentId);
	const filter =
		typeof input.filter === "string" && VALID_FILTERS.has(input.filter)
			? (input.filter as VocabProgressFilter)
			: undefined;
	const q = readNonEmptyParam(input.q, MAX_SEARCH_LENGTH);
	const sort =
		typeof input.sort === "string" && VALID_SORT_KEYS.has(input.sort)
			? (input.sort as VocabProgressSortKey)
			: undefined;
	const dir =
		typeof input.dir === "string" && VALID_SORT_DIRS.has(input.dir)
			? (input.dir as VocabProgressSortDir)
			: undefined;

	return {
		...(tab ? { tab } : {}),
		...(classId ? { classId } : {}),
		...(mode ? { mode } : {}),
		...(range ? { range } : {}),
		...(studentId ? { studentId } : {}),
		...(filter ? { filter } : {}),
		...(q ? { q } : {}),
		...(sort ? { sort } : {}),
		...(dir ? { dir } : {}),
	};
}

export function buildVocabSearchParams(
	next: VocabSearchParams,
): VocabSearchParams {
	if (next.tab !== "progress") {
		return {};
	}
	const out: VocabSearchParams = { tab: "progress" };
	if (next.classId) out.classId = next.classId;
	if (next.mode && next.mode !== "class") out.mode = next.mode;
	if (next.range && next.range !== 7) out.range = next.range;
	if (next.studentId) out.studentId = next.studentId;
	if (next.filter && next.filter !== "all") out.filter = next.filter;
	const q = next.q
		? stripUnsafeSearchChars(next.q).trim().slice(0, MAX_SEARCH_LENGTH)
		: "";
	if (q) out.q = q;
	if (next.sort && next.sort !== "status") out.sort = next.sort;
	if (next.dir && next.dir !== "asc") out.dir = next.dir;
	return out;
}

export function daysSinceVN(
	iso: string | null,
	todayISO: string,
): number | null {
	if (!iso) return null;
	const dt = new Date(iso);
	if (Number.isNaN(dt.getTime())) return null;
	const dateISO = vietnamDateKeyOf(dt);
	const diff = daysBetweenInclusiveISO(dateISO, todayISO) - 1;
	return diff < 0 ? 0 : diff;
}

export const PROGRESS_STATUS_META: Record<
	VocabProgressStatus,
	{ label: string; rank: number }
> = {
	ok: { label: "Đều đặn", rank: 3 },
	warn: { label: "Chậm lại", rank: 1 },
	danger: { label: "Ngừng học", rank: 0 },
	idle: { label: "Chưa bắt đầu", rank: 2 },
};

export const MASTERY_LEVELS = [
	{ key: "new", label: "Chưa học" },
	{ key: "1", label: "Cấp 1" },
	{ key: "2", label: "Cấp 2" },
	{ key: "3", label: "Cấp 3" },
	{ key: "4", label: "Cấp 4" },
	{ key: "5", label: "Cấp 5" },
] as const;

export interface ComputedStudentMetrics {
	act: VocabStudentProgressActivityDay[];
	act7: VocabStudentProgressActivityDay[];
	sessions: number;
	sessions7d: number;
	correct: number;
	acc: number | null;
	total: number;
	levels: [number, number, number, number, number];
	stateNew: number;
	learning: number;
	strong: number;
	due: number;
	activeDays: number;
	since: number | null;
	streak: number;
	status: VocabProgressStatus;
	reasons: string[];
}

export interface StudentProgressRow {
	student: VocabProgressOverviewStudent;
	metrics: ComputedStudentMetrics;
}

export function computeStudentMetrics(
	st: VocabProgressOverviewStudent,
	range: VocabProgressRange,
	todayISO: string,
): ComputedStudentMetrics {
	const act = st.activity30Days.slice(-range);
	const act7 = st.activity30Days.slice(-7);
	let sessions = 0;
	let correct = 0;
	let activeDays = 0;
	for (const d of act) {
		sessions += d.sessions;
		correct += d.correct;
		if (d.sessions > 0) activeDays += 1;
	}
	let sessions7d = 0;
	for (const d of act7) {
		sessions7d += d.sessions;
	}

	let total = 0;
	let stateNew = 0;
	let learning = 0;
	let due = 0;
	const levels: [number, number, number, number, number] = [0, 0, 0, 0, 0];
	for (const d of st.decks) {
		total += d.total;
		stateNew += d.stateNew;
		learning += d.stateReview;
		due += d.dueToday;
		for (let i = 0; i < 5; i += 1) {
			levels[i] = (levels[i] ?? 0) + (d.byLevel[i] ?? 0);
		}
	}

	const strong = levels[3] + levels[4];
	const since = daysSinceVN(st.lastActivityAt, todayISO);
	const acc = sessions > 0 ? correct / sessions : null;

	let status: VocabProgressStatus;
	const reasons: string[] = [];

	if (st.decks.length === 0 || since === null) {
		status = "idle";
		reasons.push(
			st.decks.length === 0 ? "Chưa được giao bộ từ nào" : "Chưa bắt đầu học",
		);
	} else if (since >= 5) {
		status = "danger";
		reasons.push(`Không học ${since} ngày`);
		if (due > 0) reasons.push(`${due} từ chờ ôn`);
	} else {
		if (due > 20) reasons.push(`${due} từ tồn đọng`);
		if (acc !== null && acc < 0.6) {
			reasons.push(`Đúng ${roundHalfAwayFromZero(acc * 100)}%`);
		}
		if (activeDays <= Math.ceil(range * 0.3)) {
			reasons.push(`Chỉ học ${activeDays}/${range} ngày`);
		}
		status = reasons.length > 0 ? "warn" : "ok";
	}

	return {
		act,
		act7,
		sessions,
		sessions7d,
		correct,
		acc,
		total,
		levels,
		stateNew,
		learning,
		strong,
		due,
		activeDays,
		since,
		streak: st.streak,
		status,
		reasons,
	};
}

export interface ComputedClassSummary {
	totalStudents: number;
	activeCount: number;
	due: number;
	backlogStudents: number;
	sessions: number;
	correct: number;
	acc: number | null;
	totalWords: number;
	levels: [number, number, number, number, number];
	stateNew: number;
	strong: number;
	strongPct: number | null;
	series: VocabStudentProgressActivityDay[];
	attention: StudentProgressRow[];
}

export function computeClassSummary(
	rows: readonly StudentProgressRow[],
	range: VocabProgressRange,
): ComputedClassSummary {
	let activeCount = 0;
	let due = 0;
	let backlogStudents = 0;
	let sessions = 0;
	let correct = 0;
	let totalWords = 0;
	let stateNew = 0;
	const levels: [number, number, number, number, number] = [0, 0, 0, 0, 0];

	const seriesTemplate = rows[0]?.metrics.act ?? [];
	const series: VocabStudentProgressActivityDay[] = seriesTemplate.map((d) => ({
		dateISO: d.dateISO,
		sessions: 0,
		correct: 0,
	}));

	for (const row of rows) {
		const { student, metrics } = row;
		if (
			student.decks.length > 0 &&
			metrics.since !== null &&
			metrics.since < 5
		) {
			activeCount += 1;
		}
		due += metrics.due;
		if (metrics.due > 20) backlogStudents += 1;
		sessions += metrics.sessions;
		correct += metrics.correct;
		if (student.decks.length > 0) {
			totalWords += metrics.total;
		}
		stateNew += metrics.stateNew;
		for (let i = 0; i < 5; i += 1) {
			levels[i] = (levels[i] ?? 0) + (metrics.levels[i] ?? 0);
		}
		for (let i = 0; i < series.length; i += 1) {
			const day = metrics.act[i];
			const target = series[i];
			if (day && target) {
				target.sessions += day.sessions;
				target.correct += day.correct;
			}
		}
	}

	const strong = levels[3] + levels[4];
	const acc = sessions > 0 ? correct / sessions : null;
	const strongPct = totalWords > 0 ? strong / totalWords : null;

	const attention = rows
		.filter((r) => r.metrics.status === "danger" || r.metrics.status === "warn")
		.sort(
			(a, b) =>
				PROGRESS_STATUS_META[a.metrics.status].rank -
					PROGRESS_STATUS_META[b.metrics.status].rank ||
				b.metrics.due - a.metrics.due ||
				a.student.name.localeCompare(b.student.name, "vi"),
		);

	// Keep series length aligned to `range` when rows is empty
	if (series.length === 0 && range > 0) {
		return {
			totalStudents: rows.length,
			activeCount,
			due,
			backlogStudents,
			sessions,
			correct,
			acc,
			totalWords,
			levels,
			stateNew,
			strong,
			strongPct,
			series: [],
			attention,
		};
	}

	return {
		totalStudents: rows.length,
		activeCount,
		due,
		backlogStudents,
		sessions,
		correct,
		acc,
		totalWords,
		levels,
		stateNew,
		strong,
		strongPct,
		series,
		attention,
	};
}

export function filterAndSortStudentRows(
	rows: readonly StudentProgressRow[],
	filter: VocabProgressFilter,
	query: string,
	sort: { key: VocabProgressSortKey; dir: VocabProgressSortDir },
): StudentProgressRow[] {
	const q = normalizeViSearch(query.trim());
	const filtered = rows.filter((r) => {
		if (
			filter === "attention" &&
			r.metrics.status !== "warn" &&
			r.metrics.status !== "danger"
		) {
			return false;
		}
		if (filter === "danger" && r.metrics.status !== "danger") return false;
		if (filter === "idle" && r.metrics.status !== "idle") return false;
		if (q && !normalizeViSearch(r.student.name).includes(q)) return false;
		return true;
	});

	const sortValue = (r: StudentProgressRow): string | number => {
		switch (sort.key) {
			case "name":
				return r.student.name;
			case "status":
				return PROGRESS_STATUS_META[r.metrics.status].rank;
			case "mastery":
				return r.metrics.total > 0 ? r.metrics.strong / r.metrics.total : -1;
			case "act":
				// Sparkline luôn hiển thị 7 ngày gần nhất nên sắp xếp theo lượt ôn 7 ngày
				return r.metrics.sessions7d;
			case "due":
				return r.metrics.due;
			case "acc":
				return r.metrics.acc ?? -1;
			case "last":
				return r.metrics.since ?? 9999;
		}
	};

	return [...filtered].sort((a, b) => {
		const va = sortValue(a);
		const vb = sortValue(b);
		const cmp =
			typeof va === "string" && typeof vb === "string"
				? va.localeCompare(vb, "vi")
				: Number(va) - Number(vb);
		const primary = sort.dir === "asc" ? cmp : -cmp;
		if (primary !== 0) return primary;
		const dueTie = b.metrics.due - a.metrics.due;
		if (dueTie !== 0) return dueTie;
		return a.student.name.localeCompare(b.student.name, "vi");
	});
}

export function resolveDefaultScopeId(
	classes: ReadonlyArray<{ id: string; status: string; studentIds: string[] }>,
	unassignedCount: number,
): string {
	const activeWithStudents = classes.find(
		(c) => c.status === "active" && c.studentIds.length > 0,
	);
	if (activeWithStudents) return activeWithStudents.id;

	const anyWithStudents = classes.find((c) => c.studentIds.length > 0);
	if (anyWithStudents) return anyWithStudents.id;

	if (unassignedCount > 0) return UNASSIGNED_CLASS_SCOPE;
	return classes[0]?.id ?? "";
}

export function formatPct(x: number | null): string {
	if (x === null || !Number.isFinite(x)) return "—";
	return `${roundHalfAwayFromZero(x * 100)}%`;
}

export function formatRelativeDayVN(since: number | null): string {
	if (since === null) return "Chưa học";
	if (since === 0) return "Hôm nay";
	if (since === 1) return "Hôm qua";
	return `${since} ngày trước`;
}

export function formatDayMonth(dateISO: string): string {
	const parts = dateISO.slice(0, 10).split("-");
	if (parts.length !== 3) return dateISO;
	return `${parts[2]}/${parts[1]}`;
}

export function formatDeckSourceLabel(
	deck: VocabStudentProgressDeck,
	classNameById: ReadonlyMap<string, string>,
): string {
	if (deck.source === "class") {
		const resolved =
			deck.className ||
			(deck.classId ? classNameById.get(deck.classId) : undefined);
		return resolved ? `Lớp ${resolved}` : "Lớp học";
	}
	if (deck.source === "library") {
		return deck.className ? `Khóa ${deck.className}` : "Thư viện";
	}
	return "Gợi ý";
}
