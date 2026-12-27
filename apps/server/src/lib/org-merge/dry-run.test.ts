import type { OrgMergeBlockerCode } from "@teacher-os/api/org-merge-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { dryRunOrgMerge } from "./dry-run";
import {
	createMergeHarness,
	daysAgo,
	environment,
	type MergeHarness,
	NOW,
	SEEDED_TABLES,
	SOURCE,
	scopeOf,
	seedEveryTable,
	TARGET,
	TEACHER,
} from "./merge-test-fixtures";
import { FOLLOWING_TABLES, MOVING_TABLES } from "./row-selection";
import type { MergeScope } from "./rules";
import { findStudentPairCandidates } from "./student-pairs";

let h: MergeHarness;
beforeEach(async () => {
	h = await createMergeHarness();
});
afterEach(() => h.close());

const dryRun = (scope: MergeScope = scopeOf(), overrides = {}) =>
	dryRunOrgMerge(h.db, scope, { ...environment, ...overrides });
const codes = async (scope?: MergeScope, overrides = {}) =>
	(await dryRun(scope, overrides)).blockers.map(({ code }) => code);

describe("a teacher ready to merge", () => {
	test("an empty workspace has nothing to stop it", async () => {
		const report = await dryRun();
		expect(report.blockers).toEqual([]);
		expect(report.ready).toBe(true);
	});

	test("one row in every table moves and nothing is left pointing back", async () => {
		await seedEveryTable(h.db, SOURCE, "a");
		const report = await dryRun();
		expect(report.blockers).toEqual([]);
		expect(report.references).toEqual([]);
		expect(report.collisions).toEqual([]);
		const moving = report.tables.filter(({ moves }) => moves > 0);
		expect(moving.map(({ table }) => table).sort()).toEqual(
			[...SEEDED_TABLES].sort(),
		);
		expect(moving.every(({ moves, stays }) => moves === 1 && stays === 0)).toBe(
			true,
		);
		expect(report.cost.ledgerRows).toBe(MOVING_TABLES.length);
	});

	test("reads only: every row is the same afterwards", async () => {
		await seedEveryTable(h.db, SOURCE, "a");
		const dump = async () => {
			const { rows } = await h.client.execute("SELECT total_changes() AS n");
			return Number(rows[0]?.n);
		};
		const before = await dump();
		await dryRun();
		await findStudentPairCandidates(h.db, scopeOf());
		expect(await dump()).toBe(before);
	});

	test("the report holds counts and schema names only", async () => {
		await seedEveryTable(h.db, SOURCE, "secret-tag");
		await seedEveryTable(h.db, TARGET, "other-tag");
		const text = JSON.stringify(await dryRun());
		for (const secret of [
			"secret-tag",
			"other-tag",
			SOURCE,
			TARGET,
			TEACHER,
			"@example.com",
			"1111111111",
			"9999999999",
		]) {
			expect(text).not.toContain(secret);
		}
	});
});

