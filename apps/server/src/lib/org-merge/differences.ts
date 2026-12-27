import type {
	OrgMergeAcceptedChange,
	OrgMergeDifference,
} from "@teacher-os/api/org-merge-contracts";
import { type SQL, sql } from "drizzle-orm";
import type { Db } from "../../app";
import type { Stage } from "./integrity";

/** Một chỗ lệch trước khi biết super admin có được xác nhận nó hay không. */
export interface FoundDifference
	extends Pick<OrgMergeDifference, "check" | "rows" | "direction"> {
	/**
	 * Câu truy vấn trả về cột `id` của đúng những dòng gây ra chỗ lệch. Chỉ có khi
	 * người của trung tâm có thể đã tự đổi, tức là khi xác nhận được.
	 */
	rowsBehind?: SQL;
}

const PAGE = 5_000;

async function sha256(text: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(text),
	);
	return Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
}

/** Dấu của một danh sách dòng: thêm, bớt hay thay một dòng thì dấu khác đi. */
async function fingerprint(db: Db, rowsBehind: SQL): Promise<string> {
	let seen = "";
	let last = "";
	for (;;) {
		const page = await db
			.select({ id: sql<string>`behind.id` })
			.from(sql`(${rowsBehind}) behind`)
			.where(sql`behind.id > ${last}`)
			.orderBy(sql`behind.id`)
			.limit(PAGE);
		seen = await sha256(seen + JSON.stringify(page.map(({ id }) => id)));
		const end = page.at(-1);
		if (!end || page.length < PAGE) return seen;
		last = end.id;
	}
}

export interface Settlement {
	/** Không còn chỗ lệch nào, hoặc mọi chỗ đều được xác nhận trong yêu cầu này. */
	clean: boolean;
	/** Mọi chỗ lệch đang có, kể cả chỗ đã được xác nhận. */
	differences: OrgMergeDifference[];
	/** Những xác nhận đã dùng tới; lưu lại khi bước này kết thúc. */
	confirmed: OrgMergeAcceptedChange[];
}

/**
 * Một xác nhận chỉ có giá trị cho đúng chỗ lệch đã đọc: cùng phép kiểm, cùng số dòng
 * và cùng các dòng đó. Xác nhận cho chỗ lệch không còn nữa thì bỏ qua.
 */
export async function settle(
	db: Db,
	found: readonly FoundDifference[],
	accepted: readonly OrgMergeAcceptedChange[],
): Promise<Settlement> {
	const differences: OrgMergeDifference[] = [];
	const confirmed: OrgMergeAcceptedChange[] = [];
	for (const { rowsBehind, check, rows, direction } of found) {
		if (!rowsBehind) {
			differences.push({ check, rows, direction });
			continue;
		}
		const seen = await fingerprint(db, rowsBehind);
		differences.push({ check, rows, direction, acceptable: true, seen });
		if (
			accepted.some(
				(one) => one.check === check && one.rows === rows && one.seen === seen,
			)
		) {
			confirmed.push({ check, rows, seen });
		}
	}
	return {
		clean: confirmed.length === differences.length,
		differences,
		confirmed,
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
