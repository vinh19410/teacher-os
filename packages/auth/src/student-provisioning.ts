import {
	center,
	membership,
	organization,
	student,
	studentInvitation,
	user,
} from "@teacher-os/db/schema/index";
import { and, asc, desc, eq, inArray, notLike, sql } from "drizzle-orm";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";

export interface ProvisionStudentOptions {
	teacherEmails?: string[];
}

type ProvisioningSqliteDb = BaseSQLiteDatabase<
	"async",
	unknown,
	Record<string, never>
>;

const ACTIVE_MANAGER_ROLES = ["owner", "teacher", "admin"];

async function acceptPendingInvitations(
	db: ProvisioningSqliteDb,
	email: string,
	orgIds: string[],
): Promise<void> {
	if (orgIds.length === 0) {
		return;
	}
	await db
		.update(studentInvitation)
		.set({ status: "accepted", updatedAt: new Date() })
		.where(
			and(
				inArray(studentInvitation.orgId, orgIds),
				sql`lower(trim(${studentInvitation.email})) = ${email}`,
				eq(studentInvitation.status, "pending"),
			),
		);
}

/** Các trung tâm đang mời email này, lời mời mới nhất trước. */
async function findInvitingOrganizationIds(
	db: ProvisioningSqliteDb,
	email: string,
): Promise<string[]> {
	const rows = await db
		.select({ orgId: studentInvitation.orgId })
		.from(studentInvitation)
		.where(
			and(
				sql`lower(trim(${studentInvitation.email})) = ${email}`,
				eq(studentInvitation.status, "pending"),
			),
		)
		.orderBy(desc(studentInvitation.createdAt), desc(studentInvitation.id));
	return rows.map((row) => row.orgId);
}

async function resolveTargetOrganization(
	db: ProvisioningSqliteDb,
	teacherEmails?: string[],
): Promise<{ id: string } | null> {
	const [defaultIntake] = await db
		.select({ id: center.orgId })
		.from(center)
		.where(and(eq(center.isDefaultIntake, true), eq(center.status, "active")))
		.limit(1);
	if (defaultIntake) {
		return defaultIntake;
	}

	const normalizedTeacherEmails = (teacherEmails ?? [])
		.map((e) => e.trim().toLowerCase())
		.filter(Boolean);

	// Tier 1: Org owned/managed by one of the configured TEACHER_EMAILS
	if (normalizedTeacherEmails.length > 0) {
		const [teacherOrg] = await db
			.select({ id: organization.id })
			.from(organization)
			.innerJoin(membership, eq(membership.orgId, organization.id))
			.innerJoin(user, eq(user.id, membership.userId))
			.where(
				and(
					inArray(membership.role, ACTIVE_MANAGER_ROLES),
					inArray(
						sql<string>`lower(trim(${user.email}))`,
						normalizedTeacherEmails,
					),
				),
			)
			.orderBy(asc(organization.createdAt), asc(organization.id))
			.limit(1);

		if (teacherOrg) {
			return teacherOrg;
		}
	}

	// Tier 2: Earliest org with an active manager membership (skips unowned seed orgs)
	const [managedOrg] = await db
		.select({ id: organization.id })
		.from(organization)
		.innerJoin(membership, eq(membership.orgId, organization.id))
		.where(inArray(membership.role, ACTIVE_MANAGER_ROLES))
		.orderBy(asc(organization.createdAt), asc(organization.id))
		.limit(1);

	if (managedOrg) {
		return managedOrg;
	}

	// Tier 3: Earliest organization fallback for unit/E2E harnesses without memberships
	const [fallbackOrg] = await db
		.select({ id: organization.id })
		.from(organization)
		.orderBy(asc(organization.createdAt), asc(organization.id))
		.limit(1);

	return fallbackOrg ?? null;
}

/** Nơi một học viên tự đăng ký, không ai mời, được xếp vào; `null` khi chưa có. */
export async function resolveSelfRegistrationOrgId(
	rawDb: object,
	teacherEmails?: string[],
): Promise<string | null> {
	const org = await resolveTargetOrganization(
		rawDb as ProvisioningSqliteDb,
		teacherEmails,
	);
	return org?.id ?? null;
}

/**
 * Provision a student record for a verified student user, auto-accepting any
 * pending invitations for that email. The inviting organization wins, then the
 * default intake center, then the organization of the configured teachers.
 * Fail-open: swallows errors & race collisions, logs, and never throws.
 */
export async function provisionStudentForUser(
	rawDb: object,
	userInput: { name?: string | null; email: string },
	options?: ProvisionStudentOptions,
): Promise<void> {
	const email = userInput.email?.trim().toLowerCase();
	if (!email) {
		return;
	}

	const fallbackName = email.split("@")[0] || "Học viên";
	const name = userInput.name?.trim() || fallbackName;
	const db = rawDb as ProvisioningSqliteDb;

	try {
		const existing = await db
			.select({ id: student.id, orgId: student.orgId })
			.from(student)
			.where(
				and(
					sql`lower(trim(${student.email})) = ${email}`,
					notLike(student.id, "demo-student:%"),
				),
			);

		if (existing.length > 0) {
			const existingOrgIds = Array.from(new Set(existing.map((r) => r.orgId)));
			await acceptPendingInvitations(db, email, existingOrgIds);
			return;
		}

		// Người được mời không được rơi vào nơi nhận mặc định của trung tâm khác.
		// Nhiều nơi cùng mời thì nơi nhận thường lệ thắng nếu nó cũng mời.
		const invitingOrgIds = await findInvitingOrganizationIds(db, email);
		const usualOrg = await resolveTargetOrganization(
			db,
			options?.teacherEmails,
		);
		const [newestInvitingOrgId] = invitingOrgIds;
		const targetOrg =
			newestInvitingOrgId === undefined ||
			(usualOrg && invitingOrgIds.includes(usualOrg.id))
				? usualOrg
				: { id: newestInvitingOrgId };
		if (!targetOrg) {
			return;
		}

		await db.insert(student).values({
			id: crypto.randomUUID(),
			orgId: targetOrg.id,
			name,
			email,
			phone: "",
			zalo: "",
			parentName: "",
			parentPhone: "",
		});

		await acceptPendingInvitations(db, email, [targetOrg.id]);
	} catch (err) {
		console.error("provisionStudentForUser failed or collided", {
			email,
			error: err,
		});
	}
}