describe("reasons to refuse", () => {
	type Case = [OrgMergeBlockerCode, () => Promise<unknown>];
	const run = (statement: string) => h.client.execute(statement);
	const cases: Case[] = [
		[
			"SOURCE_IS_CENTER",
			() =>
				run(
					`INSERT INTO center (org_id, display_name) VALUES ('${SOURCE}', 'X')`,
				),
		],
		[
			"SOURCE_ALREADY_MERGING",
			() =>
				run(
					`INSERT INTO org_merge_batch (id, source_org_id, target_org_id, teacher_user_id, status) VALUES ('b', '${SOURCE}', '${TARGET}', '${TEACHER}', 'verified')`,
				),
		],
		[
			"SOURCE_MEMBER_COUNT",
			async () => {
				await h.addUser("helper");
				await h.addMember("helper", SOURCE, "ta");
			},
		],
		["TEACHER_HAS_OTHER_MEMBERSHIPS", () => h.addMember(TEACHER, TARGET, "ta")],
		["TEACHER_IS_CENTER_OWNER", () => h.addMember(TEACHER, TARGET, "owner")],
		[
			"SOURCE_HAS_CENTER_DATA",
			() =>
				run(
					`INSERT INTO class_teacher_assignment (id, org_id, class_id, user_id) VALUES ('x', '${SOURCE}', 'class:a', '${TEACHER}')`,
				),
		],
		[
			"TARGET_BANK_NOT_LINKED",
			() =>
				run(
					`UPDATE org_bank_link SET status = 'none' WHERE org_id = '${TARGET}'`,
				),
		],
		[
			"BANK_NOT_RECONCILED",
			() =>
				run(
					`UPDATE org_bank_link SET last_reconciled_at = 1 WHERE org_id = '${SOURCE}'`,
				),
		],
		[
			"TRANSACTIONS_UNMATCHED",
			() => run("UPDATE payment_transaction SET match_status = 'unmatched'"),
		],
		[
			"AI_GRADING_RUNNING",
			() =>
				run(
					`UPDATE ai_grading_draft SET status = 'ai_processing', started_at = ${NOW.getTime() - 1000}`,
				),
		],
		[
			"SPEAKING_ANALYSIS_RUNNING",
			() =>
				run(
					`UPDATE speaking_transcript_analysis SET status = 'processing', started_at = ${NOW.getTime() - 1000}`,
				),
		],
		[
			"PLACEMENT_GRADING_RUNNING",
			() =>
				run(
					`UPDATE placement_test_submission SET ai_status = 'processing', ai_started_at = ${NOW.getTime() - 1000}`,
				),
		],
		[
			"EXAM_IMPORT_RUNNING",
			() =>
				run(
					`UPDATE exam_import_job SET import_status = 'processing', started_at = ${NOW.getTime() - 1000}`,
				),
		],
		[
			"CREDIT_HELD",
			() =>
				run(
					`INSERT INTO credit_wallet (org_id, balance, held) VALUES ('${SOURCE}', 10, 2)`,
				),
		],
		[
			"NOTIFICATIONS_QUEUED",
			() => run("UPDATE notification_record SET status = 'queued'"),
		],
		[
			"WEEKLY_REPORT_RUNNING",
			() =>
				h.db.insert(schema.weeklyStudentReportRun).values({
					id: "w",
					orgId: SOURCE,
					triggerSource: "cron",
					idempotencyKey: "auto:w",
					weekStartIso: "2026-05-25",
					weekEndIso: "2026-05-31",
					periodStartAt: daysAgo(7),
					periodEndAt: daysAgo(1),
					recipientEmail: "r@example.com",
					status: "running",
				}),
		],
		[
			"RECORDINGS_SYNCING",
			() =>
				run(
					`UPDATE class_session_meeting SET recording_reup_lease_until = ${NOW.getTime() + 1000}`,
				),
		],
		[
			"ATTEMPTS_ACTIVE",
			() =>
				run(
					`UPDATE quiz_attempt SET status = 'in_progress', submitted_at = NULL, started_at = ${NOW.getTime() - 60_000}`,
				),
		],
		[
			"ATTEMPTS_ACTIVE",
			() =>
				run(`UPDATE quiz_attempt SET submitted_at = ${NOW.getTime() - 60_000}`),
		],
		[
			"ATTEMPTS_ACTIVE",
			() =>
				run(
					`UPDATE quiz_attempt_media SET uploaded_at = ${NOW.getTime() - 60_000}`,
				),
		],
	];

	test("the seeded workspace is mergeable before anything is broken", async () => {
		await seedEveryTable(h.db, SOURCE, "a");
		expect(await codes()).toEqual([]);
	});

	test.each(cases)("%s", async (code, breakIt) => {
		await seedEveryTable(h.db, SOURCE, "a");
		await breakIt();
		expect(await codes()).toEqual([code]);
	});

	test("an AI job that died long ago does not hold the merge up", async () => {
		await seedEveryTable(h.db, SOURCE, "a");
		const long = NOW.getTime() - 3_600_000;
		await run(
			`UPDATE ai_grading_draft SET status = 'ai_processing', started_at = ${long}`,
		);
		await run(
			`UPDATE speaking_transcript_analysis SET status = 'processing', started_at = ${long}`,
		);
		await run(
			`UPDATE placement_test_submission SET ai_status = 'processing', ai_started_at = ${long}`,
		);
		await run(
			`UPDATE exam_import_job SET import_status = 'processing', started_at = ${long}`,
		);
		expect(await codes()).toEqual([]);
	});

	test("a center that is switched off", async () => {
		await run("UPDATE center SET status = 'inactive'");
		expect(await codes()).toContain("TARGET_NOT_ACTIVE_CENTER");
	});

	test("an unknown workspace, and merging a place into itself", async () => {
		expect(await codes({ ...scopeOf(), sourceOrgId: "missing" })).toContain(
			"SOURCE_NOT_FOUND",
		);
		expect(await codes({ ...scopeOf(), targetOrgId: SOURCE })).toContain(
			"SAME_ORG",
		);
	});

	test("the same activity in the center or in another workspace does not matter", async () => {
		await h.addOrg("org-other");
		await seedEveryTable(h.db, "org-other", "o");
		await run("UPDATE notification_record SET status = 'queued'");
		await run("UPDATE payment_transaction SET match_status = 'unmatched'");
		expect(await codes()).toEqual([]);
	});

	test("an attempt left open long ago is reported but does not block", async () => {
		await seedEveryTable(h.db, SOURCE, "a");
		await run(
			`UPDATE quiz_attempt SET status = 'in_progress', submitted_at = NULL, started_at = ${daysAgo(2).getTime()}`,
		);
		const report = await dryRun();
		expect(report.blockers).toEqual([]);
		expect(report.notices.idleAttempts).toBe(1);
	});
});

