import type {
	OrgMergeBlockerCode,
	OrgMergeNotices,
} from "@teacher-os/api/org-merge-contracts";
import { resolveSelfRegistrationOrgId } from "@teacher-os/auth/student-provisioning";
import { placementTest } from "@teacher-os/db/schema/placement-test";
import type { PromptOwnerKind } from "@teacher-os/db/schema/prompt-owner";
import { and, eq, isNotNull, type SQL, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { STALE_GRADING_AFTER_MS } from "../ai-grading/release-stale";
import { STALE_IMPORT_AFTER_MS } from "../exam-import/release-stale";
import { PLACEMENT_AI_STALE_AFTER_MS } from "../placement-ai/run-placement-grading";
import {
	type ResolveLeadOrgDeps,
	resolveLeadTargetOrg,
} from "../resolve-lead-org";
import { SPEAKING_ANALYSIS_STALE_AFTER_MS } from "../speaking-analysis/service";
import { isListedStudentSql } from "../students/listed-students";
import { privateContent } from "./private-content";
import { coursesWithSameName, isPartOfMerge } from "./row-selection";
import { type MergeScope, ruleOf, TABLE_RULES } from "./rules";

export interface MergeEnvironment extends ResolveLeadOrgDeps {
	now: Date;
	/** Giờ thật sau khi lô chạy xong; lô lớn có thể mất hàng chục giây. */
	clock?: () => Date;
	/** Lô đang được chuẩn bị; nó không tự chặn chính nó. */
	ownBatchId?: string;
	/** Thay cho `MAX_TAKE_BACK_LOAD`, để test không phải tạo hàng vạn dòng. */
	maxTakeBackLoad?: number;
}

/**
 * Khối lượng tối đa của lô hoàn tác, tính bằng số dòng phải trả về. Lô nặng nhất của
 * cả quá trình là lô này, không phải lô gộp: lần gộp chỉ được chạy khi chắc chắn trả
 * lại được trong 30 giây của D1.
 *
 * Trường hợp nặng nhất đã đo trên workerd: một bảng có rất nhiều dòng, 100 cặp học
 * viên, khối lượng 43.348 mất 11,7 giây, tức khoảng 0,27 ms mỗi dòng. Dữ liệu trải đều
 * nhiều bảng nhẹ hơn khoảng ba lần. Mỗi dòng của trung tâm cũng phải xét, mất khoảng
 * một phần tám. Giới hạn này giữ trường hợp nặng nhất dưới 10 giây.
 *
 * Dòng sinh ra sau khi gộp không nằm trong con số này: có lần một lô đã được duyệt mất
 * 13,4 giây, nên lúc xem trước hoàn tác phải đo lại.
 *
 * Trên D1 thật (staging, 28/12/2026): 31.108 mất 2,8 giây và 7.251, dồn vào một học viên,
 * mất 1,3 giây. Số cao nhất, 0,184 ms mỗi dòng, cho giới hạn này khoảng 6,4 giây.
 */
export const MAX_TAKE_BACK_LOAD = 35_000;
const CENTER_ROWS_PER_MOVED_ROW = 8;

/**
 * Một cách tính cho cả hai lần đo. Trước khi gộp, `handledRows` là mọi dòng sẽ được
 * chuyển hoặc đi theo; lúc xem trước hoàn tác thì xem `takeBackLoadQueries`.
 * `centerRows` là các dòng còn lại của trung tâm.
 */
export const takeBackLoad = (handledRows: number, centerRows: number): number =>
	handledRows + Math.ceil(centerRows / CENTER_ROWS_PER_MOVED_ROW);

const MINUTE_MS = 60_000;
/** Lượt làm mở trong khoảng này được coi là đang có người làm. */
const OPEN_ATTEMPT_MS = 180 * MINUTE_MS;
/** Bài vừa nộp hoặc vừa tải file còn có thể được ghi tiếp. */
const RECENT_WRITE_MS = 10 * MINUTE_MS;

/** Bảng chỉ có nghĩa ở trung tâm; `center` có lý do từ chối riêng. */
const CENTER_ONLY_TABLES = Object.keys(TABLE_RULES).filter(
	(table) => ruleOf(table).action.type === "empty" && table !== "center",
);

const rowsIn = (table: string, orgId: string, where?: SQL): SQL =>
	sql`(SELECT count(*) FROM ${sql.identifier(table)} t WHERE t.org_id = ${orgId}${where ? sql` AND ${where}` : sql``})`;

interface RunningWork {
	code: OrgMergeBlockerCode;
	table: string;
	/** Điều kiện trên bí danh `t`. */
	when: SQL;
}

/**
 * Việc đang chạy dở sẽ ghi kết quả vào trung tâm mà nó nhớ từ lúc bắt đầu, nên
 * không được đổi chỗ dữ liệu lúc này, dù là gộp hay tách ra. Việc AI quá hạn của
 * chính nó đã chết: kết quả đến muộn bị bỏ, nên nó không chặn mãi.
 */
export function runningWork(now: Date): readonly RunningWork[] {
	const openSince = now.getTime() - OPEN_ATTEMPT_MS;
	const recently = now.getTime() - RECENT_WRITE_MS;
	const aliveSince = (staleAfterMs: number) => now.getTime() - staleAfterMs;
	return [
		{
			code: "AI_GRADING_RUNNING",
			table: "ai_grading_draft",
			when: sql`t.status = 'ai_processing' AND t.started_at > ${aliveSince(STALE_GRADING_AFTER_MS)}`,
		},
		{
			code: "SPEAKING_ANALYSIS_RUNNING",
			table: "speaking_transcript_analysis",
			when: sql`t.status = 'processing' AND t.started_at > ${aliveSince(SPEAKING_ANALYSIS_STALE_AFTER_MS)}`,
		},
		{
			code: "PLACEMENT_GRADING_RUNNING",
			table: "placement_test_submission",
			when: sql`t.ai_status = 'processing' AND t.ai_started_at > ${aliveSince(PLACEMENT_AI_STALE_AFTER_MS)}`,
		},
		{
			code: "EXAM_IMPORT_RUNNING",
			table: "exam_import_job",
			when: sql`t.import_status = 'processing' AND t.started_at > ${aliveSince(STALE_IMPORT_AFTER_MS)}`,
		},
		{
			// `pending` là trạng thái của mọi buổi chưa có video, kể cả buổi sắp học;
			// chỉ hợp đồng tải còn hạn mới nói rằng một lượt tải đang chạy.
			code: "RECORDINGS_SYNCING",
			table: "class_session_meeting",
			when: sql`t.recording_reup_lease_until > ${now.getTime()}`,
		},
		{
			code: "ATTEMPTS_ACTIVE",
			table: "quiz_attempt",
			when: sql`(
				(t.status = 'in_progress' AND t.started_at > ${openSince})
				OR t.submitted_at > ${recently}
				OR t.media_uploaded_at > ${recently}
				OR EXISTS (SELECT 1 FROM quiz_attempt_media m WHERE m.attempt_id = t.id AND m.uploaded_at > ${recently})
			)`,
		},
	];
}

/** Một lý do cho mỗi truy vấn; kết quả lớn hơn 0 thì chặn. */
export function blockerCountQueries(
	{ sourceOrgId, targetOrgId, studentPairs }: MergeScope,
	now: Date,
	ownBatchId = "",
): Partial<Record<OrgMergeBlockerCode, SQL>> {
	const inSource = (table: string, where?: SQL) =>
		rowsIn(table, sourceOrgId, where);
	const pairs = JSON.stringify(
		studentPairs.map((p) => [p.sourceStudentId, p.targetStudentId]),
	);
	return {
		SOURCE_NOT_FOUND: sql`(SELECT NOT EXISTS (SELECT 1 FROM organization WHERE id = ${sourceOrgId}))`,
		SOURCE_IS_CENTER: inSource("center"),
		SAME_ORG: sql`(SELECT ${sourceOrgId} = ${targetOrgId})`,
		TARGET_NOT_ACTIVE_CENTER: sql`(SELECT NOT EXISTS (SELECT 1 FROM center WHERE org_id = ${targetOrgId} AND status = 'active'))`,
		// Lô mới xem trước mà chưa chạy không giữ khóa, và được thay bằng lô mới.
		SOURCE_ALREADY_MERGING: sql`(SELECT count(*) FROM org_merge_batch WHERE source_org_id = ${sourceOrgId} AND (status IN ('applied', 'verified') OR EXISTS (SELECT 1 FROM user_write_lock l WHERE l.batch_id = org_merge_batch.id)) AND id <> ${ownBatchId})`,
		// Còn dòng chưa về đúng nơi mà chưa ai đối chiếu: lần gộp mới sẽ mang chúng theo.
		RELEASED_MERGE_UNVERIFIED: sql`(SELECT count(*) FROM org_merge_batch b WHERE b.released_at IS NOT NULL AND (b.target_org_id = ${targetOrgId} OR b.source_org_id = ${sourceOrgId} OR b.teacher_user_id IN (SELECT own.user_id FROM membership own WHERE own.org_id = ${sourceOrgId})))`,
		// Số thành viên lệch so với một.
		SOURCE_MEMBER_COUNT: sql`(SELECT abs(count(*) - 1) FROM membership WHERE org_id = ${sourceOrgId})`,
		TEACHER_IS_CENTER_OWNER: sql`(SELECT count(*) FROM membership other WHERE other.org_id <> ${sourceOrgId} AND other.role = 'owner' AND other.user_id IN (SELECT own.user_id FROM membership own WHERE own.org_id = ${sourceOrgId}))`,
		TEACHER_HAS_OTHER_MEMBERSHIPS: sql`(SELECT
			(SELECT count(*) FROM membership other WHERE other.org_id <> ${sourceOrgId} AND other.role <> 'owner' AND other.user_id IN (SELECT own.user_id FROM membership own WHERE own.org_id = ${sourceOrgId}))
			+ (SELECT count(*) FROM membership_suspension ms WHERE ms.restored_at IS NULL AND ms.user_id IN (SELECT own.user_id FROM membership own WHERE own.org_id = ${sourceOrgId})))`,
		SOURCE_HAS_CENTER_DATA: sql`(SELECT ${sql.join(
			CENTER_ONLY_TABLES.map((table) => inSource(table)),
			sql` + `,
		)})`,
		TRANSACTIONS_UNMATCHED: inSource(
			"payment_transaction",
			sql`t.match_status = 'unmatched'`,
		),
		CREDIT_HELD: inSource("credit_wallet", sql`t.held <> 0`),
		NOTIFICATIONS_QUEUED: inSource(
			"notification_record",
			sql`t.status = 'queued'`,
		),
		WEEKLY_REPORT_RUNNING: inSource(
			"weekly_student_report_run",
			sql`t.status = 'running'`,
		),
		...Object.fromEntries(
			runningWork(now).map(({ code, table, when }) => [
				code,
				inSource(table, when),
			]),
		),
		// Học viên tìm hồ sơ bằng email. Ghép vào hồ sơ có email khác thì người đang
		// đăng nhập bằng email ở nguồn sẽ mất đường vào.
		STUDENT_PAIRS_INVALID: sql`(SELECT count(*) FROM json_each(${pairs}) pair WHERE NOT EXISTS (
			SELECT 1 FROM student old_one JOIN student kept
			WHERE old_one.id = json_extract(pair.value, '$[0]') AND ${isPartOfMerge("student", sql.raw("old_one"), { sourceOrgId })}
				AND kept.id = json_extract(pair.value, '$[1]') AND kept.org_id = ${targetOrgId}
				AND ${isListedStudentSql(sql`kept.id`)}
				AND (trim(old_one.email) = '' OR lower(trim(old_one.email)) = lower(trim(kept.email)))
		))`,
		DEFAULT_COURSE_WITHOUT_MATCH: sql`(SELECT count(*) FROM placement_test_submission t
			JOIN course k ON k.id = t.final_course_id AND k.org_id = ${sourceOrgId}
			JOIN course_category g ON g.id = k.category_id
			WHERE t.org_id = ${sourceOrgId} AND NOT ${isPartOfMerge("course", sql.raw("k"), { sourceOrgId })}
				AND NOT EXISTS (SELECT 1 ${coursesWithSameName(targetOrgId)}))`,
	};
}

/** Một hồ sơ chỉ được xuất hiện trong một cặp, ở cả hai phía. */
export function repeatedPairs({ studentPairs }: MergeScope): number {
	const extra = (ids: string[]) => ids.length - new Set(ids).size;
	return (
		extra(studentPairs.map((pair) => pair.sourceStudentId)) +
		extra(studentPairs.map((pair) => pair.targetStudentId))
	);
}

type CountedNotice = Exclude<
	keyof OrgMergeNotices,
	"duplicateStudentInvitations" | "sameBankAccountAsTarget"
>;

export function noticeCountQueries({
	sourceOrgId,
	targetOrgId,
}: MergeScope): Record<CountedNotice, SQL> {
	const inSource = (table: string, where?: SQL) =>
		rowsIn(table, sourceOrgId, where);
	const t = sql.raw("t");
	const own = (table: string, where?: SQL) =>
		inSource(
			table,
			sql`${isPartOfMerge(table, t, { sourceOrgId })}${where ? sql` AND ${where}` : sql``}`,
		);
	const owned = (kind: PromptOwnerKind) =>
		sql`(SELECT count(*) ${privateContent(kind, { sourceOrgId })})`;
	const stillOwed = sql`t.status <> 'paid' AND t.amount > t.paid_amount`;
	const onSharedForm = sql`EXISTS (SELECT 1 FROM feedback_form f WHERE f.id = t.form_id AND f.org_id IS NULL)`;
	return {
		idleAttempts: own("quiz_attempt", sql`t.status = 'in_progress'`),
		orgWideHolidays: inSource("organization_holiday", sql`t.scope = 'org'`),
		orgWideSurveyRules: inSource(
			"feedback_trigger_rule",
			sql`t.scope = 'org' AND t.enabled = 1 AND NOT ${onSharedForm}`,
		),
		surveyRulesOnSharedForms: inSource(
			"feedback_trigger_rule",
			sql`t.enabled = 1 AND ${onSharedForm}`,
		),
		orgEvents: inSource("org_event"),
		comments: own("comment_bank"),
		messageTemplates: own("message_template"),
		courses: own("course"),
		openInvoices: own("invoice", stillOwed),
		openInvoiceAmount: sql`(SELECT coalesce(sum(t.amount - t.paid_amount), 0) FROM invoice t WHERE t.org_id = ${sourceOrgId} AND ${isPartOfMerge("invoice", t, { sourceOrgId })} AND ${stillOwed})`,
		activeMcpTokens: inSource("mcp_token", sql`t.revoked_at IS NULL`),
		targetNotSeeded: sql`(SELECT count(*) FROM (SELECT 1) WHERE
			NOT EXISTS (SELECT 1 FROM credit_wallet WHERE org_id = ${targetOrgId})
			OR NOT EXISTS (SELECT 1 FROM course_catalog_seed WHERE org_id = ${targetOrgId})
			OR NOT EXISTS (SELECT 1 FROM message_template_seed WHERE org_id = ${targetOrgId}))`,
		monthlyCreditPlan: inSource("credit_wallet", sql`t.plan_kind = 'monthly'`),
		privatePrompts: owned("prompt"),
		privateTests: owned("test"),
		libraryTestsWithOwnPrompts: sql`(SELECT count(*) ${privateContent("test", { sourceOrgId })} AND item.library_ref IS NOT NULL)`,
		privateMaterials: owned("material"),
		privateStudyPacks: owned("study_pack"),
		privateSyllabusTemplates: owned("syllabus"),
		privateVocabDecks: owned("vocab_deck"),
	};
}

/**
 * Nơi website và học viên lạ đang được đưa tới, hỏi bằng chính hàm mà các route
 * dùng. Gộp khi nguồn còn là nơi nhận thì đăng ký mới sẽ rơi vào chỗ trống.
 */
export async function intakeFindings(
	db: Db,
	{ sourceOrgId, targetOrgId }: MergeScope,
	environment: MergeEnvironment,
): Promise<Partial<Record<OrgMergeBlockerCode, number>>> {
	const published = (orgId: string) =>
		db
			.select({ orgId: placementTest.orgId })
			.from(placementTest)
			.where(
				and(eq(placementTest.orgId, orgId), isNotNull(placementTest.published)),
			);
	const [leadOrgId, studentOrgId, sourceTest, targetTest] = await Promise.all([
		resolveLeadTargetOrg(db, environment),
		resolveSelfRegistrationOrgId(db, environment.teacherEmails),
		published(sourceOrgId),
		published(targetOrgId),
	]);
	const websiteUsesEither =
		leadOrgId === sourceOrgId || leadOrgId === targetOrgId;
	return {
		WEBSITE_INTAKE_POINTS_TO_SOURCE: leadOrgId === sourceOrgId ? 1 : 0,
		STUDENT_INTAKE_POINTS_TO_SOURCE: studentOrgId === sourceOrgId ? 1 : 0,
		TARGET_PLACEMENT_TEST_MISSING:
			websiteUsesEither && sourceTest.length > 0 && targetTest.length === 0
				? 1
				: 0,
	};
}
