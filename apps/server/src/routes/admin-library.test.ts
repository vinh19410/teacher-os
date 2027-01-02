import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	ASSIGNMENT_IMAGE_UPLOAD_MAX_BYTES,
	EXERCISE_AUDIO_ERROR_CODES,
	EXERCISE_IMAGE_ERROR_CODES,
	EXERCISE_STATUS_ERROR_CODES,
	type LibraryExerciseView,
} from "@teacher-os/api/contracts";
import {
	LIBRARY_AUDIO_MAX_BYTES,
	LIBRARY_ERROR_CODES,
	LIBRARY_READING_TYPES,
	type LibraryPartInput,
	libraryPartUpsertSchema,
	libraryTestListItemSchema,
	libraryTestListPageResponseSchema,
	validatePartForReady,
} from "@teacher-os/api/library-contracts";
import * as schema from "@teacher-os/db/schema/index";
import {
	libraryTest,
	libraryTestPart,
} from "@teacher-os/db/schema/library-test";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import { MediaSizeMismatchError, type MediaStore } from "../lib/media-store";
import type { ReadingIllustrationGenerator } from "../lib/study-pack/reading-image-generator";
import { assignStudyPackToClass } from "../lib/study-pack-assign";
import { materializePrompts } from "../lib/study-pack-clone";
import { mp3Bytes, mp4Bytes } from "../lib/test-media-fixtures";
import { createFakeReadingIllustrationGenerator } from "../lib/vocab/fake-image-generator";
import type { SessionUser } from "../session";

/**
 * Plan #413 phase 3 — route CRUD `/api/admin/library` (header + parts).
 * Ma trận role: chỉ admin (role admin ∧ verified ∧ email ∈ allowlist) qua
 * được requireAdmin; mọi write phải mang Origin thuộc adminOrigins (CSRF)
 * và Content-Type JSON (trừ upload audio raw — file test riêng).
 */

const ADMIN_ORIGIN = "http://localhost:8004";
const TEACHER_ORIGIN = "http://localhost:8001";
const ADMIN_EMAILS = ["root@test.local", "root2@test.local"];
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const SESSIONS: Record<string, SessionUser | null> = {
	admin: {
		userId: "u-admin",
		userName: "Root",
		email: "root@test.local",
		emailVerified: true,
		role: "admin",
	},
	"admin-unverified": {
		userId: "u-admin2",
		userName: "Root2",
		email: "root2@test.local",
		emailVerified: false,
		role: "admin",
	},
	"admin-outside": {
		userId: "u-stranger",
		userName: "Stranger",
		email: "stranger@test.local",
		emailVerified: true,
		role: "admin",
	},
	teacher: {
		userId: "u-teacher",
		userName: "Teacher",
		email: "teacher@test.local",
		emailVerified: true,
		role: "teacher",
	},
	student: {
		userId: "u-student",
		userName: "Student",
		email: "student@test.local",
		emailVerified: true,
		role: "student",
	},
};

interface ReqOptions {
	user?: keyof typeof SESSIONS;
	body?: unknown;
	/** Mặc định ADMIN_ORIGIN cho mọi request; null = không gửi Origin. */
	origin?: string | null;
	contentType?: string | null;
}

function makeRequest(app: ServerApp, method: string, path: string) {
	return async (options: ReqOptions = {}): Promise<Response> => {
		const headers: Record<string, string> = {};
		headers.origin =
			options.origin === null ? "" : (options.origin ?? ADMIN_ORIGIN);
		if (options.origin === null) delete headers.origin;
		if (options.contentType !== null) {
			headers["content-type"] =
				options.contentType ??
				(options.body !== undefined ? "application/json" : "");
			if (!headers["content-type"]) delete headers["content-type"];
		}
		if (options.user !== undefined) {
			headers.cookie = "better-auth.session_token=t";
			headers["x-test-user"] = options.user;
		}
		return app.request(path, {
			method,
			headers,
			body:
				options.body === undefined ? undefined : JSON.stringify(options.body),
		});
	};
}

async function countTests(db: Db): Promise<number> {
	const rows = await db.select({ id: libraryTest.id }).from(libraryTest);
	return rows.length;
}

describe("admin library CRUD (/api/admin/library)", () => {
	let app: ServerApp;
	let db: Db;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const libsql = drizzle(client, { schema });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
		db = libsql as unknown as Db;

		app = buildApp({
			getDb: () => db,
			authHandler: () => new Response(null, { status: 404 }),
			corsOrigin: [TEACHER_ORIGIN],
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (SESSIONS[key] ?? null) : null;
			},
			adminEmails: ADMIN_EMAILS,
			adminOrigins: [ADMIN_ORIGIN],
		});
	});

	test("ma trận role trên POST /tests — chỉ admin hợp lệ ghi được", async () => {
		const post = makeRequest(app, "POST", "/api/admin/library/tests");
		const body = {
			title: "IELTS Reading Mock 1",
			skill: "reading",
		};

		const denied: Array<[string | undefined, number]> = [
			[undefined, 401],
			["teacher", 403],
			["student", 403],
			["admin-unverified", 403],
			["admin-outside", 403],
		];
		for (const [user, status] of denied) {
			const res = await post({ user, body });
			expect(res.status, `user=${user}`).toBe(status);
		}
		// Không request nào trong ma trận từ chối được ghi xuống DB.
		expect(await countTests(db)).toBe(0);

		const ok = await post({ user: "admin", body });
		expect(ok.status).toBe(201);
		const created = (await ok.json()) as { id: string };
		expect(created.id).toBeTruthy();
		expect(await countTests(db)).toBe(1);
		const [row] = await db
			.select()
			.from(libraryTest)
			.where(eq(libraryTest.id, created.id));
		expect(row?.status).toBe("draft");
		expect(row?.skill).toBe("reading");
		expect(row?.timeLimitSeconds).toBe(3600);
		expect(row?.createdBy).toBe("u-admin");
	});

	test("CSRF: Origin ngoài adminOrigins hoặc thiếu Origin → 403; content-type không JSON → 415", async () => {
		const post = makeRequest(app, "POST", "/api/admin/library/tests");
		const body = { title: "X", skill: "listening" };
		const rowsBefore = await countTests(db);

		const wrongOrigin = await post({
			user: "admin",
			body,
			origin: TEACHER_ORIGIN,
		});
		expect(wrongOrigin.status).toBe(403);

		const noOrigin = await post({ user: "admin", body, origin: null });
		expect(noOrigin.status).toBe(403);

		const formPost = await post({
			user: "admin",
			body,
			contentType: "text/plain",
		});
		expect(formPost.status).toBe(415);

		expect(await countTests(db)).toBe(rowsBefore);
	});

	test("PATCH gửi `skill` → 400 SKILL_IMMUTABLE, header không đổi", async () => {
		const [seeded] = await db
			.insert(libraryTest)
			.values({
				id: "lt-skill",
				title: "Listening Mock",
				skill: "listening",
				status: "draft",
				createdBy: "u-admin",
			})
			.returning({ id: libraryTest.id });

		const patch = makeRequest(
			app,
			"PATCH",
			"/api/admin/library/tests/lt-skill",
		);
		const res = await patch({
			user: "admin",
			body: { skill: "reading", title: "Hacked" },
		});
		expect(res.status).toBe(400);
		const payload = (await res.json()) as { code?: string };
		expect(payload.code).toBe("SKILL_IMMUTABLE");
		expect(LIBRARY_ERROR_CODES).toContain("SKILL_IMMUTABLE");

		const [row] = await db
			.select()
			.from(libraryTest)
			.where(eq(libraryTest.id, "lt-skill"));
		expect(row?.title).toBe("Listening Mock");
		expect(row?.skill).toBe("listening");
		expect(seeded).toBeTruthy();
	});

	test("GET /tests: sort updatedAt desc + partCount/questionCount/hasAllAudio + filter skill/status/q", async () => {
		// Seed trực tiếp để khống chế updatedAt và thống kê parts.
		await db.insert(libraryTest).values([
			{
				id: "lt-read-list",
				title: "Reading Bank A",
				description: "đề đọc",
				skill: "reading",
				status: "ready",
				createdBy: "u-admin",
				updatedAt: new Date(1000),
			},
			{
				id: "lt-listen-list",
				title: "Listening Bank B",
				skill: "listening",
				status: "draft",
				createdBy: "u-admin",
				updatedAt: new Date(2000),
			},
		]);
		await db.insert(libraryTestPart).values([
			{
				id: "ltp-r1",
				testId: "lt-read-list",
				part: "p1",
				type: "tfng",
				title: "Passage 1",
				band: "7.0",
				questions: JSON.stringify([
					{ stem: "Q1", answer: "TRUE", alts: "" },
					{ stem: "Q2", answer: "FALSE", alts: "" },
				]),
				updatedAt: new Date(1000),
			},
			{
				id: "ltp-r2",
				testId: "lt-read-list",
				part: "p2",
				type: "headings",
				title: "Passage 2",
				band: "7.0",
				questions: JSON.stringify([{ stem: "Q1", answer: "i", alts: "" }]),
				optionBank: JSON.stringify(["i", "ii", "iii"]),
				updatedAt: new Date(1000),
			},
			{
				// Listening mới upload 1/4 audio → hasAllAudio = false.
				id: "ltp-s1",
				testId: "lt-listen-list",
				part: "s1",
				type: "form",
				title: "Section 1",
				band: "6.5",
				questions: JSON.stringify([{ stem: "Q1", answer: "1", alts: "" }]),
				audioKey: "library/lt-listen-list/s1/uuid-a",
				audioName: "s1.mp3",
				audioContentType: "audio/mpeg",
				audioSize: 123,
				updatedAt: new Date(2000),
			},
		]);

		const get = makeRequest(app, "GET", "/api/admin/library/tests");
		const res = await get({ user: "admin" });
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toBe("no-store");
		const payload = (await res.json()) as {
			tests: Array<{
				id: string;
				partCount: number;
				questionCount: number;
				hasAllAudio: boolean;
				skill: string;
				status: string;
				updatedAt: string;
			}>;
		};
		// Sort updatedAt desc: cặp seed trực tiếp giữ tương đối 2000 > 1000
		// (hai row tự tạo trước đó có updatedAt mới hơn nhưng vị trí không
		// khẳng định cứng).
		const ids = payload.tests.map((t) => t.id);
		expect(ids).toHaveLength(4);
		expect(ids.slice(-2)).toEqual(["lt-listen-list", "lt-read-list"]);
		const listen = payload.tests.find((t) => t.id === "lt-listen-list");
		expect(listen?.partCount).toBe(1);
		expect(listen?.questionCount).toBe(1);
		expect(listen?.hasAllAudio).toBe(false);
		const read = payload.tests.find((t) => t.id === "lt-read-list");
		expect(read?.partCount).toBe(2);
		expect(read?.questionCount).toBe(3);
		expect(read?.hasAllAudio).toBe(true);

		const filtered = await app.request(
			"/api/admin/library/tests?skill=listening&status=draft&q=bank",
			{ headers: authHeaders("admin") },
		);
		expect(filtered.status).toBe(200);
		expect(filtered.headers.get("cache-control")).toBe("no-store");
		const filteredPayload = (await filtered.json()) as {
			tests: Array<{ id: string }>;
		};
		expect(filteredPayload.tests.map((t) => t.id)).toEqual(["lt-listen-list"]);

		const badSkill = await app.request(
			"/api/admin/library/tests?skill=speaking",
			{ headers: authHeaders("admin") },
		);
		expect(badSkill.status).toBe(400);
	});

	test("GET /tests/:id: detail + parts DTO, không lộ audioKey; 404 TEST_NOT_FOUND", async () => {
		const res = await app.request("/api/admin/library/tests/lt-listen-list", {
			headers: authHeaders("admin"),
		});
		expect(res.status).toBe(200);
		const raw = await res.text();
		expect(raw).not.toContain("audioKey");
		const detail = JSON.parse(raw) as {
			id: string;
			parts: Array<{
				part: string;
				questions: unknown[];
				optionBank: string[];
				audio: {
					name: string;
					type: string;
					size: number;
					uploadedAt: string;
				} | null;
				updatedAt: string;
			}>;
			updatedAt: string;
		};
		expect(detail.parts).toHaveLength(1);
		expect(detail.parts[0]?.part).toBe("s1");
		expect(detail.parts[0]?.questions).toHaveLength(1);
		expect(detail.parts[0]?.audio).toMatchObject({
			name: "s1.mp3",
			type: "audio/mpeg",
			size: 123,
		});

		const missing = await app.request("/api/admin/library/tests/nope", {
			headers: authHeaders("admin"),
		});
		expect(missing.status).toBe(404);
		const missingPayload = (await missing.json()) as { code?: string };
		expect(missingPayload.code).toBe("TEST_NOT_FOUND");
	});

	test("PATCH header fields → 200 detail mới; strict body lạ → 400", async () => {
		const patch = makeRequest(
			app,
			"PATCH",
			"/api/admin/library/tests/lt-skill",
		);
		const res = await patch({
			user: "admin",
			body: { title: "Listening Mock v2", timeLimitSeconds: 1800 },
		});
		expect(res.status).toBe(200);
		const detail = (await res.json()) as {
			title: string;
			timeLimitSeconds: number;
		};
		expect(detail.title).toBe("Listening Mock v2");
		expect(detail.timeLimitSeconds).toBe(1800);

		const bad = await patch({ user: "admin", body: { nope: 1 } });
		expect(bad.status).toBe(400);

		const missing = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/tests/nope",
		)({
			user: "admin",
			body: { title: "X" },
		});
		expect(missing.status).toBe(404);
	});

	test("PATCH status ready khi đề rỗng (0 part) → 400 NOT_READY với issue parts", async () => {
		const res = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/tests/lt-skill",
		)({
			user: "admin",
			body: { status: "ready" },
		});
		expect(res.status).toBe(400);
		const payload = (await res.json()) as {
			code?: string;
			issues?: Array<{ path: string; message: string }>;
		};
		expect(payload.code).toBe("NOT_READY");
		expect(payload.issues).toContainEqual({
			path: "parts",
			message: "at least one part is required",
		});
		const [row] = await db
			.select()
			.from(libraryTest)
			.where(eq(libraryTest.id, "lt-skill"));
		expect(row?.status).toBe("draft");
	});

	test("PATCH status ready khi đề đủ điều kiện → 200 + row ready; draft hạ xuống được", async () => {
		// Điền đủ 4 slot hợp lệ cho listening — type theo catalog từng slot
		// (ASSIGNMENT_PART_TYPES); s2 match2 bankable cần optionBank ≥ 2 và
		// answer nằm trong bank.
		const slotTypes: Record<string, string> = {
			s1: "form",
			s2: "match2",
			s3: "mcq3",
			s4: "notes",
		};
		for (const slot of ["s1", "s2", "s3", "s4"]) {
			const res = await makeRequest(
				app,
				"PUT",
				`/api/admin/library/tests/lt-skill/parts/${slot}`,
			)({
				user: "admin",
				body: {
					part: slot,
					type: slotTypes[slot],
					title: `Section ${slot}`,
					band: "6.5",
					source: "",
					intro: "",
					passage: "",
					transcript: "<p>Transcript</p>",
					imageUrl: "",
					questions: [
						{
							stem: "Q1",
							answer: slot === "s2" || slot === "s3" ? "A" : "1",
							alts: "",
						},
					],
					optionBank: slot === "s2" ? ["A", "B", "C"] : [],
					note: "",
				},
			});
			expect(res.status, `slot=${slot}`).toBe(200);
		}
		// Listening ready cần audioName mọi part — seed trực tiếp cột audio
		// (route audio nằm ở file test riêng).
		for (const slot of ["s1", "s2", "s3", "s4"]) {
			await db
				.update(libraryTestPart)
				.set({
					audioKey: `library/lt-skill/${slot}/seed`,
					audioName: `${slot}.mp3`,
					audioContentType: "audio/mpeg",
					audioSize: 1,
				})
				.where(
					and(
						eq(libraryTestPart.testId, "lt-skill"),
						eq(libraryTestPart.part, slot),
					),
				);
		}
		const ready = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/tests/lt-skill",
		)({
			user: "admin",
			body: { status: "ready" },
		});
		expect(ready.status).toBe(200);
		const [row] = await db
			.select()
			.from(libraryTest)
			.where(eq(libraryTest.id, "lt-skill"));
		expect(row?.status).toBe("ready");

		const back = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/tests/lt-skill",
		)({
			user: "admin",
			body: { status: "draft" },
		});
		expect(back.status).toBe(200);
		const [row2] = await db
			.select()
			.from(libraryTest)
			.where(eq(libraryTest.id, "lt-skill"));
		expect(row2?.status).toBe("draft");
	});

	test("PATCH status ready đề reading chỉ có 1 part hợp lệ (p1 only hoặc p2 only) → 200 ready", async () => {
		for (const slot of ["p1", "p2"] as const) {
			const testId = `lt-read-1part-${slot}`;
			await db.insert(libraryTest).values({
				id: testId,
				title: `Reading 1-part (${slot})`,
				skill: "reading",
				status: "draft",
				createdBy: "u-admin",
			});
			const putRes = await makeRequest(
				app,
				"PUT",
				`/api/admin/library/tests/${testId}/parts/${slot}`,
			)({
				user: "admin",
				body: {
					part: slot,
					type: "tfng",
					title: `Passage ${slot}`,
					band: "6.5",
					source: "",
					intro: "",
					passage: "<p>Valid reading passage</p>",
					transcript: "",
					imageUrl: "",
					questions: [{ stem: "Statement 1", answer: "TRUE", alts: "" }],
					optionBank: [],
					note: "",
				},
			});
			expect(putRes.status, `PUT ${slot}`).toBe(200);

			const readyRes = await makeRequest(
				app,
				"PATCH",
				`/api/admin/library/tests/${testId}`,
			)({
				user: "admin",
				body: { status: "ready" },
			});
			expect(readyRes.status, `PATCH ready ${slot}`).toBe(200);
			const detail = (await readyRes.json()) as { status?: string };
			expect(detail.status).toBe("ready");

			const [row] = await db
				.select()
				.from(libraryTest)
				.where(eq(libraryTest.id, testId));
			expect(row?.status).toBe("ready");
		}
	});

	test("PATCH status ready đề listening chỉ có 1 part hợp lệ (s1 + audio + câu hỏi) → 200 ready", async () => {
		const testId = "lt-listen-1part-s1";
		await db.insert(libraryTest).values({
			id: testId,
			title: "Listening 1-part (s1)",
			skill: "listening",
			status: "draft",
			createdBy: "u-admin",
		});
		const putRes = await makeRequest(
			app,
			"PUT",
			`/api/admin/library/tests/${testId}/parts/s1`,
		)({
			user: "admin",
			body: validPartBody("s1"),
		});
		expect(putRes.status).toBe(200);
		await db
			.update(libraryTestPart)
			.set({
				audioKey: `library/${testId}/s1/seed`,
				audioName: "s1.mp3",
				audioContentType: "audio/mpeg",
				audioSize: 1,
			})
			.where(
				and(eq(libraryTestPart.testId, testId), eq(libraryTestPart.part, "s1")),
			);

		const readyRes = await makeRequest(
			app,
			"PATCH",
			`/api/admin/library/tests/${testId}`,
		)({
			user: "admin",
			body: { status: "ready" },
		});
		expect(readyRes.status).toBe(200);
		const detail = (await readyRes.json()) as { status?: string };
		expect(detail.status).toBe("ready");

		const [row] = await db
			.select()
			.from(libraryTest)
			.where(eq(libraryTest.id, testId));
		expect(row?.status).toBe("ready");
	});

	test("PATCH status ready đề reading có p1 hợp lệ + p2 thiếu passage → 400 NOT_READY với parts.p2.passage", async () => {
		const testId = "lt-read-partial-invalid";
		await db.insert(libraryTest).values({
			id: testId,
			title: "Reading partial invalid",
			skill: "reading",
			status: "draft",
			createdBy: "u-admin",
		});
		const p1Res = await makeRequest(
			app,
			"PUT",
			`/api/admin/library/tests/${testId}/parts/p1`,
		)({
			user: "admin",
			body: {
				part: "p1",
				type: "tfng",
				title: "Passage 1",
				band: "6.5",
				source: "",
				intro: "",
				passage: "<p>Valid passage 1</p>",
				transcript: "",
				imageUrl: "",
				questions: [{ stem: "Q1", answer: "TRUE", alts: "" }],
				optionBank: [],
				note: "",
			},
		});
		expect(p1Res.status).toBe(200);

		const p2Res = await makeRequest(
			app,
			"PUT",
			`/api/admin/library/tests/${testId}/parts/p2`,
		)({
			user: "admin",
			body: {
				part: "p2",
				type: "tfng",
				title: "Passage 2",
				band: "6.5",
				source: "",
				intro: "",
				passage: "",
				transcript: "",
				imageUrl: "",
				questions: [{ stem: "Q2", answer: "FALSE", alts: "" }],
				optionBank: [],
				note: "",
			},
		});
		expect(p2Res.status).toBe(200);

		const readyRes = await makeRequest(
			app,
			"PATCH",
			`/api/admin/library/tests/${testId}`,
		)({
			user: "admin",
			body: { status: "ready" },
		});
		expect(readyRes.status).toBe(400);
		const payload = (await readyRes.json()) as {
			code?: string;
			issues?: Array<{ path: string; message: string }>;
		};
		expect(payload.code).toBe("NOT_READY");
		expect((payload.issues ?? []).map((i) => i.path)).toContain(
			"parts.p2.passage",
		);
		const [row] = await db
			.select()
			.from(libraryTest)
			.where(eq(libraryTest.id, testId));
		expect(row?.status).toBe("draft");
	});

	test("PATCH status ready với cột questions corrupt → 400 NOT_READY kèm lý do, không 500", async () => {
		// JSON hợp lệ nhưng phần tử sai schema (stem phải là string) — seed
		// trực tiếp cột để mô phỏng dữ liệu ghi ngoài luồng (issue #426 F1).
		await db.insert(libraryTest).values({
			id: "lt-corrupt-q",
			title: "Corrupt Questions",
			skill: "reading",
			status: "draft",
			createdBy: "u-admin",
			updatedAt: new Date(3000),
		});
		await db.insert(libraryTestPart).values({
			id: "ltp-corrupt-q",
			testId: "lt-corrupt-q",
			part: "p1",
			type: "tfng",
			title: "Passage 1",
			band: "7.0",
			passage: "<p>P</p>",
			questions: JSON.stringify([{ stem: 123, answer: "TRUE", alts: "" }]),
			updatedAt: new Date(3000),
		});

		const ready = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/tests/lt-corrupt-q",
		)({ user: "admin", body: { status: "ready" } });
		// Bug cũ: cast mù `as LibraryPartInput["questions"]` → q.stem.trim()
		// TypeError → 500. Đúng: fail-soft → chặn NOT_READY có cấu trúc.
		expect(ready.status).toBe(400);
		const payload = (await ready.json()) as {
			code?: string;
			issues?: Array<{ path: string; message: string }>;
		};
		expect(payload.code).toBe("NOT_READY");
		expect((payload.issues ?? []).map((i) => i.path)).toContain(
			"parts.p1.questions",
		);

		// Biến thể thứ hai: phần tử không phải object.
		await db
			.update(libraryTestPart)
			.set({ questions: JSON.stringify(["x"]) })
			.where(
				and(
					eq(libraryTestPart.testId, "lt-corrupt-q"),
					eq(libraryTestPart.part, "p1"),
				),
			);
		const again = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/tests/lt-corrupt-q",
		)({ user: "admin", body: { status: "ready" } });
		expect(again.status).toBe(400);
		const againPayload = (await again.json()) as { code?: string };
		expect(againPayload.code).toBe("NOT_READY");
	});

	test("PUT part: slot ngoài preset → 404 PART_NOT_FOUND; body.part lệch URL → 400", async () => {
		const wrongSlot = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-skill/parts/p1",
		)({ user: "admin", body: validPartBody("p1") });
		expect(wrongSlot.status).toBe(404);
		const payload = (await wrongSlot.json()) as { code?: string };
		expect(payload.code).toBe("PART_NOT_FOUND");

		const mismatch = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-skill/parts/s1",
		)({ user: "admin", body: validPartBody("s2") });
		expect(mismatch.status).toBe(400);
	});

	test("PUT part cập nhật nội dung nhưng GIỮ audio có sẵn", async () => {
		await db.insert(libraryTest).values({
			id: "lt-keep",
			title: "Keep Audio",
			skill: "listening",
			status: "draft",
			createdBy: "u-admin",
		});
		await db.insert(libraryTestPart).values({
			id: "ltp-keep",
			testId: "lt-keep",
			part: "s4",
			type: "form",
			title: "Old",
			band: "6.0",
			questions: "[]",
			audioKey: "library/lt-keep/s4/keep",
			audioName: "keep.mp3",
			audioContentType: "audio/mpeg",
			audioSize: 9,
			updatedAt: new Date(1000),
		});
		const res = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-keep/parts/s4",
		)({ user: "admin", body: validPartBody("s4", { title: "Section 4 mới" }) });
		expect(res.status).toBe(200);
		const payload = (await res.json()) as {
			part: { title: string; audio: { name: string } | null };
		};
		expect(payload.part.title).toBe("Section 4 mới");
		expect(payload.part.audio?.name).toBe("keep.mp3");
		const [row] = await db
			.select()
			.from(libraryTestPart)
			.where(
				and(
					eq(libraryTestPart.testId, "lt-keep"),
					eq(libraryTestPart.part, "s4"),
				),
			);
		expect(row?.audioKey).toBe("library/lt-keep/s4/keep");
		expect(row?.questions ? JSON.parse(row.questions) : []).toHaveLength(1);
	});

	test("PUT part trên test ready: nội dung thiếu → 400 NOT_READY; đạt → 200", async () => {
		await db
			.update(libraryTest)
			.set({ status: "ready" })
			.where(eq(libraryTest.id, "lt-skill"));

		const invalid = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-skill/parts/s1",
		)({
			user: "admin",
			body: validPartBody("s1", {
				questions: [{ stem: "", answer: "", alts: "" }],
			}),
		});
		expect(invalid.status).toBe(400);
		const payload = (await invalid.json()) as {
			code?: string;
			issues?: Array<{ path: string }>;
		};
		expect(payload.code).toBe("NOT_READY");
		expect(payload.issues?.some((i) => i.path === "questions")).toBe(true);

		const valid = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-skill/parts/s1",
		)({ user: "admin", body: validPartBody("s1", { title: "S1 valid" }) });
		expect(valid.status).toBe(200);

		// Trả draft lại cho các test sau.
		await db
			.update(libraryTest)
			.set({ status: "draft" })
			.where(eq(libraryTest.id, "lt-skill"));
	});

	test("DELETE part: ready → 409 giữ row; draft → 200 xoá row", async () => {
		await db
			.update(libraryTest)
			.set({ status: "ready" })
			.where(eq(libraryTest.id, "lt-skill"));
		const locked = await makeRequest(
			app,
			"DELETE",
			"/api/admin/library/tests/lt-skill/parts/s1",
		)({ user: "admin" });
		expect(locked.status).toBe(409);
		expect(
			await db
				.select()
				.from(libraryTestPart)
				.where(
					and(
						eq(libraryTestPart.testId, "lt-skill"),
						eq(libraryTestPart.part, "s1"),
					),
				),
		).toHaveLength(1);

		await db
			.update(libraryTest)
			.set({ status: "draft" })
			.where(eq(libraryTest.id, "lt-skill"));
		const ok = await makeRequest(
			app,
			"DELETE",
			"/api/admin/library/tests/lt-skill/parts/s1",
		)({ user: "admin" });
		expect(ok.status).toBe(200);
		expect(
			await db
				.select()
				.from(libraryTestPart)
				.where(
					and(
						eq(libraryTestPart.testId, "lt-skill"),
						eq(libraryTestPart.part, "s1"),
					),
				),
		).toHaveLength(0);

		const missing = await makeRequest(
			app,
			"DELETE",
			"/api/admin/library/tests/lt-skill/parts/s1",
		)({ user: "admin" });
		expect(missing.status).toBe(404);
	});

	test("DELETE test: xoá header + cascade parts trong một batch; 404 lần 2", async () => {
		const parts = await db
			.select({ id: libraryTestPart.id })
			.from(libraryTestPart)
			.where(eq(libraryTestPart.testId, "lt-skill"));
		expect(parts.length).toBeGreaterThan(0);

		const res = await makeRequest(
			app,
			"DELETE",
			"/api/admin/library/tests/lt-skill",
		)({
			user: "admin",
		});
		expect(res.status).toBe(200);
		expect(
			await db.select().from(libraryTest).where(eq(libraryTest.id, "lt-skill")),
		).toHaveLength(0);
		expect(
			await db
				.select()
				.from(libraryTestPart)
				.where(eq(libraryTestPart.testId, "lt-skill")),
		).toHaveLength(0);

		const again = await makeRequest(
			app,
			"DELETE",
			"/api/admin/library/tests/lt-skill",
		)({
			user: "admin",
		});
		expect(again.status).toBe(404);
	});
	describe("PUT part — question groups", () => {
		function seedGroupsTest() {
			return db.insert(libraryTest).values({
				id: "lt-groups",
				title: "Reading Groups Mock",
				skill: "reading",
				status: "draft",
				createdBy: "u-admin",
			});
		}

		/** Reading p1: tfng 0..2 + summary inline 3..4 — mọi luật tầng nhóm
		 * (contiguous, cover, type khớp nhóm đầu, cloze marker) đều đạt. */
		function groupsPartBody(
			overrides: Record<string, unknown> = {},
		): Record<string, unknown> {
			return {
				part: "p1",
				type: "tfng",
				title: "Passage 1",
				band: "6.5",
				source: "",
				intro: "",
				passage: "<p>Passage about cranberry bogs</p>",
				transcript: "",
				imageUrl: "",
				questions: [
					{ stem: "The bogs are flooded in winter.", answer: "TRUE", alts: "" },
					{ stem: "Growers harvest by hand.", answer: "FALSE", alts: "" },
					{
						stem: "The bog is drained each spring.",
						answer: "NOT GIVEN",
						alts: "",
					},
					{ stem: "Growers ____ the bogs.", answer: "flood", alts: "" },
					{ stem: "Berries ripen ____ autumn.", answer: "in", alts: "" },
				],
				optionBank: [],
				note: "",
				groups: [
					{
						id: "g-tfng",
						type: "tfng",
						instruction: "<p>TRUE / FALSE / NOT GIVEN</p>",
						startIndex: 0,
						count: 3,
					},
					{
						id: "g-summary",
						type: "summary",
						instruction: "<p>Complete the summary</p>",
						startIndex: 3,
						count: 2,
						answersInline: true,
					},
				],
				...overrides,
			};
		}

		test("lưu groups hợp lệ → 200, DTO trả lại đúng nhóm", async () => {
			await seedGroupsTest();
			const res = await makeRequest(
				app,
				"PUT",
				"/api/admin/library/tests/lt-groups/parts/p1",
			)({ user: "admin", body: groupsPartBody() });
			expect(res.status).toBe(200);
			const { part } = (await res.json()) as {
				part: { groups: Array<{ count: number }> };
			};
			expect(part.groups).toHaveLength(2);
			expect(part.groups[1]?.count).toBe(2);
		});

		test("GET chi tiết đề → part p1 có groups y hệt payload", async () => {
			const res = await app.request("/api/admin/library/tests/lt-groups", {
				headers: authHeaders("admin"),
			});
			expect(res.status).toBe(200);
			const detail = (await res.json()) as {
				parts: Array<{ part: string; groups: unknown[] }>;
			};
			const p1 = detail.parts.find((p) => p.part === "p1");
			// Round-trip bơm default của group schema (optionBank/flags).
			const [g1, g2] = groupsPartBody().groups as Array<
				Record<string, unknown>
			>;
			expect(p1?.groups).toEqual([
				{
					...g1,
					optionBank: [],
					answersInline: false,
					splitContent: false,
					dragDrop: false,
				},
				{ ...g2, optionBank: [], splitContent: false, dragDrop: false },
			]);
		});

		test("dải hở giữa hai nhóm → 400 invalid body", async () => {
			const [g1, g2] = groupsPartBody().groups as Array<
				Record<string, unknown>
			>;
			const res = await makeRequest(
				app,
				"PUT",
				"/api/admin/library/tests/lt-groups/parts/p1",
			)({
				user: "admin",
				body: groupsPartBody({
					groups: [
						g1,
						{ ...g2, startIndex: 4 }, // bỏ trống câu 3 — không contiguous
					],
				}),
			});
			expect(res.status).toBe(400);
			expect(await res.json()).toEqual({ error: "invalid body" });
		});

		test("payload không có groups (đề cũ) → 200, part.groups là []", async () => {
			const legacy = groupsPartBody();
			delete legacy.groups;
			const res = await makeRequest(
				app,
				"PUT",
				"/api/admin/library/tests/lt-groups/parts/p1",
			)({ user: "admin", body: legacy });
			expect(res.status).toBe(200);
			const { part } = (await res.json()) as { part: { groups: unknown[] } };
			expect(part.groups).toEqual([]);
		});

		test("đề ready: nhóm inline thiếu marker `____` → 400 NOT_READY path questions.3.stem", async () => {
			await db
				.update(libraryTest)
				.set({ status: "ready" })
				.where(eq(libraryTest.id, "lt-groups"));
			const [q1, q2, q3, , q5] = groupsPartBody().questions as Array<
				Record<string, unknown>
			>;
			const res = await makeRequest(
				app,
				"PUT",
				"/api/admin/library/tests/lt-groups/parts/p1",
			)({
				user: "admin",
				body: groupsPartBody({
					questions: [
						q1,
						q2,
						q3,
						// Câu 4 (index 3) trong nhóm inline mà thiếu marker.
						{ stem: "Growers flood the bogs.", answer: "flood", alts: "" },
						q5,
					],
				}),
			});
			expect(res.status).toBe(400);
			const payload = (await res.json()) as {
				code?: string;
				issues?: Array<{ path: string }>;
			};
			expect(payload.code).toBe("NOT_READY");
			expect(payload.issues?.some((i) => i.path === "questions.3.stem")).toBe(
				true,
			);

			// Trả draft lại cho các test sau.
			await db
				.update(libraryTest)
				.set({ status: "draft" })
				.where(eq(libraryTest.id, "lt-groups"));
		});
	});
});

