import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	STUDENT_ERROR_CODES,
	type StudentAssignment,
	type StudentClass,
	type StudentClassDetail,
	type StudentMe,
	type StudentOverview,
	type StudentScheduleResponse,
	type StudentSessionDetailResponse,
} from "@teacher-os/api/contracts";
import { addDaysISO, vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { createLogMailer } from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { count, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { buildApp, type Db, type ServerApp } from "./app";
import { loadNextSession } from "./routes/student-class";
import type { SessionUser } from "./session";
import * as studentProvisioning from "./student-provisioning";

const CORS_ORIGINS = ["http://localhost:8001", "http://localhost:8003"];
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);

describe("student portal server bridge & api (/api/student/*)", () => {
	let app: ServerApp;
	let libsql: Db;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
		libsql = db as unknown as Db;

		// Seed test data
		// 1. Organizations
		await libsql.insert(schema.organization).values([
			{ id: "org-1", name: "Academy 1" },
			{ id: "org-2", name: "Academy 2" },
		]);

		// Seed teacher user & membership for kernel POST test
		await libsql.insert(schema.user).values({
			id: "u-teacher",
			name: "Teacher One",
			email: "teacher@test.local",
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date(),
		});
		await libsql.insert(schema.membership).values({
			id: "mem-teacher",
			orgId: "org-1",
			userId: "u-teacher",
			role: "teacher",
		});

		// 2. Students
		await libsql.insert(schema.student).values([
			{
				id: "student-1",
				orgId: "org-1",
				name: "Minh Tran",
				email: "minh@gmail.com",
				phone: "0901234567",
			},
			{
				id: "student-amb-1",
				orgId: "org-1",
				name: "Trung A",
				email: "trung@test.local",
				phone: "0901111111",
			},
			{
				id: "student-amb-2",
				orgId: "org-2",
				name: "Trung B",
				email: "",
				phone: "0902222222",
			},
		]);

		// 3. Classes
		await libsql.insert(schema.classTable).values([
			{
				id: "class-1",
				orgId: "org-1",
				name: "IELTS Foundation",
				level: "IELTS 5.0–6.0",
				mode: "Online",
				schedule: "T2 & T5 18:30–20:00",
				sessionsDone: 10,
				sessionsTotal: 20,
				status: "active",
			},
			{
				id: "class-2",
				orgId: "org-2",
				name: "IELTS Advanced",
				level: "IELTS 7.0+",
				mode: "Offline",
				schedule: "T3 & T6 19:00–21:00",
				sessionsDone: 5,
				sessionsTotal: 15,
				status: "active",
			},
		]);

		// 4. Enrollments
		await libsql.insert(schema.enrollment).values([
			{
				id: "enr-1",
				orgId: "org-1",
				classId: "class-1",
				studentId: "student-1",
			},
			{
				id: "enr-2",
				orgId: "org-2",
				classId: "class-2",
				studentId: "student-amb-2",
			},
		]);

		// 5. Lessons (one upcoming session for class-1)
		await libsql.insert(schema.lesson).values([
			{
				id: "les-1",
				orgId: "org-1",
				classId: "class-1",
				enrollmentId: "enr-1",
				day: 1,
				time: "18:30",
				dur: 90,
				date: "2099-01-01",
				topic: "Writing Task 2",
			},
		]);

		// 6. Assignment prompt + Class Assignment + Target for student-1
		await libsql.insert(schema.assignmentPrompt).values({
			id: "prompt-1",
			orgId: "org-1",
			task: "task2",
			genre: "opinion",
			prompt: "Some prompt",
			title: "Prompt Essay",
		});

		await libsql.insert(schema.classAssignment).values({
			id: "ca-1",
			orgId: "org-1",
			classId: "class-1",
			promptId: "prompt-1",
			title: "Writing Task 2 – Opinion Essay",
			due: "2099-01-10",
		});

		await libsql.insert(schema.classAssignmentTarget).values({
			id: "cat-1",
			orgId: "org-1",
			assignmentId: "ca-1",
			studentId: "student-1",
			submittedAt: null,
		});

		// 7. Grading assignment for student-1
		await libsql.insert(schema.assignment).values({
			id: "asg-1",
			orgId: "org-1",
			studentId: "student-1",
			title: "Vocabulary Practice",
			due: "",
			scores: { task: 6.5, coherence: 6.0, lexical: 6.5, grammar: 6.0 },
		});

		app = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: CORS_ORIGINS,
			getSessionUser: async (headers: Headers): Promise<SessionUser | null> => {
				const userKey = headers.get("x-test-user");
				if (!userKey || userKey === "none") return null;

				if (userKey === "google-verified") {
					return {
						userId: "u-1",
						userName: "Minh Tran",
						email: "minh@gmail.com",
						emailVerified: true,
						role: "student",
					};
				}
				if (userKey === "mixed-case") {
					return {
						userId: "u-mc",
						userName: "Minh Mixed",
						email: "Minh@Gmail.com",
						emailVerified: true,
						role: "student",
					};
				}
				if (userKey === "unverified") {
					return {
						userId: "u-unv",
						userName: "Minh Unverified",
						email: "minh@gmail.com",
						emailVerified: false,
						role: "student",
					};
				}
				if (userKey === "ambiguous") {
					return {
						userId: "u-amb",
						userName: "Trung",
						email: "trung@test.local",
						emailVerified: true,
						role: "student",
					};
				}
				if (userKey === "provisioning-user") {
					return {
						userId: "u-prov",
						userName: "New Portal Student",
						email: "newportal@test.local",
						emailVerified: true,
						role: "student",
					};
				}
				if (userKey === "unverified-unlinked") {
					return {
						userId: "u-unv-unl",
						userName: "Unlinked Unverified",
						email: "unv-unl@test.local",
						emailVerified: false,
						role: "student",
					};
				}
				if (userKey === "failing-provision") {
					return {
						userId: "u-fail",
						userName: "Failing User",
						email: "failing@test.local",
						emailVerified: true,
						role: "student",
					};
				}
				if (userKey === "fresh-student") {
					return {
						userId: "u-fresh",
						userName: "Fresh Student",
						email: "fresh@test.local",
						emailVerified: true,
						role: "student",
					};
				}
				if (userKey === "org2-student") {
					return {
						userId: "u-org2",
						userName: "Org Two Student",
						email: "org2@test.local",
						emailVerified: true,
						role: "student",
					};
				}
				if (userKey === "teacher") {
					return {
						userId: "u-teacher",
						userName: "Teacher One",
						email: "teacher@test.local",
						emailVerified: true,
						role: "teacher",
					};
				}
				if (userKey === "manual-verified") {
					return {
						userId: "u-manual-ver",
						userName: "Minh Manual",
						email: "manual-minh@test.local",
						emailVerified: true,
						role: "student",
					};
				}
				if (userKey === "manual-unverified") {
					return {
						userId: "u-manual-unv",
						userName: "Minh Manual Unverified",
						email: "manual-minh@test.local",
						emailVerified: false,
						role: "student",
					};
				}
				return null;
			},
			authHandler: () => new Response("auth OK"),
			mailer: createLogMailer(),
		});
	});

	// (a) Google-like user verified + email matches 1 row -> /me 200, /overview returns classes/assignments
	test("(a) verified user matching 1 student row gets /me 200 and /overview", async () => {
		const meRes = await app.request("/api/student/me", {
			headers: { "x-test-user": "google-verified" },
		});
		const text = await meRes.text();
		if (meRes.status !== 200) console.error("meRes error:", meRes.status, text);
		expect(meRes.status).toBe(200);
		const me = JSON.parse(text) as StudentMe;
		expect(me).toEqual({
			user: { name: "Minh Tran", email: "minh@gmail.com" },
			student: {
				id: "student-1",
				name: "Minh Tran",
				email: "minh@gmail.com",
				orgId: "org-1",
				examInterest: null,
				currentLevel: null,
				targetScore: null,
				entryScore: null,
				learningGoals: null,
				learningGoalsNote: null,
				dailyStudyHours: null,
				onboardingCompletedAt: null,
			},
		});

		const overviewRes = await app.request("/api/student/overview", {
			headers: { "x-test-user": "google-verified" },
		});
		expect(overviewRes.status).toBe(200);
		const overview = (await overviewRes.json()) as StudentOverview;
		expect(overview.classes[0]?.id).toBe("class-1");
		expect(overview.classes[0]?.nextSession).toEqual({
			date: "2099-01-01",
			time: "18:30",
			dur: 90,
			topic: "Writing Task 2",
		});
		expect(overview.assignments).toHaveLength(2);
		const classAsg = overview.assignments.find(
			(a: StudentAssignment) => a.source === "class_assignment",
		);
		expect(classAsg).toBeDefined();
		expect(classAsg?.className).toBe("IELTS Foundation");
		expect(classAsg?.due).toBe("2099-01-10");
		const gradingAsg = overview.assignments.find(
			(a: StudentAssignment) => a.source === "grading",
		);
		expect(gradingAsg).toBeDefined();
		expect(gradingAsg?.scores).toEqual({
			task: 6.5,
			coherence: 6,
			lexical: 6.5,
			grammar: 6,
		});
	});

	// (b) Google-session verified + 0 row -> provisions student into earliest org and returns 200
	test("(b) verified session with 0 student rows provisions student into earliest org and returns 200", async () => {
		const res = await app.request("/api/student/me", {
			headers: { "x-test-user": "provisioning-user" },
		});
		expect(res.status).toBe(200);
		const me = (await res.json()) as StudentMe;
		expect(me.student).toMatchObject({
			name: "New Portal Student",
			email: "newportal@test.local",
			orgId: "org-1",
		});

		const [dbStudent] = await libsql
			.select()
			.from(schema.student)
			.where(eq(schema.student.email, "newportal@test.local"));
		expect(dbStudent).toBeDefined();
		expect(dbStudent?.name).toBe("New Portal Student");
		expect(dbStudent?.phone).toBe("");
		expect(dbStudent?.parentName).toBe("");
	});

	test("unverified user with 0 rows does not provision student and returns 403", async () => {
		const [beforeCount] = await libsql
			.select({ count: count() })
			.from(schema.student);

		const res = await app.request("/api/student/me", {
			headers: { "x-test-user": "unverified-unlinked" },
		});
		expect(res.status).toBe(403);
		const body = (await res.json()) as { error?: string; code?: string };
		expect(body.error).toBe(STUDENT_ERROR_CODES.EMAIL_UNVERIFIED);
		expect(body.code).toBe(STUDENT_ERROR_CODES.EMAIL_UNVERIFIED);

		const [afterCount] = await libsql
			.select({ count: count() })
			.from(schema.student);
		expect(afterCount?.count).toBe(beforeCount?.count);
	});

	test("provisioning failure falls back cleanly to 403 NOT_LINKED without 500", async () => {
		const spy = vi
			.spyOn(studentProvisioning, "provisionStudentForUser")
			.mockRejectedValueOnce(new Error("Simulated transient error"));

		const res = await app.request("/api/student/me", {
			headers: { "x-test-user": "failing-provision" },
		});
		expect(res.status).toBe(403);
		const body = (await res.json()) as { error?: string };
		expect(body.error).toBe(STUDENT_ERROR_CODES.NOT_LINKED);

		spy.mockRestore();
	});

	// (c) 2 rows matching email across orgs -> resolves cleanly with multi-org bridge
	test("(c) multi-org student resolves cleanly via header x-student-org-id or fallback", async () => {
		await libsql
			.update(schema.student)
			.set({ email: "trung@test.local" })
			.where(eq(schema.student.id, "student-amb-2"));

		try {
			// Without header: fallback to most recent (tie-broken by asc(student.id) -> org-1)
			const res = await app.request("/api/student/me", {
				headers: { "x-test-user": "ambiguous" },
			});
			expect(res.status).toBe(200);
			const body = (await res.json()) as { student: { orgId: string } };
			expect(body.student.orgId).toBe("org-1");

			// GET /orgs default isCurrent matches createStudentGuard tie-breaker (#675)
			const orgsDefault = await app.request("/api/student/orgs", {
				headers: { "x-test-user": "ambiguous" },
			});
			expect(orgsDefault.status).toBe(200);
			const orgsDefaultBody = (await orgsDefault.json()) as Array<{
				id: string;
				isCurrent: boolean;
			}>;
			expect(orgsDefaultBody.find((o) => o.isCurrent)?.id).toBe(
				body.student.orgId,
			);

			// GET /orgs trims padded x-student-org-id header
			const orgsPadded = await app.request("/api/student/orgs", {
				headers: {
					"x-test-user": "ambiguous",
					"x-student-org-id": "  org-2  ",
				},
			});
			expect(orgsPadded.status).toBe(200);
			const orgsPaddedBody = (await orgsPadded.json()) as Array<{
				id: string;
				isCurrent: boolean;
			}>;
			expect(orgsPaddedBody.find((o) => o.isCurrent)?.id).toBe("org-2");

			// With header: resolves specifically to requested org-1
			const resOrg1 = await app.request("/api/student/me", {
				headers: {
					"x-test-user": "ambiguous",
					"x-student-org-id": "org-1",
				},
			});
			expect(resOrg1.status).toBe(200);
			const body1 = (await resOrg1.json()) as { student: { orgId: string } };
			expect(body1.student.orgId).toBe("org-1");

			// Whitespace-only header is treated as absent -> falls back to default org
			const resBlank = await app.request("/api/student/me", {
				headers: {
					"x-test-user": "ambiguous",
					"x-student-org-id": "   ",
				},
			});
			expect(resBlank.status).toBe(200);
			const blankBody = (await resBlank.json()) as {
				student: { orgId: string };
			};
			expect(blankBody.student.orgId).toBe("org-1");

			// Mismatched header fails closed with 403 STUDENT_ORG_MISMATCH (#675)
			const resForeignHeader = await app.request("/api/student/me", {
				headers: {
					"x-test-user": "ambiguous",
					"x-student-org-id": "org-not-mine",
				},
			});
			expect(resForeignHeader.status).toBe(403);
			const foreignHeaderBody = (await resForeignHeader.json()) as {
				error?: string;
				code?: string;
			};
			expect(foreignHeaderBody.code).toBe(STUDENT_ERROR_CODES.ORG_MISMATCH);
			expect(foreignHeaderBody.error).toBe(STUDENT_ERROR_CODES.ORG_MISMATCH);
		} finally {
			await libsql
				.update(schema.student)
				.set({ email: "" })
				.where(eq(schema.student.id, "student-amb-2"));
		}
	});

	test("multi-org student can pick the org via ?org= when headers cannot be sent", async () => {
		await libsql
			.update(schema.student)
			.set({ email: "trung@test.local" })
			.where(eq(schema.student.id, "student-amb-2"));

		try {
			for (const orgId of ["org-1", "org-2"]) {
				const res = await app.request(`/api/student/me?org=${orgId}`, {
					headers: { "x-test-user": "ambiguous" },
				});
				expect(res.status).toBe(200);
				const body = (await res.json()) as { student: { orgId: string } };
				expect(body.student.orgId).toBe(orgId);
			}

			// HEAD also supports ?org= and fails closed on mismatch (#675).
			const headValid = await app.request("/api/student/me?org=org-2", {
				method: "HEAD",
				headers: { "x-test-user": "ambiguous" },
			});
			expect(headValid.status).toBe(200);
			const headForeign = await app.request(
				"/api/student/me?org=org-not-mine",
				{
					method: "HEAD",
					headers: { "x-test-user": "ambiguous" },
				},
			);
			expect(headForeign.status).toBe(403);

			// An org the session has no student record in fails closed with 403 STUDENT_ORG_MISMATCH.
			const foreign = await app.request("/api/student/me?org=org-not-mine", {
				headers: { "x-test-user": "ambiguous" },
			});
			expect(foreign.status).toBe(403);
			const foreignBody = (await foreign.json()) as {
				error?: string;
				code?: string;
			};
			expect(foreignBody.code).toBe(STUDENT_ERROR_CODES.ORG_MISMATCH);

			// Whitespace-only header does not swallow a valid ?org= query fallback.
			const blankHeaderWithQuery = await app.request(
				"/api/student/me?org=org-2",
				{
					headers: {
						"x-test-user": "ambiguous",
						"x-student-org-id": "   ",
					},
				},
			);
			expect(blankHeaderWithQuery.status).toBe(200);
			const blankHeaderBody = (await blankHeaderWithQuery.json()) as {
				student: { orgId: string };
			};
			expect(blankHeaderBody.student.orgId).toBe("org-2");

			// Header wins over the query fallback, and mismatched header never falls back to ?org=.
			const both = await app.request("/api/student/me?org=org-2", {
				headers: { "x-test-user": "ambiguous", "x-student-org-id": "org-1" },
			});
			const bothBody = (await both.json()) as { student: { orgId: string } };
			expect(bothBody.student.orgId).toBe("org-1");

			const mismatchHeaderValidQuery = await app.request(
				"/api/student/me?org=org-1",
				{
					headers: {
						"x-test-user": "ambiguous",
						"x-student-org-id": "org-not-mine",
					},
				},
			);
			expect(mismatchHeaderValidQuery.status).toBe(403);

			// Write methods completely ignore ?org= (even when ?org= names a valid secondary org),
			// while still rejecting a mismatched x-student-org-id header (#675).
			const validOnboardingPayload = {
				examInterest: "ielts",
				currentLevel: "intermediate",
				targetScore: "6.5",
				learningGoals: ["study-abroad"],
				dailyStudyHours: "1-2",
			};
			const postSecondaryQuery = await app.request(
				"/api/student/onboarding?org=org-2",
				{
					method: "POST",
					headers: {
						"x-test-user": "ambiguous",
						Origin: "http://localhost:8003",
						"Content-Type": "application/json",
					},
					body: JSON.stringify(validOnboardingPayload),
				},
			);
			expect(postSecondaryQuery.status).toBe(200);
			const postSecondaryBody = (await postSecondaryQuery.json()) as {
				student: { orgId: string };
			};
			expect(postSecondaryBody.student.orgId).toBe("org-1");

			const postForeignQuery = await app.request(
				"/api/student/onboarding?org=org-not-mine",
				{
					method: "POST",
					headers: {
						"x-test-user": "ambiguous",
						Origin: "http://localhost:8003",
						"Content-Type": "application/json",
					},
					body: JSON.stringify(validOnboardingPayload),
				},
			);
			expect(postForeignQuery.status).toBe(200);
			const postForeignBody = (await postForeignQuery.json()) as {
				student: { orgId: string };
			};
			expect(postForeignBody.student.orgId).toBe("org-1");

			const postForeignHeader = await app.request("/api/student/onboarding", {
				method: "POST",
				headers: {
					"x-test-user": "ambiguous",
					"x-student-org-id": "org-not-mine",
					Origin: "http://localhost:8003",
					"Content-Type": "application/json",
				},
				body: JSON.stringify(validOnboardingPayload),
			});
			expect(postForeignHeader.status).toBe(403);
			const postForeignHeaderBody = (await postForeignHeader.json()) as {
				code?: string;
			};
			expect(postForeignHeaderBody.code).toBe(STUDENT_ERROR_CODES.ORG_MISMATCH);
		} finally {
			await libsql
				.update(schema.student)
				.set({
					onboardingCompletedAt: null,
					examInterest: null,
					currentLevel: null,
					targetScore: null,
					learningGoals: null,
					dailyStudyHours: null,
				})
				.where(eq(schema.student.id, "student-amb-1"));
			await libsql
				.update(schema.student)
				.set({
					email: "",
					onboardingCompletedAt: null,
					examInterest: null,
					currentLevel: null,
					targetScore: null,
					learningGoals: null,
					dailyStudyHours: null,
				})
				.where(eq(schema.student.id, "student-amb-2"));
		}
	});

	// (d) email matches but emailVerified = false -> 403 STUDENT_EMAIL_UNVERIFIED
	test("(d) unverified email returns 403 STUDENT_EMAIL_UNVERIFIED", async () => {
		const res = await app.request("/api/student/me", {
			headers: { "x-test-user": "unverified" },
		});
		expect(res.status).toBe(403);
		const body = (await res.json()) as { error?: string };
		expect(body.error).toBe(STUDENT_ERROR_CODES.EMAIL_UNVERIFIED);
	});

	// (e) mixed-case "Minh@Gmail.com" vs "minh@gmail.com" matches
	test("(e) mixed-case email comparison matches correctly", async () => {
		const res = await app.request("/api/student/me", {
			headers: { "x-test-user": "mixed-case" },
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as { student: { id: string } };
		expect(body.student.id).toBe("student-1");
	});

	// (f) student in org 1 does not see classes from org 2
	test("(f) student only sees classes in their own org", async () => {
		const res = await app.request("/api/student/overview", {
			headers: { "x-test-user": "google-verified" },
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as { classes: StudentClass[] };
		const classIds = body.classes.map((c: StudentClass) => c.id);
		expect(classIds).toContain("class-1");
		expect(classIds).not.toContain("class-2");
	});

	// (g) 401 when no session
	test("(g) unauthenticated request returns 401", async () => {
		const res = await app.request("/api/student/me", {
			headers: { "x-test-user": "none" },
		});
		expect(res.status).toBe(401);
	});

	// (h) CORS preflight for student origin is allowed, unknown origin is rejected
	test("(h) CORS preflight allows student origin and rejects unknown origin", async () => {
		const studentPreflight = await app.request("/api/student/me", {
			method: "OPTIONS",
			headers: {
				Origin: "http://localhost:8003",
				"Access-Control-Request-Method": "GET",
				"Access-Control-Request-Headers": "x-student-org-id",
			},
		});
		expect(studentPreflight.headers.get("access-control-allow-origin")).toBe(
			"http://localhost:8003",
		);
		expect(
			studentPreflight.headers.get("access-control-allow-headers"),
		).toContain("x-student-org-id");

		const unknownPreflight = await app.request("/api/student/me", {
			method: "OPTIONS",
			headers: {
				Origin: "http://localhost:9999",
				"Access-Control-Request-Method": "GET",
			},
		});
		expect(
			unknownPreflight.headers.get("access-control-allow-origin"),
		).not.toBe("http://localhost:9999");
	});

	// (i) kernel POST from origin 2 (web app) succeeds CSRF check with corsOrigins array
	test("(i) kernel POST from web app origin succeeds CSRF check while unknown origin fails", async () => {
		// Bootstrap org for teacher first
		await app.request("/api/readyz", {
			headers: { "x-test-user": "teacher" },
		});

		const allowedPost = await app.request("/api/classes", {
			method: "POST",
			headers: {
				Origin: "http://localhost:8001",
				"Content-Type": "application/json",
				"x-test-user": "teacher",
			},
			body: JSON.stringify({
				name: "New Class From Web",
				schedule: {
					days: [0, 2],
					start: "18:00",
					end: "19:30",
				},
			}),
		});
		// status should not be 403 CSRF rejected
		expect(allowedPost.status).not.toBe(403);

		const forbiddenPost = await app.request("/api/classes", {
			method: "POST",
			headers: {
				Origin: "http://localhost:9999",
				"Content-Type": "application/json",
				"x-test-user": "teacher",
			},
			body: JSON.stringify({
				name: "Malicious Post",
			}),
		});
		expect(forbiddenPost.status).toBe(403);
		const err = (await forbiddenPost.json()) as { error?: string };
		expect(err.error).toBe("origin not allowed");
	});

	// (j) request to /api/student/* with fresh user does NOT create organization or membership
	test("(j) request to /api/student/* skips bootstrap provisioning", async () => {
		const [orgsBefore] = await libsql
			.select({ count: count() })
			.from(schema.organization);
		const [membershipsBefore] = await libsql
			.select({ count: count() })
			.from(schema.membership);

		await app.request("/api/student/me", {
			headers: { "x-test-user": "fresh-student" },
		});

		const [orgsAfter] = await libsql
			.select({ count: count() })
			.from(schema.organization);
		const [membershipsAfter] = await libsql
			.select({ count: count() })
			.from(schema.membership);

		expect(orgsAfter?.count).toBe(orgsBefore?.count);
		expect(membershipsAfter?.count).toBe(membershipsBefore?.count);
	});

	// (k) overview formats structured JSON schedule into human-readable text
	test("(k) overview formats structured JSON schedule into human-readable text", async () => {
		await libsql.insert(schema.classTable).values({
			id: "class-json",
			orgId: "org-1",
			name: "[TEST] Foundation 2",
			level: "Band 5.5",
			mode: "Online",
			schedule: JSON.stringify({
				days: [0, 2, 4],
				start: "19:00",
				end: "20:30",
			}),
			sessionsDone: 0,
			sessionsTotal: 26,
			status: "active",
		});
		await libsql.insert(schema.enrollment).values({
			id: "enr-json",
			orgId: "org-1",
			classId: "class-json",
			studentId: "student-1",
		});

		const res = await app.request("/api/student/overview", {
			headers: { "x-test-user": "google-verified" },
		});
		expect(res.status).toBe(200);
		const overview = (await res.json()) as StudentOverview;
		const jsonClass = overview.classes.find((c) => c.id === "class-json");
		expect(jsonClass).toBeDefined();
		expect(jsonClass?.schedule).toBe("T2 & T4 & T6 · 19:00–20:30");
	});

	describe("class teacher & GET /api/student/classes/:classId", () => {
		beforeAll(async () => {
			await libsql.insert(schema.student).values([
				{
					id: "student-org2",
					orgId: "org-2",
					name: "Org Two Student",
					email: "org2@test.local",
					phone: "0903333333",
				},
				{
					id: "student-peer",
					orgId: "org-1",
					name: "Peer Student",
					email: "peer@test.local",
					phone: "0904444444",
				},
			]);
			await libsql.insert(schema.classTable).values([
				{
					id: "class-pending",
					orgId: "org-1",
					name: "IELTS Pending",
					schedule: "T7 09:00–10:30",
					status: "active",
				},
				{
					id: "class-not-mine",
					orgId: "org-1",
					name: "IELTS Not Mine",
					schedule: "CN 09:00–10:30",
					status: "active",
				},
			]);
			await libsql
				.update(schema.classTable)
				.set({ startDate: "2026-01-01" })
				.where(eq(schema.classTable.id, "class-1"));
			await libsql.insert(schema.enrollment).values([
				{
					id: "enr-org2",
					orgId: "org-2",
					classId: "class-2",
					studentId: "student-org2",
				},
				{
					id: "enr-pending",
					orgId: "org-1",
					classId: "class-pending",
					studentId: "student-1",
					status: "invited",
				},
				{
					id: "enr-peer",
					orgId: "org-1",
					classId: "class-1",
					studentId: "student-peer",
				},
				{
					id: "enr-peer-2",
					orgId: "org-1",
					classId: "class-not-mine",
					studentId: "student-peer",
				},
			]);
			await libsql.insert(schema.lesson).values([
				{
					id: "les-0",
					orgId: "org-1",
					classId: "class-1",
					enrollmentId: "enr-1",
					day: 4,
					time: "18:30",
					dur: 90,
					date: "2026-01-05",
					status: "completed",
					topic: "Reading Skimming",
				},
				{
					id: "les-peer",
					orgId: "org-1",
					classId: "class-1",
					enrollmentId: "enr-peer",
					day: 1,
					time: "18:30",
					dur: 90,
					date: "2099-01-01",
					status: "absent",
					topic: "Writing Task 2",
				},
			]);
			// Bài tập của lớp khác cùng học viên — không được lọt vào trang lớp class-1.
			await libsql.insert(schema.classAssignment).values({
				id: "ca-json",
				orgId: "org-1",
				classId: "class-json",
				promptId: "prompt-1",
				title: "Other class essay",
				due: "2099-02-01",
			});
			await libsql.insert(schema.classAssignmentTarget).values({
				id: "cat-json",
				orgId: "org-1",
				assignmentId: "ca-json",
				studentId: "student-1",
			});
		});

		test("overview attaches the org teacher without exposing personal email", async () => {
			const res = await app.request("/api/student/overview", {
				headers: { "x-test-user": "google-verified" },
			});
			expect(res.status).toBe(200);
			const rawText = await res.text();
			expect(rawText).not.toContain("teacher@test.local");
			const overview = JSON.parse(rawText) as StudentOverview;
			expect(overview.classes.length).toBeGreaterThan(1);
			for (const cls of overview.classes) {
				expect(cls.teacher).toEqual({
					name: "Teacher One",
					email: "",
					image: null,
				});
			}
		});

		test("overview returns teacher null when the org has no teacher membership", async () => {
			const res = await app.request("/api/student/overview", {
				headers: { "x-test-user": "org2-student" },
			});
			expect(res.status).toBe(200);
			const overview = (await res.json()) as StudentOverview;
			expect(overview.classes.map((c) => c.id)).toEqual(["class-2"]);
			expect(overview.classes[0]?.teacher).toBeNull();
		});

		test("returns the class, the student's own lessons and the class assignments without exposing teacher email", async () => {
			const res = await app.request("/api/student/classes/class-1", {
				headers: { "x-test-user": "google-verified" },
			});
			expect(res.status).toBe(200);
			const rawText = await res.text();
			expect(rawText).not.toContain("teacher@test.local");
			const detail = JSON.parse(rawText) as StudentClassDetail;
			expect(detail.class).toMatchObject({
				id: "class-1",
				name: "IELTS Foundation",
				startDate: "2026-01-01",
				enrollmentId: "enr-1",
				enrollmentStatus: "active",
				nextSession: {
					date: "2099-01-01",
					time: "18:30",
					topic: "Writing Task 2",
				},
			});
			expect(detail.class.teacher).toEqual({
				name: "Teacher One",
				email: "",
				image: null,
			});
			expect(detail.lessons).toEqual([
				{
					id: "les-0",
					date: "2026-01-05",
					day: 4,
					time: "18:30",
					dur: 90,
					status: "completed",
					topic: "Reading Skimming",
					lectureCount: 0,
					homeworkCount: 0,
					assignmentCount: 0,
				},
				{
					id: "les-1",
					date: "2099-01-01",
					day: 1,
					time: "18:30",
					dur: 90,
					status: "upcoming",
					topic: "Writing Task 2",
					lectureCount: 0,
					homeworkCount: 0,
					assignmentCount: 0,
				},
			]);
			expect(detail.assignments.map((a) => a.id)).toEqual(["ca-1"]);
			expect(detail.assignments[0]).toMatchObject({
				source: "class_assignment",
				classId: "class-1",
				className: "IELTS Foundation",
			});
		});

		test("404 for an invited enrollment", async () => {
			const res = await app.request("/api/student/classes/class-pending", {
				headers: { "x-test-user": "google-verified" },
			});
			expect(res.status).toBe(404);
			expect(await res.json()).toEqual({ error: "class not found" });
		});

		test("404 for a class in another org or a class the student is not enrolled in", async () => {
			for (const classId of ["class-2", "class-not-mine", "class-missing"]) {
				const res = await app.request(`/api/student/classes/${classId}`, {
					headers: { "x-test-user": "google-verified" },
				});
				expect(res.status).toBe(404);
				expect(await res.json()).toEqual({ error: "class not found" });
			}
		});

		test("legacy class lessons (no dates) interleave weekday slots, attended first within a slot", async () => {
			await libsql.insert(schema.classTable).values({
				id: "class-legacy",
				orgId: "org-1",
				name: "IELTS Legacy",
				schedule: "T2 & T4 18:30–20:00",
				status: "active",
			});
			await libsql.insert(schema.enrollment).values({
				id: "enr-legacy",
				orgId: "org-1",
				classId: "class-legacy",
				studentId: "student-1",
			});
			const legacy = (id: string, day: number, status: string) => ({
				id,
				orgId: "org-1",
				classId: "class-legacy",
				enrollmentId: "enr-legacy",
				day,
				time: "18:30",
				dur: 90,
				date: null,
				status,
			});
			await libsql
				.insert(schema.lesson)
				.values([
					legacy("leg-a1", 1, "upcoming"),
					legacy("leg-a2", 1, "completed"),
					legacy("leg-a3", 1, "upcoming"),
					legacy("leg-b1", 3, "cancelled"),
					legacy("leg-b2", 3, "upcoming"),
					legacy("leg-b3", 3, "absent"),
				]);

			const res = await app.request("/api/student/classes/class-legacy", {
				headers: { "x-test-user": "google-verified" },
			});
			expect(res.status).toBe(200);
			const detail = (await res.json()) as StudentClassDetail;
			expect(detail.lessons.map((l) => l.id)).toEqual([
				"leg-a2",
				"leg-b3",
				"leg-a1",
				"leg-b1",
				"leg-a3",
				"leg-b2",
			]);
		});

		test("401 without a session", async () => {
			const res = await app.request("/api/student/classes/class-1", {
				headers: { "x-test-user": "none" },
			});
			expect(res.status).toBe(401);
		});
	});

	describe("POST /api/student/onboarding", () => {
		test("happy path: valid payload provisions/updates student and returns 200", async () => {
			const payload = {
				examInterest: "ielts",
				currentLevel: "intermediate",
				targetScore: "6.5",
				learningGoals: ["study-abroad", "career"],
				dailyStudyHours: "1-2",
			};
			const res = await app.request("/api/student/onboarding", {
				method: "POST",
				headers: {
					"x-test-user": "provisioning-user",
					Origin: "http://localhost:8003",
					"Content-Type": "application/json",
				},
				body: JSON.stringify(payload),
			});

			expect(res.status).toBe(200);
			const body = (await res.json()) as StudentMe;
			expect(body.student.examInterest).toBe("ielts");
			expect(body.student.currentLevel).toBe("intermediate");
			expect(body.student.targetScore).toBe("6.5");
			expect(body.student.learningGoals).toEqual(["study-abroad", "career"]);
			expect(body.student.dailyStudyHours).toBe("1-2");
			expect(body.student.learningGoalsNote).toBeNull();
			expect(body.student.onboardingCompletedAt).toBeTypeOf("string");
			expect(
				Number.isNaN(
					new Date(body.student.onboardingCompletedAt ?? "").getTime(),
				),
			).toBe(false);

			// Assert DB row
			const [row] = await libsql
				.select()
				.from(schema.student)
				.where(eq(schema.student.email, "newportal@test.local"));
			expect(row).toBeDefined();
			expect(row?.examInterest).toBe("ielts");
			expect(row?.currentLevel).toBe("intermediate");
			expect(row?.targetScore).toBe("6.5");
			expect(row?.learningGoals).toBe(
				JSON.stringify(["study-abroad", "career"]),
			);
			expect(row?.learningGoalsNote).toBeNull();
			expect(row?.dailyStudyHours).toBe("1-2");
			expect(row?.onboardingCompletedAt).not.toBeNull();
		});

		test("entryScore is trimmed, persisted, and not wiped by a later submit without it", async () => {
			const post = (extra: Record<string, unknown>) =>
				app.request("/api/student/onboarding", {
					method: "POST",
					headers: {
						"x-test-user": "provisioning-user",
						Origin: "http://localhost:8003",
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						examInterest: "ielts",
						currentLevel: "intermediate",
						targetScore: "6.5",
						learningGoals: ["study-abroad", "career"],
						dailyStudyHours: "1-2",
						...extra,
					}),
				});
			const first = await post({ entryScore: "  B2  " });
			expect(first.status).toBe(200);
			expect(((await first.json()) as StudentMe).student.entryScore).toBe("B2");
			const second = await post({});
			expect(((await second.json()) as StudentMe).student.entryScore).toBe(
				"B2",
			);
			const tooLong = await post({ entryScore: "x".repeat(51) });
			expect(tooLong.status).toBe(400);
		});

		test("GET /me round-trip reflects persisted onboarding fields", async () => {
			const meRes = await app.request("/api/student/me", {
				headers: { "x-test-user": "provisioning-user" },
			});
			expect(meRes.status).toBe(200);
			const me = (await meRes.json()) as StudentMe;
			expect(me.student.examInterest).toBe("ielts");
			expect(me.student.currentLevel).toBe("intermediate");
			expect(me.student.targetScore).toBe("6.5");
			expect(me.student.learningGoals).toEqual(["study-abroad", "career"]);
			expect(me.student.dailyStudyHours).toBe("1-2");
			expect(me.student.onboardingCompletedAt).toBeTypeOf("string");
		});

		test("idempotent overwrite: successive POST updates answers and refreshes timestamp", async () => {
			const payload2 = {
				examInterest: "communication",
				currentLevel: "upper-intermediate",
				targetScore: "C1",
				learningGoals: ["communication"],
				learningGoalsNote: "Need fluent speaking for work",
				dailyStudyHours: "3-plus",
			};
			const res = await app.request("/api/student/onboarding", {
				method: "POST",
				headers: {
					"x-test-user": "provisioning-user",
					Origin: "http://localhost:8003",
					"Content-Type": "application/json",
				},
				body: JSON.stringify(payload2),
			});

			expect(res.status).toBe(200);
			const body = (await res.json()) as StudentMe;
			expect(body.student.examInterest).toBe("communication");
			expect(body.student.currentLevel).toBe("upper-intermediate");
			expect(body.student.targetScore).toBe("C1");
			expect(body.student.learningGoals).toEqual(["communication"]);
			expect(body.student.learningGoalsNote).toBe(
				"Need fluent speaking for work",
			);
			expect(body.student.dailyStudyHours).toBe("3-plus");
			expect(body.student.entryScore).toBe("B2");

			// Assert DB row updated
			const [row] = await libsql
				.select()
				.from(schema.student)
				.where(eq(schema.student.email, "newportal@test.local"));
			expect(row?.examInterest).toBe("communication");
			expect(row?.currentLevel).toBe("upper-intermediate");
			expect(row?.targetScore).toBe("C1");
			expect(row?.learningGoalsNote).toBe("Need fluent speaking for work");
		});

		test("TOEIC is no longer selectable and communication only accepts CEFR targets", async () => {
			const post = (body: Record<string, unknown>) =>
				app.request("/api/student/onboarding", {
					method: "POST",
					headers: {
						"x-test-user": "provisioning-user",
						Origin: "http://localhost:8003",
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						currentLevel: "intermediate",
						learningGoals: ["career"],
						dailyStudyHours: "1-2",
						...body,
					}),
				});
			const toeic = await post({ examInterest: "toeic", targetScore: "750" });
			expect(toeic.status).toBe(400);
			const bandForCommunication = await post({
				examInterest: "communication",
				targetScore: "6.5",
			});
			expect(bandForCommunication.status).toBe(400);
		});

		test("GET /me keeps legacy TOEIC answers readable", async () => {
			await libsql
				.update(schema.student)
				.set({ examInterest: "toeic", targetScore: "750" })
				.where(eq(schema.student.email, "newportal@test.local"));
			const meRes = await app.request("/api/student/me", {
				headers: { "x-test-user": "provisioning-user" },
			});
			expect(meRes.status).toBe(200);
			const me = (await meRes.json()) as StudentMe;
			expect(me.student.examInterest).toBe("toeic");
			expect(me.student.targetScore).toBe("750");
		});

		test("invalid body returns 400 with { error: 'invalid body' }", async () => {
			// (i) missing examInterest
			const res1 = await app.request("/api/student/onboarding", {
				method: "POST",
				headers: {
					"x-test-user": "provisioning-user",
					Origin: "http://localhost:8003",
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					currentLevel: "intermediate",
					targetScore: "6.5",
					learningGoals: ["career"],
					dailyStudyHours: "1-2",
				}),
			});
			expect(res1.status).toBe(400);
			expect((await res1.json()) as { error: string }).toEqual({
				error: "invalid body",
			});

			// (ii) missing currentLevel
			const resMissingLevel = await app.request("/api/student/onboarding", {
				method: "POST",
				headers: {
					"x-test-user": "provisioning-user",
					Origin: "http://localhost:8003",
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					examInterest: "ielts",
					targetScore: "6.5",
					learningGoals: ["career"],
					dailyStudyHours: "1-2",
				}),
			});
			expect(resMissingLevel.status).toBe(400);
			expect((await resMissingLevel.json()) as { error: string }).toEqual({
				error: "invalid body",
			});

			// (iii) invalid currentLevel: "expert"
			const resInvalidLevel = await app.request("/api/student/onboarding", {
				method: "POST",
				headers: {
					"x-test-user": "provisioning-user",
					Origin: "http://localhost:8003",
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					examInterest: "ielts",
					currentLevel: "expert",
					targetScore: "6.5",
					learningGoals: ["career"],
					dailyStudyHours: "1-2",
				}),
			});
			expect(resInvalidLevel.status).toBe(400);
			expect((await resInvalidLevel.json()) as { error: string }).toEqual({
				error: "invalid body",
			});

			// (iv) examInterest: "ielts" with invalid targetScore: "999"
			const res2 = await app.request("/api/student/onboarding", {
				method: "POST",
				headers: {
					"x-test-user": "provisioning-user",
					Origin: "http://localhost:8003",
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					examInterest: "ielts",
					currentLevel: "intermediate",
					targetScore: "999",
					learningGoals: ["career"],
					dailyStudyHours: "1-2",
				}),
			});
			expect(res2.status).toBe(400);
			expect((await res2.json()) as { error: string }).toEqual({
				error: "invalid body",
			});

			// (v) empty learningGoals: []
			const res3 = await app.request("/api/student/onboarding", {
				method: "POST",
				headers: {
					"x-test-user": "provisioning-user",
					Origin: "http://localhost:8003",
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					examInterest: "ielts",
					currentLevel: "intermediate",
					targetScore: "6.5",
					learningGoals: [],
					dailyStudyHours: "1-2",
				}),
			});
			expect(res3.status).toBe(400);
			expect((await res3.json()) as { error: string }).toEqual({
				error: "invalid body",
			});
		});

		test("saves 'unsure' currentLevel without converting to null", async () => {
			const res = await app.request("/api/student/onboarding", {
				method: "POST",
				headers: {
					"x-test-user": "provisioning-user",
					Origin: "http://localhost:8003",
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					examInterest: "ielts",
					currentLevel: "unsure",
					targetScore: "6.5",
					learningGoals: ["study-abroad"],
					dailyStudyHours: "1-2",
				}),
			});
			expect(res.status).toBe(200);
			const body = (await res.json()) as StudentMe;
			expect(body.student.currentLevel).toBe("unsure");
		});

		test("CSRF guard: bad origin 403, text/plain 415, oversized body 413", async () => {
			const validPayload = {
				examInterest: "ielts",
				currentLevel: "basic",
				targetScore: "6.5",
				learningGoals: ["study-abroad"],
				dailyStudyHours: "1-2",
			};
			// (i) Disallowed origin
			const resOrigin = await app.request("/api/student/onboarding", {
				method: "POST",
				headers: {
					"x-test-user": "provisioning-user",
					Origin: "https://evil.example",
					"Content-Type": "application/json",
				},
				body: JSON.stringify(validPayload),
			});
			expect(resOrigin.status).toBe(403);
			expect((await resOrigin.json()) as { error: string }).toEqual({
				error: "origin not allowed",
			});

			// (ii) Invalid content-type
			const resContentType = await app.request("/api/student/onboarding", {
				method: "POST",
				headers: {
					"x-test-user": "provisioning-user",
					Origin: "http://localhost:8003",
					"Content-Type": "text/plain",
				},
				body: JSON.stringify(validPayload),
			});
			expect(resContentType.status).toBe(415);
			expect((await resContentType.json()) as { error: string }).toEqual({
				error: "content-type must be application/json",
			});

			// (iii) Oversized body (> 4096 bytes)
			const resSize = await app.request("/api/student/onboarding", {
				method: "POST",
				headers: {
					"x-test-user": "provisioning-user",
					Origin: "http://localhost:8003",
					"Content-Type": "application/json",
					"Content-Length": "5000",
				},
				body: JSON.stringify(validPayload),
			});
			expect(resSize.status).toBe(413);
			expect((await resSize.json()) as { error: string }).toEqual({
				error: "payload too large",
			});
		});

		test("unverified user gets 403 STUDENT_EMAIL_UNVERIFIED", async () => {
			const res = await app.request("/api/student/onboarding", {
				method: "POST",
				headers: {
					"x-test-user": "unverified",
					Origin: "http://localhost:8003",
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					examInterest: "ielts",
					currentLevel: "basic",
					targetScore: "6.5",
					learningGoals: ["study-abroad"],
					dailyStudyHours: "1-2",
				}),
			});
			expect(res.status).toBe(403);
			const body = (await res.json()) as { error: string; code: string };
			expect(body.code).toBe(STUDENT_ERROR_CODES.EMAIL_UNVERIFIED);
		});

		test("unauthenticated user gets 401 unauthorized", async () => {
			const res = await app.request("/api/student/onboarding", {
				method: "POST",
				headers: {
					"x-test-user": "none",
					Origin: "http://localhost:8003",
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					examInterest: "ielts",
					currentLevel: "basic",
					targetScore: "6.5",
					learningGoals: ["study-abroad"],
					dailyStudyHours: "1-2",
				}),
			});
			expect(res.status).toBe(401);
		});

		test("fail-soft read-side: corrupt DB row values gracefully return null in DTO", async () => {
			await libsql
				.update(schema.student)
				.set({
					learningGoals: "not-json-corrupt-string",
					currentLevel: "corrupt-level-string",
					dailyStudyHours: "bogus-value",
				})
				.where(eq(schema.student.id, "student-1"));

			const res = await app.request("/api/student/me", {
				headers: { "x-test-user": "google-verified" },
			});
			expect(res.status).toBe(200);
			const me = (await res.json()) as StudentMe;
			expect(me.student.learningGoals).toBeNull();
			expect(me.student.dailyStudyHours).toBeNull();
			expect(me.student.currentLevel).toBeNull();
		});

		test("rejects contradictory onboarding combinations (#898) with 400 STUDENT_ONBOARDING_CONTRADICTION and handles prefilled entryScore deletion safely", async () => {
			const postOnboarding = (body: Record<string, unknown>) =>
				app.request("/api/student/onboarding", {
					method: "POST",
					headers: {
						"x-test-user": "provisioning-user",
						Origin: "http://localhost:8003",
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						learningGoals: ["study-abroad"],
						dailyStudyHours: "1-2",
						...body,
					}),
				});

			try {
				await libsql
					.update(schema.student)
					.set({ entryScore: null })
					.where(eq(schema.student.email, "newportal@test.local"));

				// 1. Issue #898 exact reproduction: IELTS + beginner + entryScore "7" + targetScore "5.0"
				const [beforeRow] = await libsql
					.select()
					.from(schema.student)
					.where(eq(schema.student.email, "newportal@test.local"));
				const reproRes = await postOnboarding({
					examInterest: "ielts",
					currentLevel: "beginner",
					entryScore: "7",
					targetScore: "5.0",
				});
				expect(reproRes.status).toBe(400);
				const reproBody = (await reproRes.json()) as {
					error: string;
					code: string;
					issues: Array<{ code: string; field: string; message: string }>;
				};
				expect(reproBody.code).toBe(
					STUDENT_ERROR_CODES.ONBOARDING_CONTRADICTION,
				);
				expect(reproBody.issues.map((i) => i.code)).toEqual([
					"LEVEL_ENTRY_SCORE_MISMATCH",
					"TARGET_BELOW_ENTRY_SCORE",
				]);
				const [afterReproRow] = await libsql
					.select()
					.from(schema.student)
					.where(eq(schema.student.email, "newportal@test.local"));
				expect(afterReproRow?.targetScore).toBe(beforeRow?.targetScore);

				// 2. IELTS advanced + targetScore "6.5" without entryScore
				const levelTargetRes = await postOnboarding({
					examInterest: "ielts",
					currentLevel: "advanced",
					targetScore: "6.5",
				});
				expect(levelTargetRes.status).toBe(400);
				expect(((await levelTargetRes.json()) as { code: string }).code).toBe(
					STUDENT_ERROR_CODES.ONBOARDING_CONTRADICTION,
				);

				// 3. Communication beginner + entryScore "B2" + targetScore "A2"
				const commRes = await postOnboarding({
					examInterest: "communication",
					currentLevel: "beginner",
					entryScore: "B2",
					targetScore: "A2",
				});
				expect(commRes.status).toBe(400);
				const commBody = (await commRes.json()) as {
					code: string;
					issues: Array<{ code: string }>;
				};
				expect(commBody.code).toBe(
					STUDENT_ERROR_CODES.ONBOARDING_CONTRADICTION,
				);
				expect(commBody.issues.map((i) => i.code)).toEqual([
					"LEVEL_ENTRY_SCORE_MISMATCH",
					"TARGET_BELOW_ENTRY_SCORE",
				]);

				// 4. Communication advanced + entryScore "A2+" + targetScore "C1"
				const commPlusRes = await postOnboarding({
					examInterest: "communication",
					currentLevel: "advanced",
					entryScore: "A2+",
					targetScore: "C1",
				});
				expect(commPlusRes.status).toBe(400);
				expect(((await commPlusRes.json()) as { code: string }).code).toBe(
					STUDENT_ERROR_CODES.ONBOARDING_CONTRADICTION,
				);

				// 5. Prefilled DB entryScore "7.0" + omitting entryScore with beginner + 5.0 must still block
				await libsql
					.update(schema.student)
					.set({ entryScore: "7.0" })
					.where(eq(schema.student.email, "newportal@test.local"));
				const prefilledOmitRes = await postOnboarding({
					examInterest: "ielts",
					currentLevel: "beginner",
					targetScore: "5.0",
				});
				expect(prefilledOmitRes.status).toBe(400);
				expect(((await prefilledOmitRes.json()) as { code: string }).code).toBe(
					STUDENT_ERROR_CODES.ONBOARDING_CONTRADICTION,
				);

				// 6. Explicit empty string entryScore clears DB entryScore to null and succeeds
				const explicitClearRes = await postOnboarding({
					examInterest: "ielts",
					currentLevel: "beginner",
					entryScore: "",
					targetScore: "5.0",
				});
				expect(explicitClearRes.status).toBe(200);
				const clearedBody = (await explicitClearRes.json()) as StudentMe;
				expect(clearedBody.student.entryScore).toBeNull();

				// 7. Boundary valid cases: unsure + 7.0 -> 7.0, advanced + 8.5 -> 8.0+, cross-scale B2 on IELTS
				const unsureSameRes = await postOnboarding({
					examInterest: "ielts",
					currentLevel: "unsure",
					entryScore: "7.0",
					targetScore: "7.0",
				});
				expect(unsureSameRes.status).toBe(200);

				const highBandPlusRes = await postOnboarding({
					examInterest: "ielts",
					currentLevel: "advanced",
					entryScore: "8.5",
					targetScore: "8.0+",
				});
				expect(highBandPlusRes.status).toBe(200);

				const crossScaleRes = await postOnboarding({
					examInterest: "ielts",
					currentLevel: "intermediate",
					entryScore: "B2",
					targetScore: "6.5",
				});
				expect(crossScaleRes.status).toBe(200);
			} finally {
				await libsql
					.update(schema.student)
					.set({ entryScore: null })
					.where(eq(schema.student.email, "newportal@test.local"));
			}
		});
	});

	describe("POST /api/student/enrollments/:enrollmentId/accept (student activates own class enrollment)", () => {
		beforeAll(async () => {
			// Học viên khác cùng org — enrollment của bạn ấy phải không thể kích hoạt bởi student-1.
			await libsql.insert(schema.student).values({
				id: "student-2",
				orgId: "org-1",
				name: "Lan Nguyen",
				email: "lan@gmail.com",
				phone: "0909999999",
			});
			await libsql.insert(schema.classTable).values({
				id: "class-inv",
				orgId: "org-1",
				name: "IELTS Sprint",
				level: "Band 6.0",
				mode: "Online",
				schedule: JSON.stringify({
					days: [0, 2],
					start: "18:00",
					end: "19:30",
				}),
				sessionsDone: 0,
				sessionsTotal: 4,
				status: "active",
				startDate: "2099-01-04",
			});
			await libsql.insert(schema.enrollment).values([
				{
					id: "enr-inv",
					orgId: "org-1",
					classId: "class-inv",
					studentId: "student-1",
					status: "invited",
				},
				{
					id: "enr-inv-2",
					orgId: "org-1",
					classId: "class-inv",
					studentId: "student-2",
					status: "invited",
				},
			]);
		});

		test("overview exposes enrollmentId and enrollmentStatus per class", async () => {
			const res = await app.request("/api/student/overview", {
				headers: { "x-test-user": "google-verified" },
			});
			expect(res.status).toBe(200);
			const overview = (await res.json()) as StudentOverview;
			const invited = overview.classes.find((c) => c.id === "class-inv");
			expect(invited?.enrollmentId).toBe("enr-inv");
			expect(invited?.enrollmentStatus).toBe("invited");
			const active = overview.classes.find((c) => c.id === "class-1");
			expect(active?.enrollmentId).toBe("enr-1");
			expect(active?.enrollmentStatus).toBe("active");
		});

		test("student accepts own invited enrollment: flips to active and generates package + lessons", async () => {
			const res = await app.request("/api/student/enrollments/enr-inv/accept", {
				method: "POST",
				headers: {
					"x-test-user": "google-verified",
					Origin: "http://localhost:8003",
					"Content-Type": "application/json",
				},
			});
			expect(res.status).toBe(200);
			expect(await res.json()).toEqual({ ok: true });

			const [row] = await libsql
				.select()
				.from(schema.enrollment)
				.where(eq(schema.enrollment.id, "enr-inv"));
			expect(row?.status).toBe("active");

			const [pkg] = await libsql
				.select()
				.from(schema.sessionPackage)
				.where(eq(schema.sessionPackage.enrollmentId, "enr-inv"));
			expect(pkg).toBeDefined();
			expect(pkg?.total).toBe(4);
			expect(pkg?.status).toBe("active");

			const lessons = await libsql
				.select({ id: schema.lesson.id })
				.from(schema.lesson)
				.where(eq(schema.lesson.enrollmentId, "enr-inv"));
			expect(lessons).toHaveLength(4);
		});

		test("idempotent: second accept returns 200 without duplicating package or lessons", async () => {
			const res = await app.request("/api/student/enrollments/enr-inv/accept", {
				method: "POST",
				headers: {
					"x-test-user": "google-verified",
					Origin: "http://localhost:8003",
					"Content-Type": "application/json",
				},
			});
			expect(res.status).toBe(200);

			const [pkgCount] = await libsql
				.select({ count: count() })
				.from(schema.sessionPackage)
				.where(eq(schema.sessionPackage.enrollmentId, "enr-inv"));
			expect(pkgCount?.count).toBe(1);
			const [lessonCount] = await libsql
				.select({ count: count() })
				.from(schema.lesson)
				.where(eq(schema.lesson.enrollmentId, "enr-inv"));
			expect(lessonCount?.count).toBe(4);
		});

		test("cannot activate another student's enrollment: 404 and status untouched", async () => {
			const res = await app.request(
				"/api/student/enrollments/enr-inv-2/accept",
				{
					method: "POST",
					headers: {
						"x-test-user": "google-verified",
						Origin: "http://localhost:8003",
						"Content-Type": "application/json",
					},
				},
			);
			expect(res.status).toBe(404);
			const [row] = await libsql
				.select()
				.from(schema.enrollment)
				.where(eq(schema.enrollment.id, "enr-inv-2"));
			expect(row?.status).toBe("invited");
		});

		test("unknown enrollment id returns 404", async () => {
			const res = await app.request(
				"/api/student/enrollments/enr-does-not-exist/accept",
				{
					method: "POST",
					headers: {
						"x-test-user": "google-verified",
						Origin: "http://localhost:8003",
						"Content-Type": "application/json",
					},
				},
			);
			expect(res.status).toBe(404);
		});

		test("CSRF guard: missing origin 403, wrong content-type 415", async () => {
			const res1 = await app.request(
				"/api/student/enrollments/enr-inv-2/accept",
				{
					method: "POST",
					headers: {
						"x-test-user": "google-verified",
						"Content-Type": "application/json",
					},
				},
			);
			expect(res1.status).toBe(403);
			expect((await res1.json()) as { error: string }).toEqual({
				error: "origin not allowed",
			});

			const res2 = await app.request(
				"/api/student/enrollments/enr-inv-2/accept",
				{
					method: "POST",
					headers: {
						"x-test-user": "google-verified",
						Origin: "http://localhost:8003",
						"Content-Type": "text/plain",
					},
				},
			);
			expect(res2.status).toBe(415);
		});

		test("teacher-role session is rejected by the student role gate", async () => {
			const res = await app.request(
				"/api/student/enrollments/enr-inv-2/accept",
				{
					method: "POST",
					headers: {
						"x-test-user": "teacher",
						Origin: "http://localhost:8003",
						"Content-Type": "application/json",
					},
				},
			);
			expect(res.status).toBe(403);
		});
	});

	describe("nextSession skips ended today sessions (#395)", () => {
		// Snapshot MỘT lần: seed và assertion cùng nhìn một mốc, dù suite chạy
		// băng qua nửa đêm VN thì seed/assertion vẫn tự nhất quán với nhau.
		const TODAY = vietnamTodayISO();
		const YESTERDAY = addDaysISO(TODAY, -1);
		const dowOf = (iso: string) =>
			((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

		beforeAll(async () => {
			await libsql.insert(schema.classTable).values([
				{
					id: "class-395a",
					orgId: "org-1",
					name: "IELTS 395 A",
					level: "IELTS 5.0–6.0",
					mode: "Online",
					schedule: "T2 00:00–00:30",
					sessionsDone: 0,
					sessionsTotal: 20,
					status: "active",
				},
				{
					id: "class-395b",
					orgId: "org-1",
					name: "IELTS 395 B",
					level: "IELTS 5.0–6.0",
					mode: "Online",
					schedule: "T2 00:00–00:30",
					sessionsDone: 0,
					sessionsTotal: 20,
					status: "active",
				},
				{
					id: "class-395c",
					orgId: "org-1",
					name: "IELTS 395 C legacy",
					level: "IELTS 5.0–6.0",
					mode: "Online",
					schedule: "T2 08:00–09:00",
					sessionsDone: 0,
					sessionsTotal: 20,
					status: "active",
				},
				{
					id: "class-395d",
					orgId: "org-1",
					name: "IELTS 395 D boundary",
					level: "IELTS 5.0–6.0",
					mode: "Online",
					schedule: "T2 10:30–12:00",
					sessionsDone: 0,
					sessionsTotal: 20,
					status: "active",
				},
			]);
			await libsql.insert(schema.enrollment).values([
				{
					id: "enr-395a",
					orgId: "org-1",
					classId: "class-395a",
					studentId: "student-1",
					status: "active",
				},
				{
					id: "enr-395b",
					orgId: "org-1",
					classId: "class-395b",
					studentId: "student-1",
					status: "active",
				},
				{
					id: "enr-395c",
					orgId: "org-1",
					classId: "class-395c",
					studentId: "student-1",
					status: "active",
				},
				{
					id: "enr-395d",
					orgId: "org-1",
					classId: "class-395d",
					studentId: "student-1",
					status: "active",
				},
			]);
			await libsql.insert(schema.lesson).values([
				{
					// dur 0 ⇒ end = 00:00 hôm nay (giờ VN) ⇒ đã kết thúc ở MỌI thời
					// điểm chạy test (ranh giới <=) — seed độc lập đồng hồ.
					id: "ls-395a-ended",
					orgId: "org-1",
					classId: "class-395a",
					enrollmentId: "enr-395a",
					day: dowOf(TODAY),
					time: "00:00",
					dur: 0,
					date: TODAY,
					status: "upcoming",
					topic: "Sáng đã kết thúc",
				},
				{
					// end = mai 00:30 giờ VN ⇒ chưa kết thúc ở mọi thời điểm chạy test
					// thông thường (trừ cửa sổ băng qua đúng nửa đêm VN — xem mục Rủi ro
					// trong plan).
					id: "ls-395a-evening",
					orgId: "org-1",
					classId: "class-395a",
					enrollmentId: "enr-395a",
					day: dowOf(TODAY),
					time: "23:00",
					dur: 90,
					date: TODAY,
					status: "upcoming",
					topic: "Buổi tối",
				},
				{
					// Hôm qua: bị gte(date, today) loại khỏi ứng viên, không cạnh tranh.
					id: "ls-395b-past",
					orgId: "org-1",
					classId: "class-395b",
					enrollmentId: "enr-395b",
					day: dowOf(YESTERDAY),
					time: "23:00",
					dur: 59,
					date: YESTERDAY,
					status: "upcoming",
					topic: "Hôm qua",
				},
				{
					// Phòng thủ invariant vỡ: time lệch format không thể sinh qua write
					// path (TIME_REGEX); end == null ⇒ không coi là đã kết thúc.
					id: "ls-395b-legacy",
					orgId: "org-1",
					classId: "class-395b",
					enrollmentId: "enr-395b",
					day: dowOf(TODAY),
					time: "7pm",
					dur: 60,
					date: TODAY,
					status: "upcoming",
					topic: "Legacy lệch format",
				},
				{
					id: "ls-395c-nodate",
					orgId: "org-1",
					classId: "class-395c",
					enrollmentId: "enr-395c",
					day: 1,
					time: "08:00",
					dur: 60,
					date: null,
					status: "upcoming",
					topic: "Lớp legacy",
				},
				{
					// 2099-03-10 = thứ Ba ⇒ day 2; end = 12:00 giờ VN — dùng với `now`
					// inject tường minh ở test ranh giới.
					id: "ls-395d-boundary",
					orgId: "org-1",
					classId: "class-395d",
					enrollmentId: "enr-395d",
					day: 2,
					time: "10:30",
					dur: 90,
					date: "2099-03-10",
					status: "upcoming",
					topic: "Ranh giới",
				},
			]);
		});

		test("overview skips today's already-ended session when picking Buổi tới", async () => {
			const res = await app.request("/api/student/overview", {
				headers: { "x-test-user": "google-verified" },
			});
			expect(res.status).toBe(200);
			const overview = (await res.json()) as StudentOverview;
			const a = overview.classes.find((c) => c.id === "class-395a");
			expect(a?.nextSession).toEqual({
				date: TODAY,
				time: "23:00",
				dur: 90,
				topic: "Buổi tối",
			});
		});

		test("class detail skips today's already-ended session too", async () => {
			const res = await app.request("/api/student/classes/class-395a", {
				headers: { "x-test-user": "google-verified" },
			});
			expect(res.status).toBe(200);
			const detail = (await res.json()) as StudentClassDetail;
			expect(detail.class.nextSession).toEqual({
				date: TODAY,
				time: "23:00",
				dur: 90,
				topic: "Buổi tối",
			});
		});

		test("legacy malformed time is never treated as ended (defensive fallback)", async () => {
			const res = await app.request("/api/student/overview", {
				headers: { "x-test-user": "google-verified" },
			});
			expect(res.status).toBe(200);
			const overview = (await res.json()) as StudentOverview;
			const b = overview.classes.find((c) => c.id === "class-395b");
			expect(b?.nextSession).toEqual({
				date: TODAY,
				time: "7pm",
				dur: 60,
				topic: "Legacy lệch format",
			});
		});

		test("legacy class without dates has no next session", async () => {
			const res = await app.request("/api/student/overview", {
				headers: { "x-test-user": "google-verified" },
			});
			expect(res.status).toBe(200);
			const overview = (await res.json()) as StudentOverview;
			const c = overview.classes.find((cls) => cls.id === "class-395c");
			expect(c?.nextSession).toBeNull();
		});

		test("boundary: end == now counts as ended (loader, injected now)", async () => {
			const next = await loadNextSession(
				libsql,
				"org-1",
				"class-395d",
				new Date("2099-03-10T12:00:00+07:00"),
			);
			expect(next).toBeNull();
		});

		test("boundary: end > now still counts as Buổi tới (loader, injected now)", async () => {
			const next = await loadNextSession(
				libsql,
				"org-1",
				"class-395d",
				new Date("2099-03-10T11:59:59+07:00"),
			);
			expect(next).toEqual({
				date: "2099-03-10",
				time: "10:30",
				dur: 90,
				topic: "Ranh giới",
			});
		});

		describe("session running past midnight (VN)", () => {
			const loadAt = (classId: string, iso: string) =>
				loadNextSession(libsql, "org-1", classId, new Date(iso));

			const RUNNING = {
				date: "2099-03-10",
				time: "23:30",
				dur: 60,
				topic: "Ca khuya",
				hasZoom: true,
			};
			const TONIGHT = {
				date: "2099-03-11",
				time: "20:00",
				dur: 60,
				topic: "Tối hôm sau",
			};

			beforeAll(async () => {
				for (const id of [
					"overnight",
					"overnight-legacy",
					"overnight-off",
					"overnight-attended",
				]) {
					await libsql.insert(schema.classTable).values({
						id: `class-${id}`,
						orgId: "org-1",
						name: `IELTS ${id}`,
						level: "IELTS 5.0–6.0",
						mode: "Online",
						schedule: "T3 23:30–00:30",
						sessionsDone: 0,
						sessionsTotal: 20,
						status: "active",
					});
					await libsql.insert(schema.enrollment).values({
						id: `enr-${id}`,
						orgId: "org-1",
						classId: `class-${id}`,
						studentId: "student-1",
						status: "active",
					});
				}
				const base = { orgId: "org-1", status: "upcoming", dur: 60 };
				await libsql.insert(schema.lesson).values([
					{
						...base,
						id: "ls-overnight-running",
						classId: "class-overnight",
						enrollmentId: "enr-overnight",
						day: 2,
						date: "2099-03-10",
						time: "23:30",
						topic: "Ca khuya",
						zoom: "https://zoom.us/j/841",
					},
					{
						...base,
						id: "ls-overnight-tonight",
						classId: "class-overnight",
						enrollmentId: "enr-overnight",
						day: 3,
						date: "2099-03-11",
						time: "20:00",
						topic: "Tối hôm sau",
					},
					{
						...base,
						id: "ls-overnight-legacy-yesterday",
						classId: "class-overnight-legacy",
						enrollmentId: "enr-overnight-legacy",
						day: 2,
						date: "2099-03-10",
						time: "11pm",
						topic: "Giờ lệch format hôm qua",
					},
					{
						...base,
						id: "ls-overnight-legacy-tonight",
						classId: "class-overnight-legacy",
						enrollmentId: "enr-overnight-legacy",
						day: 3,
						date: "2099-03-11",
						time: "20:00",
						topic: "Tối hôm sau",
					},
					...(["cancelled", "holiday"] as const).map((status) => ({
						...base,
						id: `ls-overnight-off-${status}`,
						classId: "class-overnight-off",
						enrollmentId: "enr-overnight-off",
						day: 2,
						date: "2099-03-10",
						time: "23:30",
						status,
						topic: "Buổi không diễn ra",
					})),
					{
						...base,
						id: "ls-overnight-off-tonight",
						classId: "class-overnight-off",
						enrollmentId: "enr-overnight-off",
						day: 3,
						date: "2099-03-11",
						time: "20:00",
						topic: "Tối hôm sau",
					},
					{
						...base,
						id: "ls-overnight-attended",
						classId: "class-overnight-attended",
						enrollmentId: "enr-overnight-attended",
						day: 2,
						date: "2099-03-10",
						time: "23:30",
						status: "completed",
						topic: "Đã điểm danh giữa buổi",
					},
				]);
			});

			test.each(["2099-03-11T00:00:00+07:00", "2099-03-11T00:29:59+07:00"])(
				"keeps yesterday's session, with its Zoom flag, while it is running at %s",
				async (now) => {
					expect(await loadAt("class-overnight", now)).toEqual(RUNNING);
				},
			);

			test("moves on to today's session at the exact end time", async () => {
				expect(
					await loadAt("class-overnight", "2099-03-11T00:30:00+07:00"),
				).toEqual(TONIGHT);
			});

			test("yesterday's session with a malformed time does not hide today's", async () => {
				expect(
					await loadAt("class-overnight-legacy", "2099-03-11T00:10:00+07:00"),
				).toEqual(TONIGHT);
			});

			test("yesterday's cancelled or holiday session does not hide today's", async () => {
				expect(
					await loadAt("class-overnight-off", "2099-03-11T00:10:00+07:00"),
				).toEqual(TONIGHT);
			});

			test("a session marked completed before it ends stays until its end time", async () => {
				expect(
					await loadAt("class-overnight-attended", "2099-03-11T00:10:00+07:00"),
				).toMatchObject({ date: "2099-03-10", time: "23:30" });
				expect(
					await loadAt("class-overnight-attended", "2099-03-11T00:30:00+07:00"),
				).toBeNull();
			});
		});
	});

	describe("manual student creation & instant activation (#508)", () => {
		const teacherHeaders = {
			Origin: "http://localhost:8001",
			"Content-Type": "application/json",
			"x-test-user": "teacher",
		};

		test("POST /api/students creates a student with only name (no email, no phone) and returns 201", async () => {
			const res = await app.request("/api/students", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ name: "Bé An" }),
			});
			expect(res.status).toBe(201);
			const created = (await res.json()) as { id: string };
			expect(created.id).toBeTruthy();

			const listRes = await app.request("/api/students", {
				headers: { "x-test-user": "teacher" },
			});
			expect(listRes.status).toBe(200);
			const students = (await listRes.json()) as Array<{
				id: string;
				name: string;
				email: string;
				phone: string;
			}>;
			const found = students.find((s) => s.id === created.id);
			expect(found).toMatchObject({
				id: created.id,
				name: "Bé An",
				email: "",
				phone: "",
			});
		});

		test("POST /api/students creates multiple students without email in the same org without unique collision", async () => {
			const res1 = await app.request("/api/students", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ name: "Học viên Không Email 1" }),
			});
			const res2 = await app.request("/api/students", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ name: "Học viên Không Email 2" }),
			});
			expect(res1.status).toBe(201);
			expect(res2.status).toBe(201);
		});

		test("POST /api/students with classId and activateNow=true creates active enrollment, session_package, and lessons, unlocking invoice and assignment creation", async () => {
			const classRes = await app.request("/api/classes", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					name: "IELTS Writing #508",
					type: "ielts",
					skills: ["Writing"],
					schedule: { days: [0, 3], start: "18:30", end: "20:00" },
					sessionsTotal: 8,
					tuitionFee: 3000000,
					startDate: "2027-01-04",
				}),
			});
			expect(classRes.status).toBe(201);
			const { id: classId } = (await classRes.json()) as { id: string };

			const stRes = await app.request("/api/students", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					name: "Lê Minh",
					classId,
					activateNow: true,
				}),
			});
			expect(stRes.status).toBe(201);
			const stData = (await stRes.json()) as {
				id: string;
				enrollmentId?: string;
				activated?: boolean;
			};
			expect(stData.activated).toBe(true);
			expect(stData.enrollmentId).toBeTruthy();

			const invRes = await app.request("/api/invoices", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					enrollmentId: stData.enrollmentId,
					amount: 3000000,
					due: "2027-01-10",
				}),
			});
			expect(invRes.status).toBe(201);

			const promptRes = await app.request("/api/assignments/prompts", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					skill: "writing",
					part: "task2",
					type: "opinion",
					title: "Đề Writing #508",
					band: "6.5",
					source: "Cambridge",
					prompt: "<p>Discuss both views and give your opinion.</p>",
					passage: "",
					intro: "",
					transcript: "",
					cueTopic: "",
					cuePoints: "",
					audioName: "",
					imageUrl: "",
					questions: [],
					optionBank: [],
					note: "",
					status: "ready",
				}),
			});
			expect(promptRes.status).toBe(201);
			const { id: promptId } = (await promptRes.json()) as { id: string };

			const asgRes = await app.request(`/api/classes/${classId}/assignments`, {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					promptId,
					due: "2099-12-31",
					note: "Làm bài đúng hạn",
					studentIds: [stData.id],
				}),
			});
			expect(asgRes.status).toBe(201);
		});

		test("POST /api/students with duplicate email in same org returns 409 STUDENT_ALREADY_IN_ORG; auto-accepts pending student_invitation on creation", async () => {
			const invRes = await app.request("/api/students/invite", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ email: "manual-minh@test.local" }),
			});
			expect(invRes.status).toBe(201);

			const createRes = await app.request("/api/students", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					name: "Minh Manual",
					email: "Manual-Minh@Test.Local",
				}),
			});
			expect(createRes.status).toBe(201);

			const listInvRes = await app.request("/api/students/invitations", {
				headers: { "x-test-user": "teacher" },
			});
			expect(listInvRes.status).toBe(200);
			const invitations = (await listInvRes.json()) as Array<{
				email: string;
				status: string;
			}>;
			const matchedInv = invitations.find(
				(i) => i.email === "manual-minh@test.local",
			);
			expect(matchedInv?.status).toBe("accepted");

			const dupeRes = await app.request("/api/students", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					name: "Minh Manual 2",
					email: "manual-minh@test.local",
				}),
			});
			expect(dupeRes.status).toBe(409);
			const dupeBody = (await dupeRes.json()) as {
				code?: string;
				existingStudentName?: string;
			};
			expect(dupeBody.code).toBe("STUDENT_ALREADY_IN_ORG");
			expect(dupeBody.existingStudentName).toBe("Minh Manual");
		});

		test("Student created manually with email links automatically when logging into Student Portal with verified email, and rejects unverified email with 403 EMAIL_UNVERIFIED", async () => {
			const unverifiedRes = await app.request("/api/student/me", {
				headers: { "x-test-user": "manual-unverified" },
			});
			expect(unverifiedRes.status).toBe(403);
			const unverifiedBody = (await unverifiedRes.json()) as { code?: string };
			expect(unverifiedBody.code).toBe(STUDENT_ERROR_CODES.EMAIL_UNVERIFIED);

			const verifiedRes = await app.request("/api/student/me", {
				headers: { "x-test-user": "manual-verified" },
			});
			expect(verifiedRes.status).toBe(200);
			const verifiedBody = (await verifiedRes.json()) as StudentMe;
			expect(verifiedBody.student.name).toBe("Minh Manual");
			expect(verifiedBody.student.orgId).toBe("org-1");
		});

		test("POST /api/classes/:id/enroll with activateNow=true activates enrollment immediately", async () => {
			const stRes = await app.request("/api/students", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ name: "Phạm Gia Bảo" }),
			});
			expect(stRes.status).toBe(201);
			const { id: studentId } = (await stRes.json()) as { id: string };

			const enrollRes = await app.request("/api/classes/class-1/enroll", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({ studentId, activateNow: true }),
			});
			expect(enrollRes.status).toBe(201);
			const { id: enrollmentId } = (await enrollRes.json()) as { id: string };

			const kernelRes = await app.request("/api/kernel", {
				headers: { "x-test-user": "teacher" },
			});
			expect(kernelRes.status).toBe(200);
			const snap = (await kernelRes.json()) as {
				enrollments: Array<{ id: string; status: string }>;
			};
			const enr = snap.enrollments.find((e) => e.id === enrollmentId);
			expect(enr?.status).toBe("active");
		});

		test("#570: GET /api/students reports portalLinked false before onboarding and true after onboarding; 409 includes portalLinked", async () => {
			const createRes = await app.request("/api/students", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					name: "Lan Portal Check",
					email: "lan-portal-570@test.local",
				}),
			});
			expect(createRes.status).toBe(201);
			const created: Record<string, unknown> = await createRes.json();
			expect(created.inviteEmailSent).toBe(true);
			const createdId = String(created.id);

			const listBefore = (await (
				await app.request("/api/students", {
					headers: { "x-test-user": "teacher" },
				})
			).json()) as Array<{ id: string; portalLinked?: boolean }>;
			expect(listBefore.find((s) => s.id === createdId)?.portalLinked).toBe(
				false,
			);

			const dupeBefore = await app.request("/api/students", {
				method: "POST",
				headers: teacherHeaders,
				body: JSON.stringify({
					name: "Lan Dup",
					email: "lan-portal-570@test.local",
				}),
			});
			expect(dupeBefore.status).toBe(409);
			const dupeBody: Record<string, unknown> = await dupeBefore.json();
			expect(dupeBody.existingStudentId).toBe(createdId);
			expect(dupeBody.portalLinked).toBe(false);

			await libsql
				.update(schema.student)
				.set({ onboardingCompletedAt: new Date() })
				.where(eq(schema.student.id, createdId));

			const listAfter = (await (
				await app.request("/api/students", {
					headers: { "x-test-user": "teacher" },
				})
			).json()) as Array<{ id: string; portalLinked?: boolean }>;
			expect(listAfter.find((s) => s.id === createdId)?.portalLinked).toBe(
				true,
			);
		});

		test("communication class hides level and assignment band scores across overview, class detail, and session detail", async () => {
			await libsql.insert(schema.classTable).values({
				id: "class-comm-1",
				orgId: "org-1",
				name: "Giao tiếp ứng dụng",
				level: "Band 7.0",
				type: "communication",
				skills: "[]",
				mode: "Online",
				schedule: '{"days":[0],"start":"19:00","end":"20:30"}',
				sessionsTotal: 8,
				sessionsDone: 1,
				status: "active",
				startDate: "2026-10-05",
			});
			await libsql.insert(schema.enrollment).values({
				id: "enr-comm-1",
				orgId: "org-1",
				classId: "class-comm-1",
				studentId: "student-1",
				status: "active",
			});
			await libsql.insert(schema.lesson).values({
				id: "les-comm-1",
				orgId: "org-1",
				classId: "class-comm-1",
				enrollmentId: "enr-comm-1",
				day: 0,
				time: "19:00",
				dur: 90,
				date: "2026-10-05",
				status: "completed",
				topic: "Small talk",
			});
			await libsql.insert(schema.assignmentPrompt).values({
				id: "prompt-comm-1",
				orgId: "org-1",
				task: "task2",
				genre: "",
				skill: "writing",
				part: "t2",
				type: "essay",
				title: "Prompt Giao tiếp",
				prompt: "Write a dialogue",
				status: "ready",
			});
			await libsql.insert(schema.classAssignment).values({
				id: "ca-comm-1",
				orgId: "org-1",
				classId: "class-comm-1",
				promptId: "prompt-comm-1",
				title: "Bài tập Giao tiếp 1",
				due: "2026-10-10",
				sessionDate: "2026-10-05",
			});
			await libsql.insert(schema.classAssignmentTarget).values({
				id: "cat-comm-1",
				orgId: "org-1",
				assignmentId: "ca-comm-1",
				studentId: "student-1",
				submittedAt: "2026-10-06T10:00:00.000Z",
			});
			const gradedAt = new Date("2026-10-07T10:00:00.000Z");
			await libsql.insert(schema.quizAttempt).values({
				id: "att-comm-1",
				orgId: "org-1",
				assignmentId: "ca-comm-1",
				studentId: "student-1",
				status: "submitted",
				questionsSnapshot: "[]",
				submittedAt: new Date("2026-10-06T10:00:00.000Z"),
				gradeScores: { task: 7, coherence: 7, lexical: 6.5, grammar: 6.5 },
				gradeFeedback: "Tốt",
				gradedAt,
			});

			const overviewRes = await app.request("/api/student/overview", {
				headers: { "x-test-user": "google-verified" },
			});
			expect(overviewRes.status).toBe(200);
			const overview = (await overviewRes.json()) as StudentOverview;
			const commClass = overview.classes.find((c) => c.id === "class-comm-1");
			expect(commClass?.type).toBe("communication");
			expect(commClass?.level).toBe("");
			const commOverviewAssignment = overview.assignments.find(
				(a) => a.id === "ca-comm-1",
			);
			expect(commOverviewAssignment?.classType).toBe("communication");
			expect(commOverviewAssignment?.scores).toBeNull();
			expect(commOverviewAssignment?.gradedAt).toBe(gradedAt.toISOString());

			const detailRes = await app.request("/api/student/classes/class-comm-1", {
				headers: { "x-test-user": "google-verified" },
			});
			expect(detailRes.status).toBe(200);
			const detail = (await detailRes.json()) as StudentClassDetail;
			expect(detail.class.type).toBe("communication");
			expect(detail.class.level).toBe("");
			const commDetailAssignment = detail.assignments.find(
				(a) => a.id === "ca-comm-1",
			);
			expect(commDetailAssignment?.classType).toBe("communication");
			expect(commDetailAssignment?.scores).toBeNull();
			expect(commDetailAssignment?.gradedAt).toBe(gradedAt.toISOString());

			const sessionRes = await app.request(
				"/api/student/classes/class-comm-1/sessions/2026-10-05",
				{ headers: { "x-test-user": "google-verified" } },
			);
			expect(sessionRes.status).toBe(200);
			const sessionDetail =
				(await sessionRes.json()) as StudentSessionDetailResponse;
			expect(sessionDetail.class.type).toBe("communication");
			expect(sessionDetail.class.level).toBe("");
			expect(sessionDetail.assignments[0]?.classType).toBe("communication");
			expect(sessionDetail.assignments[0]?.scores).toBeNull();
		});
	});

	describe("student class session progress parity across /overview, /classes/:classId, and /schedule (#1447)", () => {
		test("computes identical sessionsDone/sessionsTotal ignoring stale class.sessions_done across all 8 scenarios", async () => {
			await libsql.insert(schema.student).values({
				id: "student-peer-1447",
				orgId: "org-1",
				name: "Peer Student",
				email: "peer1447@test.local",
			});

			await libsql.insert(schema.classTable).values([
				{
					id: "cls-1447-upcoming",
					orgId: "org-1",
					name: "1447 Upcoming Only",
					sessionsDone: 99,
					sessionsTotal: 12,
					status: "active",
				},
				{
					id: "cls-1447-empty-active",
					orgId: "org-1",
					name: "1447 Empty Active",
					sessionsDone: 4,
					sessionsTotal: 6,
					status: "active",
				},
				{
					id: "cls-1447-empty-invited",
					orgId: "org-1",
					name: "1447 Empty Invited",
					sessionsDone: 7,
					sessionsTotal: 8,
					status: "active",
				},
				{
					id: "cls-1447-manual-zero",
					orgId: "org-1",
					name: "1447 Manual Zero",
					sessionsDone: 3,
					sessionsTotal: 0,
					schedulingMode: "manual",
					status: "active",
				},
				{
					id: "cls-1447-mixed",
					orgId: "org-1",
					name: "1447 Mixed Status",
					sessionsDone: 0,
					sessionsTotal: 20,
					status: "active",
				},
				{
					id: "cls-1447-holiday",
					orgId: "org-1",
					name: "1447 Holiday Shift",
					sessionsDone: 0,
					sessionsTotal: 20,
					status: "active",
				},
				{
					id: "cls-1447-excused-shift",
					orgId: "org-1",
					name: "1447 Excused Shift",
					sessionsDone: 0,
					sessionsTotal: 20,
					status: "active",
				},
				{
					id: "cls-1447-paused",
					orgId: "org-1",
					name: "1447 Paused Class",
					sessionsDone: 0,
					sessionsTotal: 20,
					status: "paused",
				},
				{
					id: "cls-1447-legacy",
					orgId: "org-1",
					name: "1447 Legacy Undated",
					sessionsDone: 88,
					sessionsTotal: 20,
					status: "active",
				},
			]);

			await libsql.insert(schema.enrollment).values([
				{
					id: "enr-1447-upcoming",
					orgId: "org-1",
					classId: "cls-1447-upcoming",
					studentId: "student-1",
					status: "active",
				},
				{
					id: "enr-1447-empty-active",
					orgId: "org-1",
					classId: "cls-1447-empty-active",
					studentId: "student-1",
					status: "active",
				},
				{
					id: "enr-1447-empty-invited",
					orgId: "org-1",
					classId: "cls-1447-empty-invited",
					studentId: "student-1",
					status: "invited",
				},
				{
					id: "enr-1447-manual-zero",
					orgId: "org-1",
					classId: "cls-1447-manual-zero",
					studentId: "student-1",
					status: "active",
				},
				{
					id: "enr-1447-mixed",
					orgId: "org-1",
					classId: "cls-1447-mixed",
					studentId: "student-1",
					status: "active",
				},
				// Peer student in the same mixed class: must NOT affect student-1 counts
				{
					id: "enr-1447-mixed-peer",
					orgId: "org-1",
					classId: "cls-1447-mixed",
					studentId: "student-peer-1447",
					status: "active",
				},
				{
					id: "enr-1447-holiday",
					orgId: "org-1",
					classId: "cls-1447-holiday",
					studentId: "student-1",
					status: "active",
				},
				{
					id: "enr-1447-excused-shift",
					orgId: "org-1",
					classId: "cls-1447-excused-shift",
					studentId: "student-1",
					status: "active",
				},
				{
					id: "enr-1447-paused",
					orgId: "org-1",
					classId: "cls-1447-paused",
					studentId: "student-1",
					status: "active",
				},
				{
					id: "enr-1447-legacy",
					orgId: "org-1",
					classId: "cls-1447-legacy",
					studentId: "student-1",
					status: "active",
				},
			]);

			const row = (
				id: string,
				classId: string,
				enrollmentId: string,
				date: string | null,
				status: string,
				attendance: string | null = null,
				day = 1,
			) => ({
				id,
				orgId: "org-1",
				classId,
				enrollmentId,
				day,
				time: "19:00",
				dur: 90,
				date,
				status,
				attendance,
				topic: id,
			});

			await libsql.insert(schema.lesson).values([
				// 1. 0 held, 5 upcoming (DB has stale sessionsDone=99) => 0/5
				row(
					"l1447-up-1",
					"cls-1447-upcoming",
					"enr-1447-upcoming",
					"2099-02-01",
					"upcoming",
				),
				row(
					"l1447-up-2",
					"cls-1447-upcoming",
					"enr-1447-upcoming",
					"2099-02-03",
					"upcoming",
				),
				row(
					"l1447-up-3",
					"cls-1447-upcoming",
					"enr-1447-upcoming",
					"2099-02-05",
					"upcoming",
				),
				row(
					"l1447-up-4",
					"cls-1447-upcoming",
					"enr-1447-upcoming",
					"2099-02-08",
					"upcoming",
				),
				row(
					"l1447-up-5",
					"cls-1447-upcoming",
					"enr-1447-upcoming",
					"2099-02-10",
					"upcoming",
				),

				// 2. Stray lesson on invited enrollment MUST be ignored => fallback 0/8
				row(
					"l1447-inv-stray",
					"cls-1447-empty-invited",
					"enr-1447-empty-invited",
					"2026-11-01",
					"completed",
					"present",
				),

				// 3. Mixed: present, late, unexcused, absent(excused), absent(null), cancelled, upcoming => held=5, total=7
				row(
					"l1447-mix-1",
					"cls-1447-mixed",
					"enr-1447-mixed",
					"2026-11-01",
					"completed",
					"present",
				),
				row(
					"l1447-mix-2",
					"cls-1447-mixed",
					"enr-1447-mixed",
					"2026-11-03",
					"completed",
					"late",
				),
				row(
					"l1447-mix-3",
					"cls-1447-mixed",
					"enr-1447-mixed",
					"2026-11-05",
					"completed",
					"unexcused",
				),
				row(
					"l1447-mix-4",
					"cls-1447-mixed",
					"enr-1447-mixed",
					"2026-11-07",
					"absent",
					"excused",
				),
				row(
					"l1447-mix-5",
					"cls-1447-mixed",
					"enr-1447-mixed",
					"2026-11-09",
					"absent",
					null,
				),
				row(
					"l1447-mix-6",
					"cls-1447-mixed",
					"enr-1447-mixed",
					"2026-11-11",
					"cancelled",
					null,
				),
				row(
					"l1447-mix-7",
					"cls-1447-mixed",
					"enr-1447-mixed",
					"2099-03-01",
					"upcoming",
					null,
				),

				// 8. Peer student in same class: extra completed + absent + excused_shift
				row(
					"l1447-peer-1",
					"cls-1447-mixed",
					"enr-1447-mixed-peer",
					"2026-11-01",
					"completed",
					"present",
				),
				row(
					"l1447-peer-2",
					"cls-1447-mixed",
					"enr-1447-mixed-peer",
					"2026-11-03",
					"absent",
					"excused_shift",
				),
				row(
					"l1447-peer-3",
					"cls-1447-mixed",
					"enr-1447-mixed-peer",
					"2026-11-05",
					"completed",
					"present",
				),
				row(
					"l1447-peer-4",
					"cls-1447-mixed",
					"enr-1447-mixed-peer",
					"2026-11-07",
					"completed",
					"present",
				),

				// 4. Holiday + makeup (upcoming & completed) => holiday excluded: held=2, total=3
				row(
					"l1447-hol-1",
					"cls-1447-holiday",
					"enr-1447-holiday",
					"2026-11-01",
					"completed",
					"present",
				),
				row(
					"l1447-hol-2",
					"cls-1447-holiday",
					"enr-1447-holiday",
					"2026-11-03",
					"holiday",
					null,
				),
				row(
					"l1447-hol-3",
					"cls-1447-holiday",
					"enr-1447-holiday",
					"2026-11-05",
					"completed",
					"late",
				),
				row(
					"l1447-hol-4",
					"cls-1447-holiday",
					"enr-1447-holiday",
					"2099-03-10",
					"upcoming",
					null,
				),

				// 5. excused_shift + makeup (upcoming & completed) => excused_shift excluded: held=2, total=3
				row(
					"l1447-sh-1",
					"cls-1447-excused-shift",
					"enr-1447-excused-shift",
					"2026-11-01",
					"absent",
					"excused_shift",
				),
				row(
					"l1447-sh-2",
					"cls-1447-excused-shift",
					"enr-1447-excused-shift",
					"2026-11-03",
					"completed",
					"present",
				),
				row(
					"l1447-sh-3",
					"cls-1447-excused-shift",
					"enr-1447-excused-shift",
					"2026-11-05",
					"absent",
					"excused",
				),
				row(
					"l1447-sh-4",
					"cls-1447-excused-shift",
					"enr-1447-excused-shift",
					"2099-03-15",
					"upcoming",
					null,
				),

				// 6. Paused class: 2 completed + 3 upcoming => 2/5 even on /schedule
				row(
					"l1447-p-1",
					"cls-1447-paused",
					"enr-1447-paused",
					"2026-11-01",
					"completed",
					"present",
				),
				row(
					"l1447-p-2",
					"cls-1447-paused",
					"enr-1447-paused",
					"2026-11-03",
					"completed",
					"late",
				),
				row(
					"l1447-p-3",
					"cls-1447-paused",
					"enr-1447-paused",
					"2099-04-01",
					"upcoming",
					null,
				),
				row(
					"l1447-p-4",
					"cls-1447-paused",
					"enr-1447-paused",
					"2099-04-03",
					"upcoming",
					null,
				),
				row(
					"l1447-p-5",
					"cls-1447-paused",
					"enr-1447-paused",
					"2099-04-05",
					"upcoming",
					null,
				),

				// 7. Legacy undated class: 1 completed + 1 absent + 1 cancelled + 1 upcoming => 2/4
				row(
					"l1447-leg-1",
					"cls-1447-legacy",
					"enr-1447-legacy",
					null,
					"completed",
					"present",
					1,
				),
				row(
					"l1447-leg-2",
					"cls-1447-legacy",
					"enr-1447-legacy",
					null,
					"absent",
					"excused",
					3,
				),
				row(
					"l1447-leg-3",
					"cls-1447-legacy",
					"enr-1447-legacy",
					null,
					"cancelled",
					null,
					1,
				),
				row(
					"l1447-leg-4",
					"cls-1447-legacy",
					"enr-1447-legacy",
					null,
					"upcoming",
					null,
					3,
				),
			]);

			const [overviewRes, scheduleRes] = await Promise.all([
				app.request("/api/student/overview", {
					headers: { "x-test-user": "google-verified" },
				}),
				app.request("/api/student/schedule", {
					headers: { "x-test-user": "google-verified" },
				}),
			]);
			expect(overviewRes.status).toBe(200);
			expect(scheduleRes.status).toBe(200);

			const overview = (await overviewRes.json()) as StudentOverview;
			const schedule = (await scheduleRes.json()) as StudentScheduleResponse;

			const expectedActive: ReadonlyArray<{
				classId: string;
				sessionsDone: number;
				sessionsTotal: number;
			}> = [
				{ classId: "cls-1447-upcoming", sessionsDone: 0, sessionsTotal: 5 },
				{ classId: "cls-1447-empty-active", sessionsDone: 0, sessionsTotal: 6 },
				{ classId: "cls-1447-manual-zero", sessionsDone: 0, sessionsTotal: 0 },
				{ classId: "cls-1447-mixed", sessionsDone: 5, sessionsTotal: 7 },
				{ classId: "cls-1447-holiday", sessionsDone: 2, sessionsTotal: 3 },
				{
					classId: "cls-1447-excused-shift",
					sessionsDone: 2,
					sessionsTotal: 3,
				},
				{ classId: "cls-1447-paused", sessionsDone: 2, sessionsTotal: 5 },
				{ classId: "cls-1447-legacy", sessionsDone: 2, sessionsTotal: 4 },
			];

			for (const exp of expectedActive) {
				const ovCls = overview.classes.find((c) => c.id === exp.classId);
				const schCls = schedule.classes.find((c) => c.id === exp.classId);
				const detailRes = await app.request(
					`/api/student/classes/${exp.classId}`,
					{ headers: { "x-test-user": "google-verified" } },
				);
				expect(detailRes.status).toBe(200);
				const detail = (await detailRes.json()) as StudentClassDetail;

				expect(
					{
						id: exp.classId,
						sessionsDone: ovCls?.sessionsDone,
						sessionsTotal: ovCls?.sessionsTotal,
					},
					`overview mismatch for ${exp.classId}`,
				).toEqual({
					id: exp.classId,
					sessionsDone: exp.sessionsDone,
					sessionsTotal: exp.sessionsTotal,
				});
				expect(
					{
						id: exp.classId,
						sessionsDone: detail.class.sessionsDone,
						sessionsTotal: detail.class.sessionsTotal,
					},
					`detail mismatch for ${exp.classId}`,
				).toEqual({
					id: exp.classId,
					sessionsDone: exp.sessionsDone,
					sessionsTotal: exp.sessionsTotal,
				});
				expect(
					{
						id: exp.classId,
						sessionsDone: schCls?.sessionsDone,
						sessionsTotal: schCls?.sessionsTotal,
					},
					`schedule mismatch for ${exp.classId}`,
				).toEqual({
					id: exp.classId,
					sessionsDone: exp.sessionsDone,
					sessionsTotal: exp.sessionsTotal,
				});
			}

			// Invited enrollment on /overview falls back to 0 / class.sessionsTotal
			const invitedOverview = overview.classes.find(
				(c) => c.id === "cls-1447-empty-invited",
			);
			expect(invitedOverview?.sessionsDone).toBe(0);
			expect(invitedOverview?.sessionsTotal).toBe(8);
		});
	});
});
