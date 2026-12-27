import * as schema from "@teacher-os/db/schema/index";
import { afterEach, expect, test } from "vitest";
import type { Db } from "../../app";
import {
	type CenterHarness,
	createCenterHarness,
} from "../center-test-fixtures";
import { probeBatchAtomicity } from "./batch-atomicity-probe";

let h: CenterHarness | undefined;
afterEach(() => h?.close());

test("a database that keeps half a batch is reported and cleaned up", async () => {
	h = await createCenterHarness();
	await h.addOrg("real");
	const { db } = h;
	// Cơ sở dữ liệu chạy từng câu một thay vì cả lô.
	const halfway = new Proxy(db, {
		get(target, key) {
			if (key !== "batch") return Reflect.get(target, key, target);
			return async (statements: PromiseLike<unknown>[]) => {
				for (const statement of statements) await statement;
			};
		},
	}) as Db;
	expect(await probeBatchAtomicity(halfway)).toEqual({
		batchRejected: true,
		rowsLeft: 2,
		atomic: false,
	});
	const left = await db.select().from(schema.organization);
	expect(left.map(({ id }) => id)).toEqual(["real"]);
});
