import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	type ScopeHarness,
	setupScopeHarness,
} from "./class-teacher-scope.test-support";
import {
	createAssignmentTest,
	setAssignmentTestParts,
} from "./lib/assignments/assignment-service";
import { createMcpToken } from "./lib/mcp/token-service";

/** `prm-own-a` là đề riêng của `ct`; `prm-a`, `tst-b` thuộc kho chung. */
const REFUSED = {
	error:
		"Có đề chưa được chia sẻ vào kho chung. Hãy chia sẻ các đề đó vào kho chung trước rồi thử lại.",
	code: "PRIVATE_PROMPTS_NOT_SHARED",
	privatePrompts: [{ id: "prm-own-a", title: "Đề riêng a" }],
};

let h: ScopeHarness;
beforeEach(async () => {
	vi.spyOn(console, "info").mockImplementation(() => undefined);
	h = await setupScopeHarness();
});
afterEach(() => {
	vi.restoreAllMocks();
});

const share = (kind: string, itemId: string) =>
	h.call("owner", "/api/content-bank/share", { body: { kind, itemId } });

const setParts = (key: string, testId: string, promptId: string) =>
	h.call(key, `/api/assignments/tests/${testId}/parts`, {
		method: "PUT",
		body: [{ part: "task2", promptId }],
	});

async function partsOf(testId: string) {
	const rows = await h.db
		.select()
		.from(schema.assignmentTestPart)
		.where(eq(schema.assignmentTestPart.testId, testId));
	return rows.map((row) => row.promptId);
}

/** Bộ đề kho chung chưa có lượt làm, khác `tst-*` đã có bài tự luyện. */
async function seedBankTest(id: string, promptId?: string) {
	await h.db
		.insert(schema.assignmentTest)
		.values({ id, orgId: "org-1", title: id, skill: "writing" });
	if (promptId) await seedPart(id, promptId);
}

const seedPart = (testId: string, promptId: string) =>
	h.db.insert(schema.assignmentTestPart).values({
		id: `tsp-${testId}`,
		testId,
		promptId,
		part: "task2",
		position: 1,
	});

async function expectRefused(res: Response) {
	expect(res.status, await res.clone().text()).toBe(409);
	expect(await res.json()).toEqual(REFUSED);
}

