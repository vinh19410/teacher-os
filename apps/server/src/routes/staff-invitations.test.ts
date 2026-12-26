import {
	STAFF_INVITATION_ERROR_CODES as CODES,
	STAFF_INVITATION_ERROR_MESSAGES,
	staffInvitationAcceptResponseSchema,
	staffInvitationLookupResponseSchema,
} from "@teacher-os/api/center-contracts";
import type { KernelSnapshot } from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Db } from "../app";
import {
	ORG_DATA_TABLES,
	STUDENT_DATA_TABLES,
} from "../lib/access/org-footprint";
import { acceptStaffInvitation } from "../lib/access/staff-invitation-acceptance";
import { createStaffInvitationToken } from "../lib/access/staff-invitation-token";
import {
	ADMIN_EMAIL,
	type CenterHarness,
	createCenterHarness,
} from "../lib/center-test-fixtures";
import { ensureDefaultCourseCatalog } from "../lib/course-catalog";
import { ensureWallet } from "../lib/credits/wallet";
import { ensureDefaultMessageTemplates } from "../lib/message-templates";
import { STAFF_INVITATION_RATE_LIMIT } from "./staff-invitations";

const EMAIL = "guest@example.com";
let h: CenterHarness;

beforeEach(async () => {
	h = await createCenterHarness();
	await h.addCenter("center-a");
	await h.addCenter("center-b");
});
afterEach(() => h.close());

async function bodyOf(res: Response) {
	return (await res.json()) as Record<string, unknown>;
}

async function expectRefused(
	res: Response,
	status: number,
	code: (typeof CODES)[keyof typeof CODES],
) {
	const body = await bodyOf(res);
	expect([res.status, body.code]).toEqual([status, code]);
	expect(body.error).toBe(STAFF_INVITATION_ERROR_MESSAGES[code]);
}

const membershipsOf = (userId: string) =>
	h.db
		.select()
		.from(schema.membership)
		.where(eq(schema.membership.userId, userId));

async function roleOf(userId: string) {
	const [row] = await h.db
		.select({ role: schema.user.role })
		.from(schema.user)
		.where(eq(schema.user.id, userId));
	return row?.role;
}

async function statusOf(invitationId: string) {
	const [row] = await h.db
		.select({ status: schema.staffInvitation.status })
		.from(schema.staffInvitation)
		.where(eq(schema.staffInvitation.id, invitationId));
	return row?.status;
}

/** Từ chối thì không có gì được đổi: vai trò, tư cách thành viên, lời mời. */
async function expectNothingRaised(
	userId: string,
	invitationId: string,
	role: string,
	orgIds: string[] = [],
) {
	expect(await roleOf(userId)).toBe(role);
	expect((await membershipsOf(userId)).map((m) => m.orgId)).toEqual(orgIds);
	expect(await statusOf(invitationId)).toBe("pending");
}