function authHeaders(user: keyof typeof SESSIONS): Record<string, string> {
	return {
		origin: ADMIN_ORIGIN,
		cookie: "better-auth.session_token=t",
		"x-test-user": user,
	};
}

function validPartBody(
	part: string,
	overrides: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		part,
		type: "form",
		title: `Section ${part}`,
		band: "6.5",
		source: "",
		intro: "",
		passage: "",
		transcript: "<p>Transcript</p>",
		imageUrl: "",
		questions: [{ stem: "Q1", answer: "1", alts: "" }],
		optionBank: [],
		note: "",
		...overrides,
	};
}

describe("groups corrupt guard (#425)", () => {
	// Harness tự chứa (DB in-memory riêng) — describe này nằm ngoài scope
	// `app`/`db` của describe chính.
	let app: ServerApp;
	let db: Db;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const libsql = drizzle(client, { schema });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
		db = libsql as unknown as Db;

		app = buildApp({
			getDb: () => db,
			authHandler: () => new Response(null, { status: 404 }),
			corsOrigin: [TEACHER_ORIGIN],
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (SESSIONS[key] ?? null) : null;
			},
			adminEmails: ADMIN_EMAILS,
			adminOrigins: [ADMIN_ORIGIN],
		});
	});

	/** Seed test + part với cột groups corrupt (`{broken json`) hoặc sạch. */
	async function seedGuardFixture(
		id: string,
		opts: { corrupt: boolean; status?: "draft" | "ready" } = {
			corrupt: true,
		},
	) {
		await db.insert(libraryTest).values({
			id,
			title: "Groups Corrupt Guard",
			skill: "reading",
			status: opts.status ?? "draft",
			createdBy: "u-admin",
		});
		await db.insert(libraryTestPart).values({
			id: `ltp-${id}`,
			testId: id,
			part: "p1",
			type: "tfng",
			title: "Passage 1",
			band: "6.5",
			questions: JSON.stringify([
				{ stem: "The bogs are flooded in winter.", answer: "TRUE", alts: "" },
				{ stem: "Growers harvest by hand.", answer: "FALSE", alts: "" },
			]),
			groups: opts.corrupt ? "{broken json" : "[]",
			updatedAt: new Date(1000),
		});
	}

	async function groupsColumn(testId: string): Promise<string | null> {
		const [row] = await db
			.select({ groups: libraryTestPart.groups })
			.from(libraryTestPart)
			.where(
				and(eq(libraryTestPart.testId, testId), eq(libraryTestPart.part, "p1")),
			);
		return row?.groups ?? null;
	}

	/** Body hợp lệ theo schema (p1 tfng 2 câu, không groups — nhóm ngầm). */
	function guardPartBody(
		overrides: Record<string, unknown> = {},
	): Record<string, unknown> {
		return {
			part: "p1",
			type: "tfng",
			title: "Passage 1",
			band: "6.5",
			source: "",
			intro: "",
			passage: "<p>Passage about cranberry bogs</p>",
			transcript: "",
			imageUrl: "",
			questions: [
				{ stem: "The bogs are flooded in winter.", answer: "TRUE", alts: "" },
				{ stem: "Growers harvest by hand.", answer: "FALSE", alts: "" },
			],
			optionBank: [],
			note: "",
			...overrides,
		};
	}

	function putPart(testId: string, body: Record<string, unknown>) {
		return makeRequest(
			app,
			"PUT",
			`/api/admin/library/tests/${testId}/parts/p1`,
		)({ user: "admin", body });
	}

	test("PUT groups rỗng không cờ trên row corrupt → 409 GROUPS_CORRUPT, không ghi", async () => {
		await seedGuardFixture("lt-gc-echo");
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await putPart("lt-gc-echo", guardPartBody({ groups: [] }));
			expect(res.status).toBe(409);
			const payload = (await res.json()) as { error?: string; code?: string };
			expect(payload.error).toBe("GROUPS_CORRUPT");
			expect(payload.code).toBe("GROUPS_CORRUPT");
			expect(await groupsColumn("lt-gc-echo")).toBe("{broken json");
			expect(
				errorSpy.mock.calls.some(
					([message, ctx]) =>
						String(message).includes("[admin-library] groups corrupt") &&
						(ctx as { reason?: string } | undefined)?.reason === "malformed",
				),
			).toBe(true);
		} finally {
			errorSpy.mockRestore();
		}
	});

	test("PUT có discardCorruptGroups → 200, ghi + log xác nhận tường minh", async () => {
		await seedGuardFixture("lt-gc-flag");
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await putPart("lt-gc-flag", {
				...guardPartBody({ groups: [] }),
				discardCorruptGroups: true,
			});
			expect(res.status).toBe(200);
			expect(await groupsColumn("lt-gc-flag")).toBe("[]");
			const logged = errorSpy.mock.calls
				.map((call) => call.join(" "))
				.join("\n");
			expect(logged).toContain("discarded explicitly");
		} finally {
			errorSpy.mockRestore();
		}
	});

	test("PUT groups soạn lại (non-empty) không cờ trên row corrupt → 409", async () => {
		await seedGuardFixture("lt-gc-rebuilt");
		const res = await putPart(
			"lt-gc-rebuilt",
			guardPartBody({
				groups: [
					{
						id: "g-1",
						type: "tfng",
						instruction: "<p>TRUE / FALSE</p>",
						startIndex: 0,
						count: 2,
					},
				],
			}),
		);
		expect(res.status).toBe(409);
		const payload = (await res.json()) as { code?: string };
		expect(payload.code).toBe("GROUPS_CORRUPT");
		expect(await groupsColumn("lt-gc-rebuilt")).toBe("{broken json");
	});

	test("DTO gắn cờ: corrupt → true (groups []), sạch → false", async () => {
		await seedGuardFixture("lt-gc-dto");
		const corruptRes = await app.request("/api/admin/library/tests/lt-gc-dto", {
			headers: authHeaders("admin"),
		});
		const corruptDetail = (await corruptRes.json()) as {
			parts: Array<{ groupsCorrupt?: boolean; groups: unknown[] }>;
		};
		expect(corruptDetail.parts[0]?.groups).toEqual([]);
		expect(corruptDetail.parts[0]?.groupsCorrupt).toBe(true);

		await putPart("lt-gc-dto", {
			...guardPartBody({ groups: [] }),
			discardCorruptGroups: true,
		});
		const cleanRes = await app.request("/api/admin/library/tests/lt-gc-dto", {
			headers: authHeaders("admin"),
		});
		const cleanDetail = (await cleanRes.json()) as {
			parts: Array<{ groupsCorrupt?: boolean }>;
		};
		expect(cleanDetail.parts[0]?.groupsCorrupt).toBe(false);
	});

	test("cờ trên row SẠCH → 409 GROUPS_NOT_CORRUPT, không ghi", async () => {
		await seedGuardFixture("lt-gc-clean", { corrupt: false });
		const res = await putPart("lt-gc-clean", {
			...guardPartBody({ groups: [], title: "Đè nhầm" }),
			discardCorruptGroups: true,
		});
		expect(res.status).toBe(409);
		const payload = (await res.json()) as { code?: string };
		expect(payload.code).toBe("GROUPS_NOT_CORRUPT");
		expect(await groupsColumn("lt-gc-clean")).toBe("[]");
	});

	test("row sạch PUT bình thường không cờ → 200 (regression)", async () => {
		await seedGuardFixture("lt-gc-regression", { corrupt: false });
		const res = await putPart(
			"lt-gc-regression",
			guardPartBody({ title: "Sửa title" }),
		);
		expect(res.status).toBe(200);
	});

	test("ready validation vẫn chạy sau khi cờ cho qua → 400 NOT_READY", async () => {
		await seedGuardFixture("lt-gc-ready", {
			corrupt: true,
			status: "ready",
		});
		const res = await putPart("lt-gc-ready", {
			...guardPartBody({
				groups: [],
				questions: [{ stem: "", answer: "", alts: "" }],
			}),
			discardCorruptGroups: true,
		});
		expect(res.status).toBe(400);
		const payload = (await res.json()) as { code?: string };
		expect(payload.code).toBe("NOT_READY");
		expect(await groupsColumn("lt-gc-ready")).toBe("{broken json");
	});

	test("publish đề có part corrupt → 409 GROUPS_CORRUPT; sửa part xong publish ready thành công", async () => {
		await seedGuardFixture("lt-gc-publish");
		const patch = makeRequest(
			app,
			"PATCH",
			"/api/admin/library/tests/lt-gc-publish",
		);
		const blocked = await patch({ user: "admin", body: { status: "ready" } });
		expect(blocked.status).toBe(409);
		const blockedPayload = (await blocked.json()) as { code?: string };
		expect(blockedPayload.code).toBe("GROUPS_CORRUPT");
		const [statusRow] = await db
			.select({ status: libraryTest.status })
			.from(libraryTest)
			.where(eq(libraryTest.id, "lt-gc-publish"));
		expect(statusRow?.status).toBe("draft");

		await putPart("lt-gc-publish", {
			...guardPartBody({ groups: [] }),
			discardCorruptGroups: true,
		});
		// Guard corrupt không còn chặn và p1 đã hợp lệ → đề 1-part publish ready được.
		const afterFix = await patch({ user: "admin", body: { status: "ready" } });
		expect(afterFix.status).toBe(200);
		const afterDetail = (await afterFix.json()) as { status?: string };
		expect(afterDetail.status).toBe("ready");
		const [statusAfter] = await db
			.select({ status: libraryTest.status })
			.from(libraryTest)
			.where(eq(libraryTest.id, "lt-gc-publish"));
		expect(statusAfter?.status).toBe("ready");
	});
});

