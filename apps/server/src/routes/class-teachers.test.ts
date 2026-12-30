import { CENTER_ACCESS_ERROR_CODES } from "@teacher-os/api/center-contracts";
import {
	type CenterClassTeachersResponse,
	CLASS_TEACHER_ERROR_CODES,
	CLASS_TEACHERS_PER_REQUEST_MAX,
	type ClassTeacherErrorResponse,
	type ClassTeachersUpdateInput,
	type ClassTeachersUpdateResponse,
} from "@teacher-os/api/class-teacher-contracts";
import type { KernelSnapshot } from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
	ADMIN_EMAIL,
	type CenterHarness,
	createCenterHarness,
} from "../lib/center-test-fixtures";

const NOT_OWNERS = ["teacher", "admin", "ta", "class_teacher"] as const;

let h: CenterHarness;

beforeEach(async () => {
	h = await createCenterHarness({
		teacherEmails: NOT_OWNERS.map((role) => `staff-${role}@example.com`).concat(
			"legacy@example.com",
			"paused@example.com",
		),
	});
	await h.addUser("root", { role: "admin", email: ADMIN_EMAIL });
	for (const side of ["a", "b"]) {
		await h.addCenter(`org-${side}`);
		await h.addUser(`owner-${side}`);
		await h.addMember(`owner-${side}`, `org-${side}`, "owner");
		await h.addUser(`ct-${side}`);
		await h.addMember(`ct-${side}`, `org-${side}`, "class_teacher");
		await addClass(`cls-${side}`, `org-${side}`);
	}
	await h.addUser("ct-a2");
	await h.addMember("ct-a2", "org-a", "class_teacher");
	await addClass("cls-a2", "org-a");
});
afterEach(() => h.close());

async function addClass(id: string, orgId: string) {
	await h.db.insert(schema.classTable).values({
		id,
		orgId,
		name: `Lớp ${id}`,
		type: "ielts",
		status: "active",
	});
}

const update = (
	who: string | null,
	classId: string,
	body: ClassTeachersUpdateInput | Record<string, unknown>,
	cookie?: string,
) =>
	h.request(who, `/api/classes/${classId}/teachers`, {
		method: "PATCH",
		body,
		cookie,
	});

async function staffOf(res: Response) {
	expect(res.status).toBe(200);
	return ((await res.json()) as ClassTeachersUpdateResponse).class.teacherIds;
}

async function failureOf(res: Response) {
	const { code, userIds } = (await res.json()) as ClassTeacherErrorResponse;
	return { status: res.status, code, userIds };
}

async function overview(who: string) {
	const res = await h.request(who, "/api/class-teachers");
	expect(res.status).toBe(200);
	return (await res.json()) as CenterClassTeachersResponse;
}

const assignments = () => h.db.select().from(schema.classTeacherAssignment);

async function suspend(userId: string, orgId = "org-a") {
	const res = await h.request(
		"root",
		`/api/admin/centers/${orgId}/members/member-${userId}-${orgId}/suspend`,
		{ body: { reason: "test", confirmLastOwner: true } },
	);
	expect(res.status).toBe(200);
	return ((await res.json()) as { suspensionId: string }).suspensionId;
}

