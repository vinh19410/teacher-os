import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test, vi } from "vitest";
import { createAuth } from "./index";
import type { Mailer } from "./mail/mailer";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url),
);

const TEST_ORIGIN = "http://localhost:3000";

async function setupTestAuth(mailer: Mailer) {
	const client = createClient({ url: "file::memory:" });
	const libsql = drizzle(client, { schema });
	await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });

	return createAuth({
		db: libsql,
		corsOrigin: TEST_ORIGIN,
		studentOrigins: [],
		secret: "test-secret-0123456789abcdef0123456789abcdef",
		baseURL: TEST_ORIGIN,
		googleClientId: "test-dummy",
		googleClientSecret: "test-dummy",
		mailer,
	});
}

describe("auth email verification wiring", () => {
	test("sign-up triggers mailer.send exactly once with user email and verification subject", async () => {
		const sendSpy = vi.fn().mockResolvedValue(undefined);
		const mailer: Mailer = { send: sendSpy };
		const auth = await setupTestAuth(mailer);

		const email = "student-test-1@example.com";
		const res = await auth.handler(
			new Request(`${TEST_ORIGIN}/api/auth/sign-up/email`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: TEST_ORIGIN,
				},
				body: JSON.stringify({
					name: "Student One",
					email,
					password: "password123",
				}),
			}),
		);

		expect(res.status).toBe(200);
		expect(sendSpy).toHaveBeenCalledTimes(1);
		const callArg = sendSpy.mock.calls[0][0];
		expect(callArg.to).toBe(email);
		expect(callArg.subject).toContain("Xác thực");
		expect(callArg.html).toContain("Xác thực email");
	});

	test("sign-up fails open when mailer.send rejects", async () => {
		const consoleErrorSpy = vi
			.spyOn(console, "error")
			.mockImplementation(() => {});
		const sendSpy = vi
			.fn()
			.mockRejectedValue(new Error("Mailer network timeout"));
		const mailer: Mailer = { send: sendSpy };
		const auth = await setupTestAuth(mailer);

		const email = "student-failopen@example.com";
		const res = await auth.handler(
			new Request(`${TEST_ORIGIN}/api/auth/sign-up/email`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: TEST_ORIGIN,
				},
				body: JSON.stringify({
					name: "Student Failopen",
					email,
					password: "password123",
				}),
			}),
		);

		// D3: Fail-open on sign-up — sign-up still succeeds
		expect(res.status).toBe(200);
		expect(sendSpy).toHaveBeenCalledTimes(1);
		expect(consoleErrorSpy).toHaveBeenCalled();

		consoleErrorSpy.mockRestore();
	});

	test("resend verification email endpoint propagates error when mailer.send rejects", async () => {
		const sendSpy = vi
			.fn()
			.mockResolvedValueOnce(undefined) // sign-up succeeds
			.mockRejectedValueOnce(new Error("Resend rate limit exceeded")); // resend fails
		const mailer: Mailer = { send: sendSpy };
		const auth = await setupTestAuth(mailer);

		const email = "student-resend-fail@example.com";
		// 1. Sign up user
		const signUpRes = await auth.handler(
			new Request(`${TEST_ORIGIN}/api/auth/sign-up/email`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: TEST_ORIGIN,
				},
				body: JSON.stringify({
					name: "Student Resend",
					email,
					password: "password123",
				}),
			}),
		);
		expect(signUpRes.status).toBe(200);
		expect(sendSpy).toHaveBeenCalledTimes(1);

		// 2. Call send-verification-email on the same auth instance
		const res = await auth.handler(
			new Request(`${TEST_ORIGIN}/api/auth/send-verification-email`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: TEST_ORIGIN,
				},
				body: JSON.stringify({
					email,
					callbackURL: `${TEST_ORIGIN}/login`,
				}),
			}),
		);

		// Must propagate error — not swallow (so client UI can display error)
		expect(res.status).not.toBe(200);
		expect(sendSpy).toHaveBeenCalledTimes(2);
	});

	test("student Email+Password sign-up creates no student row while unverified, and auto-provisions into teacher's active org on verify-email (#716)", async () => {
		const client = createClient({ url: "file::memory:" });
		const libsql = drizzle(client, { schema });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });

		const apiOrigin = "http://api.test";
		const teacherOrigin = "http://teacher.test";
		const studentOrigin = "http://student.test";

		// Earlier empty org (e.g. lead seed org) must be skipped in favor of teacher's active org
		await libsql.insert(schema.organization).values([
			{ id: "org-empty-early", name: "Empty Org", createdAt: new Date(1000) },
			{
				id: "org-teacher-active",
				name: "Teacher Active Org",
				createdAt: new Date(2000),
			},
		]);
		await libsql.insert(schema.user).values({
			id: "u-teacher-owner",
			name: "Owner Teacher",
			email: "owner@example.com",
			emailVerified: true,
			role: "teacher",
		});
		await libsql.insert(schema.membership).values({
			id: "mem-owner",
			orgId: "org-teacher-active",
			userId: "u-teacher-owner",
			role: "teacher",
		});

		const sendSpy = vi.fn().mockResolvedValue(undefined);
		const auth = createAuth({
			db: libsql,
			corsOrigin: [teacherOrigin, studentOrigin],
			studentOrigins: [studentOrigin],
			teacherEmails: ["owner@example.com"],
			secret: "test-secret-0123456789abcdef0123456789abcdef",
			baseURL: apiOrigin,
			googleClientId: "test-dummy",
			googleClientSecret: "test-dummy",
			mailer: { send: sendSpy },
		});

		const email = "verify-student@example.com";
		await libsql.insert(schema.studentInvitation).values({
			id: "inv-verify-1",
			orgId: "org-teacher-active",
			inviterUserId: "u-teacher-owner",
			email,
			status: "pending",
		});

		const signUpRes = await auth.handler(
			new Request(`${apiOrigin}/api/auth/sign-up/email`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: studentOrigin,
				},
				body: JSON.stringify({
					name: "Verify Student",
					email,
					password: "password123",
					callbackURL: `${studentOrigin}/login`,
				}),
			}),
		);
		expect(signUpRes.status).toBe(200);
		expect(sendSpy).toHaveBeenCalledTimes(1);

		// Before email verification: user exists with emailVerified=false and NO student row
		const [unverifiedUser] = await libsql
			.select()
			.from(schema.user)
			.where(eq(schema.user.email, email));
		expect(unverifiedUser?.emailVerified).toBe(false);
		expect(unverifiedUser?.role).toBe("student");
		const studentsBefore = await libsql.select().from(schema.student);
		expect(studentsBefore).toHaveLength(0);

		// Extract verification link and trigger /api/auth/verify-email
		const emailText = String(sendSpy.mock.calls[0]?.[0]?.text ?? "");
		const verifyUrl = emailText.match(/https?:\/\/\S+/)?.[0];
		expect(verifyUrl).toBeTruthy();

		const verifyRes = await auth.handler(new Request(verifyUrl as string));
		expect(verifyRes.status).toBe(302);
		expect(verifyRes.headers.get("location")).toBe(`${studentOrigin}/login`);

		// After verification: student row is immediately provisioned in teacher's active org
		const [verifiedUser] = await libsql
			.select()
			.from(schema.user)
			.where(eq(schema.user.email, email));
		expect(verifiedUser?.emailVerified).toBe(true);

		const studentsAfter = await libsql.select().from(schema.student);
		expect(studentsAfter).toHaveLength(1);
		expect(studentsAfter[0]).toMatchObject({
			orgId: "org-teacher-active",
			name: "Verify Student",
			email,
		});

		const [acceptedInvitation] = await libsql
			.select()
			.from(schema.studentInvitation)
			.where(eq(schema.studentInvitation.id, "inv-verify-1"));
		expect(acceptedInvitation?.status).toBe("accepted");
	});

	test("all Email OTP endpoints are disabled (return 404 across student, teacher, and no-origin requests)", async () => {
		const client = createClient({ url: "file::memory:" });
		const libsql = drizzle(client, { schema });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });

		const apiOrigin = "http://api.test";
		const teacherOrigin = "http://teacher.test";
		const studentOrigin = "http://student.test";
		const auth = createAuth({
			db: libsql,
			corsOrigin: [teacherOrigin, studentOrigin],
			studentOrigins: [studentOrigin],
			secret: "test-secret-0123456789abcdef0123456789abcdef",
			baseURL: apiOrigin,
			googleClientId: "test-dummy",
			googleClientSecret: "test-dummy",
			mailer: { send: vi.fn().mockResolvedValue(undefined) },
		});

		const otpPaths = [
			"/api/auth/email-otp/send-verification-otp",
			"/api/auth/sign-in/email-otp",
			"/api/auth/email-otp/request-password-reset",
			"/api/auth/email-otp/reset-password",
			"/api/auth/forget-password/email-otp",
			"/api/auth/email-otp/change-email",
			"/api/auth/email-otp/request-email-change",
			"/api/auth/email-otp/verify-email",
			"/api/auth/email-otp/check-verification-otp",
		];

		const origins: Array<string | null> = [studentOrigin, teacherOrigin, null];

		for (const path of otpPaths) {
			for (const origin of origins) {
				const headers: Record<string, string> = {
					"content-type": "application/json",
				};
				if (origin) headers.origin = origin;

				const res = await auth.handler(
					new Request(`${apiOrigin}${path}`, {
						method: "POST",
						headers,
						body: JSON.stringify({
							email: "student@example.com",
							otp: "123456",
							type: "sign-in",
						}),
					}),
				);
				expect(res.status, `${origin ?? "no-origin"} ${path}`).toBe(404);
			}
		}
	});
});
