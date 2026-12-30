import type {
	FeedbackRuleClassType,
	FeedbackRuleScope,
	FeedbackTriggerType,
} from "@teacher-os/api/feedback-contracts";
import { center } from "@teacher-os/db/schema/center";
import { classTable } from "@teacher-os/db/schema/class";
import { enrollment } from "@teacher-os/db/schema/enrollment";
import {
	feedbackDispatch,
	feedbackForm,
	feedbackTriggerRule,
} from "@teacher-os/db/schema/feedback";
import { lesson } from "@teacher-os/db/schema/lesson";
import { organization } from "@teacher-os/db/schema/organization";
import { sessionPackage } from "@teacher-os/db/schema/session-package";
import { student } from "@teacher-os/db/schema/student";
import { and, asc, eq, inArray, isNotNull, ne, notLike, or } from "drizzle-orm";
import type { Db } from "../../app";

export const FEEDBACK_D1_IN_ARRAY_CHUNK = 50;
export const FEEDBACK_D1_BATCH_CHUNK = 40;

export interface FeedbackTriggerLessonSnapshot {
	status: string;
	completedAtMs: number | null;
}

export interface FeedbackTriggerClassSnapshot {
	status: string;
	type: string;
	schedulingMode: string;
	sessionsTotal: number;
}

export interface FeedbackTriggerRuleSnapshot {
	triggerType: FeedbackTriggerType;
	milestoneSessionNumber: number | null;
	effectiveFromMs: number;
}

export interface FeedbackRuleEligibilityResult {
	eligible: boolean;
	completedTotal: number;
	completedBeforeRule: number;
	completedAfterRule: number;
	upcomingCount: number;
	generatedSlotCount: number;
	effectiveTotalSessions: number | null;
}

export function toEpochMs(
	value: Date | number | null | undefined,
): number | null {
	if (value instanceof Date) {
		const ms = value.getTime();
		return Number.isFinite(ms) ? ms : null;
	}
	if (typeof value === "number" && Number.isFinite(value)) {
		return value;
	}
	return null;
}

/**
 * Đánh giá thuần (không I/O) xem một enrollment có đạt điều kiện kích hoạt rule hay không.
 * - Chống spam ngược (`effectiveFromMs`): mốc `N` chỉ kích hoạt khi `completedBeforeRule < N && completedTotal >= N`.
 * - Cuối khóa (`course_end`): lớp `auto` lấy `packageTotal` nếu > 0 else `class.sessionsTotal`; lớp `manual` chỉ chạy khi có `packageTotal > 0`.
 * - Tôn trọng `excused_shift` (còn buổi bù `upcomingCount > 0`) và cho phép kết thúc sớm khi có buổi `cancelled`/`absent` (`upcomingCount === 0 && generatedSlotCount >= effectiveTotalSessions && completedTotal >= 1`).
 */
export function evaluateEnrollmentRuleEligibility(params: {
	classInfo: FeedbackTriggerClassSnapshot;
	enrollmentStatus: string;
	packageTotal: number | null;
	lessons: readonly FeedbackTriggerLessonSnapshot[];
	rule: FeedbackTriggerRuleSnapshot;
}): FeedbackRuleEligibilityResult {
	if (
		params.classInfo.status !== "active" ||
		params.enrollmentStatus !== "active"
	) {
		return {
			eligible: false,
			completedTotal: 0,
			completedBeforeRule: 0,
			completedAfterRule: 0,
			upcomingCount: 0,
			generatedSlotCount: 0,
			effectiveTotalSessions: null,
		};
	}

	const generatedSlotCount = params.lessons.filter(
		(r) => r.status !== "holiday",
	).length;
	const completedRows = params.lessons.filter((r) => r.status === "completed");
	const completedTotal = completedRows.length;
	const completedBeforeRule = completedRows.filter(
		(r) =>
			r.completedAtMs === null || r.completedAtMs < params.rule.effectiveFromMs,
	).length;
	const completedAfterRule = completedTotal - completedBeforeRule;
	const upcomingCount = params.lessons.filter(
		(r) => r.status === "upcoming",
	).length;

	if (params.rule.triggerType === "session_milestone") {
		const milestone = params.rule.milestoneSessionNumber;
		const eligible =
			milestone !== null &&
			milestone >= 1 &&
			completedBeforeRule < milestone &&
			completedTotal >= milestone;
		return {
			eligible,
			completedTotal,
			completedBeforeRule,
			completedAfterRule,
			upcomingCount,
			generatedSlotCount,
			effectiveTotalSessions: null,
		};
	}

	const effectiveTotalSessions =
		params.classInfo.schedulingMode !== "manual" &&
		params.classInfo.sessionsTotal > 0
			? params.packageTotal !== null && params.packageTotal > 0
				? params.packageTotal
				: params.classInfo.sessionsTotal
			: params.packageTotal !== null && params.packageTotal > 0
				? params.packageTotal
				: null;

	const eligible =
		effectiveTotalSessions !== null &&
		completedAfterRule >= 1 &&
		(completedTotal >= effectiveTotalSessions ||
			(upcomingCount === 0 &&
				generatedSlotCount >= effectiveTotalSessions &&
				completedTotal >= 1));

	return {
		eligible,
		completedTotal,
		completedBeforeRule,
		completedAfterRule,
		upcomingCount,
		generatedSlotCount,
		effectiveTotalSessions,
	};
}

