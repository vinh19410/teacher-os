import { CELL_LENGTH, type Snapshot } from "./snapshot-format";

/**
 * Một chỗ khác được phép có. Viết `bảng`, `bảng.cột`, `bảng#đầu-mã-dòng`, `bảng+` (chỉ
 * dòng mới) hoặc `bảng@others` (dữ liệu ngoài nơi thử); `*` thay cho mọi bảng.
 */
export interface IgnoreRule {
	table: string;
	column?: string;
	idPrefix?: string;
	onlyNew?: boolean;
	others?: boolean;
}

/** Những gì chính việc gộp ghi lại, hoặc để lại có chủ ý sau khi hoàn tác. */
export const EXPECTED: readonly string[] = [
	"org_merge_batch",
	"org_merge_ledger",
	"user_write_lock",
	"session",
	"session@others",
	"verification@others",
	// Hai bút toán chuyển số dư ví sang và hai bút toán chuyển về.
	"credit_usage_log#org_merge:",
	// Mã kết nối bị thu hồi khi gộp thì không mở lại.
	"mcp_token.revoked_at",
];

export function parseIgnore(text: string): IgnoreRule {
	const match = /^(\*|\w+)(?:\.(\w+)|#(.+)|(\+)|(@others))?$/.exec(text.trim());
	const table = match?.[1];
	if (!table) {
		throw new Error(
			`Cannot read the ignore rule "${text}". Use table, table.column, table#id-prefix, table+ or table@others.`,
		);
	}
	return {
		table,
		column: match[2],
		idPrefix: match[3],
		onlyNew: match[4] !== undefined,
		others: match[5] !== undefined,
	};
}

export type Difference =
	| { kind: "missing" | "new"; table: string; id: string }
	| { kind: "changed"; table: string; id: string; column: string }
	| { kind: "others"; table: string; before: number; after: number };

export interface SnapshotDiff {
	expected: Difference[];
	ignored: Difference[];
	unexplained: Difference[];
}

function allows(rule: IgnoreRule, difference: Difference): boolean {
	if (rule.table !== "*" && rule.table !== difference.table) return false;
	if (difference.kind === "others") return rule.others === true;
	if (rule.others) return false;
	if (rule.onlyNew) return difference.kind === "new";
	if (rule.idPrefix !== undefined) {
		return difference.id.startsWith(rule.idPrefix);
	}
	if (rule.column !== undefined) {
		return difference.kind === "changed" && difference.column === rule.column;
	}
	return true;
}

/** Hai bản chụp phải cùng khóa, cùng nơi thử và cùng cấu trúc bảng thì mới so được. */
function assertComparable(before: Snapshot, after: Snapshot): void {
	if (before.keyCheck !== after.keyCheck) {
		throw new Error("The snapshots were taken with different passwords.");
	}
	if (before.scopeCheck !== after.scopeCheck) {
		throw new Error(
			"The snapshots cover different test organizations or databases.",
		);
	}
	const shape = (snapshot: Snapshot) =>
		[...snapshot.tables.values()]
			.map(({ name, columns }) => `${name}(${columns.join()})`)
			.sort()
			.join();
	if (shape(before) !== shape(after)) {
		throw new Error("The tables or columns changed between the snapshots.");
	}
}

function differencesOf(before: Snapshot, after: Snapshot): Difference[] {
	const found: Difference[] = [];
	for (const [table, old] of before.tables) {
		const now = after.tables.get(table);
		if (!now) continue;
		for (const [id, cells] of old.rows) {
			const next = now.rows.get(id);
			if (next === undefined) {
				found.push({ kind: "missing", table, id });
				continue;
			}
			if (next === cells) continue;
			for (const [i, column] of old.columns.entries()) {
				const at = i * CELL_LENGTH;
				if (
					cells.slice(at, at + CELL_LENGTH) !== next.slice(at, at + CELL_LENGTH)
				) {
					found.push({ kind: "changed", table, id, column });
				}
			}
		}
		for (const id of now.rows.keys()) {
			if (!old.rows.has(id)) found.push({ kind: "new", table, id });
		}
		if (
			old.others.rows !== now.others.rows ||
			old.others.digest !== now.others.digest
		) {
			found.push({
				kind: "others",
				table,
				before: old.others.rows,
				after: now.others.rows,
			});
		}
	}
	return found;
}

export function compareSnapshots(
	before: Snapshot,
	after: Snapshot,
	ignore: readonly string[] = [],
	expected: readonly string[] = EXPECTED,
): SnapshotDiff {
	assertComparable(before, after);
	const expectedRules = expected.map(parseIgnore);
	const ignoreRules = ignore.map(parseIgnore);
	const result: SnapshotDiff = { expected: [], ignored: [], unexplained: [] };
	for (const difference of differencesOf(before, after)) {
		const allowed = (rules: readonly IgnoreRule[]) =>
			rules.some((rule) => allows(rule, difference));
		if (allowed(expectedRules)) result.expected.push(difference);
		else if (allowed(ignoreRules)) result.ignored.push(difference);
		else result.unexplained.push(difference);
	}
	return result;
}

export const HEADINGS = {
	missing: "Missing rows",
	new: "New rows",
	changed: "Changed columns",
	others: "Changed outside the test organizations",
} as const;
const KINDS = ["missing", "new", "changed", "others"] as const;

export interface DifferencePlace {
	kind: Difference["kind"];
	/** `bảng`, hoặc `bảng.cột` khi một ô đã đổi. */
	place: string;
	/** Mã dòng, hoặc số dòng trước và sau của phần chỉ có mã băm chung. */
	details: string[];
}

/** Gom khác biệt theo loại, rồi theo bảng hoặc cột. */
export function groupDifferences(
	differences: readonly Difference[],
): DifferencePlace[] {
	return KINDS.flatMap((kind) => {
		const places = new Map<string, string[]>();
		for (const difference of differences) {
			if (difference.kind !== kind) continue;
			const place =
				difference.kind === "changed"
					? `${difference.table}.${difference.column}`
					: difference.table;
			const details = places.get(place) ?? [];
			details.push(
				difference.kind === "others"
					? `${difference.before} rows before, ${difference.after} after`
					: difference.id,
			);
			places.set(place, details);
		}
		return [...places]
			.sort()
			.map(([place, details]) => ({ kind, place, details }));
	});
}

/** Số lượng theo từng bảng và cột, kèm vài mã dòng đầu. */
export function describeDifferences(
	differences: readonly Difference[],
	shownIds: number,
	headings: Readonly<Record<Difference["kind"], string>> = HEADINGS,
): string[] {
	const places = groupDifferences(differences);
	return KINDS.flatMap((kind) => {
		const lines = places
			.filter((found) => found.kind === kind)
			.map(({ place, details }) => {
				const more = details.length > shownIds ? ", ..." : "";
				return `    ${place}: ${details.length} (${details.slice(0, shownIds).join(", ")}${more})`;
			});
		return lines.length > 0 ? [`  ${headings[kind]}:`, ...lines] : [];
	});
}
