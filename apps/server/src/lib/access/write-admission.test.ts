import { AsyncLocalStorage } from "node:async_hooks";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { MediaStore } from "../media-store";
import { finishOrgMerge, SETTLE_MS } from "../org-merge/merge-run";
import {
	CLASS,
	PENDING,
	seedLiveClass,
} from "../org-merge/merge-scenario-fixtures";
import {
	applyMerge,
	createMergeHarness,
	type MergeHarness,
	merge,
	SOURCE,
	TARGET,
	TEACHER,
	undo,
} from "../org-merge/merge-test-fixtures";
import { admitRequests } from "./write-admission";

const PDF = new TextEncoder().encode("%PDF-1.4\n%%EOF");
const MP3 = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0, 0xff, 0xfb]);

let h: MergeHarness;
let files: Set<string>;
/** Việc gộp do một request khác làm, nên không chạy trong ngữ cảnh của request này. */
const elsewhere = AsyncLocalStorage.snapshot();
/** Việc xảy ra trong lúc file còn đang được ghi. */
let whileUploading: () => Promise<unknown>;

beforeEach(async () => {
	files = new Set();
	whileUploading = async () => undefined;
	const store: MediaStore = {
		async put(key, body) {
			await new Response(body as BodyInit).arrayBuffer();
			await whileUploading();
			files.add(key);
		},
		get: async () => null,
		delete: async (key) => void files.delete(key),
	};
	h = await createMergeHarness({
		getMaterialsStore: () => store,
		getLibraryAudioStore: () => store,
	});
	await seedLiveClass(h);
});
afterEach(() => h.close());

function upload(
	path: string,
	file: Uint8Array,
	headers: Record<string, string>,
	who = TEACHER,
) {
	return Promise.resolve(
		h.app.request(path, {
			method: "PUT",
			headers: {
				Origin: "https://lms.example.com",
				Cookie: `${h.sessionCookieName}=session-${who}`,
				"Content-Length": String(file.byteLength),
				...headers,
			},
			body: new Response(file as BodyInit).body,
			duplex: "half",
		} as RequestInit),
	);
}
const uploadToClass = () =>
	upload(`/api/classes/${CLASS}/materials/files`, PDF, {
		"Content-Type": "application/pdf",
		"X-File-Name": "bai.pdf",
	});

const rowsWithOrg = async (orgId: string) =>
	(
		await h.db
			.select()
			.from(schema.material)
			.where(eq(schema.material.orgId, orgId))
	).length;

const LOCKED = expect.objectContaining({ code: "WRITE_LOCKED" });

describe("an upload that outlives the move", () => {
	test("is stored normally when nothing moved, however long it takes", async () => {
		whileUploading = async () => {
			h.clock.now += 20 * 60_000;
		};
		const res = await uploadToClass();
		expect(res.status, await res.clone().text()).toBe(201);
		expect([files.size, await rowsWithOrg(SOURCE)]).toEqual([1, 1]);
	});

	test("ends after the merge was verified: refused, no row, no file", async () => {
		whileUploading = () => elsewhere(() => merge(h));
		const res = await uploadToClass();
		expect([res.status, await res.json()]).toEqual([423, LOCKED]);
		// Ứng dụng ở tên miền khác phải đọc được câu trả lời này.
		expect(res.headers.get("access-control-allow-origin")).toBe(
			"https://lms.example.com",
		);
		expect(files.size).toBe(0);
		expect([await rowsWithOrg(SOURCE), await rowsWithOrg(TARGET)]).toEqual([
			0, 0,
		]);
	});

	test("ends while the teacher is still locked: refused as well", async () => {
		whileUploading = async () => {
			await elsewhere(() => applyMerge(h));
			h.clock.now += 60_000;
		};
		expect((await uploadToClass()).status).toBe(423);
		expect(files.size).toBe(0);
	});

	test("the same after a take-back", async () => {
		const batchId = await merge(h);
		whileUploading = () => elsewhere(() => undo(h, batchId));
		expect((await uploadToClass()).status).toBe(423);
		expect([files.size, await rowsWithOrg(TARGET)]).toEqual([0, 0]);
	});

	describe("in another organization", () => {
		const uploadElsewhere = async () => {
			await h.addUser("stranger");
			await h.addCenter("org-other");
			await h.addMember("stranger", "org-other", "owner");
			await h.db
				.insert(schema.classTable)
				.values({ id: "other-class", orgId: "org-other", name: "Lớp khác" });
			return upload(
				"/api/classes/other-class/materials/files",
				PDF,
				{ "Content-Type": "application/pdf", "X-File-Name": "bai.pdf" },
				"stranger",
			);
		};

		test("is not refused because of a merge it has nothing to do with", async () => {
			whileUploading = () => elsewhere(() => merge(h));
			const res = await uploadElsewhere();
			expect(res.status, await res.clone().text()).toBe(201);
			expect(files.size).toBe(1);
		});

		test("is refused when the uploader's own membership moved meanwhile", async () => {
			whileUploading = async () => {
				h.clock.now += 60_000;
				await elsewhere(async () => {
					await h.db
						.update(schema.membership)
						.set({ orgId: TARGET })
						.where(eq(schema.membership.userId, "stranger"));
				});
			};
			expect((await uploadElsewhere()).status).toBe(423);
			expect(files.size).toBe(0);
		});
	});

	test("a route that only stores a file is covered too", async () => {
		whileUploading = () => elsewhere(() => merge(h));
		const res = await upload("/api/assignments/audio", MP3, {
			"Content-Type": "audio/mpeg",
			"X-File-Name": "nghe.mp3",
		});
		expect([res.status, files.size]).toEqual([423, 0]);
	});
});

describe("a slow write by somebody who is not locked", () => {
	const answer = (orgId: string) =>
		h.request(
			`user-${PENDING}`,
			"/api/student/assignments/live-assignment/quiz/start",
			{
				body: {},
				headers: { "x-student-org-id": orgId },
			},
		);

	/** Một request chỉ ghi một dòng, sau khi `wait` xong. */
	const slowWrite = (wait: () => Promise<unknown>) =>
		new Hono()
			.use(admitRequests(() => h.clock.now))
			.post("/", async (c) => {
				await wait();
				try {
					await h.db.insert(schema.notif).values({
						id: "late",
						orgId: SOURCE,
						text: "Ghi muộn",
					});
				} catch {
					return c.json({ error: "swallowed" }, 500);
				}
				return c.json({}, 201);
			})
			.request("/", { method: "POST" });
	const late = async () =>
		(await h.db.select().from(schema.notif)).map(({ orgId }) => orgId);

	test("is refused once the late rows may already have been collected", async () => {
		const res = await slowWrite(() => elsewhere(() => merge(h)));
		expect([res.status, await res.json()]).toEqual([423, LOCKED]);
		expect(await late()).toEqual([]);
	});

	test("is accepted, then collected, while the merge still waits for late rows", async () => {
		let batchId = "";
		const res = await slowWrite(() =>
			elsewhere(async () => {
				batchId = await applyMerge(h);
				h.clock.now += 60_000;
			}),
		);
		expect(res.status).toBe(201);
		h.clock.now += SETTLE_MS;
		await finishOrgMerge(h.db, batchId, new Date(h.clock.now));
		expect(await late()).toEqual([TARGET]);
	});

	test("an ordinary write asks the database nothing more", async () => {
		h.interruptBefore(/FROM org_merge_batch b/, async () => undefined);
		expect((await answer(SOURCE)).status).toBeLessThan(300);
		expect(h.isInterruptionPending()).toBe(true);
	});
});
