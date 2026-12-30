import type {
	ContentBankShareKind,
	KernelSnapshot,
	StudyPackDetailView,
	StudyPackSummaryView,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	type ScopeHarness,
	setupScopeHarness,
} from "./class-teacher-scope.test-support";
import { studentCanLookUpDeckCondition } from "./lib/vocab-provision";

/**
 * Bộ đề tự học, giáo trình mẫu và bộ từ của một giáo viên. `ct` và `ct-a2` cùng
 * dạy lớp A, `ct-b` dạy lớp B; `*-own-a` là của `ct`, `*-own-b` là của `ct-b`.
 */
let h: ScopeHarness;
beforeEach(async () => {
	vi.spyOn(console, "warn").mockImplementation(() => undefined);
	vi.spyOn(console, "info").mockImplementation(() => undefined);
	h = await setupScopeHarness();
	await h.db.insert(schema.studyPackItem).values(
		["a", "own-a", "own-b"].map((suffix) => ({
			id: `item-${suffix}`,
			packId: `pack-${suffix}`,
			dayIndex: 1,
			sourceKind: "org_prompt",
			sourceId: `prm-${suffix}`,
		})),
	);
	for (const id of ["prm-a", "prm-library-a", "prm-own-a", "prm-own-b"]) {
		await h.db
			.update(schema.assignmentPrompt)
			.set({ skill: "reading", part: "p1", type: "tfng" })
			.where(eq(schema.assignmentPrompt.id, id));
	}
	await h.db.insert(schema.syllabusLessonMaterial).values(
		[
			["a", "a"],
			["a", "own-b"],
			["own-a", "own-a"],
		].map(([template, file]) => ({
			orgId: "org-1",
			syllabusLessonId: `tpb-${template}`,
			materialId: `mat-${file}`,
		})),
	);
});
afterEach(() => vi.restoreAllMocks());

const ids = (rows: readonly { id: string }[]) =>
	rows.map(({ id }) => id).sort();
const snapshotOf = (key: string) =>
	h.getJson<KernelSnapshot>(key, "/api/kernel");
const packsOf = async (key: string) =>
	(await h.getJson<{ packs: StudyPackSummaryView[] }>(key, "/api/study-packs"))
		.packs;
const share = (kind: ContentBankShareKind, itemId: string, key = "owner") =>
	h.call(key, "/api/content-bank/share", { body: { kind, itemId } });
const ownerRow = async (kind: ContentBankShareKind, itemId: string) => {
	const [row] = await h.db
		.select()
		.from(schema.promptOwner)
		.where(
			and(
				eq(schema.promptOwner.kind, kind),
				eq(schema.promptOwner.itemId, itemId),
			),
		);
	return row;
};
const putPack = (key: string, id: string, sourceIds: string[]) =>
	h.call(key, `/api/study-packs/${id}`, {
		method: "PUT",
		body: {
			title: "Lộ trình sửa",
			description: "",
			level: "",
			status: "draft",
			items: sourceIds.map((sourceId, index) => ({
				dayIndex: index + 1,
				sourceKind: "org_prompt",
				sourceId,
				note: "",
			})),
		},
	});
const sourcesOf = async (packId: string) =>
	(
		await h.db
			.select()
			.from(schema.studyPackItem)
			.where(eq(schema.studyPackItem.packId, packId))
	).map((row) => row.sourceId);
const assignPack = (classId: string, packId: string) =>
	h.db.insert(schema.classStudyPack).values({
		id: `csp-${classId}-${packId}`,
		orgId: "org-1",
		classId,
		packId,
		title: packId,
		startDate: "2026-12-01",
	});

