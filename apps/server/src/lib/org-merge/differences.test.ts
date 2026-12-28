import { sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type FoundDifference, HELD_IDS_MAX, settle } from "./differences";
import { createMergeHarness, type MergeHarness } from "./merge-test-fixtures";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

let h: MergeHarness;
beforeEach(async () => {
	h = await createMergeHarness();
});
afterEach(() => h.close());

const many = (count: number, tag = "row") =>
	Array.from({ length: count }, (_, i) => `${tag}-${i}`);
const lost = (
	ids: readonly string[],
	rows: number,
	check = "rows:lesson",
): FoundDifference => ({
	check,
	rows,
	direction: "fewer",
	acceptable: true,
	rowsBehind: sql`SELECT value AS id FROM json_each(${JSON.stringify(ids)})`,
});
const beforeRelease = async (...found: FoundDifference[]) =>
	(
		await settle(
			h.db,
			found.map((one) => ({ ...one, acceptable: false })),
			[],
			{ inUse: false, held: [] },
		)
	).held ?? [];
async function isAcceptable(
	held: Awaited<ReturnType<typeof beforeRelease>>,
	found: FoundDifference,
) {
	const result = await settle(h.db, [found], [], { inUse: true, held });
	// Điều đã nhớ từ trước khi mở khóa không bị thay bằng việc của giáo viên.
	expect(result.held).toBeNull();
	return result.differences[0]?.acceptable ?? false;
}

test("a list that is too long to keep is judged by its count", async () => {
	const held = await beforeRelease(lost(many(HELD_IDS_MAX + 1), 3));
	expect(held).toEqual([{ check: "rows:lesson", rows: 3 }]);
	expect(await isAcceptable(held, lost(many(10), 4))).toBe(false);
	expect(await isAcceptable(held, lost(many(10), 3))).toBe(false);
	expect(await isAcceptable(held, lost(many(10), 2))).toBe(true);
});

test("a list of the greatest length is kept, and judged by its rows", async () => {
	const ids = many(HELD_IDS_MAX);
	const held = await beforeRelease(lost(ids, 2));
	expect(held[0]?.ids).toHaveLength(HELD_IDS_MAX);
	const more = many(5, "new");
	expect(await isAcceptable(held, lost([...ids, ...more], 7))).toBe(false);
	expect(await isAcceptable(held, lost([...ids.slice(1), ...more], 6))).toBe(
		false,
	);
	expect(await isAcceptable(held, lost([...ids.slice(2), ...more], 5))).toBe(
		true,
	);
});

test("all lists together stay within the limit, short ones first", async () => {
	const held = await beforeRelease(
		lost(many(HELD_IDS_MAX - 1), 1, "rows:notif"),
		lost(many(2), 1, "rows:lesson"),
		lost(many(3), 1, "rows:course"),
	);
	expect(held.map(({ check, ids }) => [check, ids?.length])).toEqual([
		["rows:lesson", 2],
		["rows:course", 3],
		["rows:notif", undefined],
	]);
});
