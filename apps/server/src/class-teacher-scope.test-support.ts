import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { buildAssignmentAudioKey } from "@teacher-os/api/contracts";
import type { MailInput } from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { drizzle } from "drizzle-orm/libsql";
import { type AppDeps, buildApp, type Db } from "./app";
import type { SessionUser } from "./session";

export const WEB_ORIGIN = "http://localhost:8001";
export const STUDENT_ORIGIN = "http://localhost:8003";
export const SESSION_DATE = "2026-12-21";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);

/** Số tiền dễ nhận ra; không được xuất hiện trong bất kỳ phản hồi nào. */
export const SECRET_AMOUNTS = {
	tuitionFee: 1_234_567,
	packagePrice: 2_345_678,
	invoice: 3_456_789,
	paid: 456_789,
} as const;

/**
 * Lớp A được phân công cho `ct`, lớp B cho `ct-b`, lớp X thuộc trung tâm khác.
 * Mọi bảng có đủ ba bản với hậu tố `a`, `b`, `x`.
 */
export type Side = "a" | "b" | "x";
const SIDES: readonly { side: Side; orgId: string }[] = [
	{ side: "a", orgId: "org-1" },
	{ side: "b", orgId: "org-1" },
	{ side: "x", orgId: "org-2" },
];

export type Role = "teacher" | "owner" | "admin" | "class_teacher" | "ta";

