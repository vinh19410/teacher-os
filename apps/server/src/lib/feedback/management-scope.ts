import { center } from "@teacher-os/db/schema/center";
import {
	feedbackDispatch,
	feedbackForm,
	feedbackManualBatch,
	feedbackQuestion,
	feedbackTriggerRule,
} from "@teacher-os/db/schema/feedback";
import { type SQL, type SQLWrapper, sql } from "drizzle-orm";
import {
	hasUnverifiedMerge,
	isInUnverifiedMerge,
} from "../org-merge/unverified-merge";

/** Người đang quản lý khảo sát, ghi lại trên biểu mẫu, quy tắc và lượt gửi. */
export interface FeedbackActor {
	userId: string;
	email: string;
}

/**
 * Phần dữ liệu khảo sát mà người gọi được chạm tới. Mọi truy vấn của các route
 * quản lý phải đi qua một trong các điều kiện dưới đây.
 */
export interface FeedbackScope {
	/** Trung tâm lấy từ phiên đăng nhập; `null` với super admin của nền tảng. */
	readonly orgId: string | null;
	/** Dòng có cột trung tâm này nằm trong phạm vi; cột `null` là dữ liệu chung. */
	visible(orgColumn: SQLWrapper): SQL;
	/**
	 * Điều kiện khi tra lớp, học viên và trung tâm được chọn làm đích gửi. Super
	 * admin không bị lọc ở bước này để nhận đúng lý do từ chối thay vì "không tìm
	 * thấy".
	 */
	target(orgColumn: SQLWrapper): SQL | undefined;
	/**
	 * Biểu mẫu xem được kết quả. Trung tâm xem được cả biểu mẫu của nền tảng từng
	 * gửi cho học viên của mình, kể cả khi biểu mẫu đó về sau được gắn riêng cho tổ
	 * chức khác; kết quả vẫn chỉ gồm phần của trung tâm đó.
	 */
	hasResults(): SQL;
}

/**
 * Super admin quản lý biểu mẫu dùng chung và khảo sát của các tổ chức cũ. Org có
 * trong bảng `center` tự quản lý khảo sát nên không còn thấy ở đây.
 */
export const PLATFORM_FEEDBACK_SCOPE: FeedbackScope = {
	orgId: null,
	visible: (orgColumn) =>
		sql`(${orgColumn} IS NULL OR ${orgColumn} NOT IN (SELECT fc.org_id FROM ${center} fc))`,
	target: () => undefined,
	hasResults() {
		return this.visible(feedbackForm.orgId);
	},
};

export function centerFeedbackScope(orgId: string): FeedbackScope {
	const visible = (orgColumn: SQLWrapper) => sql`${orgColumn} = ${orgId}`;
	return {
		orgId,
		visible,
		target: visible,
		hasResults: () => sql`(
			${visible(feedbackForm.orgId)}
			OR EXISTS (
				SELECT 1 FROM ${feedbackDispatch} sent
				WHERE sent.form_id = ${feedbackForm.id} AND sent.org_id = ${orgId}
			)
		)`,
	};
}

/** Biểu mẫu mà người gọi được sửa, gửi và gắn quy tắc. */
export function managedForm(scope: FeedbackScope, formId: string): SQL {
	return sql`(${feedbackForm.id} = ${formId} AND ${scope.visible(feedbackForm.orgId)})`;
}

const isMergedForm = sql`(${hasUnverifiedMerge(feedbackForm.orgId)} OR ${isInUnverifiedMerge("feedback_form", feedbackForm.id)})`;
const isMergedRule = sql`(${hasUnverifiedMerge(feedbackTriggerRule.orgId)} OR ${isInUnverifiedMerge("feedback_trigger_rule", feedbackTriggerRule.id)})`;

/**
 * Super admin sắp xóa dòng của một tổ chức đang chờ đối chiếu sau khi gộp hoặc hoàn
 * tác. Ứng dụng không tạo lại được đúng dòng đó, nên sau khi xóa thì không ai đối chiếu
 * xong được nữa. Chủ trung tâm không bị chặn: việc của họ trong lúc chờ xác nhận được.
 * Dùng ngay trong câu lệnh ghi, để không có khoảng hở với lô đang chuyển dữ liệu.
 */
export function deletesMergedRows(
	scope: FeedbackScope,
	target: "form" | "rule",
): SQL {
	if (scope.orgId !== null) return sql`0`;
	if (target === "rule") return isMergedRule;
	// Xóa biểu mẫu là xóa cả quy tắc và đợt gửi của nó; biểu mẫu dùng chung có thể mang
	// quy tắc của từng tổ chức.
	return sql`(${isMergedForm}
		OR EXISTS (SELECT 1 FROM ${feedbackTriggerRule} WHERE ${feedbackTriggerRule.formId} = ${feedbackForm.id} AND ${isMergedRule})
		OR EXISTS (SELECT 1 FROM ${feedbackManualBatch} WHERE ${feedbackManualBatch.formId} = ${feedbackForm.id} AND ${hasUnverifiedMerge(feedbackManualBatch.orgId)}))`;
}

/** Như trên, khi lần sửa biểu mẫu bỏ bớt câu hỏi không có trong `keptIds`. */
export const deletesMergedQuestions = (
	scope: FeedbackScope,
	keptIds: readonly string[],
): SQL =>
	scope.orgId !== null
		? sql`0`
		: sql`(${isMergedForm} AND EXISTS (
			SELECT 1 FROM ${feedbackQuestion} WHERE ${feedbackQuestion.formId} = ${feedbackForm.id}
				AND ${feedbackQuestion.id} NOT IN (SELECT value FROM json_each(${JSON.stringify(keptIds)}))
		))`;
