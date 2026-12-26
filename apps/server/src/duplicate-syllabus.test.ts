import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	CURRICULUM_IMPORT_ERROR_CODES,
	type KernelSnapshot,
} from "@teacher-os/api/contracts";
import type { SyllabusBankMaterialRef } from "@teacher-os/api/material-contracts";
import {
	session as authSession,
	user as authUser,
} from "@teacher-os/db/schema/auth";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test } from "vitest";
import { buildApp, type Db } from "./app";
import {
	buildDuplicateTemplateBatch,
	MAX_IMPORT_NODES,
} from "./lib/syllabus-curriculum";

type SnapshotLessonWithBank =
	KernelSnapshot["syllabi"][number]["modules"][number]["lessons"][number] & {
		bankMaterials?: SyllabusBankMaterialRef[];
	};

const bankOf = (
	lesson: KernelSnapshot["syllabi"][number]["modules"][number]["lessons"][number],
): SyllabusBankMaterialRef[] =>
	(lesson as SnapshotLessonWithBank).bankMaterials ?? [];

const CORS_ORIGIN = "http://localhost:8001";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);

async function setupTestApp(opts?: {
	now?: () => Date;
	wrapDb?: (db: Db) => Db;
}) {
	const client = createClient({ url: "file::memory:" });
	await client.execute("PRAGMA foreign_keys = ON");
	const libsql = drizzle(client, { schema });
	await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
	const rawDb = libsql as unknown as Db;
	const db = opts?.wrapDb ? opts.wrapDb(rawDb) : rawDb;

	const roleByUserId = new Map<string, "teacher" | "student">();

	async function getSessionUser(headers: Headers) {
		const cookie = headers.get("cookie") ?? "";
		const token = /better-auth\.session_token=([^;]+)/.exec(cookie)?.[1];
		if (!token) return null;
		const [row] = await libsql
			.select({
				userId: authSession.userId,
				expiresAt: authSession.expiresAt,
				userName: authUser.name,
			})
			.from(authSession)
			.innerJoin(authUser, eq(authSession.userId, authUser.id))
			.where(eq(authSession.token, token));
		if (!row || row.expiresAt.getTime() <= Date.now()) return null;
		return {
			userId: row.userId,
			userName: row.userName,
			role: roleByUserId.get(row.userId) ?? ("teacher" as const),
		};
	}

	const app = buildApp({
		getDb: () => db,
		corsOrigin: CORS_ORIGIN,
		getSessionUser,
		authHandler: () => new Response("auth stub", { status: 404 }),
		now: opts?.now,
	});

	async function insertUser(
		name: string,
		role: "teacher" | "student" = "teacher",
	): Promise<{ id: string; token: string }> {
		const userId = crypto.randomUUID();
		const token = crypto.randomUUID();
		roleByUserId.set(userId, role);
		await libsql
			.insert(authUser)
			.values({ id: userId, name, email: `${userId}@test.local` });
		await libsql.insert(authSession).values({
			id: crypto.randomUUID(),
			expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
			token,
			userId,
		});
		return { id: userId, token };
	}

	function call(
		token: string,
		path: string,
		options: {
			method?: string;
			body?: unknown;
			rawBody?: string;
			origin?: string | null;
			contentType?: string | null;
			unauthenticated?: boolean;
		} = {},
	) {
		const headers: Record<string, string> = {};
		if (options.origin !== null) {
			headers.origin = options.origin ?? CORS_ORIGIN;
		}
		if (!options.unauthenticated) {
			headers.cookie = `better-auth.session_token=${token}`;
		}
		if (options.contentType !== undefined) {
			if (options.contentType !== null) {
				headers["content-type"] = options.contentType;
			}
		} else if (options.body !== undefined || options.rawBody !== undefined) {
			headers["content-type"] = "application/json";
		}
		return app.request(path, {
			method: options.method ?? "POST",
			headers,
			body:
				options.rawBody !== undefined
					? options.rawBody
					: options.body !== undefined
						? JSON.stringify(options.body)
						: undefined,
		});
	}

	async function kernel(token: string): Promise<KernelSnapshot> {
		const res = await app.request("/api/kernel", {
			headers: {
				cookie: `better-auth.session_token=${token}`,
				origin: CORS_ORIGIN,
			},
		});
		expect(res.status).toBe(200);
		return (await res.json()) as KernelSnapshot;
	}

	async function orgIdForUser(userId: string, token: string): Promise<string> {
		await kernel(token);
		const [mem] = await rawDb
			.select()
			.from(schema.membership)
			.where(eq(schema.membership.userId, userId));
		if (!mem) throw new Error("membership chưa được bootstrap");
		return mem.orgId;
	}

	async function seedMaterial(
		orgId: string,
		id: string,
		title: string,
	): Promise<void> {
		await rawDb.insert(schema.material).values({
			id,
			orgId,
			title,
			kind: "link",
			url: `https://example.com/${id}`,
			createdBy: "teacher",
		});
	}

	async function createTemplate(
		token: string,
		opts: {
			name?: string;
			type?: "ielts" | "communication";
			level?: string;
			skills?: ("Writing" | "Speaking" | "Reading" | "Listening")[];
			description?: string;
			modules?: {
				title: string;
				description?: string;
				lessons: {
					title: string;
					objectives?: string;
					materials?: string;
					kind?: "lesson" | "midterm" | "final";
					status?: "done" | "current" | "upcoming";
				}[];
			}[];
		} = {},
	): Promise<string> {
		const modules = opts.modules ?? [];
		const totalLessons = modules.reduce((sum, m) => sum + m.lessons.length, 0);
		const res = await call(token, "/api/syllabus-templates", {
			body: {
				name: opts.name ?? "IELTS Template",
				type: opts.type ?? "ielts",
				level: opts.level ?? "Band 7.0",
				skills:
					opts.type === "communication" ? [] : (opts.skills ?? ["Writing"]),
				description: opts.description ?? "Mô tả gốc",
				totalLessons,
				modules: modules.map((m) => ({
					title: m.title,
					description: m.description ?? "",
					lessons: m.lessons.map((l) => ({
						title: l.title,
						objectives: l.objectives ?? "",
						materials: l.materials ?? "",
						kind: l.kind ?? "lesson",
						status: l.status ?? "upcoming",
					})),
				})),
			},
		});
		expect(res.status).toBe(201);
		return ((await res.json()) as { id: string }).id;
	}

	return {
		rawDb,
		libsql,
		app,
		insertUser,
		call,
		kernel,
		orgIdForUser,
		seedMaterial,
		createTemplate,
	};
}