describe("where new registrations go", () => {
	test("the source must not still receive website leads or new students", async () => {
		await h.client.execute("UPDATE center SET is_default_intake = 0");
		const found = await codes(undefined, {
			leadOrgId: SOURCE,
			teacherEmails: [`${TEACHER}@example.com`],
		});
		expect(found).toContain("WEBSITE_INTAKE_POINTS_TO_SOURCE");
		expect(found).toContain("STUDENT_INTAKE_POINTS_TO_SOURCE");
	});

	test("the center needs its own placement test when the source has the published one", async () => {
		await h.db
			.insert(schema.placementTest)
			.values({ orgId: SOURCE, published: "{}" });
		expect(await codes()).toEqual(["TARGET_PLACEMENT_TEST_MISSING"]);
		await h.db
			.insert(schema.placementTest)
			.values({ orgId: TARGET, published: "{}" });
		expect(await codes()).toEqual([]);
	});
});

describe("bank accounts", () => {
	const link = (orgId: string, values: object) =>
		h.db
			.update(schema.orgBankLink)
			.set(values)
			.where(eq(schema.orgBankLink.orgId, orgId));

	test.each([
		["linked now", { status: "linked", accountNumber: "111 111 1111" }],
		[
			"unlinked but remembered",
			{ status: "none", pastBankAccountXids: '["1111111111"]' },
		],
	])("another teacher's account %s blocks", async (_, values) => {
		await h.addOrg("org-other");
		await h.db
			.insert(schema.orgBankLink)
			.values({ orgId: "org-other", ...values });
		expect(await codes()).toEqual(["BANK_ACCOUNT_SHARED"]);
	});

	test("an account the source used in the past counts too", async () => {
		await link(SOURCE, { pastBankAccountXids: '["2222222222"]' });
		await h.addOrg("org-other");
		await h.db.insert(schema.orgBankLink).values({
			orgId: "org-other",
			status: "linked",
			accountNumber: "2222222222",
		});
		expect(await codes()).toEqual(["BANK_ACCOUNT_SHARED"]);
	});

	test("the center may use the teacher's own account unless it adds a transfer code", async () => {
		await link(TARGET, { accountNumber: "1111111111" });
		const report = await dryRun();
		expect(report.blockers).toEqual([]);
		expect(report.notices.sameBankAccountAsTarget).toBe(1);
		await link(TARGET, { vaCode: "ABC" });
		expect(await codes()).toEqual(["BANK_ACCOUNT_SHARED"]);
	});
});

