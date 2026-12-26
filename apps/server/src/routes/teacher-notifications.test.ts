import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import type { TeacherNotificationInboxResponse } from "@teacher-os/api/contracts";
import {
	buildPlacementSnapshot,
	type PlacementContent,
} from "@teacher-os/api/placement-test-contracts";
import {
	createCloudflareEmailMailer,
	createHybridMailer,
	createResendMailer,
	type Mailer,
	type MailInput,
} from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { drizzle } from "drizzle-orm/libsql";
import { afterEach, describe, expect, test, vi } from "vitest";
import { buildApp, type Db } from "../app";
import {
	buildAssignmentSubmissionNotification,
	emitTeacherSubmissionNotification,
} from "../lib/notifications/teacher-submission-notify";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const LMS_ORIGIN = "http://localhost:8001";
const PROFILE_ORIGIN = "http://localhost:8005";

async function createTestHarness(opts?: {
	mailer?: Mailer;
	brokenMailer?: boolean;
	useBackgroundQueue?: boolean;
}) {
	const client = createClient({ url: "file::memory:" });
	const raw = drizzle(client, { schema });
	await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
	const db = raw as unknown as Db;

	const sentEmails: MailInput[] = [];
	const mailer: Mailer = opts?.mailer ?? {
		async send(input) {
			sentEmails.push(input);
		},
	};
	const pendingTasks: Promise<unknown>[] = [];

	await db.insert(schema.organization).values([
		{ id: "org-1", name: "Cô Mỹ Academy" },
		{ id: "org-2", name: "Other Org" },
	]);

	await db.insert(schema.user).values([
		{
			id: "u-teacher",
			name: "Cô Mỹ",
			email: "teacher@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		},
		{
			id: "u-ct",
			name: "GV Đứng Lớp",
			email: "ct@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		},
		{
			id: "u-ta",
			name: "Trợ Giảng",
			email: "ta@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		},
		{
			id: "u-demoted",
			name: "Cựu GV",
			email: "demoted@msmy.io.vn",
			emailVerified: true,
			role: "student",
		},
		{
			id: "u-other-org",
			name: "GV Khác",
			email: "other@other.io.vn",
			emailVerified: true,
			role: "teacher",
		},
		{
			id: "u-stu-1",
			name: "Nguyễn Minh Anh",
			email: "minhanh@student.test",
			emailVerified: true,
			role: "student",
		},
		{
			id: "u-demo",
			name: "Demo Student",
			email: "demo@student.test",
			emailVerified: true,
			role: "student",
		},
	]);

	await db.insert(schema.membership).values([
		{ id: "m-teacher", orgId: "org-1", userId: "u-teacher", role: "teacher" },
		{ id: "m-ct", orgId: "org-1", userId: "u-ct", role: "class_teacher" },
		{ id: "m-ta", orgId: "org-1", userId: "u-ta", role: "ta" },
		{ id: "m-demoted", orgId: "org-1", userId: "u-demoted", role: "teacher" },
		{
			id: "m-other",
			orgId: "org-2",
			userId: "u-other-org",
			role: "teacher",
		},
	]);

	await db.insert(schema.student).values([
		{
			id: "stu-1",
			orgId: "org-1",
			name: "Nguyễn Minh Anh",
			email: "minhanh@student.test",
			phone: "0909123456",
		},
		{
			id: "demo-student:org-1",
			orgId: "org-1",
			name: "Demo",
			email: "demo@student.test",
			phone: "0900000000",
		},
	]);

	await db.insert(schema.classTable).values({
		id: "cls-1",
		orgId: "org-1",
		name: "IELTS 6.5 Tối",
		level: "Band 6.5",
		type: "ielts",
		skills: '["Writing","Reading"]',
		mode: "Online",
		schedule: '{"days":[2,4],"start":"19:00","end":"20:30"}',
		sessionsDone: 0,
		sessionsTotal: 12,
		status: "active",
		startDate: "2026-01-01",
	});

	await db.insert(schema.classTeacherAssignment).values({
		id: "cta-ct",
		orgId: "org-1",
		classId: "cls-1",
		userId: "u-ct",
	});

	await db.insert(schema.enrollment).values({
		id: "enr-1",
		orgId: "org-1",
		classId: "cls-1",
		studentId: "stu-1",
		status: "active",
	});

	await db.insert(schema.assignmentPrompt).values([
		{
			id: "prm-writing",
			orgId: "org-1",
			task: "task2",
			genre: "opinion",
			skill: "writing",
			part: "Task 2",
			type: "essay",
			title: "Essay Environment",
			prompt: "Discuss environmental protection.",
			questions: "[]",
			optionBank: "[]",
			groups: "[]",
		},
		{
			id: "prm-reading",
			orgId: "org-1",
			task: "passage1",
			genre: "reading",
			skill: "reading",
			part: "Passage 1",
			type: "mcq",
			title: "Reading Climate",
			prompt: "",
			passage: "Climate change passage",
			questions: JSON.stringify([
				{ stem: "Q1", opts: ["A", "B"], answer: "A", alts: "" },
				{ stem: "Q2", opts: ["A", "B"], answer: "B", alts: "" },
			]),
			optionBank: "[]",
			groups: "[]",
		},
		{
			id: "prm-hybrid",
			orgId: "org-1",
			task: "passage1",
			genre: "reading",
			skill: "reading",
			part: "Passage 1",
			type: "mcq",
			title: "Hybrid Reading+Writing",
			prompt: "",
			passage: "Passage",
			questions: JSON.stringify([
				{ stem: "Q1", opts: ["A", "B"], answer: "A", alts: "" },
			]),
			optionBank: "[]",
			groups: "[]",
			writingPart: "Task 1",
			writingType: "essay",
			writingPrompt: "Write 150 words.",
		},
	]);

	await db.insert(schema.assignmentTest).values({
		id: "test-practice",
		orgId: "org-1",
		skill: "reading",
		title: "Practice Test 1",
		status: "ready",
	});

	const samplePlacementContent: PlacementContent = {
		bands: [
			{
				min: 0,
				max: 29,
				cefr: "Pre-A1",
				course: "foundation-core",
				displayCourse: "Foundation",
				advice: "Học nền tảng.",
			},
			{
				min: 30,
				max: 54,
				cefr: "A1",
				course: "comm-1",
				displayCourse: "Comm 1",
				advice: "Level 1.",
			},
			{
				min: 55,
				max: 67,
				cefr: "A2",
				course: "comm-1",
				displayCourse: "Comm 1",
				advice: "A2.",
			},
			{
				min: 68,
				max: 84,
				cefr: "B1",
				course: "comm-2",
				displayCourse: "Comm 2",
				advice: "B1.",
			},
			{
				min: 85,
				max: 100,
				cefr: "B2+",
				course: "ielts",
				displayCourse: "IELTS",
				advice: "IELTS.",
			},
		],
		parts: [
			{ id: "listening", title: "Listening", clips: [] },
			{ id: "vocab-grammar", title: "GV", questions: [] },
			{
				id: "reading",
				title: "Reading",
				passages: [
					{
						id: "ra",
						partLabel: "Part 1",
						kind: "sign",
						instruction: "Choose.",
						title: "POOL",
						body: "POOL CLOSED MONDAY",
						questions: [
							{
								id: "r-a1",
								level: "A1",
								prompt: "",
								options: ["Open", "Closed Monday"],
								answer: 1,
							},
						],
					},
				],
			},
			{
				id: "writing",
				title: "Writing",
				promptTitle: "Email",
				promptBody: "Write.",
				minWords: 10,
				maxWords: 100,
			},
			{ id: "speaking", title: "Speaking", tasks: [] },
		],
	};

	await db.insert(schema.placementTest).values({
		orgId: "org-1",
		draft: JSON.stringify(samplePlacementContent),
		published: JSON.stringify(
			buildPlacementSnapshot(samplePlacementContent, 1),
		),
		revision: 1,
		publishedRevision: 1,
		publishedVersion: 1,
		publishedAt: new Date(),
		updatedAt: new Date(),
	});

	const deps: Parameters<typeof buildApp>[0] = {
		getDb: () => db,
		corsOrigin: [LMS_ORIGIN],
		leadOrgId: "org-1",
		leadOrigins: [PROFILE_ORIGIN],
		appOrigin: `${LMS_ORIGIN}/teacher`,
		studentOrigin: `${LMS_ORIGIN}/student`,
		notificationRetryDelaysMs: [0, 0],
		notificationSendIntervalMs: 0,
		...(opts?.useBackgroundQueue
			? {
					runInBackground: (p) => {
						pendingTasks.push(p);
					},
				}
			: {}),
		authHandler: async () => new Response("unused", { status: 404 }),
		getSessionUser: async (headers) => {
			const tag = headers.get("x-test-user");
			if (tag === "teacher") {
				return {
					userId: "u-teacher",
					userName: "Cô Mỹ",
					email: "teacher@msmy.io.vn",
					emailVerified: true,
					role: "teacher",
				};
			}
			if (tag === "ct") {
				return {
					userId: "u-ct",
					userName: "GV Đứng Lớp",
					email: "ct@msmy.io.vn",
					emailVerified: true,
					role: "teacher",
				};
			}
			if (tag === "ta") {
				return {
					userId: "u-ta",
					userName: "Trợ Giảng",
					email: "ta@msmy.io.vn",
					emailVerified: true,
					role: "teacher",
				};
			}
			if (tag === "other") {
				return {
					userId: "u-other-org",
					userName: "GV Khác",
					email: "other@other.io.vn",
					emailVerified: true,
					role: "teacher",
				};
			}
			if (tag === "student") {
				return {
					userId: "u-stu-1",
					userName: "Nguyễn Minh Anh",
					email: "minhanh@student.test",
					emailVerified: true,
					role: "student",
				};
			}
			if (tag === "demo") {
				return {
					userId: "u-demo",
					userName: "Demo Student",
					email: "demo@student.test",
					emailVerified: true,
					role: "student",
				};
			}
			return null;
		},
	};

	if (opts?.brokenMailer) {
		Object.defineProperty(deps, "mailer", {
			get(): Mailer {
				throw new Error("CLOUDFLARE_EMAIL_FROM is required");
			},
		});
	} else {
		deps.mailer = mailer;
	}

	const app = buildApp(deps);
	return {
		app,
		db,
		sentEmails,
		async flush() {
			await Promise.allSettled(pendingTasks.splice(0));
		},
	};
}

describe("Teacher submission notifications & Cloudflare hybrid delivery", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	test("nộp bài tập lớp Writing & Reading tạo 1 teacher_notification (idempotent) + email không PII tới teacher/class_teacher", async () => {
		const h = await createTestHarness();

		await h.db.insert(schema.classAssignment).values([
			{
				id: "ca-writing",
				orgId: "org-1",
				classId: "cls-1",
				promptId: "prm-writing",
				title: "Writing Homework 1",
				due: "2026-12-30",
			},
			{
				id: "ca-reading",
				orgId: "org-1",
				classId: "cls-1",
				promptId: "prm-reading",
				title: "Reading Homework 1",
				due: "2026-12-30",
			},
		]);
		await h.db.insert(schema.classAssignmentTarget).values([
			{
				id: "cat-w",
				orgId: "org-1",
				assignmentId: "ca-writing",
				studentId: "stu-1",
			},
			{
				id: "cat-r",
				orgId: "org-1",
				assignmentId: "ca-reading",
				studentId: "stu-1",
			},
		]);
		await h.db.insert(schema.quizAttempt).values([
			{
				id: "att-w",
				orgId: "org-1",
				assignmentId: "ca-writing",
				studentId: "stu-1",
				mode: "assignment",
				status: "in_progress",
				questionsSnapshot: "[]",
				answers: "{}",
				essay: "<p>My secret essay content about climate.</p>",
			},
			{
				id: "att-r",
				orgId: "org-1",
				assignmentId: "ca-reading",
				studentId: "stu-1",
				mode: "assignment",
				status: "in_progress",
				questionsSnapshot: JSON.stringify([
					{ stem: "Q1", opts: ["A", "B"], answer: "A", alts: "" },
					{ stem: "Q2", opts: ["A", "B"], answer: "B", alts: "" },
				]),
				answers: JSON.stringify({ "0": "A", "1": "A" }),
			},
		]);

		// Submit Writing twice (double submit → idempotent)
		const r1 = await h.app.request("/api/student/attempts/att-w/submit", {
			method: "POST",
			headers: {
				origin: LMS_ORIGIN,
				"content-type": "application/json",
				"x-test-user": "student",
			},
			body: "{}",
		});
		expect(r1.status).toBe(200);

		const r1Dup = await h.app.request("/api/student/attempts/att-w/submit", {
			method: "POST",
			headers: {
				origin: LMS_ORIGIN,
				"content-type": "application/json",
				"x-test-user": "student",
			},
			body: "{}",
		});
		expect(r1Dup.status).toBe(200);

		// Submit Reading
		const r2 = await h.app.request("/api/student/attempts/att-r/submit", {
			method: "POST",
			headers: {
				origin: LMS_ORIGIN,
				"content-type": "application/json",
				"x-test-user": "student",
			},
			body: "{}",
		});
		expect(r2.status).toBe(200);

		const inboxRes = await h.app.request("/api/teacher-notifications", {
			headers: { "x-test-user": "teacher" },
		});
		expect(inboxRes.status).toBe(200);
		const inbox = (await inboxRes.json()) as TeacherNotificationInboxResponse;
		expect(inbox.unread).toBe(2);
		expect(inbox.items).toHaveLength(2);

		const readingItem = inbox.items.find((i) => i.refId === "att-r");
		const writingItem = inbox.items.find((i) => i.refId === "att-w");
		expect(writingItem).toMatchObject({
			eventType: "assignment_submitted",
			linkPath: "/grading/att-w",
		});
		expect(writingItem?.body).toContain("Chờ chấm");
		expect(readingItem).toMatchObject({
			eventType: "assignment_submitted",
			linkPath: "/grading/att-r",
		});
		expect(readingItem?.body).toContain("1/2");

		// Chỉ teacher + class_teacher nhận email (không gửi ta, demoted student, hoặc other org)
		// 2 submissions * 2 recipients = 4 emails
		expect(h.sentEmails).toHaveLength(4);
		const recipients = new Set(h.sentEmails.map((m) => m.to));
		expect(recipients).toEqual(
			new Set(["teacher@msmy.io.vn", "ct@msmy.io.vn"]),
		);

		// Mỗi email tới các người nhận cùng 1 notification có idempotencyKey riêng
		const writingEmailKeys = h.sentEmails
			.filter((m) => m.text.includes("/grading/att-w"))
			.map((m) => m.idempotencyKey);
		expect(writingEmailKeys).toHaveLength(2);
		expect(new Set(writingEmailKeys).size).toBe(2);

		// Không rò PII (SĐT, email học viên, nội dung bài viết) trong mail
		for (const mail of h.sentEmails) {
			expect(mail.text).not.toContain("0909123456");
			expect(mail.text).not.toContain("minhanh@student.test");
			expect(mail.text).not.toContain("My secret essay content");
			expect(mail.html).not.toContain("My secret essay content");
		}
	});

	test("nộp bài hybrid Reading+Writing hiển thị Chờ chấm và nhánh self-heal db.batch vẫn tạo đúng 1 thông báo", async () => {
		const h = await createTestHarness();

		await h.db.insert(schema.classAssignment).values({
			id: "ca-hybrid",
			orgId: "org-1",
			classId: "cls-1",
			promptId: "prm-hybrid",
			title: "Hybrid Task",
			due: "2026-12-30",
		});
		await h.db.insert(schema.classAssignmentTarget).values({
			id: "cat-h",
			orgId: "org-1",
			assignmentId: "ca-hybrid",
			studentId: "stu-1",
			submittedAt: null,
		});
		// Simulate trạng thái đã flip status='submitted' nhưng target.submittedAt còn null (nhánh self-heal)
		await h.db.insert(schema.quizAttempt).values({
			id: "att-h",
			orgId: "org-1",
			assignmentId: "ca-hybrid",
			studentId: "stu-1",
			mode: "assignment",
			status: "submitted",
			submittedAt: new Date(),
			questionsSnapshot: JSON.stringify([
				{ stem: "Q1", opts: ["A", "B"], answer: "A", alts: "" },
			]),
			answers: JSON.stringify({ "0": "A" }),
			essay: "<p>Task 1 answer</p>",
		});

		const res = await h.app.request("/api/student/attempts/att-h/submit", {
			method: "POST",
			headers: {
				origin: LMS_ORIGIN,
				"content-type": "application/json",
				"x-test-user": "student",
			},
			body: "{}",
		});
		expect(res.status).toBe(200);

		const inboxRes = await h.app.request("/api/teacher-notifications", {
			headers: { "x-test-user": "teacher" },
		});
		const inbox = (await inboxRes.json()) as TeacherNotificationInboxResponse;
		expect(inbox.items).toHaveLength(1);
		expect(inbox.items[0]?.body).toContain("Chờ chấm");
		expect(inbox.items[0]?.linkPath).toBe("/grading/att-h");
	});

	test("nộp bài bộ đề tự học tạo study_pack_submitted; practice và demo-student:* không tạo thông báo", async () => {
		const h = await createTestHarness();

		await h.db.insert(schema.classAssignment).values({
			id: "ca-pack",
			orgId: "org-1",
			classId: "cls-1",
			promptId: "prm-reading",
			classStudyPackId: "csp-1",
			title: "Study Pack Day 1",
			due: "2026-12-30",
		});
		await h.db.insert(schema.classAssignmentTarget).values([
			{
				id: "cat-pack",
				orgId: "org-1",
				assignmentId: "ca-pack",
				studentId: "stu-1",
			},
			{
				id: "cat-demo",
				orgId: "org-1",
				assignmentId: "ca-pack",
				studentId: "demo-student:org-1",
			},
		]);
		await h.db.insert(schema.quizAttempt).values([
			{
				id: "att-pack",
				orgId: "org-1",
				assignmentId: "ca-pack",
				studentId: "stu-1",
				mode: "assignment",
				status: "in_progress",
				questionsSnapshot: JSON.stringify([
					{ stem: "Q1", opts: ["A", "B"], answer: "A", alts: "" },
				]),
				answers: JSON.stringify({ "0": "A" }),
			},
			{
				id: "att-practice",
				orgId: "org-1",
				testId: "test-practice",
				studentId: "stu-1",
				mode: "practice",
				status: "in_progress",
				questionsSnapshot: JSON.stringify([
					{ stem: "Q1", opts: ["A", "B"], answer: "A", alts: "" },
				]),
				answers: JSON.stringify({ "0": "A" }),
			},
			{
				id: "att-demo",
				orgId: "org-1",
				assignmentId: "ca-pack",
				studentId: "demo-student:org-1",
				mode: "assignment",
				status: "in_progress",
				questionsSnapshot: "[]",
				answers: "{}",
			},
		]);

		expect(
			(
				await h.app.request("/api/student/attempts/att-pack/submit", {
					method: "POST",
					headers: {
						origin: LMS_ORIGIN,
						"content-type": "application/json",
						"x-test-user": "student",
					},
					body: "{}",
				})
			).status,
		).toBe(200);

		expect(
			(
				await h.app.request("/api/student/attempts/att-practice/submit", {
					method: "POST",
					headers: {
						origin: LMS_ORIGIN,
						"content-type": "application/json",
						"x-test-user": "student",
					},
					body: "{}",
				})
			).status,
		).toBe(200);

		expect(
			// Demo student bị chặn ở createStudentGuard (403) + lớp service cũng bỏ qua demo-student:*
			(
				await h.app.request("/api/student/attempts/att-demo/submit", {
					method: "POST",
					headers: {
						origin: LMS_ORIGIN,
						"content-type": "application/json",
						"x-test-user": "demo",
					},
					body: "{}",
				})
			).status,
		).toBe(403);

		await emitTeacherSubmissionNotification(
			{
				getDb: () => h.db,
				mailer: {
					async send(m) {
						h.sentEmails.push(m);
					},
				},
			},
			buildAssignmentSubmissionNotification({
				orgId: "org-1",
				attemptId: "att-demo",
				studentId: "demo-student:org-1",
				studentName: "Demo",
				assignmentTitle: "Demo Task",
				className: "IELTS 6.5 Tối",
				isStudyPack: false,
				needsManualGrading: true,
				correctCount: 0,
				totalCount: 0,
			}),
		);

		const inboxRes = await h.app.request("/api/teacher-notifications", {
			headers: { "x-test-user": "teacher" },
		});
		const inbox = (await inboxRes.json()) as TeacherNotificationInboxResponse;
		expect(inbox.items).toHaveLength(1);
		expect(inbox.items[0]).toMatchObject({
			eventType: "study_pack_submitted",
			linkPath: "/grading/att-pack",
			refId: "att-pack",
		});
		expect(inbox.items[0]?.title).toContain("đã nộp bài Self Study Plan");
		expect(h.sentEmails).toHaveLength(2);
	});

	test("student placement & public placement (gộp lead contacted) tạo thông báo đúng link, subject an toàn, và RBAC parity trên GET/read/read-all", async () => {
		const h = await createTestHarness();

		// 1. Logged-in student placement submit
		const stuPlaceRes = await h.app.request(
			"/api/student/placement-test/submissions",
			{
				method: "POST",
				headers: {
					origin: LMS_ORIGIN,
					"content-type": "application/json",
					"x-test-user": "student",
				},
				body: JSON.stringify({
					answers: { listening: {}, vocabGrammar: {}, reading: { "r-a1": 1 } },
					writingText: "My essay text",
					speakingMode: "upload",
					speakingDurationSec: 15,
				}),
			},
		);
		expect(stuPlaceRes.status).toBe(201);

		// 2. Public placement merged vào lead đã ở status "contacted" (tên chứa ký tự điều khiển & link)
		await h.db.insert(schema.lead).values({
			id: "lead-contacted",
			orgId: "org-1",
			name: "Khách Test\r\nhttps://evil.test",
			phone: "0988777666",
			email: "lead@example.com",
			birthDate: "2002-01-01",
			course: "ielts",
			studyMode: "online",
			studyDays: "tue_thu",
			timeSlot: "evening",
			note: "",
			placement: "",
			teacherNote: "",
			source: "profile",
			status: "contacted",
			ipHash: "",
			submitCount: 1,
		});

		const pubPlaceRes = await h.app.request(
			"/public/placement-test/submissions",
			{
				method: "POST",
				headers: {
					origin: PROFILE_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					lead: {
						name: "Khách Test\r\nhttps://evil.test",
						phone: "0988777666",
						email: "lead@example.com",
						birthDate: "2002-01-01",
						note: "secret note",
					},
					answers: { listening: {}, vocabGrammar: {}, reading: { "r-a1": 1 } },
					writingText: "Public essay text",
					speakingMode: "upload",
					speakingDurationSec: 15,
				}),
			},
		);
		expect(pubPlaceRes.status).toBe(201);

		// Teacher (canAccessFinance + canPublishGrade) thấy cả 2
		const teacherInbox = (await (
			await h.app.request("/api/teacher-notifications", {
				headers: { "x-test-user": "teacher" },
			})
		).json()) as TeacherNotificationInboxResponse;
		expect(teacherInbox.unread).toBe(2);
		const stuPlaceItem = teacherInbox.items.find(
			(i) => i.eventType === "student_placement_submitted",
		);
		const pubPlaceItem = teacherInbox.items.find(
			(i) => i.eventType === "public_placement_submitted",
		);
		expect(stuPlaceItem?.linkPath).toBe("/students/stu-1?tab=profile");
		// Lead đang ở status="contacted" → không hardcode /leads?status=new
		expect(pubPlaceItem?.linkPath).toBe("/leads");

		// Email public placement chỉ gửi canAccessFinance (teacher@msmy.io.vn), dùng subject tĩnh an toàn, không PII
		const pubEmails = h.sentEmails.filter((m) =>
			m.subject.includes("Bài kiểm tra đầu vào mới"),
		);
		expect(pubEmails).toHaveLength(1);
		expect(pubEmails[0]?.to).toBe("teacher@msmy.io.vn");
		expect(pubEmails[0]?.subject).toBe("Bài kiểm tra đầu vào mới");
		expect(pubEmails[0]?.text).not.toContain("0988777666");
		expect(pubEmails[0]?.text).not.toContain("lead@example.com");
		expect(pubEmails[0]?.text).not.toContain("Public essay text");
		expect(pubEmails[0]?.text).not.toContain("\r");

		// class_teacher thấy student_placement_submitted nhưng KHÔNG thấy public_placement_submitted
		const ctInbox = (await (
			await h.app.request("/api/teacher-notifications", {
				headers: { "x-test-user": "ct" },
			})
		).json()) as TeacherNotificationInboxResponse;
		expect(ctInbox.unread).toBe(1);
		expect(ctInbox.items.map((i) => i.eventType)).toEqual([
			"student_placement_submitted",
		]);

		// ta KHÔNG thấy cả student_placement_submitted lẫn public_placement_submitted
		const taInbox = (await (
			await h.app.request("/api/teacher-notifications", {
				headers: { "x-test-user": "ta" },
			})
		).json()) as TeacherNotificationInboxResponse;
		expect(taInbox.unread).toBe(0);
		expect(taInbox.items).toEqual([]);

		// ta cố POST /:id/read với ID placement bị trả 404; read-all không đụng placement của owner
		expect(
			(
				await h.app.request(
					`/api/teacher-notifications/${pubPlaceItem?.id}/read`,
					{
						method: "POST",
						headers: {
							origin: LMS_ORIGIN,
							"content-type": "application/json",
							"x-test-user": "ta",
						},
						body: "{}",
					},
				)
			).status,
		).toBe(404);
		expect(
			(
				await h.app.request(
					`/api/teacher-notifications/${stuPlaceItem?.id}/read`,
					{
						method: "POST",
						headers: {
							origin: LMS_ORIGIN,
							"content-type": "application/json",
							"x-test-user": "ta",
						},
						body: "{}",
					},
				)
			).status,
		).toBe(404);

		const taReadAllRes = await h.app.request(
			"/api/teacher-notifications/read-all",
			{
				method: "POST",
				headers: {
					origin: LMS_ORIGIN,
					"content-type": "application/json",
					"x-test-user": "ta",
				},
				body: "{}",
			},
		);
		expect(taReadAllRes.status).toBe(200);
		expect(await taReadAllRes.json()).toEqual({ ok: true, updated: 0 });

		// Cross-org bị 404
		expect(
			(
				await h.app.request(
					`/api/teacher-notifications/${stuPlaceItem?.id}/read`,
					{
						method: "POST",
						headers: {
							origin: LMS_ORIGIN,
							"content-type": "application/json",
							"x-test-user": "other",
						},
						body: "{}",
					},
				)
			).status,
		).toBe(404);

		// Teacher đánh dấu đọc hết → unread về 0
		const teacherReadAll = await h.app.request(
			"/api/teacher-notifications/read-all",
			{
				method: "POST",
				headers: {
					origin: LMS_ORIGIN,
					"content-type": "application/json",
					"x-test-user": "teacher",
				},
				body: "{}",
			},
		);
		expect(await teacherReadAll.json()).toEqual({ ok: true, updated: 2 });

		const teacherInboxAfter = (await (
			await h.app.request("/api/teacher-notifications", {
				headers: { "x-test-user": "teacher" },
			})
		).json()) as TeacherNotificationInboxResponse;
		expect(teacherInboxAfter.unread).toBe(0);
	});

	test("unread count chính xác khi có > 50 dòng chưa đọc và lỗi lazy mailer không làm hỏng HTTP submit", async () => {
		const h = await createTestHarness({ brokenMailer: true });

		const rows = Array.from({ length: 55 }, (_, i) => ({
			id: `tn-bulk-${i}`,
			orgId: "org-1",
			eventType: "assignment_submitted" as const,
			idempotencyKey: `bulk:${i}`,
			title: `Bài ${i}`,
			body: `Học viên nộp bài ${i}`,
			linkPath: `/grading/att-${i}`,
			refType: "quiz_attempt",
			refId: `att-${i}`,
			studentId: "stu-1",
			dot: "accent" as const,
		}));
		for (let i = 0; i < rows.length; i += 4) {
			await h.db
				.insert(schema.teacherNotification)
				.values(rows.slice(i, i + 4));
		}

		const inbox = (await (
			await h.app.request("/api/teacher-notifications", {
				headers: { "x-test-user": "teacher" },
			})
		).json()) as TeacherNotificationInboxResponse;
		expect(inbox.items).toHaveLength(50);
		expect(inbox.unread).toBe(55);

		// Broken lazy mailer không làm fail submit
		await h.db.insert(schema.classAssignment).values({
			id: "ca-broken",
			orgId: "org-1",
			classId: "cls-1",
			promptId: "prm-writing",
			title: "Broken Mailer Task",
			due: "2026-12-30",
		});
		await h.db.insert(schema.classAssignmentTarget).values({
			id: "cat-broken",
			orgId: "org-1",
			assignmentId: "ca-broken",
			studentId: "stu-1",
		});
		await h.db.insert(schema.quizAttempt).values({
			id: "att-broken",
			orgId: "org-1",
			assignmentId: "ca-broken",
			studentId: "stu-1",
			mode: "assignment",
			status: "in_progress",
			questionsSnapshot: "[]",
			answers: "{}",
			essay: "<p>Essay</p>",
		});

		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const res = await h.app.request("/api/student/attempts/att-broken/submit", {
			method: "POST",
			headers: {
				origin: LMS_ORIGIN,
				"content-type": "application/json",
				"x-test-user": "student",
			},
			body: "{}",
		});
		expect(res.status).toBe(200);
		errSpy.mockRestore();
	});

	test("hybrid mailer end-to-end: email giáo viên (verified) đi qua Cloudflare binding, email học viên đi qua Resend", async () => {
		const cfSent: unknown[] = [];
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			text: async () => JSON.stringify({ id: "re-stu-1" }),
		});
		vi.stubGlobal("fetch", fetchMock);

		const hybrid = createHybridMailer({
			primary: createResendMailer({
				apiKey: "re_test_key",
				from: "noreply@msmy.io.vn",
			}),
			cloudflare: createCloudflareEmailMailer({
				binding: {
					async send(msg) {
						cfSent.push(msg);
					},
				},
				from: '"Cô Mỹ" <notify@msmy.io.vn>',
				verifiedAddresses: ["teacher@msmy.io.vn", "ct@msmy.io.vn"],
			}),
			verifiedAddresses: ["teacher@msmy.io.vn", "ct@msmy.io.vn"],
			fallbackOnCloudflareError: true,
		});

		const h = await createTestHarness({ mailer: hybrid });
		await h.db.insert(schema.classAssignment).values({
			id: "ca-hyb",
			orgId: "org-1",
			classId: "cls-1",
			promptId: "prm-writing",
			title: "Hybrid Mail Task",
			due: "2026-12-30",
		});
		await h.db.insert(schema.classAssignmentTarget).values({
			id: "cat-hyb",
			orgId: "org-1",
			assignmentId: "ca-hyb",
			studentId: "stu-1",
		});
		await h.db.insert(schema.quizAttempt).values({
			id: "att-hyb",
			orgId: "org-1",
			assignmentId: "ca-hyb",
			studentId: "stu-1",
			mode: "assignment",
			status: "in_progress",
			questionsSnapshot: "[]",
			answers: "{}",
			essay: "<p>Essay</p>",
		});

		const submitRes = await h.app.request(
			"/api/student/attempts/att-hyb/submit",
			{
				method: "POST",
				headers: {
					origin: LMS_ORIGIN,
					"content-type": "application/json",
					"x-test-user": "student",
				},
				body: "{}",
			},
		);
		expect(submitRes.status).toBe(200);
		expect(cfSent).toHaveLength(2);
		expect(fetchMock).not.toHaveBeenCalled();

		// Email cho học viên (unverified) đi qua Resend
		await hybrid.send({
			to: "minhanh@student.test",
			subject: "Kết quả chấm",
			html: "<p>6.5</p>",
			text: "6.5",
		});
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(cfSent).toHaveLength(2);
	});

	test("public placement tạo lead mới trỏ /leads?status=new; loại bỏ user.role=admin và chịu được lỗi gửi một phần", async () => {
		const deliveredTo: string[] = [];
		const partialMailer: Mailer = {
			async send(input) {
				if (input.to === "teacher@msmy.io.vn") {
					throw new Error("mailbox full");
				}
				deliveredTo.push(input.to);
			},
		};
		const h = await createTestHarness({ mailer: partialMailer });

		await h.db.insert(schema.user).values({
			id: "u-admin-sys",
			name: "System Admin",
			email: "sysadmin@msmy.io.vn",
			emailVerified: true,
			role: "admin",
		});
		await h.db.insert(schema.membership).values({
			id: "m-admin-sys",
			orgId: "org-1",
			userId: "u-admin-sys",
			role: "teacher",
		});

		const pubNewRes = await h.app.request(
			"/public/placement-test/submissions",
			{
				method: "POST",
				headers: {
					origin: PROFILE_ORIGIN,
					"content-type": "application/json",
				},
				body: JSON.stringify({
					lead: {
						name: "Khách Mới",
						phone: "0912345678",
						email: "newguest@example.com",
					},
					answers: {
						listening: {},
						vocabGrammar: {},
						reading: { "r-a1": 1 },
					},
					writingText: "Fresh lead essay",
					speakingMode: "upload",
					speakingDurationSec: 15,
				}),
			},
		);
		expect(pubNewRes.status).toBe(201);

		const inbox = (await (
			await h.app.request("/api/teacher-notifications", {
				headers: { "x-test-user": "teacher" },
			})
		).json()) as TeacherNotificationInboxResponse;
		const freshItem = inbox.items.find(
			(i) => i.eventType === "public_placement_submitted",
		);
		expect(freshItem?.linkPath).toBe("/leads?status=new");

		// Gửi bài tập lớp: teacher@msmy.io.vn lỗi, sysadmin (user.role=admin) bị loại, ct@msmy.io.vn vẫn nhận được
		await h.db.insert(schema.classAssignment).values({
			id: "ca-part",
			orgId: "org-1",
			classId: "cls-1",
			promptId: "prm-writing",
			title: "Partial Fail Task",
			due: "2026-12-30",
		});
		await h.db.insert(schema.classAssignmentTarget).values({
			id: "cat-part",
			orgId: "org-1",
			assignmentId: "ca-part",
			studentId: "stu-1",
		});
		await h.db.insert(schema.quizAttempt).values({
			id: "att-part",
			orgId: "org-1",
			assignmentId: "ca-part",
			studentId: "stu-1",
			mode: "assignment",
			status: "in_progress",
			questionsSnapshot: "[]",
			answers: "{}",
			essay: "<p>Partial test</p>",
		});

		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const subRes = await h.app.request(
			"/api/student/attempts/att-part/submit",
			{
				method: "POST",
				headers: {
					origin: LMS_ORIGIN,
					"content-type": "application/json",
					"x-test-user": "student",
				},
				body: "{}",
			},
		);
		expect(subRes.status).toBe(200);
		expect(deliveredTo).toEqual(["ct@msmy.io.vn"]);
		expect(deliveredTo).not.toContain("sysadmin@msmy.io.vn");
		errSpy.mockRestore();
	});

	test("trả về 401 thay vì 500 khi chưa đăng nhập trên cả 3 endpoint /api/teacher-notifications/*", async () => {
		const h = await createTestHarness();

		const getRes = await h.app.request("/api/teacher-notifications");
		expect(getRes.status).toBe(401);

		const readAllRes = await h.app.request(
			"/api/teacher-notifications/read-all",
			{
				method: "POST",
				headers: {
					origin: LMS_ORIGIN,
					"content-type": "application/json",
				},
				body: "{}",
			},
		);
		expect(readAllRes.status).toBe(401);

		const readOneRes = await h.app.request(
			"/api/teacher-notifications/tn-1/read",
			{
				method: "POST",
				headers: {
					origin: LMS_ORIGIN,
					"content-type": "application/json",
				},
				body: "{}",
			},
		);
		expect(readOneRes.status).toBe(401);
	});
});