describe("ghép đề vào bộ đề", () => {
	test("bộ đề kho chung không nhận đề riêng cho tới khi đề được chia sẻ", async () => {
		await seedBankTest("tst-bank", "prm-a");
		for (const key of ["teacher", "owner"]) {
			await expectRefused(await setParts(key, "tst-bank", "prm-own-a"));
		}
		expect(await partsOf("tst-bank")).toEqual(["prm-a"]);

		expect((await share("prompt", "prm-own-a")).status).toBe(200);
		expect((await setParts("teacher", "tst-bank", "prm-own-a")).status).toBe(
			200,
		);
		expect(await partsOf("tst-bank")).toEqual(["prm-own-a"]);
	});

	test("bộ đề riêng đã chia sẻ cũng là kho chung", async () => {
		expect((await share("test", "tst-own-a")).status).toBe(200);
		await expectRefused(await setParts("teacher", "tst-own-a", "prm-own-a"));
	});

	test("bộ đề riêng vẫn nhận đề riêng và giữ đủ thông tin từng phần", async () => {
		for (const key of ["ct", "teacher"]) {
			const res = await h.call(key, "/api/assignments/tests/tst-own-a/parts", {
				method: "PUT",
				body: [
					{
						part: "task2",
						promptId: "prm-own-a",
						...(key === "teacher" ? { qStartOverride: 5 } : {}),
					},
				],
			});
			expect(res.status, await res.clone().text()).toBe(200);
			const rows = await h.db
				.select()
				.from(schema.assignmentTestPart)
				.where(eq(schema.assignmentTestPart.testId, "tst-own-a"));
			expect(rows).toEqual([
				{
					id: expect.stringMatching(/^[0-9a-f-]{36}$/),
					testId: "tst-own-a",
					promptId: "prm-own-a",
					part: "task2",
					position: 1,
					qStartOverride: key === "teacher" ? 5 : null,
				},
			]);
		}
	});

	test("bộ đề được chia sẻ ngay trước lúc ghi thì vẫn bị từ chối", async () => {
		await seedPart("tst-own-a", "prm-a");
		const batch = h.db.batch.bind(h.db);
		vi.spyOn(h.db, "batch").mockImplementationOnce(async (statements) => {
			expect((await share("test", "tst-own-a")).status).toBe(200);
			return batch(statements);
		});
		const result = await setAssignmentTestParts(h.db, "org-1", "tst-own-a", [
			{ part: "task2", promptId: "prm-own-a" },
		]);
		expect(result).toMatchObject({ ok: false, status: 409, ...REFUSED });
		expect(await partsOf("tst-own-a")).toEqual(["prm-a"]);
	});

	test("tạo bộ đề kèm sẵn các phần theo đúng quy tắc đó", async () => {
		const create = (owner: { userId: string; classId: null } | null) =>
			createAssignmentTest(
				h.db,
				"org-1",
				{ title: "Bộ mới", skill: "writing", timeLimitSeconds: null },
				[{ part: "task2", promptId: "prm-own-a" }],
				owner,
			);
		const before = await h.db.select().from(schema.assignmentTest);
		expect(await create(null)).toMatchObject({ ok: false, ...REFUSED });
		expect(await h.db.select().from(schema.assignmentTest)).toEqual(before);
		expect(await create({ userId: "u-ct", classId: null })).toMatchObject({
			ok: true,
		});
	});

	describe("bộ đề riêng nhận đề riêng của đồng nghiệp cùng lớp", () => {
		/** `ct-a2` dạy cùng lớp với `ct` nên đọc được đề của `ct`. */
		const COLLEAGUE = { userId: "u-ct-a2", classId: null };
		beforeEach(async () => {
			await h.db
				.update(schema.promptOwner)
				.set({ classId: "cls-a" })
				.where(eq(schema.promptOwner.itemId, "prm-own-a"));
			await seedBankTest("tst-a2");
			await h.db.insert(schema.promptOwner).values({
				kind: "test",
				itemId: "tst-a2",
				orgId: "org-1",
				ownerUserId: COLLEAGUE.userId,
			});
		});
		const leaveClass = () =>
			h.db
				.delete(schema.classTeacherAssignment)
				.where(eq(schema.classTeacherAssignment.userId, COLLEAGUE.userId));
		const promptIds = async (key: string) => {
			const res = await h.call(key, "/api/kernel");
			const { assignmentPrompts } = (await res.json()) as {
				assignmentPrompts: { id: string }[];
			};
			return assignmentPrompts.map(({ id }) => id);
		};
		const ownerOf = async (promptId = "") =>
			(
				await h.db
					.select()
					.from(schema.promptOwner)
					.where(eq(schema.promptOwner.itemId, promptId))
			)[0]?.ownerUserId;

		test.each(["ct-a2", "teacher"])(
			"%s gắn thì đề được chép thành đề của chủ bộ đề",
			async (key) => {
				const res = await setParts(key, "tst-a2", "prm-own-a");
				expect(res.status, await res.clone().text()).toBe(200);
				const [copy = ""] = await partsOf("tst-a2");
				expect(copy).not.toBe("prm-own-a");
				expect(await ownerOf(copy)).toBe(COLLEAGUE.userId);
				expect(await ownerOf("prm-own-a")).toBe("u-ct");

				await leaveClass();
				const visible = await promptIds("ct-a2");
				expect(visible).toContain(copy);
				expect(visible).not.toContain("prm-own-a");
			},
		);

		test("tạo bộ đề kèm sẵn các phần cũng chép", async () => {
			const created = await createAssignmentTest(
				h.db,
				"org-1",
				{ title: "Bộ mới", skill: "writing", timeLimitSeconds: null },
				[{ part: "task2", promptId: "prm-own-a" }],
				COLLEAGUE,
			);
			if (!created.ok) throw new Error(created.error);
			const [copy] = await partsOf(created.data.id);
			expect(copy).not.toBe("prm-own-a");
			expect(await ownerOf(copy)).toBe(COLLEAGUE.userId);
		});

		test("đề đã gắn thẳng từ trước không đọc được nữa sau khi rời lớp", async () => {
			await seedPart("tst-a2", "prm-own-a");
			expect(await promptIds("ct-a2")).toContain("prm-own-a");
			await leaveClass();
			expect(await promptIds("ct-a2")).not.toContain("prm-own-a");
		});

		test("bộ đề được chia sẻ ngay trước lúc ghi thì không để lại bản sao", async () => {
			const count = async () =>
				(await h.db.select().from(schema.assignmentPrompt)).length;
			const before = await count();
			const batch = h.db.batch.bind(h.db);
			vi.spyOn(h.db, "batch").mockImplementationOnce(async (statements) => {
				expect((await share("test", "tst-a2")).status).toBe(200);
				return batch(statements);
			});
			const result = await setAssignmentTestParts(h.db, "org-1", "tst-a2", [
				{ part: "task2", promptId: "prm-own-a" },
			]);
			expect(result).toMatchObject({ ok: false, status: 409, ...REFUSED });
			expect(await count()).toBe(before);
		});

		test("thay bản nháp không đưa đề đó vào bộ đề của người khác", async () => {
			await h.db
				.update(schema.assignmentPrompt)
				.set({ status: "draft" })
				.where(eq(schema.assignmentPrompt.id, "prm-library-a"));
			await seedPart("tst-a2", "prm-library-a");
			await expectRefused(
				await h.call(
					"teacher",
					"/api/assignments/prompts/prm-library-a/replace",
					{ body: { replacementId: "prm-own-a", confirmedInProgressCount: 0 } },
				),
			);
			expect(await partsOf("tst-a2")).toEqual(["prm-library-a"]);
		});
	});

	test("công cụ MCP từ chối và nêu tên đề", async () => {
		await seedBankTest("tst-bank");
		const token = await createMcpToken(
			h.db,
			{ orgId: "org-1", userId: "u-teacher" },
			{ name: "Máy của tôi", expiresInDays: 30 },
		);
		if (!token.ok) throw new Error(token.error);
		const parts = [{ part: "task2", promptId: "prm-own-a" }];
		for (const [name, args] of [
			["set_assignment_test_parts", { test_id: "tst-bank", parts }],
			["create_assignment_test", { title: "Bộ", skill: "writing", parts }],
		] as const) {
			const res = await h.app.request("/mcp", {
				method: "POST",
				headers: {
					authorization: `Bearer ${token.rawToken}`,
					"content-type": "application/json",
					accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 1,
					method: "tools/call",
					params: { name, arguments: args },
				}),
			});
			const text = await res.text();
			expect(text, name).toContain("PRIVATE_PROMPTS_NOT_SHARED");
			expect(text, name).toContain("Đề riêng a");
		}
		expect(await partsOf("tst-bank")).toEqual([]);
	});
});