describe("duplicate keys", () => {
	const collisions = async (scope?: MergeScope) =>
		Object.fromEntries(
			(await dryRun(scope)).collisions.map((c) => [c.index, c]),
		);

	test("names, library copies and defaults that exist in both places are found", async () => {
		for (const orgId of [SOURCE, TARGET]) {
			const id = (name: string) => `${name}-${orgId}`;
			await h.db
				.insert(schema.materialFolder)
				.values({ id: id("folder"), orgId, name: "Đề" });
			await h.db
				.insert(schema.vocabGroup)
				.values({ id: id("group"), orgId, name: "A", normalizedName: "a" });
			await h.db.insert(schema.courseCategory).values({
				id: id("cat"),
				orgId,
				name: orgId === SOURCE ? "IELTS" : "ielts",
			});
			await h.db.insert(schema.commentBank).values({
				id: id("comment"),
				orgId,
				operationId: "op",
				tag: "t",
				text: "x",
			});
			await h.db
				.insert(schema.studyPack)
				.values({ id: id("pack"), orgId, title: "P", sourcePackId: "system" });
			await h.db.insert(schema.studentInvitation).values({
				id: id("invite"),
				orgId,
				inviterUserId: TEACHER,
				email: orgId === SOURCE ? "New@example.com" : "new@example.com",
				status: "pending",
			});
			await h.db.insert(schema.messageTemplate).values({
				id: id("tpl"),
				orgId,
				category: "tuition",
				title: "t",
				description: "",
				body: "b",
				defaultSlug: "slug",
				createdAt: daysAgo(9),
				updatedAt: daysAgo(1),
			});
			await h.db.insert(schema.assignmentPrompt).values({
				id: id("prompt"),
				orgId,
				task: "task1",
				genre: "g",
				title: "t",
				prompt: "p",
				libraryRef: "lib",
			});
			await h.db.insert(schema.assignmentTest).values({
				id: id("test"),
				orgId,
				title: "t",
				skill: "reading",
				libraryRef: "lib",
			});
		}
		const report = await dryRun();
		expect(report.blockers).toEqual([]);
		expect(
			Object.fromEntries(
				report.collisions.map((c) => [c.index, [c.rows, c.resolution]]),
			),
		).toEqual({
			assignment_prompt_org_library_ref_uq: [1, "supersede"],
			assignment_test_org_library_ref_uq: [1, "supersede"],
			comment_bank_org_operation_uidx: [1, "clear"],
			course_category_org_name_uq: [1, "suffix"],
			material_folder_org_parent_name_uq: [1, "suffix"],
			message_template_org_default_slug_uq: [1, "clear"],
			student_invitation_org_email_pending_uq: [1, "cancel-source"],
			study_pack_org_source_pack_uq: [1, "clear"],
			vocab_group_org_normalized_name_uq: [1, "suffix"],
		});
		expect(report.notices.duplicateStudentInvitations).toBe(1);
	});

	test("says how much is still owed on the invoices that move", async () => {
		for (const orgId of [SOURCE, TARGET]) {
			const studentId = `payer-${orgId}`;
			await h.db
				.insert(schema.student)
				.values({ id: studentId, orgId, name: "Học viên" });
			await h.db.insert(schema.invoice).values(
				(
					[
						["none", 500_000, 0, "unpaid"],
						["part", 300_000, 100_000, "partial"],
						["full", 900_000, 900_000, "paid"],
						["cash", 700_000, 0, "paid"],
						["more", 200_000, 250_000, "unpaid"],
					] as const
				).map(([id, amount, paidAmount, status]) => ({
					id: `${id}-${orgId}`,
					orgId,
					studentId,
					amount,
					paidAmount,
					status,
				})),
			);
		}
		expect((await dryRun()).notices).toMatchObject({
			openInvoices: 2,
			openInvoiceAmount: 700_000,
		});
	});

	test("survey rules are compared by the key they will have at the center", async () => {
		await h.db.insert(schema.feedbackForm).values({
			id: "shared",
			title: "Dùng chung",
			createdByUserId: TEACHER,
			createdByEmail: "a@example.com",
			updatedByUserId: TEACHER,
			updatedByEmail: "a@example.com",
		});
		await seedEveryTable(h.db, SOURCE, "a");
		await seedEveryTable(h.db, TARGET, "b");
		const rule = (orgId: string, scope: "org" | "class", classId?: string) =>
			h.db.insert(schema.feedbackTriggerRule).values({
				id: `rule-${orgId}-${scope}`,
				formId: "shared",
				triggerType: "course_end",
				scope,
				orgId,
				classId,
				uniquenessKey: `shared:${scope}:${orgId}:all`,
				effectiveFrom: daysAgo(5),
				createdByUserId: TEACHER,
				createdByEmail: "a@example.com",
			});
		// Hai giáo viên cùng dùng một biểu mẫu dùng chung cho mọi lớp: gộp được.
		await rule(SOURCE, "org");
		await rule(TARGET, "org");
		expect((await dryRun()).blockers).toEqual([]);
		expect((await dryRun()).notices).toMatchObject({
			orgWideSurveyRules: 0,
			surveyRulesOnSharedForms: 1,
		});

		await rule(SOURCE, "class", "class:a");
		await rule(TARGET, "class", "class:b");
		expect((await dryRun()).collisions).toEqual([
			{
				index: "feedback_trigger_rule_uniqueness_uq",
				rows: 1,
				resolution: "block",
			},
		]);
	});

	test("the same key in an unrelated workspace is not a collision", async () => {
		await h.addOrg("org-other");
		for (const orgId of [SOURCE, "org-other"]) {
			await h.db
				.insert(schema.materialFolder)
				.values({ id: orgId, orgId, name: "Đề" });
		}
		expect(await collisions()).toEqual({});
	});

	test("untouched defaults stay, edited ones move", async () => {
		const at = daysAgo(9);
		const base = { orgId: SOURCE, createdAt: at };
		await h.db.insert(schema.courseCategory).values([
			{ ...base, id: `${SOURCE}:cat:a`, name: "Còn nguyên", updatedAt: at },
			{
				...base,
				id: `${SOURCE}:cat:b`,
				name: "Có khóa tự thêm",
				updatedAt: at,
			},
		]);
		await h.db.insert(schema.course).values([
			{
				...base,
				id: `${SOURCE}:course:a`,
				categoryId: `${SOURCE}:cat:a`,
				name: "Gốc",
				updatedAt: at,
			},
			{
				...base,
				id: `${SOURCE}:course:b`,
				categoryId: `${SOURCE}:cat:b`,
				name: "Gốc",
				updatedAt: at,
			},
			{
				...base,
				id: "own",
				categoryId: `${SOURCE}:cat:b`,
				name: "Tự thêm",
				updatedAt: at,
			},
		]);
		const report = await dryRun();
		const rows = Object.fromEntries(
			report.tables.map((r) => [r.table, [r.moves, r.stays]]),
		);
		expect(rows.course_category).toEqual([1, 1]);
		expect(rows.course).toEqual([1, 2]);
		expect(report.blockers).toEqual([]);
	});

	test("a placement result in a default course needs that course at the center", async () => {
		await seedEveryTable(h.db, SOURCE, "a");
		const at = daysAgo(9);
		const add = async (orgId: string, name: string) => {
			await h.db.insert(schema.courseCategory).values({
				id: `${orgId}:cat:x`,
				orgId,
				name: "Nhóm",
				createdAt: at,
				updatedAt: at,
			});
			await h.db.insert(schema.course).values({
				id: `${orgId}:course:x`,
				orgId,
				categoryId: `${orgId}:cat:x`,
				name,
				createdAt: at,
				updatedAt: at,
			});
		};
		await add(SOURCE, "Foundation");
		await h.db
			.update(schema.placementTestSubmission)
			.set({ finalCourseId: `${SOURCE}:course:x` });
		expect(await codes()).toEqual(["DEFAULT_COURSE_WITHOUT_MATCH"]);
		await add(TARGET, "foundation");
		expect(await codes()).toEqual([]);
	});
});

