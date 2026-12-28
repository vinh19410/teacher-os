import {
	type AdminCenterListResponse,
	type AdminCenterMemberListResponse,
	type AdminCenterResponse,
	type AdminCenterRow,
	type AdminMemberRestoreResponse,
	type AdminMemberSuspendResponse,
	type AdminStaffInvitationListResponse,
	type AdminStaffInvitationResponse,
	adminCenterCreateSchema,
	adminCenterUpdateSchema,
	adminMemberSuspendSchema,
	CENTER_ERROR_CODES,
	CENTER_ERROR_MESSAGES,
	type CenterErrorCode,
	STAFF_INVITATION_ERROR_CODES,
	STAFF_INVITATION_ERROR_MESSAGES,
	type StaffInvitationErrorCode,
	staffInvitationCreateSchema,
} from "@teacher-os/api/center-contracts";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import { user } from "@teacher-os/db/schema/auth";
import { center } from "@teacher-os/db/schema/center";
import { membership } from "@teacher-os/db/schema/membership";
import { membershipSuspension } from "@teacher-os/db/schema/membership-suspension";
import { organization } from "@teacher-os/db/schema/organization";
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { Db } from "../app";
import {
	restoreMembership,
	suspendMembership,
} from "../lib/access/membership-suspension";
import {
	createStaffInvitation,
	DEFAULT_STAFF_INVITATION_COOLDOWN_MS,
	listStaffInvitations,
	resendStaffInvitation,
	revokeStaffInvitation,
	type StaffInvitationResult,
	type StaffInvitationSender,
} from "../lib/access/staff-invitation-service";
import { resolveMailer } from "../lib/notifications/emit";
import { type AdminEnv, createRequireAdmin } from "../lib/require-admin";
import { isListedStudentSql } from "../lib/students/listed-students";
import type { SessionUser } from "../session";

export interface PlatformCenterDeps {
	getDb(): Db;
	getSessionUser(headers: Headers): Promise<SessionUser | null>;
	adminEmails: string[];
	adminOrigins: string | string[];
	mailer?: Mailer;
	/** Địa chỉ app giáo viên; gốc của nó là nơi đặt trang nhận lời mời. */
	appOrigin?: string;
	inviteResendCooldownMs?: number;
	now?: () => Date;
}

const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"];

type FailureStatus = 400 | 404 | 409 | 429 | 502 | 503;

function statusOf(
	code: StaffInvitationErrorCode | CenterErrorCode,
): FailureStatus {
	switch (code) {
		case CENTER_ERROR_CODES.CENTER_NOT_FOUND:
		case CENTER_ERROR_CODES.MEMBER_NOT_FOUND:
		case CENTER_ERROR_CODES.SUSPENSION_NOT_FOUND:
		case STAFF_INVITATION_ERROR_CODES.NOT_FOUND:
			return 404;
		case STAFF_INVITATION_ERROR_CODES.RESEND_COOLDOWN:
			return 429;
		case STAFF_INVITATION_ERROR_CODES.EMAIL_SEND_FAILED:
			return 502;
		case STAFF_INVITATION_ERROR_CODES.EMAIL_UNAVAILABLE:
			return 503;
		default:
			return 409;
	}
}

const MESSAGES: Record<StaffInvitationErrorCode | CenterErrorCode, string> = {
	...CENTER_ERROR_MESSAGES,
	...STAFF_INVITATION_ERROR_MESSAGES,
};

function fail(
	c: Context,
	code: StaffInvitationErrorCode | CenterErrorCode,
): Response {
	return c.json({ error: MESSAGES[code], code }, statusOf(code));
}

function invalidBody(c: Context): Response {
	return c.json({ error: "Dữ liệu gửi lên không hợp lệ." }, 400);
}

function originOf(url: string | undefined): string | null {
	try {
		return url ? new URL(url).origin : null;
	} catch {
		return null;
	}
}