describe("accepting a staff invitation", () => {
	test("puts a new account into the inviting center with the invited role", async () => {
		await h.addUser("guest", { role: "student" });
		const { id, token } = await h.invite(EMAIL, "center-a", { role: "owner" });

		const res = await h.accept("guest", token);

		expect(res.status).toBe(200);
		expect(staffInvitationAcceptResponseSchema.parse(await res.json())).toEqual(
			{
				orgId: "center-a",
				centerName: "Trung tâm center-a",
				role: "owner",
				redirectTo: "/teacher",
				signInMethodsCleared: true,
			},
		);
		expect(await roleOf("guest")).toBe("teacher");
		expect(await membershipsOf("guest")).toMatchObject([
			{ orgId: "center-a", role: "owner" },
		]);
		expect(await statusOf(id)).toBe("accepted");

		// Vào được app giáo viên dù không có trong danh sách email.
		const kernel = await h.request("guest", "/api/kernel");
		expect(kernel.status).toBe(200);
		expect(((await kernel.json()) as KernelSnapshot).viewer).toMatchObject({
			role: "owner",
			centerName: "Trung tâm center-a",
		});
	});

	test("signing up with an invited email raises nothing before acceptance", async () => {
		await h.addUser("guest", { role: "student" });
		const { id } = await h.invite(EMAIL, "center-a");

		expect((await h.request("guest", "/api/kernel")).status).toBe(403);
		await expectNothingRaised("guest", id, "student");
	});

	describe("the invited person's student profiles", () => {
		const profile = {
			id: "blank",
			orgId: "intake",
			name: "Guest",
			email: EMAIL,
		};
		const profileIds = async () =>
			(await h.db.select({ id: schema.student.id }).from(schema.student)).map(
				(row) => row.id,
			);

		beforeEach(async () => {
			await h.addCenter("intake", { isDefaultIntake: true });
			await h.addUser("guest", { role: "student" });
		});

		test("clears the blank one that self-registration created", async () => {
			await h.db
				.insert(schema.student)
				.values([profile, { ...profile, id: "other", email: "o@example.com" }]);
			const { token } = await h.invite(EMAIL, "center-a");
			expect((await h.accept("guest", token)).status).toBe(200);
			expect(await profileIds()).toEqual(["other"]);
		});

		test("clears the blank one in a center that invited them to study", async () => {
			await h.addUser("inviter");
			await h.db.insert(schema.studentInvitation).values({
				id: "study",
				orgId: "center-b",
				inviterUserId: "inviter",
				email: EMAIL,
				status: "accepted",
			});
			await h.db
				.insert(schema.student)
				.values({ ...profile, orgId: "center-b" });
			const { token } = await h.invite(EMAIL, "center-a");
			expect((await h.accept("guest", token)).status).toBe(200);
			expect(await profileIds()).toEqual([]);
		});

		test("keeps a blank one that another center entered, and still works", async () => {
			await h.db
				.insert(schema.student)
				.values({ ...profile, orgId: "center-b" });
			const { token } = await h.invite(EMAIL, "center-a");
			expect((await h.accept("guest", token)).status).toBe(200);
			expect(await profileIds()).toEqual(["blank"]);

			// Hồ sơ còn lại không cản việc vào app giáo viên và không mở cổng học viên.
			expect((await h.request("guest", "/api/kernel")).status).toBe(200);
			expect((await h.request("guest", "/api/student/me")).status).toBe(403);
			// Nó cũng không bị coi là đang học hay là dữ liệu riêng của người này.
			const next = await h.invite(EMAIL, "intake");
			expect(await (await h.lookup("guest", next.token)).json()).toMatchObject({
				reason: { code: CODES.OTHER_CENTER },
			});
			await h.db.delete(schema.membership);
			expect(await (await h.lookup("guest", next.token)).json()).toMatchObject({
				state: "ready",
			});
		});

		test("keeps one entered by hand before the account existed", async () => {
			await h.db
				.insert(schema.student)
				.values({ ...profile, createdAt: new Date(1) });
			const { token } = await h.invite(EMAIL, "center-a");
			expect((await h.accept("guest", token)).status).toBe(200);
			expect(await profileIds()).toEqual(["blank"]);
		});

		test.each([
			["a phone number", { phone: "0900000000" }],
			["a note from onboarding", { onboardingCompletedAt: new Date(1) }],
		])("keeps one that has %s", async (_label, extra) => {
			await h.db.insert(schema.student).values({ ...profile, ...extra });
			const { token } = await h.invite(EMAIL, "center-a");
			expect((await h.accept("guest", token)).status).toBe(200);
			expect(await profileIds()).toEqual(["blank"]);
		});

		test.each(["/api/student/me", "/api/student/orgs"])(
			"%s with a context cached before acceptance does not recreate one",
			async (path) => {
				const first = await h.request("guest", path);
				expect(first.status).toBe(200);
				const cached = h.apiCtxFrom(first) ?? "";
				expect(cached.length).toBeGreaterThan(50);
				expect(await profileIds()).toHaveLength(1);

				const { token } = await h.invite(EMAIL, "center-a");
				expect((await h.accept("guest", token)).status).toBe(200);
				await h.request("guest", path, { cookie: cached });
				expect(await profileIds()).toEqual([]);
			},
		);
	});

	test("replaces an empty own organization, seeded defaults included", async () => {
		await h.addUser("guest");
		await h.addOrg("own");
		await h.addMember("guest", "own", "teacher", new Date(1));
		// Ba nhóm dòng mặc định mà hệ thống tự tạo khi giáo viên chỉ mở trang.
		await ensureDefaultCourseCatalog(h.db, "own");
		await ensureDefaultMessageTemplates(h.db, "own");
		await ensureWallet(h.db, "own");
		expect(await h.db.select().from(schema.course)).not.toHaveLength(0);
		expect(await h.db.select().from(schema.messageTemplate)).not.toHaveLength(
			0,
		);
		expect(await h.db.select().from(schema.creditWallet)).toHaveLength(1);
		const { token } = await h.invite(EMAIL, "center-a");

		expect((await h.accept("guest", token)).status).toBe(200);
		expect((await membershipsOf("guest")).map((m) => m.orgId)).toEqual([
			"center-a",
		]);
	});
});

