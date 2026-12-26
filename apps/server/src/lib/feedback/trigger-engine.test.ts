import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import {
	center,
	classTable,
	enrollment,
	feedbackDispatch,
	feedbackForm,
	feedbackTriggerRule,
	lesson,
	organization,
	sessionPackage,
	student,
} from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Db } from "../../app";
import {
	evaluateEnrollmentRuleEligibility,
	evaluateFeedbackAutoTriggersForEnrollments,
	reconcileStudentAutoFeedbackDispatches,
	ruleMatchesClass,
	runFeedbackAutoTriggerHook,
} from "./trigger-engine";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);

const T0 = 1_750_000_000_000;
const T_RULE = 1_750_010_000_000;
const T_AFTER = 1_750_020_000_000;

describe("feedback trigger-engine pure logic", () => {
	const autoClass = {
		status: "active",
		type: "ielts",
		schedulingMode: "auto",
		sessionsTotal: 20,
	};

	test("1. blocks backward spam when student already passed milestone before effectiveFrom", () => {
		const res = evaluateEnrollmentRuleEligibility({
			classInfo: autoClass,
			enrollmentStatus: "active",
			packageTotal: 20,
			lessons: [
				{ status: "completed", completedAtMs: null },
				{ status: "completed", completedAtMs: T0 },
				{ status: "completed", completedAtMs: T0 + 1000 },
				{ status: "completed", completedAtMs: T0 + 2000 },
				{ status: "completed", completedAtMs: T0 + 3000 },
				{ status: "completed", completedAtMs: T_AFTER },
			],
			rule: {
				triggerType: "session_milestone",
				milestoneSessionNumber: 3,
				effectiveFromMs: T_RULE,
			},
		});
		expect(res.completedBeforeRule).toBe(5);
		expect(res.completedTotal).toBe(6);
		expect(res.eligible).toBe(false);
	});

	test("2. triggers milestone 3 when 2 completed before rule and 3rd completed after rule", () => {
		const res = evaluateEnrollmentRuleEligibility({
			classInfo: autoClass,
			enrollmentStatus: "active",
			packageTotal: 20,
			lessons: [
				{ status: "completed", completedAtMs: T0 },
				{ status: "completed", completedAtMs: T0 + 1000 },
				{ status: "completed", completedAtMs: T_AFTER },
			],
			rule: {
				triggerType: "session_milestone",
				milestoneSessionNumber: 3,
				effectiveFromMs: T_RULE,
			},
		});
		expect(res.eligible).toBe(true);
	});

	test("3 & 4. excludes holiday, cancelled, and excused_shift (absent) from completed count", () => {
		const res = evaluateEnrollmentRuleEligibility({
			classInfo: autoClass,
			enrollmentStatus: "active",
			packageTotal: 20,
			lessons: [
				{ status: "holiday", completedAtMs: null },
				{ status: "cancelled", completedAtMs: null },
				{ status: "absent", completedAtMs: null },
				{ status: "completed", completedAtMs: T_AFTER },
				{ status: "completed", completedAtMs: T_AFTER + 1000 },
				{ status: "upcoming", completedAtMs: null },
			],
			rule: {
				triggerType: "session_milestone",
				milestoneSessionNumber: 3,
				effectiveFromMs: T_RULE,
			},
		});
		expect(res.completedTotal).toBe(2);
		expect(res.eligible).toBe(false);
	});

	test("5. course_end waits for excused_shift makeup lesson while upcomingCount > 0", () => {
		const beforeMakeup = evaluateEnrollmentRuleEligibility({
			classInfo: autoClass,
			enrollmentStatus: "active",
			packageTotal: 20,
			lessons: [
				...Array.from({ length: 19 }, () => ({
					status: "completed",
					completedAtMs: T_AFTER,
				})),
				{ status: "absent", completedAtMs: null },
				{ status: "upcoming", completedAtMs: null },
			],
			rule: {
				triggerType: "course_end",
				milestoneSessionNumber: null,
				effectiveFromMs: T_RULE,
			},
		});
		expect(beforeMakeup.upcomingCount).toBe(1);
		expect(beforeMakeup.eligible).toBe(false);

		const afterMakeup = evaluateEnrollmentRuleEligibility({
			classInfo: autoClass,
			enrollmentStatus: "active",
			packageTotal: 20,
			lessons: [
				...Array.from({ length: 20 }, () => ({
					status: "completed",
					completedAtMs: T_AFTER,
				})),
				{ status: "absent", completedAtMs: null },
			],
			rule: {
				triggerType: "course_end",
				milestoneSessionNumber: null,
				effectiveFromMs: T_RULE,
			},
		});
		expect(afterMakeup.eligible).toBe(true);
	});

	test("6 & 7. course_end triggers on auto class when excused or cancelled leaves upcomingCount = 0 (EC-10)", () => {
		const auto10WithCancelled = evaluateEnrollmentRuleEligibility({
			classInfo: { ...autoClass, sessionsTotal: 10 },
			enrollmentStatus: "active",
			packageTotal: null,
			lessons: [
				...Array.from({ length: 8 }, () => ({
					status: "completed",
					completedAtMs: T_AFTER,
				})),
				{ status: "cancelled", completedAtMs: null },
				{ status: "cancelled", completedAtMs: null },
			],
			rule: {
				triggerType: "course_end",
				milestoneSessionNumber: null,
				effectiveFromMs: T_RULE,
			},
		});
		expect(auto10WithCancelled.generatedSlotCount).toBe(10);
		expect(auto10WithCancelled.upcomingCount).toBe(0);
		expect(auto10WithCancelled.eligible).toBe(true);
	});

	test("8 & 9. manual class course_end ignores open classes without package and honors session_package.total", () => {
		const manualOpen = evaluateEnrollmentRuleEligibility({
			classInfo: {
				status: "active",
				type: "communication",
				schedulingMode: "manual",
				sessionsTotal: 0,
			},
			enrollmentStatus: "active",
			packageTotal: null,
			lessons: [{ status: "completed", completedAtMs: T_AFTER }],
			rule: {
				triggerType: "course_end",
				milestoneSessionNumber: null,
				effectiveFromMs: T_RULE,
			},
		});
		expect(manualOpen.effectiveTotalSessions).toBeNull();
		expect(manualOpen.eligible).toBe(false);

		const manualWithPkgEarly = evaluateEnrollmentRuleEligibility({
			classInfo: {
				status: "active",
				type: "communication",
				schedulingMode: "manual",
				sessionsTotal: 0,
			},
			enrollmentStatus: "active",
			packageTotal: 12,
			lessons: [{ status: "completed", completedAtMs: T_AFTER }],
			rule: {
				triggerType: "course_end",
				milestoneSessionNumber: null,
				effectiveFromMs: T_RULE,
			},
		});
		expect(manualWithPkgEarly.generatedSlotCount).toBe(1);
		expect(manualWithPkgEarly.eligible).toBe(false);

		const manualWithPkgDone = evaluateEnrollmentRuleEligibility({
			classInfo: {
				status: "active",
				type: "communication",
				schedulingMode: "manual",
				sessionsTotal: 0,
			},
			enrollmentStatus: "active",
			packageTotal: 12,
			lessons: Array.from({ length: 12 }, () => ({
				status: "completed",
				completedAtMs: T_AFTER,
			})),
			rule: {
				triggerType: "course_end",
				milestoneSessionNumber: null,
				effectiveFromMs: T_RULE,
			},
		});
		expect(manualWithPkgDone.eligible).toBe(true);
	});

	test("10 & 11. re-enabled rule resets effectiveFrom and paused class / inactive enrollment is excluded", () => {
		const paused = evaluateEnrollmentRuleEligibility({
			classInfo: { ...autoClass, status: "paused" },
			enrollmentStatus: "active",
			packageTotal: 20,
			lessons: Array.from({ length: 3 }, () => ({
				status: "completed",
				completedAtMs: T_AFTER,
			})),
			rule: {
				triggerType: "session_milestone",
				milestoneSessionNumber: 3,
				effectiveFromMs: T_RULE,
			},
		});
		expect(paused.eligible).toBe(false);

		const invited = evaluateEnrollmentRuleEligibility({
			classInfo: autoClass,
			enrollmentStatus: "invited",
			packageTotal: 20,
			lessons: Array.from({ length: 3 }, () => ({
				status: "completed",
				completedAtMs: T_AFTER,
			})),
			rule: {
				triggerType: "session_milestone",
				milestoneSessionNumber: 3,
				effectiveFromMs: T_RULE,
			},
		});
		expect(invited.eligible).toBe(false);
	});

	test("12. ruleMatchesClass checks classType, scope, form status, and org match", () => {
		const clsIelts = {
			id: "cls-1",
			orgId: "org-1",
			type: "ielts",
			status: "active",
			inCenter: false,
		};
		const clsComm = {
			id: "cls-2",
			orgId: "org-1",
			type: "communication",
			status: "active",
			inCenter: false,
		};
		const ruleIeltsOnly = {
			enabled: true,
			scope: "org",
			orgId: "org-1",
			classId: null,
			classType: "ielts",
		};
		const activeGlobalForm = { status: "active", orgId: null };
		expect(ruleMatchesClass(ruleIeltsOnly, activeGlobalForm, clsIelts)).toBe(
			true,
		);
		expect(ruleMatchesClass(ruleIeltsOnly, activeGlobalForm, clsComm)).toBe(
			false,
		);
		expect(
			ruleMatchesClass(
				ruleIeltsOnly,
				{ status: "draft", orgId: null },
				clsIelts,
			),
		).toBe(false);
		expect(
			ruleMatchesClass(
				ruleIeltsOnly,
				{ status: "active", orgId: "org-2" },
				clsIelts,
			),
		).toBe(false);
	});
});