/**
 * Viết rõ `center.org_id`: trong danh sách cột của một câu SELECT một bảng,
 * Drizzle bỏ tên bảng nên truy vấn con sẽ so cột với chính nó.
 */
const CENTER_ORG_ID = sql.raw("center.org_id");

const memberCount = (role: string) =>
	sql<number>`(SELECT count(*) FROM membership m WHERE m.org_id = ${CENTER_ORG_ID} AND m.role = ${role})`;

async function loadCenters(db: Db, orgId?: string): Promise<AdminCenterRow[]> {
	const rows = await db
		.select({
			orgId: center.orgId,
			displayName: center.displayName,
			status: center.status,
			isDefaultIntake: center.isDefaultIntake,
			portalEnabled: center.portalEnabled,
			createdAt: center.createdAt,
			ownerCount: memberCount("owner"),
			classTeacherCount: memberCount("class_teacher"),
			classCount: sql<number>`(SELECT count(*) FROM class k WHERE k.org_id = ${CENTER_ORG_ID})`,
			studentCount: sql<number>`(
				SELECT count(*) FROM student s
				WHERE s.org_id = ${CENTER_ORG_ID} AND ${isListedStudentSql(sql`s.id`)}
			)`,
			pendingInvitationCount: sql<number>`(
				SELECT count(*) FROM staff_invitation i
				WHERE i.org_id = ${CENTER_ORG_ID} AND i.status = 'pending'
			)`,
		})
		.from(center)
		.where(orgId === undefined ? undefined : eq(center.orgId, orgId))
		.orderBy(asc(center.createdAt), asc(center.orgId));
	return rows.map((row) => ({
		...row,
		createdAt: row.createdAt.toISOString(),
		ownerCount: Number(row.ownerCount),
		classTeacherCount: Number(row.classTeacherCount),
		classCount: Number(row.classCount),
		studentCount: Number(row.studentCount),
		pendingInvitationCount: Number(row.pendingInvitationCount),
	}));
}

/** Gỡ nơi nhận mặc định ở trung tâm khác; chỉ chạy khi trung tâm mới có thật. */
function releaseDefaultIntake(db: Db, orgId: string) {
	return db
		.update(center)
		.set({ isDefaultIntake: false })
		.where(
			and(
				eq(center.isDefaultIntake, true),
				ne(center.orgId, orgId),
				sql`EXISTS (SELECT 1 FROM organization o WHERE o.id = ${orgId})`,
			),
		);
}

/**
 * Trung tâm, thành viên và lời mời nhân sự. Chỉ super admin dùng được: đây là
 * nơi duy nhất tạo trung tâm, mời chủ và giáo viên đứng lớp, ngưng và khôi phục
 * thành viên.
 */