/** Bốn bài của `cls-a`: chờ chấm, đã chấm, loại tự chấm và chưa nộp. */
async function addAttempts() {
	await h.db.insert(schema.student).values({
		id: "stu-a",
		orgId: "org-a",
		name: "Học viên",
		email: "stu-a@example.com",
	});
	for (const [id, skill, graded] of [
		["waiting", "writing", false],
		["graded", "writing", true],
		["auto", "reading", false],
		["open", "writing", false],
	] as const) {
		await h.db.insert(schema.assignmentPrompt).values({
			id: `prm-${id}`,
			orgId: "org-a",
			task: "task2",
			genre: "opinion",
			type: "opinion",
			part: "task2",
			skill,
			title: `Đề ${id}`,
			prompt: "",
			status: "ready",
		});
		await h.db.insert(schema.classAssignment).values({
			id: `ca-${id}`,
			orgId: "org-a",
			classId: "cls-a",
			promptId: `prm-${id}`,
			title: `Bài ${id}`,
			due: "2026-06-10",
		});
		await h.db.insert(schema.quizAttempt).values({
			id: `att-${id}`,
			orgId: "org-a",
			assignmentId: `ca-${id}`,
			studentId: "stu-a",
			mode: "assignment",
			status: id === "open" ? "in_progress" : "submitted",
			questionsSnapshot: "[]",
			submittedAt: new Date(h.clock.now),
			...(graded
				? {
						gradeScores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
						gradedAt: new Date(h.clock.now),
					}
				: {}),
		});
	}
}