describe("POST /api/syllabus-templates/:id/duplicate (Gap-3)", () => {
	test("1. Deep-copy đầy đủ cây, giữ thứ tự, kind, tài liệu ngân hàng, tính lại totalLessons và createdAt mới", async () => {
		let tick = new Date("2026-12-01T10:00:00.000Z");
		const t = await setupTestApp({ now: () => tick });
		const teacher = await t.insertUser("Teacher 1");
		const orgId = await t.orgIdForUser(teacher.id, teacher.token);
		await t.seedMaterial(orgId, "mat-1", "Handout 1");
		await t.seedMaterial(orgId, "mat-2", "Handout 2");

		const tplId = await t.createTemplate(teacher.token, {
			name: "IELTS Master",
			level: "Band 7.0",
			skills: ["Writing", "Reading"],
			description: "Mô tả chi tiết",
			modules: [
				{
					title: "Module 1",
					description: "M1 desc",
					lessons: [
						{
							title: "Bài 1",
							objectives: "Obj 1",
							materials: "Text 1",
							kind: "lesson",
						},
						{
							title: "Thi giữa kỳ",
							objectives: "Obj Mid",
							materials: "Text Mid",
							kind: "midterm",
						},
					],
				},
				{
					title: "Module 2",
					description: "M2 desc",
					lessons: [
						{
							title: "Thi cuối kỳ",
							objectives: "Obj Final",
							materials: "Text Final",
							kind: "final",
						},
					],
				},
			],
		});

		// Làm lệch total_lessons trên template gốc để kiểm chứng bản sao tính lại chính xác = 3
		await t.rawDb
			.update(schema.syllabus)
			.set({
				totalLessons: 99,
				createdAt: new Date("2026-11-01T00:00:00.000Z"),
			})
			.where(eq(schema.syllabus.id, tplId));

		const srcMods = await t.rawDb
			.select()
			.from(schema.syllabusModule)
			.where(eq(schema.syllabusModule.syllabusId, tplId));
		const mod1 = srcMods.find((m) => m.title === "Module 1");
		expect(mod1).toBeDefined();
		const srcLessons = await t.rawDb
			.select()
			.from(schema.syllabusLesson)
			.where(eq(schema.syllabusLesson.moduleId, mod1?.id ?? ""));
		const lesson1 = srcLessons.find((l) => l.title === "Bài 1");
		expect(lesson1).toBeDefined();

		await t.rawDb.insert(schema.syllabusLessonMaterial).values([
			{
				orgId,
				syllabusLessonId: lesson1?.id ?? "",
				materialId: "mat-2",
				position: 0,
			},
			{
				orgId,
				syllabusLessonId: lesson1?.id ?? "",
				materialId: "mat-1",
				position: 1,
			},
		]);

		tick = new Date("2026-12-18T12:00:00.000Z");
		const res = await t.call(
			teacher.token,
			`/api/syllabus-templates/${tplId}/duplicate`,
			{
				body: {
					name: "IELTS Master (Bản sao)",
					type: "ielts",
					level: "Band 6.5",
					skills: ["Writing", "Speaking"],
					description: "Mô tả bản sao",
				},
			},
		);
		expect(res.status).toBe(201);
		const body = (await res.json()) as { ok: boolean; id: string };
		expect(body.ok).toBe(true);
		expect(body.id).not.toBe(tplId);

		const [dupRow] = await t.rawDb
			.select()
			.from(schema.syllabus)
			.where(eq(schema.syllabus.id, body.id));
		expect(dupRow).toBeDefined();
		expect(dupRow?.classId).toBeNull();
		expect(dupRow?.sourceTemplateId).toBeNull();
		expect(dupRow?.totalLessons).toBe(3);
		expect(dupRow?.createdAt.getTime()).toBe(tick.getTime());

		const snap = await t.kernel(teacher.token);
		const dupSnap = snap.syllabi.find((s) => s.id === body.id);
		expect(dupSnap).toBeDefined();
		expect(dupSnap?.name).toBe("IELTS Master (Bản sao)");
		expect(dupSnap?.level).toBe("Band 6.5");
		expect(dupSnap?.skills).toEqual(["Writing", "Speaking"]);
		expect(dupSnap?.description).toBe("Mô tả bản sao");
		expect(dupSnap?.totalLessons).toBe(3);
		expect(dupSnap?.classId).toBeNull();
		expect(dupSnap?.sourceTemplateId).toBeNull();

		expect(dupSnap?.modules.map((m) => m.title)).toEqual([
			"Module 1",
			"Module 2",
		]);
		expect(dupSnap?.modules[0]?.description).toBe("M1 desc");
		expect(dupSnap?.modules[0]?.id).not.toBe(mod1?.id);
		const copiedL1 = dupSnap?.modules[0]?.lessons[0];
		expect(copiedL1).toBeDefined();
		expect(copiedL1?.id).not.toBe(lesson1?.id);
		expect(copiedL1?.title).toBe("Bài 1");
		expect(copiedL1?.objectives).toBe("Obj 1");
		expect(copiedL1?.materials).toBe("Text 1");
		expect(copiedL1?.kind).toBe("lesson");
		if (copiedL1) {
			expect(bankOf(copiedL1).map((m) => m.id)).toEqual(["mat-2", "mat-1"]);
		}

		const copiedMid = dupSnap?.modules[0]?.lessons[1];
		expect(copiedMid?.kind).toBe("midterm");
		const copiedFinal = dupSnap?.modules[1]?.lessons[0];
		expect(copiedFinal?.kind).toBe("final");
	});

	test("2. Reset status toàn bộ bài học bản sao về upcoming kể cả khi nguồn có done/current", async () => {
		const t = await setupTestApp();
		const teacher = await t.insertUser("Teacher 2");
		const tplId = await t.createTemplate(teacher.token, {
			modules: [
				{
					title: "Module 1",
					lessons: [
						{ title: "L1", status: "done" },
						{ title: "L2", status: "current" },
						{ title: "L3", status: "upcoming" },
					],
				},
			],
		});

		const res = await t.call(
			teacher.token,
			`/api/syllabus-templates/${tplId}/duplicate`,
			{ body: { name: "Reset Status Copy" } },
		);
		expect(res.status).toBe(201);
		const { id } = (await res.json()) as { id: string };

		const mods = await t.rawDb
			.select()
			.from(schema.syllabusModule)
			.where(eq(schema.syllabusModule.syllabusId, id));
		const lessons = await t.rawDb
			.select()
			.from(schema.syllabusLesson)
			.where(eq(schema.syllabusLesson.moduleId, mods[0]?.id ?? ""));
		expect(lessons).toHaveLength(3);
		expect(lessons.every((l) => l.status === "upcoming")).toBe(true);
	});

	test("3. Kế thừa & override metadata, chuẩn hóa communication, validation chéo sau merge và cho phép trùng tên", async () => {
		const t = await setupTestApp();
		const teacher = await t.insertUser("Teacher 3");
		const ieltsId = await t.createTemplate(teacher.token, {
			name: "IELTS Src",
			type: "ielts",
			level: "Band 7.0",
			skills: ["Writing", "Listening"],
			description: "Desc gốc",
		});
		const commId = await t.createTemplate(teacher.token, {
			name: "Comm Src",
			type: "communication",
			level: "",
			skills: [],
			description: "Comm desc",
		});

		// Chỉ gửi { name } -> kế thừa toàn bộ metadata
		const inheritRes = await t.call(
			teacher.token,
			`/api/syllabus-templates/${ieltsId}/duplicate`,
			{ body: { name: "IELTS Src" } }, // trùng tên gốc vẫn hợp lệ
		);
		expect(inheritRes.status).toBe(201);
		const inheritId = ((await inheritRes.json()) as { id: string }).id;
		const [inheritRow] = await t.rawDb
			.select()
			.from(schema.syllabus)
			.where(eq(schema.syllabus.id, inheritId));
		expect(inheritRow?.type).toBe("ielts");
		expect(inheritRow?.level).toBe("Band 7.0");
		expect(JSON.parse(inheritRow?.skills ?? "[]")).toEqual([
			"Writing",
			"Listening",
		]);
		expect(inheritRow?.description).toBe("Desc gốc");

		// Override ielts -> communication kèm level -> level bị chuẩn hóa rỗng "", skills = "[]"
		const toCommRes = await t.call(
			teacher.token,
			`/api/syllabus-templates/${ieltsId}/duplicate`,
			{
				body: {
					name: "Chuyển sang giao tiếp",
					type: "communication",
					level: "Band 7.5",
					skills: [],
				},
			},
		);
		expect(toCommRes.status).toBe(201);
		const toCommId = ((await toCommRes.json()) as { id: string }).id;
		const [toCommRow] = await t.rawDb
			.select()
			.from(schema.syllabus)
			.where(eq(schema.syllabus.id, toCommId));
		expect(toCommRow?.type).toBe("communication");
		expect(toCommRow?.level).toBe("");
		expect(toCommRow?.skills).toBe("[]");

		// Partial override communication -> ielts mà không gửi skills -> 400 invalid body
		const badMergeRes = await t.call(
			teacher.token,
			`/api/syllabus-templates/${commId}/duplicate`,
			{ body: { name: "Bad IELTS Merge", type: "ielts" } },
		);
		expect(badMergeRes.status).toBe(400);
		expect(await badMergeRes.json()).toEqual({ error: "invalid body" });

		// Partial override skills=["Writing"] trên communication gốc mà không đổi type -> 400
		const badCommSkillsRes = await t.call(
			teacher.token,
			`/api/syllabus-templates/${commId}/duplicate`,
			{ body: { name: "Bad Comm Skills", skills: ["Writing"] } },
		);
		expect(badCommSkillsRes.status).toBe(400);
	});

	test("4. Template đang được lớp dùng (inUse > 0) vẫn nhân bản bình thường và cô lập 2 chiều", async () => {
		const t = await setupTestApp();
		const teacher = await t.insertUser("Teacher 4");
		const tplId = await t.createTemplate(teacher.token, {
			name: "Template Dùng Chung",
			modules: [
				{
					title: "M1",
					lessons: [{ title: "Bài 1" }, { title: "Bài 2" }],
				},
			],
		});

		const classRes = await t.call(teacher.token, "/api/classes", {
			body: {
				name: "Lớp K12",
				type: "ielts",
				level: "Band 7.0",
				skills: ["Writing"],
				mode: "Online",
				templateId: tplId,
				schedulingMode: "auto",
				schedule: { days: [1, 3], start: "19:00", end: "20:30" },
				sessionsTotal: 2,
				startDate: "2026-11-16",
			},
		});
		expect(classRes.status).toBe(201);
		const classId = ((await classRes.json()) as { id: string }).id;

		// Nhân bản template đang có inUse = 1
		const dupRes = await t.call(
			teacher.token,
			`/api/syllabus-templates/${tplId}/duplicate`,
			{ body: { name: "Bản sao độc lập" } },
		);
		expect(dupRes.status).toBe(201);
		const dupId = ((await dupRes.json()) as { id: string }).id;

		const snap = await t.kernel(teacher.token);
		const copiesPointingToDup = snap.syllabi.filter(
			(s) => s.sourceTemplateId === dupId,
		);
		expect(copiesPointingToDup).toHaveLength(0);
		const cls = snap.classes.find((c) => c.id === classId);
		expect(cls?.syllabusId).not.toBe(dupId);

		// Sửa bản sao rồi xóa bản sao -> template gốc và lớp không đổi
		const dupSnap = snap.syllabi.find((s) => s.id === dupId);
		const dupModId = dupSnap?.modules[0]?.id ?? "";
		const addLessonRes = await t.call(
			teacher.token,
			`/api/syllabus-templates/${dupId}/modules/${dupModId}/lessons`,
			{ body: { title: "Bài thêm trên bản sao" } },
		);
		expect(addLessonRes.status).toBe(201);

		const snapAfterEdit = await t.kernel(teacher.token);
		const srcAfterEdit = snapAfterEdit.syllabi.find((s) => s.id === tplId);
		expect(srcAfterEdit?.totalLessons).toBe(2);

		const delDupRes = await t.call(
			teacher.token,
			`/api/syllabus-templates/${dupId}/remove`,
			{ body: {} },
		);
		expect(delDupRes.status).toBe(200);

		const snapAfterDelete = await t.kernel(teacher.token);
		expect(snapAfterDelete.syllabi.find((s) => s.id === tplId)).toBeDefined();
		const classCopy = snapAfterDelete.syllabi.find(
			(s) => s.classId === classId,
		);
		expect(classCopy?.sourceTemplateId).toBe(tplId);
		expect(classCopy?.totalLessons).toBe(2);
	});

	test("5. Template rỗng (0 module & module rỗng) và template > 52 bài (>= 100 bind params D1) đều thành công", async () => {
		const t = await setupTestApp();
		const teacher = await t.insertUser("Teacher 5");
		const orgId = await t.orgIdForUser(teacher.id, teacher.token);
		await t.seedMaterial(orgId, "mat-big", "Tài liệu chung");

		// Case A: 0 module
		const emptyId = await t.createTemplate(teacher.token, {
			name: "Khung trống",
			modules: [],
		});
		const emptyDupRes = await t.call(
			teacher.token,
			`/api/syllabus-templates/${emptyId}/duplicate`,
			{ body: { name: "Khung trống (Bản sao)" } },
		);
		expect(emptyDupRes.status).toBe(201);
		const emptyDupId = ((await emptyDupRes.json()) as { id: string }).id;
		const [emptyRow] = await t.rawDb
			.select()
			.from(schema.syllabus)
			.where(eq(schema.syllabus.id, emptyDupId));
		expect(emptyRow?.totalLessons).toBe(0);

		// Case B: 2 module đều rỗng
		const emptyModTplId = await t.createTemplate(teacher.token, {
			name: "Module rỗng",
			modules: [
				{ title: "M1", lessons: [] },
				{ title: "M2", lessons: [] },
			],
		});
		const emptyModDupRes = await t.call(
			teacher.token,
			`/api/syllabus-templates/${emptyModTplId}/duplicate`,
			{ body: { name: "Module rỗng (Bản sao)" } },
		);
		expect(emptyModDupRes.status).toBe(201);
		const emptyModDupId = ((await emptyModDupRes.json()) as { id: string }).id;
		const emptyMods = await t.rawDb
			.select()
			.from(schema.syllabusModule)
			.where(eq(schema.syllabusModule.syllabusId, emptyModDupId));
		expect(emptyMods).toHaveLength(2);

		// Case C: 2 module x 60 bài = 120 bài + 120 links = 242 nodes (> 52 bài và >= 100 bind params)
		const bigLessonsA = Array.from({ length: 60 }, (_, i) => ({
			title: `A-${i + 1}`,
		}));
		const bigLessonsB = Array.from({ length: 60 }, (_, i) => ({
			title: `B-${i + 1}`,
		}));
		const bigId = await t.createTemplate(teacher.token, {
			name: "Template 120 bài",
			modules: [
				{ title: "M1", lessons: bigLessonsA },
				{ title: "M2", lessons: bigLessonsB },
			],
		});
		const insertedLessons = await t.rawDb
			.select()
			.from(schema.syllabusLesson)
			.innerJoin(
				schema.syllabusModule,
				eq(schema.syllabusModule.id, schema.syllabusLesson.moduleId),
			)
			.where(eq(schema.syllabusModule.syllabusId, bigId));
		expect(insertedLessons).toHaveLength(120);
		await t.rawDb.insert(schema.syllabusLessonMaterial).values(
			insertedLessons.map((row) => ({
				orgId,
				syllabusLessonId: row.syllabus_lesson.id,
				materialId: "mat-big",
				position: 0,
			})),
		);

		const bigDupRes = await t.call(
			teacher.token,
			`/api/syllabus-templates/${bigId}/duplicate`,
			{ body: { name: "Template 120 bài (Bản sao)" } },
		);
		expect(bigDupRes.status).toBe(201);
		const bigDupId = ((await bigDupRes.json()) as { id: string }).id;
		const snap = await t.kernel(teacher.token);
		const bigDupSnap = snap.syllabi.find((s) => s.id === bigDupId);
		expect(bigDupSnap?.totalLessons).toBe(120);
		const copiedLinksCount =
			bigDupSnap?.modules.reduce(
				(sum, m) => sum + m.lessons.reduce((s, l) => s + bankOf(l).length, 0),
				0,
			) ?? 0;
		expect(copiedLinksCount).toBe(120);
	});

	test("6. Biên MAX_IMPORT_NODES: đúng 500 node thành công (201), 501 node từ chối (422) và không ghi dòng nào", async () => {
		const t = await setupTestApp();
		const teacher = await t.insertUser("Teacher 6");
		const orgId = await t.orgIdForUser(teacher.id, teacher.token);
		await t.seedMaterial(orgId, "mat-cap", "Tài liệu biên");

		// 200 modules + 200 lessons + 100 links = 500 nodes
		const tpl500Id = crypto.randomUUID();
		await t.rawDb.insert(schema.syllabus).values({
			id: tpl500Id,
			orgId,
			name: "Biên 500",
			type: "ielts",
			level: "Band 7.0",
			skills: JSON.stringify(["Writing"]),
			description: "",
			totalLessons: 200,
			classId: null,
			sourceTemplateId: null,
		});
		const modRows500 = Array.from({ length: 200 }, (_, i) => ({
			id: `mod-500-${i}`,
			orgId,
			syllabusId: tpl500Id,
			title: `M ${i}`,
			description: "",
			position: i,
		}));
		const lessonRows500 = Array.from({ length: 200 }, (_, i) => ({
			id: `les-500-${i}`,
			orgId,
			moduleId: `mod-500-${i}`,
			title: `L ${i}`,
			objectives: "",
			materials: "",
			kind: "lesson",
			status: "upcoming",
			position: 0,
		}));
		const linkRows100 = Array.from({ length: 100 }, (_, i) => ({
			orgId,
			syllabusLessonId: `les-500-${i}`,
			materialId: "mat-cap",
			position: 0,
		}));
		for (let i = 0; i < modRows500.length; i += 50) {
			await t.rawDb
				.insert(schema.syllabusModule)
				.values(modRows500.slice(i, i + 50));
		}
		for (let i = 0; i < lessonRows500.length; i += 50) {
			await t.rawDb
				.insert(schema.syllabusLesson)
				.values(lessonRows500.slice(i, i + 50));
		}
		for (let i = 0; i < linkRows100.length; i += 50) {
			await t.rawDb
				.insert(schema.syllabusLessonMaterial)
				.values(linkRows100.slice(i, i + 50));
		}

		expect(MAX_IMPORT_NODES).toBe(500);
		const okRes = await t.call(
			teacher.token,
			`/api/syllabus-templates/${tpl500Id}/duplicate`,
			{ body: { name: "Biên 500 Copy" } },
		);
		expect(okRes.status).toBe(201);

		// Thêm 1 link -> tổng 501 nodes -> 422 CURRICULUM_TEMPLATE_TOO_LARGE
		await t.rawDb.insert(schema.syllabusLessonMaterial).values({
			orgId,
			syllabusLessonId: "les-500-100",
			materialId: "mat-cap",
			position: 0,
		});
		const countBefore = (await t.rawDb.select().from(schema.syllabus)).length;
		const failRes = await t.call(
			teacher.token,
			`/api/syllabus-templates/${tpl500Id}/duplicate`,
			{ body: { name: "Biên 501 Copy" } },
		);
		expect(failRes.status).toBe(422);
		const failBody = (await failRes.json()) as { code?: string };
		expect(failBody.code).toBe(
			CURRICULUM_IMPORT_ERROR_CODES.CURRICULUM_TEMPLATE_TOO_LARGE,
		);
		const countAfter = (await t.rawDb.select().from(schema.syllabus)).length;
		expect(countAfter).toBe(countBefore);
	});

	test("7. buildDuplicateTemplateBatch bỏ qua an toàn link mồ côi không nằm trong cây bài học", async () => {
		const t = await setupTestApp();
		const teacher = await t.insertUser("Teacher 7");
		const orgId = await t.orgIdForUser(teacher.id, teacher.token);
		await t.seedMaterial(orgId, "mat-valid", "Valid Mat");

		const now = new Date("2026-12-18T00:00:00.000Z");
		const { syllabusId, statements } = buildDuplicateTemplateBatch(t.rawDb, {
			metadata: {
				name: "Orphan Link Test",
				type: "ielts",
				level: "Band 7.0",
				skills: ["Writing"],
				description: "",
			},
			modules: [
				{
					id: "m-1",
					orgId,
					syllabusId: "src-1",
					title: "M1",
					description: "",
					position: 0,
					createdAt: now,
				},
			],
			lessons: [
				{
					id: "l-1",
					orgId,
					moduleId: "m-1",
					title: "L1",
					objectives: "",
					materials: "",
					kind: "lesson",
					status: "done",
					position: 0,
					createdAt: now,
				},
			],
			links: [
				{ syllabusLessonId: "l-1", materialId: "mat-valid", position: 0 },
				{
					syllabusLessonId: "l-orphan-missing",
					materialId: "mat-valid",
					position: 1,
				},
			],
			orgId,
			now,
		});

		await t.rawDb.batch(statements);
		const [copiedSyllabus] = await t.rawDb
			.select()
			.from(schema.syllabus)
			.where(eq(schema.syllabus.id, syllabusId));
		expect(copiedSyllabus?.totalLessons).toBe(1);

		const copiedMods = await t.rawDb
			.select()
			.from(schema.syllabusModule)
			.where(eq(schema.syllabusModule.syllabusId, syllabusId));
		const copiedLessons = await t.rawDb
			.select()
			.from(schema.syllabusLesson)
			.where(eq(schema.syllabusLesson.moduleId, copiedMods[0]?.id ?? ""));
		expect(copiedLessons[0]?.status).toBe("upcoming");
		const copiedLinks = await t.rawDb
			.select()
			.from(schema.syllabusLessonMaterial)
			.where(
				eq(
					schema.syllabusLessonMaterial.syllabusLessonId,
					copiedLessons[0]?.id ?? "",
				),
			);
		expect(copiedLinks).toHaveLength(1);
		expect(copiedLinks[0]?.materialId).toBe("mat-valid");
	});

	test("8. Chống oracle 404 (ID lạ, class copy, cross-org) và chống TOCTOU khi template gốc vừa bị xóa", async () => {
		let toctouDeleteId: string | null = null;
		const t = await setupTestApp({
			wrapDb: (rawDb) => {
				const origBatch = rawDb.batch.bind(rawDb);
				return new Proxy(rawDb, {
					get(target, prop, receiver) {
						if (prop === "batch") {
							return async (statements: Parameters<Db["batch"]>[0]) => {
								if (toctouDeleteId !== null) {
									const idToDelete = toctouDeleteId;
									toctouDeleteId = null;
									await rawDb
										.delete(schema.syllabus)
										.where(eq(schema.syllabus.id, idToDelete));
								}
								return origBatch(statements);
							};
						}
						return Reflect.get(target, prop, receiver);
					},
				});
			},
		});

		const teacherA = await t.insertUser("Teacher A");
		const teacherB = await t.insertUser("Teacher B");
		const tplA = await t.createTemplate(teacherA.token, {
			name: "Template Org A",
			modules: [{ title: "M1", lessons: [{ title: "L1" }] }],
		});

		// Tạo lớp có class copy (class_id IS NOT NULL)
		const classRes = await t.call(teacherA.token, "/api/classes", {
			body: {
				name: "Lớp A",
				type: "ielts",
				level: "Band 7.0",
				skills: ["Writing"],
				mode: "Online",
				templateId: tplA,
				schedulingMode: "auto",
				schedule: { days: [1, 3], start: "19:00", end: "20:30" },
				sessionsTotal: 1,
				startDate: "2026-11-16",
			},
		});
		expect(classRes.status).toBe(201);
		const snapA = await t.kernel(teacherA.token);
		const classCopy = snapA.syllabi.find((s) => s.classId !== null);
		expect(classCopy).toBeDefined();

		// (a) ID lạ -> 404
		const missingRes = await t.call(
			teacherA.token,
			"/api/syllabus-templates/does-not-exist/duplicate",
			{ body: { name: "Copy" } },
		);
		expect(missingRes.status).toBe(404);
		expect(await missingRes.json()).toEqual({ error: "syllabus not found" });

		// (b) Class copy -> 404
		const classCopyRes = await t.call(
			teacherA.token,
			`/api/syllabus-templates/${classCopy?.id}/duplicate`,
			{ body: { name: "Copy Class Copy" } },
		);
		expect(classCopyRes.status).toBe(404);
		expect(await classCopyRes.json()).toEqual({ error: "syllabus not found" });

		// (c) Cross-org (Teacher B gọi template Org A) -> 404 anti-oracle
		await t.kernel(teacherB.token);
		const crossOrgRes = await t.call(
			teacherB.token,
			`/api/syllabus-templates/${tplA}/duplicate`,
			{ body: { name: "Cross Org Steal" } },
		);
		expect(crossOrgRes.status).toBe(404);
		expect(await crossOrgRes.json()).toEqual({ error: "syllabus not found" });

		// (d) TOCTOU: template bị xóa đúng trước db.batch đọc nguyên tử -> trả 404, 0 bản sao rỗng được tạo
		const countBefore = (await t.rawDb.select().from(schema.syllabus)).length;
		toctouDeleteId = tplA;
		const toctouRes = await t.call(
			teacherA.token,
			`/api/syllabus-templates/${tplA}/duplicate`,
			{ body: { name: "TOCTOU Copy" } },
		);
		expect(toctouRes.status).toBe(404);
		expect(await toctouRes.json()).toEqual({ error: "syllabus not found" });
		const countAfter = (await t.rawDb.select().from(schema.syllabus)).length;
		expect(countAfter).toBe(countBefore - 1); // Chỉ mất tplA vừa xóa, không tạo thêm bản sao
	});

	test("9. Auth / RBAC / CSRF / Content-Type / Invalid JSON / .strict() body guards", async () => {
		const t = await setupTestApp();
		const teacher = await t.insertUser("Teacher 9", "teacher");
		const student = await t.insertUser("Student 9", "student");
		const tplId = await t.createTemplate(teacher.token, { name: "Guarded" });
		const path = `/api/syllabus-templates/${tplId}/duplicate`;

		// 401 unauthenticated
		const noAuth = await t.call(teacher.token, path, {
			unauthenticated: true,
			body: { name: "Copy" },
		});
		expect(noAuth.status).toBe(401);

		// 403 student role
		const studentRes = await t.call(student.token, path, {
			body: { name: "Copy" },
		});
		expect(studentRes.status).toBe(403);

		// 403 wrong/missing Origin
		const badOrigin = await t.call(teacher.token, path, {
			origin: "https://evil.example",
			body: { name: "Copy" },
		});
		expect(badOrigin.status).toBe(403);
		const noOrigin = await t.call(teacher.token, path, {
			origin: null,
			body: { name: "Copy" },
		});
		expect(noOrigin.status).toBe(403);

		// 415 non-JSON Content-Type
		const badCt = await t.call(teacher.token, path, {
			contentType: "text/plain",
			rawBody: JSON.stringify({ name: "Copy" }),
		});
		expect(badCt.status).toBe(415);

		// 400 invalid JSON
		const badJson = await t.call(teacher.token, path, {
			contentType: "application/json",
			rawBody: "{not-json",
		});
		expect(badJson.status).toBe(400);
		expect(await badJson.json()).toEqual({ error: "invalid json" });

		// 400 .strict() extra keys & empty name
		for (const badBody of [
			{ name: "   " },
			{ name: "Copy", modules: [] },
			{ name: "Copy", sourceTemplateId: tplId },
			{ name: "Copy", classId: null },
			{ name: "Copy", totalLessons: 10 },
		]) {
			const badBodyRes = await t.call(teacher.token, path, {
				body: badBody,
			});
			expect(badBodyRes.status).toBe(400);
			expect(await badBodyRes.json()).toEqual({ error: "invalid body" });
		}
	});

	test("10. Missing material pre-check (cross-org) và FK race trong db.batch trả 422 + rollback sạch", async () => {
		// Case A: Pre-check phát hiện materialId thuộc org khác
		const tPre = await setupTestApp();
		const teacherA = await tPre.insertUser("Teacher A");
		const teacherB = await tPre.insertUser("Teacher B");
		const orgA = await tPre.orgIdForUser(teacherA.id, teacherA.token);
		const orgB = await tPre.orgIdForUser(teacherB.id, teacherB.token);
		await tPre.seedMaterial(orgB, "mat-foreign", "Org B Material");

		const tplPre = await tPre.createTemplate(teacherA.token, {
			name: "Pre-check Template",
			modules: [{ title: "M1", lessons: [{ title: "L1" }] }],
		});
		const [lPre] = await tPre.rawDb
			.select()
			.from(schema.syllabusLesson)
			.innerJoin(
				schema.syllabusModule,
				eq(schema.syllabusModule.id, schema.syllabusLesson.moduleId),
			)
			.where(eq(schema.syllabusModule.syllabusId, tplPre));
		await tPre.rawDb.insert(schema.syllabusLessonMaterial).values({
			orgId: orgA,
			syllabusLessonId: lPre?.syllabus_lesson.id ?? "",
			materialId: "mat-foreign",
			position: 0,
		});

		const preRes = await tPre.call(
			teacherA.token,
			`/api/syllabus-templates/${tplPre}/duplicate`,
			{ body: { name: "Pre-check Copy" } },
		);
		expect(preRes.status).toBe(422);
		expect(await preRes.json()).toEqual({
			error: "material-not-found",
			materialId: "mat-foreign",
			code: CURRICULUM_IMPORT_ERROR_CODES.CURRICULUM_MATERIAL_NOT_FOUND,
		});

		// Case B: FK race xảy ra ngay trước db.batch ghi (bị Drizzle bọc DrizzleQueryError cause)
		let armRace = false;
		let triggerDeleteOnWriteBatch = false;
		const tRace = await setupTestApp({
			wrapDb: (rawDb) => {
				const origBatch = rawDb.batch.bind(rawDb);
				return new Proxy(rawDb, {
					get(target, prop, receiver) {
						if (prop === "batch") {
							return async (statements: Parameters<Db["batch"]>[0]) => {
								if (triggerDeleteOnWriteBatch) {
									triggerDeleteOnWriteBatch = false;
									// Xóa link nguồn và material ngay trước khi write batch chạy thật -> SQLite ném FOREIGN KEY constraint
									await rawDb
										.delete(schema.syllabusLessonMaterial)
										.where(
											eq(schema.syllabusLessonMaterial.materialId, "mat-race"),
										);
									await rawDb
										.delete(schema.material)
										.where(eq(schema.material.id, "mat-race"));
								} else if (armRace) {
									// Batch #1 của /duplicate là selectTemplateWithTree; đánh dấu batch kế tiếp là write batch
									armRace = false;
									triggerDeleteOnWriteBatch = true;
								}
								return origBatch(statements);
							};
						}
						return Reflect.get(target, prop, receiver);
					},
				});
			},
		});
		const teacherR = await tRace.insertUser("Teacher Race");
		const orgR = await tRace.orgIdForUser(teacherR.id, teacherR.token);
		await tRace.seedMaterial(orgR, "mat-race", "Race Material");
		const tplRace = await tRace.createTemplate(teacherR.token, {
			name: "Race Template",
			modules: [{ title: "M1", lessons: [{ title: "L1" }] }],
		});
		const [lRace] = await tRace.rawDb
			.select()
			.from(schema.syllabusLesson)
			.innerJoin(
				schema.syllabusModule,
				eq(schema.syllabusModule.id, schema.syllabusLesson.moduleId),
			)
			.where(eq(schema.syllabusModule.syllabusId, tplRace));
		await tRace.rawDb.insert(schema.syllabusLessonMaterial).values({
			orgId: orgR,
			syllabusLessonId: lRace?.syllabus_lesson.id ?? "",
			materialId: "mat-race",
			position: 0,
		});

		const syllabiBefore = (await tRace.rawDb.select().from(schema.syllabus))
			.length;
		const modulesBefore = (
			await tRace.rawDb.select().from(schema.syllabusModule)
		).length;
		const lessonsBefore = (
			await tRace.rawDb.select().from(schema.syllabusLesson)
		).length;

		armRace = true;
		const raceRes = await tRace.call(
			teacherR.token,
			`/api/syllabus-templates/${tplRace}/duplicate`,
			{ body: { name: "Race Copy" } },
		);
		expect(raceRes.status).toBe(422);
		expect(await raceRes.json()).toEqual({
			error: "material-not-found",
			materialId: "mat-race",
			code: CURRICULUM_IMPORT_ERROR_CODES.CURRICULUM_MATERIAL_NOT_FOUND,
		});
		expect((await tRace.rawDb.select().from(schema.syllabus)).length).toBe(
			syllabiBefore,
		);
		expect(
			(await tRace.rawDb.select().from(schema.syllabusModule)).length,
		).toBe(modulesBefore);
		expect(
			(await tRace.rawDb.select().from(schema.syllabusLesson)).length,
		).toBe(lessonsBefore);
	});
});