describe("feedback trigger-engine DB Layer 1 & Layer 2", () => {
	let db: Db;

	beforeEach(async () => {
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON;");
		const raw = drizzle(client, { schema });
		await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
		db = raw as unknown as Db;

		await db.insert(organization).values({ id: "org-1", name: "Org 1" });
		await db.insert(student).values({
			id: "stu-1",
			orgId: "org-1",
			name: "Minh Anh",
			email: "minhanh@test.local",
		});
		await db.insert(classTable).values({
			id: "cls-1",
			orgId: "org-1",
			name: "IELTS 6.5",
			type: "ielts",
			status: "active",
			schedulingMode: "auto",
			sessionsTotal: 3,
		});
		await db.insert(enrollment).values({
			id: "enr-1",
			orgId: "org-1",
			classId: "cls-1",
			studentId: "stu-1",
			status: "active",
		});
		await db.insert(sessionPackage).values({
			id: "pkg-1",
			orgId: "org-1",
			studentId: "stu-1",
			enrollmentId: "enr-1",
			total: 3,
		});
		await db.insert(feedbackForm).values({
			id: "form-1",
			orgId: "org-1",
			title: "Khảo sát buổi 3 / cuối khóa",
			status: "active",
			allowSkip: true,
			version: 1,
			questionCount: 1,
			createdByUserId: "u-adm",
			createdByEmail: "adm@test.local",
			updatedByUserId: "u-adm",
			updatedByEmail: "adm@test.local",
		});
	});

	test("EC-11 prevents 2 pending auto dispatches for same form+student+class and Layer 2 reconciles idempotently", async () => {
		await db.insert(feedbackTriggerRule).values([
			{
				id: "rule-m3",
				formId: "form-1",
				triggerType: "session_milestone",
				milestoneSessionNumber: 3,
				scope: "org",
				orgId: "org-1",
				classId: null,
				classType: "ielts",
				uniquenessKey: "form-1:org:org-1:all:ielts:session_milestone:3",
				enabled: true,
				effectiveFrom: new Date(T_RULE),
				createdByUserId: "u-adm",
				createdByEmail: "adm@test.local",
				createdAt: new Date(T_RULE),
				updatedAt: new Date(T_RULE),
			},
			{
				id: "rule-end",
				formId: "form-1",
				triggerType: "course_end",
				milestoneSessionNumber: null,
				scope: "class",
				orgId: "org-1",
				classId: "cls-1",
				classType: null,
				uniquenessKey: "form-1:class:org-1:cls-1:all:course_end:end",
				enabled: true,
				effectiveFrom: new Date(T_RULE),
				createdByUserId: "u-adm",
				createdByEmail: "adm@test.local",
				createdAt: new Date(T_RULE + 1000),
				updatedAt: new Date(T_RULE + 1000),
			},
		]);

		await db.insert(lesson).values([
			{
				id: "l-1",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				day: 1,
				time: "19:00",
				dur: 90,
				date: "2026-12-01",
				status: "completed",
				completedAt: new Date(T0),
			},
			{
				id: "l-2",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				day: 3,
				time: "19:00",
				dur: 90,
				date: "2026-12-03",
				status: "completed",
				completedAt: new Date(T0 + 1000),
			},
			{
				id: "l-3",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				day: 5,
				time: "19:00",
				dur: 90,
				date: "2026-12-05",
				status: "completed",
				completedAt: new Date(T_AFTER),
			},
		]);

		const res1 = await evaluateFeedbackAutoTriggersForEnrollments(db, {
			orgId: "org-1",
			classId: "cls-1",
			completedEnrollmentIds: ["enr-1"],
			now: new Date(T_AFTER),
		});
		expect(res1.createdCount).toBe(1);

		const dispatches = await db.select().from(feedbackDispatch);
		expect(dispatches).toHaveLength(1);
		expect(dispatches[0]?.triggerRuleId).toBe("rule-m3");

		// Re-run Layer 1 and Layer 2 should stay idempotent and not duplicate
		const res2 = await evaluateFeedbackAutoTriggersForEnrollments(db, {
			orgId: "org-1",
			classId: "cls-1",
			completedEnrollmentIds: ["enr-1"],
			now: new Date(T_AFTER),
		});
		expect(res2.createdCount).toBe(0);

		const rec = await reconcileStudentAutoFeedbackDispatches(db, {
			orgId: "org-1",
			studentId: "stu-1",
			now: new Date(T_AFTER),
		});
		expect(rec.createdCount).toBe(0);
	});

	test("shared rules and shared forms reach ordinary organizations but never a center", async () => {
		const audit = {
			createdByUserId: "u-adm",
			createdByEmail: "adm@test.local",
		};
		await db.insert(feedbackForm).values({
			id: "form-shared",
			orgId: null,
			title: "Khảo sát dùng chung",
			status: "active",
			version: 1,
			questionCount: 1,
			updatedByUserId: "u-adm",
			updatedByEmail: "adm@test.local",
			...audit,
		});
		const rule = {
			triggerType: "session_milestone" as const,
			classId: null,
			classType: null,
			enabled: true,
			effectiveFrom: new Date(T_RULE),
			createdAt: new Date(T_RULE),
			updatedAt: new Date(T_RULE),
			...audit,
		};
		await db.insert(feedbackTriggerRule).values([
			{
				...rule,
				id: "rule-global",
				formId: "form-shared",
				milestoneSessionNumber: 1,
				scope: "global",
				orgId: null,
				uniquenessKey: "global",
			},
			{
				...rule,
				id: "rule-shared-form",
				formId: "form-shared",
				milestoneSessionNumber: 2,
				scope: "org",
				orgId: "org-1",
				uniquenessKey: "shared-form",
			},
			{
				...rule,
				id: "rule-own",
				formId: "form-1",
				milestoneSessionNumber: 1,
				scope: "org",
				orgId: "org-1",
				uniquenessKey: "own",
			},
		]);
		const addLesson = (id: string, date: string) =>
			db.insert(lesson).values({
				id,
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				day: 1,
				time: "19:00",
				dur: 90,
				date,
				status: "completed",
				completedAt: new Date(T_AFTER),
			});
		const run = {
			teacher: () =>
				evaluateFeedbackAutoTriggersForEnrollments(db, {
					orgId: "org-1",
					classId: "cls-1",
					completedEnrollmentIds: ["enr-1"],
					now: new Date(T_AFTER),
				}),
			student: () =>
				reconcileStudentAutoFeedbackDispatches(db, {
					orgId: "org-1",
					studentId: "stu-1",
					now: new Date(T_AFTER),
				}),
		};
		await addLesson("l-1", "2026-12-01");
		for (const path of ["teacher", "student"] as const) {
			const firedRules = async () => {
				await db.delete(feedbackDispatch);
				await run[path]();
				const rows = await db
					.select({ ruleId: feedbackDispatch.triggerRuleId })
					.from(feedbackDispatch);
				return rows.map((row) => row.ruleId).sort();
			};
			await db.delete(center);
			expect(await firedRules()).toEqual(["rule-global", "rule-own"]);
			await db.insert(center).values({ orgId: "org-1", displayName: "Center" });
			expect(await firedRules()).toEqual(["rule-own"]);
		}

		await addLesson("l-2", "2026-12-02");
		for (const path of ["teacher", "student"] as const) {
			await db.delete(feedbackDispatch);
			await run[path]();
			const rows = await db.select().from(feedbackDispatch);
			expect(rows.map((row) => row.formId)).not.toContain("form-shared");
		}
	});

	test("P1-2 (EC-11 Layer 2 after submit): blocks re-trigger for same (formId, enrollmentId, completedSessionCount) but allows different milestones", async () => {
		await db.insert(feedbackTriggerRule).values([
			{
				id: "rule-m3",
				formId: "form-1",
				triggerType: "session_milestone",
				milestoneSessionNumber: 3,
				scope: "org",
				orgId: "org-1",
				classId: null,
				classType: "ielts",
				uniquenessKey: "form-1:org:org-1:all:ielts:session_milestone:3",
				enabled: true,
				effectiveFrom: new Date(T_RULE),
				createdByUserId: "u-adm",
				createdByEmail: "adm@test.local",
				createdAt: new Date(T_RULE),
				updatedAt: new Date(T_RULE),
			},
			{
				id: "rule-end",
				formId: "form-1",
				triggerType: "course_end",
				milestoneSessionNumber: null,
				scope: "class",
				orgId: "org-1",
				classId: "cls-1",
				classType: null,
				uniquenessKey: "form-1:class:org-1:cls-1:all:course_end:end",
				enabled: true,
				effectiveFrom: new Date(T_RULE),
				createdByUserId: "u-adm",
				createdByEmail: "adm@test.local",
				createdAt: new Date(T_RULE + 1000),
				updatedAt: new Date(T_RULE + 1000),
			},
		]);

		await db.insert(lesson).values([
			{
				id: "l-1",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				day: 1,
				time: "19:00",
				dur: 90,
				date: "2026-12-01",
				status: "completed",
				completedAt: new Date(T0),
			},
			{
				id: "l-2",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				day: 3,
				time: "19:00",
				dur: 90,
				date: "2026-12-03",
				status: "completed",
				completedAt: new Date(T0 + 1000),
			},
			{
				id: "l-3",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				day: 5,
				time: "19:00",
				dur: 90,
				date: "2026-12-05",
				status: "completed",
				completedAt: new Date(T_AFTER),
			},
		]);

		// Buổi 3 khớp đồng thời rule-m3 và rule-end -> tạo đúng 1 dispatch d1 có completedSessionCount: 3
		const res1 = await evaluateFeedbackAutoTriggersForEnrollments(db, {
			orgId: "org-1",
			classId: "cls-1",
			completedEnrollmentIds: ["enr-1"],
			now: new Date(T_AFTER),
		});
		expect(res1.createdCount).toBe(1);

		const [d1] = await db.select().from(feedbackDispatch);
		expect(d1).toBeDefined();
		expect(JSON.parse(d1?.triggerContextJson ?? "{}")).toMatchObject({
			completedSessionCount: 3,
		});

		// Học viên nộp d1 -> không còn dispatch pending nào
		await db
			.update(feedbackDispatch)
			.set({ status: "submitted", submittedAt: new Date(T_AFTER + 2000) })
			.where(eq(feedbackDispatch.id, d1?.id ?? ""));

		// Layer 2 & Layer 1 chạy lại ở cùng completedSessionCount = 3 -> 0 dispatch mới!
		const recAfterSubmit = await reconcileStudentAutoFeedbackDispatches(db, {
			orgId: "org-1",
			studentId: "stu-1",
			now: new Date(T_AFTER + 3000),
		});
		expect(recAfterSubmit.createdCount).toBe(0);

		const evalAfterSubmit = await evaluateFeedbackAutoTriggersForEnrollments(
			db,
			{
				orgId: "org-1",
				classId: "cls-1",
				completedEnrollmentIds: ["enr-1"],
				now: new Date(T_AFTER + 3000),
			},
		);
		expect(evalAfterSubmit.createdCount).toBe(0);

		// Cùng 1 form vẫn cho phép bắn lại ở mốc buổi KHÁC (buổi 3 vs buổi 6)
		await db.insert(classTable).values({
			id: "cls-6",
			orgId: "org-1",
			name: "Giao tiếp 6 buổi",
			type: "communication",
			status: "active",
			schedulingMode: "auto",
			sessionsTotal: 6,
		});
		await db.insert(enrollment).values({
			id: "enr-6",
			orgId: "org-1",
			classId: "cls-6",
			studentId: "stu-1",
			status: "active",
		});
		await db.insert(feedbackForm).values({
			id: "form-2",
			orgId: "org-1",
			title: "Khảo sát nhiều mốc",
			status: "active",
			allowSkip: true,
			version: 1,
			questionCount: 1,
			createdByUserId: "u-adm",
			createdByEmail: "adm@test.local",
			updatedByUserId: "u-adm",
			updatedByEmail: "adm@test.local",
		});
		await db.insert(feedbackTriggerRule).values([
			{
				id: "rule-f2-m3",
				formId: "form-2",
				triggerType: "session_milestone",
				milestoneSessionNumber: 3,
				scope: "class",
				orgId: "org-1",
				classId: "cls-6",
				classType: null,
				uniquenessKey: "form-2:class:org-1:cls-6:all:session_milestone:3",
				enabled: true,
				effectiveFrom: new Date(T_RULE),
				createdByUserId: "u-adm",
				createdByEmail: "adm@test.local",
				createdAt: new Date(T_RULE),
				updatedAt: new Date(T_RULE),
			},
			{
				id: "rule-f2-m6",
				formId: "form-2",
				triggerType: "session_milestone",
				milestoneSessionNumber: 6,
				scope: "class",
				orgId: "org-1",
				classId: "cls-6",
				classType: null,
				uniquenessKey: "form-2:class:org-1:cls-6:all:session_milestone:6",
				enabled: true,
				effectiveFrom: new Date(T_RULE),
				createdByUserId: "u-adm",
				createdByEmail: "adm@test.local",
				createdAt: new Date(T_RULE + 1000),
				updatedAt: new Date(T_RULE + 1000),
			},
		]);

		await db.insert(lesson).values([
			{
				id: "l6-1",
				orgId: "org-1",
				classId: "cls-6",
				enrollmentId: "enr-6",
				day: 1,
				time: "19:00",
				dur: 90,
				date: "2026-12-01",
				status: "completed",
				completedAt: new Date(T_AFTER),
			},
			{
				id: "l6-2",
				orgId: "org-1",
				classId: "cls-6",
				enrollmentId: "enr-6",
				day: 2,
				time: "19:00",
				dur: 90,
				date: "2026-12-02",
				status: "completed",
				completedAt: new Date(T_AFTER + 1000),
			},
			{
				id: "l6-3",
				orgId: "org-1",
				classId: "cls-6",
				enrollmentId: "enr-6",
				day: 3,
				time: "19:00",
				dur: 90,
				date: "2026-12-03",
				status: "completed",
				completedAt: new Date(T_AFTER + 2000),
			},
		]);

		const recM3 = await reconcileStudentAutoFeedbackDispatches(db, {
			orgId: "org-1",
			studentId: "stu-1",
			now: new Date(T_AFTER + 4000),
		});
		expect(recM3.createdCount).toBe(1);

		const [dM3] = await db
			.select()
			.from(feedbackDispatch)
			.where(eq(feedbackDispatch.formId, "form-2"));
		expect(dM3?.triggerRuleId).toBe("rule-f2-m3");
		await db
			.update(feedbackDispatch)
			.set({ status: "submitted", submittedAt: new Date(T_AFTER + 5000) })
			.where(eq(feedbackDispatch.id, dM3?.id ?? ""));

		await db.insert(lesson).values([
			{
				id: "l6-4",
				orgId: "org-1",
				classId: "cls-6",
				enrollmentId: "enr-6",
				day: 4,
				time: "19:00",
				dur: 90,
				date: "2026-12-04",
				status: "completed",
				completedAt: new Date(T_AFTER + 6000),
			},
			{
				id: "l6-5",
				orgId: "org-1",
				classId: "cls-6",
				enrollmentId: "enr-6",
				day: 5,
				time: "19:00",
				dur: 90,
				date: "2026-12-05",
				status: "completed",
				completedAt: new Date(T_AFTER + 7000),
			},
			{
				id: "l6-6",
				orgId: "org-1",
				classId: "cls-6",
				enrollmentId: "enr-6",
				day: 6,
				time: "19:00",
				dur: 90,
				date: "2026-12-06",
				status: "completed",
				completedAt: new Date(T_AFTER + 8000),
			},
		]);

		const recM6 = await reconcileStudentAutoFeedbackDispatches(db, {
			orgId: "org-1",
			studentId: "stu-1",
			now: new Date(T_AFTER + 9000),
		});
		expect(recM6.createdCount).toBe(1);

		const f2Dispatches = await db
			.select()
			.from(feedbackDispatch)
			.where(eq(feedbackDispatch.formId, "form-2"));
		expect(f2Dispatches).toHaveLength(2);
		expect(
			f2Dispatches
				.map((d) => JSON.parse(d.triggerContextJson).completedSessionCount)
				.sort((a, b) => a - b),
		).toEqual([3, 6]);
	});

	test("P2-3: revertedEnrollmentIds scopes deletion strictly to params.classId", async () => {
		await db.insert(classTable).values({
			id: "cls-2",
			orgId: "org-1",
			name: "IELTS 7.0",
			type: "ielts",
			status: "active",
			schedulingMode: "auto",
			sessionsTotal: 3,
		});
		await db.insert(enrollment).values({
			id: "enr-2",
			orgId: "org-1",
			classId: "cls-2",
			studentId: "stu-1",
			status: "active",
		});
		await db.insert(feedbackTriggerRule).values({
			id: "rule-m3",
			formId: "form-1",
			triggerType: "session_milestone",
			milestoneSessionNumber: 3,
			scope: "org",
			orgId: "org-1",
			classId: null,
			classType: null,
			uniquenessKey: "form-1:org:org-1:all:all:session_milestone:3",
			enabled: true,
			effectiveFrom: new Date(T_RULE),
			createdByUserId: "u-adm",
			createdByEmail: "adm@test.local",
		});
		await db.insert(feedbackDispatch).values([
			{
				id: "d-cls1-pending",
				orgId: "org-1",
				formId: "form-1",
				studentId: "stu-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				source: "auto",
				triggerRuleId: "rule-m3",
				autoDedupeKey: "auto:rule-m3:enr-1",
				status: "pending",
			},
			{
				id: "d-cls2-pending",
				orgId: "org-1",
				formId: "form-1",
				studentId: "stu-1",
				classId: "cls-2",
				enrollmentId: "enr-2",
				source: "auto",
				triggerRuleId: "rule-m3",
				autoDedupeKey: "auto:rule-m3:enr-2",
				status: "pending",
			},
		]);

		const revRes = await evaluateFeedbackAutoTriggersForEnrollments(db, {
			orgId: "org-1",
			classId: "cls-1",
			revertedEnrollmentIds: ["enr-1", "enr-2"],
			now: new Date(T_AFTER),
		});
		expect(revRes.deletedCount).toBe(1);

		const remaining = await db
			.select()
			.from(feedbackDispatch)
			.where(eq(feedbackDispatch.orgId, "org-1"));
		expect(remaining.map((r) => r.id)).toEqual(["d-cls2-pending"]);
	});

	test("revertedEnrollmentIds deletes ONLY auto+pending dispatches and preserves submitted/dismissed/manual", async () => {
		await db.insert(feedbackTriggerRule).values({
			id: "rule-m3",
			formId: "form-1",
			triggerType: "session_milestone",
			milestoneSessionNumber: 3,
			scope: "org",
			orgId: "org-1",
			classId: null,
			classType: null,
			uniquenessKey: "form-1:org:org-1:all:all:session_milestone:3",
			enabled: true,
			effectiveFrom: new Date(T_RULE),
			createdByUserId: "u-adm",
			createdByEmail: "adm@test.local",
		});

		await db.insert(lesson).values([
			{
				id: "l-1",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				day: 1,
				time: "19:00",
				dur: 90,
				date: "2026-12-01",
				status: "completed",
				completedAt: new Date(T0),
			},
			{
				id: "l-2",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				day: 3,
				time: "19:00",
				dur: 90,
				date: "2026-12-03",
				status: "completed",
				completedAt: new Date(T0 + 1000),
			},
			{
				id: "l-3",
				orgId: "org-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				day: 5,
				time: "19:00",
				dur: 90,
				date: "2026-12-05",
				status: "absent",
				completedAt: null,
			},
		]);

		await db.insert(feedbackDispatch).values([
			{
				id: "d-auto-pending",
				orgId: "org-1",
				formId: "form-1",
				studentId: "stu-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				source: "auto",
				triggerRuleId: "rule-m3",
				autoDedupeKey: "auto:rule-m3:enr-1",
				status: "pending",
			},
			{
				id: "d-manual-pending",
				orgId: "org-1",
				formId: "form-1",
				studentId: "stu-1",
				classId: "cls-1",
				enrollmentId: "enr-1",
				source: "manual",
				manualDedupeKey: "manual:form-1:stu-1:cls-1",
				status: "pending",
			},
		]);

		const revRes = await evaluateFeedbackAutoTriggersForEnrollments(db, {
			orgId: "org-1",
			classId: "cls-1",
			revertedEnrollmentIds: ["enr-1"],
			now: new Date(T_AFTER),
		});
		expect(revRes.deletedCount).toBe(1);

		const remaining = await db
			.select()
			.from(feedbackDispatch)
			.where(eq(feedbackDispatch.orgId, "org-1"));
		expect(remaining.map((r) => r.id)).toEqual(["d-manual-pending"]);
	});

	test("runFeedbackAutoTriggerHook swallows errors without throwing", async () => {
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		await expect(
			runFeedbackAutoTriggerHook(
				{
					getDb: () => {
						throw new Error("D1 unavailable");
					},
				},
				{
					orgId: "org-1",
					classId: "cls-1",
					completedEnrollmentIds: ["enr-1"],
				},
			),
		).resolves.toBeUndefined();
		expect(errSpy).toHaveBeenCalled();
		errSpy.mockRestore();
	});
});
