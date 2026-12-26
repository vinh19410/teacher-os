import {
	adminCenterListResponseSchema,
	adminCenterMemberListResponseSchema,
	adminCenterResponseSchema,
	adminStaffInvitationListResponseSchema,
	adminStaffInvitationResponseSchema,
	CENTER_ERROR_CODES,
	STAFF_INVITATION_ERROR_CODES,
	STAFF_INVITATION_TTL_DAYS,
} from "@teacher-os/api/center-contracts";
import { ACCOUNT_ERROR_CODES } from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { asc, eq } from "drizzle-orm";
import { inspectRoutes } from "hono/dev";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	ADMIN_EMAIL,
	type CenterHarness,
	createCenterHarness,
	LMS_ORIGIN,
} from "../lib/center-test-fixtures";
import { platformCenterRoutes } from "./platform-centers";

const EMAIL = "guest@example.com";
let h: CenterHarness;

beforeEach(async () => {
	h = await createCenterHarness();
	await h.addUser("admin", { role: "admin", email: ADMIN_EMAIL });
});
afterEach(() => h.close());

const admin = (
	path: string,
	init: Parameters<CenterHarness["request"]>[2] = {},
) => h.request("admin", `/api/admin/centers${path}`, init);

async function outcome(res: Response): Promise<[number, unknown]> {
	return [res.status, ((await res.json()) as { code?: unknown }).code];
}

async function centers() {
	const res = await admin("");
	expect(res.status).toBe(200);
	return adminCenterListResponseSchema.parse(await res.json()).centers;
}

async function create(displayName: string, isDefaultIntake?: boolean) {
	const res = await admin("", { body: { displayName, isDefaultIntake } });
	expect(res.status).toBe(201);
	return adminCenterResponseSchema.parse(await res.json()).center;
}