export function ruleMatchesClass(
	rule: {
		enabled: boolean;
		scope: FeedbackRuleScope | string;
		orgId: string | null;
		classId: string | null;
		classType: FeedbackRuleClassType | string | null;
	},
	form: {
		status: string;
		orgId: string | null;
	},
	cls: {
		id: string;
		orgId: string;
		type: string;
		status: string;
		/** Lớp thuộc một trung tâm trong bảng `center`. */
		inCenter: boolean;
	},
): boolean {
	if (!rule.enabled || form.status !== "active" || cls.status !== "active") {
		return false;
	}
	if (form.orgId !== null && form.orgId !== cls.orgId) {
		return false;
	}
	// Quy tắc và biểu mẫu dùng chung là của nền tảng; học viên của một trung tâm
	// chỉ nhận khảo sát do chính trung tâm đó đặt.
	if (cls.inCenter && (rule.scope === "global" || form.orgId === null)) {
		return false;
	}
	if (rule.classType !== null && rule.classType !== cls.type) {
		return false;
	}
	if (rule.scope === "global") {
		return true;
	}
	if (rule.scope === "org") {
		return rule.orgId === cls.orgId;
	}
	if (rule.scope === "class") {
		return rule.orgId === cls.orgId && rule.classId === cls.id;
	}
	return false;
}

function buildAutoTriggerContextJson(input: {
	triggerType: FeedbackTriggerType;
	milestoneSessionNumber: number | null;
	completedSessionCount: number;
	className: string;
	orgName: string;
}): string {
	return JSON.stringify({
		triggerType: input.triggerType,
		...(input.triggerType === "session_milestone" &&
		input.milestoneSessionNumber !== null
			? { milestoneSessionNumber: input.milestoneSessionNumber }
			: {}),
		completedSessionCount: input.completedSessionCount,
		className: input.className,
		orgName: input.orgName,
	});
}

async function loadLessonsAndPackagesByEnrollment(
	db: Db,
	orgId: string,
	enrollmentIds: readonly string[],
) {
	const lessonsByEnrollment = new Map<
		string,
		FeedbackTriggerLessonSnapshot[]
	>();
	const packageTotalByEnrollment = new Map<string, number>();
	const uniqueIds = [...new Set(enrollmentIds.filter(Boolean))];

	for (let i = 0; i < uniqueIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
		const slice = uniqueIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
		const [lessonRows, packageRows] = await Promise.all([
			db
				.select({
					enrollmentId: lesson.enrollmentId,
					status: lesson.status,
					completedAt: lesson.completedAt,
				})
				.from(lesson)
				.where(
					and(eq(lesson.orgId, orgId), inArray(lesson.enrollmentId, slice)),
				),
			db
				.select({
					enrollmentId: sessionPackage.enrollmentId,
					total: sessionPackage.total,
				})
				.from(sessionPackage)
				.where(
					and(
						eq(sessionPackage.orgId, orgId),
						inArray(sessionPackage.enrollmentId, slice),
					),
				),
		]);

		for (const row of lessonRows) {
			const list = lessonsByEnrollment.get(row.enrollmentId);
			const snap: FeedbackTriggerLessonSnapshot = {
				status: row.status,
				completedAtMs: toEpochMs(row.completedAt),
			};
			if (list) list.push(snap);
			else lessonsByEnrollment.set(row.enrollmentId, [snap]);
		}

		for (const pkg of packageRows) {
			if (pkg.enrollmentId && pkg.total > 0) {
				packageTotalByEnrollment.set(pkg.enrollmentId, pkg.total);
			}
		}
	}

	return { lessonsByEnrollment, packageTotalByEnrollment };
}