describe("admin library exercises & study packs (#533)", () => {
	let app: ServerApp;
	let db: Db;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON");
		const libsql = drizzle(client, { schema });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
		db = libsql as unknown as Db;

		app = buildApp({
			getDb: () => db,
			authHandler: () => new Response(null, { status: 404 }),
			corsOrigin: [TEACHER_ORIGIN],
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (SESSIONS[key] ?? null) : null;
			},
			adminEmails: ADMIN_EMAILS,
			adminOrigins: [ADMIN_ORIGIN],
		});
	});

	test("CRUD /api/admin/library/exercises và /api/admin/library/packs", async () => {
		const postExercise = makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises",
		);
		const denied = await postExercise({
			user: "teacher",
			body: {
				skill: "grammar",
				part: "g1",
				type: "mcq",
				title: "Grammar 1",
				questions: [
					{
						stem: "He ____ a teacher.",
						opts: ["is", "are", "am", "be"],
						answer: "A",
						alts: "",
					},
				],
				status: "ready",
			},
		});
		expect(denied.status).toBe(403);

		const createdExRes = await postExercise({
			user: "admin",
			body: {
				skill: "grammar",
				part: "g1",
				type: "mcq",
				title: "Grammar Exercise 1",
				band: "6.5",
				intro: "<p>Choose the correct answer.</p>",
				questions: [
					{
						stem: "He ____ a teacher.",
						opts: ["is", "are", "am", "be"],
						answer: "A",
						alts: "",
					},
				],
				status: "ready",
			},
		});
		expect(createdExRes.status).toBe(201);
		const { exercise } = (await createdExRes.json()) as {
			exercise: { id: string; title: string; skill: string; status: string };
		};
		expect(exercise.title).toBe("Grammar Exercise 1");
		expect(exercise.skill).toBe("grammar");
		expect(exercise.status).toBe("ready");

		const getExercises = makeRequest(
			app,
			"GET",
			"/api/admin/library/exercises?skill=grammar&status=ready",
		);
		const listExRes = await getExercises({ user: "admin" });
		expect(listExRes.status).toBe(200);
		const listExData = (await listExRes.json()) as {
			exercises: Array<{ id: string }>;
		};
		expect(listExData.exercises).toHaveLength(1);
		expect(listExData.exercises[0]?.id).toBe(exercise.id);

		const putExercise = makeRequest(
			app,
			"PUT",
			`/api/admin/library/exercises/${exercise.id}`,
		);
		const updatedExRes = await putExercise({
			user: "admin",
			body: {
				skill: "grammar",
				part: "g1",
				type: "mcq",
				title: "Grammar Exercise 1 Updated",
				band: "7.0",
				intro: "<p>Choose the best answer.</p>",
				questions: [
					{
						stem: "He ____ a doctor.",
						opts: ["is", "are", "am", "be"],
						answer: "A",
						alts: "",
					},
				],
				status: "ready",
			},
		});
		expect(updatedExRes.status).toBe(200);
		const updatedExData = (await updatedExRes.json()) as {
			exercise: { title: string; band: string; imageUrl: string };
		};
		expect(updatedExData.exercise.title).toBe("Grammar Exercise 1 Updated");
		expect(updatedExData.exercise.band).toBe("7.0");
		expect(updatedExData.exercise.imageUrl).toBe("");

		// Reading exercise with imageUrl: PUT omitting imageUrl preserves existing; explicit "" clears; invalid -> 400
		const readingImg =
			"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp";
		const readingExRes = await postExercise({
			user: "admin",
			body: {
				skill: "reading",
				part: "p3",
				type: "mcq",
				title: "Reading Illustrated",
				passage: "<p>Passage body</p>",
				imageUrl: readingImg,
				questions: [
					{
						stem: "Q1?",
						opts: ["A1", "B1"],
						answer: "A",
						alts: "",
					},
				],
				status: "ready",
			},
		});
		expect(readingExRes.status).toBe(201);
		const { exercise: readingEx } = (await readingExRes.json()) as {
			exercise: { id: string; imageUrl: string };
		};
		expect(readingEx.imageUrl).toBe(readingImg);

		const putReading = makeRequest(
			app,
			"PUT",
			`/api/admin/library/exercises/${readingEx.id}`,
		);
		const preservedRes = await putReading({
			user: "admin",
			body: {
				skill: "reading",
				part: "p3",
				type: "mcq",
				title: "Reading Illustrated Renamed",
				passage: "<p>Passage body</p>",
				questions: [
					{
						stem: "Q1?",
						opts: ["A1", "B1"],
						answer: "A",
						alts: "",
					},
				],
				status: "ready",
			},
		});
		expect(preservedRes.status).toBe(200);
		const preservedData = (await preservedRes.json()) as {
			exercise: { imageUrl: string; title: string };
		};
		expect(preservedData.exercise.title).toBe("Reading Illustrated Renamed");
		expect(preservedData.exercise.imageUrl).toBe(readingImg);

		const invalidImgRes = await putReading({
			user: "admin",
			body: {
				skill: "reading",
				part: "p3",
				type: "mcq",
				title: "Bad img",
				passage: "<p>Passage body</p>",
				imageUrl: "http://insecure.example.com/a.webp",
				questions: [
					{
						stem: "Q1?",
						opts: ["A1", "B1"],
						answer: "A",
						alts: "",
					},
				],
				status: "ready",
			},
		});
		expect(invalidImgRes.status).toBe(400);

		const clearedRes = await putReading({
			user: "admin",
			body: {
				skill: "reading",
				part: "p3",
				type: "mcq",
				title: "Reading Illustrated Cleared",
				passage: "<p>Passage body</p>",
				imageUrl: "",
				questions: [
					{
						stem: "Q1?",
						opts: ["A1", "B1"],
						answer: "A",
						alts: "",
					},
				],
				status: "ready",
			},
		});
		expect(clearedRes.status).toBe(200);
		expect(
			((await clearedRes.json()) as { exercise: { imageUrl: string } }).exercise
				.imageUrl,
		).toBe("");

		const postPack = makeRequest(app, "POST", "/api/admin/library/packs");
		const forbiddenOrgPromptRes = await postPack({
			user: "admin",
			body: {
				title: "Bad System Pack",
				status: "ready",
				items: [
					{
						dayIndex: 1,
						sourceKind: "org_prompt",
						sourceId: "some-org-prompt",
					},
				],
			},
		});
		expect(forbiddenOrgPromptRes.status).toBe(422);

		const createdPackRes = await postPack({
			user: "admin",
			body: {
				title: "System Grammar Pack",
				description: "7-day system pack",
				status: "ready",
				items: [
					{
						dayIndex: 1,
						sourceKind: "library_exercise",
						sourceId: exercise.id,
						note: "Day 1 note",
					},
				],
			},
		});
		expect(createdPackRes.status).toBe(201);
		const { pack } = (await createdPackRes.json()) as {
			pack: {
				id: string;
				scope: string;
				orgId: string | null;
				dayCount: number;
				itemCount: number;
				items: Array<{ title: string; skill: string }>;
			};
		};
		expect(pack.scope).toBe("system");
		expect(pack.orgId).toBeNull();
		expect(pack.dayCount).toBe(1);
		expect(pack.itemCount).toBe(1);
		expect(pack.items[0]?.title).toBe("Grammar Exercise 1 Updated");
		expect(pack.items[0]?.skill).toBe("grammar");

		const getPacks = makeRequest(app, "GET", "/api/admin/library/packs");
		const listPackRes = await getPacks({ user: "admin" });
		expect(listPackRes.status).toBe(200);
		const listPackData = (await listPackRes.json()) as {
			packs: Array<{ id: string }>;
		};
		expect(listPackData.packs.map((p) => p.id)).toContain(pack.id);

		const getPackDetail = makeRequest(
			app,
			"GET",
			`/api/admin/library/packs/${pack.id}`,
		);
		const detailRes = await getPackDetail({ user: "admin" });
		expect(detailRes.status).toBe(200);

		const putPack = makeRequest(
			app,
			"PUT",
			`/api/admin/library/packs/${pack.id}`,
		);
		const updatedPackRes = await putPack({
			user: "admin",
			body: {
				title: "System Grammar Pack v2",
				description: "Updated description",
				status: "ready",
				items: [
					{
						dayIndex: 1,
						sourceKind: "library_exercise",
						sourceId: exercise.id,
						note: "Updated note",
					},
				],
			},
		});
		expect(updatedPackRes.status).toBe(200);
		const updatedPackData = (await updatedPackRes.json()) as {
			pack: { title: string };
		};
		expect(updatedPackData.pack.title).toBe("System Grammar Pack v2");

		const delPack = makeRequest(
			app,
			"DELETE",
			`/api/admin/library/packs/${pack.id}`,
		);
		const delPackRes = await delPack({ user: "admin" });
		expect(delPackRes.status).toBe(200);

		const delEx = makeRequest(
			app,
			"DELETE",
			`/api/admin/library/exercises/${exercise.id}`,
		);
		const delExRes = await delEx({ user: "admin" });
		expect(delExRes.status).toBe(200);
	});

	test("PUT /api/admin/library/packs/:id preserves item IDs, prevents duplicate assignments on reuse, and enforces 404 when revoked to draft (#554)", async () => {
		const postEx = makeRequest(app, "POST", "/api/admin/library/exercises");
		const ex1Res = await postEx({
			user: "admin",
			body: {
				skill: "grammar",
				part: "g1",
				type: "mcq",
				title: "Admin Reuse Ex 1",
				questions: [
					{
						stem: "Q1 ____",
						opts: ["A", "B", "C", "D"],
						answer: "A",
						alts: "",
					},
				],
				status: "ready",
			},
		});
		const ex2Res = await postEx({
			user: "admin",
			body: {
				skill: "grammar",
				part: "g1",
				type: "mcq",
				title: "Admin Reuse Ex 2",
				questions: [
					{
						stem: "Q2 ____",
						opts: ["A", "B", "C", "D"],
						answer: "B",
						alts: "",
					},
				],
				status: "ready",
			},
		});
		const ex1Data: { exercise: { id: string } } = await ex1Res.json();
		const ex2Data: { exercise: { id: string } } = await ex2Res.json();
		const { exercise: ex1 } = ex1Data;
		const { exercise: ex2 } = ex2Data;

		const postPack = makeRequest(app, "POST", "/api/admin/library/packs");
		const createdRes = await postPack({
			user: "admin",
			body: {
				title: "Sys Pack Reuse",
				description: "v1",
				status: "ready",
				items: [
					{
						dayIndex: 1,
						sourceKind: "library_exercise",
						sourceId: ex1.id,
						note: "v1",
					},
				],
			},
		});
		expect(createdRes.status).toBe(201);
		const createdData: {
			pack: { id: string; items: Array<{ id: string }> };
		} = await createdRes.json();
		const { pack: createdPack } = createdData;
		const item1IdBefore = createdPack.items[0]?.id;

		await db.insert(schema.organization).values({
			id: "org-admin-pack-test",
			name: "Org Admin Pack Test",
		});
		await db.insert(schema.classTable).values({
			id: "cls-admin-pack-test",
			orgId: "org-admin-pack-test",
			name: "Class Admin Pack",
			level: "6.5",
			type: "ielts",
			skills: '["reading"]',
			mode: "Online",
			schedule: '{"days":[1],"start":"18:00","end":"20:00"}',
			sessionsTotal: 8,
			sessionsDone: 0,
			status: "active",
			startDate: "2026-12-01",
			notes: "",
		});

		const assign1 = await assignStudyPackToClass(db, {
			orgId: "org-admin-pack-test",
			classId: "cls-admin-pack-test",
			packId: createdPack.id,
			startDate: "2026-12-01",
			releaseTime: "06:00",
			dueTime: "17:00",
		});
		expect(assign1.ok).toBe(true);

		const putPack = makeRequest(
			app,
			"PUT",
			`/api/admin/library/packs/${createdPack.id}`,
		);
		const updatedRes = await putPack({
			user: "admin",
			body: {
				title: "Sys Pack Reuse v2",
				description: "v2",
				status: "ready",
				items: [
					{
						dayIndex: 1,
						sourceKind: "library_exercise",
						sourceId: ex1.id,
						note: "v2 kept",
					},
					{
						dayIndex: 2,
						sourceKind: "library_exercise",
						sourceId: ex2.id,
						note: "v2 added",
					},
				],
			},
		});
		expect(updatedRes.status).toBe(200);
		const updatedData: {
			pack: { items: Array<{ id: string }> };
		} = await updatedRes.json();
		const { pack: updatedPack } = updatedData;
		expect(updatedPack.items[0]?.id).toBe(item1IdBefore);
		expect(updatedPack.items[1]?.id).not.toBe(item1IdBefore);

		const assign2 = await assignStudyPackToClass(db, {
			orgId: "org-admin-pack-test",
			classId: "cls-admin-pack-test",
			packId: createdPack.id,
			startDate: "2026-12-01",
			releaseTime: "06:00",
			dueTime: "17:00",
		});
		expect(assign2).toMatchObject({ ok: true, reused: true });

		const classAssignments = await db
			.select({ id: schema.classAssignment.id })
			.from(schema.classAssignment)
			.where(eq(schema.classAssignment.classId, "cls-admin-pack-test"));
		expect(classAssignments).toHaveLength(1);

		// Revoke system pack to draft -> must immediately return 404 even with existing active class_study_pack
		const revokeRes = await putPack({
			user: "admin",
			body: {
				title: "Sys Pack Revoked",
				description: "draft",
				status: "draft",
				items: [],
			},
		});
		expect(revokeRes.status).toBe(200);

		const assignAfterRevoke = await assignStudyPackToClass(db, {
			orgId: "org-admin-pack-test",
			classId: "cls-admin-pack-test",
			packId: createdPack.id,
			startDate: "2026-12-01",
			releaseTime: "06:00",
			dueTime: "17:00",
		});
		expect(assignAfterRevoke).toEqual({
			ok: false,
			status: 404,
			error: "study pack not found",
		});
	});
});

describe("15 IELTS Reading types & validation (#762)", () => {
	let app: ServerApp;
	let db: Db;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const libsql = drizzle(client, { schema });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
		db = libsql as unknown as Db;

		app = buildApp({
			getDb: () => db,
			authHandler: () => new Response(null, { status: 404 }),
			corsOrigin: [TEACHER_ORIGIN],
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (SESSIONS[key] ?? null) : null;
			},
			adminEmails: ADMIN_EMAILS,
			adminOrigins: [ADMIN_ORIGIN],
		});
	});

	function readingPartBody(
		type: string,
		part = "p1",
		overrides: Record<string, unknown> = {},
	): Record<string, unknown> {
		const base = {
			part,
			type,
			title: `Passage ${part.toUpperCase()} (${type})`,
			band: "7.0",
			source: "",
			intro: "",
			passage: "<p>Academic reading passage content.</p>",
			transcript: "",
			imageUrl: "",
			optionBank: [] as string[],
			note: "",
			groups: [] as unknown[],
		};

		switch (type) {
			case "tfng":
				return {
					...base,
					questions: [{ stem: "Claim 1", answer: "TRUE", alts: "" }],
					...overrides,
				};
			case "ynng":
				return {
					...base,
					questions: [{ stem: "Writer view 1", answer: "YES", alts: "" }],
					...overrides,
				};
			case "mcq":
				return {
					...base,
					questions: [
						{
							stem: "Choose one",
							opts: ["Option A", "Option B", "Option C", "Option D"],
							answer: "A",
							alts: "",
						},
					],
					...overrides,
				};
			case "mcq_many":
				return {
					...base,
					questions: [
						{
							stem: "Pick two (1)",
							opts: ["Opt A", "Opt B", "Opt C", "Opt D", "Opt E", "Opt F"],
							answer: "A",
							alts: "",
							answerSet: "set-1",
						},
						{
							stem: "Pick two (2)",
							opts: ["Opt A", "Opt B", "Opt C", "Opt D", "Opt E", "Opt F"],
							answer: "F",
							alts: "",
							answerSet: "set-1",
						},
					],
					...overrides,
				};
			case "headings":
				return {
					...base,
					optionBank: ["Heading 1", "Heading 2", "Heading 3"],
					questions: [{ stem: "Paragraph A", answer: "i", alts: "" }],
					...overrides,
				};
			case "info":
			case "features":
			case "match_names":
			case "matching":
			case "sentend":
				return {
					...base,
					optionBank: ["Item A", "Item B", "Item C"],
					questions: [{ stem: `Stem for ${type}`, answer: "A", alts: "" }],
					...overrides,
				};
			case "classify":
				return {
					...base,
					optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
					questions: [{ stem: "say", answer: "A", alts: "" }],
					...overrides,
				};
			case "diagram":
				return {
					...base,
					imageUrl: "https://cdn.example.com/reading-diagram.png",
					questions: [{ stem: "Top valve", answer: "inlet", alts: "" }],
					...overrides,
				};
			case "summary":
			case "sent":
			case "fill_blank":
				return {
					...base,
					questions: [
						{ stem: "The process ____ in winter.", answer: "stops", alts: "" },
					],
					...overrides,
				};
			default:
				return {
					...base,
					questions: [
						{ stem: "Where did it start?", answer: "London", alts: "" },
					],
					...overrides,
				};
		}
	}

	async function createReadingTest(
		id: string,
		status: "draft" | "ready" = "draft",
	) {
		await db.insert(libraryTest).values({
			id,
			title: `Reading ${id}`,
			skill: "reading",
			status,
			createdBy: "u-admin",
		});
	}

	test("tất cả 16 LIBRARY_READING_TYPES được chấp nhận ở draft và ready", async () => {
		expect(LIBRARY_READING_TYPES).toEqual([
			"tfng",
			"summary",
			"info",
			"mcq",
			"ynng",
			"headings",
			"mcq_many",
			"sent",
			"match_names",
			"features",
			"sentend",
			"fill_blank",
			"shortans",
			"diagram",
			"matching",
			"classify",
		]);
		expect(LIBRARY_READING_TYPES).toHaveLength(16);

		await createReadingTest("lt-r15-draft", "draft");
		await createReadingTest("lt-r15-ready", "ready");

		for (const type of LIBRARY_READING_TYPES) {
			const payload = readingPartBody(type, "p1");
			const parsed = libraryPartUpsertSchema.parse(payload) as LibraryPartInput;
			expect(validatePartForReady("reading", parsed), type).toEqual([]);

			const draftRes = await makeRequest(
				app,
				"PUT",
				"/api/admin/library/tests/lt-r15-draft/parts/p1",
			)({ user: "admin", body: payload });
			expect(draftRes.status, `draft ${type}`).toBe(200);

			const readyRes = await makeRequest(
				app,
				"PUT",
				"/api/admin/library/tests/lt-r15-ready/parts/p1",
			)({ user: "admin", body: payload });
			expect(readyRes.status, `ready ${type}`).toBe(200);
		}
	});

	test("note / tablecomp / flowchart bị chặn ở validatePartForReady & publish ready nhưng vẫn load được qua GET DTO", async () => {
		const legacyTypes = ["note", "tablecomp", "flowchart"] as const;
		await createReadingTest("lt-r-legacy", "draft");
		await createReadingTest("lt-r-legacy-ready", "ready");

		const slots = ["p1", "p2", "p3"] as const;
		for (const [idx, legacyType] of legacyTypes.entries()) {
			const slot = slots[idx] ?? "p1";
			const parsed = libraryPartUpsertSchema.parse(
				readingPartBody(legacyType, slot),
			) as LibraryPartInput;
			const issues = validatePartForReady("reading", parsed);
			expect(
				issues.some(
					(i) => i.path === "type" && i.message === "invalid type for part",
				),
				legacyType,
			).toBe(true);

			// Seed row cũ trực tiếp trong DB.
			await db.insert(libraryTestPart).values({
				id: `ltp-legacy-${slot}`,
				testId: "lt-r-legacy",
				part: slot,
				type: legacyType,
				title: `Legacy ${legacyType}`,
				band: "6.5",
				passage: "<p>Legacy passage</p>",
				questions: JSON.stringify([
					{ stem: "Legacy ____", opts: null, answer: "word", alts: "" },
				]),
				optionBank: "[]",
				groups: "[]",
				updatedAt: new Date(1000),
			});

			// PUT trực tiếp vào test đang ready cũng bị chặn 400 NOT_READY.
			const readyPut = await makeRequest(
				app,
				"PUT",
				"/api/admin/library/tests/lt-r-legacy-ready/parts/p1",
			)({ user: "admin", body: readingPartBody(legacyType, "p1") });
			expect(readyPut.status, `ready PUT ${legacyType}`).toBe(400);
			const readyPutJson = (await readyPut.json()) as {
				code?: string;
				issues?: Array<{ path: string }>;
			};
			expect(readyPutJson.code).toBe("NOT_READY");
			expect(readyPutJson.issues?.some((i) => i.path === "type")).toBe(true);
		}

		// GET DTO vẫn tải các row legacy bình thường.
		const getRes = await app.request("/api/admin/library/tests/lt-r-legacy", {
			headers: authHeaders("admin"),
		});
		expect(getRes.status).toBe(200);
		const detail = (await getRes.json()) as {
			parts: Array<{ part: string; type: string }>;
		};
		expect(detail.parts.map((p) => p.type)).toEqual([
			"note",
			"tablecomp",
			"flowchart",
		]);

		// Publish ready bị chặn với NOT_READY cho cả 3 slot p1/p2/p3.
		const publishRes = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/tests/lt-r-legacy",
		)({ user: "admin", body: { status: "ready" } });
		expect(publishRes.status).toBe(400);
		const publishJson = (await publishRes.json()) as {
			code?: string;
			issues?: Array<{ path: string; message: string }>;
		};
		expect(publishJson.code).toBe("NOT_READY");
		const paths = new Set((publishJson.issues ?? []).map((i) => i.path));
		expect(paths.has("parts.p1.type")).toBe(true);
		expect(paths.has("parts.p2.type")).toBe(true);
		expect(paths.has("parts.p3.type")).toBe(true);
	});

	test("headings 13 mục (i–xiii) & summary word bank 16 mục (A–P) lưu và publish ready thành công", async () => {
		await createReadingTest("lt-r-banks", "draft");

		const headings13 = Array.from({ length: 13 }, (_, i) => `Heading ${i + 1}`);
		const summary16 = Array.from({ length: 16 }, (_, i) => `word${i + 1}`);

		const p1Res = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-r-banks/parts/p1",
		)({
			user: "admin",
			body: readingPartBody("headings", "p1", {
				optionBank: headings13,
				questions: [
					{ stem: "Section A", answer: "i", alts: "" },
					{ stem: "Section B", answer: "xiii", alts: "" },
				],
			}),
		});
		expect(p1Res.status).toBe(200);

		const p2Res = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-r-banks/parts/p2",
		)({
			user: "admin",
			body: readingPartBody("summary", "p2", {
				optionBank: summary16,
				questions: [
					{ stem: "First ____ gap.", answer: "A", alts: "" },
					{ stem: "Second ____ gap.", answer: "P", alts: "" },
					{ stem: "Reused ____ gap.", answer: "P", alts: "" },
				],
			}),
		});
		expect(p2Res.status).toBe(200);

		const p3Res = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-r-banks/parts/p3",
		)({
			user: "admin",
			body: readingPartBody("summary", "p3", { optionBank: [] }),
		});
		expect(p3Res.status).toBe(200);

		const publishRes = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/tests/lt-r-banks",
		)({ user: "admin", body: { status: "ready" } });
		expect(publishRes.status).toBe(200);

		const getRes = await app.request("/api/admin/library/tests/lt-r-banks", {
			headers: authHeaders("admin"),
		});
		expect(getRes.status).toBe(200);
		const detail = (await getRes.json()) as {
			status: string;
			parts: Array<{ part: string; optionBank: string[] }>;
		};
		expect(detail.status).toBe("ready");
		expect(detail.parts.find((p) => p.part === "p1")?.optionBank).toHaveLength(
			13,
		);
		expect(detail.parts.find((p) => p.part === "p2")?.optionBank).toHaveLength(
			16,
		);

		// Đáp án vượt phạm vi bank (xiv trên 13 headings, Q trên 16 summary) → 400 NOT_READY.
		const badHeading = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-r-banks/parts/p1",
		)({
			user: "admin",
			body: readingPartBody("headings", "p1", {
				optionBank: headings13,
				questions: [{ stem: "Section A", answer: "xiv", alts: "" }],
			}),
		});
		expect(badHeading.status).toBe(400);

		const badSummary = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-r-banks/parts/p2",
		)({
			user: "admin",
			body: readingPartBody("summary", "p2", {
				optionBank: summary16,
				questions: [{ stem: "Gap ____.", answer: "Q", alts: "" }],
			}),
		});
		expect(badSummary.status).toBe(400);
	});

	test("mcq_many (6–8 opts + answerSet), diagram (imageUrl, không pin), match_names, matching, fill_blank lưu & ready", async () => {
		await createReadingTest("lt-r-specials", "draft");

		// p1: mcq_many với 8 lựa chọn (A–H) + answerSet
		const opts8 = ["A1", "B1", "C1", "D1", "E1", "F1", "G1", "H1"];
		const p1Res = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-r-specials/parts/p1",
		)({
			user: "admin",
			body: readingPartBody("mcq_many", "p1", {
				questions: [
					{
						stem: "Choose two (1)",
						opts: opts8,
						answer: "A",
						alts: "",
						answerSet: "pair-8",
					},
					{
						stem: "Choose two (2)",
						opts: opts8,
						answer: "H",
						alts: "",
						answerSet: "pair-8",
					},
				],
			}),
		});
		expect(p1Res.status).toBe(200);

		// p2: diagram có imageUrl và KHÔNG có pin
		const p2Res = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-r-specials/parts/p2",
		)({
			user: "admin",
			body: readingPartBody("diagram", "p2", {
				imageUrl: "https://cdn.example.com/engine-diagram.png",
				questions: [
					{ stem: "Part 1", answer: "piston", alts: "" },
					{ stem: "Part 2", answer: "cylinder", alts: "" },
				],
			}),
		});
		expect(p2Res.status).toBe(200);

		// p3: nhóm hỗn hợp match_names + matching (tái dùng bank ≥ 2 mục) + fill_blank inline
		const p3Res = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-r-specials/parts/p3",
		)({
			user: "admin",
			body: readingPartBody("match_names", "p3", {
				optionBank: [],
				questions: [
					{ stem: "Researcher quote 1", answer: "A", alts: "" },
					{ stem: "Researcher quote 2", answer: "B", alts: "" },
					{ stem: "Researcher quote 3", answer: "A", alts: "" },
					{ stem: "Category match 1", answer: "B", alts: "" },
					{ stem: "Category match 2", answer: "A", alts: "" },
					{ stem: "Water boils at ____ degrees.", answer: "100", alts: "" },
				],
				groups: [
					{
						id: "g-names",
						type: "match_names",
						instruction: "<p>Match each researcher</p>",
						startIndex: 0,
						count: 3,
						optionBank: ["Dr. Smith", "Prof. Lee"],
					},
					{
						id: "g-matching",
						type: "matching",
						instruction: "<p>Match each category</p>",
						startIndex: 3,
						count: 2,
						optionBank: ["Type X", "Type Y"],
					},
					{
						id: "g-fill",
						type: "fill_blank",
						instruction: "<p>Fill in the blank</p>",
						startIndex: 5,
						count: 1,
						answersInline: true,
					},
				],
			}),
		});
		expect(p3Res.status).toBe(200);

		const publishRes = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/tests/lt-r-specials",
		)({ user: "admin", body: { status: "ready" } });
		expect(publishRes.status).toBe(200);

		// mcq_many thiếu answerSet trên test ready → 400 NOT_READY
		const missingAnswerSet = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-r-specials/parts/p1",
		)({
			user: "admin",
			body: readingPartBody("mcq_many", "p1", {
				questions: [
					{
						stem: "Missing set",
						opts: ["A", "B", "C", "D", "E", "F"],
						answer: "A",
						alts: "",
					},
				],
			}),
		});
		expect(missingAnswerSet.status).toBe(400);

		// diagram thiếu imageUrl trên test ready → 400 NOT_READY
		const missingImage = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/tests/lt-r-specials/parts/p2",
		)({
			user: "admin",
			body: readingPartBody("diagram", "p2", { imageUrl: "" }),
		});
		expect(missingImage.status).toBe(400);
	});
});