function tokenOf(mail: { text: string } | undefined): string {
	const token = mail?.text.match(/#token=([A-Za-z0-9_-]+)/)?.[1];
	if (!token) throw new Error("email không có link lời mời");
	return token;
}

describe("access to center administration", () => {
	test("every route refuses everyone but the super admin", async () => {
		await h.addCenter("center-a");
		await h.addUser("own");
		await h.addMember("own", "center-a", "owner");
		await h.addUser("cls");
		await h.addMember("cls", "center-a", "class_teacher");
		await h.addUser("legacy");
		await h.addOrg("legacy-org");
		await h.addMember("legacy", "legacy-org", "teacher");
		await h.addUser("pupil", { role: "student" });

		const routes = inspectRoutes(
			platformCenterRoutes({
				getDb: () => h.db,
				getSessionUser: async () => null,
				adminEmails: [],
				adminOrigins: [],
			}),
		).filter((route) => !route.isMiddleware);
		expect(routes.length).toBeGreaterThanOrEqual(10);
		for (const route of routes) {
			const path = `/api/admin/centers${route.path === "/" ? "" : route.path}`
				.replace(":orgId", "center-a")
				.replace(":membershipId", "member-cls-center-a")
				.replace(/:\w+/, "some-id");
			const init = {
				method: route.method,
				...(route.method === "GET" ? {} : { body: { reason: "x" } }),
			};
			expect((await h.request(null, path, init)).status).toBe(401);
			for (const who of ["own", "cls", "legacy", "pupil"]) {
				const res = await h.request(who, path, init);
				expect(`${route.method} ${path} ${who} ${res.status}`).toBe(
					`${route.method} ${path} ${who} 403`,
				);
			}
			if (route.method !== "GET") {
				const res = await h.request("admin", path, {
					...init,
					headers: { Origin: "https://evil.example.com" },
				});
				expect(res.status).toBe(403);
			}
		}
		expect(await h.db.select().from(schema.membershipSuspension)).toEqual([]);
	});
});

describe("centers", () => {
	test("creates, counts and renames a center without touching the others", async () => {
		const a = await create("  Trung tâm A ");
		const b = await create("Trung tâm B");
		expect(a).toMatchObject({
			displayName: "Trung tâm A",
			status: "active",
			isDefaultIntake: false,
			portalEnabled: false,
			ownerCount: 0,
		});
		await h.addUser("own");
		await h.addMember("own", a.orgId, "owner");
		await h.db.insert(schema.student).values([
			{ id: "s1", orgId: a.orgId, name: "S1" },
			{ id: "demo-student:x", orgId: a.orgId, name: "Demo" },
		]);
		await h.db
			.insert(schema.classTable)
			.values({ id: "c1", orgId: a.orgId, name: "Lớp" });
		await h.invite(EMAIL, a.orgId);

		const rows = await centers();
		expect(rows.find((row) => row.orgId === a.orgId)).toMatchObject({
			ownerCount: 1,
			classTeacherCount: 0,
			classCount: 1,
			studentCount: 1,
			pendingInvitationCount: 1,
		});
		// Số đếm của trung tâm khác không lẫn sang.
		expect(rows.find((row) => row.orgId === b.orgId)).toEqual(b);

		const renamed = await admin(`/${a.orgId}`, {
			method: "PATCH",
			body: { displayName: "Tên mới", portalEnabled: true },
		});
		expect(
			adminCenterResponseSchema.parse(await renamed.json()).center,
		).toMatchObject({ displayName: "Tên mới", portalEnabled: true });
		expect((await centers()).find((row) => row.orgId === b.orgId)).toEqual(b);
		const [org] = await h.db
			.select()
			.from(schema.organization)
			.where(eq(schema.organization.id, a.orgId));
		expect(org?.name).toBe("Tên mới");
	});

	test("moves the default intake so that at most one center has it", async () => {
		const holder = async () =>
			(await centers())
				.filter((row) => row.isDefaultIntake)
				.map((row) => row.displayName);
		const a = await create("Trung tâm A");
		expect(await holder()).toEqual([]);
		await create("Trung tâm B", true);
		expect(await holder()).toEqual(["Trung tâm B"]);
		const patch = (orgId: string, isDefaultIntake: boolean) =>
			admin(`/${orgId}`, { method: "PATCH", body: { isDefaultIntake } });
		expect((await patch(a.orgId, true)).status).toBe(200);
		expect(await holder()).toEqual(["Trung tâm A"]);
		expect((await patch(a.orgId, true)).status).toBe(200);
		expect(await holder()).toEqual(["Trung tâm A"]);
		expect(await outcome(await patch("missing", true))).toEqual([
			404,
			CENTER_ERROR_CODES.CENTER_NOT_FOUND,
		]);
		await h.addCenter("center-off", { status: "inactive" });
		expect(await outcome(await patch("center-off", true))).toEqual([
			409,
			CENTER_ERROR_CODES.CENTER_INACTIVE,
		]);
		expect(await holder()).toEqual(["Trung tâm A"]);
		expect((await patch(a.orgId, false)).status).toBe(200);
		expect(await holder()).toEqual([]);
	});

	test("the database refuses a second default intake", async () => {
		await h.addCenter("center-a", { isDefaultIntake: true });
		await expect(
			h.addCenter("center-b", { isDefaultIntake: true }),
		).rejects.toThrow();
	});

	test("rejects unknown or empty input", async () => {
		const a = await create("Trung tâm A");
		for (const body of [
			{},
			{ displayName: " " },
			{ displayName: "OK", orgId: "x" },
		]) {
			expect((await admin("", { body })).status).toBe(400);
		}
		for (const body of [{}, { status: "inactive" }]) {
			const res = await admin(`/${a.orgId}`, { method: "PATCH", body });
			expect(res.status).toBe(400);
		}
	});
});

describe("staff invitations sent by the super admin", () => {
	beforeEach(() => h.addCenter("center-a"));
	const invite = (body: unknown, orgId = "center-a") =>
		admin(`/${orgId}/invitations`, { body });
	const rows = () => h.db.select().from(schema.staffInvitation);

	test("emails a link that works, and never returns or stores the token", async () => {
		const res = await invite({
			email: ` ${EMAIL.toUpperCase()} `,
			role: "owner",
		});
		expect(res.status).toBe(201);
		const text = await res.text();
		const { invitation } = adminStaffInvitationResponseSchema.parse(
			JSON.parse(text),
		);
		expect(invitation).toMatchObject({
			email: EMAIL,
			role: "owner",
			status: "pending",
		});
		expect(Date.parse(invitation.expiresAt) - h.clock.now).toBe(
			STAFF_INVITATION_TTL_DAYS * 86_400_000,
		);

		expect(h.mails).toHaveLength(1);
		const [mail] = h.mails;
		expect(mail?.to).toBe(EMAIL);
		expect(mail?.subject).toBe(
			"Lời mời làm chủ trung tâm tại Trung tâm center-a",
		);
		expect(mail?.text).toContain(`${LMS_ORIGIN}/staff-invitation#token=`);
		const token = tokenOf(mail);
		expect(text).not.toContain(token);
		expect(mail?.idempotencyKey).not.toContain(token);
		expect(JSON.stringify(await rows())).not.toContain(token);
		const list = await (await admin("/center-a/invitations")).text();
		expect(list).not.toContain(token);
		expect(list).not.toContain((await rows())[0]?.tokenHash);

		await h.addUser("guest", { role: "student" });
		expect((await h.accept("guest", token)).status).toBe(200);
	});

	test("refuses duplicates, members, admins, suspended people and bad centers", async () => {
		expect((await invite({ email: EMAIL, role: "owner" })).status).toBe(201);
		expect(
			await outcome(await invite({ email: EMAIL, role: "class_teacher" })),
		).toEqual([409, STAFF_INVITATION_ERROR_CODES.ALREADY_PENDING]);

		await h.addUser("cls");
		await h.addMember("cls", "center-a", "class_teacher");
		expect(
			await outcome(await invite({ email: "cls@example.com", role: "owner" })),
		).toEqual([409, STAFF_INVITATION_ERROR_CODES.ALREADY_MEMBER]);
		expect(
			await outcome(await invite({ email: ADMIN_EMAIL, role: "owner" })),
		).toEqual([409, STAFF_INVITATION_ERROR_CODES.ADMIN_ACCOUNT]);

		await admin("/center-a/members/member-cls-center-a/suspend", {
			body: { reason: "Nghỉ" },
		});
		expect(
			await outcome(await invite({ email: "cls@example.com", role: "owner" })),
		).toEqual([409, STAFF_INVITATION_ERROR_CODES.SUSPENDED]);

		await h.addCenter("center-off", { status: "inactive" });
		const other = { email: "other@example.com", role: "owner" };
		expect(await outcome(await invite(other, "center-off"))).toEqual([
			409,
			CENTER_ERROR_CODES.CENTER_INACTIVE,
		]);
		await h.addOrg("legacy-org");
		expect(await outcome(await invite(other, "legacy-org"))).toEqual([
			404,
			CENTER_ERROR_CODES.CENTER_NOT_FOUND,
		]);
		for (const role of ["teacher", "admin", "ta", ""]) {
			expect((await invite({ email: "x@example.com", role })).status).toBe(400);
		}
		expect(h.mails).toHaveLength(1);
	});

	test("leaves no invitation behind when the email cannot be sent", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		h.mailer.failNext = true;
		expect(
			await outcome(await invite({ email: EMAIL, role: "owner" })),
		).toEqual([502, STAFF_INVITATION_ERROR_CODES.EMAIL_SEND_FAILED]);
		expect(await rows()).toEqual([]);
		expect(log).toHaveBeenCalledOnce();
		log.mockRestore();

		h.close();
		h = await createCenterHarness({ appOrigin: undefined });
		await h.addUser("admin", { role: "admin", email: ADMIN_EMAIL });
		await h.addCenter("center-a");
		expect(
			await outcome(await invite({ email: EMAIL, role: "owner" })),
		).toEqual([503, STAFF_INVITATION_ERROR_CODES.EMAIL_UNAVAILABLE]);
	});

	test("resending replaces the link after a cooldown", async () => {
		await h.addUser("guest", { role: "student" });
		await invite({ email: EMAIL, role: "owner" });
		const [row] = await rows();
		const resend = () =>
			admin(`/center-a/invitations/${row?.id}/resend`, { body: {} });

		const early = await resend();
		expect(early.headers.get("Retry-After")).toBe("60");
		expect(await outcome(early)).toEqual([
			429,
			STAFF_INVITATION_ERROR_CODES.RESEND_COOLDOWN,
		]);

		h.clock.now += 61_000;
		expect((await resend()).status).toBe(200);
		const [first, second] = h.mails.map(tokenOf);
		expect(second).not.toBe(first);
		expect(await outcome(await h.accept("guest", first ?? ""))).toEqual([
			404,
			STAFF_INVITATION_ERROR_CODES.INVALID,
		]);
		expect((await h.accept("guest", second ?? "")).status).toBe(200);
		expect(await outcome(await resend())).toEqual([
			409,
			STAFF_INVITATION_ERROR_CODES.NOT_PENDING,
		]);
	});

	test("a failed resend keeps the previous link working", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		await h.addUser("guest", { role: "student" });
		await invite({ email: EMAIL, role: "owner" });
		const before = await rows();
		h.clock.now += 61_000;
		h.mailer.failNext = true;
		const res = await admin(`/center-a/invitations/${before[0]?.id}/resend`, {
			body: {},
		});
		expect(res.status).toBe(502);
		log.mockRestore();
		expect(await rows()).toEqual(before);
		expect((await h.accept("guest", tokenOf(h.mails[0]))).status).toBe(200);
	});

	test("an expired invitation can be resent, a revoked one cannot be used", async () => {
		await h.addUser("guest", { role: "student" });
		await invite({ email: EMAIL, role: "owner" });
		const [row] = await rows();
		h.clock.now += STAFF_INVITATION_TTL_DAYS * 86_400_000;
		const listed = adminStaffInvitationListResponseSchema.parse(
			await (await admin("/center-a/invitations")).json(),
		);
		expect(listed.invitations[0]?.status).toBe("expired");
		const path = `/center-a/invitations/${row?.id}`;
		expect((await admin(`${path}/resend`, { body: {} })).status).toBe(200);

		expect((await admin(`${path}/revoke`, { body: {} })).status).toBe(200);
		expect(await outcome(await h.accept("guest", tokenOf(h.mails[1])))).toEqual(
			[410, STAFF_INVITATION_ERROR_CODES.REVOKED],
		);
		expect(await outcome(await admin(`${path}/revoke`, { body: {} }))).toEqual([
			409,
			STAFF_INVITATION_ERROR_CODES.NOT_PENDING,
		]);
		// Thu hồi xong thì mời lại được.
		expect((await invite({ email: EMAIL, role: "owner" })).status).toBe(201);
	});

	test("an invitation is only reachable through its own center", async () => {
		await h.addCenter("center-b");
		const { id } = await h.invite(EMAIL, "center-a");
		h.clock.now += 61_000;
		for (const action of ["resend", "revoke"]) {
			expect(
				await outcome(
					await admin(`/center-b/invitations/${id}/${action}`, { body: {} }),
				),
			).toEqual([404, STAFF_INVITATION_ERROR_CODES.NOT_FOUND]);
		}
		expect((await rows())[0]?.status).toBe("pending");
	});
});