describe("chia sẻ bộ đề còn chứa đề riêng", () => {
	const sharedAt = async () =>
		(
			await h.db
				.select()
				.from(schema.promptOwner)
				.where(eq(schema.promptOwner.itemId, "tst-own-a"))
		)[0]?.sharedAt;

	test("bị từ chối kèm danh sách đề, chia sẻ các đề đó xong thì được", async () => {
		await seedPart("tst-own-a", "prm-own-a");
		await expectRefused(await share("test", "tst-own-a"));
		expect(await sharedAt()).toBeNull();

		expect((await share("prompt", "prm-own-a")).status).toBe(200);
		expect((await share("test", "tst-own-a")).status).toBe(200);
		expect(await sharedAt()).toBeInstanceOf(Date);
	});
});

describe("thay thế bản nháp đang dùng", () => {
	const replace = () =>
		h.call("teacher", "/api/assignments/prompts/prm-library-a/replace", {
			body: { replacementId: "prm-own-a", confirmedInProgressCount: 0 },
		});
	beforeEach(async () => {
		await h.db
			.update(schema.assignmentPrompt)
			.set({ status: "draft" })
			.where(eq(schema.assignmentPrompt.id, "prm-library-a"));
	});

	test("bộ đề kho chung không nhận đề riêng thay vào", async () => {
		await seedBankTest("tst-bank", "prm-library-a");
		await expectRefused(await replace());
		expect(await partsOf("tst-bank")).toEqual(["prm-library-a"]);

		expect((await share("prompt", "prm-own-a")).status).toBe(200);
		expect((await replace()).status).toBe(200);
		expect(await partsOf("tst-bank")).toEqual(["prm-own-a"]);
	});

	test("Self Study Plan không nhận đề riêng thay vào", async () => {
		await h.db
			.insert(schema.studyPack)
			.values({ id: "pack-1", orgId: "org-1", title: "Lộ trình" });
		await h.db.insert(schema.studyPackItem).values({
			id: "item-1",
			packId: "pack-1",
			dayIndex: 1,
			sourceKind: "org_prompt",
			sourceId: "prm-library-a",
		});
		await expectRefused(await replace());
	});

	test("bộ đề riêng và lượt giao của lớp vẫn nhận đề riêng", async () => {
		await seedPart("tst-own-a", "prm-library-a");
		await h.db.insert(schema.classAssignment).values({
			id: "ca-draft",
			orgId: "org-1",
			classId: "cls-a",
			promptId: "prm-library-a",
			title: "Bài giao",
			due: "2026-12-30",
		});
		const res = await replace();
		expect(res.status, await res.clone().text()).toBe(200);
		expect(await res.json()).toMatchObject({ updated: 2, deleted: 1 });
		expect(await partsOf("tst-own-a")).toEqual(["prm-own-a"]);
	});

	test("bộ đề kho chung đã có lượt làm giữ đề cũ nên không cản việc thay", async () => {
		await seedPart("tst-a", "prm-library-a");
		await seedPart("tst-own-a", "prm-library-a");
		const res = await replace();
		expect(res.status, await res.clone().text()).toBe(200);
		expect(await partsOf("tst-a")).toEqual(["prm-library-a"]);
		expect(await partsOf("tst-own-a")).toEqual(["prm-own-a"]);
	});

	test("bộ đề được chia sẻ ngay trước lúc ghi thì không chuyển gì", async () => {
		await seedPart("tst-own-a", "prm-library-a");
		const batch = h.db.batch.bind(h.db);
		let raced = false;
		vi.spyOn(h.db, "batch").mockImplementation(async (statements) => {
			if (!raced && statements.length > 2) {
				raced = true;
				expect((await share("test", "tst-own-a")).status).toBe(200);
			}
			return batch(statements);
		});
		await expectRefused(await replace());
		expect(raced).toBe(true);
		expect(await partsOf("tst-own-a")).toEqual(["prm-library-a"]);
	});
});