async function loadExistingAutoDedupeKeys(
	db: Db,
	keys: readonly string[],
): Promise<Set<string>> {
	const existing = new Set<string>();
	const uniqueKeys = [...new Set(keys.filter(Boolean))];
	for (let i = 0; i < uniqueKeys.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
		const slice = uniqueKeys.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
		const rows = await db
			.select({ autoDedupeKey: feedbackDispatch.autoDedupeKey })
			.from(feedbackDispatch)
			.where(
				and(
					isNotNull(feedbackDispatch.autoDedupeKey),
					inArray(feedbackDispatch.autoDedupeKey, slice),
				),
			);
		for (const row of rows) {
			if (row.autoDedupeKey) existing.add(row.autoDedupeKey);
		}
	}
	return existing;
}

async function loadExistingPendingFormClassKeys(
	db: Db,
	orgId: string,
	studentIds: readonly string[],
): Promise<Set<string>> {
	const existing = new Set<string>();
	const uniqueStudents = [...new Set(studentIds.filter(Boolean))];
	for (let i = 0; i < uniqueStudents.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
		const slice = uniqueStudents.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
		const rows = await db
			.select({
				formId: feedbackDispatch.formId,
				studentId: feedbackDispatch.studentId,
				classId: feedbackDispatch.classId,
			})
			.from(feedbackDispatch)
			.where(
				and(
					eq(feedbackDispatch.orgId, orgId),
					inArray(feedbackDispatch.studentId, slice),
					eq(feedbackDispatch.status, "pending"),
				),
			);
		for (const row of rows) {
			existing.add(`${row.formId}:${row.studentId}:${row.classId ?? "direct"}`);
		}
	}
	return existing;
}

function parseCompletedSessionCountFromContext(
	rawJson: string | null,
): number | null {
	if (!rawJson) return null;
	try {
		const parsed: unknown = JSON.parse(rawJson);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return null;
		}
		const rec = parsed as Record<string, unknown>;
		if (
			typeof rec.completedSessionCount === "number" &&
			Number.isInteger(rec.completedSessionCount) &&
			rec.completedSessionCount >= 0
		) {
			return rec.completedSessionCount;
		}
		if (
			rec.triggerType === "session_milestone" &&
			typeof rec.milestoneSessionNumber === "number" &&
			Number.isInteger(rec.milestoneSessionNumber) &&
			rec.milestoneSessionNumber >= 1
		) {
			return rec.milestoneSessionNumber;
		}
		return null;
	} catch {
		return null;
	}
}

async function loadExistingAutoFormEnrollmentCountKeys(
	db: Db,
	orgId: string,
	enrollmentIds: readonly string[],
): Promise<Set<string>> {
	const existing = new Set<string>();
	const uniqueIds = [...new Set(enrollmentIds.filter(Boolean))];
	for (let i = 0; i < uniqueIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
		const slice = uniqueIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
		const rows = await db
			.select({
				formId: feedbackDispatch.formId,
				enrollmentId: feedbackDispatch.enrollmentId,
				triggerContextJson: feedbackDispatch.triggerContextJson,
			})
			.from(feedbackDispatch)
			.where(
				and(
					eq(feedbackDispatch.orgId, orgId),
					inArray(feedbackDispatch.enrollmentId, slice),
					eq(feedbackDispatch.source, "auto"),
					ne(feedbackDispatch.status, "cancelled"),
				),
			);
		for (const row of rows) {
			if (!row.enrollmentId) continue;
			const count = parseCompletedSessionCountFromContext(
				row.triggerContextJson,
			);
			if (count !== null) {
				existing.add(`${row.formId}:${row.enrollmentId}:${count}`);
			}
		}
	}
	return existing;
}

async function insertStagedAutoDispatches(
	db: Db,
	items: Array<typeof feedbackDispatch.$inferInsert>,
): Promise<number> {
	if (items.length === 0) return 0;
	for (let i = 0; i < items.length; i += FEEDBACK_D1_BATCH_CHUNK) {
		const slice = items.slice(i, i + FEEDBACK_D1_BATCH_CHUNK);
		const [firstStmt, ...restStmts] = slice.map((item) =>
			db.insert(feedbackDispatch).values(item).onConflictDoNothing(),
		);
		if (firstStmt) {
			await db.batch([firstStmt, ...restStmts]);
		}
	}
	return items.length;
}

