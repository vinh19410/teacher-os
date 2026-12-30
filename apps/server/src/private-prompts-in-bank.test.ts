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

		const saved = async (res: Response) => {
			expect(res.status, await res.clone().text()).toBe(200);
			return (await res.json()) as { id: string; promptIds: string[] };
		};
		const allPrompts = async () =>
			(await h.db.select().from(schema.assignmentPrompt)).map(({ id }) => id);
		const rename = async (promptId: string, title: string) => {
			const res = await h.call(
				"ct-a2",
				`/api/assignments/prompts/${promptId}`,
				{ method: "PATCH", body: { title } },
			);
			expect(res.status, await res.clone().text()).toBe(200);
		};
		const titleOf = async (promptId: string) =>
			(
				await h.db
					.select()
					.from(schema.assignmentPrompt)
					.where(eq(schema.assignmentPrompt.id, promptId))
			)[0]?.title;

		test("lưu lại nhiều lần bằng mã đề gốc chỉ có một bản sao và giữ phần đã sửa", async () => {
			const before = await allPrompts();
			const first = await saved(await setParts("ct-a2", "tst-a2", "prm-own-a"));
			const [copy = ""] = first.promptIds;
			expect(first).toEqual({ id: "tst-a2", promptIds: [copy] });
			expect(await partsOf("tst-a2")).toEqual([copy]);
			await rename(copy, "Bản đã sửa");

			const parts = await h.db.select().from(schema.assignmentTestPart);
			for (const sent of ["prm-own-a", "prm-own-a", copy]) {
				expect(await saved(await setParts("ct-a2", "tst-a2", sent))).toEqual(
					first,
				);
			}
			expect(await h.db.select().from(schema.assignmentTestPart)).toEqual(
				parts,
			);
			expect((await allPrompts()).toSorted()).toEqual(
				[...before, copy].toSorted(),
			);
			expect(await titleOf(copy)).toBe("Bản đã sửa");

			// Màn hình mở từ trước còn gửi mã đề gốc, dù người soạn đã rời lớp.
			await leaveClass();
			expect(
				(await saved(await setParts("ct-a2", "tst-a2", "prm-own-a"))).promptIds,
			).toEqual([copy]);
		});

		test("hai lần lưu cùng lúc cũng chỉ có một bản sao", async () => {
			const before = (await allPrompts()).length;
			const save = () =>
				setAssignmentTestParts(h.db, "org-1", "tst-a2", [
					{ part: "task2", promptId: "prm-own-a" },
				]);
			const batch = h.db.batch.bind(h.db);
			let other: Awaited<ReturnType<typeof save>> | undefined;
			vi.spyOn(h.db, "batch").mockImplementationOnce(async (statements) => {
				other = await save();
				return batch(statements);
			});
			const mine = await save();
			expect(mine).toEqual({
				ok: true,
				data: { id: "tst-a2", promptIds: await partsOf("tst-a2") },
			});
			expect(other).toEqual(mine);
			expect((await allPrompts()).length).toBe(before + 1);
		});

		test("gỡ bản sao rồi gắn lại đề gốc thì dùng lại bản đã sửa", async () => {
			const [copy = ""] = (
				await saved(await setParts("ct-a2", "tst-a2", "prm-own-a"))
			).promptIds;
			await rename(copy, "Bản đã sửa");
			await saved(await setParts("ct-a2", "tst-a2", "prm-a"));
			const before = await allPrompts();
			expect(
				await saved(await setParts("ct-a2", "tst-a2", "prm-own-a")),
			).toEqual({ id: "tst-a2", promptIds: [copy] });
			expect(await titleOf(copy)).toBe("Bản đã sửa");
			expect(await allPrompts()).toEqual(before);

			// Bản sao đã được chia sẻ thì vẫn ở kho chung.
			await saved(await setParts("ct-a2", "tst-a2", "prm-a"));
			expect((await share("prompt", copy)).status).toBe(200);
			await saved(await setParts("ct-a2", "tst-a2", "prm-own-a"));
			expect(await promptIds("ct-b")).toContain(copy);

			// Bản sao đã thành đề kèm phần Writing thì không ghép lại được.
			await saved(await setParts("ct-a2", "tst-a2", "prm-a"));
			await h.db
				.update(schema.assignmentPrompt)
				.set({ writingPart: "task2" })
				.where(eq(schema.assignmentPrompt.id, copy));
			const refused = await setParts("ct-a2", "tst-a2", "prm-own-a");
			expect(refused.status).toBe(400);
			expect(await partsOf("tst-a2")).toEqual(["prm-a"]);
		});

		test("bản sao đã xóa được chép lại thành đề riêng của chủ bộ đề", async () => {
			const [copy = ""] = (
				await saved(await setParts("ct-a2", "tst-a2", "prm-own-a"))
			).promptIds;
			expect((await share("prompt", copy)).status).toBe(200);
			await saved(await setParts("ct-a2", "tst-a2", "prm-a"));
			// Dòng sở hữu còn sót lại ghi "đã chia sẻ".
			await h.db
				.delete(schema.assignmentPrompt)
				.where(eq(schema.assignmentPrompt.id, copy));

			expect(
				(await saved(await setParts("ct-a2", "tst-a2", "prm-own-a"))).promptIds,
			).toEqual([copy]);
			expect(await ownerOf(copy)).toBe(COLLEAGUE.userId);
			expect(await promptIds("ct-b")).not.toContain(copy);
		});

		test("bản sao đang ở trung tâm khác thì từ chối, không gắn sang đó", async () => {
			const [copy = ""] = (
				await saved(await setParts("ct-a2", "tst-a2", "prm-own-a"))
			).promptIds;
			await saved(await setParts("ct-a2", "tst-a2", "prm-a"));
			await h.db
				.insert(schema.organization)
				.values({ id: "org-elsewhere", name: "Nơi khác" });
			await h.db
				.update(schema.assignmentPrompt)
				.set({ orgId: "org-elsewhere" })
				.where(eq(schema.assignmentPrompt.id, copy));
			const before = await allPrompts();
			const res = await setParts("ct-a2", "tst-a2", "prm-own-a");
			expect(res.status, await res.clone().text()).toBe(409);
			expect(await partsOf("tst-a2")).toEqual(["prm-a"]);
			expect(await allPrompts()).toEqual(before);
		});

		test("mã trả về theo đúng thứ tự đã gửi, đề không phải chép giữ mã cũ", async () => {
			await h.db.insert(schema.assignmentPrompt).values({
				id: "prm-task1",
				orgId: "org-1",
				title: "Đề chung Task 1",
				task: "task1",
				genre: "",
				skill: "writing",
				part: "task1",
				type: "line",
				prompt: "Describe.",
				status: "ready",
			});
			const body = [
				{ part: "task2", promptId: "prm-own-a" },
				{ part: "task1", promptId: "prm-task1" },
			];
			const { promptIds: ids } = await saved(
				await h.call("ct-a2", "/api/assignments/tests/tst-a2/parts", {
					method: "PUT",
					body,
				}),
			);
			expect(ids).toHaveLength(2);
			expect(ids[0]).not.toBe("prm-own-a");
			expect(ids[1]).toBe("prm-task1");
			expect((await partsOf("tst-a2")).toSorted()).toEqual(ids.toSorted());
			// Bộ đề của kho chung không chép gì.
			await seedBankTest("tst-bank");
			expect(
				await saved(await setParts("teacher", "tst-bank", "prm-a")),
			).toEqual({ id: "tst-bank", promptIds: ["prm-a"] });
		});

		test("công cụ MCP trả mã của bản sao", async () => {
			const token = await createMcpToken(
				h.db,
				{ orgId: "org-1", userId: "u-teacher" },
				{ name: "Máy của tôi", expiresInDays: 30 },
			);
			if (!token.ok) throw new Error(token.error);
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
					params: {
						name: "set_assignment_test_parts",
						arguments: {
							test_id: "tst-a2",
							parts: [{ part: "task2", promptId: "prm-own-a" }],
						},
					},
				}),
			});
			const text = await res.text();
			const [copy = ""] = await partsOf("tst-a2");
			expect(copy).not.toBe("prm-own-a");
			expect(text).toContain(copy);
			expect(text).not.toContain("prm-own-a");
		});

		describe("bộ đề của lớp mà tài khoản người soạn đã bị xóa", () => {
			beforeEach(() =>
				h.db
					.update(schema.promptOwner)
					.set({ ownerUserId: null, classId: "cls-a" })
					.where(eq(schema.promptOwner.itemId, "tst-a2")),
			);
			const rowOf = async (promptId = "") =>
				(
					await h.db
						.select()
						.from(schema.promptOwner)
						.where(eq(schema.promptOwner.itemId, promptId))
				)[0];

			test.each(["teacher", "ct-a2"])(
				"%s gắn thì đề được chép cho cả lớp",
				async (key) => {
					const [copy = ""] = (
						await saved(await setParts(key, "tst-a2", "prm-own-a"))
					).promptIds;
					expect(copy).not.toBe("prm-own-a");
					expect(await rowOf(copy)).toMatchObject({
						ownerUserId: null,
						classId: "cls-a",
						sharedAt: null,
					});
					expect(await promptIds("ct-a2")).toContain(copy);
					expect(await promptIds("ct-b")).not.toContain(copy);
					// Bản sao là đề của chính lớp này nên không chép thêm lần nữa.
					expect(
						await setAssignmentTestParts(h.db, "org-1", "tst-a2", []),
					).toEqual({ ok: true, data: { id: "tst-a2", promptIds: [] } });
					expect(
						(await saved(await setParts(key, "tst-a2", copy))).promptIds,
					).toEqual([copy]);
				},
			);

			test("đề không còn chủ của lớp khác cũng được chép", async () => {
				await h.db
					.update(schema.promptOwner)
					.set({ ownerUserId: null, classId: "cls-b" })
					.where(eq(schema.promptOwner.itemId, "prm-own-a"));
				const [copy = ""] = (
					await saved(await setParts("teacher", "tst-a2", "prm-own-a"))
				).promptIds;
				expect(copy).not.toBe("prm-own-a");
				expect(await promptIds("ct-a2")).toContain(copy);
			});
		});

		describe("đề của đồng nghiệp đã gắn thẳng từ trước", () => {
			/** Người soạn bộ đề đã chuyển sang lớp khác nên không còn đọc được đề. */
			beforeEach(async () => {
				await seedPart("tst-a2", "prm-own-a");
				await h.db
					.update(schema.classTeacherAssignment)
					.set({ classId: "cls-b" })
					.where(eq(schema.classTeacherAssignment.userId, COLLEAGUE.userId));
			});
			const assign = (body: object, path = "") =>
				h.call("ct-a2", `/api/classes/cls-b/assignments${path}`, {
					body: { due: "2027-06-30", studentIds: ["stu-b"], ...body },
				});

			test("vẫn lưu được bộ đề, và lưu không mở nội dung đề", async () => {
				const before = await allPrompts();
				for (const qStartOverride of [undefined, 5]) {
					expect(
						await saved(
							await h.call("ct-a2", "/api/assignments/tests/tst-a2/parts", {
								method: "PUT",
								body: [
									{ part: "task2", promptId: "prm-own-a", qStartOverride },
								],
							}),
						),
					).toEqual({ id: "tst-a2", promptIds: ["prm-own-a"] });
				}
				const [part] = await h.db
					.select()
					.from(schema.assignmentTestPart)
					.where(eq(schema.assignmentTestPart.testId, "tst-a2"));
				expect(part).toMatchObject({
					promptId: "prm-own-a",
					qStartOverride: 5,
				});
				expect(await allPrompts()).toEqual(before);
				expect(await promptIds("ct-a2")).not.toContain("prm-own-a");
			});

			test("nhưng gỡ ra rồi thì không gắn lại được", async () => {
				await saved(await setParts("ct-a2", "tst-a2", "prm-a"));
				const before = await allPrompts();
				for (const sent of ["prm-own-a", "prm-own-b", "prm-x", "prm-none"]) {
					const res = await setParts("ct-a2", "tst-a2", sent);
					expect(res.status, sent).toBe(403);
					expect(await res.json()).toEqual({
						error: "forbidden",
						code: "CLASS_SCOPE_FORBIDDEN",
					});
				}
				expect(await partsOf("tst-a2")).toEqual(["prm-a"]);
				expect(await allPrompts()).toEqual(before);
			});

			test("khi giao thì lỗi chỉ ra phần cần thay mà không lộ tên đề", async () => {
				for (const res of [
					await assign({ promptId: "prm-own-a" }),
					await assign({ promptIds: ["prm-a", "prm-own-a"] }, "/bulk"),
				]) {
					expect(res.status).toBe(403);
					const text = await res.text();
					expect(text).not.toContain("Đề riêng a");
					expect(JSON.parse(text)).toEqual({
						error:
							"Chưa giao được vì có phần đang dùng đề riêng của giáo viên khác mà bạn không mở được: Task 2 của bộ đề “tst-a2”. Hãy thay đề ở phần đó rồi giao lại.",
						code: "UNREADABLE_TEST_PARTS",
						unreadableParts: [
							{
								testId: "tst-a2",
								testTitle: "tst-a2",
								part: "task2",
								partLabel: "Task 2",
								promptId: "prm-own-a",
							},
						],
					});
				}
				const given = await h.db
					.select()
					.from(schema.classAssignment)
					.where(eq(schema.classAssignment.promptId, "prm-own-a"));
				expect(given).toEqual([]);

				await saved(await setParts("ct-a2", "tst-a2", "prm-a"));
				expect((await assign({ promptId: "prm-a" })).status).toBe(201);
			});

			test("đề nằm ngoài bộ đề của mình chỉ nhận lỗi chung", async () => {
				await saved(await setParts("ct-a2", "tst-a2", "prm-a"));
				// Đề nằm trong bộ đề riêng của người khác.
				await seedPart("tst-own-a", "prm-own-a");
				for (const promptId of ["prm-own-a", "prm-x", "prm-none"]) {
					for (const res of [
						await assign({ promptId }),
						await assign({ promptIds: ["prm-a", promptId] }, "/bulk"),
					]) {
						expect(res.status, promptId).toBe(403);
						expect(await res.json()).toEqual({
							error: "forbidden",
							code: "CLASS_SCOPE_FORBIDDEN",
						});
					}
				}
			});
		});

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
			expect(created.data.promptIds).toEqual([copy]);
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
