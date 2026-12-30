import { type SQL, sql } from "drizzle-orm";
import type { Db } from "../../app";

export type ScalarQueries = Readonly<Record<string, SQL>>;

/**
 * Chạy nhiều truy vấn trả về một giá trị trong đúng một lô, để mọi con số thuộc
 * cùng một thời điểm. Kết quả giữ nguyên hai tầng tên của đầu vào.
 */
export async function readScalars<Group extends string>(
	db: Db,
	groups: Readonly<Record<Group, ScalarQueries>>,
): Promise<Record<Group, Record<string, unknown>>> {
	const names: { group: Group; name: string }[] = [];
	const queries = (Object.keys(groups) as Group[]).flatMap((group) =>
		Object.entries(groups[group]).map(([name, query]) => {
			names.push({ group, name });
			return db.select({ value: sql<unknown>`${query}` }).from(sql`(SELECT 1)`);
		}),
	);
	const [first, ...rest] = queries;
	const rows = first ? await db.batch([first, ...rest]) : [];
	const values = new Map<Group, Record<string, unknown>>(
		(Object.keys(groups) as Group[]).map((group) => [group, {}]),
	);
	names.forEach(({ group, name }, index) => {
		const target = values.get(group);
		if (target) target[name] = rows[index]?.[0]?.value;
	});
	return Object.fromEntries(values) as Record<Group, Record<string, unknown>>;
}