describe("suspending and restoring a member", () => {
	const JOINED = new Date(1_234_567);
	beforeEach(async () => {
		await h.addCenter("center-a");
		await h.addCenter("center-b");
		await h.addUser("own");
		await h.addMember("own", "center-a", "owner", JOINED);
		await h.addUser("cls");
		await h.addMember("cls", "center-a", "class_teacher", JOINED);
		await h.db
			.insert(schema.classTable)
			.values({ id: "class-a", orgId: "center-a", name: "Lớp mật" });
		await h.db
			.insert(schema.student)
			.values({ id: "student-a", orgId: "center-a", name: "Học viên mật" });
	});

	const suspend = (who: string, body: Record<string, unknown> = {}) =>
		admin(`/center-a/members/member-${who}-center-a/suspend`, {
			body: { reason: "Tạm nghỉ", ...body },
		});
	const restore = (id: string, orgId = "center-a") =>
		admin(`/${orgId}/suspensions/${id}/restore`, { body: {} });
	const suspensionId = async (res: Response) =>
		((await res.json()) as { suspensionId: string }).suspensionId;
	const memberships = () =>
		h.db.select().from(schema.membership).orderBy(asc(schema.membership.id));

	test("restore puts back exactly the same membership row", async () => {
		const before = await memberships();
		const res = await suspend("cls");
		expect(res.status).toBe(200);
		const id = await suspensionId(res);
		expect(await memberships()).not.toEqual(before);

		expect((await restore(id)).status).toBe(200);
		expect(await memberships()).toEqual(before);

		// Ngưng lần nữa tạo nơi trống khác và vẫn trả lại đúng dòng cũ, kể cả khi
		// dòng ở nơi trống đã bị sửa trong lúc ngưng.
		const again = await suspensionId(await suspend("cls"));
		await h.db
			.update(schema.membership)
			.set({ role: "ta", createdAt: new Date(5) })
			.where(eq(schema.membership.userId, "cls"));
		expect((await restore(again)).status).toBe(200);
		expect(await memberships()).toEqual(before);
	});

	test("ends every way in at once", async () => {
		await h.db.insert(schema.mcpToken).values({
			id: "pat",
			orgId: "center-a",
			userId: "own",
			name: "pat",
			tokenHash: "hash",
			tokenPrefix: "tos_mcp_x",
			expiresAt: new Date(h.clock.now + 1_000_000),
		});
		await h.invite("own@example.com", "center-b", { role: "owner" });
		await suspend("own", { confirmLastOwner: true });

		expect((await h.request("own", "/api/kernel")).status).toBe(401);
		const [pat] = await h.db.select().from(schema.mcpToken);
		expect(pat?.revokedAt).not.toBeNull();
		const [invitation] = await h.db.select().from(schema.staffInvitation);
		expect(invitation?.status).toBe("revoked");

		// Đăng nhập lại vẫn bị chặn và không có trung tâm nào được tạo thêm.
		const orgs = await h.db.select().from(schema.organization);
		await h.addSession("own", "session-own");
		expect(await outcome(await h.request("own", "/api/kernel"))).toEqual([
			403,
			ACCOUNT_ERROR_CODES.MEMBERSHIP_SUSPENDED,
		]);
		expect(await h.db.select().from(schema.organization)).toEqual(orgs);
	});

	test("an older build shows the suspended person an empty place", async () => {
		await suspend("own", { confirmLastOwner: true });
		await h.addSession("own", "session-own");
		// Bản cũ chọn tư cách thành viên sớm nhất rồi lọc mọi thứ theo org đó.
		const [first] = await h.db
			.select()
			.from(schema.membership)
			.where(eq(schema.membership.userId, "own"))
			.orderBy(asc(schema.membership.createdAt), asc(schema.membership.id));
		expect(first?.orgId).not.toBe("center-a");
		const orgId = first?.orgId ?? "";
		const [holding] = await h.db
			.select()
			.from(schema.organization)
			.where(eq(schema.organization.id, orgId));
		expect(holding).toBeDefined();
		expect(
			await h.db
				.select()
				.from(schema.membership)
				.where(eq(schema.membership.orgId, orgId)),
		).toHaveLength(1);
		for (const table of [schema.classTable, schema.student]) {
			expect(
				await h.db.select().from(table).where(eq(table.orgId, orgId)),
			).toEqual([]);
		}
		expect(
			await h.db
				.select()
				.from(schema.center)
				.where(eq(schema.center.orgId, orgId)),
		).toEqual([]);
	});

	test("each suspended person gets a place of their own", async () => {
		await suspend("cls");
		await suspend("own", { confirmLastOwner: true });
		const orgIds = (await memberships()).map((row) => row.orgId);
		expect(new Set(orgIds).size).toBe(2);
		expect(orgIds).not.toContain("center-a");
	});

	test("suspending twice or restoring twice changes nothing", async () => {
		const id = await suspensionId(await suspend("cls"));
		const suspended = await memberships();
		expect(await outcome(await suspend("cls"))).toEqual([
			409,
			CENTER_ERROR_CODES.ALREADY_SUSPENDED,
		]);
		expect(await memberships()).toEqual(suspended);
		expect(await h.db.select().from(schema.membershipSuspension)).toHaveLength(
			1,
		);

		await restore(id);
		const restored = await memberships();
		expect(await outcome(await restore(id))).toEqual([
			409,
			CENTER_ERROR_CODES.ALREADY_RESTORED,
		]);
		expect(await memberships()).toEqual(restored);
	});

	test("two suspensions at once keep one record of the original row", async () => {
		const results = await Promise.all([suspend("cls"), suspend("cls")]);
		expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
		const records = await h.db.select().from(schema.membershipSuspension);
		expect(records).toMatchObject([
			{ orgId: "center-a", role: "class_teacher" },
		]);
	});

	test("the last owner needs an explicit confirmation", async () => {
		expect(await outcome(await suspend("own"))).toEqual([
			409,
			CENTER_ERROR_CODES.LAST_OWNER,
		]);
		expect(await h.db.select().from(schema.membershipSuspension)).toEqual([]);

		await h.addUser("own2");
		await h.addMember("own2", "center-a", "owner");
		expect((await suspend("own")).status).toBe(200);
		expect(await outcome(await suspend("own2"))).toEqual([
			409,
			CENTER_ERROR_CODES.LAST_OWNER,
		]);
		expect((await suspend("own2", { confirmLastOwner: true })).status).toBe(
			200,
		);
	});

	test("only reaches members of the named center", async () => {
		await h.addUser("legacy");
		await h.addOrg("legacy-org");
		await h.addMember("legacy", "legacy-org", "teacher");
		for (const path of [
			"/center-b/members/member-cls-center-a/suspend",
			"/legacy-org/members/member-legacy-legacy-org/suspend",
			"/center-a/members/missing/suspend",
		]) {
			expect(
				await outcome(await admin(path, { body: { reason: "x" } })),
			).toEqual([404, CENTER_ERROR_CODES.MEMBER_NOT_FOUND]);
		}
		const id = await suspensionId(await suspend("cls"));
		expect(await outcome(await restore(id, "center-b"))).toEqual([
			404,
			CENTER_ERROR_CODES.SUSPENSION_NOT_FOUND,
		]);
	});

	test("refuses to restore over a membership that changed meanwhile", async () => {
		const id = await suspensionId(await suspend("cls"));
		await h.db.insert(schema.membership).values({
			id: "second",
			orgId: "center-a",
			userId: "cls",
			role: "class_teacher",
		});
		const before = await memberships();
		expect(await outcome(await restore(id))).toEqual([
			409,
			CENTER_ERROR_CODES.RESTORE_CONFLICT,
		]);
		expect(await memberships()).toEqual(before);
	});

	test("lists suspended people together with active ones", async () => {
		await suspend("cls");
		const res = await admin("/center-a/members");
		const { members } = adminCenterMemberListResponseSchema.parse(
			await res.json(),
		);
		expect(
			members.map((m) => [m.userId, m.role, m.suspension?.reason]),
		).toEqual([
			["cls", "class_teacher", "Tạm nghỉ"],
			["own", "owner", undefined],
		]);
		expect(await outcome(await admin("/missing/members"))).toEqual([
			404,
			CENTER_ERROR_CODES.CENTER_NOT_FOUND,
		]);
	});
});