describe("references", () => {
	test("a row that must stay but is used by moving work blocks the merge", async () => {
		await seedEveryTable(h.db, SOURCE, "a");
		await h.db.insert(schema.assignmentPrompt).values({
			id: `demo-prompt:${SOURCE}`,
			orgId: SOURCE,
			task: "task1",
			genre: "g",
			title: "Mẫu",
			prompt: "p",
		});
		expect(await codes()).toEqual([]);
		await h.db
			.update(schema.classAssignment)
			.set({ promptId: `demo-prompt:${SOURCE}` });
		const report = await dryRun();
		expect(report.blockers).toEqual([
			{ code: "REFERENCES_LEFT_BEHIND", count: 1 },
		]);
		expect(report.references).toEqual([
			{
				column: "class_assignment.prompt_id",
				leftBehind: 1,
				pointsAcross: 0,
				intoCenter: 0,
				fromCenter: 0,
				foreign: 0,
			},
		]);
	});

	test("links that already crossed into another workspace are reported", async () => {
		await seedEveryTable(h.db, SOURCE, "a");
		await h.addOrg("org-other");
		await h.db
			.insert(schema.syllabus)
			.values({ id: "foreign", orgId: "org-other", name: "X" });
		await h.db.update(schema.classTable).set({ syllabusId: "foreign" });
		const report = await dryRun();
		expect(report.blockers).toEqual([]);
		expect(report.references).toEqual([
			{
				column: "class.syllabus_id",
				leftBehind: 0,
				pointsAcross: 0,
				intoCenter: 0,
				fromCenter: 0,
				foreign: 1,
			},
		]);
	});

	test.each([
		["the teacher uses the center's", "class:a", "syllabus:b", "intoCenter"],
		["the center uses the teacher's", "class:b", "syllabus:a", "fromCenter"],
	])(
		"work that already crosses blocks the merge: %s",
		async (_, row, to, column) => {
			await seedEveryTable(h.db, SOURCE, "a");
			await seedEveryTable(h.db, TARGET, "b");
			await h.db
				.update(schema.classTable)
				.set({ syllabusId: to })
				.where(eq(schema.classTable.id, row));
			const report = await dryRun();
			expect(report.blockers).toEqual([
				{ code: "LINKED_WITH_CENTER", count: 1 },
			]);
			expect(report.references).toEqual([
				{
					column: "class.syllabus_id",
					leftBehind: 0,
					pointsAcross: 0,
					intoCenter: 0,
					fromCenter: 0,
					foreign: 0,
					[column]: 1,
				},
			]);
		},
	);
});

