import {
	type MergePlan,
	oneTimeChanges,
	repeatableChanges,
	rowInserts,
} from "../org-merge/apply-changes";
import { MOVING_TABLES } from "../org-merge/row-selection";
import {
	compareSnapshots,
	type Difference,
	describeDifferences,
	EXPECTED,
	groupDifferences,
	HEADINGS,
	type SnapshotDiff,
} from "./snapshot-diff";
import type { Snapshot } from "./snapshot-format";

export const TRIAL_LABELS = ["before", "merged", "undone"] as const;
export type TrialLabel = (typeof TRIAL_LABELS)[number];
export interface TrialSnapshots {
	before: Snapshot;
	merged?: Snapshot | undefined;
	undone?: Snapshot | undefined;
}

/** Chỉ để hỏi mã nguồn của việc gộp xem nó ghi vào đâu; không câu lệnh nào được chạy. */
const ANY_MERGE: MergePlan = {
	batchId: "any",
	scope: {
		sourceOrgId: "source",
		targetOrgId: "target",
		studentPairs: [{ sourceStudentId: "own", targetStudentId: "kept" }],
	},
	teacherUserId: "teacher",
	teacherName: "",
	createdBy: null,
	now: new Date(0),
	bank: { targetPastAfter: "[]", added: [], targetAccounts: [], read: [] },
};

/**
 * Các cột mà việc gộp ghi vào và các bảng mà nó thêm dòng. Lấy từ chính mã gộp nên
 * không thể lệch với nó. Việc gộp không xóa dòng nào và không đổi mã dòng, nên không
 * có luật nào cho dòng bị mất.
 */
export function mergeWrites(): string[] {
	return [
		...new Set([
			...MOVING_TABLES.map((table) => `${table}.org_id`),
			...[...repeatableChanges(ANY_MERGE), ...oneTimeChanges(ANY_MERGE)].map(
				({ table, field }) => `${table}.${field}`,
			),
			...rowInserts(ANY_MERGE).map(({ table }) => `${table}+`),
		]),
	];
}

export interface TrialResult {
	passed: boolean;
	/** In ra log công khai: tổng số, và tên bảng, cột của phần chưa giải thích. */
	summary: string[];
	/** Có mã dòng; chỉ được ghi ra khi đã mã hóa. */
	report: string[];
}

interface Comparison {
	title: string;
	note: string;
	diff: SnapshotDiff;
	/** Lần gộp hoặc hoàn tác chưa đối chiếu xong, nên kết quả chưa có giá trị. */
	isUnfinished: boolean;
}

const TRIAL_HEADINGS = { ...HEADINGS, others: "Changed shared tables" };
const TOTAL_NAMES = {
	missing: "missing",
	new: "new",
	changed: "changed cells",
	others: "shared tables",
} as const;

/** Tổng theo loại, không nói bảng nào. */
const totalsOf = (differences: readonly Difference[]): string =>
	Object.entries(TOTAL_NAMES)
		.map(
			([kind, name]) =>
				`${differences.filter((found) => found.kind === kind).length} ${name}`,
		)
		.join(", ");

const hasPassed = ({ diff, isUnfinished }: Comparison): boolean =>
	diff.unexplained.length === 0 && !isUnfinished;

const headlineOf = (comparison: Comparison): string[] => [
	`${comparison.title}: ${hasPassed(comparison) ? "PASS" : "FAIL"}`,
	...(comparison.isUnfinished
		? [
				"  NOT FINISHED: a teacher was still locked when the later snapshot was taken. Call finish, then take that snapshot again.",
			]
		: []),
];

/** Khóa ghi chỉ mất khi bước đối chiếu đã đạt, hoặc khi mở khóa khẩn cấp. */
const isLocked = (snapshot: Snapshot): boolean =>
	(snapshot.tables.get("user_write_lock")?.rows.size ?? 0) > 0;

/**
 * Luật do người vận hành gõ không được che dòng bị mất: gõ thiếu dấu `+` là một bảng
 * mất sạch dữ liệu vẫn báo đạt.
 */