describe("danh sách", () => {
	test("mỗi giáo viên đứng lớp thấy kho chung và của mình", async () => {
		for (const [key, own] of [
			["ct", ["own-a"]],
			["ct-a2", []],
			["ct-b", ["own-b"]],
			["ct-none", []],
		] as const) {
			const snap = await snapshotOf(key);
			expect(
				ids(snap.syllabi).filter((id) => id.startsWith("tpl-")),
				key,
			).toEqual(["a", "b", ...own].map((suffix) => `tpl-${suffix}`));
			expect(
				ids(snap.vocabDecks).filter((id) => /^deck-(org|own)-/.test(id)),
				key,
			).toEqual(["org-a", "org-b", ...own].map((suffix) => `deck-${suffix}`));
			expect(ids(await packsOf(key)), key).toEqual(
				["a", "b", ...own, "platform"].map((suffix) => `pack-${suffix}`),
			);
		}
	});

	test("chủ trung tâm và vai trò teacher thấy tất cả, và biết của ai", async () => {
		for (const key of ["owner", "teacher"]) {
			const snap = await snapshotOf(key);
			const packs = await packsOf(key);
			for (const [rows, prefix] of [
				[snap.syllabi, "tpl"],
				[snap.vocabDecks ?? [], "deck"],
				[packs, "pack"],
			] as const) {
				const byId = new Map(rows.map((row) => [row.id, row]));
				expect(byId.get(`${prefix}-own-a`)?.ownership, prefix).toMatchObject({
					shared: false,
				});
				expect(byId.has(`${prefix}-own-b`), prefix).toBe(true);
				// Mục chưa từng là của riêng ai thì phản hồi y như trước.
				const shared = byId.get(
					prefix === "deck" ? "deck-org-a" : `${prefix}-a`,
				);
				expect(shared && "ownership" in shared, prefix).toBe(false);
			}
		}
	});

	test("không lộ tài liệu riêng gắn trong giáo trình chung, cả khi sao chép", async () => {
		const lessonMaterials = (snap: KernelSnapshot, id: string) =>
			JSON.stringify(snap.syllabi.find((row) => row.id === id));
		expect(lessonMaterials(await snapshotOf("ct"), "tpl-a")).not.toContain(
			"mat-own-b",
		);
		expect(lessonMaterials(await snapshotOf("teacher"), "tpl-a")).toContain(
			"mat-own-b",
		);
		const res = await h.call("ct", "/api/syllabus-templates/tpl-a/duplicate", {
			body: { name: "Bản của tôi", level: "Band 6.5", skills: ["Writing"] },
		});
		expect(res.status, await res.clone().text()).toBe(201);
		const { id } = (await res.json()) as { id: string };
		const links = await h.db
			.select({ id: schema.syllabusLessonMaterial.materialId })
			.from(schema.syllabusLessonMaterial)
			.innerJoin(
				schema.syllabusLesson,
				eq(
					schema.syllabusLesson.id,
					schema.syllabusLessonMaterial.syllabusLessonId,
				),
			)
			.innerJoin(
				schema.syllabusModule,
				eq(schema.syllabusModule.id, schema.syllabusLesson.moduleId),
			)
			.where(eq(schema.syllabusModule.syllabusId, id));
		expect(ids(links)).toEqual(["mat-a"]);
		expect(await ownerRow("syllabus", id)).toMatchObject({
			ownerUserId: "u-ct",
			sharedAt: null,
		});
		expect(ids((await snapshotOf("ct-a2")).syllabi)).not.toContain(id);
	});

	test("nguồn mà người xem không đọc được thì không hiện mã", async () => {
		await h.db
			.update(schema.syllabus)
			.set({ sourceTemplateId: "tpl-own-b" })
			.where(eq(schema.syllabus.id, "syl-a"));
		await h.db
			.update(schema.vocabDeck)
			.set({ sourceDeckId: "deck-own-b" })
			.where(eq(schema.vocabDeck.id, "deck-a"));
		expect(await (await h.call("ct", "/api/kernel")).text()).not.toContain(
			"-own-b",
		);
		const snap = await snapshotOf("teacher");
		expect(
			snap.syllabi.find(({ id }) => id === "syl-a")?.sourceTemplateId,
		).toBe("tpl-own-b");
	});
});