describe("duplicate student profiles", () => {
	const add = (
		id: string,
		orgId: string,
		values: { email?: string; phone?: string; name?: string },
	) =>
		h.db
			.insert(schema.student)
			.values({ id, orgId, name: values.name ?? "An", ...values });
	const pair = { sourceStudentId: "s1", targetStudentId: "t1" };

	test("the same email blocks until the pair is approved", async () => {
		await add("s1", SOURCE, { email: "An@example.com" });
		await add("t1", TARGET, { email: " an@example.com" });
		expect(await codes()).toEqual(["STUDENT_DUPLICATES_UNRESOLVED"]);
		expect(await findStudentPairCandidates(h.db, scopeOf())).toEqual([
			{ ...pair, required: true },
		]);
		const report = await dryRun(scopeOf([pair]));
		expect(report.blockers).toEqual([]);
		expect(report.tables.find((r) => r.table === "student")).toEqual({
			table: "student",
			moves: 0,
			stays: 1,
		});
	});

	test("work of an approved duplicate follows the kept profile and may collide there", async () => {
		await add("s1", SOURCE, { email: "an@example.com" });
		await add("t1", TARGET, { email: "an@example.com" });
		for (const [id, orgId, studentId] of [
			["p1", SOURCE, "s1"],
			["p2", TARGET, "t1"],
		] as const) {
			await h.db
				.insert(schema.sessionPackage)
				.values({ id, orgId, studentId, total: 10, price: 1 });
		}
		const report = await dryRun(scopeOf([pair]));
		expect(report.references).toEqual([]);
		expect(report.blockers).toEqual([
			{ code: "UNIQUE_KEYS_COLLIDE", count: 1 },
		]);
		expect(report.collisions).toEqual([
			{
				index: "session_package_parked_student_uq",
				rows: 1,
				resolution: "block",
			},
		]);
	});

	test("siblings on one phone are not suggested, a namesake without email is", async () => {
		await add("s1", SOURCE, { phone: "0900000001", name: "An" });
		await add("s2", SOURCE, { phone: "0900000001", name: "Bình" });
		await add("t1", TARGET, { phone: "0900000001", name: " an " });
		expect(await findStudentPairCandidates(h.db, scopeOf())).toEqual([
			{ ...pair, required: false },
		]);
	});

	test.each([
		[
			"a profile that is not there",
			[{ sourceStudentId: "s1", targetStudentId: "none" }],
		],
		[
			"profiles in the wrong places",
			[{ sourceStudentId: "t1", targetStudentId: "s1" }],
		],
		["a different email", [{ sourceStudentId: "s2", targetStudentId: "t1" }]],
		[
			"one kept profile used twice",
			[pair, { sourceStudentId: "s3", targetStudentId: "t1" }],
		],
	])("rejects %s", async (_, pairs) => {
		await add("s1", SOURCE, { email: "an@example.com" });
		await add("s2", SOURCE, { email: "other@example.com" });
		await add("s3", SOURCE, {});
		await add("t1", TARGET, { email: "an@example.com" });
		expect(await codes(scopeOf(pairs))).toContain("STUDENT_PAIRS_INVALID");
	});
});