describe("who cannot accept", () => {
	async function studyingAs(kind: "enrollment" | "package" | "invoice") {
		await h.addUser("guest", { role: "student" });
		await h.db
			.insert(schema.student)
			.values({ id: "st", orgId: "center-b", name: "Guest", email: EMAIL });
		await h.db
			.insert(schema.classTable)
			.values({ id: "cls", orgId: "center-b", name: "Lớp" });
		if (kind === "enrollment") {
			await h.db.insert(schema.enrollment).values({
				id: "en",
				orgId: "center-b",
				studentId: "st",
				classId: "cls",
				status: "ended",
			});
		} else if (kind === "package") {
			await h.db.insert(schema.sessionPackage).values({
				id: "sp",
				orgId: "center-b",
				studentId: "st",
				total: 10,
			});
		} else {
			await h.db.insert(schema.invoice).values({
				id: "iv",
				orgId: "center-b",
				studentId: "st",
				amount: 100,
			});
		}
	}

	test.each(["enrollment", "package", "invoice"] as const)(
		"a student who has an %s, in any center",
		async (kind) => {
			await studyingAs(kind);
			const { id, token } = await h.invite(EMAIL, "center-a");

			await expectRefused(
				await h.accept("guest", token),
				409,
				CODES.STUDENT_STUDYING,
			);
			await expectNothingRaised("guest", id, "student");
			expect(await h.db.select().from(schema.student)).toHaveLength(1);
		},
	);

	test.each([
		[
			"a class",
			() =>
				h.db
					.insert(schema.classTable)
					.values({ id: "c", orgId: "own", name: "Lớp" }),
		],
		[
			"a student",
			() =>
				h.db
					.insert(schema.student)
					.values({ id: "s", orgId: "own", name: "Học viên" }),
		],
		[
			"another member",
			async () => {
				await h.addUser("colleague");
				await h.addMember("colleague", "own", "teacher");
			},
		],
		[
			"an edited default message template",
			async () => {
				await ensureDefaultMessageTemplates(h.db, "own");
				await h.db.run(
					sql`UPDATE message_template SET updated_at = created_at + 1
						WHERE rowid = (SELECT min(rowid) FROM message_template)`,
				);
			},
		],
		[
			"a course of their own",
			async () => {
				await h.db.insert(schema.courseCategory).values({
					id: "my-category",
					orgId: "own",
					name: "Nhóm riêng",
				});
			},
		],
		[
			"spent credits",
			async () => {
				await ensureWallet(h.db, "own");
				await h.db.update(schema.creditWallet).set({ balance: 29 });
			},
		],
	])("a teacher whose own organization has %s", async (_label, addData) => {
		await h.addUser("guest");
		await h.addOrg("own");
		await h.addMember("guest", "own", "teacher");
		await addData();
		const { id, token } = await h.invite(EMAIL, "center-a");

		await expectRefused(
			await h.accept("guest", token),
			409,
			CODES.OWN_CENTER_HAS_DATA,
		);
		await expectNothingRaised("guest", id, "teacher", ["own"]);
	});

	test("counts every organization table as data except known bookkeeping", () => {
		const orgTables = [...ORG_DATA_TABLES];
		for (const name of [
			"class",
			"student",
			"assignment",
			"enrollment",
			"lead",
			"invoice",
			"vocab_group",
			"syllabus",
			"material",
		]) {
			expect(orgTables).toContain(name);
		}
		for (const name of ["membership", "mcp_token", "course_catalog_seed"]) {
			expect(orgTables).not.toContain(name);
		}
		expect([...STUDENT_DATA_TABLES]).toEqual(
			expect.arrayContaining(["enrollment", "quiz_attempt"]),
		);
	});

	test("a platform admin, by role or by the configured list", async () => {
		await h.addUser("guest", { role: "admin" });
		const byRole = await h.invite(EMAIL, "center-a");
		await expectRefused(
			await h.accept("guest", byRole.token),
			409,
			CODES.ADMIN_ACCOUNT,
		);
		await expectNothingRaised("guest", byRole.id, "admin");

		await h.addUser("boss", { role: "teacher", email: ADMIN_EMAIL });
		const byList = await h.invite(ADMIN_EMAIL, "center-a");
		await expectRefused(
			await h.accept("boss", byList.token),
			409,
			CODES.ADMIN_ACCOUNT,
		);
	});

	test("a member of this center or of another one", async () => {
		await h.addUser("guest");
		await h.addMember("guest", "center-a", "class_teacher");
		const same = await h.invite(EMAIL, "center-a", { role: "owner" });
		const other = await h.invite(EMAIL, "center-b", { role: "owner" });

		await expectRefused(
			await h.accept("guest", same.token),
			409,
			CODES.ALREADY_MEMBER,
		);
		await expectRefused(
			await h.accept("guest", other.token),
			409,
			CODES.OTHER_CENTER,
		);
		expect(await membershipsOf("guest")).toMatchObject([
			{ orgId: "center-a", role: "class_teacher" },
		]);
	});

	test("nobody signed in, a different account, or an unverified email", async () => {
		const { id, token } = await h.invite(EMAIL, "center-a");
		await expectRefused(
			await h.accept(null, token),
			401,
			CODES.SIGN_IN_REQUIRED,
		);
		await h.addUser("stranger");
		await expectRefused(
			await h.accept("stranger", token),
			403,
			CODES.WRONG_ACCOUNT,
		);
		await h.addUser("guest", { role: "student", emailVerified: false });
		await expectRefused(
			await h.accept("guest", token),
			403,
			CODES.EMAIL_UNVERIFIED,
		);
		await expectNothingRaised("guest", id, "student");
		await expectNothingRaised("stranger", id, "teacher");
	});

	test("an unverified email even when the stage reports everyone as verified", async () => {
		h.close();
		h = await createCenterHarness({ assumeEmailVerified: true });
		await h.addCenter("center-a");
		await h.addUser("guest", { role: "student", emailVerified: false });
		const { token } = await h.invite(EMAIL, "center-a");
		await expectRefused(
			await h.accept("guest", token),
			403,
			CODES.EMAIL_UNVERIFIED,
		);
	});
});

