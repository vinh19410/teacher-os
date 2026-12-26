import {
	type CenterClassTeachersResponse,
	CLASS_TEACHER_ERROR_CODES,
	CLASS_TEACHER_ERROR_MESSAGES,
	type ClassStaffing,
	type ClassTeacherErrorCode,
	type ClassTeacherErrorResponse,
	type ClassTeachersUpdateResponse,
	classTeachersUpdateSchema,
} from "@teacher-os/api/class-teacher-contracts";
import { CLASS_SCOPED_ROLE } from "@teacher-os/auth/role";
import {
	assignmentPrompt,
	classAssignment,
	classTable,
	classTeacherAssignment,
	membership,
	membershipSuspension,
	quizAttempt,
	student,
	user,
} from "@teacher-os/db/schema/index";
import {
	and,
	asc,
	eq,
	inArray,
	isNotNull,
	isNull,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { Db } from "../app";
import { requireCenterOwner } from "../lib/access/center-owner";
import { idListSql } from "../lib/access/class-scope";

export interface ClassTeacherDeps {
	getDb(): Db;
	now?: () => Date;
}

const CODES = CLASS_TEACHER_ERROR_CODES;

function fail(
	c: Context,
	code: ClassTeacherErrorCode,
	status: 400 | 404 | 409,
	userIds?: string[],
): Response {
	return c.json(
		{
			error: CLASS_TEACHER_ERROR_MESSAGES[code],
			code,
			...(userIds ? { userIds } : {}),
		} satisfies ClassTeacherErrorResponse,
		status,
	);
}

/** Người đứng lớp đang hoạt động của từng lớp, theo thứ tự được gán. */
function assignedTeachersQuery(db: Db, orgId: string, classId?: string) {
	return db
		.select({
			classId: classTeacherAssignment.classId,
			userId: classTeacherAssignment.userId,
			/** Rỗng khi người này đang bị ngưng hoặc đã đổi vai trò. */
			memberId: membership.id,
		})
		.from(classTeacherAssignment)
		.leftJoin(
			membership,
			and(
				eq(membership.orgId, classTeacherAssignment.orgId),
				eq(membership.userId, classTeacherAssignment.userId),
				eq(membership.role, CLASS_SCOPED_ROLE),
			),
		)
		.where(
			and(
				eq(classTeacherAssignment.orgId, orgId),
				classId === undefined
					? undefined
					: eq(classTeacherAssignment.classId, classId),
			),
		)
		.orderBy(
			asc(classTeacherAssignment.createdAt),
			asc(classTeacherAssignment.id),
		);
}

function classesQuery(db: Db, orgId: string, classId?: string) {
	return db
		.select({
			classId: classTable.id,
			className: classTable.name,
			classStatus: classTable.status,
		})
		.from(classTable)
		.where(
			and(
				eq(classTable.orgId, orgId),
				classId === undefined ? undefined : eq(classTable.id, classId),
			),
		)
		.orderBy(asc(classTable.name), asc(classTable.id));
}

/** Bài phải chấm tay còn chờ của từng lớp; cùng điều kiện với hàng chờ chấm. */
function pendingGradingQuery(db: Db, orgId: string, classId?: string) {
	return db
		.select({
			classId: classAssignment.classId,
			pending: sql<number>`count(*)`.as("pending"),
		})
		.from(quizAttempt)
		.innerJoin(
			classAssignment,
			and(
				eq(classAssignment.id, quizAttempt.assignmentId),
				eq(classAssignment.orgId, orgId),
				isNull(classAssignment.classStudyPackId),
			),
		)
		.innerJoin(
			assignmentPrompt,
			and(
				eq(assignmentPrompt.id, classAssignment.promptId),
				eq(assignmentPrompt.orgId, orgId),
			),
		)
		.innerJoin(
			student,
			and(eq(student.id, quizAttempt.studentId), eq(student.orgId, orgId)),
		)
		.where(
			and(
				eq(quizAttempt.orgId, orgId),
				eq(quizAttempt.status, "submitted"),
				eq(quizAttempt.mode, "assignment"),
				or(isNull(quizAttempt.gradeScores), isNull(quizAttempt.gradedAt)),
				or(
					inArray(assignmentPrompt.skill, ["writing", "speaking"]),
					isNotNull(assignmentPrompt.writingPart),
				),
				classId === undefined
					? undefined
					: eq(classAssignment.classId, classId),
			),
		)
		.groupBy(classAssignment.classId);
}

function toStaffing(
	classes: Awaited<ReturnType<typeof classesQuery>>,
	assigned: Awaited<ReturnType<typeof assignedTeachersQuery>>,
	pending: Awaited<ReturnType<typeof pendingGradingQuery>>,
): ClassStaffing[] {
	const pendingByClass = new Map(
		pending.map((row) => [row.classId, Number(row.pending)]),
	);
	return classes.map((row) => ({
		...row,
		teacherIds: assigned
			.filter((item) => item.classId === row.classId && item.memberId !== null)
			.map((item) => item.userId),
		pendingGradingCount: pendingByClass.get(row.classId) ?? 0,
	}));
}

/** Đang là giáo viên đứng lớp của trung tâm; người bị ngưng không còn dòng này. */
function classTeachersAmong(orgId: string, userIds: readonly string[]): SQL {
	return sql`${membership.orgId} = ${orgId}
		AND ${membership.role} = ${CLASS_SCOPED_ROLE}
		AND ${membership.userId} IN ${idListSql(userIds)}`;
}

/**
 * Gán và gỡ giáo viên đứng lớp, dành cho chủ trung tâm.
 *
 * Gỡ luôn được, kể cả người cuối cùng: buổi học, bài đã giao và bài chờ chấm
 * thuộc về lớp nên ở nguyên đó, chủ trung tâm chấm tiếp được và vẫn nhận email khi
 * có bài nộp. Nội dung riêng của người bị gỡ cũng giữ nguyên người soạn.
 */
export function classTeacherRoutes(deps: ClassTeacherDeps) {
	const routes = new Hono();

	routes.get("/class-teachers", async (c) => {
		const owner = await requireCenterOwner(c, deps.getDb);
		if (owner instanceof Response) return owner;
		const { orgId } = owner;
		const db = deps.getDb();
		const person = {
			userId: user.id,
			name: user.name,
			email: user.email,
			image: user.image,
		};
		const [active, suspended, assigned, classes, pending] = await db.batch([
			db
				.select({ ...person, joinedAt: membership.createdAt })
				.from(membership)
				.innerJoin(user, eq(user.id, membership.userId))
				.where(
					and(
						eq(membership.orgId, orgId),
						eq(membership.role, CLASS_SCOPED_ROLE),
					),
				)
				.orderBy(asc(user.name), asc(user.id)),
			db
				.select({ ...person, joinedAt: membershipSuspension.memberCreatedAt })
				.from(membershipSuspension)
				.innerJoin(user, eq(user.id, membershipSuspension.userId))
				.where(
					and(
						eq(membershipSuspension.orgId, orgId),
						eq(membershipSuspension.role, CLASS_SCOPED_ROLE),
						isNull(membershipSuspension.restoredAt),
					),
				)
				.orderBy(asc(user.name), asc(user.id)),
			assignedTeachersQuery(db, orgId),
			classesQuery(db, orgId),
			pendingGradingQuery(db, orgId),
		]);
		const classIdsOf = (userId: string) =>
			assigned.filter((row) => row.userId === userId).map((row) => row.classId);
		return c.json({
			teachers: [
				...active.map((row) => ({ ...row, suspended: false })),
				...suspended.map((row) => ({ ...row, suspended: true })),
			].map((row) => ({
				...row,
				joinedAt: row.joinedAt.toISOString(),
				classIds: classIdsOf(row.userId),
			})),
			classes: toStaffing(classes, assigned, pending),
		} satisfies CenterClassTeachersResponse);
	});

	routes.patch("/classes/:id/teachers", async (c) => {
		const owner = await requireCenterOwner(c, deps.getDb);
		if (owner instanceof Response) return owner;
		const { orgId } = owner;
		const classId = c.req.param("id");
		const parsed = classTeachersUpdateSchema.safeParse(
			await c.req.json().catch(() => null),
		);
		if (!parsed.success) {
			return c.json(
				{
					error:
						parsed.error.issues.find((issue) => issue.code === "custom")
							?.message ?? CLASS_TEACHER_ERROR_MESSAGES[CODES.INVALID_BODY],
					code: CODES.INVALID_BODY,
				} satisfies ClassTeacherErrorResponse,
				400,
			);
		}
		const assign = [...new Set(parsed.data.assign)];
		const { unassign } = parsed.data;
		const db = deps.getDb();
		const now = deps.now ? deps.now() : new Date();

		// Điều kiện nằm trong chính câu ghi: một người vừa bị ngưng giữa chừng thì cả
		// yêu cầu không ghi gì, thay vì gán được một nửa.
		const everyoneCanTeach = sql`(
			SELECT count(*) FROM ${membership} WHERE ${classTeachersAmong(orgId, assign)}
		) = ${assign.length}`;
		const [, , eligible, assigned, classes, pending] = await db.batch([
			db
				.insert(classTeacherAssignment)
				.select(sql`
					SELECT lower(hex(randomblob(16))), k.org_id, k.id, picked.value,
						${owner.userId}, ${now.getTime()} + picked.key
					FROM ${classTable} k
					JOIN json_each(${JSON.stringify(assign)}) picked
					WHERE k.id = ${classId} AND k.org_id = ${orgId} AND ${everyoneCanTeach}
				`)
				.onConflictDoNothing(),
			db
				.delete(classTeacherAssignment)
				.where(
					and(
						eq(classTeacherAssignment.orgId, orgId),
						eq(classTeacherAssignment.classId, classId),
						sql`${classTeacherAssignment.userId} IN ${idListSql(unassign)}`,
						everyoneCanTeach,
					),
				),
			db
				.select({ userId: membership.userId })
				.from(membership)
				.where(classTeachersAmong(orgId, assign)),
			assignedTeachersQuery(db, orgId, classId),
			classesQuery(db, orgId, classId),
			pendingGradingQuery(db, orgId, classId),
		]);
		const [staffing] = toStaffing(classes, assigned, pending);
		if (!staffing) return fail(c, CODES.CLASS_NOT_FOUND, 404);

		const eligibleIds = new Set(eligible.map((row) => row.userId));
		const refused = assign.filter((userId) => !eligibleIds.has(userId));
		if (refused.length > 0) {
			const suspendedIds = new Set(
				(
					await db
						.select({ userId: membershipSuspension.userId })
						.from(membershipSuspension)
						.where(
							and(
								eq(membershipSuspension.orgId, orgId),
								eq(membershipSuspension.role, CLASS_SCOPED_ROLE),
								isNull(membershipSuspension.restoredAt),
								sql`${membershipSuspension.userId} IN ${idListSql(refused)}`,
							),
						)
				).map((row) => row.userId),
			);
			const unknown = refused.filter((userId) => !suspendedIds.has(userId));
			return unknown.length > 0
				? fail(c, CODES.TEACHER_NOT_FOUND, 404, unknown)
				: fail(c, CODES.TEACHER_SUSPENDED, 409, refused);
		}
		return c.json({ class: staffing } satisfies ClassTeachersUpdateResponse);
	});

	return routes;
}