describe("PATCH /api/classes/:id/teachers", () => {
	test("assigns several people in order, changes some of them, and repeats safely", async () => {
		const both = { assign: ["ct-a2", "ct-a", "ct-a2"] };
		expect(await staffOf(await update("owner-a", "cls-a", both))).toEqual([
			"ct-a2",
			"ct-a",
		]);
		const first = await assignments();
		expect(first).toHaveLength(2);
		expect(first[0]).toMatchObject({ orgId: "org-a", createdBy: "owner-a" });

		h.clock.now += 1000;
		expect(await staffOf(await update("owner-a", "cls-a", both))).toEqual([
			"ct-a2",
			"ct-a",
		]);
		expect(await assignments()).toEqual(first);

		const swap = { unassign: ["ct-a2"], assign: ["ct-a"] };
		for (let round = 0; round < 2; round += 1) {
			expect(await staffOf(await update("owner-a", "cls-a", swap))).toEqual([
				"ct-a",
			]);
		}
		expect(await assignments()).toHaveLength(1);
	});

	test("the change applies to the teacher's next request", async () => {
		const classesOf = async (cookie?: string) => {
			const res = await h.request("ct-a", "/api/kernel", { cookie });
			expect(res.status).toBe(200);
			const snapshot = (await res.clone().json()) as KernelSnapshot;
			return {
				ids: snapshot.classes.map((row) => row.id),
				cookie: h.apiCtxFrom(res) ?? undefined,
			};
		};
		const before = await classesOf();
		expect(before.ids).toEqual([]);
		await update("owner-a", "cls-a", { assign: ["ct-a"] });
		expect((await classesOf(before.cookie)).ids).toEqual(["cls-a"]);
		await update("owner-a", "cls-a", { unassign: ["ct-a"] });
		expect((await classesOf(before.cookie)).ids).toEqual([]);
	});

	test("one person who cannot teach here stops the whole request", async () => {
		await update("owner-a", "cls-a", { assign: ["ct-a"] });
		const before = await assignments();
		for (const stranger of ["ct-b", "owner-a", "root", "nobody"]) {
			expect(
				await failureOf(
					await update("owner-a", "cls-a", {
						assign: ["ct-a2", stranger],
						unassign: ["ct-a"],
					}),
				),
				stranger,
			).toEqual({
				status: 404,
				code: CLASS_TEACHER_ERROR_CODES.TEACHER_NOT_FOUND,
				userIds: [stranger],
			});
			expect(await assignments(), stranger).toEqual(before);
		}
	});

	test("a suspended teacher cannot be assigned, but can be taken off", async () => {
		await update("owner-a", "cls-a", { assign: ["ct-a"] });
		const suspensionId = await suspend("ct-a");
		expect(
			await failureOf(
				await update("owner-a", "cls-a2", { assign: ["ct-a2", "ct-a"] }),
			),
		).toEqual({
			status: 409,
			code: CLASS_TEACHER_ERROR_CODES.TEACHER_SUSPENDED,
			userIds: ["ct-a"],
		});
		expect(await assignments()).toHaveLength(1);

		const listed = await overview("owner-a");
		expect(listed.teachers).toEqual([
			expect.objectContaining({ userId: "ct-a2", suspended: false }),
			expect.objectContaining({
				userId: "ct-a",
				suspended: true,
				classIds: ["cls-a"],
			}),
		]);
		expect(
			listed.classes.find((row) => row.classId === "cls-a")?.teacherIds,
		).toEqual([]);

		// Khôi phục thì lớp cũ có hiệu lực lại.
		await h.request(
			"root",
			`/api/admin/centers/org-a/suspensions/${suspensionId}/restore`,
			{ body: {} },
		);
		const restored = await overview("owner-a");
		expect(
			restored.classes.find((row) => row.classId === "cls-a")?.teacherIds,
		).toEqual(["ct-a"]);

		await suspend("ct-a");
		await staffOf(await update("owner-a", "cls-a", { unassign: ["ct-a"] }));
		expect(await assignments()).toEqual([]);
	});

	test("a removed class or one of another center is not found", async () => {
		await update("owner-b", "cls-b", { assign: ["ct-b"] });
		const before = await assignments();
		for (const classId of ["cls-b", "cls-gone"]) {
			for (const body of [
				{ assign: ["ct-a"] },
				{ unassign: ["ct-b"] },
				{ assign: ["ct-b"] },
			]) {
				expect(await failureOf(await update("owner-a", classId, body))).toEqual(
					{
						status: 404,
						code: CLASS_TEACHER_ERROR_CODES.CLASS_NOT_FOUND,
						userIds: undefined,
					},
				);
			}
		}
		expect(await assignments()).toEqual(before);

		await update("owner-a", "cls-a", { assign: ["ct-a"] });
		await h.db
			.delete(schema.classTable)
			.where(eq(schema.classTable.id, "cls-a"));
		expect(
			(await overview("owner-a")).teachers.flatMap((row) => row.classIds),
		).toEqual([]);
	});

	test("a paused class can still get a teacher", async () => {
		await h.db
			.update(schema.classTable)
			.set({ status: "paused" })
			.where(eq(schema.classTable.id, "cls-a"));
		expect(
			await staffOf(await update("owner-a", "cls-a", { assign: ["ct-a"] })),
		).toEqual(["ct-a"]);
	});

	test("refuses a malformed body and any center id in it", async () => {
		for (const body of [
			{},
			{ assign: [], unassign: [] },
			{ assign: ["ct-a"], unassign: ["ct-a"] },
			{ assign: ["ct-a"], orgId: "org-b" },
			{ assign: "ct-a" },
		]) {
			expect(
				await failureOf(await update("owner-a", "cls-a", body)),
			).toMatchObject({
				status: 400,
				code: CLASS_TEACHER_ERROR_CODES.INVALID_BODY,
			});
		}
		expect(await assignments()).toEqual([]);
	});

	test("the largest request stays within the database limits", async () => {
		const ids = Array.from(
			{ length: CLASS_TEACHERS_PER_REQUEST_MAX },
			(_, index) => `extra-${index}`,
		);
		for (const id of ids) {
			await h.addUser(id);
			await h.addMember(id, "org-a", "class_teacher");
		}
		expect(
			await staffOf(await update("owner-a", "cls-a", { assign: ids })),
		).toEqual(ids);
		expect(
			await staffOf(await update("owner-a", "cls-a", { unassign: ids })),
		).toEqual([]);
	});
});