describe("the link itself", () => {
	beforeEach(() => h.addUser("guest", { role: "student" }));

	test("works once", async () => {
		const { token } = await h.invite(EMAIL, "center-a");
		expect((await h.accept("guest", token)).status).toBe(200);
		await expectRefused(await h.accept("guest", token), 410, CODES.USED);
		await expectRefused(await h.lookup("guest", token), 410, CODES.USED);
		expect(await membershipsOf("guest")).toHaveLength(1);
	});

	test("fails when expired, revoked, unknown, or its center is inactive", async () => {
		const expired = await h.invite(EMAIL, "center-a", {
			expiresAt: new Date(h.clock.now),
		});
		await expectRefused(
			await h.accept("guest", expired.token),
			410,
			CODES.EXPIRED,
		);
		const revoked = await h.invite(EMAIL, "center-a", { status: "revoked" });
		await expectRefused(
			await h.accept("guest", revoked.token),
			410,
			CODES.REVOKED,
		);
		for (const token of [createStaffInvitationToken(), "x", "%' OR 1=1 --"]) {
			await expectRefused(await h.accept("guest", token), 404, CODES.INVALID);
			await expectRefused(await h.lookup("guest", token), 404, CODES.INVALID);
		}
		await h.addCenter("center-off", { status: "inactive" });
		const inactive = await h.invite(EMAIL, "center-off");
		await expectRefused(
			await h.accept("guest", inactive.token),
			409,
			CODES.CENTER_INACTIVE,
		);
		expect(await roleOf("guest")).toBe("student");
		expect(await membershipsOf("guest")).toEqual([]);
	});

	test("two acceptances at once give exactly one membership", async () => {
		const { token } = await h.invite(EMAIL, "center-a");
		const results = await Promise.all([
			h.accept("guest", token),
			h.accept("guest", token),
		]);
		expect(results.map((res) => res.status).sort()).toEqual([200, 410]);
		expect(await membershipsOf("guest")).toHaveLength(1);
	});

	test("two invitations accepted at once give exactly one center", async () => {
		const a = await h.invite(EMAIL, "center-a");
		const b = await h.invite(EMAIL, "center-b");
		const results = await Promise.all([
			h.accept("guest", a.token),
			h.accept("guest", b.token),
		]);
		expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
		expect(await membershipsOf("guest")).toHaveLength(1);
	});

	/** Chạy `change` sau khi mọi điều kiện đã được đọc, ngay trước lô ghi. */
	async function acceptWithChangeBeforeWrite(
		token: string,
		change: () => Promise<unknown>,
	) {
		const db = new Proxy(h.db, {
			get(target, property) {
				if (property === "batch") {
					return async (statements: Parameters<Db["batch"]>[0]) => {
						await change();
						return target.batch(statements);
					};
				}
				const value: unknown = Reflect.get(target, property, target);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
		return acceptStaffInvitation(db, {
			token,
			viewer: { userId: "guest", sessionId: "session-guest" },
			adminEmails: [ADMIN_EMAIL],
			now: new Date(h.clock.now),
		});
	}

	test.each([
		[
			"the invitation is revoked",
			CODES.REVOKED,
			() => h.db.run(sql`UPDATE staff_invitation SET status = 'revoked'`),
		],
		[
			"the invitation expires",
			CODES.EXPIRED,
			() => h.db.run(sql`UPDATE staff_invitation SET expires_at = 1`),
		],
		[
			"a newer link replaces it",
			CODES.INVALID,
			() => h.db.run(sql`UPDATE staff_invitation SET token_hash = 'new'`),
		],
		[
			"the center is switched off",
			CODES.CENTER_INACTIVE,
			() => h.db.run(sql`UPDATE center SET status = 'inactive'`),
		],
		[
			"the session is revoked",
			CODES.SIGN_IN_REQUIRED,
			() => h.db.run(sql`DELETE FROM session`),
		],
		[
			"the email becomes unverified",
			CODES.EMAIL_UNVERIFIED,
			() => h.db.run(sql`UPDATE user SET email_verified = 0`),
		],
		[
			"the account becomes an admin",
			CODES.ADMIN_ACCOUNT,
			() => h.db.run(sql`UPDATE user SET role = 'admin'`),
		],
		[
			"the account changes its email",
			CODES.WRONG_ACCOUNT,
			() => h.db.run(sql`UPDATE user SET email = 'new@example.com'`),
		],
		[
			"the student is enrolled",
			CODES.STUDENT_STUDYING,
			async () => {
				await h.db.insert(schema.student).values({
					id: "st",
					orgId: "center-b",
					name: "Guest",
					email: EMAIL,
				});
				await h.db
					.insert(schema.classTable)
					.values({ id: "cls", orgId: "center-b", name: "Lớp" });
				await h.db.insert(schema.enrollment).values({
					id: "en",
					orgId: "center-b",
					studentId: "st",
					classId: "cls",
				});
			},
		],
		[
			"another center takes the account",
			CODES.OTHER_CENTER,
			() => h.addMember("guest", "center-b", "class_teacher"),
		],
		[
			"their own organization receives data",
			CODES.OWN_CENTER_HAS_DATA,
			async () => {
				await h.addOrg("own");
				await h.addMember("guest", "own", "teacher");
				await h.db
					.insert(schema.classTable)
					.values({ id: "c", orgId: "own", name: "Lớp" });
			},
		],
		[
			"the account is suspended",
			CODES.SUSPENDED,
			() =>
				h.db.insert(schema.membershipSuspension).values({
					id: "sus",
					membershipId: "gone",
					userId: "guest",
					orgId: "center-b",
					role: "owner",
					memberCreatedAt: new Date(1),
					holdingOrgId: "gone",
					suspendedAt: new Date(1),
				}),
		],
	])(
		"writes nothing when, between read and write, %s",
		async (_l, code, change) => {
			const { token } = await h.invite(EMAIL, "center-a");
			const result = await acceptWithChangeBeforeWrite(token, change);
			expect(result).toEqual({ ok: false, code });
			const orgs = (await membershipsOf("guest")).map((m) => m.orgId);
			expect(orgs).not.toContain("center-a");
		},
	);

	test("reports what blocks the account without accepting", async () => {
		const { id, token } = await h.invite(EMAIL, "center-a", { role: "owner" });
		const anonymous = await h.lookup(null, token);
		expect(anonymous.status).toBe(200);
		expect(anonymous.headers.get("Cache-Control")).toBe("no-store");
		expect(
			staffInvitationLookupResponseSchema.parse(await anonymous.json()),
		).toMatchObject({
			centerName: "Trung tâm center-a",
			role: "owner",
			emailHint: "g•••@example.com",
			state: "sign_in_required",
		});
		await h.addUser("stranger");
		expect(await bodyOf(await h.lookup("stranger", token))).toMatchObject({
			state: "wrong_account",
			reason: { code: CODES.WRONG_ACCOUNT },
		});
		expect(await bodyOf(await h.lookup("guest", token))).toMatchObject({
			state: "ready",
			reason: null,
		});
		await expectNothingRaised("guest", id, "student");
	});

	test("an anonymous lookup looks the same whether or not the account exists", async () => {
		const known = await h.invite(EMAIL, "center-a");
		const unknown = await h.invite("gone@example.com", "center-a");
		const [a, b] = [
			await bodyOf(await h.lookup(null, known.token)),
			await bodyOf(await h.lookup(null, unknown.token)),
		];
		expect(b).toEqual(a);
	});
});

describe("request guards", () => {
	test("refuses other origins and other content types", async () => {
		await h.addUser("guest", { role: "student" });
		const { id, token } = await h.invite(EMAIL, "center-a");
		for (const path of ["lookup", "accept"]) {
			const url = `/api/staff-invitations/${path}`;
			for (const origin of ["https://evil.example.com", ""]) {
				const res = await h.request("guest", url, {
					body: { token },
					headers: { Origin: origin },
				});
				expect(res.status).toBe(403);
			}
			const res = await h.request("guest", url, {
				body: { token },
				headers: { "Content-Type": "text/plain" },
			});
			expect(res.status).toBe(415);
		}
		await expectNothingRaised("guest", id, "student");
	});

	test("limits how often one address may try", async () => {
		const attempt = (ip: string) =>
			h.request(null, "/api/staff-invitations/lookup", {
				body: { token: createStaffInvitationToken() },
				ip,
			});
		for (let i = 0; i < STAFF_INVITATION_RATE_LIMIT; i += 1) {
			expect((await attempt("192.0.2.200")).status).toBe(404);
		}
		const blocked = await attempt("192.0.2.200");
		expect(blocked.headers.get("Retry-After")).toBeTruthy();
		await expectRefused(blocked, 429, CODES.RATE_LIMITED);
		expect((await attempt("192.0.2.201")).status).toBe(404);
	});

	test("does not trust a cached context whose session was revoked", async () => {
		h.close();
		h = await createCenterHarness({ teacherEmails: [EMAIL] });
		await h.addCenter("center-a");
		await h.addUser("guest");
		await h.addOrg("own");
		await h.addMember("guest", "own", "teacher");
		const cached = h.apiCtxFrom(await h.request("guest", "/api/kernel"));
		expect(cached).toBeTruthy();
		const { id, token } = await h.invite(EMAIL, "center-a");
		await h.db.delete(schema.session);

		const res = await h.request("guest", "/api/staff-invitations/accept", {
			body: { token },
			cookie: cached ?? "",
		});
		await expectRefused(res, 401, CODES.SIGN_IN_REQUIRED);
		await expectNothingRaised("guest", id, "teacher", ["own"]);
		const looked = await h.request("guest", "/api/staff-invitations/lookup", {
			body: { token },
			cookie: cached ?? "",
		});
		expect(await looked.json()).toMatchObject({ state: "sign_in_required" });
	});

	test("clears the cached context when the center changes", async () => {
		h.close();
		h = await createCenterHarness({ teacherEmails: [EMAIL] });
		await h.addCenter("center-a");
		await h.addUser("guest");
		await h.addOrg("own");
		await h.addMember("guest", "own", "teacher");
		const cached = h.apiCtxFrom(await h.request("guest", "/api/kernel"));
		const { token } = await h.invite(EMAIL, "center-a");
		const res = await h.request("guest", "/api/staff-invitations/accept", {
			body: { token },
			cookie: cached ?? "",
		});
		expect(res.status).toBe(200);
		expect(h.apiCtxFrom(res)).toBe(`${h.apiCtxCookieName}=`);
	});
});