export function platformCenterRoutes(deps: PlatformCenterDeps) {
	const router = new Hono<AdminEnv>();
	const allowedOrigins = [deps.adminOrigins].flat();
	const getNow = () => (deps.now ? deps.now() : new Date());
	const cooldownMs =
		deps.inviteResendCooldownMs ?? DEFAULT_STAFF_INVITATION_COOLDOWN_MS;

	router.use("*", createRequireAdmin(deps));
	router.use("*", async (c, next) => {
		if (!WRITE_METHODS.includes(c.req.method)) return next();
		if (!allowedOrigins.includes(c.req.header("Origin") ?? "")) {
			return c.json({ error: "origin not allowed" }, 403);
		}
		const contentType = c.req.header("Content-Type") ?? "";
		if (!contentType.toLowerCase().startsWith("application/json")) {
			return c.json({ error: "content-type must be application/json" }, 415);
		}
		return next();
	});

	const actorId = async (c: Context): Promise<string | null> =>
		(await deps.getSessionUser(c.req.raw.headers))?.userId ?? null;

	const sender = (): StaffInvitationSender => ({
		mailer: resolveMailer(deps),
		lmsOrigin: originOf(deps.appOrigin),
	});

	async function respondWithCenter(
		c: Context,
		orgId: string,
		status: 200 | 201 = 200,
	): Promise<Response> {
		const [row] = await loadCenters(deps.getDb(), orgId);
		return row
			? c.json({ center: row } satisfies AdminCenterResponse, status)
			: fail(c, CENTER_ERROR_CODES.CENTER_NOT_FOUND);
	}

	function respondWithInvitation(
		c: Context,
		result: StaffInvitationResult,
		status: 200 | 201 = 200,
	): Response {
		if (result.ok) {
			return c.json(
				{
					invitation: result.invitation,
				} satisfies AdminStaffInvitationResponse,
				status,
			);
		}
		if (result.retryAfterSeconds !== undefined) {
			c.header("Retry-After", String(result.retryAfterSeconds));
		}
		return fail(c, result.code);
	}

	router.get("/", async (c) =>
		c.json({
			centers: await loadCenters(deps.getDb()),
		} satisfies AdminCenterListResponse),
	);

	router.post("/", async (c) => {
		const parsed = adminCenterCreateSchema.safeParse(
			await c.req.json().catch(() => null),
		);
		if (!parsed.success) return invalidBody(c);
		const db = deps.getDb();
		const orgId = crypto.randomUUID();
		const now = getNow();
		const { displayName, isDefaultIntake = false } = parsed.data;
		await db.batch([
			db
				.insert(organization)
				.values({ id: orgId, name: displayName, createdAt: now }),
			...(isDefaultIntake ? [releaseDefaultIntake(db, orgId)] : []),
			db.insert(center).values({
				orgId,
				displayName,
				isDefaultIntake,
				createdBy: await actorId(c),
				createdAt: now,
			}),
		]);
		return respondWithCenter(c, orgId, 201);
	});

	router.patch("/:orgId", async (c) => {
		const parsed = adminCenterUpdateSchema.safeParse(
			await c.req.json().catch(() => null),
		);
		if (!parsed.success) return invalidBody(c);
		const db = deps.getDb();
		const orgId = c.req.param("orgId");
		const [existing] = await db
			.select({ status: center.status })
			.from(center)
			.where(eq(center.orgId, orgId));
		if (!existing) return fail(c, CENTER_ERROR_CODES.CENTER_NOT_FOUND);

		const { displayName, isDefaultIntake } = parsed.data;
		if (isDefaultIntake && existing.status !== "active") {
			return fail(c, CENTER_ERROR_CODES.CENTER_INACTIVE);
		}
		// Chỉ số duy nhất được kiểm sau từng câu lệnh, nên phải gỡ nơi nhận mặc
		// định cũ trước khi bật nơi mới.
		const updateCenter = db
			.update(center)
			.set(parsed.data)
			.where(eq(center.orgId, orgId));
		await db.batch([
			isDefaultIntake ? releaseDefaultIntake(db, orgId) : updateCenter,
			...(isDefaultIntake ? [updateCenter] : []),
			// Tên org là tên người nhận thấy trong email và app học viên.
			...(displayName === undefined
				? []
				: [
						db
							.update(organization)
							.set({ name: displayName })
							.where(eq(organization.id, orgId)),
					]),
		]);
		return respondWithCenter(c, orgId);
	});

	router.get("/:orgId/members", async (c) => {
		const db = deps.getDb();
		const orgId = c.req.param("orgId");
		const [existing, members, suspended] = await Promise.all([
			db
				.select({ orgId: center.orgId })
				.from(center)
				.where(eq(center.orgId, orgId)),
			db
				.select({
					membershipId: membership.id,
					userId: user.id,
					name: user.name,
					email: user.email,
					role: membership.role,
					joinedAt: membership.createdAt,
				})
				.from(membership)
				.innerJoin(user, eq(user.id, membership.userId))
				.where(eq(membership.orgId, orgId)),
			db
				.select({
					membershipId: membershipSuspension.membershipId,
					userId: user.id,
					name: user.name,
					email: user.email,
					role: membershipSuspension.role,
					joinedAt: membershipSuspension.memberCreatedAt,
					suspensionId: membershipSuspension.id,
					reason: membershipSuspension.reason,
					suspendedAt: membershipSuspension.suspendedAt,
				})
				.from(membershipSuspension)
				.innerJoin(user, eq(user.id, membershipSuspension.userId))
				.where(
					and(
						eq(membershipSuspension.orgId, orgId),
						isNull(membershipSuspension.restoredAt),
					),
				),
		]);
		if (existing.length === 0) {
			return fail(c, CENTER_ERROR_CODES.CENTER_NOT_FOUND);
		}
		return c.json({
			members: [
				...members.map((row) => ({
					...row,
					joinedAt: row.joinedAt.toISOString(),
					suspension: null,
				})),
				...suspended.map(({ suspensionId, reason, suspendedAt, ...row }) => ({
					...row,
					joinedAt: row.joinedAt.toISOString(),
					suspension: {
						id: suspensionId,
						reason,
						suspendedAt: suspendedAt.toISOString(),
					},
				})),
			].sort(
				(a, b) =>
					a.joinedAt.localeCompare(b.joinedAt) ||
					a.membershipId.localeCompare(b.membershipId),
			),
		} satisfies AdminCenterMemberListResponse);
	});

	router.post("/:orgId/members/:membershipId/suspend", async (c) => {
		const parsed = adminMemberSuspendSchema.safeParse(
			await c.req.json().catch(() => null),
		);
		if (!parsed.success) return invalidBody(c);
		const result = await suspendMembership(deps.getDb(), {
			orgId: c.req.param("orgId"),
			membershipId: c.req.param("membershipId"),
			reason: parsed.data.reason,
			confirmLastOwner: parsed.data.confirmLastOwner === true,
			suspendedBy: await actorId(c),
			now: getNow(),
		});
		if (!result.ok) return fail(c, result.code);
		return c.json({
			suspensionId: result.suspensionId,
			suspendedAt: result.suspendedAt.toISOString(),
		} satisfies AdminMemberSuspendResponse);
	});

	router.post("/:orgId/suspensions/:suspensionId/restore", async (c) => {
		const result = await restoreMembership(deps.getDb(), {
			orgId: c.req.param("orgId"),
			suspensionId: c.req.param("suspensionId"),
			restoredBy: await actorId(c),
			now: getNow(),
		});
		if (!result.ok) return fail(c, result.code);
		return c.json({
			membershipId: result.membershipId,
			restoredAt: result.restoredAt.toISOString(),
		} satisfies AdminMemberRestoreResponse);
	});

	router.get("/:orgId/invitations", async (c) =>
		c.json({
			invitations: await listStaffInvitations(
				deps.getDb(),
				c.req.param("orgId"),
				getNow(),
			),
		} satisfies AdminStaffInvitationListResponse),
	);

	router.post("/:orgId/invitations", async (c) => {
		const parsed = staffInvitationCreateSchema.safeParse(
			await c.req.json().catch(() => null),
		);
		if (!parsed.success) return invalidBody(c);
		const result = await createStaffInvitation(deps.getDb(), sender(), {
			...parsed.data,
			orgId: c.req.param("orgId"),
			invitedBy: await actorId(c),
			adminEmails: deps.adminEmails,
			now: getNow(),
		});
		return respondWithInvitation(c, result, 201);
	});

	router.post("/:orgId/invitations/:invitationId/resend", async (c) =>
		respondWithInvitation(
			c,
			await resendStaffInvitation(deps.getDb(), sender(), {
				orgId: c.req.param("orgId"),
				invitationId: c.req.param("invitationId"),
				cooldownMs,
				now: getNow(),
			}),
		),
	);

	router.post("/:orgId/invitations/:invitationId/revoke", async (c) =>
		respondWithInvitation(
			c,
			await revokeStaffInvitation(deps.getDb(), {
				orgId: c.req.param("orgId"),
				invitationId: c.req.param("invitationId"),
				now: getNow(),
			}),
		),
	);

	return router;
}