describe("work that is still open", () => {
	test("stays with the class when its last teacher leaves, and the owner can grade it", async () => {
		await addAttempts();
		await update("owner-a", "cls-a", { assign: ["ct-a"] });
		const res = await update("owner-a", "cls-a", { unassign: ["ct-a"] });
		expect(((await res.json()) as ClassTeachersUpdateResponse).class).toEqual({
			classId: "cls-a",
			className: "Lớp cls-a",
			classStatus: "active",
			teacherIds: [],
			pendingGradingCount: 1,
		});
		expect((await h.request("ct-a", "/api/grading/att-waiting")).status).toBe(
			403,
		);
		const graded = await h.request(
			"owner-a",
			"/api/grading/att-waiting/grade",
			{
				body: {
					scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
					feedback: "Tốt",
				},
			},
		);
		expect(graded.status).toBe(200);
		expect(
			(await overview("owner-a")).classes.find((row) => row.classId === "cls-a")
				?.pendingGradingCount,
		).toBe(0);
	});
});

describe("GET /api/class-teachers", () => {
	test("lists only the owner's center, whatever the query says", async () => {
		await addAttempts();
		await update("owner-a", "cls-a", { assign: ["ct-a", "ct-a2"] });
		await update("owner-a", "cls-a2", { assign: ["ct-a"] });
		await update("owner-b", "cls-b", { assign: ["ct-b"] });
		const res = await h.request(
			"owner-a",
			"/api/class-teachers?orgId=org-b&classId=cls-b",
		);
		const body = (await res.json()) as CenterClassTeachersResponse;
		expect(
			body.teachers.map(({ userId, classIds }) => ({
				userId,
				classIds: classIds.sort(),
			})),
		).toEqual([
			{ userId: "ct-a", classIds: ["cls-a", "cls-a2"] },
			{ userId: "ct-a2", classIds: ["cls-a"] },
		]);
		expect(body.classes).toEqual([
			{
				classId: "cls-a",
				className: "Lớp cls-a",
				classStatus: "active",
				teacherIds: ["ct-a", "ct-a2"],
				pendingGradingCount: 1,
			},
			{
				classId: "cls-a2",
				className: "Lớp cls-a2",
				classStatus: "active",
				teacherIds: ["ct-a"],
				pendingGradingCount: 0,
			},
		]);
		expect(JSON.stringify(body)).not.toMatch(/-b\b/);
	});
});

describe("who may staff classes", () => {
	const calls = (who: string | null, cookie?: string) =>
		Promise.all([
			h.request(who, "/api/class-teachers", { cookie }),
			update(who, "cls-a", { assign: ["ct-a"] }, cookie),
		]);

	test.each(NOT_OWNERS)("%s of the same center is refused", async (role) => {
		await h.addUser(role, { email: `staff-${role}@example.com` });
		await h.addMember(role, "org-a", role);
		for (const res of await calls(role)) {
			expect(res.status).toBe(403);
			expect(((await res.json()) as { code: string }).code).toBe(
				role === "class_teacher"
					? "CLASS_SCOPE_FORBIDDEN"
					: CENTER_ACCESS_ERROR_CODES.OWNER_ONLY,
			);
		}
		expect(await assignments()).toEqual([]);
	});

	test("the owner of a former organization or a paused center is refused", async () => {
		await h.addOrg("org-legacy");
		await h.addCenter("org-paused", { status: "inactive" });
		for (const who of ["legacy", "paused"]) {
			await h.addUser(who);
			await h.addMember(who, `org-${who}`, "owner");
			for (const res of await calls(who)) {
				expect(res.status, who).toBe(403);
				expect(((await res.json()) as { code: string }).code).toBe(
					CENTER_ACCESS_ERROR_CODES.CENTER_REQUIRED,
				);
			}
		}
	});

	test("no session gets 401; a suspended owner is out also with the cached context", async () => {
		for (const res of await calls(null)) expect(res.status).toBe(401);
		const cookie =
			h.apiCtxFrom(await h.request("owner-a", "/api/kernel")) ?? "";
		expect(cookie).not.toBe("");
		await suspend("owner-a");
		for (const res of await calls("owner-a", cookie)) {
			expect(res.status).toBe(403);
		}
		expect(await assignments()).toEqual([]);
	});
});