describe("size of the batch", () => {
	test("more than can be taken back in one batch is a reason to refuse", async () => {
		await seedEveryTable(h.db, SOURCE, "a");
		const moved = MOVING_TABLES.length + FOLLOWING_TABLES.length;
		const alone = await dryRun(undefined, { maxTakeBackLoad: moved - 1 });
		const inCenter = Math.ceil(alone.cost.takeBackLoad - moved);
		expect(alone.blockers).toEqual([
			{ code: "TOO_MANY_ROWS", count: inCenter + 1 },
		]);

		// Hoàn tác cũng phải xét dữ liệu của trung tâm, nên trung tâm lớn thì mức còn
		// lại cho giáo viên nhỏ đi.
		const limit = { maxTakeBackLoad: alone.cost.takeBackLoad };
		expect((await dryRun(undefined, limit)).blockers).toEqual([]);
		for (const tag of ["b", "c"]) await seedEveryTable(h.db, TARGET, tag);
		const { blockers, cost } = await dryRun(undefined, limit);
		const more = Math.floor((2 * MOVING_TABLES.length) / 8);
		expect(cost.takeBackLoad - limit.maxTakeBackLoad).toBeGreaterThanOrEqual(
			more,
		);
		expect(blockers).toEqual([
			{
				code: "TOO_MANY_ROWS",
				count: cost.takeBackLoad - limit.maxTakeBackLoad,
			},
		]);
	});

	test("statements do not grow with rows and stay far below the D1 limits", async () => {
		await seedEveryTable(h.db, SOURCE, "a");
		const small = await dryRun();
		for (const tag of ["b", "c", "d"]) await seedEveryTable(h.db, SOURCE, tag);
		const large = await dryRun();
		expect(large.cost.ledgerRows).toBe(small.cost.ledgerRows * 4);
		expect(large.cost.estimatedRowsWritten).toBe(
			small.cost.estimatedRowsWritten * 4,
		);
		expect(large.cost.statements).toBe(small.cost.statements);
		expect(large.cost.totalParameters).toBe(small.cost.totalParameters);
		expect(large.cost.maxParametersPerStatement).toBeLessThanOrEqual(100);
		expect(large.cost.maxStatementBytes).toBeLessThan(100_000);
	});
});