describe("đang dùng ở lớp", () => {
	test("giáo viên cùng lớp đọc được bộ đề được giao, không sửa được", async () => {
		expect((await h.call("ct-a2", "/api/study-packs/pack-own-a")).status).toBe(
			403,
		);
		await assignPack("cls-a", "pack-own-a");
		const { pack } = await h.getJson<{ pack: StudyPackDetailView }>(
			"ct-a2",
			"/api/study-packs/pack-own-a",
		);
		expect(pack.ownership).toMatchObject({ shared: false, canEdit: false });
		expect((await putPack("ct-a2", "pack-own-a", ["prm-a"])).status).toBe(403);
		expect((await h.call("ct-b", "/api/study-packs/pack-own-a")).status).toBe(
			403,
		);
	});

	test("lớp còn trỏ thẳng vào giáo trình mẫu riêng vẫn đọc được giáo trình", async () => {
		await h.db
			.update(schema.classTable)
			.set({ syllabusId: "tpl-own-b" })
			.where(eq(schema.classTable.id, "cls-a"));
		expect(ids((await snapshotOf("ct")).syllabi)).toContain("tpl-own-b");
	});

	test("bộ từ mà học viên lớp khác đã nhận thì không sửa hay xóa được", async () => {
		const rename = () =>
			h.call("ct", "/api/kernel/vocab/decks/rename", {
				body: { deckId: "deck-own-a", title: "Tên mới" },
			});
		expect((await rename()).status).toBe(200);
		await h.db.insert(schema.vocabSuggestion).values({
			id: "sug-left",
			orgId: "org-1",
			teacherId: "u-ct",
			studentId: "stu-b",
			deckId: "deck-own-a",
			status: "accepted",
		});
		expect((await rename()).status).toBe(403);
	});

	test("từ điển của học viên chỉ tra bộ từ riêng của giáo viên đang dạy mình", async () => {
		const lookedUp = async (studentId: string) =>
			ids(
				await h.db
					.select({ id: schema.vocabDeck.id })
					.from(schema.vocabDeck)
					.where(studentCanLookUpDeckCondition(studentId, "org-1")),
			).filter((id) => id.startsWith("deck-o"));
		const shared = ["deck-org-a", "deck-org-b"];
		expect(await lookedUp("stu-a")).toEqual([...shared, "deck-own-a"]);
		expect(await lookedUp("stu-b")).toEqual([...shared, "deck-own-b"]);
		expect((await share("vocab_deck", "deck-own-b")).status).toBe(200);
		expect(await lookedUp("stu-a")).toEqual([
			...shared,
			"deck-own-a",
			"deck-own-b",
		]);
	});
});

