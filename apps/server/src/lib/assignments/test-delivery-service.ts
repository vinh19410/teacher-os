import {
	assignmentTestPartLabel,
	type ClassTestAssign,
	type ClassTestAssignedResponse,
} from "@teacher-os/api/contracts";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import {
	assignmentTest,
	assignmentTestPart,
} from "@teacher-os/db/schema/assignment-test";
import { classAssignment } from "@teacher-os/db/schema/class-assignment";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "../../app";
import { type ClassScope, canReadTestSql } from "../access/class-scope";
import type { NotificationDeps } from "../notifications/emit";
import {
	CLASS_ASSIGNMENT_SERVICE_CODES,
	type ClassAssignmentServiceFailure,
	type ClassAssignmentServiceResult,
	createClassAssignmentsBulk,
	hasValidPromptOptionBank,
} from "./class-assignment-service";
import { describeExamLocks } from "./exam-release";

/**
 * Lần giao đã ghi với khóa này, để yêu cầu gửi lại nhận đúng kết quả cũ; `null`
 * khi khóa chưa dùng. Khóa của lớp khác là lỗi: giao cho lớp này sẽ gộp nhầm.
 */
export async function findTestDelivery(
	db: Db,
	orgId: string,
	classId: string,
	deliveryKey: string,
	now: Date,
): Promise<ClassAssignmentServiceResult<ClassTestAssignedResponse> | null> {
	const rows = await db
		.select({
			id: classAssignment.id,
			classId: classAssignment.classId,
			sessionDate: classAssignment.sessionDate,
			availableAt: classAssignment.availableAt,
			dueAt: classAssignment.dueAt,
		})
		.from(classAssignment)
		.where(
			and(
				eq(classAssignment.orgId, orgId),
				eq(classAssignment.testDeliveryKey, deliveryKey),
			),
		)
		.orderBy(asc(classAssignment.testPosition));
	const [first] = rows;
	if (!first) return null;
	if (first.classId !== classId) {
		return {
			ok: false,
			status: 409,
			error: "delivery key belongs to another class",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.TEST_DELIVERY_CONFLICT,
		};
	}
	const locks = await describeExamLocks(db, orgId, rows, now);
	return {
		ok: true,
		data: {
			deliveryKey,
			ids: rows.map((row) => row.id),
			count: rows.length,
			examLock: locks.get(first.id) ?? null,
			dueAt: first.dueAt?.toISOString() ?? null,
		},
	};
}

interface AssignableTest {
	title: string;
	parts: Array<{ promptId: string; label: string; problem: PartProblem }>;
}
type PartProblem = "PROMPT_NOT_READY" | "PROMPT_OPTION_BANK_INVALID" | null;

/** Các phần của bộ đề theo thứ tự. Bộ đề không đọc được coi như không tồn tại. */
export async function loadAssignableTestParts(
	db: Db,
	orgId: string,
	scope: ClassScope | null,
	testId: string,
): Promise<ClassAssignmentServiceResult<AssignableTest>> {
	const [test] = await db
		.select({ title: assignmentTest.title, skill: assignmentTest.skill })
		.from(assignmentTest)
		.where(
			and(
				eq(assignmentTest.id, testId),
				eq(assignmentTest.orgId, orgId),
				scope ? canReadTestSql(scope, assignmentTest.id) : undefined,
			),
		)
		.limit(1);
	if (!test) {
		return {
			ok: false,
			status: 404,
			error: "test not found",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.TEST_NOT_FOUND,
		};
	}
	const rows = await db
		.select({
			part: assignmentTestPart.part,
			position: assignmentTestPart.position,
			id: assignmentPrompt.id,
			status: assignmentPrompt.status,
			skill: assignmentPrompt.skill,
			type: assignmentPrompt.type,
			questions: assignmentPrompt.questions,
			optionBank: assignmentPrompt.optionBank,
			libraryRef: assignmentPrompt.libraryRef,
		})
		.from(assignmentTestPart)
		.innerJoin(
			assignmentPrompt,
			and(
				eq(assignmentPrompt.id, assignmentTestPart.promptId),
				eq(assignmentPrompt.orgId, orgId),
			),
		)
		.where(eq(assignmentTestPart.testId, testId))
		.orderBy(asc(assignmentTestPart.position));
	if (rows.length === 0) {
		return {
			ok: false,
			status: 400,
			error: "test has no parts",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.TEST_EMPTY,
		};
	}
	return {
		ok: true,
		data: {
			title: test.title,
			parts: rows.map((row) => ({
				promptId: row.id,
				label: assignmentTestPartLabel(test.skill, row.part, row.position),
				problem:
					row.status !== "ready"
						? "PROMPT_NOT_READY"
						: hasValidPromptOptionBank(row)
							? null
							: "PROMPT_OPTION_BANK_INVALID",
			})),
		},
	};
}

/**
 * Giao mọi phần của bộ đề cho một lớp trong một lượt ghi. Một phần chưa dùng được
 * thì cả bộ không được giao, và lỗi kèm nhãn các phần cần sửa.
 */
export async function assignTestToClass(
	db: Db,
	orgId: string,
	classId: string,
	test: AssignableTest,
	input: ClassTestAssign,
	deps: { getNotificationDeps: () => NotificationDeps; now?: () => Date },
): Promise<
	| { ok: true; data: ClassTestAssignedResponse }
	| (ClassAssignmentServiceFailure & { parts?: string[] })
> {
	const problem = test.parts.find((part) => part.problem !== null)?.problem;
	if (problem) {
		return {
			ok: false,
			status: 400,
			error: "test has parts that cannot be assigned",
			code: CLASS_ASSIGNMENT_SERVICE_CODES[problem],
			parts: test.parts
				.filter((part) => part.problem === problem)
				.map((part) => part.label),
		};
	}
	const { testId: _, deliveryKey, sessionDate, ...base } = input;
	const result = await createClassAssignmentsBulk(
		db,
		orgId,
		classId,
		{
			...base,
			sessionDate: sessionDate ?? null,
			promptIds: test.parts.map((part) => part.promptId),
			delivery: { key: deliveryKey, title: test.title },
		},
		deps,
	);
	if (result.ok) {
		const { ids, count, examLock } = result.data;
		return { ok: true, data: { deliveryKey, ids, count, examLock } };
	}
	if (result.code === CLASS_ASSIGNMENT_SERVICE_CODES.TEST_DELIVERY_CONFLICT) {
		// Yêu cầu song song cùng khóa vừa ghi xong: trả kết quả của yêu cầu đó.
		const sent = await findTestDelivery(
			db,
			orgId,
			classId,
			deliveryKey,
			deps.now ? deps.now() : new Date(),
		);
		if (sent) return sent;
	}
	return result;
}