function keepMissing(diff: SnapshotDiff): SnapshotDiff {
	const isMissing = ({ kind }: Difference) => kind === "missing";
	return {
		expected: diff.expected,
		ignored: diff.ignored.filter((found) => !isMissing(found)),
		unexplained: [...diff.unexplained, ...diff.ignored.filter(isMissing)],
	};
}

const summarize = (comparison: Comparison): string[] => {
	const { note, diff } = comparison;
	return [
		...headlineOf(comparison),
		`  ${note}`,
		`  Expected: ${totalsOf(diff.expected)}`,
		`  Ignored on request: ${totalsOf(diff.ignored)}`,
		`  UNEXPLAINED: ${totalsOf(diff.unexplained)}`,
		...groupDifferences(diff.unexplained).map(
			({ kind, place, details }) =>
				`    ${TRIAL_HEADINGS[kind]}: ${place}: ${details.length}`,
		),
	];
};

const detail = (comparison: Comparison): string[] => {
	const { diff } = comparison;
	return [
		...headlineOf(comparison),
		...(
			[
				["UNEXPLAINED", diff.unexplained],
				["Ignored on request", diff.ignored],
				["Expected", diff.expected],
			] as const
		).flatMap(([name, differences]) => [
			`${name}: ${differences.length}`,
			...describeDifferences(
				differences,
				Number.POSITIVE_INFINITY,
				TRIAL_HEADINGS,
			),
		]),
	];
};

/** Nhầm mã lượt chạy thì có thể đang so một bản chụp cũ, và kết quả đạt là giả. */
function assertInOrder(snapshots: TrialSnapshots): void {
	const taken = TRIAL_LABELS.flatMap((label) => {
		const snapshot = snapshots[label];
		return snapshot ? [{ label, at: Date.parse(snapshot.takenAt) }] : [];
	});
	for (const [i, { label, at }] of taken.entries()) {
		const earlier = taken[i - 1];
		if (earlier && !(at > earlier.at)) {
			throw new Error(
				`The "${label}" snapshot was not taken after the "${earlier.label}" snapshot.`,
			);
		}
	}
}

export function compareTrial(
	snapshots: TrialSnapshots,
	ignore: readonly string[] = [],
): TrialResult {
	const { before, merged, undone } = snapshots;
	if (!merged && !undone) {
		throw new Error('Comparing needs a "merged" or an "undone" snapshot.');
	}
	assertInOrder(snapshots);
	const comparisons: Comparison[] = [];
	if (undone) {
		const diff = keepMissing(compareSnapshots(before, undone, ignore));
		// Sổ ghi chỉ có dòng khi dữ liệu đã thật sự chuyển; lô thì xem trước cũng tạo.
		const hasMerge = diff.expected.some(
			({ table }) => table === "org_merge_ledger",
		);
		comparisons.push({
			title: "Before the merge -> after taking it back",
			note: hasMerge
				? "This is the acceptance check of the trial."
				: "WARNING: no merge was recorded between these two snapshots.",
			diff,
			isUnfinished: isLocked(undone),
		});
	}
	if (merged) {
		comparisons.push({
			title: "Before the merge -> after the merge",
			note: "Checks only that no row is gone and that nothing changed where a merge never writes. Whether the merge itself is right is decided by its finish step on the server.",
			diff: keepMissing(
				compareSnapshots(before, merged, ignore, [
					...EXPECTED,
					...mergeWrites(),
				]),
			),
			isUnfinished: isLocked(merged),
		});
	}
	const times = TRIAL_LABELS.flatMap((label) => {
		const snapshot = snapshots[label];
		return snapshot ? [`${label}: ${snapshot.takenAt}`] : [];
	});
	return {
		passed: comparisons.every(hasPassed),
		summary: [...times, ...comparisons.flatMap(summarize)],
		report: [
			...times,
			`Ignore rules: ${ignore.join(" ") || "none"}`,
			...comparisons.flatMap(detail),
		],
	};
}