describe("sửa, sao chép và xóa", () => {
	test("bộ đề riêng nhận đề đọc được, giữ đề đang có", async () => {
		const denied = await putPack("ct", "pack-own-a", [
			"prm-own-a",
			"prm-own-b",
		]);
		expect(denied.status).toBe(403);
		expect(await sourcesOf("pack-own-a")).toEqual(["prm-own-a"]);
		await h.db
			.update(schema.studyPackItem)
			.set({ sourceId: "prm-own-b" })
			.where(eq(schema.studyPackItem.id, "item-own-a"));
		const ok = await putPack("ct", "pack-own-a", ["prm-own-b", "prm-a"]);
		expect(ok.status, await ok.clone().text()).toBe(200);
		expect((await sourcesOf("pack-own-a")).sort()).toEqual([
			"prm-a",
			"prm-own-b",
		]);
	});

	test("bộ đề được chia sẻ ngay trước lúc ghi thì không nhận đề riêng", async () => {
		await putPack("ct", "pack-own-a", ["prm-a"]);
		const batch = h.db.batch.bind(h.db);
		let raced = false;
		vi.spyOn(h.db, "batch").mockImplementation(async (statements) => {
			if (!raced && statements.length > 2) {
				raced = true;
				expect((await share("study_pack", "pack-own-a")).status).toBe(200);
			}
			return batch(statements);
		});
		const res = await putPack("teacher", "pack-own-a", ["prm-own-a"]);
		expect(raced).toBe(true);
		expect(res.status, await res.clone().text()).toBe(409);
		expect(await sourcesOf("pack-own-a")).toEqual(["prm-a"]);
	});

	test("chép bộ đề chứa đề riêng của người khác thì đề thành bản của mình", async () => {
		await assignPack("cls-a", "pack-own-a");
		await h.db
			.update(schema.assignmentPrompt)
			.set({ libraryRef: "lib:1", passage: "Đoạn văn riêng", audioKey: "k" })
			.where(eq(schema.assignmentPrompt.id, "prm-own-a"));
		await h.db.insert(schema.classAssignment).values({
			id: "ca-own-a",
			orgId: "org-1",
			classId: "cls-a",
			promptId: "prm-own-a",
			title: "Bài riêng",
			due: "2026-12-30",
		});
		const res = await h.call("ct-a2", "/api/study-packs/pack-own-a/clone", {
			body: {},
		});
		expect(res.status, await res.clone().text()).toBe(201);
		const { pack } = (await res.json()) as { pack: StudyPackDetailView };
		const [copyId = ""] = await sourcesOf(pack.id);
		expect(copyId).not.toBe("prm-own-a");
		const [copy] = await h.db
			.select()
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, copyId));
		expect(copy).toMatchObject({
			orgId: "org-1",
			passage: "Đoạn văn riêng",
			audioKey: "k",
			libraryRef: `lib:1@superseded:${copyId}`,
		});
		expect(await ownerRow("prompt", copyId)).toMatchObject({
			ownerUserId: "u-ct-a2",
			classId: null,
			sharedAt: null,
		});
		// Rời lớp rồi thì bản sao vẫn là của họ, đề gốc thì không.
		await h.db
			.delete(schema.classTeacherAssignment)
			.where(eq(schema.classTeacherAssignment.userId, "u-ct-a2"));
		const item = `/api/study-packs/${pack.id}/items/${pack.items[0]?.id}`;
		expect((await h.call("ct-a2", item)).status).toBe(200);
		expect(
			(await h.call("ct-a2", "/api/assignments/prompts/prm-own-a")).status,
		).not.toBe(200);
	});

	test("bộ đề cũ còn trỏ tới đề riêng của người khác thì không mở, nghe hay giao được đề đó", async () => {
		await h.db.insert(schema.studyPackItem).values({
			id: "item-crossed",
			packId: "pack-own-a",
			dayIndex: 2,
			sourceKind: "org_prompt",
			sourceId: "prm-own-b",
		});
		await h.db
			.update(schema.assignmentPrompt)
			.set({ title: "Đề của người khác" })
			.where(eq(schema.assignmentPrompt.id, "prm-own-b"));
		const base = "/api/study-packs/pack-own-a";
		expect((await h.call("ct", `${base}/items/item-own-a`)).status).toBe(200);
		for (const path of ["items/item-crossed", "items/item-crossed/audio"]) {
			expect((await h.call("ct", `${base}/${path}`)).status, path).toBe(403);
		}
		expect((await h.call("teacher", `${base}/items/item-crossed`)).status).toBe(
			200,
		);
		expect(await (await h.call("ct", base)).text()).not.toContain(
			"Đề của người khác",
		);
		const before = (await packsOf("ct")).length;
		const assign = await h.call("ct", "/api/classes/cls-a/study-packs", {
			body: {
				packId: "pack-own-a",
				title: "Lộ trình",
				startDate: "2026-12-28",
			},
		});
		expect(assign.status).toBe(403);
		expect((await h.call("ct", `${base}/clone`, { body: {} })).status).toBe(
			403,
		);
		expect(await packsOf("ct")).toHaveLength(before);
	});

	test("mỗi lần sao chép là một bộ đề riêng mới", async () => {
		const clone = async (key: string, id: string) => {
			const res = await h.call(key, `/api/study-packs/${id}/clone`, {
				body: {},
			});
			expect(res.status, await res.clone().text()).toBe(201);
			return ((await res.json()) as { pack: StudyPackDetailView }).pack;
		};
		await h.db.insert(schema.studyPackItem).values({
			id: "item-platform",
			packId: "pack-platform",
			dayIndex: 1,
			sourceKind: "org_prompt",
			sourceId: "prm-a",
		});
		const first = await clone("ct", "pack-platform");
		const second = await clone("ct-a2", "pack-platform");
		const copied = await clone("ct", "pack-a");
		expect(new Set([first.id, second.id, copied.id]).size).toBe(3);
		expect(copied.ownership).toMatchObject({ shared: false, canEdit: true });
		expect(ids(await packsOf("ct-a2"))).not.toContain(first.id);
		// Bản sao của giáo viên không chiếm chỗ bản sao của trung tâm.
		const center = await clone("owner", "pack-platform");
		expect([first.id, second.id]).not.toContain(center.id);
		expect(await ownerRow("study_pack", center.id)).toBeUndefined();
	});

	test("trung tâm chép lại bộ đề nền tảng mà không nhận bản riêng của giáo viên", async () => {
		// Như sau khi gộp: bản của giáo viên mang mã nguồn sang trung tâm.
		await h.db
			.update(schema.studyPack)
			.set({ sourcePackId: "pack-platform" })
			.where(eq(schema.studyPack.id, "pack-own-a"));
		const res = await h.call("owner", "/api/study-packs/pack-platform/clone", {
			body: {},
		});
		expect(res.status, await res.clone().text()).toBe(201);
		const { pack } = (await res.json()) as { pack: StudyPackDetailView };
		expect(pack.id).not.toBe("pack-own-a");
		expect(ids(await packsOf("ct-b"))).toContain(pack.id);
	});

	test("xóa hẳn thì mất cả dòng sở hữu", async () => {
		for (const [kind, id, request] of [
			["study_pack", "pack-own-a", ["DELETE", "/api/study-packs/pack-own-a"]],
			[
				"syllabus",
				"tpl-own-a",
				["POST", "/api/syllabus-templates/tpl-own-a/remove"],
			],
			[
				"vocab_deck",
				"deck-own-a",
				["POST", "/api/kernel/vocab/decks/delete", { deckId: "deck-own-a" }],
			],
			[
				"vocab_deck",
				"deck-own-b",
				[
					"POST",
					"/api/kernel/vocab/decks/delete-bulk",
					{ deckIds: ["deck-own-b"] },
				],
			],
		] as const) {
			const [method, path, body = {}] = request;
			const key = id.endsWith("-b") ? "ct-b" : "ct";
			const res = await h.call(key, path, { method, body });
			expect(res.status, `${path} ${await res.clone().text()}`).toBe(200);
			expect(await ownerRow(kind, id)).toBeUndefined();
		}
	});
});