describe("GET /api/admin/library/tests D1 limits & resilience", () => {
	const D1_MAX_BOUND_PARAMS = 100;
	let app: ServerApp;
	let db: Db;
	let rawClient: ReturnType<typeof createClient>;
	let guardEnabled = false;
	let executeCalls = 0;
	let batchCalls = 0;
	const observedQueries: Array<{
		sql: string;
		paramCount: number;
		mode: "execute" | "batch";
	}> = [];

	function resetQueryStats(): void {
		executeCalls = 0;
		batchCalls = 0;
		observedQueries.length = 0;
	}

	function countStmtParams(stmt: unknown): { sql: string; paramCount: number } {
		if (typeof stmt === "string") return { sql: stmt, paramCount: 0 };
		if (stmt && typeof stmt === "object" && "sql" in stmt) {
			const record = stmt as { sql: string; args?: unknown };
			const args = record.args;
			const paramCount = Array.isArray(args)
				? args.length
				: args && typeof args === "object"
					? Object.keys(args).length
					: 0;
			return { sql: record.sql, paramCount };
		}
		return { sql: "", paramCount: 0 };
	}

	function inspectStatement(stmt: unknown, mode: "execute" | "batch"): void {
		if (!guardEnabled) return;
		const info = countStmtParams(stmt);
		observedQueries.push({ ...info, mode });
		if (info.paramCount > D1_MAX_BOUND_PARAMS) {
			throw new Error(
				`D1_ERROR: too many SQL variables (${info.paramCount} > ${D1_MAX_BOUND_PARAMS})`,
			);
		}
	}

	beforeAll(async () => {
		rawClient = createClient({ url: "file::memory:" });
		const origExecute = rawClient.execute.bind(rawClient);
		const origBatch = rawClient.batch.bind(rawClient);

		const guardedClient = new Proxy(rawClient, {
			get(target, prop, receiver) {
				if (prop === "execute") {
					return (stmt: Parameters<typeof origExecute>[0]) => {
						if (guardEnabled) executeCalls += 1;
						inspectStatement(stmt, "execute");
						return origExecute(stmt);
					};
				}
				if (prop === "batch") {
					return (
						stmts: Parameters<typeof origBatch>[0],
						mode?: Parameters<typeof origBatch>[1],
					) => {
						if (guardEnabled) batchCalls += 1;
						for (const stmt of stmts) inspectStatement(stmt, "batch");
						return origBatch(stmts, mode);
					};
				}
				const value = Reflect.get(target, prop, receiver);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});

		const libsql = drizzle(guardedClient, { schema });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
		db = libsql as unknown as Db;

		// Seed 125 đề (> 100 giới hạn bound-param của Cloudflare D1):
		// - 110 đề reading ready ("BatchTest Reading N") có part p1 (2 câu)
		// - 10 đề listening draft/ready: 1 đề đủ 4 audio, 1 đề thiếu audio, 8 đề 0 part
		// - 5 đề edge case: corrupt questions mix, non-array questions, wildcard/backslash literal, unknown skill, part title mismatch
		const testRows: Array<typeof libraryTest.$inferInsert> = [];
		const partRows: Array<typeof libraryTestPart.$inferInsert> = [];
		for (let i = 0; i < 110; i++) {
			const id = `lt-bulk-r-${String(i).padStart(3, "0")}`;
			testRows.push({
				id,
				title: `BatchTest Reading ${i}`,
				description: "bulk reading",
				skill: "reading",
				status: "ready",
				createdBy: "u-admin",
				updatedAt: new Date(10_000 + i),
			});
			partRows.push({
				id: `ltp-bulk-r-${i}`,
				testId: id,
				part: "p1",
				type: "tfng",
				title: "Passage 1",
				passage: "Very long passage text ".repeat(50),
				questions: JSON.stringify([
					{ stem: "Q1", answer: "TRUE", alts: "" },
					{ stem: "Q2", answer: "FALSE", alts: "" },
				]),
				updatedAt: new Date(10_000 + i),
			});
		}

		// Listening full audio (4/4 slots)
		testRows.push({
			id: "lt-listen-full",
			title: "Listening Full Audio",
			skill: "listening",
			status: "ready",
			createdBy: "u-admin",
			updatedAt: new Date(20_000),
		});
		for (const slot of ["s1", "s2", "s3", "s4"]) {
			partRows.push({
				id: `ltp-lf-${slot}`,
				testId: "lt-listen-full",
				part: slot,
				type: "form",
				title: `Section ${slot}`,
				transcript: "Long transcript ".repeat(50),
				questions: JSON.stringify([{ stem: "Q", answer: "a", alts: "" }]),
				audioKey: `library/lt-listen-full/${slot}/audio.mp3`,
				audioName: `${slot}.mp3`,
				audioContentType: "audio/mpeg",
				audioSize: 100,
				updatedAt: new Date(20_000),
			});
		}

		// Listening partial audio (1/4 slots)
		testRows.push({
			id: "lt-listen-partial",
			title: "Listening Partial Audio",
			skill: "listening",
			status: "draft",
			createdBy: "u-admin",
			updatedAt: new Date(20_001),
		});
		partRows.push({
			id: "ltp-lp-s1",
			testId: "lt-listen-partial",
			part: "s1",
			type: "form",
			title: "Section 1",
			questions: JSON.stringify([{ stem: "Q", answer: "a", alts: "" }]),
			audioKey: "library/lt-listen-partial/s1/audio.mp3",
			updatedAt: new Date(20_001),
		});

		// 8 đề 0 part
		for (let i = 0; i < 8; i++) {
			testRows.push({
				id: `lt-empty-${i}`,
				title: `Empty Test ${i}`,
				skill: i % 2 === 0 ? "reading" : "listening",
				status: "draft",
				createdBy: "u-admin",
				updatedAt: new Date(20_010 + i),
			});
		}

		// Edge case 1: mix part hợp lệ + part corrupt JSON trên cùng 1 đề
		testRows.push({
			id: "lt-corrupt-mix",
			title: "Corrupt Mix Test",
			skill: "reading",
			status: "draft",
			createdBy: "u-admin",
			updatedAt: new Date(21_000),
		});
		partRows.push(
			{
				id: "ltp-cm-p1",
				testId: "lt-corrupt-mix",
				part: "p1",
				questions: JSON.stringify([
					{ stem: "Q1", answer: "A", alts: "" },
					{ stem: "Q2", answer: "B", alts: "" },
				]),
				updatedAt: new Date(21_000),
			},
			{
				id: "ltp-cm-p2",
				testId: "lt-corrupt-mix",
				part: "p2",
				questions: "{not-valid-json",
				updatedAt: new Date(21_000),
			},
			{
				id: "ltp-cm-p3",
				testId: "lt-corrupt-mix",
				part: "p3",
				questions: '{"not":"an-array"}',
				updatedAt: new Date(21_000),
			},
		);

		// Edge case 2: JSON5 trailing comma + primitive + null + empty
		testRows.push({
			id: "lt-corrupt-shapes",
			title: "Corrupt Shapes Test",
			skill: "listening",
			status: "draft",
			createdBy: "u-admin",
			updatedAt: new Date(21_001),
		});
		partRows.push(
			{
				id: "ltp-cs-s1",
				testId: "lt-corrupt-shapes",
				part: "s1",
				questions: "[1, 2,]",
				updatedAt: new Date(21_001),
			},
			{
				id: "ltp-cs-s2",
				testId: "lt-corrupt-shapes",
				part: "s2",
				questions: "123",
				updatedAt: new Date(21_001),
			},
			{
				id: "ltp-cs-s3",
				testId: "lt-corrupt-shapes",
				part: "s3",
				questions: "null",
				updatedAt: new Date(21_001),
			},
			{
				id: "ltp-cs-s4",
				testId: "lt-corrupt-shapes",
				part: "s4",
				questions: "",
				updatedAt: new Date(21_001),
			},
		);

		// Edge case 3: tiêu đề chứa ký tự đặc biệt %, _, \ và cụm tiếng Việt dài > 50 bytes
		testRows.push({
			id: "lt-wildcard-literal",
			title:
				"Score 100%_\\Literal Bộ đề IELTS Reading tổng hợp nâng cao thực hành",
			skill: "reading",
			status: "draft",
			createdBy: "u-admin",
			updatedAt: new Date(21_002),
		});

		// Edge case 4: part title khớp từ khóa nhưng header KHÔNG khớp
		testRows.push({
			id: "lt-part-title-only",
			title: "Header Without Keyword",
			skill: "reading",
			status: "draft",
			createdBy: "u-admin",
			updatedAt: new Date(21_003),
		});
		partRows.push({
			id: "ltp-pto-p1",
			testId: "lt-part-title-only",
			part: "p1",
			title: "PartOnlySecretNeedle",
			questions: JSON.stringify([{ stem: "Q1", answer: "A", alts: "" }]),
			updatedAt: new Date(21_003),
		});

		// Edge case 5: unknown skill trong DB
		testRows.push({
			id: "lt-unknown-skill",
			title: "Unknown Skill Row",
			skill: "writing",
			status: "draft",
			createdBy: "u-admin",
			updatedAt: new Date(21_004),
		});

		for (let i = 0; i < testRows.length; i += 8) {
			await db.insert(libraryTest).values(testRows.slice(i, i + 8));
		}
		for (let i = 0; i < partRows.length; i += 4) {
			await db.insert(libraryTestPart).values(partRows.slice(i, i + 4));
		}

		app = buildApp({
			getDb: () => db,
			authHandler: () => new Response(null, { status: 404 }),
			corsOrigin: [TEACHER_ORIGIN],
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (SESSIONS[key] ?? null) : null;
			},
			adminEmails: ADMIN_EMAILS,
			adminOrigins: [ADMIN_ORIGIN],
		});
		guardEnabled = true;
	});

	test("125 bộ đề không vượt giới hạn 100 bound params của D1 và không kéo cột nặng của library_test_part", async () => {
		resetQueryStats();
		const res = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests",
		)({
			user: "admin",
		});
		expect(res.status).toBe(200);

		const payload = (await res.json()) as { tests: unknown[] };
		expect(payload.tests).toHaveLength(125);
		const parsedTests = payload.tests.map((item) =>
			libraryTestListItemSchema.parse(item),
		);

		// Chạy đúng 1 D1 batch gồm 2 statement (không tách 2 execute rời).
		expect(batchCalls).toBe(1);
		expect(executeCalls).toBe(0);
		expect(observedQueries).toHaveLength(2);
		for (const q of observedQueries) {
			expect(q.paramCount).toBe(0);
		}

		const headerQueries = observedQueries.filter(
			(q) =>
				q.sql.toLowerCase().includes('from "library_test"') &&
				!q.sql.toLowerCase().includes("library_test_part"),
		);
		expect(headerQueries).toHaveLength(1);
		for (const hq of headerQueries) {
			const lower = hq.sql.toLowerCase();
			expect(lower).not.toMatch(/select\s+\*/);
			expect(lower).not.toContain("created_by");
		}

		const partQueries = observedQueries.filter((q) =>
			q.sql.toLowerCase().includes("library_test_part"),
		);
		expect(partQueries).toHaveLength(1);
		for (const pq of partQueries) {
			const lower = pq.sql.toLowerCase();
			expect(lower).not.toMatch(/select\s+\*/);
			for (const heavyCol of [
				"passage",
				"transcript",
				"groups",
				"option_bank",
				"image_url",
				"intro",
				"note",
				"source",
			]) {
				expect(lower).not.toContain(heavyCol);
			}
			// Cột questions chỉ được đọc trong json_valid / json_array_length, không select trần.
			const stripped = lower
				.replace(/json_valid\([^)]*questions[^)]*\)/g, "")
				.replace(/json_array_length\([^)]*questions[^)]*\)/g, "");
			expect(stripped).not.toContain("questions");
		}

		const listenFull = parsedTests.find((t) => t.id === "lt-listen-full");
		expect(listenFull).toMatchObject({
			partCount: 4,
			questionCount: 4,
			hasAllAudio: true,
		});
		const listenPartial = parsedTests.find((t) => t.id === "lt-listen-partial");
		expect(listenPartial).toMatchObject({
			partCount: 1,
			questionCount: 1,
			hasAllAudio: false,
		});
		const corruptMix = parsedTests.find((t) => t.id === "lt-corrupt-mix");
		expect(corruptMix).toMatchObject({
			partCount: 3,
			questionCount: 2,
			hasAllAudio: true,
		});
		const corruptShapes = parsedTests.find((t) => t.id === "lt-corrupt-shapes");
		expect(corruptShapes).toMatchObject({
			partCount: 4,
			questionCount: 0,
			hasAllAudio: false,
		});
		const unknownSkill = parsedTests.find((t) => t.id === "lt-unknown-skill");
		expect(unknownSkill?.hasAllAudio).toBe(false);
	});

	test("lọc > 100 đề dùng <= 6 params, khớp literal %/_/\\ + UTF-8 > 50 bytes và không ăn nhầm part.title", async () => {
		resetQueryStats();
		const bulkFiltered = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?skill=reading&status=ready&q=BatchTest",
		)({ user: "admin" });
		expect(bulkFiltered.status).toBe(200);
		const bulkBody = (await bulkFiltered.json()) as {
			tests: Array<{ id: string; partCount: number; questionCount: number }>;
		};
		expect(bulkBody.tests).toHaveLength(110);
		expect(bulkBody.tests[0]?.partCount).toBe(1);
		expect(bulkBody.tests[0]?.questionCount).toBe(2);
		expect(batchCalls).toBe(1);
		expect(executeCalls).toBe(0);
		expect(observedQueries).toHaveLength(2);
		for (const q of observedQueries) {
			expect(q.paramCount).toBeLessThanOrEqual(6);
			expect(q.sql.toLowerCase()).not.toContain(" like ");
		}

		// Ký tự %, _, \ được khớp nguyên văn (không bị coi là wildcard)
		const wildcardRes = await makeRequest(
			app,
			"GET",
			`/api/admin/library/tests?q=${encodeURIComponent("100%_\\")}`,
		)({ user: "admin" });
		expect(wildcardRes.status).toBe(200);
		const wildcardBody = (await wildcardRes.json()) as {
			tests: Array<{ id: string }>;
		};
		expect(wildcardBody.tests.map((t) => t.id)).toEqual([
			"lt-wildcard-literal",
		]);

		// Chuỗi tiếng Việt > 50 bytes UTF-8 (vượt D1 LIKE 50-byte cap nếu dùng LIKE) vẫn trả 200
		const longViQuery = "Bộ đề IELTS Reading tổng hợp nâng cao thực hành";
		expect(Buffer.byteLength(longViQuery, "utf8")).toBeGreaterThan(50);
		const viRes = await makeRequest(
			app,
			"GET",
			`/api/admin/library/tests?q=${encodeURIComponent(longViQuery)}`,
		)({ user: "admin" });
		expect(viRes.status).toBe(200);
		const viBody = (await viRes.json()) as { tests: Array<{ id: string }> };
		expect(viBody.tests.map((t) => t.id)).toEqual(["lt-wildcard-literal"]);

		// Từ khóa chỉ nằm ở library_test_part.title không được khớp header
		const partTitleRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?q=PartOnlySecretNeedle",
		)({ user: "admin" });
		expect(partTitleRes.status).toBe(200);
		const partTitleBody = (await partTitleRes.json()) as {
			tests: Array<{ id: string }>;
		};
		expect(partTitleBody.tests).toEqual([]);

		// ?q= dài quá 200 ký tự trả 400
		const tooLongQ = "a".repeat(201);
		const tooLongRes = await makeRequest(
			app,
			"GET",
			`/api/admin/library/tests?q=${tooLongQ}`,
		)({ user: "admin" });
		expect(tooLongRes.status).toBe(400);
	});

	test("timestamp hỏng trong DB không gây 500 ở GET /tests và GET /tests/:id; audioUploadedAt null trả rỗng không log lỗi", async () => {
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			// Trước khi corrupt: audio_uploaded_at là NULL → trả "" và KHÔNG log lỗi.
			const cleanDetailRes = await makeRequest(
				app,
				"GET",
				"/api/admin/library/tests/lt-listen-partial",
			)({ user: "admin" });
			expect(cleanDetailRes.status).toBe(200);
			const cleanDetail = (await cleanDetailRes.json()) as {
				parts: Array<{ audio: { uploadedAt: string } | null }>;
			};
			expect(cleanDetail.parts[0]?.audio?.uploadedAt).toBe("");
			expect(errSpy).not.toHaveBeenCalled();

			guardEnabled = false;
			await rawClient.execute({
				sql: "UPDATE library_test SET updated_at = 'not-a-date', created_at = 8640000000000001 WHERE id = 'lt-listen-partial'",
			});
			await rawClient.execute({
				sql: "UPDATE library_test_part SET updated_at = 'not-a-date', audio_uploaded_at = 'not-a-date' WHERE id = 'ltp-lp-s1'",
			});
			guardEnabled = true;

			const listRes = await makeRequest(
				app,
				"GET",
				"/api/admin/library/tests?q=Listening%20Partial",
			)({ user: "admin" });
			expect(listRes.status).toBe(200);
			const listBody = (await listRes.json()) as { tests: unknown[] };
			const [item] = listBody.tests.map((t) =>
				libraryTestListItemSchema.parse(t),
			);
			expect(item?.createdAt).toBe("1970-01-01T00:00:00.000Z");
			expect(item?.updatedAt).toBe("1970-01-01T00:00:00.000Z");

			const detailRes = await makeRequest(
				app,
				"GET",
				"/api/admin/library/tests/lt-listen-partial",
			)({ user: "admin" });
			expect(detailRes.status).toBe(200);
			const detail = (await detailRes.json()) as {
				createdAt: string;
				updatedAt: string;
				parts: Array<{
					updatedAt: string;
					audio: { uploadedAt: string } | null;
				}>;
			};
			expect(detail.createdAt).toBe("1970-01-01T00:00:00.000Z");
			expect(detail.updatedAt).toBe("1970-01-01T00:00:00.000Z");
			expect(detail.parts[0]?.updatedAt).toBe("1970-01-01T00:00:00.000Z");
			expect(detail.parts[0]?.audio?.uploadedAt).toBe("");
			expect(errSpy).toHaveBeenCalled();
		} finally {
			guardEnabled = false;
			await rawClient.execute({
				sql: "UPDATE library_test SET created_at = 20001, updated_at = 20001 WHERE id = 'lt-listen-partial'",
			});
			await rawClient.execute({
				sql: "UPDATE library_test_part SET updated_at = 20001, audio_uploaded_at = NULL WHERE id = 'ltp-lp-s1'",
			});
			guardEnabled = true;
			errSpy.mockRestore();
		}
	});

	test("router.onError trả JSON 500 an toàn, log cause và không rò rỉ SQL params hay lỗi nội bộ", async () => {
		const failingApp = buildApp({
			getDb: () => {
				const drizzleErr = new Error(
					"Failed query: select * from library_test\nparams: secret-token-value",
					{ cause: new Error("D1_ERROR: simulated backend failure") },
				);
				throw drizzleErr;
			},
			authHandler: () => new Response(null, { status: 404 }),
			corsOrigin: [TEACHER_ORIGIN],
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (SESSIONS[key] ?? null) : null;
			},
			adminEmails: ADMIN_EMAILS,
			adminOrigins: [ADMIN_ORIGIN],
		});

		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await makeRequest(
				failingApp,
				"GET",
				"/api/admin/library/tests",
			)({ user: "admin" });
			expect(res.status).toBe(500);
			const text = await res.text();
			expect(JSON.parse(text)).toEqual({ error: "internal server error" });
			expect(text).not.toContain("secret-token-value");
			expect(text).not.toContain("D1_ERROR");
			expect(errSpy).toHaveBeenCalledWith("[admin-library] unhandled error", {
				method: "GET",
				path: "/api/admin/library/tests",
				message: "Failed query",
				cause: "D1_ERROR: simulated backend failure",
			});
		} finally {
			errSpy.mockRestore();
		}
	});

	test("paginated mode with >100 tests stays within D1 param limits, avoids LIKE and heavy columns, and skips part query on empty page", async () => {
		resetQueryStats();
		const res = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=1&pageSize=50",
		)({ user: "admin" });
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toBe("no-store");

		const payload = libraryTestListPageResponseSchema.parse(await res.json());
		expect(payload.total).toBe(125);
		expect(payload.page).toBe(1);
		expect(payload.pageSize).toBe(50);
		expect(payload.totalPages).toBe(3);
		expect(payload.tests).toHaveLength(50);
		expect(payload.counts).toEqual({
			skill: { reading: 117, listening: 7 },
			status: { draft: 14, ready: 111 },
		});

		expect(batchCalls).toBe(1);
		expect(executeCalls).toBe(1);
		expect(observedQueries).toHaveLength(5);
		for (const q of observedQueries) {
			expect(q.paramCount).toBeLessThanOrEqual(50);
			expect(q.sql.toLowerCase()).not.toContain(" like ");
		}

		const headerQueries = observedQueries.filter(
			(q) =>
				q.sql.toLowerCase().includes('from "library_test"') &&
				!q.sql.toLowerCase().includes("library_test_part"),
		);
		expect(headerQueries).toHaveLength(4);
		for (const hq of headerQueries) {
			const lower = hq.sql.toLowerCase();
			expect(lower).not.toMatch(/select\s+\*/);
			expect(lower).not.toContain("created_by");
		}

		const partQueries = observedQueries.filter((q) =>
			q.sql.toLowerCase().includes("library_test_part"),
		);
		expect(partQueries).toHaveLength(1);
		for (const pq of partQueries) {
			const lower = pq.sql.toLowerCase();
			expect(pq.paramCount).toBe(50);
			expect(lower).not.toMatch(/select\s+\*/);
			for (const heavyCol of [
				"passage",
				"transcript",
				"groups",
				"option_bank",
				"image_url",
				"intro",
				"note",
				"source",
			]) {
				expect(lower).not.toContain(heavyCol);
			}
			const stripped = lower
				.replace(/json_valid\([^)]*questions[^)]*\)/g, "")
				.replace(/json_array_length\([^)]*questions[^)]*\)/g, "");
			expect(stripped).not.toContain("questions");
		}

		expect(payload.tests.find((t) => t.id === "lt-listen-full")).toMatchObject({
			partCount: 4,
			questionCount: 4,
			hasAllAudio: true,
		});
		expect(
			payload.tests.find((t) => t.id === "lt-listen-partial"),
		).toMatchObject({
			partCount: 1,
			questionCount: 1,
			hasAllAudio: false,
		});
		expect(payload.tests.find((t) => t.id === "lt-corrupt-mix")).toMatchObject({
			partCount: 3,
			questionCount: 2,
			hasAllAudio: true,
		});
		expect(
			payload.tests.find((t) => t.id === "lt-corrupt-shapes"),
		).toMatchObject({
			partCount: 4,
			questionCount: 0,
			hasAllAudio: false,
		});
		expect(
			payload.tests.find((t) => t.id === "lt-unknown-skill")?.hasAllAudio,
		).toBe(false);

		// Filtered paginated request with q > 100 matching rows stays below D1 bound-param limit without LIKE
		resetQueryStats();
		const filteredRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=1&pageSize=50&skill=reading&status=ready&q=BatchTest",
		)({ user: "admin" });
		expect(filteredRes.status).toBe(200);
		const filteredPayload = libraryTestListPageResponseSchema.parse(
			await filteredRes.json(),
		);
		expect(filteredPayload.total).toBe(110);
		expect(filteredPayload.totalPages).toBe(3);
		expect(filteredPayload.tests).toHaveLength(50);
		expect(filteredPayload.counts).toEqual({
			skill: { reading: 110, listening: 0 },
			status: { draft: 0, ready: 110 },
		});
		for (const q of observedQueries) {
			expect(q.paramCount).toBeLessThanOrEqual(50);
			expect(q.sql.toLowerCase()).not.toContain(" like ");
		}

		// Out-of-range page (rows.length === 0) skips library_test_part query completely
		resetQueryStats();
		const emptyPageRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=99&pageSize=50",
		)({ user: "admin" });
		expect(emptyPageRes.status).toBe(200);
		const emptyPagePayload = libraryTestListPageResponseSchema.parse(
			await emptyPageRes.json(),
		);
		expect(emptyPagePayload.tests).toEqual([]);
		expect(emptyPagePayload.total).toBe(125);
		expect(emptyPagePayload.page).toBe(99);
		expect(emptyPagePayload.totalPages).toBe(3);
		expect(batchCalls).toBe(1);
		expect(executeCalls).toBe(0);
		expect(observedQueries).toHaveLength(4);
		expect(
			observedQueries.some((q) =>
				q.sql.toLowerCase().includes("library_test_part"),
			),
		).toBe(false);
	});
});