/**
 * Layer 1 — Eager Post-Attendance Hook (chạy qua `deps.runInBackground` sau khi GV điểm danh/check-in).
 */
export async function evaluateFeedbackAutoTriggersForEnrollments(
	db: Db,
	params: {
		orgId: string;
		classId: string;
		completedEnrollmentIds?: readonly string[];
		revertedEnrollmentIds?: readonly string[];
		now?: Date;
	},
): Promise<{ createdCount: number; deletedCount: number }> {
	const completedIds = [
		...new Set((params.completedEnrollmentIds ?? []).filter(Boolean)),
	];
	const revertedIds = [
		...new Set((params.revertedEnrollmentIds ?? []).filter(Boolean)),
	];
	if (completedIds.length === 0 && revertedIds.length === 0) {
		return { createdCount: 0, deletedCount: 0 };
	}

	const now = params.now ?? new Date();
	let createdCount = 0;
	let deletedCount = 0;

	const activeRules =
		completedIds.length > 0
			? await db
					.select({
						id: feedbackTriggerRule.id,
						formId: feedbackTriggerRule.formId,
						triggerType: feedbackTriggerRule.triggerType,
						milestoneSessionNumber: feedbackTriggerRule.milestoneSessionNumber,
						scope: feedbackTriggerRule.scope,
						orgId: feedbackTriggerRule.orgId,
						classId: feedbackTriggerRule.classId,
						classType: feedbackTriggerRule.classType,
						enabled: feedbackTriggerRule.enabled,
						effectiveFrom: feedbackTriggerRule.effectiveFrom,
						formStatus: feedbackForm.status,
						formOrgId: feedbackForm.orgId,
					})
					.from(feedbackTriggerRule)
					.innerJoin(
						feedbackForm,
						eq(feedbackTriggerRule.formId, feedbackForm.id),
					)
					.where(
						and(
							eq(feedbackTriggerRule.enabled, true),
							eq(feedbackForm.status, "active"),
							or(
								eq(feedbackTriggerRule.scope, "global"),
								and(
									eq(feedbackTriggerRule.scope, "org"),
									eq(feedbackTriggerRule.orgId, params.orgId),
								),
								and(
									eq(feedbackTriggerRule.scope, "class"),
									eq(feedbackTriggerRule.orgId, params.orgId),
									eq(feedbackTriggerRule.classId, params.classId),
								),
							),
						),
					)
					.orderBy(
						asc(feedbackTriggerRule.createdAt),
						asc(feedbackTriggerRule.id),
					)
			: [];

	if (activeRules.length === 0 && revertedIds.length === 0) {
		return { createdCount: 0, deletedCount: 0 };
	}

	const [classRow] = await db
		.select({
			id: classTable.id,
			orgId: classTable.orgId,
			name: classTable.name,
			type: classTable.type,
			status: classTable.status,
			schedulingMode: classTable.schedulingMode,
			sessionsTotal: classTable.sessionsTotal,
			orgName: organization.name,
			centerOrgId: center.orgId,
		})
		.from(classTable)
		.innerJoin(organization, eq(classTable.orgId, organization.id))
		.leftJoin(center, eq(center.orgId, classTable.orgId))
		.where(
			and(
				eq(classTable.id, params.classId),
				eq(classTable.orgId, params.orgId),
			),
		)
		.limit(1);

	if (classRow && classRow.status === "active" && activeRules.length > 0) {
		const matchingRules = activeRules.filter((r) =>
			ruleMatchesClass(
				r,
				{ status: r.formStatus, orgId: r.formOrgId },
				{ ...classRow, inCenter: classRow.centerOrgId !== null },
			),
		);

		if (matchingRules.length > 0) {
			const activeEnrollments: Array<{
				id: string;
				studentId: string;
				status: string;
			}> = [];
			for (
				let i = 0;
				i < completedIds.length;
				i += FEEDBACK_D1_IN_ARRAY_CHUNK
			) {
				const slice = completedIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
				const rows = await db
					.select({
						id: enrollment.id,
						studentId: enrollment.studentId,
						status: enrollment.status,
					})
					.from(enrollment)
					.innerJoin(student, eq(enrollment.studentId, student.id))
					.where(
						and(
							eq(enrollment.orgId, params.orgId),
							eq(enrollment.classId, classRow.id),
							eq(enrollment.status, "active"),
							inArray(enrollment.id, slice),
							notLike(student.id, "demo-student:%"),
						),
					);
				activeEnrollments.push(...rows);
			}

			if (activeEnrollments.length > 0) {
				const enrIds = activeEnrollments.map((e) => e.id);
				const studentIds = activeEnrollments.map((e) => e.studentId);
				const candidateAutoKeys: string[] = [];
				for (const enr of activeEnrollments) {
					for (const rule of matchingRules) {
						candidateAutoKeys.push(`auto:${rule.id}:${enr.id}`);
					}
				}

				const [
					{ lessonsByEnrollment, packageTotalByEnrollment },
					existingAutoKeys,
					existingPendingKeys,
					existingAutoSessionCountKeys,
				] = await Promise.all([
					loadLessonsAndPackagesByEnrollment(db, params.orgId, enrIds),
					loadExistingAutoDedupeKeys(db, candidateAutoKeys),
					loadExistingPendingFormClassKeys(db, params.orgId, studentIds),
					loadExistingAutoFormEnrollmentCountKeys(db, params.orgId, enrIds),
				]);

				const stagedDispatches: Array<typeof feedbackDispatch.$inferInsert> =
					[];

				for (const enr of activeEnrollments) {
					const lessons = lessonsByEnrollment.get(enr.id) ?? [];
					const packageTotal = packageTotalByEnrollment.get(enr.id) ?? null;

					for (const rule of matchingRules) {
						const autoDedupeKey = `auto:${rule.id}:${enr.id}`;
						if (existingAutoKeys.has(autoDedupeKey)) {
							continue;
						}
						const pendingKey = `${rule.formId}:${enr.studentId}:${classRow.id}`;
						if (existingPendingKeys.has(pendingKey)) {
							continue;
						}
						const effectiveFromMs = toEpochMs(rule.effectiveFrom) ?? 0;
						const evalRes = evaluateEnrollmentRuleEligibility({
							classInfo: classRow,
							enrollmentStatus: enr.status,
							packageTotal,
							lessons,
							rule: {
								triggerType: rule.triggerType,
								milestoneSessionNumber: rule.milestoneSessionNumber,
								effectiveFromMs,
							},
						});
						if (!evalRes.eligible) {
							continue;
						}

						const sessionCountKey = `${rule.formId}:${enr.id}:${evalRes.completedTotal}`;
						if (existingAutoSessionCountKeys.has(sessionCountKey)) {
							continue;
						}

						existingAutoKeys.add(autoDedupeKey);
						existingPendingKeys.add(pendingKey);
						existingAutoSessionCountKeys.add(sessionCountKey);
						stagedDispatches.push({
							id: crypto.randomUUID(),
							orgId: params.orgId,
							formId: rule.formId,
							studentId: enr.studentId,
							classId: classRow.id,
							enrollmentId: enr.id,
							source: "auto",
							triggerRuleId: rule.id,
							manualBatchId: null,
							autoDedupeKey,
							manualDedupeKey: null,
							triggerContextJson: buildAutoTriggerContextJson({
								triggerType: rule.triggerType,
								milestoneSessionNumber: rule.milestoneSessionNumber,
								completedSessionCount: evalRes.completedTotal,
								className: classRow.name,
								orgName: classRow.orgName,
							}),
							status: "pending",
							snoozedSessionId: null,
							snoozedAt: null,
							createdAt: now,
							submittedAt: null,
							dismissedAt: null,
							cancelledAt: null,
						});
					}
				}

				createdCount = await insertStagedAutoDispatches(db, stagedDispatches);
			}
		}
	}

	if (revertedIds.length > 0) {
		const pendingAutoDispatches: Array<{
			id: string;
			enrollmentId: string | null;
			triggerRuleId: string | null;
			ruleTriggerType: FeedbackTriggerType | null;
			ruleMilestone: number | null;
			ruleEffectiveFrom: Date | number | null;
		}> = [];

		for (let i = 0; i < revertedIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
			const slice = revertedIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
			const rows = await db
				.select({
					id: feedbackDispatch.id,
					enrollmentId: feedbackDispatch.enrollmentId,
					triggerRuleId: feedbackDispatch.triggerRuleId,
					ruleTriggerType: feedbackTriggerRule.triggerType,
					ruleMilestone: feedbackTriggerRule.milestoneSessionNumber,
					ruleEffectiveFrom: feedbackTriggerRule.effectiveFrom,
				})
				.from(feedbackDispatch)
				.leftJoin(
					feedbackTriggerRule,
					eq(feedbackDispatch.triggerRuleId, feedbackTriggerRule.id),
				)
				.where(
					and(
						eq(feedbackDispatch.orgId, params.orgId),
						eq(feedbackDispatch.classId, params.classId),
						inArray(feedbackDispatch.enrollmentId, slice),
						eq(feedbackDispatch.source, "auto"),
						eq(feedbackDispatch.status, "pending"),
					),
				);
			pendingAutoDispatches.push(...rows);
		}

		if (pendingAutoDispatches.length > 0) {
			const revEnrIds = [
				...new Set(
					pendingAutoDispatches
						.map((d) => d.enrollmentId)
						.filter((id): id is string => Boolean(id)),
				),
			];

			const enrollmentStatusMap = new Map<string, string>();
			for (let i = 0; i < revEnrIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
				const slice = revEnrIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
				const enrRows = await db
					.select({ id: enrollment.id, status: enrollment.status })
					.from(enrollment)
					.where(
						and(
							eq(enrollment.orgId, params.orgId),
							inArray(enrollment.id, slice),
						),
					);
				for (const r of enrRows) {
					enrollmentStatusMap.set(r.id, r.status);
				}
			}

			const { lessonsByEnrollment, packageTotalByEnrollment } =
				await loadLessonsAndPackagesByEnrollment(db, params.orgId, revEnrIds);

			const dispatchIdsToDelete: string[] = [];
			for (const dispatch of pendingAutoDispatches) {
				if (
					!dispatch.enrollmentId ||
					!dispatch.triggerRuleId ||
					!dispatch.ruleTriggerType ||
					!classRow
				) {
					continue;
				}
				const enrStatus = enrollmentStatusMap.get(dispatch.enrollmentId) ?? "";
				const lessons = lessonsByEnrollment.get(dispatch.enrollmentId) ?? [];
				const packageTotal =
					packageTotalByEnrollment.get(dispatch.enrollmentId) ?? null;
				const effectiveFromMs = toEpochMs(dispatch.ruleEffectiveFrom) ?? 0;

				const evalRes = evaluateEnrollmentRuleEligibility({
					classInfo: classRow,
					enrollmentStatus: enrStatus,
					packageTotal,
					lessons,
					rule: {
						triggerType: dispatch.ruleTriggerType,
						milestoneSessionNumber: dispatch.ruleMilestone,
						effectiveFromMs,
					},
				});

				if (!evalRes.eligible) {
					dispatchIdsToDelete.push(dispatch.id);
				}
			}

			for (
				let i = 0;
				i < dispatchIdsToDelete.length;
				i += FEEDBACK_D1_IN_ARRAY_CHUNK
			) {
				const slice = dispatchIdsToDelete.slice(
					i,
					i + FEEDBACK_D1_IN_ARRAY_CHUNK,
				);
				await db
					.delete(feedbackDispatch)
					.where(
						and(
							eq(feedbackDispatch.orgId, params.orgId),
							eq(feedbackDispatch.classId, params.classId),
							inArray(feedbackDispatch.id, slice),
							eq(feedbackDispatch.source, "auto"),
							eq(feedbackDispatch.status, "pending"),
						),
					);
				deletedCount += slice.length;
			}
		}
	}

	return { createdCount, deletedCount };
}