describe("chia sẻ vào kho chung", () => {
	test.each([
		["study_pack", "pack-own-a", "prompt", "prm-own-a", "privatePrompts"],
		["syllabus", "tpl-own-a", "material", "mat-own-a", "privateMaterials"],
	] as const)(
		"%s phải chờ nội dung bên trong được chia sẻ trước",
		async (kind, id, innerKind, innerId, field) => {
			const refused = await share(kind, id);
			expect(refused.status).toBe(409);
			expect(await refused.json()).toMatchObject({
				[field]: [{ id: innerId }],
			});
			expect((await ownerRow(kind, id))?.sharedAt).toBeNull();
			expect((await share(innerKind, innerId)).status).toBe(200);
			expect((await share(kind, id)).status).toBe(200);
			expect((await ownerRow(kind, id))?.sharedAt).not.toBeNull();
		},
	);

	test("mục đã chia sẻ thì mọi người đọc, chỉ trung tâm sửa", async () => {
		expect((await share("vocab_deck", "deck-own-a", "ct")).status).toBe(403);
		expect((await share("vocab_deck", "deck-own-a")).status).toBe(200);
		for (const [kind, id] of [
			["vocab_deck", "deck-x"],
			["vocab_deck", "deck-a"],
			["syllabus", "syl-a"],
		] as const) {
			expect((await share(kind, id)).status, id).toBe(404);
		}
		expect(ids((await snapshotOf("ct-b")).vocabDecks ?? [])).toContain(
			"deck-own-a",
		);
		const rename = (key: string) =>
			h.call(key, "/api/kernel/vocab/decks/rename", {
				body: { deckId: "deck-own-a", title: "Tên mới" },
			});
		expect((await rename("ct")).status).toBe(403);
		expect((await rename("teacher")).status).toBe(200);
	});
});