describe("Self Study Plan của trung tâm", () => {
	const save = (sourceId: string, packId?: string) =>
		h.call("teacher", `/api/study-packs${packId ? `/${packId}` : ""}`, {
			method: packId ? "PUT" : "POST",
			body: {
				title: "Lộ trình",
				description: "",
				level: "",
				status: "draft",
				items: [{ dayIndex: 1, sourceKind: "org_prompt", sourceId, note: "" }],
			},
		});

	test("không nhận đề riêng khi tạo hay sửa", async () => {
		// Đề Writing không dùng được trong lộ trình nên chuyển sang Reading.
		for (const id of ["prm-a", "prm-own-a"]) {
			await h.db
				.update(schema.assignmentPrompt)
				.set({ skill: "reading", part: "p1", type: "tfng" })
				.where(eq(schema.assignmentPrompt.id, id));
		}
		const before = await h.db.select().from(schema.studyPack);
		await expectRefused(await save("prm-own-a"));
		expect(await h.db.select().from(schema.studyPack)).toEqual(before);

		const created = await save("prm-a");
		expect(created.status, await created.clone().text()).toBe(201);
		const { pack } = (await created.json()) as { pack: { id: string } };
		await expectRefused(await save("prm-own-a", pack.id));
		const items = await h.db.select().from(schema.studyPackItem);
		expect(items.map((item) => item.sourceId)).toEqual(["prm-a"]);

		expect((await share("prompt", "prm-own-a")).status).toBe(200);
		expect((await save("prm-own-a", pack.id)).status).toBe(200);
	});
});