describe("GET /api/admin/library/tests server-side pagination", () => {
	let db: Db;
	let app: ServerApp;
	const expectedOrderedIds: string[] = [];

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const libsql = drizzle(client, { schema });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
		db = libsql as unknown as Db;

		// Seed 25 tests across three timestamp bands:
		// - 7 newer tests (updatedAt 60_000..60_006)
		// - 5 tied tests sharing identical updatedAt = 50_000 (spanning page 1 & page 2 at pageSize=10)
		// - 13 older tests (updatedAt 40_000..40_012)
		const newerSpecs: Array<{
			id: string;
			skill: "reading" | "listening";
			status: "ready" | "draft";
			tag: "Alpha" | "Beta";
			field: "title" | "description" | "collection" | "testGroup";
		}> = [
			{
				id: "new-0",
				skill: "reading",
				status: "ready",
				tag: "Alpha",
				field: "title",
			},
			{
				id: "new-1",
				skill: "reading",
				status: "ready",
				tag: "Alpha",
				field: "collection",
			},
			{
				id: "new-2",
				skill: "reading",
				status: "draft",
				tag: "Alpha",
				field: "description",
			},
			{
				id: "new-3",
				skill: "reading",
				status: "draft",
				tag: "Beta",
				field: "title",
			},
			{
				id: "new-4",
				skill: "listening",
				status: "ready",
				tag: "Alpha",
				field: "testGroup",
			},
			{
				id: "new-5",
				skill: "listening",
				status: "ready",
				tag: "Beta",
				field: "title",
			},
			{
				id: "new-6",
				skill: "listening",
				status: "draft",
				tag: "Alpha",
				field: "title",
			},
		];

		const tiedSpecs: Array<{
			id: string;
			skill: "reading" | "listening";
			status: "ready" | "draft";
			tag: "Alpha" | "Beta";
		}> = [
			{ id: "tie-a", skill: "reading", status: "ready", tag: "Beta" },
			{ id: "tie-b", skill: "listening", status: "draft", tag: "Alpha" },
			{ id: "tie-c", skill: "reading", status: "draft", tag: "Beta" },
			{ id: "tie-d", skill: "listening", status: "ready", tag: "Alpha" },
			{ id: "tie-e", skill: "reading", status: "ready", tag: "Alpha" },
		];

		const olderSpecs: Array<{
			id: string;
			skill: "reading" | "listening";
			status: "ready" | "draft";
		}> = [
			{ id: "old-00", skill: "reading", status: "ready" },
			{ id: "old-01", skill: "reading", status: "ready" },
			{ id: "old-02", skill: "reading", status: "ready" },
			{ id: "old-03", skill: "reading", status: "ready" },
			{ id: "old-04", skill: "reading", status: "ready" },
			{ id: "old-05", skill: "reading", status: "draft" },
			{ id: "old-06", skill: "reading", status: "draft" },
			{ id: "old-07", skill: "reading", status: "draft" },
			{ id: "old-08", skill: "listening", status: "ready" },
			{ id: "old-09", skill: "listening", status: "ready" },
			{ id: "old-10", skill: "listening", status: "draft" },
			{ id: "old-11", skill: "listening", status: "draft" },
			{ id: "old-12", skill: "listening", status: "draft" },
		];

		const rows: Array<typeof libraryTest.$inferInsert> = [];
		for (const [index, spec] of newerSpecs.entries()) {
			rows.push({
				id: spec.id,
				title:
					spec.field === "title"
						? `${spec.tag} Newer ${index}`
						: `Newer ${index}`,
				description:
					spec.field === "description" ? `${spec.tag} desc` : "plain desc",
				collection:
					spec.field === "collection" ? `${spec.tag} coll` : "plain coll",
				testGroup:
					spec.field === "testGroup" ? `${spec.tag} group` : "plain group",
				skill: spec.skill,
				status: spec.status,
				createdBy: "u-admin",
				updatedAt: new Date(60_000 + index),
			});
		}
		for (const spec of tiedSpecs) {
			rows.push({
				id: spec.id,
				title: `${spec.tag} Tied ${spec.id}`,
				skill: spec.skill,
				status: spec.status,
				createdBy: "u-admin",
				updatedAt: new Date(50_000),
			});
		}
		for (const [index, spec] of olderSpecs.entries()) {
			rows.push({
				id: spec.id,
				title: `Beta Older ${index}`,
				skill: spec.skill,
				status: spec.status,
				createdBy: "u-admin",
				updatedAt: new Date(40_000 + index),
			});
		}

		// Expected deterministic order: updatedAt DESC, id DESC
		expectedOrderedIds.push(
			...[...newerSpecs].reverse().map((s) => s.id),
			"tie-e",
			"tie-d",
			"tie-c",
			"tie-b",
			"tie-a",
			...[...olderSpecs].reverse().map((s) => s.id),
		);

		for (let i = 0; i < rows.length; i += 8) {
			await db.insert(libraryTest).values(rows.slice(i, i + 8));
		}

		await db.insert(libraryTestPart).values([
			{
				id: "pg-part-1",
				testId: "new-0",
				part: "p1",
				questions: JSON.stringify([
					{ stem: "Q1", answer: "A", alts: "" },
					{ stem: "Q2", answer: "B", alts: "" },
				]),
				updatedAt: new Date(60_000),
			},
			{
				id: "pg-part-2",
				testId: "new-0",
				part: "p2",
				questions: JSON.stringify([{ stem: "Q3", answer: "C", alts: "" }]),
				updatedAt: new Date(60_000),
			},
			{
				id: "pg-part-l1",
				testId: "new-4",
				part: "s1",
				questions: JSON.stringify([{ stem: "Q1", answer: "1", alts: "" }]),
				audioKey: "library/new-4/s1/a.mp3",
				updatedAt: new Date(60_004),
			},
		]);

		app = buildApp({
			getDb: () => db,
			authHandler: () => new Response(null, { status: 404 }),
			corsOrigin: [TEACHER_ORIGIN],
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (SESSIONS[key] ?? null) : null;
			},
			adminEmails: ADMIN_EMAILS,
			adminOrigins: [ADMIN_ORIGIN],
		});
	});

	test("slices pages cleanly for pageSize 10, 20, 50 and applies defaults when only one pagination param is provided", async () => {
		const page1Res = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=1&pageSize=10",
		)({ user: "admin" });
		expect(page1Res.status).toBe(200);
		expect(page1Res.headers.get("cache-control")).toBe("no-store");
		const page1 = libraryTestListPageResponseSchema.parse(
			await page1Res.json(),
		);
		expect(page1.total).toBe(25);
		expect(page1.page).toBe(1);
		expect(page1.pageSize).toBe(10);
		expect(page1.totalPages).toBe(3);
		expect(page1.tests).toHaveLength(10);

		const page2Res = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=2&pageSize=10",
		)({ user: "admin" });
		expect(page2Res.status).toBe(200);
		const page2 = libraryTestListPageResponseSchema.parse(
			await page2Res.json(),
		);
		expect(page2.page).toBe(2);
		expect(page2.tests).toHaveLength(10);

		const page3Res = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=3&pageSize=10",
		)({ user: "admin" });
		expect(page3Res.status).toBe(200);
		const page3 = libraryTestListPageResponseSchema.parse(
			await page3Res.json(),
		);
		expect(page3.page).toBe(3);
		expect(page3.tests).toHaveLength(5);

		const allIds = [...page1.tests, ...page2.tests, ...page3.tests].map(
			(t) => t.id,
		);
		expect(allIds).toEqual(expectedOrderedIds);

		// Part summaries are accurately attached on page items
		expect(page1.tests.find((t) => t.id === "new-0")).toMatchObject({
			partCount: 2,
			questionCount: 3,
			hasAllAudio: true,
		});
		expect(page1.tests.find((t) => t.id === "new-4")).toMatchObject({
			partCount: 1,
			questionCount: 1,
			hasAllAudio: false,
		});

		// Default pageSize=20 when only page=1 is passed
		const defaultSizeRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=1",
		)({ user: "admin" });
		expect(defaultSizeRes.status).toBe(200);
		const defaultSize = libraryTestListPageResponseSchema.parse(
			await defaultSizeRes.json(),
		);
		expect(defaultSize.page).toBe(1);
		expect(defaultSize.pageSize).toBe(20);
		expect(defaultSize.totalPages).toBe(2);
		expect(defaultSize.tests).toHaveLength(20);

		const page2DefaultSizeRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=2&pageSize=20",
		)({ user: "admin" });
		expect(page2DefaultSizeRes.status).toBe(200);
		const page2DefaultSize = libraryTestListPageResponseSchema.parse(
			await page2DefaultSizeRes.json(),
		);
		expect(page2DefaultSize.tests).toHaveLength(5);
		expect(
			[...defaultSize.tests, ...page2DefaultSize.tests].map((t) => t.id),
		).toEqual(expectedOrderedIds);

		// Default page=1 when only pageSize=10 is passed
		const defaultPageRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?pageSize=10",
		)({ user: "admin" });
		expect(defaultPageRes.status).toBe(200);
		const defaultPage = libraryTestListPageResponseSchema.parse(
			await defaultPageRes.json(),
		);
		expect(defaultPage.page).toBe(1);
		expect(defaultPage.pageSize).toBe(10);
		expect(defaultPage.tests.map((t) => t.id)).toEqual(
			expectedOrderedIds.slice(0, 10),
		);

		// pageSize=50 returns all 25 items on 1 page
		const largePageRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=1&pageSize=50",
		)({ user: "admin" });
		expect(largePageRes.status).toBe(200);
		const largePage = libraryTestListPageResponseSchema.parse(
			await largePageRes.json(),
		);
		expect(largePage.totalPages).toBe(1);
		expect(largePage.tests.map((t) => t.id)).toEqual(expectedOrderedIds);
	});

	test("uses deterministic id desc tie-breaker when multiple tests share updatedAt across page boundaries", async () => {
		const [p1Res, p2Res, unpaginatedRes] = await Promise.all([
			makeRequest(
				app,
				"GET",
				"/api/admin/library/tests?page=1&pageSize=10",
			)({ user: "admin" }),
			makeRequest(
				app,
				"GET",
				"/api/admin/library/tests?page=2&pageSize=10",
			)({ user: "admin" }),
			makeRequest(app, "GET", "/api/admin/library/tests")({ user: "admin" }),
		]);
		const p1 = libraryTestListPageResponseSchema.parse(await p1Res.json());
		const p2 = libraryTestListPageResponseSchema.parse(await p2Res.json());
		expect(unpaginatedRes.headers.get("cache-control")).toBe("no-store");
		const unpaginated = (await unpaginatedRes.json()) as {
			tests: Array<{ id: string }>;
		};

		// Page 1 ends with tie-e, tie-d, tie-c and page 2 starts with tie-b, tie-a
		expect(p1.tests.slice(-3).map((t) => t.id)).toEqual([
			"tie-e",
			"tie-d",
			"tie-c",
		]);
		expect(p2.tests.slice(0, 2).map((t) => t.id)).toEqual(["tie-b", "tie-a"]);

		const p1Ids = new Set(p1.tests.map((t) => t.id));
		for (const item of p2.tests) {
			expect(p1Ids.has(item.id)).toBe(false);
		}
		expect(unpaginated.tests.map((t) => t.id)).toEqual(expectedOrderedIds);
	});

	test("computes cross-dimensional facet counts accurately across skill, status, and q filters", async () => {
		// Unfiltered baseline
		const allRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=1&pageSize=10",
		)({ user: "admin" });
		const all = libraryTestListPageResponseSchema.parse(await allRes.json());
		expect(all.total).toBe(25);
		expect(all.counts).toEqual({
			skill: { reading: 15, listening: 10 },
			status: { draft: 11, ready: 14 },
		});

		// Filtering by skill=reading preserves counts.skill.listening while narrowing counts.status
		const readingRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=1&pageSize=10&skill=reading",
		)({ user: "admin" });
		const reading = libraryTestListPageResponseSchema.parse(
			await readingRes.json(),
		);
		expect(reading.total).toBe(15);
		expect(reading.totalPages).toBe(2);
		expect(reading.tests.every((t) => t.skill === "reading")).toBe(true);
		expect(reading.counts).toEqual({
			skill: { reading: 15, listening: 10 },
			status: { draft: 6, ready: 9 },
		});

		// Filtering by status=ready preserves counts.status.draft while narrowing counts.skill
		const readyRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=1&pageSize=10&status=ready",
		)({ user: "admin" });
		const ready = libraryTestListPageResponseSchema.parse(
			await readyRes.json(),
		);
		expect(ready.total).toBe(14);
		expect(ready.tests.every((t) => t.status === "ready")).toBe(true);
		expect(ready.counts).toEqual({
			skill: { reading: 9, listening: 5 },
			status: { draft: 11, ready: 14 },
		});

		// Combining q=Alpha narrows both facet dimensions
		const searchRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=1&pageSize=10&q=Alpha",
		)({ user: "admin" });
		const search = libraryTestListPageResponseSchema.parse(
			await searchRes.json(),
		);
		expect(search.total).toBe(8);
		expect(search.counts).toEqual({
			skill: { reading: 4, listening: 4 },
			status: { draft: 3, ready: 5 },
		});

		// Combining skill + status + q computes each facet without its own dimension
		const combinedRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=1&pageSize=10&skill=reading&status=ready&q=Alpha",
		)({ user: "admin" });
		const combined = libraryTestListPageResponseSchema.parse(
			await combinedRes.json(),
		);
		expect(combined.total).toBe(3);
		expect(combined.totalPages).toBe(1);
		expect(combined.tests.map((t) => t.id)).toEqual([
			"new-1",
			"new-0",
			"tie-e",
		]);
		expect(combined.counts).toEqual({
			skill: { reading: 3, listening: 2 },
			status: { draft: 1, ready: 3 },
		});
	});

	test("handles out-of-range page and zero-match queries gracefully", async () => {
		const outOfRangeRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=99&pageSize=10",
		)({ user: "admin" });
		expect(outOfRangeRes.status).toBe(200);
		const outOfRange = libraryTestListPageResponseSchema.parse(
			await outOfRangeRes.json(),
		);
		expect(outOfRange).toEqual({
			tests: [],
			total: 25,
			page: 99,
			pageSize: 10,
			totalPages: 3,
			counts: {
				skill: { reading: 15, listening: 10 },
				status: { draft: 11, ready: 14 },
			},
		});

		const emptyRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests?page=1&pageSize=20&q=NoSuchMatchKeyword",
		)({ user: "admin" });
		expect(emptyRes.status).toBe(200);
		const empty = libraryTestListPageResponseSchema.parse(
			await emptyRes.json(),
		);
		expect(empty).toEqual({
			tests: [],
			total: 0,
			page: 1,
			pageSize: 20,
			totalPages: 1,
			counts: {
				skill: { reading: 0, listening: 0 },
				status: { draft: 0, ready: 0 },
			},
		});
	});

	test("rejects invalid page and pageSize query parameters with 400", async () => {
		for (const badPage of ["0", "-1", "abc", "1.5", "01", "100001", ""]) {
			const res = await makeRequest(
				app,
				"GET",
				`/api/admin/library/tests?page=${encodeURIComponent(badPage)}`,
			)({ user: "admin" });
			expect(res.status, `page=${badPage}`).toBe(400);
			expect(await res.json()).toEqual({ error: "invalid page" });
		}

		for (const badPageSize of ["15", "100", "0", "020", "abc", ""]) {
			const res = await makeRequest(
				app,
				"GET",
				`/api/admin/library/tests?pageSize=${encodeURIComponent(badPageSize)}`,
			)({ user: "admin" });
			expect(res.status, `pageSize=${badPageSize}`).toBe(400);
			expect(await res.json()).toEqual({ error: "invalid pageSize" });
		}
	});
});

function createMemoryMediaStore() {
	const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
	const store: MediaStore = {
		async put(key, body, meta) {
			const bytes = new Uint8Array(await new Response(body).arrayBuffer());
			if (meta.size !== bytes.byteLength) {
				throw new MediaSizeMismatchError(meta.size);
			}
			objects.set(key, { bytes, contentType: meta.contentType });
		},
		async get(key) {
			const obj = objects.get(key);
			if (!obj) return null;
			return {
				body: new Response(obj.bytes).body as ReadableStream,
				contentType: obj.contentType,
				size: obj.bytes.byteLength,
			};
		},
		async delete(key) {
			objects.delete(key);
		},
	};
	return { objects, store };
}

