import type {
	OrgMergeAcceptedChange,
	OrgMergeDifference,
} from "@teacher-os/api/org-merge-contracts";
import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../app";
import type { Stage } from "./integrity";
import { readNote } from "./merge-batch";

/** Một chỗ lệch trước khi biết super admin có được xác nhận nó hay không. */
export interface FoundDifference
	extends Pick<OrgMergeDifference, "check" | "rows" | "direction"> {
	/**
	 * Câu truy vấn trả về cột `id` của đúng những dòng gây ra chỗ lệch. Chỉ có ở loại
	 * dữ liệu mà người dùng tự đổi được trong ứng dụng.
	 */
	rowsBehind?: SQL;
	/** Lúc này họ có thể đã đổi, nên xác nhận được. Chỉ dùng cùng `rowsBehind`. */
	acceptable?: boolean;
	/**
	 * Nhãn của vài dòng trong `rowsBehind`. Chỉ được đọc đúng các dòng đó theo khóa
	 * chính, nên không phụ thuộc số dòng của trung tâm.
	 */
	examplesOf?(db: Db, rowIds: readonly string[]): Promise<string[]>;
	/** `rowsBehind` là các dòng còn lại, vì không biết từng dòng đã mất; xem `isRepaired`. */
	listsWhatIsLeft?: boolean;
}

/** Một chỗ lệch không xác nhận được, lưu trong lô cho màn hình. */
const refusedSchema = z.object({ check: z.string(), rows: z.number() });
type RefusedDifference = z.infer<typeof refusedSchema>;

/**
 * Chỗ lệch đã có từ trước khi giáo viên được mở khóa, nên không phải việc của họ.
 * `ids` là các dòng mà `rowsBehind` trả về lúc đó; vắng mặt khi nhiều quá để giữ.
 */
const heldSchema = refusedSchema.extend({
	ids: z.array(z.string()).optional(),
});
export type HeldDifference = z.infer<typeof heldSchema>;

const byStage = <T extends z.ZodType>(schema: T) =>
	z
		.object({
			merge: z.array(schema).optional(),
			split: z.array(schema).optional(),
		})
		.optional();
const notesSchema = z.object({
	refused: byStage(refusedSchema),
	held: byStage(heldSchema),
});

/** Đủ để màn hình cho biết có gì hỏng; mỗi phép kiểm có nhiều nhất một mục. */
const REFUSED_MAX = 100;
/** Tổng số mã giữ trong một lô, khoảng 200 KB; một ô của D1 chứa được 2 MB. */
export const HELD_IDS_MAX = 5_000;

const PAGE = 5_000;
const EXAMPLES = 5;
const EXAMPLE_LENGTH = 120;

async function sha256(text: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(text),
	);
	return Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
}

interface RowsBehind {
	/** Dấu của danh sách: thêm, bớt hay thay một dòng thì dấu khác đi. */
	seen: string;
	/** Vài dòng đầu để làm ví dụ. */
	first: string[];
	/** `undefined` khi nhiều hơn mức giữ được. */
	ids?: string[];
	total: number;
	/** Bao nhiêu dòng có trong `known`. */
	known: number;
}

async function readRowsBehind(
	db: Db,
	rowsBehind: SQL,
	known: ReadonlySet<string>,
): Promise<RowsBehind> {
	const found: RowsBehind = {
		seen: "",
		first: [],
		ids: [],
		total: 0,
		known: 0,
	};
	let last = "";
	for (;;) {
		const page = await db
			.select({ id: sql<string>`behind.id` })
			.from(sql`(${rowsBehind}) behind`)
			.where(sql`behind.id > ${last}`)
			.orderBy(sql`behind.id`)
			.limit(PAGE);
		const ids = page.map(({ id }) => id);
		if (found.total === 0) found.first = ids.slice(0, EXAMPLES);
		found.total += ids.length;
		found.known += ids.filter((id) => known.has(id)).length;
		if (found.total > HELD_IDS_MAX) found.ids = undefined;
		else found.ids?.push(...ids);
		found.seen = await sha256(found.seen + JSON.stringify(ids));
		const end = page.at(-1);
		if (!end || page.length < PAGE) return found;
		last = end.id;
	}
}

/**
 * Mọi dòng lệch từ trước khi mở khóa đã được sửa, nên phần còn lại là của giáo viên.
 *
 * Danh sách dòng mất có thể gồm cả dòng mà trung tâm đã xóa từ trước khi hoàn tác, vốn
 * không trở lại và không tính là lệch. Vì vậy đếm số dòng đã trở lại rồi so với mức lệch,
 * không đòi cả danh sách phải trở lại. Khi chỉ có danh sách dòng còn lại thì dòng mới
 * thêm được tính là dòng đã trả, đúng như chính phép đếm của các bảng đó.
 */
function isRepaired(
	held: HeldDifference,
	{ rows, listsWhatIsLeft }: FoundDifference,
	{ total, known }: RowsBehind,
): boolean {
	if (!held.ids) return rows < held.rows;
	const returned = listsWhatIsLeft ? total - known : held.ids.length - known;
	return returned >= held.rows;
}