export async function setupScopeHarness(overrides: Partial<AppDeps> = {}) {
	const client = createClient({ url: "file::memory:" });
	const libsql = drizzle(client, { schema });
	await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
	const db = libsql as unknown as Db;
	const sessions = new Map<string, SessionUser>();
	const sentEmails: MailInput[] = [];

	const app = buildApp({
		getDb: () => db,
		corsOrigin: [WEB_ORIGIN, STUDENT_ORIGIN],
		getSessionUser: async (headers) =>
			sessions.get(headers.get("x-test-user") ?? "") ?? null,
		authHandler: () => new Response(null, { status: 404 }),
		mailer: {
			async send(input) {
				sentEmails.push(input);
			},
		},
		studentOrigin: STUDENT_ORIGIN,
		now: () => new Date(`${SESSION_DATE}T05:00:00Z`),
		...overrides,
	});

	await db.insert(schema.organization).values([
		{ id: "org-1", name: "Trung tâm 1" },
		{ id: "org-2", name: "Trung tâm 2" },
	]);

	async function addUser(
		key: string,
		role: Role | "student",
		orgId = "org-1",
	): Promise<string> {
		const userId = `u-${key}`;
		const email = `${key}@test.local`;
		const accountRole = role === "student" ? "student" : "teacher";
		await db.insert(schema.user).values({
			id: userId,
			name: `Tên ${key}`,
			email,
			emailVerified: true,
			role: accountRole,
		});
		if (role !== "student") {
			await db
				.insert(schema.membership)
				.values({ id: `mem-${key}`, orgId, userId, role });
		}
		sessions.set(key, {
			userId,
			userName: `Tên ${key}`,
			email,
			emailVerified: true,
			role: accountRole,
		});
		return userId;
	}

	await addUser("teacher", "teacher");
	await addUser("owner", "owner");
	await addUser("ta", "ta");
	await addUser("ct", "class_teacher");
	await addUser("ct-a2", "class_teacher");
	await addUser("ct-b", "class_teacher");
	await addUser("ct-none", "class_teacher");
	await addUser("teacher-x", "teacher", "org-2");

	const ownerOf = { a: "u-ct", b: "u-ct-b", x: "u-teacher-x" } as const;

	for (const { side, orgId } of SIDES) {
		await db.insert(schema.classTable).values({
			id: `cls-${side}`,
			orgId,
			name: `Lớp ${side.toUpperCase()}`,
			level: "Band 6.5",
			type: "ielts",
			skills: '["Writing"]',
			mode: "Online",
			schedule: '{"days":[1],"start":"19:00","end":"20:30"}',
			sessionsTotal: 12,
			startDate: "2026-12-01",
			tuitionFee: SECRET_AMOUNTS.tuitionFee,
		});
		await db.insert(schema.student).values({
			id: `stu-${side}`,
			orgId,
			name: `Học viên ${side.toUpperCase()}`,
			email: `stu-${side}@student.local`,
			phone: "0900000000",
		});
		await db.insert(schema.enrollment).values({
			id: `enr-${side}`,
			orgId,
			classId: `cls-${side}`,
			studentId: `stu-${side}`,
			status: "active",
		});
		await db.insert(schema.sessionPackage).values({
			id: `pkg-${side}`,
			orgId,
			enrollmentId: `enr-${side}`,
			studentId: `stu-${side}`,
			total: 12,
			price: SECRET_AMOUNTS.packagePrice,
		});
		await db.insert(schema.invoice).values({
			id: `inv-${side}`,
			orgId,
			studentId: `stu-${side}`,
			enrollmentId: `enr-${side}`,
			amount: SECRET_AMOUNTS.invoice,
			paidAmount: SECRET_AMOUNTS.paid,
			status: "unpaid",
			due: "2026-12-10",
			note: "Học phí 3.456.789đ",
		});
		await db.insert(schema.classSession).values({
			id: `ses-${side}`,
			orgId,
			classId: `cls-${side}`,
			date: SESSION_DATE,
			time: "19:00",
			dur: 90,
		});
		await db.insert(schema.lesson).values({
			id: `les-${side}`,
			orgId,
			classId: `cls-${side}`,
			enrollmentId: `enr-${side}`,
			day: 1,
			date: SESSION_DATE,
			time: "19:00",
			dur: 90,
		});
		await db.insert(schema.syllabus).values({
			id: `syl-${side}`,
			orgId,
			name: `Giáo trình lớp ${side.toUpperCase()}`,
			classId: `cls-${side}`,
		});
		await db.insert(schema.syllabusModule).values({
			id: `mod-${side}`,
			orgId,
			syllabusId: `syl-${side}`,
			title: "Học phần 1",
			position: 0,
		});
		await db.insert(schema.syllabusLesson).values({
			id: `sll-${side}`,
			orgId,
			moduleId: `mod-${side}`,
			title: "Bài 1",
			position: 0,
		});

		// `prm-*` thuộc kho chung, `prm-own-*` là đề riêng của giáo viên lớp đó.
		for (const [id, title] of [
			[`prm-${side}`, `Đề chung ${side}`],
			[`prm-own-${side}`, `Đề riêng ${side}`],
			[`prm-library-${side}`, `Đề nghe ${side}`],
		] as const) {
			await db.insert(schema.assignmentPrompt).values({
				id,
				orgId,
				title,
				task: "task2",
				genre: "opinion",
				skill: "writing",
				part: "task2",
				type: "opinion",
				prompt: "Discuss.",
				status: "ready",
				...(id.startsWith("prm-own")
					? { audioKey: buildAssignmentAudioKey(orgId, `audio-${side}`) }
					: {}),
			});
		}
		await db.insert(schema.assignmentTest).values([
			{ id: `tst-${side}`, orgId, title: `Bộ chung ${side}`, skill: "writing" },
			{
				id: `tst-own-${side}`,
				orgId,
				title: `Bộ riêng ${side}`,
				skill: "writing",
			},
		]);
		await db.insert(schema.material).values(
			[`mat-${side}`, `mat-own-${side}`].map((id) => ({
				id,
				orgId,
				title: id,
				kind: "link",
				url: "https://example.com/doc",
				createdBy: ownerOf[side],
			})),
		);
		await db.insert(schema.promptOwner).values(
			(["prompt", "test", "material"] as const).map((kind) => ({
				kind,
				itemId: `${{ prompt: "prm", test: "tst", material: "mat" }[kind]}-own-${side}`,
				orgId,
				ownerUserId: ownerOf[side],
				classId: null,
			})),
		);

		await db.insert(schema.classAssignment).values({
			id: `ca-${side}`,
			orgId,
			classId: `cls-${side}`,
			promptId: `prm-${side}`,
			title: `Bài giao ${side}`,
			due: "2026-12-30",
		});
		await db.insert(schema.classAssignmentTarget).values({
			id: `cat-${side}`,
			orgId,
			assignmentId: `ca-${side}`,
			studentId: `stu-${side}`,
		});
		await db.insert(schema.quizAttempt).values([
			{
				id: `att-${side}`,
				orgId,
				assignmentId: `ca-${side}`,
				studentId: `stu-${side}`,
				mode: "assignment",
				status: "submitted",
				submittedAt: new Date("2026-12-20T03:00:00Z"),
				questionsSnapshot: "[]",
				essay: "<p>Essay</p>",
			},
			{
				id: `att-practice-${side}`,
				orgId,
				testId: `tst-${side}`,
				studentId: `stu-${side}`,
				mode: "practice",
				status: "submitted",
				submittedAt: new Date("2026-12-20T04:00:00Z"),
				questionsSnapshot: "[]",
				essay: "<p>Practice</p>",
			},
		]);
		await db.insert(schema.assignment).values({
			id: `asg-${side}`,
			orgId,
			studentId: `stu-${side}`,
			title: `Bài cũ ${side}`,
		});
		await db.insert(schema.report).values({
			id: `rep-${side}`,
			orgId,
			studentId: `stu-${side}`,
			period: "Tuần 1",
		});

		// `deck-*` gắn lớp, `deck-org-*` thuộc kho chung.
		for (const [id, classId] of [
			[`deck-${side}`, `cls-${side}`],
			[`deck-org-${side}`, null],
		] as const) {
			await db
				.insert(schema.vocabDeck)
				.values({ id, orgId, classId, title: id });
			await db.insert(schema.vocabWord).values({
				id: id.replace("deck", "word"),
				deckId: id,
				word: "apple",
				translation: "táo",
			});
		}
		await db.insert(schema.vocabSuggestion).values({
			id: `sug-${side}`,
			orgId,
			teacherId: ownerOf[side],
			studentId: `stu-${side}`,
			deckId: `deck-org-${side}`,
		});
		await db.insert(schema.teacherNotification).values({
			id: `ntf-${side}`,
			orgId,
			eventType: "assignment_submitted",
			idempotencyKey: `assignment_submitted:att-${side}`,
			title: `Học viên ${side.toUpperCase()} đã nộp bài`,
			body: "Chờ chấm",
			refType: "quiz_attempt",
			refId: `att-${side}`,
			studentId: `stu-${side}`,
		});
		await db.insert(schema.notificationRecord).values({
			id: `rec-${side}`,
			orgId,
			studentId: `stu-${side}`,
			eventType: "invoice_created",
			eventGroup: "tuition",
			idempotencyKey: `invoice:${side}`,
			title: "Học phí",
			body: "Cần đóng 3.456.789đ",
		});
		if (side !== "b") {
			await db.insert(schema.notif).values({
				id: `not-${orgId}`,
				orgId,
				text: "Đã thu 456.789đ học phí",
			});
		}
	}

	await db.insert(schema.classTeacherAssignment).values([
		{ id: "cta-a", orgId: "org-1", classId: "cls-a", userId: "u-ct" },
		{ id: "cta-a2", orgId: "org-1", classId: "cls-a", userId: "u-ct-a2" },
		{ id: "cta-b", orgId: "org-1", classId: "cls-b", userId: "u-ct-b" },
	]);

	function call(
		userKey: string,
		path: string,
		options: { method?: string; body?: unknown } = {},
	) {
		const method =
			options.method ?? (options.body === undefined ? "GET" : "POST");
		const hasBody = method !== "GET" && method !== "HEAD";
		return app.request(path, {
			method,
			headers: {
				"x-test-user": userKey,
				origin: WEB_ORIGIN,
				...(hasBody ? { "content-type": "application/json" } : {}),
			},
			...(hasBody ? { body: JSON.stringify(options.body ?? {}) } : {}),
		});
	}

	async function getJson<T>(userKey: string, path: string): Promise<T> {
		const res = await call(userKey, path);
		if (res.status !== 200) {
			throw new Error(`${path} → ${res.status} ${await res.text()}`);
		}
		return (await res.json()) as T;
	}

	return { app, db, addUser, call, getJson, sentEmails };
}

export type ScopeHarness = Awaited<ReturnType<typeof setupScopeHarness>>;