const VALID_PNG_BYTES = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const VALID_JPEG_BYTES = new Uint8Array([
	0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);
const VALID_WEBP_BYTES = new TextEncoder().encode(
	"RIFF\x18\x00\x00\x00WEBPVP8 \x0c\x00\x00\x00",
);

describe("admin library exercise illustration management (/api/admin/library/exercises/:id/image*)", () => {
	let db: Db;
	let app: ServerApp;
	let appNoGen: ServerApp;
	let appNoStore: ServerApp;
	let objects: Map<string, { bytes: Uint8Array; contentType: string }>;
	let fakeGen: ReturnType<typeof createFakeReadingIllustrationGenerator>;
	const bgPromises: Promise<unknown>[] = [];

	const drainBg = async () => {
		while (bgPromises.length > 0) {
			const batch = bgPromises.splice(0, bgPromises.length);
			await Promise.allSettled(batch);
		}
	};

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const libsql = drizzle(client, { schema });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
		db = libsql as unknown as Db;

		await db.insert(schema.organization).values([
			{ id: "org-1", name: "Org 1" },
			{ id: "org-2", name: "Org 2" },
		]);

		const mem = createMemoryMediaStore();
		objects = mem.objects;
		fakeGen = createFakeReadingIllustrationGenerator();

		const sessionFor = async (headers: Headers) => {
			const key = headers.get("x-test-user");
			return key ? (SESSIONS[key] ?? null) : null;
		};

		app = buildApp({
			getDb: () => db,
			authHandler: () => new Response(null, { status: 404 }),
			corsOrigin: [TEACHER_ORIGIN],
			getSessionUser: sessionFor,
			adminEmails: ADMIN_EMAILS,
			adminOrigins: [ADMIN_ORIGIN],
			getLibraryAudioStore: () => mem.store,
			getReadingIllustrationGenerator: () => fakeGen,
			runInBackground: (p) => {
				bgPromises.push(p);
			},
		});
		appNoGen = buildApp({
			getDb: () => db,
			authHandler: () => new Response(null, { status: 404 }),
			corsOrigin: [TEACHER_ORIGIN],
			getSessionUser: sessionFor,
			adminEmails: ADMIN_EMAILS,
			adminOrigins: [ADMIN_ORIGIN],
			getLibraryAudioStore: () => mem.store,
		});
		appNoStore = buildApp({
			getDb: () => db,
			authHandler: () => new Response(null, { status: 404 }),
			corsOrigin: [TEACHER_ORIGIN],
			getSessionUser: sessionFor,
			adminEmails: ADMIN_EMAILS,
			adminOrigins: [ADMIN_ORIGIN],
			getReadingIllustrationGenerator: () => fakeGen,
		});
	});

	async function seedExercise(opts: {
		id: string;
		skill?: string;
		type?: string;
		title?: string;
		imageUrl?: string;
		questions?: unknown[];
	}) {
		await db.insert(schema.libraryExercise).values({
			id: opts.id,
			skill: opts.skill ?? "reading",
			part: opts.skill === "grammar" ? "g1" : "p1",
			type: opts.type ?? "mcq",
			title: opts.title ?? `Exercise ${opts.id}`,
			passage: "<p>A rich reading passage for testing illustrations.</p>",
			questions: JSON.stringify(
				opts.questions ?? [
					{ stem: "Question 1?", opts: ["A", "B"], answer: "A", alts: "" },
				],
			),
			imageUrl: opts.imageUrl ?? "",
			status: "ready",
		});
	}

	async function seedAssignmentPrompt(opts: {
		id: string;
		orgId: string;
		libraryRef: string | null;
		skill?: string;
		type?: string;
		imageUrl?: string;
		questions?: string;
		groups?: string;
	}) {
		await db.insert(schema.assignmentPrompt).values({
			id: opts.id,
			orgId: opts.orgId,
			task: "task2",
			genre: "",
			skill: opts.skill ?? "reading",
			part: "p1",
			type: opts.type ?? "mcq",
			title: `Prompt ${opts.id}`,
			prompt: "",
			passage: "<p>Passage</p>",
			imageUrl: opts.imageUrl ?? "",
			questions:
				opts.questions ??
				JSON.stringify([
					{ stem: "Q1?", opts: ["A", "B"], answer: "A", alts: "" },
				]),
			groups: opts.groups ?? "[]",
			libraryRef: opts.libraryRef,
			status: "ready",
		});
	}

	test("enforces admin auth, CSRF origin, anchored raw upload path check, and reading non-diagram eligibility", async () => {
		await seedExercise({ id: "ex-auth-read" });
		await seedExercise({
			id: "ex-auth-grammar",
			skill: "grammar",
			type: "mcq",
		});
		await seedExercise({
			id: "ex-auth-diagram",
			skill: "reading",
			type: "diagram",
		});
		await seedExercise({
			id: "ex-auth-pin",
			skill: "reading",
			type: "mcq",
			questions: [
				{
					stem: "Pin Q",
					opts: ["A", "B"],
					answer: "A",
					alts: "",
					pin: { x: 10, y: 20 },
				},
			],
		});

		// Auth & CSRF
		expect(
			(
				await makeRequest(
					app,
					"PATCH",
					"/api/admin/library/exercises/ex-auth-read/image",
				)({ body: { imageUrl: "" } })
			).status,
		).toBe(401);
		expect(
			(
				await makeRequest(
					app,
					"PATCH",
					"/api/admin/library/exercises/ex-auth-read/image",
				)({ user: "teacher", body: { imageUrl: "" } })
			).status,
		).toBe(403);
		expect(
			(
				await makeRequest(
					app,
					"PATCH",
					"/api/admin/library/exercises/ex-auth-read/image",
				)({ user: "admin", origin: TEACHER_ORIGIN, body: { imageUrl: "" } })
			).status,
		).toBe(403);
		expect(
			(
				await makeRequest(
					app,
					"PATCH",
					"/api/admin/library/exercises/ex-auth-read/image",
				)({
					user: "admin",
					contentType: "text/plain",
					body: { imageUrl: "" },
				})
			).status,
		).toBe(415);

		// Raw binary bypass must NOT match arbitrary paths ending in /image
		const badPathPut = await app.request(
			"/api/admin/library/exercises/ex-auth-read/nested/image",
			{
				method: "PUT",
				headers: {
					origin: ADMIN_ORIGIN,
					cookie: "better-auth.session_token=t",
					"x-test-user": "admin",
					"content-type": "image/png",
				},
				body: VALID_PNG_BYTES,
			},
		);
		expect(badPathPut.status).toBe(415);

		// 404 & 422 eligibility checks
		const notFound = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/exercises/missing-id/image",
		)({ user: "admin", body: { imageUrl: "https://cdn.example.com/a.png" } });
		expect(notFound.status).toBe(404);
		expect((await notFound.json()) as { code?: string }).toMatchObject({
			code: EXERCISE_IMAGE_ERROR_CODES.EXERCISE_NOT_FOUND,
		});

		for (const ineligibleId of [
			"ex-auth-grammar",
			"ex-auth-diagram",
			"ex-auth-pin",
		]) {
			const res = await makeRequest(
				app,
				"PATCH",
				`/api/admin/library/exercises/${ineligibleId}/image`,
			)({ user: "admin", body: { imageUrl: "https://cdn.example.com/a.png" } });
			expect(res.status, ineligibleId).toBe(422);
			expect((await res.json()) as { code?: string }).toMatchObject({
				code: EXERCISE_IMAGE_ERROR_CODES.NOT_SUPPORTED,
			});
		}
	});

	test("PUT /exercises/:id/image validates headers, magic bytes, uploads to R2 library-images/spex-*, and serves publicly", async () => {
		await seedExercise({ id: "ex-upload" });

		// Missing store -> 503
		const noStoreRes = await appNoStore.request(
			"/api/admin/library/exercises/ex-upload/image",
			{
				method: "PUT",
				headers: {
					origin: ADMIN_ORIGIN,
					cookie: "better-auth.session_token=t",
					"x-test-user": "admin",
					"content-type": "image/png",
					"content-length": String(VALID_PNG_BYTES.byteLength),
					"x-file-name": "pic.png",
				},
				body: VALID_PNG_BYTES,
			},
		);
		expect(noStoreRes.status).toBe(503);

		// Missing Content-Length -> 411, 0 -> 400, too large -> 413, bad MIME -> 415, polyglot -> 415
		expect(
			(
				await app.request("/api/admin/library/exercises/ex-upload/image", {
					method: "PUT",
					headers: {
						origin: ADMIN_ORIGIN,
						cookie: "better-auth.session_token=t",
						"x-test-user": "admin",
						"content-type": "image/png",
						"x-file-name": "pic.png",
					},
				})
			).status,
		).toBe(411);

		expect(
			(
				await app.request("/api/admin/library/exercises/ex-upload/image", {
					method: "PUT",
					headers: {
						origin: ADMIN_ORIGIN,
						cookie: "better-auth.session_token=t",
						"x-test-user": "admin",
						"content-type": "image/png",
						"content-length": String(ASSIGNMENT_IMAGE_UPLOAD_MAX_BYTES + 1),
						"x-file-name": "big.png",
					},
				})
			).status,
		).toBe(413);

		expect(
			(
				await app.request("/api/admin/library/exercises/ex-upload/image", {
					method: "PUT",
					headers: {
						origin: ADMIN_ORIGIN,
						cookie: "better-auth.session_token=t",
						"x-test-user": "admin",
						"content-type": "image/svg+xml",
						"content-length": "12",
						"x-file-name": "xss.svg",
					},
					body: new TextEncoder().encode("<svg></svg> "),
				})
			).status,
		).toBe(415);

		expect(
			(
				await app.request("/api/admin/library/exercises/ex-upload/image", {
					method: "PUT",
					headers: {
						origin: ADMIN_ORIGIN,
						cookie: "better-auth.session_token=t",
						"x-test-user": "admin",
						"content-type": "image/png",
						"content-length": "12",
						"x-file-name": "fake.png",
					},
					body: new TextEncoder().encode("<html>nope! "),
				})
			).status,
		).toBe(415);

		// Valid PNG, JPEG (with image/jpg alias), and WebP roundtrips
		for (const [ct, name, bytes, ext] of [
			["image/png", "photo.png", VALID_PNG_BYTES, "png"],
			["image/jpg", "photo.jpg", VALID_JPEG_BYTES, "jpg"],
			["image/webp", "photo.webp", VALID_WEBP_BYTES, "webp"],
		] as const) {
			const res = await app.request(
				"/api/admin/library/exercises/ex-upload/image",
				{
					method: "PUT",
					headers: {
						origin: ADMIN_ORIGIN,
						cookie: "better-auth.session_token=t",
						"x-test-user": "admin",
						"content-type": ct,
						"content-length": String(bytes.byteLength),
						"x-file-name": encodeURIComponent(name),
					},
					body: bytes,
				},
			);
			expect(res.status, name).toBe(200);
			const payload = (await res.json()) as {
				exercise: { imageUrl: string };
				propagatedCount: number;
			};
			expect(payload.exercise.imageUrl).toMatch(
				new RegExp(`^/public/library-images/spex-[a-f0-9-]+\\.${ext}$`),
			);
			const publicFetch = await app.request(payload.exercise.imageUrl);
			expect(publicFetch.status).toBe(200);
		}
		await drainBg();
	});

	test("POST /exercises/:id/image/generate enforces force, maps GLM errors, stores 16:9 PNG, and cleans up old spex-* on replace", async () => {
		await seedExercise({
			id: "ex-gen",
			title: "Buổi 1 — Solar cities",
		});

		// Generator disabled -> 503 EXERCISE_IMAGE_GEN_DISABLED
		const disabledRes = await makeRequest(
			appNoGen,
			"POST",
			"/api/admin/library/exercises/ex-gen/image/generate",
		)({ user: "admin", body: {} });
		expect(disabledRes.status).toBe(503);
		expect((await disabledRes.json()) as { code?: string }).toMatchObject({
			code: EXERCISE_IMAGE_ERROR_CODES.GEN_DISABLED,
		});

		// Success with empty body / force:false when no existing image
		const firstGenRes = await makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises/ex-gen/image/generate",
		)({ user: "admin", body: {} });
		expect(firstGenRes.status).toBe(200);
		const firstGen = (await firstGenRes.json()) as {
			exercise: { imageUrl: string };
			propagatedCount: number;
		};
		expect(firstGen.exercise.imageUrl).toMatch(
			/^\/public\/library-images\/spex-[a-f0-9-]+\.png$/,
		);
		const firstKey = `library-images/${firstGen.exercise.imageUrl.split("/").pop()}`;
		expect(objects.has(firstKey)).toBe(true);

		// Already exists + force:false -> 409 EXERCISE_IMAGE_ALREADY_EXISTS
		const conflictRes = await makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises/ex-gen/image/generate",
		)({ user: "admin", body: { force: false } });
		expect(conflictRes.status).toBe(409);
		expect((await conflictRes.json()) as { code?: string }).toMatchObject({
			code: EXERCISE_IMAGE_ERROR_CODES.IMAGE_ALREADY_EXISTS,
		});

		// Error mapping via customPrompt markers
		const rateRes = await makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises/ex-gen/image/generate",
		)({ user: "admin", body: { prompt: "__glm_rate_limit__", force: true } });
		expect(rateRes.status).toBe(429);
		expect(rateRes.headers.get("retry-after")).toBe("5");
		expect((await rateRes.json()) as { code?: string }).toMatchObject({
			code: EXERCISE_IMAGE_ERROR_CODES.GEN_RATE_LIMITED,
		});

		const blockedRes = await makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises/ex-gen/image/generate",
		)({ user: "admin", body: { prompt: "__glm_blocked__", force: true } });
		expect(blockedRes.status).toBe(422);
		expect((await blockedRes.json()) as { code?: string }).toMatchObject({
			code: EXERCISE_IMAGE_ERROR_CODES.GEN_CONTENT_BLOCKED,
		});

		const timeoutRes = await makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises/ex-gen/image/generate",
		)({ user: "admin", body: { prompt: "__glm_timeout__", force: true } });
		expect(timeoutRes.status).toBe(504);

		const failRes = await makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises/ex-gen/image/generate",
		)({ user: "admin", body: { prompt: "__glm_fail__", force: true } });
		expect(failRes.status).toBe(502);

		// Regenerate with force:true + customPrompt -> replaces old unreferenced spex-* in R2
		const secondGenRes = await makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises/ex-gen/image/generate",
		)({
			user: "admin",
			body: { prompt: "Warm sunlit solar rooftop town", force: true },
		});
		expect(secondGenRes.status).toBe(200);
		const secondGen = (await secondGenRes.json()) as {
			exercise: { imageUrl: string };
		};
		expect(secondGen.exercise.imageUrl).not.toBe(firstGen.exercise.imageUrl);
		await drainBg();
		expect(objects.has(firstKey)).toBe(false);
		expect(
			objects.has(
				`library-images/${secondGen.exercise.imageUrl.split("/").pop()}`,
			),
		).toBe(true);
	});

	test("atomically propagates to active and @superseded: assignment_prompt rows, preserves INF-03/diagram/pin/malformed JSON, and protects ref-counted R2 keys", async () => {
		const initialUrl = "/public/library-images/spex-initial-ref.png";
		objects.set("library-images/spex-initial-ref.png", {
			bytes: VALID_PNG_BYTES,
			contentType: "image/png",
		});
		const hwUrl = "/public/library-images/hw-keep-forever.webp";
		objects.set("library-images/hw-keep-forever.webp", {
			bytes: VALID_WEBP_BYTES,
			contentType: "image/webp",
		});

		await seedExercise({ id: "ex-prop", imageUrl: initialUrl });
		await seedExercise({ id: "ex-prop0", imageUrl: initialUrl }); // sibling prefix trap

		// 1. Active matching oldUrl -> UPDATED
		await seedAssignmentPrompt({
			id: "ap-active-match",
			orgId: "org-1",
			libraryRef: "library_exercise:ex-prop",
			imageUrl: initialUrl,
		});
		// 2. Active empty image_url -> UPDATED
		await seedAssignmentPrompt({
			id: "ap-active-empty",
			orgId: "org-2",
			libraryRef: "library_exercise:ex-prop",
			imageUrl: "",
		});
		// 3. Superseded matching oldUrl -> UPDATED
		await seedAssignmentPrompt({
			id: "ap-superseded",
			orgId: "org-1",
			libraryRef: "library_exercise:ex-prop@superseded:old-1",
			imageUrl: initialUrl,
		});
		// 4. Teacher-customized imageUrl (INF-03) -> PRESERVED (even if holding initialUrl? Wait: customized holds something else!)
		await seedAssignmentPrompt({
			id: "ap-custom",
			orgId: "org-1",
			libraryRef: "library_exercise:ex-prop@superseded:custom-1",
			imageUrl: "https://cdn.example.com/teacher-custom.png",
		});
		// 5. Diagram type -> SKIPPED
		await seedAssignmentPrompt({
			id: "ap-diagram",
			orgId: "org-1",
			libraryRef: "library_exercise:ex-prop@superseded:diag-1",
			type: "diagram",
			imageUrl: initialUrl,
		});
		// 6. Question with pin -> SKIPPED
		await seedAssignmentPrompt({
			id: "ap-pin",
			orgId: "org-1",
			libraryRef: "library_exercise:ex-prop@superseded:pin-1",
			imageUrl: initialUrl,
			questions: JSON.stringify([
				{ stem: "Pin", answer: "A", alts: "", pin: { x: 10, y: 20 } },
			]),
		});
		// 7. Group with diagram -> SKIPPED
		await seedAssignmentPrompt({
			id: "ap-group-diagram",
			orgId: "org-1",
			libraryRef: "library_exercise:ex-prop@superseded:grp-1",
			imageUrl: initialUrl,
			groups: JSON.stringify([
				{
					id: "g1",
					type: "diagram",
					instruction: "Label",
					startIndex: 0,
					count: 1,
					optionBank: [],
				},
			]),
		});
		// 8. Malformed JSON in questions & groups -> MUST NOT CRASH, and still updates because non-diagram
		await seedAssignmentPrompt({
			id: "ap-malformed",
			orgId: "org-1",
			libraryRef: "library_exercise:ex-prop@superseded:bad-json",
			imageUrl: "",
			questions: "{not-json",
			groups: "123",
		});
		// 9. Sibling prefix & wildcard trap -> UNTOUCHED
		await seedAssignmentPrompt({
			id: "ap-sibling",
			orgId: "org-1",
			libraryRef: "library_exercise:ex-prop0",
			imageUrl: initialUrl,
		});
		await seedAssignmentPrompt({
			id: "ap-wildcard",
			orgId: "org-1",
			libraryRef: "libraryXexercise:ex-prop",
			imageUrl: initialUrl,
		});

		// Replace ex-prop's image via PATCH -> 4 prompts updated (ap-active-match, ap-active-empty, ap-superseded, ap-malformed)
		const newUrl = "https://cdn.example.com/updated-reading.webp";
		const patchRes = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/exercises/ex-prop/image",
		)({ user: "admin", body: { imageUrl: newUrl } });
		expect(patchRes.status).toBe(200);
		const patchBody = (await patchRes.json()) as {
			exercise: { imageUrl: string };
			propagatedCount: number;
		};
		expect(patchBody.exercise.imageUrl).toBe(newUrl);
		expect(patchBody.propagatedCount).toBe(4);
		await drainBg();

		// spex-initial-ref.png MUST STAY in R2 because ex-prop0, ap-diagram, ap-pin, ap-group-diagram, ap-sibling still reference it!
		expect(objects.has("library-images/spex-initial-ref.png")).toBe(true);

		const promptRows = await db.select().from(schema.assignmentPrompt);
		const byId = new Map(promptRows.map((r) => [r.id, r.imageUrl]));
		expect(byId.get("ap-active-match")).toBe(newUrl);
		expect(byId.get("ap-active-empty")).toBe(newUrl);
		expect(byId.get("ap-superseded")).toBe(newUrl);
		expect(byId.get("ap-malformed")).toBe(newUrl);
		expect(byId.get("ap-custom")).toBe(
			"https://cdn.example.com/teacher-custom.png",
		);
		expect(byId.get("ap-diagram")).toBe(initialUrl);
		expect(byId.get("ap-pin")).toBe(initialUrl);
		expect(byId.get("ap-group-diagram")).toBe(initialUrl);
		expect(byId.get("ap-sibling")).toBe(initialUrl);
		expect(byId.get("ap-wildcard")).toBe(initialUrl);

		// Clearing image ("") must NOT count already-empty rows (propagatedCount === 4)
		await seedAssignmentPrompt({
			id: "ap-already-empty",
			orgId: "org-1",
			libraryRef: "library_exercise:ex-prop@superseded:empty-already",
			imageUrl: "",
		});
		const clearRes = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/exercises/ex-prop/image",
		)({ user: "admin", body: { imageUrl: "" } });
		expect(clearRes.status).toBe(200);
		const clearBody = (await clearRes.json()) as { propagatedCount: number };
		expect(clearBody.propagatedCount).toBe(4);

		// Idempotent no-op returns propagatedCount: 0
		const noopRes = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/exercises/ex-prop/image",
		)({ user: "admin", body: { imageUrl: "" } });
		expect(noopRes.status).toBe(200);
		expect(
			((await noopRes.json()) as { propagatedCount: number }).propagatedCount,
		).toBe(0);

		// Replacing hw-* NEVER deletes hw-* from R2
		await db
			.update(schema.libraryExercise)
			.set({ imageUrl: hwUrl })
			.where(eq(schema.libraryExercise.id, "ex-prop"));
		await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/exercises/ex-prop/image",
		)({ user: "admin", body: { imageUrl: "" } });
		await drainBg();
		expect(objects.has("library-images/hw-keep-forever.webp")).toBe(true);
	});

	test("returns 409 EXERCISE_IMAGE_CHANGED and discards new R2 object on concurrent CAS conflict", async () => {
		await seedExercise({
			id: "ex-cas",
			title: "CAS Race Exercise",
			imageUrl: "",
		});

		const objectsBefore = new Set(objects.keys());
		let racedOnce = false;
		const racingGen: ReadingIllustrationGenerator = {
			async generate(input) {
				if (!racedOnce) {
					racedOnce = true;
					// Simulate another admin winning the write while GLM was generating
					await db
						.update(schema.libraryExercise)
						.set({ imageUrl: "https://cdn.example.com/winner.webp" })
						.where(eq(schema.libraryExercise.id, "ex-cas"));
				}
				return fakeGen.generate(input);
			},
		};

		const raceApp = buildApp({
			getDb: () => db,
			authHandler: () => new Response(null, { status: 404 }),
			corsOrigin: [TEACHER_ORIGIN],
			getSessionUser: async (headers) => {
				const key = headers.get("x-test-user");
				return key ? (SESSIONS[key] ?? null) : null;
			},
			adminEmails: ADMIN_EMAILS,
			adminOrigins: [ADMIN_ORIGIN],
			getLibraryAudioStore: () => ({
				async put(key, body, meta) {
					const bytes = new Uint8Array(await new Response(body).arrayBuffer());
					objects.set(key, { bytes, contentType: meta.contentType });
				},
				async get(key) {
					const obj = objects.get(key);
					if (!obj) return null;
					return {
						body: new Response(obj.bytes).body as ReadableStream,
						contentType: obj.contentType,
						size: obj.bytes.byteLength,
					};
				},
				async delete(key) {
					objects.delete(key);
				},
			}),
			getReadingIllustrationGenerator: () => racingGen,
			runInBackground: (p) => {
				bgPromises.push(p);
			},
		});

		const res = await makeRequest(
			raceApp,
			"POST",
			"/api/admin/library/exercises/ex-cas/image/generate",
		)({ user: "admin", body: {} });
		expect(res.status).toBe(409);
		expect((await res.json()) as { code?: string }).toMatchObject({
			code: EXERCISE_IMAGE_ERROR_CODES.IMAGE_CHANGED,
		});
		await drainBg();
		// Newly uploaded object must be discarded; winner's URL stays in DB
		expect(new Set(objects.keys())).toEqual(objectsBefore);
		const [row] = await db
			.select({ imageUrl: schema.libraryExercise.imageUrl })
			.from(schema.libraryExercise)
			.where(eq(schema.libraryExercise.id, "ex-cas"));
		expect(row?.imageUrl).toBe("https://cdn.example.com/winner.webp");
	});

	test("fails closed on malformed or over-cap questions JSON in /exercises/:id/image*", async () => {
		await seedExercise({
			id: "ex-corrupt-q",
			title: "Corrupted Questions Reading",
		});
		await db
			.update(schema.libraryExercise)
			.set({ questions: "{not-valid-json" })
			.where(eq(schema.libraryExercise.id, "ex-corrupt-q"));
		const patchCorrupt = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/exercises/ex-corrupt-q/image",
		)({ user: "admin", body: { imageUrl: "https://cdn.example.com/a.webp" } });
		expect(patchCorrupt.status).toBe(422);
		expect((await patchCorrupt.json()) as { code?: string }).toMatchObject({
			code: EXERCISE_IMAGE_ERROR_CODES.NOT_SUPPORTED,
		});

		const fortyOneWithDiagram = [
			...Array.from({ length: 40 }, (_, i) => ({
				stem: `Question ${i + 1}`,
				opts: ["A", "B"],
				answer: "A",
				alts: "",
				type: null,
				pin: null,
			})),
			{
				stem: "Diagram Q41",
				opts: null,
				answer: "bridge",
				alts: "",
				type: "diagram",
				pin: { x: 0.4, y: 0.5 },
			},
		];
		await seedExercise({
			id: "ex-41-diagram",
			title: "41 Questions Diagram Reading",
			questions: fortyOneWithDiagram,
		});
		const genOverCap = await makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises/ex-41-diagram/image/generate",
		)({ user: "admin", body: {} });
		expect(genOverCap.status).toBe(422);
		expect((await genOverCap.json()) as { code?: string }).toMatchObject({
			code: EXERCISE_IMAGE_ERROR_CODES.NOT_SUPPORTED,
		});
	});

	test("PUT /exercises/:id propagates imageUrl cleanly while preserving teacher overrides", async () => {
		const initialUrl = "/study-pack-images/first-step-gt2/initial.webp";
		const updatedUrl = "/study-pack-images/first-step-gt2/updated.webp";
		await seedExercise({
			id: "ex-put-prop",
			title: "PUT Propagated Reading",
			imageUrl: initialUrl,
		});
		await seedAssignmentPrompt({
			id: "prompt-put-eligible",
			orgId: "org-1",
			libraryRef: "library_exercise:ex-put-prop",
			imageUrl: initialUrl,
		});
		await seedAssignmentPrompt({
			id: "prompt-put-override",
			orgId: "org-2",
			libraryRef: "library_exercise:ex-put-prop",
			imageUrl: "https://teacher.example.com/custom.webp",
		});

		const putRes = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/exercises/ex-put-prop",
		)({
			user: "admin",
			body: {
				skill: "reading",
				part: "p3",
				type: "mcq",
				title: "PUT Propagated Reading",
				passage: "<p>Passage body</p>",
				imageUrl: updatedUrl,
				questions: [{ stem: "Q1?", opts: ["A", "B"], answer: "A", alts: "" }],
				status: "ready",
			},
		});
		expect(putRes.status).toBe(200);

		const [eligibleRow] = await db
			.select({ imageUrl: schema.assignmentPrompt.imageUrl })
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "prompt-put-eligible"));
		const [overrideRow] = await db
			.select({ imageUrl: schema.assignmentPrompt.imageUrl })
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "prompt-put-override"));
		expect(eligibleRow?.imageUrl).toBe(updatedUrl);
		expect(overrideRow?.imageUrl).toBe(
			"https://teacher.example.com/custom.webp",
		);
	});
});