async function readExamples(
	db: Db,
	{ examplesOf }: FoundDifference,
	rowIds: readonly string[],
): Promise<{ examples?: string[] }> {
	if (!examplesOf || rowIds.length === 0) return {};
	const examples = (await examplesOf(db, rowIds))
		.map((label) => label.trim().slice(0, EXAMPLE_LENGTH))
		.filter((label) => label !== "");
	return examples.length > 0 ? { examples } : {};
}

export interface Settlement {
	/** Không còn chỗ lệch nào, hoặc mọi chỗ đều được xác nhận trong yêu cầu này. */
	clean: boolean;
	/** Mọi chỗ lệch đang có, kể cả chỗ đã được xác nhận. */
	differences: OrgMergeDifference[];
	/** Những xác nhận đã dùng tới; lưu lại khi bước này kết thúc. */
	confirmed: OrgMergeAcceptedChange[];
	/** Những chỗ không xác nhận được; lưu lại khi đối chiếu bị từ chối. */
	refused: RefusedDifference[];
	/** Điều phải nhớ qua lần mở khóa; `null` khi phải giữ nguyên điều đã nhớ. */
	held: HeldDifference[] | null;
}

/** Danh sách ngắn được giữ trước, để càng nhiều chỗ lệch có danh sách càng tốt. */
function withinBudget(held: readonly HeldDifference[]): HeldDifference[] {
	let left = HELD_IDS_MAX;
	return held
		.toSorted((a, b) => (a.ids?.length ?? 0) - (b.ids?.length ?? 0))
		.map(({ ids, ...one }) => {
			if (!ids || ids.length > left) return one;
			left -= ids.length;
			return { ...one, ids };
		});
}

/**
 * Một xác nhận chỉ có giá trị cho đúng chỗ lệch đã đọc: cùng phép kiểm, cùng số dòng
 * và cùng các dòng đó. Xác nhận cho chỗ lệch không còn nữa thì bỏ qua.
 *
 * `inUse`: giáo viên hoặc trung tâm đang làm việc với dữ liệu này. Chỉ lần đối chiếu
 * trước đó mới biết chắc điều gì không phải do họ, nên `held` không đổi từ lúc ấy.
 */
export async function settle(
	db: Db,
	found: readonly FoundDifference[],
	accepted: readonly OrgMergeAcceptedChange[],
	{ inUse, held }: { inUse: boolean; held: readonly HeldDifference[] },
): Promise<Settlement> {
	const differences: OrgMergeDifference[] = [];
	const confirmed: OrgMergeAcceptedChange[] = [];
	const refused: RefusedDifference[] = [];
	const toHold: HeldDifference[] = [];
	for (const one of found) {
		const { rowsBehind, acceptable, check, rows, direction } = one;
		if (!rowsBehind) {
			differences.push({ check, rows, direction });
			refused.push({ check, rows });
			continue;
		}
		const before = inUse ? held.find((old) => old.check === check) : undefined;
		const behind = await readRowsBehind(db, rowsBehind, new Set(before?.ids));
		const isOlder = before !== undefined && !isRepaired(before, one, behind);
		if (!acceptable || isOlder) {
			differences.push({
				check,
				rows,
				direction,
				...(isOlder ? { refusedBefore: before.rows } : {}),
			});
			refused.push({ check, rows });
			toHold.push({ check, rows, ids: behind.ids });
			continue;
		}
		const { seen, first } = behind;
		differences.push({
			check,
			rows,
			direction,
			acceptable: true,
			seen,
			...(await readExamples(db, one, first)),
		});
		const isSame = (other: OrgMergeAcceptedChange) =>
			other.check === check && other.rows === rows && other.seen === seen;
		if (accepted.some(isSame)) confirmed.push({ check, rows, seen });
	}
	return {
		clean: confirmed.length === differences.length,
		differences,
		confirmed,
		refused,
		held: inUse ? null : withinBudget(toHold),
	};
}

/**
 * Những chỗ không xác nhận được của lần đối chiếu gần nhất trong giai đoạn này; `null`
 * khi chưa đối chiếu lần nào.
 */
export const refusedIn = (
	countsJson: string,
	stage: Stage,
): RefusedDifference[] | null =>
	readNote(notesSchema, countsJson)?.refused?.[stage] ?? null;

export const heldIn = (countsJson: string, stage: Stage): HeldDifference[] =>
	readNote(notesSchema, countsJson)?.held?.[stage] ?? [];

export function refusedInto(
	stage: Stage,
	{ refused, held }: Pick<Settlement, "refused" | "held">,
) {
	const notes = {
		refused: { [stage]: refused.slice(0, REFUSED_MAX) },
		...(held ? { held: { [stage]: held } } : {}),
	};
	return {
		countsJson: sql`json_patch(counts_json, ${JSON.stringify(notes)})`,
	};
}

/** Giữ lại trong lô những gì đã được xác nhận, riêng cho lúc gộp và lúc hoàn tác. */
export const confirmedInto = (
	stage: Stage,
	confirmed: readonly OrgMergeAcceptedChange[],
) =>
	confirmed.length === 0
		? {}
		: {
				countsJson: sql`json_patch(counts_json, ${JSON.stringify({ accepted: { [stage]: confirmed } })})`,
			};