/**
 * Wrapper an toàn gọi trong `kernel.ts` tại 4 điểm hoàn thành buổi học.
 * Luôn bọc try/catch để không bao giờ làm hỏng điểm danh/check-in chính của giáo viên.
 */
export async function runFeedbackAutoTriggerHook(
	deps: {
		getDb(): Db;
		runInBackground?: (promise: Promise<unknown>) => void;
	},
	params: {
		orgId: string;
		classId: string;
		completedEnrollmentIds?: readonly string[];
		revertedEnrollmentIds?: readonly string[];
		now?: Date;
	},
): Promise<void> {
	const hasWork =
		(params.completedEnrollmentIds?.length ?? 0) > 0 ||
		(params.revertedEnrollmentIds?.length ?? 0) > 0;
	if (!hasWork) return;

	const work = (async () => {
		try {
			await evaluateFeedbackAutoTriggersForEnrollments(deps.getDb(), params);
		} catch (error) {
			console.error("[feedback] auto-trigger hook failed", {
				orgId: params.orgId,
				classId: params.classId,
				error,
			});
		}
	})();

	if (deps.runInBackground) {
		deps.runInBackground(work);
	} else {
		await work;
	}
}

/**
 * Layer 2 — Lazy Idempotent Reconciliation chạy khi học viên gọi `GET /api/student/feedback/pending`.
 * Có fast-path 0 query bảng `lesson` khi không có rule hoặc toàn bộ cặp `(rule, enrollment)` đã tồn tại.
 */