describe("admin library exercise edit, audio R2 & safe propagation (#1264)", () => {
	let db: Db;
	let app: ServerApp;
	let objects: Map<string, { bytes: Uint8Array; contentType: string }>;
	let fetchExternalAudioSpy: ReturnType<typeof vi.fn>;
	const bgPromises: Promise<unknown>[] = [];

	const drainBg = async () => {
		while (bgPromises.length > 0) {
			const batch = bgPromises.splice(0, bgPromises.length);
			await Promise.allSettled(batch);
		}
	};

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON");
		const libsql = drizzle(client, { schema });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
		db = libsql as unknown as Db;

		await db.insert(schema.organization).values([
			{ id: "org-edit-1", name: "Org Edit 1" },
			{ id: "org-edit-2", name: "Org Edit 2" },
		]);
		await db.insert(schema.classTable).values({
			id: "cls-edit-1",
			orgId: "org-edit-1",
			name: "Class Edit 1",
			level: "5.5",
			type: "ielts",
			skills: '["reading","listening"]',
			mode: "Online",
			schedule: '{"days":[1],"start":"18:00","end":"20:00"}',
			sessionsTotal: 10,
			sessionsDone: 0,
			status: "active",
			startDate: "2026-12-01",
			notes: "",
		});
		await db.insert(schema.student).values({
			id: "stu-edit-1",
			orgId: "org-edit-1",
			name: "Student One",
			email: "stu1@test.local",
		});

		const memObjects = new Map<
			string,
			{ bytes: Uint8Array; contentType: string }
		>();
		objects = memObjects;
		const rangeStore: MediaStore = {
			async put(key, body, meta) {
				const bytes = new Uint8Array(await new Response(body).arrayBuffer());
				if (meta.size !== bytes.byteLength) {
					throw new MediaSizeMismatchError(meta.size);
				}
				memObjects.set(key, { bytes, contentType: meta.contentType });
			},
			async head(key) {
				const obj = memObjects.get(key);
				if (!obj) return null;
				return {
					contentType: obj.contentType,
					size: obj.bytes.byteLength,
					etag: `etag-${key}-${obj.bytes.byteLength}`,
				};
			},
			async get(key, range) {
				const obj = memObjects.get(key);
				if (!obj) return null;
				const offset = range?.offset ?? 0;
				const end =
					range?.length !== undefined
						? Math.min(obj.bytes.byteLength, offset + range.length)
						: obj.bytes.byteLength;
				const sliced = obj.bytes.subarray(offset, end);
				return {
					body: new Response(sliced).body as ReadableStream,
					contentType: obj.contentType,
					size: obj.bytes.byteLength,
					etag: `etag-${key}-${obj.bytes.byteLength}`,
					...(range ? { range: { offset, length: sliced.byteLength } } : {}),
				};
			},
			async delete(key) {
				memObjects.delete(key);
			},
		};

		fetchExternalAudioSpy = vi.fn(async () => {
			return new Response(mp3Bytes(256), {
				status: 200,
				headers: {
					"content-type": "audio/mpeg",
					"content-length": "256",
				},
			});
		});

		const sessionFor = async (headers: Headers) => {
			const key = headers.get("x-test-user");
			return key ? (SESSIONS[key] ?? null) : null;
		};

		app = buildApp({
			getDb: () => db,
			authHandler: () => new Response(null, { status: 404 }),
			corsOrigin: [TEACHER_ORIGIN],
			getSessionUser: sessionFor,
			adminEmails: ADMIN_EMAILS,
			adminOrigins: [ADMIN_ORIGIN],
			getLibraryAudioStore: () => rangeStore,
			fetchExternalAudio: fetchExternalAudioSpy as unknown as typeof fetch,
			runInBackground: (p) => {
				bgPromises.push(p);
			},
		});
	});

	function loadSeedBundle(fileName: string) {
		const path = resolve(
			fileURLToPath(import.meta.url),
			`../../../../../packages/db/seed-data/study-packs/${fileName}`,
		);
		return JSON.parse(readFileSync(path, "utf8")) as {
			pack: { id: string; title: string };
			exercises: Array<Record<string, unknown> & { id: string }>;
		};
	}

	test("Invariant #1: round-trips 100% of 205 seed exercises via PUT /exercises/:id, keeps audioName/groups parity, and protects seed + ref-counted R2 audio", async () => {
		const bundles = [
			loadSeedBundle("first-step-gt2.json"),
			loadSeedBundle("foun-gt1-discipline.json"),
			loadSeedBundle("ielts-bridge.json"),
			loadSeedBundle("shadowing-samples.json"),
		];
		let totalCount = 0;

		for (const bundle of bundles) {
			for (const rawEx of bundle.exercises) {
				totalCount += 1;
				const {
					id,
					audioKey = "",
					imageUrl = "",
					...rest
				} = rawEx as Record<string, unknown> & {
					id: string;
					audioKey?: string;
					imageUrl?: string;
				};
				const seedAudioKey =
					typeof audioKey === "string" && audioKey.trim()
						? audioKey.trim()
						: null;
				if (seedAudioKey && !objects.has(seedAudioKey)) {
					objects.set(seedAudioKey, {
						bytes: mp3Bytes(512),
						contentType: "audio/mpeg",
					});
				}
				await db.insert(schema.libraryExercise).values({
					id,
					skill: String(rest.skill),
					part: String(rest.part ?? ""),
					type: String(rest.type ?? ""),
					title: String(rest.title),
					band: String(rest.band ?? "6.0"),
					level: String(rest.level ?? ""),
					intro: String(rest.intro ?? ""),
					passage: String(rest.passage ?? ""),
					audioUrl: String(rest.audioUrl ?? ""),
					audioKey: seedAudioKey,
					youtubeId: typeof rest.youtubeId === "string" ? rest.youtubeId : null,
					imageUrl: String(imageUrl ?? ""),
					transcript: String(rest.transcript ?? ""),
					questions: JSON.stringify(rest.questions ?? []),
					optionBank: JSON.stringify(rest.optionBank ?? []),
					groups: JSON.stringify(rest.groups ?? []),
					sourceUrl: typeof rest.sourceUrl === "string" ? rest.sourceUrl : null,
					sourceChecksum:
						typeof rest.sourceChecksum === "string"
							? rest.sourceChecksum
							: null,
					contentVersion:
						typeof rest.contentVersion === "number" ? rest.contentVersion : 1,
					note: String(rest.note ?? ""),
					status: rest.status === "ready" ? "ready" : "draft",
				});

				const putPayload = {
					skill: rest.skill,
					part: rest.part,
					type: rest.type,
					title: rest.title,
					band: rest.band,
					level: rest.level,
					intro: rest.intro,
					passage: rest.passage,
					audioUrl: rest.audioUrl ?? "",
					youtubeId: rest.youtubeId ?? null,
					transcript: rest.transcript ?? "",
					questions: rest.questions ?? [],
					optionBank: rest.optionBank ?? [],
					groups: rest.groups ?? [],
					sourceUrl: typeof rest.sourceUrl === "string" ? rest.sourceUrl : null,
					sourceChecksum:
						typeof rest.sourceChecksum === "string"
							? rest.sourceChecksum
							: null,
					contentVersion:
						typeof rest.contentVersion === "number" ? rest.contentVersion : 1,
					note: rest.note ?? "",
					status: rest.status ?? "ready",
				};

				const putRes = await makeRequest(
					app,
					"PUT",
					`/api/admin/library/exercises/${id}`,
				)({ user: "admin", body: putPayload });
				expect(putRes.status, `seed exercise ${id}`).toBe(200);
				const data = (await putRes.json()) as {
					exercise: {
						id: string;
						hasAudio: boolean;
						audioSource: string;
						audioName: string;
					};
				};
				const [savedRow] = await db
					.select({
						youtubeId: schema.libraryExercise.youtubeId,
						questions: schema.libraryExercise.questions,
					})
					.from(schema.libraryExercise)
					.where(eq(schema.libraryExercise.id, id));
				expect(savedRow?.youtubeId, id).toBe(rest.youtubeId ?? null);
				const marks = (list: unknown) =>
					(list as { startMs?: number; endMs?: number }[]).map((q) => [
						q.startMs,
						q.endMs,
					]);
				expect(marks(JSON.parse(savedRow?.questions ?? "[]")), id).toEqual(
					marks(rest.questions),
				);
				if (seedAudioKey) {
					expect(data.exercise.audioSource).toBe("r2");
					expect(data.exercise.hasAudio).toBe(true);
					expect(data.exercise.audioName).toBe(seedAudioKey.split("/").pop());
					// Verify DB audioKey was preserved on empty audioUrl update
					const [dbRow] = await db
						.select({ audioKey: schema.libraryExercise.audioKey })
						.from(schema.libraryExercise)
						.where(eq(schema.libraryExercise.id, id));
					expect(dbRow?.audioKey).toBe(seedAudioKey);
				}
			}
		}
		expect(totalCount).toBe(205);

		// Replacing audio on shared seed key b02 must NEVER delete the seed object used by b13
		const sharedSeedKey =
			"study-packs/first-step-gt2/parroto-do-you-speak-english.mp3";
		expect(objects.has(sharedSeedKey)).toBe(true);
		const b02UploadRes = await app.request(
			"/api/admin/library/exercises/sysex-first-step-gt2-b02/audio",
			{
				method: "PUT",
				headers: {
					origin: ADMIN_ORIGIN,
					cookie: "better-auth.session_token=t",
					"x-test-user": "admin",
					"content-type": "audio/mpeg",
					"content-length": "512",
					"x-file-name": "custom-b02.mp3",
				},
				body: mp3Bytes(512),
			},
		);
		expect(b02UploadRes.status).toBe(200);
		await drainBg();
		expect(objects.has(sharedSeedKey)).toBe(true);

		const b02Payload = (await b02UploadRes.json()) as {
			exercise: { audioName: string; audioSource: string };
		};
		expect(b02Payload.exercise.audioSource).toBe("r2");
		const [b02After] = await db
			.select({ audioKey: schema.libraryExercise.audioKey })
			.from(schema.libraryExercise)
			.where(eq(schema.libraryExercise.id, "sysex-first-step-gt2-b02"));
		const firstAdminKey = b02After?.audioKey ?? "";
		expect(firstAdminKey).toMatch(
			/^study-packs\/admin-exercises\/sysex-first-step-gt2-b02\/[a-f0-9-]+\.mp3$/,
		);

		// Materialize b02 into org-edit-1: audioName must match buildDesiredExercisePrompt (0 phantom supersedes!)
		const mat1 = await materializePrompts(db, "org-edit-1", [
			{
				sourceKind: "library_exercise",
				sourceId: "sysex-first-step-gt2-b02",
			},
		]);
		expect(mat1.ok).toBe(true);
		if (!mat1.ok) return;
		const promptId1 = mat1.promptIdBySourceKey.get(
			"library_exercise:sysex-first-step-gt2-b02",
		);
		expect(promptId1).toBeTruthy();

		// Upload a new audio file via PUT /audio -> propagates to promptId1, AND replaces firstAdminKey
		// Since promptId1 now points to secondAdminKey, firstAdminKey has ref-count 0 -> cleaned up
		const b02SecondUpload = await app.request(
			"/api/admin/library/exercises/sysex-first-step-gt2-b02/audio",
			{
				method: "PUT",
				headers: {
					origin: ADMIN_ORIGIN,
					cookie: "better-auth.session_token=t",
					"x-test-user": "admin",
					"content-type": "audio/mpeg",
					"content-length": "512",
					"x-file-name": "custom-b02-v2.mp3",
				},
				body: mp3Bytes(512),
			},
		);
		expect(b02SecondUpload.status).toBe(200);
		expect(
			((await b02SecondUpload.json()) as { propagatedCount: number })
				.propagatedCount,
		).toBe(1);
		await drainBg();
		expect(objects.has(firstAdminKey)).toBe(false);

		const [b02After2] = await db
			.select({ audioKey: schema.libraryExercise.audioKey })
			.from(schema.libraryExercise)
			.where(eq(schema.libraryExercise.id, "sysex-first-step-gt2-b02"));
		const secondAdminKey = b02After2?.audioKey ?? "";
		expect(objects.has(secondAdminKey)).toBe(true);

		// Re-run materializePrompts -> promptId1 must stay unchanged (isExercisePromptSynced === true)
		const mat2 = await materializePrompts(db, "org-edit-1", [
			{
				sourceKind: "library_exercise",
				sourceId: "sysex-first-step-gt2-b02",
			},
		]);
		expect(mat2.ok).toBe(true);
		if (mat2.ok) {
			expect(
				mat2.promptIdBySourceKey.get(
					"library_exercise:sysex-first-step-gt2-b02",
				),
			).toBe(promptId1);
		}

		// Mutual exclusion: if another prompt still references secondAdminKey, switching b02 to external audioUrl keeps secondAdminKey in R2
		await db.insert(schema.assignmentPrompt).values({
			id: "ap-audio-hold",
			orgId: "org-edit-2",
			task: "task2",
			genre: "",
			skill: "listening",
			part: "s1",
			type: "shadowing",
			title: "Hold Audio Key",
			prompt: "",
			audioKey: secondAdminKey,
			status: "ready",
		});
		const switchUrlRes = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/exercises/sysex-first-step-gt2-b02",
		)({
			user: "admin",
			body: {
				skill: "listening",
				part: "s1",
				type: "shadowing",
				title: "Buổi 2 — External Override",
				audioUrl: "https://listenaminute.com/e/education.mp3",
				transcript: "Education transcript with enough length.",
				youtubeId: null,
				questions: [
					{
						stem: "Excuse me.",
						opts: null,
						answer: "PASS",
						alts: "",
						type: "shadowing",
					},
				],
				status: "ready",
			},
		});
		expect(switchUrlRes.status).toBe(200);
		await drainBg();
		expect(objects.has(secondAdminKey)).toBe(true);

		// Ready listening with empty audioUrl and no audioKey -> 400 EXERCISE_AUDIO_REQUIRED
		await db.insert(schema.libraryExercise).values({
			id: "ex-listen-empty",
			skill: "listening",
			part: "s1",
			type: "mcq1",
			title: "Empty Listening",
			audioUrl: "",
			audioKey: null,
			questions: JSON.stringify([
				{ stem: "Q1", opts: ["A", "B", "C"], answer: "A", alts: "" },
			]),
			status: "draft",
		});
		const missingAudioReady = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/exercises/ex-listen-empty",
		)({
			user: "admin",
			body: {
				skill: "listening",
				part: "s1",
				type: "mcq1",
				title: "Empty Listening",
				audioUrl: "",
				questions: [
					{ stem: "Q1", opts: ["A", "B", "C"], answer: "A", alts: "" },
				],
				status: "ready",
			},
		});
		expect(missingAudioReady.status).toBe(400);
		expect(((await missingAudioReady.json()) as { code?: string }).code).toBe(
			EXERCISE_AUDIO_ERROR_CODES.EXERCISE_AUDIO_REQUIRED,
		);

		// DELETE /exercises/:id must clean up unreferenced managed audioKey
		const uploadForDelete = await app.request(
			"/api/admin/library/exercises/ex-listen-empty/audio",
			{
				method: "PUT",
				headers: {
					origin: ADMIN_ORIGIN,
					cookie: "better-auth.session_token=t",
					"x-test-user": "admin",
					"content-type": "audio/mpeg",
					"content-length": "512",
					"x-file-name": "del-me.mp3",
				},
				body: mp3Bytes(512),
			},
		);
		expect(uploadForDelete.status).toBe(200);
		const [delRow] = await db
			.select({ audioKey: schema.libraryExercise.audioKey })
			.from(schema.libraryExercise)
			.where(eq(schema.libraryExercise.id, "ex-listen-empty"));
		const delAudioKey = delRow?.audioKey ?? "";
		expect(objects.has(delAudioKey)).toBe(true);

		const delExRes = await makeRequest(
			app,
			"DELETE",
			"/api/admin/library/exercises/ex-listen-empty",
		)({ user: "admin" });
		expect(delExRes.status).toBe(200);
		await drainBg();
		expect(objects.has(delAudioKey)).toBe(false);
	});

	test("Invariant #2: propagates safely across 6-prompt matrix, protects quiz_attempt across Edit #1 and #2, locks referenced skill, and prevents partial CAS propagation", async () => {
		const initialImg = "/study-pack-images/first-step-gt2/b01.webp";
		await db.insert(schema.libraryExercise).values({
			id: "ex-m",
			skill: "reading",
			part: "p1",
			type: "mcq",
			title: "Matrix Reading v1",
			band: "6.0",
			level: "IELTS First Step",
			intro: "Original intro",
			passage: "<p>Original passage</p>",
			imageUrl: initialImg,
			questions: JSON.stringify([
				{ stem: "Q1?", opts: ["Yes", "No"], answer: "A", alts: "" },
			]),
			note: "Note v1",
			status: "ready",
		});

		const basePromptValues = {
			task: "task2",
			genre: "",
			skill: "reading",
			part: "p1",
			type: "mcq",
			title: "Matrix Reading v1",
			prompt: "",
			passage: "<p>Original passage</p>",
			imageUrl: initialImg,
			questions: JSON.stringify([
				{ stem: "Q1?", opts: ["Yes", "No"], answer: "A", alts: "" },
			]),
			status: "ready",
		};

		// 1. Active matching prompt
		await db.insert(schema.assignmentPrompt).values({
			id: "ap-m-active",
			orgId: "org-edit-1",
			libraryRef: "library_exercise:ex-m",
			...basePromptValues,
		});
		// 2. Superseded prompt
		await db.insert(schema.assignmentPrompt).values({
			id: "ap-m-super",
			orgId: "org-edit-2",
			libraryRef: "library_exercise:ex-m@superseded:older",
			...basePromptValues,
		});
		// 3. Teacher custom image prompt (#1241)
		await db.insert(schema.assignmentPrompt).values({
			id: "ap-m-custom-img",
			orgId: "org-edit-1",
			libraryRef: "library_exercise:ex-m@superseded:custom",
			...basePromptValues,
			imageUrl: "https://teacher.example.com/custom-pic.webp",
		});
		// 4. Hybrid prompt (writing_part IS NOT NULL)
		await db.insert(schema.assignmentPrompt).values({
			id: "ap-m-hybrid",
			orgId: "org-edit-2",
			libraryRef: "library_exercise:ex-m",
			...basePromptValues,
			writingPart: "task2",
			writingType: "opinion",
			writingPrompt: "<p>Keep my writing prompt</p>",
		});
		// 5. Prompt with submitted quiz_attempt
		await db.insert(schema.assignmentPrompt).values({
			id: "ap-m-attempted",
			orgId: "org-edit-1",
			libraryRef: "library_exercise:ex-m@superseded:attempted",
			...basePromptValues,
		});
		// 6a & 6b. Sibling + wildcard traps
		await db.insert(schema.assignmentPrompt).values([
			{
				id: "ap-m-sibling",
				orgId: "org-edit-1",
				libraryRef: "library_exercise:ex-m0",
				...basePromptValues,
			},
			{
				id: "ap-m-wildcard",
				orgId: "org-edit-2",
				libraryRef: "libraryXexercise:ex-m",
				...basePromptValues,
			},
		]);

		// Class assignments + submitted attempt
		await db.insert(schema.classAssignment).values([
			{
				id: "ca-m-pack",
				orgId: "org-edit-1",
				classId: "cls-edit-1",
				promptId: "ap-m-active",
				title: "Matrix Reading v1",
				due: "2026-12-12",
				classStudyPackId: "csp-1",
			},
			{
				id: "ca-m-attempted",
				orgId: "org-edit-1",
				classId: "cls-edit-1",
				promptId: "ap-m-attempted",
				title: "Matrix Reading v1",
				due: "2026-12-13",
				classStudyPackId: "csp-1",
			},
		]);
		await db.insert(schema.quizAttempt).values({
			id: "qa-m-1",
			orgId: "org-edit-1",
			assignmentId: "ca-m-attempted",
			studentId: "stu-edit-1",
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: JSON.stringify([
				{ stem: "Q1?", opts: ["Yes", "No"], answer: "A", alts: "" },
			]),
			answers: JSON.stringify({ "0": "A" }),
			correctCount: 1,
		});

		// SKILL_IMMUTABLE 409 when changing skill while referenced
		const changeSkillRes = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/exercises/ex-m",
		)({
			user: "admin",
			body: {
				skill: "grammar",
				part: "g1",
				type: "mcq",
				title: "Matrix Reading v1",
				questions: [{ stem: "Q1?", opts: ["A", "B"], answer: "A", alts: "" }],
				status: "ready",
			},
		});
		expect(changeSkillRes.status).toBe(409);
		expect(((await changeSkillRes.json()) as { code?: string }).code).toBe(
			EXERCISE_AUDIO_ERROR_CODES.SKILL_IMMUTABLE,
		);

		// Edit #1: change type mcq -> tfng, update title + passage + imageUrl
		const nextImg = "/public/library-images/spex-matrix-new.png";
		const edit1Res = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/exercises/ex-m",
		)({
			user: "admin",
			body: {
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Matrix Reading v2",
				band: "6.5",
				level: "IELTS First Step",
				intro: "Updated intro",
				passage: "<p>Updated passage v2</p>",
				imageUrl: nextImg,
				questions: [
					{ stem: "Statement 1", opts: null, answer: "TRUE", alts: "" },
				],
				note: "Note v2",
				status: "ready",
			},
		});
		expect(edit1Res.status).toBe(200);
		const edit1Data = (await edit1Res.json()) as { propagatedCount: number };
		expect(edit1Data.propagatedCount).toBe(4); // active, super, custom-img, hybrid

		// Attempted prompt MUST be skipped (stays mcq + v1); siblings untouched; custom-img keeps custom pic; hybrid keeps writing_*
		const promptsAfterEdit1 = await db.select().from(schema.assignmentPrompt);
		const byId = new Map(promptsAfterEdit1.map((p) => [p.id, p]));
		expect(byId.get("ap-m-active")?.type).toBe("tfng");
		expect(byId.get("ap-m-active")?.title).toBe("Matrix Reading v2");
		expect(byId.get("ap-m-active")?.imageUrl).toBe(nextImg);
		expect(byId.get("ap-m-super")?.type).toBe("tfng");
		expect(byId.get("ap-m-custom-img")?.title).toBe("Matrix Reading v2");
		expect(byId.get("ap-m-custom-img")?.imageUrl).toBe(
			"https://teacher.example.com/custom-pic.webp",
		);
		expect(byId.get("ap-m-hybrid")?.writingPart).toBe("task2");
		expect(byId.get("ap-m-hybrid")?.writingPrompt).toBe(
			"<p>Keep my writing prompt</p>",
		);
		expect(byId.get("ap-m-attempted")?.type).toBe("mcq");
		expect(byId.get("ap-m-attempted")?.title).toBe("Matrix Reading v1");
		expect(byId.get("ap-m-sibling")?.title).toBe("Matrix Reading v1");
		expect(byId.get("ap-m-wildcard")?.title).toBe("Matrix Reading v1");

		// class_assignment.title synced for ca-m-pack, NOT for ca-m-attempted
		const caRows = await db.select().from(schema.classAssignment);
		const caById = new Map(caRows.map((r) => [r.id, r]));
		expect(caById.get("ca-m-pack")?.title).toBe("Matrix Reading v2");
		expect(caById.get("ca-m-attempted")?.title).toBe("Matrix Reading v1");

		// Edit #2: change ONLY title/passage while keeping type="tfng" -> ap-m-attempted MUST STILL BE SKIPPED!
		const edit2Res = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/exercises/ex-m",
		)({
			user: "admin",
			body: {
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Matrix Reading v3",
				band: "6.5",
				level: "IELTS First Step",
				intro: "Updated intro v3",
				passage: "<p>Updated passage v3</p>",
				questions: [
					{ stem: "Statement 1", opts: null, answer: "TRUE", alts: "" },
				],
				note: "Note v3",
				status: "ready",
			},
		});
		expect(edit2Res.status).toBe(200);
		const [attemptedAfterEdit2] = await db
			.select()
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "ap-m-attempted"));
		expect(attemptedAfterEdit2?.type).toBe("mcq");
		expect(attemptedAfterEdit2?.title).toBe("Matrix Reading v1");

		// Simulate CAS race: intercept first SELECT/UPDATE or mutate DB concurrently between load and batch
		// Test via custom db spy that updates updatedAt right before batch runs
		let raced = false;
		const raceApp = buildApp({
			getDb: () => {
				return new Proxy(db, {
					get(target, prop, receiver) {
						if (prop === "batch" && !raced) {
							raced = true;
							return async (stmts: Parameters<Db["batch"]>[0]) => {
								await target
									.update(schema.libraryExercise)
									.set({ updatedAt: new Date(Date.now() + 50_000) })
									.where(eq(schema.libraryExercise.id, "ex-m"));
								return target.batch(stmts);
							};
						}
						return Reflect.get(target, prop, receiver);
					},
				}) as Db;
			},
			authHandler: () => new Response(null, { status: 404 }),
			corsOrigin: [TEACHER_ORIGIN],
			getSessionUser: async (h) => SESSIONS[h.get("x-test-user") ?? ""] ?? null,
			adminEmails: ADMIN_EMAILS,
			adminOrigins: [ADMIN_ORIGIN],
		});

		const raceRes = await makeRequest(
			raceApp,
			"PUT",
			"/api/admin/library/exercises/ex-m",
		)({
			user: "admin",
			body: {
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Should Never Propagate On CAS Miss",
				passage: "<p>Should never propagate</p>",
				questions: [
					{ stem: "Statement 1", opts: null, answer: "TRUE", alts: "" },
				],
				status: "ready",
			},
		});
		expect(raceRes.status).toBe(409);
		expect(((await raceRes.json()) as { code?: string }).code).toBe(
			EXERCISE_AUDIO_ERROR_CODES.EXERCISE_CHANGED,
		);
		const [activeAfterRace] = await db
			.select({ title: schema.assignmentPrompt.title })
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "ap-m-active"));
		expect(activeAfterRace?.title).toBe("Matrix Reading v3");

		// Same-millisecond CAS race: another concurrent winner lands with identical nextUpdatedAtMs
		const [beforeSameMs] = await db
			.select({ updatedAt: schema.libraryExercise.updatedAt })
			.from(schema.libraryExercise)
			.where(eq(schema.libraryExercise.id, "ex-m"));
		const prevMs = beforeSameMs?.updatedAt.getTime() ?? Date.now();
		const frozenNow = prevMs + 2000;
		const nowSpy = vi.spyOn(Date, "now").mockReturnValue(frozenNow);
		try {
			let sameMsRaced = false;
			const sameMsRaceApp = buildApp({
				getDb: () => {
					return new Proxy(db, {
						get(target, prop, receiver) {
							if (prop === "batch" && !sameMsRaced) {
								sameMsRaced = true;
								return async (stmts: Parameters<Db["batch"]>[0]) => {
									await target
										.update(schema.libraryExercise)
										.set({
											title: "Same-ms Winner Title",
											updatedAt: new Date(frozenNow),
										})
										.where(eq(schema.libraryExercise.id, "ex-m"));
									return target.batch(stmts);
								};
							}
							return Reflect.get(target, prop, receiver);
						},
					}) as Db;
				},
				authHandler: () => new Response(null, { status: 404 }),
				corsOrigin: [TEACHER_ORIGIN],
				getSessionUser: async (h) =>
					SESSIONS[h.get("x-test-user") ?? ""] ?? null,
				adminEmails: ADMIN_EMAILS,
				adminOrigins: [ADMIN_ORIGIN],
			});

			const sameMsLoserRes = await makeRequest(
				sameMsRaceApp,
				"PUT",
				"/api/admin/library/exercises/ex-m",
			)({
				user: "admin",
				body: {
					skill: "reading",
					part: "p1",
					type: "tfng",
					title: "Loser Same-ms Title",
					passage: "<p>Loser content</p>",
					questions: [
						{ stem: "Statement 1", opts: null, answer: "TRUE", alts: "" },
					],
					status: "ready",
				},
			});
			expect(sameMsLoserRes.status).toBe(409);
			const [activeAfterSameMs] = await db
				.select({ title: schema.assignmentPrompt.title })
				.from(schema.assignmentPrompt)
				.where(eq(schema.assignmentPrompt.id, "ap-m-active"));
			expect(activeAfterSameMs?.title).toBe("Matrix Reading v3");
		} finally {
			nowSpy.mockRestore();
		}
	});

	test("Invariant #3: audio streaming security (CORP, Referrer-Policy, Range 206, draft preview), upload guards, and ready delete lock", async () => {
		const validMp3 = mp3Bytes(1024);
		await db.insert(schema.libraryExercise).values([
			{
				id: "ex-sec-draft",
				skill: "listening",
				part: "s1",
				type: "mcq1",
				title: "Draft Listening",
				audioUrl: "",
				audioKey: null,
				questions: JSON.stringify([
					{ stem: "Q1?", opts: ["A", "B", "C"], answer: "A", alts: "" },
				]),
				status: "draft",
			},
			{
				id: "ex-sec-read",
				skill: "reading",
				part: "p1",
				type: "mcq",
				title: "Reading Only",
				passage: "<p>Passage</p>",
				questions: JSON.stringify([
					{ stem: "Q1?", opts: ["A", "B"], answer: "A", alts: "" },
				]),
				status: "ready",
			},
		]);

		// Auth & CSRF on PUT /audio
		const noAuth = await app.request(
			"/api/admin/library/exercises/ex-sec-draft/audio",
			{
				method: "PUT",
				headers: {
					origin: ADMIN_ORIGIN,
					"content-type": "audio/mpeg",
					"content-length": String(validMp3.byteLength),
					"x-file-name": "a.mp3",
				},
				body: validMp3,
			},
		);
		expect(noAuth.status).toBe(401);

		const badOrigin = await app.request(
			"/api/admin/library/exercises/ex-sec-draft/audio",
			{
				method: "PUT",
				headers: {
					origin: "https://evil.example.com",
					cookie: "better-auth.session_token=t",
					"x-test-user": "admin",
					"content-type": "audio/mpeg",
					"content-length": String(validMp3.byteLength),
					"x-file-name": "a.mp3",
				},
				body: validMp3,
			},
		);
		expect(badOrigin.status).toBe(403);

		// Non-listening exercise -> 422 EXERCISE_AUDIO_NOT_SUPPORTED
		const nonListen = await app.request(
			"/api/admin/library/exercises/ex-sec-read/audio",
			{
				method: "PUT",
				headers: {
					origin: ADMIN_ORIGIN,
					cookie: "better-auth.session_token=t",
					"x-test-user": "admin",
					"content-type": "audio/mpeg",
					"content-length": String(validMp3.byteLength),
					"x-file-name": "a.mp3",
				},
				body: validMp3,
			},
		);
		expect(nonListen.status).toBe(422);
		expect(((await nonListen.json()) as { code?: string }).code).toBe(
			EXERCISE_AUDIO_ERROR_CODES.EXERCISE_AUDIO_NOT_SUPPORTED,
		);

		// Oversized > 50MB -> 413 AUDIO_TOO_LARGE
		const tooLarge = await app.request(
			"/api/admin/library/exercises/ex-sec-draft/audio",
			{
				method: "PUT",
				headers: {
					origin: ADMIN_ORIGIN,
					cookie: "better-auth.session_token=t",
					"x-test-user": "admin",
					"content-type": "audio/mpeg",
					"content-length": String(LIBRARY_AUDIO_MAX_BYTES + 1),
					"x-file-name": "big.mp3",
				},
				body: validMp3,
			},
		);
		expect(tooLarge.status).toBe(413);

		// Polyglot (MP4 bytes with audio/mpeg + .mp3 name) -> 415 UNSUPPORTED_AUDIO_TYPE
		const polyglot = mp4Bytes(256);
		const badMagic = await app.request(
			"/api/admin/library/exercises/ex-sec-draft/audio",
			{
				method: "PUT",
				headers: {
					origin: ADMIN_ORIGIN,
					cookie: "better-auth.session_token=t",
					"x-test-user": "admin",
					"content-type": "audio/mpeg",
					"content-length": String(polyglot.byteLength),
					"x-file-name": "fake.mp3",
				},
				body: polyglot,
			},
		);
		expect(badMagic.status).toBe(415);

		// Valid upload to draft -> GET /exercises/:id + GET /audio (CORP, Referrer, Range 206)
		const uploadOk = await app.request(
			"/api/admin/library/exercises/ex-sec-draft/audio",
			{
				method: "PUT",
				headers: {
					origin: ADMIN_ORIGIN,
					cookie: "better-auth.session_token=t",
					"x-test-user": "admin",
					"content-type": "audio/mpeg",
					"content-length": String(validMp3.byteLength),
					"x-file-name": "draft-track.mp3",
				},
				body: validMp3,
			},
		);
		expect(uploadOk.status).toBe(200);

		const getDetail = await makeRequest(
			app,
			"GET",
			"/api/admin/library/exercises/ex-sec-draft",
		)({ user: "admin" });
		expect(getDetail.status).toBe(200);

		const streamTeacher = await makeRequest(
			app,
			"GET",
			"/api/admin/library/exercises/ex-sec-draft/audio",
		)({ user: "teacher" });
		expect(streamTeacher.status).toBe(403);

		const streamRange = await app.request(
			"/api/admin/library/exercises/ex-sec-draft/audio",
			{
				method: "GET",
				headers: {
					cookie: "better-auth.session_token=t",
					"x-test-user": "admin",
					range: "bytes=0-15",
				},
			},
		);
		expect(streamRange.status).toBe(206);
		expect(streamRange.headers.get("cross-origin-resource-policy")).toBe(
			"same-site",
		);
		expect(streamRange.headers.get("referrer-policy")).toBe("no-referrer");
		expect(streamRange.headers.get("content-range")).toBe(
			`bytes 0-15/${validMp3.byteLength}`,
		);
		expect((await streamRange.arrayBuffer()).byteLength).toBe(16);

		// Promote to ready -> DELETE /audio must fail with 409 EXERCISE_AUDIO_READY_LOCKED
		const promoteRes = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/exercises/ex-sec-draft",
		)({
			user: "admin",
			body: {
				skill: "listening",
				part: "s1",
				type: "mcq1",
				title: "Draft Listening",
				audioUrl: "",
				questions: [
					{ stem: "Q1?", opts: ["A", "B", "C"], answer: "A", alts: "" },
				],
				status: "ready",
			},
		});
		expect(promoteRes.status).toBe(200);

		const delLocked = await makeRequest(
			app,
			"DELETE",
			"/api/admin/library/exercises/ex-sec-draft/audio",
		)({ user: "admin" });
		expect(delLocked.status).toBe(409);
		expect(((await delLocked.json()) as { code?: string }).code).toBe(
			EXERCISE_AUDIO_ERROR_CODES.EXERCISE_AUDIO_READY_LOCKED,
		);

		// Demote back to draft -> DELETE /audio succeeds & cleans R2 object
		const demoteRes = await makeRequest(
			app,
			"PUT",
			"/api/admin/library/exercises/ex-sec-draft",
		)({
			user: "admin",
			body: {
				skill: "listening",
				part: "s1",
				type: "mcq1",
				title: "Draft Listening",
				audioUrl: "",
				questions: [
					{ stem: "Q1?", opts: ["A", "B", "C"], answer: "A", alts: "" },
				],
				status: "draft",
			},
		});
		expect(demoteRes.status).toBe(200);

		const delAudioOk = await makeRequest(
			app,
			"DELETE",
			"/api/admin/library/exercises/ex-sec-draft/audio",
		)({ user: "admin" });
		expect(delAudioOk.status).toBe(200);
		const delAudioBody = (await delAudioOk.json()) as {
			exercise: { hasAudio: boolean; audioSource: string };
		};
		expect(delAudioBody.exercise.hasAudio).toBe(false);
		expect(delAudioBody.exercise.audioSource).toBe("none");
		await drainBg();

		// External audioUrl proxy via fetchExternalAudio
		await db.insert(schema.libraryExercise).values({
			id: "ex-sec-ext",
			skill: "listening",
			part: "s1",
			type: "mcq1",
			title: "External Listening",
			audioUrl: "https://www.listenaminute.com/e/education.mp3",
			audioKey: null,
			questions: JSON.stringify([
				{ stem: "Q1?", opts: ["A", "B", "C"], answer: "A", alts: "" },
			]),
			status: "draft",
		});
		const extAudioRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/exercises/ex-sec-ext/audio",
		)({ user: "admin" });
		expect(extAudioRes.status).toBe(200);
		expect(extAudioRes.headers.get("cross-origin-resource-policy")).toBe(
			"same-site",
		);
		expect(fetchExternalAudioSpy).toHaveBeenCalledTimes(1);
	});

	test("POST/GET/PUT /exercises preserves groups + provenance and propagates groups only to unattempted prompts", async () => {
		const groupsV1 = [
			{
				id: "g1",
				type: "tfng",
				instruction: "Questions 1: TRUE/FALSE/NOT GIVEN",
				startIndex: 0,
				count: 1,
				optionBank: [],
			},
			{
				id: "g2",
				type: "mcq",
				instruction: "Questions 2: Choose A, B, or C",
				startIndex: 1,
				count: 1,
				optionBank: [],
			},
		];
		const postRes = await makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises",
		)({
			user: "admin",
			body: {
				skill: "reading",
				part: "p2",
				type: "tfng",
				title: "Grouped Exercise V1",
				band: "6.5",
				level: "IELTS Bridge",
				intro: "Answer Questions 1-2.",
				passage: "<p>Passage body for grouped exercise.</p>",
				questions: [
					{ stem: "S1", opts: null, answer: "TRUE", alts: "", type: "tfng" },
					{
						stem: "S2",
						opts: ["A", "B", "C"],
						answer: "B",
						alts: "",
						type: "mcq",
					},
				],
				optionBank: [],
				groups: groupsV1,
				sourceUrl: "https://mini-ielts.com/1191/reading/neuroaesthetics",
				sourceChecksum: "sha256:v1",
				contentVersion: 2,
				note: "",
				status: "ready",
			},
		});
		expect(postRes.status).toBe(201);
		const createdBody = (await postRes.json()) as {
			exercise: {
				id: string;
				groups: Array<{ id: string; type: string; count: number }>;
				sourceUrl: string | null;
				sourceChecksum: string | null;
				contentVersion: number;
			};
		};
		const exId = createdBody.exercise.id;
		expect(createdBody.exercise.groups).toHaveLength(2);
		expect(createdBody.exercise.sourceUrl).toBe(
			"https://mini-ielts.com/1191/reading/neuroaesthetics",
		);
		expect(createdBody.exercise.sourceChecksum).toBe("sha256:v1");
		expect(createdBody.exercise.contentVersion).toBe(2);

		// Create 2 materialized prompts: one without attempts, one with a submitted attempt
		await db.insert(schema.organization).values({
			id: "org-grp-prop",
			name: "Group Prop Org",
		});
		await db.insert(schema.classTable).values({
			id: "cls-grp-prop",
			orgId: "org-grp-prop",
			name: "Class Grp",
			level: "6.0",
			type: "ielts",
			skills: '["reading"]',
			mode: "Online",
			schedule: '{"days":[1],"start":"18:00","end":"19:00"}',
			sessionsTotal: 10,
			sessionsDone: 0,
			status: "active",
			startDate: "2026-11-01",
			notes: "",
		});
		await db.insert(schema.student).values({
			id: "stu-grp-prop",
			orgId: "org-grp-prop",
			name: "Student Grp",
			email: "stu-grp@test.local",
			phone: "0900000001",
		});
		await db.insert(schema.assignmentPrompt).values([
			{
				id: "ap-grp-unattempted",
				orgId: "org-grp-prop",
				task: "task2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "tfng",
				title: "Grouped Exercise V1",
				band: "6.5",
				level: "IELTS Bridge",
				source: "",
				prompt: "",
				intro: "Answer Questions 1-2.",
				passage: "<p>Passage body for grouped exercise.</p>",
				transcript: "",
				cueTopic: "",
				cuePoints: "",
				audioName: "",
				audioUrl: "",
				imageUrl: "",
				questions: JSON.stringify([
					{ stem: "S1", opts: null, answer: "TRUE", alts: "", type: "tfng" },
					{
						stem: "S2",
						opts: ["A", "B", "C"],
						answer: "B",
						alts: "",
						type: "mcq",
					},
				]),
				optionBank: "[]",
				groups: "[]",
				note: "",
				status: "ready",
				libraryRef: `library_exercise:${exId}`,
			},
			{
				id: "ap-grp-attempted",
				orgId: "org-grp-prop",
				task: "task2",
				genre: "",
				skill: "reading",
				part: "p2",
				type: "tfng",
				title: "Grouped Exercise V1",
				band: "6.5",
				level: "IELTS Bridge",
				source: "",
				prompt: "",
				intro: "Answer Questions 1-2.",
				passage: "<p>Passage body for grouped exercise.</p>",
				transcript: "",
				cueTopic: "",
				cuePoints: "",
				audioName: "",
				audioUrl: "",
				imageUrl: "",
				questions: JSON.stringify([
					{ stem: "S1", opts: null, answer: "TRUE", alts: "", type: "tfng" },
					{
						stem: "S2",
						opts: ["A", "B", "C"],
						answer: "B",
						alts: "",
						type: "mcq",
					},
				]),
				optionBank: "[]",
				groups: "[]",
				note: "",
				status: "ready",
				libraryRef: `library_exercise:${exId}@superseded:ap-grp-attempted`,
			},
		]);
		await db.insert(schema.classAssignment).values({
			id: "ca-grp-attempted",
			orgId: "org-grp-prop",
			classId: "cls-grp-prop",
			promptId: "ap-grp-attempted",
			title: "Grouped Exercise V1",
			due: "2026-11-15",
		});
		await db.insert(schema.quizAttempt).values({
			id: "qa-grp-attempted",
			orgId: "org-grp-prop",
			assignmentId: "ca-grp-attempted",
			studentId: "stu-grp-prop",
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: JSON.stringify([
				{ stem: "S1", opts: null, answer: "TRUE", alts: "" },
			]),
			answers: '{"0":"TRUE"}',
		});

		// PUT without groups/provenance fields preserves existing groups & provenance and propagates groups to unattempted prompt
		const putRes = await makeRequest(
			app,
			"PUT",
			`/api/admin/library/exercises/${exId}`,
		)({
			user: "admin",
			body: {
				skill: "reading",
				part: "p2",
				type: "tfng",
				title: "Grouped Exercise V2",
				band: "6.5",
				level: "IELTS Bridge",
				intro: "Answer Questions 1-2.",
				passage: "<p>Passage body updated.</p>",
				questions: [
					{ stem: "S1", opts: null, answer: "TRUE", alts: "", type: "tfng" },
					{
						stem: "S2",
						opts: ["A", "B", "C"],
						answer: "B",
						alts: "",
						type: "mcq",
					},
				],
				optionBank: [],
				note: "",
				status: "ready",
			},
		});
		expect(putRes.status).toBe(200);
		const putBody = (await putRes.json()) as {
			exercise: {
				groups: Array<{ id: string }>;
				sourceUrl: string | null;
				sourceChecksum: string | null;
				contentVersion: number;
			};
			propagatedCount: number;
		};
		expect(putBody.exercise.groups.map((g) => g.id)).toEqual(["g1", "g2"]);
		expect(putBody.exercise.sourceUrl).toBe(
			"https://mini-ielts.com/1191/reading/neuroaesthetics",
		);
		expect(putBody.exercise.sourceChecksum).toBe("sha256:v1");
		expect(putBody.exercise.contentVersion).toBe(2);
		expect(putBody.propagatedCount).toBe(1);

		const [unattemptedPrompt] = await db
			.select({ groups: schema.assignmentPrompt.groups })
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "ap-grp-unattempted"));
		expect(JSON.parse(unattemptedPrompt?.groups ?? "[]")).toHaveLength(2);

		const [attemptedPrompt] = await db
			.select({ groups: schema.assignmentPrompt.groups })
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "ap-grp-attempted"));
		expect(attemptedPrompt?.groups).toBe("[]");
	});

	test("POST/PUT /exercises classify preserves tab examples and propagates optionBank only to unattempted prompts", async () => {
		const postRes = await makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises",
		)({
			user: "admin",
			body: {
				skill: "vocabulary",
				part: "v1",
				type: "classify",
				title: "Classify V1",
				optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
				questions: [
					{ stem: "say", opts: null, answer: "A", alts: "" },
					{ stem: "rock", opts: null, answer: "B", alts: "" },
				],
				note: "",
				status: "ready",
			},
		});
		expect(postRes.status).toBe(201);
		const created = (await postRes.json()) as {
			exercise: { id: string; optionBank: string[] };
		};
		expect(created.exercise.optionBank).toEqual(["/eɪ/\tplace", "/ɒ/\thot"]);
		const exId = created.exercise.id;

		await db
			.insert(schema.organization)
			.values({ id: "org-cls-prop", name: "Cls Prop Org" });
		await db.insert(schema.classTable).values({
			id: "cls-cls-prop",
			orgId: "org-cls-prop",
			name: "Class Cls",
			level: "5.5",
			type: "communication",
			skills: '["vocabulary"]',
			mode: "Online",
			schedule: '{"days":[1],"start":"18:00","end":"19:00"}',
			sessionsTotal: 10,
			sessionsDone: 0,
			status: "active",
			startDate: "2026-11-01",
			notes: "",
		});
		await db.insert(schema.student).values({
			id: "stu-cls-prop",
			orgId: "org-cls-prop",
			name: "Student Cls",
			email: "stu-cls@test.local",
			phone: "0900000002",
		});
		await db.insert(schema.assignmentPrompt).values([
			{
				id: "ap-cls-unattempted",
				orgId: "org-cls-prop",
				task: "task2",
				genre: "",
				skill: "vocabulary",
				part: "v1",
				type: "classify",
				title: "Classify V1",
				band: "7.0",
				source: "",
				prompt: "",
				intro: "",
				passage: "",
				transcript: "",
				cueTopic: "",
				cuePoints: "",
				audioName: "",
				audioUrl: "",
				imageUrl: "",
				questions: JSON.stringify([
					{ stem: "say", opts: null, answer: "A", alts: "" },
					{ stem: "rock", opts: null, answer: "B", alts: "" },
				]),
				optionBank: JSON.stringify(["/eɪ/\tplace", "/ɒ/\thot"]),
				groups: "[]",
				note: "",
				status: "ready",
				libraryRef: `library_exercise:${exId}`,
			},
			{
				id: "ap-cls-attempted",
				orgId: "org-cls-prop",
				task: "task2",
				genre: "",
				skill: "vocabulary",
				part: "v1",
				type: "classify",
				title: "Classify V1",
				band: "7.0",
				source: "",
				prompt: "",
				intro: "",
				passage: "",
				transcript: "",
				cueTopic: "",
				cuePoints: "",
				audioName: "",
				audioUrl: "",
				imageUrl: "",
				questions: JSON.stringify([
					{ stem: "say", opts: null, answer: "A", alts: "" },
					{ stem: "rock", opts: null, answer: "B", alts: "" },
				]),
				optionBank: JSON.stringify(["/eɪ/\tplace", "/ɒ/\thot"]),
				groups: "[]",
				note: "",
				status: "ready",
				libraryRef: `library_exercise:${exId}@superseded:ap-cls-attempted`,
			},
		]);
		await db.insert(schema.classAssignment).values({
			id: "ca-cls-attempted",
			orgId: "org-cls-prop",
			classId: "cls-cls-prop",
			promptId: "ap-cls-attempted",
			title: "Classify V1",
			due: "2026-11-15",
		});
		await db.insert(schema.quizAttempt).values({
			id: "qa-cls-attempted",
			orgId: "org-cls-prop",
			assignmentId: "ca-cls-attempted",
			studentId: "stu-cls-prop",
			mode: "assignment",
			status: "submitted",
			questionsSnapshot: JSON.stringify([
				{ stem: "say", opts: null, answer: "A", alts: "" },
			]),
			answers: '{"0":"A"}',
		});

		const putRes = await makeRequest(
			app,
			"PUT",
			`/api/admin/library/exercises/${exId}`,
		)({
			user: "admin",
			body: {
				skill: "vocabulary",
				part: "v1",
				type: "classify",
				title: "Classify V1",
				optionBank: ["/eɪ/\tmake", "/ɒ/\tdog"],
				questions: [
					{ stem: "say", opts: null, answer: "A", alts: "" },
					{ stem: "rock", opts: null, answer: "B", alts: "" },
				],
				note: "",
				status: "ready",
			},
		});
		expect(putRes.status).toBe(200);
		const putBody = (await putRes.json()) as {
			exercise: { optionBank: string[] };
			propagatedCount: number;
		};
		expect(putBody.exercise.optionBank).toEqual(["/eɪ/\tmake", "/ɒ/\tdog"]);
		expect(putBody.propagatedCount).toBe(1);

		const [unattemptedPrompt] = await db
			.select({ optionBank: schema.assignmentPrompt.optionBank })
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "ap-cls-unattempted"));
		expect(JSON.parse(unattemptedPrompt?.optionBank ?? "[]")).toEqual([
			"/eɪ/\tmake",
			"/ɒ/\tdog",
		]);

		const [attemptedPrompt] = await db
			.select({ optionBank: schema.assignmentPrompt.optionBank })
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "ap-cls-attempted"));
		expect(JSON.parse(attemptedPrompt?.optionBank ?? "[]")).toEqual([
			"/eɪ/\tplace",
			"/ɒ/\thot",
		]);
	});
});

