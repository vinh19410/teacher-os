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
}

/** Một chỗ lệch không xác nhận được, lưu trong lô; `seen` như trong hợp đồng API. */
const refusedSchema = z.object({
	check: z.string(),
	rows: z.number(),
	seen: z.string().optional(),
});
type RefusedDifference = z.infer<typeof refusedSchema>;
const refusedByStageSchema = z.object({
	refused: z
		.object({
			merge: z.array(refusedSchema).optional(),
			split: z.array(refusedSchema).optional(),
		})
		.optional(),
});

/** Đủ để màn hình cho biết có gì hỏng; mỗi phép kiểm có nhiều nhất một mục. */
const REFUSED_MAX = 100;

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

/**
 * Dấu của một danh sách dòng: thêm, bớt hay thay một dòng thì dấu khác đi. Kèm vài
 * dòng đầu để làm ví dụ.
 */
async function fingerprint(
	db: Db,
	rowsBehind: SQL,
): Promise<{ seen: string; first: string[] }> {
	let seen = "";
	let last = "";
	let first: string[] | undefined;
	for (;;) {
		const page = await db
			.select({ id: sql<string>`behind.id` })
			.from(sql`(${rowsBehind}) behind`)
			.where(sql`behind.id > ${last}`)
			.orderBy(sql`behind.id`)
			.limit(PAGE);
		const ids = page.map(({ id }) => id);
		first ??= ids.slice(0, EXAMPLES);
		seen = await sha256(seen + JSON.stringify(ids));
		const end = page.at(-1);
		if (!end || page.length < PAGE) return { seen, first };
		last = end.id;
	}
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
}

/**
 * Một xác nhận chỉ có giá trị cho đúng chỗ lệch đã đọc: cùng phép kiểm, cùng số dòng
 * và cùng các dòng đó. Xác nhận cho chỗ lệch không còn nữa thì bỏ qua.
 *
 * `refusedBefore`: chỗ lệch mà lần đối chiếu trước không cho xác nhận. Vẫn đúng như cũ
 * thì vẫn là hỏng, dù từ đó giáo viên đã được mở khóa: họ không gây ra nó.
 */
export async function settle(
	db: Db,
	found: readonly FoundDifference[],
	accepted: readonly OrgMergeAcceptedChange[],
	refusedBefore: readonly RefusedDifference[] = [],
): Promise<Settlement> {
	const differences: OrgMergeDifference[] = [];
	const confirmed: OrgMergeAcceptedChange[] = [];
	const refused: RefusedDifference[] = [];
	for (const one of found) {
		const { rowsBehind, acceptable, check, rows, direction } = one;
		if (!rowsBehind) {
			differences.push({ check, rows, direction });
			refused.push({ check, rows });
			continue;
		}
		const { seen, first } = await fingerprint(db, rowsBehind);
		const isSame = (other: RefusedDifference) =>
			other.check === check && other.rows === rows && other.seen === seen;
		if (!acceptable || refusedBefore.some(isSame)) {
			differences.push({ check, rows, direction });
			refused.push({ check, rows, seen });
			continue;
		}
		differences.push({
			check,
			rows,
			direction,
			acceptable: true,
			seen,
			...(await readExamples(db, one, first)),
		});
		if (accepted.some(isSame)) confirmed.push({ check, rows, seen });
	}
	return {
		clean: confirmed.length === differences.length,
		differences,
		confirmed,
		refused,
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
	readNote(refusedByStageSchema, countsJson)?.refused?.[stage] ?? null;

export function refusedInto(
	stage: Stage,
	refused: readonly RefusedDifference[],
) {
	// Chỗ có `seen` đứng trước: chỉ những chỗ đó có thể thành xác nhận được về sau.
	const kept = [
		...refused.filter(({ seen }) => seen !== undefined),
		...refused.filter(({ seen }) => seen === undefined),
	].slice(0, REFUSED_MAX);
	return {
		countsJson: sql`json_patch(counts_json, ${JSON.stringify({ refused: { [stage]: kept } })})`,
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