export async function reconcileStudentAutoFeedbackDispatches(
	db: Db,
	params: {
		orgId: string;
		studentId: string;
		now?: Date;
	},
): Promise<{ createdCount: number }> {
	if (params.studentId.startsWith("demo-student:")) {
		return { createdCount: 0 };
	}

	const enrollments = await db
		.select({
			id: enrollment.id,
			status: enrollment.status,
			classId: classTable.id,
			classOrgId: classTable.orgId,
			className: classTable.name,
			classType: classTable.type,
			classStatus: classTable.status,
			schedulingMode: classTable.schedulingMode,
			sessionsTotal: classTable.sessionsTotal,
			orgName: organization.name,
			centerOrgId: center.orgId,
		})
		.from(enrollment)
		.innerJoin(classTable, eq(enrollment.classId, classTable.id))
		.innerJoin(organization, eq(enrollment.orgId, organization.id))
		.leftJoin(center, eq(center.orgId, enrollment.orgId))
		.where(
			and(
				eq(enrollment.orgId, params.orgId),
				eq(enrollment.studentId, params.studentId),
				eq(enrollment.status, "active"),
				eq(classTable.orgId, params.orgId),
				eq(classTable.status, "active"),
			),
		);

	if (enrollments.length === 0) {
		return { createdCount: 0 };
	}

	const activeClassIds = [...new Set(enrollments.map((e) => e.classId))];
	const activeRules: Array<{
		id: string;
		formId: string;
		triggerType: FeedbackTriggerType;
		milestoneSessionNumber: number | null;
		scope: string;
		orgId: string | null;
		classId: string | null;
		classType: string | null;
		enabled: boolean;
		effectiveFrom: Date | number;
		formStatus: string;
		formOrgId: string | null;
	}> = [];

	// Fast-path 2: đọc rule khớp (global | org | class) theo chunk 50 classId
	for (let i = 0; i < activeClassIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
		const classSlice = activeClassIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
		const rows = await db
			.select({
				id: feedbackTriggerRule.id,
				formId: feedbackTriggerRule.formId,
				triggerType: feedbackTriggerRule.triggerType,
				milestoneSessionNumber: feedbackTriggerRule.milestoneSessionNumber,
				scope: feedbackTriggerRule.scope,
				orgId: feedbackTriggerRule.orgId,
				classId: feedbackTriggerRule.classId,
				classType: feedbackTriggerRule.classType,
				enabled: feedbackTriggerRule.enabled,
				effectiveFrom: feedbackTriggerRule.effectiveFrom,
				formStatus: feedbackForm.status,
				formOrgId: feedbackForm.orgId,
			})
			.from(feedbackTriggerRule)
			.innerJoin(feedbackForm, eq(feedbackTriggerRule.formId, feedbackForm.id))
			.where(
				and(
					eq(feedbackTriggerRule.enabled, true),
					eq(feedbackForm.status, "active"),
					or(
						eq(feedbackTriggerRule.scope, "global"),
						and(
							eq(feedbackTriggerRule.scope, "org"),
							eq(feedbackTriggerRule.orgId, params.orgId),
						),
						and(
							eq(feedbackTriggerRule.scope, "class"),
							eq(feedbackTriggerRule.orgId, params.orgId),
							inArray(feedbackTriggerRule.classId, classSlice),
						),
					),
				),
			)
			.orderBy(asc(feedbackTriggerRule.createdAt), asc(feedbackTriggerRule.id));

		for (const row of rows) {
			if (!activeRules.some((existing) => existing.id === row.id)) {
				activeRules.push(row);
			}
		}
	}

	if (activeRules.length === 0) {
		return { createdCount: 0 };
	}

	type CandidatePair = {
		enr: (typeof enrollments)[number];
		rule: (typeof activeRules)[number];
		autoDedupeKey: string;
	};
	const candidatePairs: CandidatePair[] = [];
	for (const enr of enrollments) {
		for (const rule of activeRules) {
			if (
				ruleMatchesClass(
					rule,
					{ status: rule.formStatus, orgId: rule.formOrgId },
					{
						id: enr.classId,
						orgId: enr.classOrgId,
						type: enr.classType,
						status: enr.classStatus,
						inCenter: enr.centerOrgId !== null,
					},
				)
			) {
				candidatePairs.push({
					enr,
					rule,
					autoDedupeKey: `auto:${rule.id}:${enr.id}`,
				});
			}
		}
	}

	if (candidatePairs.length === 0) {
		return { createdCount: 0 };
	}

	// Fast-path 3: kiểm tra covering index `feedback_dispatch_auto_dedupe_uq`
	const existingAutoKeys = await loadExistingAutoDedupeKeys(
		db,
		candidatePairs.map((p) => p.autoDedupeKey),
	);
	const missingPairs = candidatePairs.filter(
		(p) => !existingAutoKeys.has(p.autoDedupeKey),
	);
	if (missingPairs.length === 0) {
		return { createdCount: 0 };
	}

	const missingEnrollmentIds = [...new Set(missingPairs.map((p) => p.enr.id))];
	const [
		{ lessonsByEnrollment, packageTotalByEnrollment },
		existingPendingKeys,
		existingAutoSessionCountKeys,
	] = await Promise.all([
		loadLessonsAndPackagesByEnrollment(db, params.orgId, missingEnrollmentIds),
		loadExistingPendingFormClassKeys(db, params.orgId, [params.studentId]),
		loadExistingAutoFormEnrollmentCountKeys(
			db,
			params.orgId,
			missingEnrollmentIds,
		),
	]);

	const now = params.now ?? new Date();
	const stagedDispatches: Array<typeof feedbackDispatch.$inferInsert> = [];

	for (const { enr, rule, autoDedupeKey } of missingPairs) {
		const pendingKey = `${rule.formId}:${params.studentId}:${enr.classId}`;
		if (existingPendingKeys.has(pendingKey)) {
			continue;
		}
		const lessons = lessonsByEnrollment.get(enr.id) ?? [];
		const packageTotal = packageTotalByEnrollment.get(enr.id) ?? null;
		const effectiveFromMs = toEpochMs(rule.effectiveFrom) ?? 0;

		const evalRes = evaluateEnrollmentRuleEligibility({
			classInfo: {
				status: enr.classStatus,
				type: enr.classType,
				schedulingMode: enr.schedulingMode,
				sessionsTotal: enr.sessionsTotal,
			},
			enrollmentStatus: enr.status,
			packageTotal,
			lessons,
			rule: {
				triggerType: rule.triggerType,
				milestoneSessionNumber: rule.milestoneSessionNumber,
				effectiveFromMs,
			},
		});
		if (!evalRes.eligible) {
			continue;
		}

		const sessionCountKey = `${rule.formId}:${enr.id}:${evalRes.completedTotal}`;
		if (existingAutoSessionCountKeys.has(sessionCountKey)) {
			continue;
		}

		existingPendingKeys.add(pendingKey);
		existingAutoSessionCountKeys.add(sessionCountKey);
		stagedDispatches.push({
			id: crypto.randomUUID(),
			orgId: params.orgId,
			formId: rule.formId,
			studentId: params.studentId,
			classId: enr.classId,
			enrollmentId: enr.id,
			source: "auto",
			triggerRuleId: rule.id,
			manualBatchId: null,
			autoDedupeKey,
			manualDedupeKey: null,
			triggerContextJson: buildAutoTriggerContextJson({
				triggerType: rule.triggerType,
				milestoneSessionNumber: rule.milestoneSessionNumber,
				completedSessionCount: evalRes.completedTotal,
				className: enr.className,
				orgName: enr.orgName,
			}),
			status: "pending",
			snoozedSessionId: null,
			snoozedAt: null,
			createdAt: now,
			submittedAt: null,
			dismissedAt: null,
			cancelledAt: null,
		});
	}

	const createdCount = await insertStagedAutoDispatches(db, stagedDispatches);
	return { createdCount };
}