describe("PATCH /api/admin/library/exercises/:id/status", () => {
	let db: Db;
	let app: ServerApp;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON");
		const libsql = drizzle(client, { schema });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
		db = libsql as unknown as Db;

		const sessionFor = async (headers: Headers) => {
			const key = headers.get("x-test-user");
			return key ? (SESSIONS[key] ?? null) : null;
		};

		app = buildApp({
			getDb: () => db,
			authHandler: () => new Response(null, { status: 404 }),
			corsOrigin: [TEACHER_ORIGIN],
			getSessionUser: sessionFor,
			adminEmails: ADMIN_EMAILS,
			adminOrigins: [ADMIN_ORIGIN],
		});
	});

	test("enforces admin auth, CSRF origin, and 404 for unknown exercise", async () => {
		const unauth = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/exercises/missing/status",
		)({ body: { status: "ready" } });
		expect(unauth.status).toBe(401);

		const nonAdmin = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/exercises/missing/status",
		)({ user: "teacher", body: { status: "ready" } });
		expect(nonAdmin.status).toBe(403);

		const badOrigin = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/exercises/missing/status",
		)({ user: "admin", origin: TEACHER_ORIGIN, body: { status: "ready" } });
		expect(badOrigin.status).toBe(403);

		const notFound = await makeRequest(
			app,
			"PATCH",
			"/api/admin/library/exercises/missing/status",
		)({ user: "admin", body: { status: "ready" } });
		expect(notFound.status).toBe(404);
		expect(await notFound.json()).toMatchObject({
			code: EXERCISE_STATUS_ERROR_CODES.EXERCISE_NOT_FOUND,
		});
	});

	test("saves a video-only shadowing lesson, publishes it, copies edits to given prompts, and refuses a save that would drop its marks", async () => {
		const sentence = {
			stem: "Look at this city!",
			opts: null,
			answer: "PASS",
			alts: "",
			type: "shadowing",
			startMs: 100,
			endMs: 900,
		};
		const lesson = {
			skill: "listening",
			part: "s1",
			type: "shadowing",
			title: "Trailer",
			questions: [sentence],
			youtubeId: "t6-fT0hjTvc",
			status: "draft",
		};
		const created = await makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises",
		)({ user: "admin", body: lesson });
		expect(created.status).toBe(201);
		const { exercise } = (await created.json()) as {
			exercise: LibraryExerciseView;
		};
		expect(exercise.youtubeId).toBe("t6-fT0hjTvc");
		expect(exercise.questions[0]).toMatchObject({ startMs: 100, endMs: 900 });

		const path = `/api/admin/library/exercises/${exercise.id}`;
		const published = await makeRequest(
			app,
			"PATCH",
			`${path}/status`,
		)({ user: "admin", body: { status: "ready" } });
		expect(published.status).toBe(200);

		await db
			.insert(schema.organization)
			.values({ id: "org-video", name: "Video" });
		await db.insert(schema.assignmentPrompt).values({
			id: "ap-video",
			orgId: "org-video",
			task: "task2",
			genre: "",
			skill: "listening",
			part: "s1",
			type: "shadowing",
			title: "Trailer",
			prompt: "",
			youtubeId: "t6-fT0hjTvc",
			questions: JSON.stringify([sentence]),
			status: "ready",
			libraryRef: `library_exercise:${exercise.id}`,
		});

		const put = (body: Record<string, unknown>) =>
			makeRequest(app, "PUT", path)({ user: "admin", body });
		const { youtubeId: _video, ...oldClient } = {
			...lesson,
			status: "ready",
			title: "Renamed by an old tab",
			audioUrl: "https://listenaminute.com/a/trailer.mp3",
			questions: [
				{
					stem: sentence.stem,
					opts: null,
					answer: "PASS",
					alts: "",
					type: "shadowing",
				},
			],
		};
		const refused = await put(oldClient);
		expect(refused.status).toBe(409);
		expect(await refused.json()).toMatchObject({
			code: EXERCISE_AUDIO_ERROR_CODES.EXERCISE_CHANGED,
		});

		const swapped = await put({
			...lesson,
			status: "ready",
			youtubeId: "rxUm-2x-2dM",
			questions: [{ ...sentence, startMs: 200, endMs: 1200 }],
		});
		expect(swapped.status).toBe(200);
		const [given] = await db
			.select()
			.from(schema.assignmentPrompt)
			.where(eq(schema.assignmentPrompt.id, "ap-video"));
		expect(given?.youtubeId).toBe("rxUm-2x-2dM");
		expect(JSON.parse(given?.questions ?? "[]")[0]).toMatchObject({
			startMs: 200,
			endMs: 1200,
		});

		// Xóa video mà không có audio nào khác thì bài sẵn sàng bị từ chối.
		const cleared = await put({ ...lesson, status: "ready", youtubeId: null });
		expect(cleared.status).toBe(400);
		expect(await cleared.json()).toMatchObject({
			code: EXERCISE_AUDIO_ERROR_CODES.EXERCISE_AUDIO_REQUIRED,
		});
	});

	test("publishes valid draft, blocks incomplete draft & missing audio, and guards ready -> draft by pack references", async () => {
		const validDraftRes = await makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises",
		)({
			user: "admin",
			body: {
				skill: "grammar",
				part: "g1",
				type: "mcq",
				title: "Valid Grammar Draft",
				questions: [
					{
						stem: "She ____ here.",
						opts: ["live", "lives", "lived", "living"],
						answer: "B",
						alts: "",
					},
				],
				status: "draft",
			},
		});
		expect(validDraftRes.status).toBe(201);
		const validDraftId = (
			(await validDraftRes.json()) as { exercise: { id: string } }
		).exercise.id;

		// Valid draft -> ready succeeds and persists
		const publishRes = await makeRequest(
			app,
			"PATCH",
			`/api/admin/library/exercises/${validDraftId}/status`,
		)({ user: "admin", body: { status: "ready" } });
		expect(publishRes.status).toBe(200);
		expect(await publishRes.json()).toMatchObject({
			exercise: { id: validDraftId, status: "ready" },
			propagatedCount: 0,
		});

		// Idempotent same-status PATCH returns 200
		const idempotentRes = await makeRequest(
			app,
			"PATCH",
			`/api/admin/library/exercises/${validDraftId}/status`,
		)({ user: "admin", body: { status: "ready" } });
		expect(idempotentRes.status).toBe(200);
		expect(await idempotentRes.json()).toMatchObject({
			exercise: { id: validDraftId, status: "ready" },
		});

		// Unreferenced ready -> draft succeeds
		const revertRes = await makeRequest(
			app,
			"PATCH",
			`/api/admin/library/exercises/${validDraftId}/status`,
		)({ user: "admin", body: { status: "draft" } });
		expect(revertRes.status).toBe(200);
		expect(await revertRes.json()).toMatchObject({
			exercise: { id: validDraftId, status: "draft" },
		});

		// Publish again and link to a study pack -> ready -> draft returns 409 EXERCISE_REFERENCED_BY_PACK
		expect(
			(
				await makeRequest(
					app,
					"PATCH",
					`/api/admin/library/exercises/${validDraftId}/status`,
				)({ user: "admin", body: { status: "ready" } })
			).status,
		).toBe(200);

		const packRes = await makeRequest(
			app,
			"POST",
			"/api/admin/library/packs",
		)({
			user: "admin",
			body: {
				title: "Pack Using Exercise",
				status: "ready",
				items: [
					{
						dayIndex: 1,
						sourceKind: "library_exercise",
						sourceId: validDraftId,
						note: "",
					},
				],
			},
		});
		expect(packRes.status).toBe(201);

		const blockedRevert = await makeRequest(
			app,
			"PATCH",
			`/api/admin/library/exercises/${validDraftId}/status`,
		)({ user: "admin", body: { status: "draft" } });
		expect(blockedRevert.status).toBe(409);
		expect(await blockedRevert.json()).toMatchObject({
			code: EXERCISE_STATUS_ERROR_CODES.EXERCISE_REFERENCED_BY_PACK,
		});

		// Incomplete draft (blank answer) -> 400 EXERCISE_NOT_READY with issues
		const incompleteDraftRes = await makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises",
		)({
			user: "admin",
			body: {
				skill: "reading",
				part: "p1",
				type: "tfng",
				title: "Incomplete Reading Draft",
				passage: "<p>Some reading text</p>",
				questions: [{ stem: "Q1?", opts: null, answer: "", alts: "" }],
				status: "draft",
			},
		});
		expect(incompleteDraftRes.status).toBe(201);
		const incompleteId = (
			(await incompleteDraftRes.json()) as { exercise: { id: string } }
		).exercise.id;

		const publishIncomplete = await makeRequest(
			app,
			"PATCH",
			`/api/admin/library/exercises/${incompleteId}/status`,
		)({ user: "admin", body: { status: "ready" } });
		expect(publishIncomplete.status).toBe(400);
		const incompleteJson = (await publishIncomplete.json()) as {
			code?: string;
			issues?: Array<{ path: string; message: string }>;
		};
		expect(incompleteJson.code).toBe(
			EXERCISE_STATUS_ERROR_CODES.EXERCISE_NOT_READY,
		);
		expect(incompleteJson.issues?.length).toBeGreaterThan(0);

		// Listening draft without audio -> 400 EXERCISE_AUDIO_REQUIRED
		const listeningDraftRes = await makeRequest(
			app,
			"POST",
			"/api/admin/library/exercises",
		)({
			user: "admin",
			body: {
				skill: "listening",
				part: "s1",
				type: "mcq",
				title: "Listening Without Audio",
				questions: [
					{
						stem: "Q1?",
						opts: ["A1", "B1", "C1"],
						answer: "A",
						alts: "",
					},
				],
				status: "draft",
			},
		});
		expect(listeningDraftRes.status).toBe(201);
		const listeningId = (
			(await listeningDraftRes.json()) as { exercise: { id: string } }
		).exercise.id;

		const publishNoAudio = await makeRequest(
			app,
			"PATCH",
			`/api/admin/library/exercises/${listeningId}/status`,
		)({ user: "admin", body: { status: "ready" } });
		expect(publishNoAudio.status).toBe(400);
		expect(await publishNoAudio.json()).toMatchObject({
			code: EXERCISE_STATUS_ERROR_CODES.EXERCISE_AUDIO_REQUIRED,
		});
	});

	test("GET /api/admin/library/tests/facets returns distinct sorted collections & groups with no-store and enforces admin guard (#1235)", async () => {
		// Seed tests with duplicate/whitespace/null collection & testGroup values
		const r1 = await makeRequest(
			app,
			"POST",
			"/api/admin/library/tests",
		)({
			user: "admin",
			body: {
				title: "Facet Test B",
				skill: "reading",
				timeLimitSeconds: 3600,
				collection: "  Cam 19  ",
				testGroup: "Test 2",
			},
		});
		expect(r1.status).toBe(201);

		const r2 = await makeRequest(
			app,
			"POST",
			"/api/admin/library/tests",
		)({
			user: "admin",
			body: {
				title: "Facet Test A",
				skill: "listening",
				timeLimitSeconds: 1800,
				collection: "Cam 18",
				testGroup: "  Test 1  ",
			},
		});
		expect(r2.status).toBe(201);

		const r3 = await makeRequest(
			app,
			"POST",
			"/api/admin/library/tests",
		)({
			user: "admin",
			body: {
				title: "Facet Test Dup & Empty",
				skill: "reading",
				timeLimitSeconds: 3600,
				collection: "Cam 19",
				testGroup: "   ",
			},
		});
		expect(r3.status).toBe(201);

		// Route must be registered before /tests/:id (returns 200, not 404 TEST_NOT_FOUND)
		const facetsRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests/facets",
		)({ user: "admin" });
		expect(facetsRes.status).toBe(200);
		expect(facetsRes.headers.get("cache-control")).toBe("no-store");
		const facets = (await facetsRes.json()) as {
			collections: string[];
			groups: string[];
		};
		expect(facets.collections).toEqual(["Cam 18", "Cam 19"]);
		expect(facets.groups).toEqual(["Test 1", "Test 2"]);

		// Non-admin receives 403 and unauthenticated receives 401
		const nonAdminRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests/facets",
		)({ user: "teacher" });
		expect(nonAdminRes.status).toBe(403);

		const unauthRes = await makeRequest(
			app,
			"GET",
			"/api/admin/library/tests/facets",
		)({});
		expect(unauthRes.status).toBe(401);
	});
});
