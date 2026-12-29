import { type SQL, sql } from "drizzle-orm";

/**
 * Quy tắc gộp cho từng bảng, từng khóa duy nhất và từng cột tham chiếu. File này
 * chỉ khai báo; `inventory.ts` cho biết schema thật có gì, và test bắt hai bên
 * phải khớp. Không có quy tắc mặc định: mục mới phải được cân nhắc riêng.
 */
export interface MergeScope {
	sourceOrgId: string;
	targetOrgId: string;
	/** Cặp hồ sơ học viên trùng đã được chủ trung tâm duyệt. */
	studentPairs: readonly StudentPair[];
	/**
	 * Lô có các cặp trên đã nằm trong sổ, tra được theo chỉ mục. Rỗng khi mới xem
	 * trước, lúc chưa có sổ nào.
	 */
	pairsOf?: string;
}

export interface StudentPair {
	sourceStudentId: string;
	targetStudentId: string;
}

/** Điều kiện SQL trên một dòng; `t` là tên hoặc bí danh của bảng. */
export type RowCondition = (t: SQL) => SQL;

export type TableAction =
	/** Đổi `org_id`, trừ những dòng khớp `stays`. */
	| { type: "move"; stays?: RowCondition; note?: string }
	/** Không có `org_id`: dòng đi theo dòng cha mà cột `via` trỏ tới. */
	| { type: "follow"; via: string }
	/** Cả bảng ở lại trung tâm cũ. */
	| { type: "stay"; note: string }
	/** Trung tâm nguồn không được có dòng nào; có thì chặn gộp. */
	| { type: "empty"; note: string }
	/** Không đổi `org_id` hàng loạt mà có thao tác riêng, mô tả ở `note`. */
	| { type: "convert"; note: string }
	/** Không thuộc trung tâm nào. */
	| { type: "outside" };

/** Cách xử lý khi sau khi gộp có hai dòng cùng khóa. */
export type CollisionResolution =
	/** Thêm hậu tố vào tên ở bản chuyển sang. */
	| "suffix"
	/** Bỏ (hoặc thay) giá trị khóa ở bản chuyển sang; giá trị cũ nằm trong sổ. */
	| "clear"
	/** Đánh dấu `library_ref` của bản chuyển sang là bản cũ, giữ cả hai. */
	| "supersede"
	/** Hủy lời mời đang chờ ở trung tâm nguồn. */
	| "cancel-source"
	/** Người dùng phải xử lý trước; công cụ từ chối gộp. */
	| "block";

export type UniqueRule =
	/** Không cột nào của khóa bị đổi, nên không thể sinh trùng. */
	"unchanged" | { probe: CollisionResolution };

export type ReferenceRule =
	/** Hai đầu phải cùng chuyển hoặc cùng ở lại. */
	| {
			type: "together";
			/** Bắt buộc với tham chiếu không có khóa ngoại. */
			parent?: string;
			when?: RowCondition;
	  }
	/** Trỏ tới học viên: đi cùng, hoặc trỏ sang hồ sơ đích nếu là cặp trùng. */
	| { type: "student" }
	/** Trỏ tới dòng ở lại thì chuyển sang dòng tương đương của trung tâm đích. */
	| { type: "repoint"; note: string }
	/** Chỉ lưu dấu vết, không màn hình nào dùng để mở dòng kia. */
	| { type: "history" }
	/** Mã của hệ thống ngoài, thư viện dùng chung hoặc bảng không thuộc trung tâm. */
	| { type: "external" };

export interface TableRule {
	/** Khóa chính như công cụ đang hiểu; ID không bao giờ đổi. */
	pk: readonly string[];
	action: TableAction;
	uniques?: Readonly<Record<string, UniqueRule>>;
	references?: Readonly<Record<string, ReferenceRule>>;
	/** Cột được tính lại khi chuyển, ngoài `org_id` và `student_id`. */
	recomputed?: Readonly<Record<string, (t: SQL, scope: MergeScope) => SQL>>;
}

const TOGETHER = { type: "together" } as const;
const STUDENT = { type: "student" } as const;
const HISTORY = { type: "history" } as const;
const EXTERNAL = { type: "external" } as const;
const softly = (parent: string, when?: RowCondition): ReferenceRule => ({
	type: "together",
	parent,
	...(when ? { when } : {}),
});

const MOVE = { type: "move" } as const;
const OUTSIDE = { type: "outside" } as const;
const ID = ["id"] as const;
const ATTEMPT_ID = ["attempt_id"] as const;
const ORG_ID = ["org_id"] as const;

/** Dòng mẫu của màn chấm bài có mã trung tâm ngay trong ID nên ở lại. */
const isDemo =
	(prefix: string, column = "id"): RowCondition =>
	(t) =>
		sql`${t}.${sql.identifier(column)} = ${sql.raw(`'${prefix}:'`)} || ${t}.org_id`;
const isDemoAttempt = isDemo("demo-attempt", "attempt_id");
const childOfDemo = {
	type: "move",
	stays: isDemoAttempt,
	note: "Dữ liệu của lượt làm mẫu ở lại cùng lượt làm mẫu.",
} as const;

/** Khóa học mặc định còn nguyên như lúc hệ thống tạo. */
const isUntouchedCourse: RowCondition = (t) =>
	sql`(substr(${t}.id, 1, length(${t}.org_id) + 8) = ${t}.org_id || ':course:' AND ${t}.updated_at = ${t}.created_at)`;

const isUntouchedCategory: RowCondition = (t) =>
	sql`(substr(${t}.id, 1, length(${t}.org_id) + 5) = ${t}.org_id || ':cat:' AND ${t}.updated_at = ${t}.created_at AND NOT EXISTS (
		SELECT 1 FROM course inside WHERE inside.org_id = ${t}.org_id AND inside.category_id = ${t}.id AND NOT ${isUntouchedCourse(sql.raw("inside"))}
	))`;

const isUntouchedTemplate: RowCondition = (t) =>
	sql`(${t}.default_slug IS NOT NULL AND ${t}.updated_at = ${t}.created_at)`;

/** Mọi bảng của schema, theo thứ tự chữ cái. */
export const TABLE_RULES: Readonly<Record<string, TableRule>> = {
	account: { pk: ID, action: OUTSIDE },
	ai_grading_draft: {
		pk: ATTEMPT_ID,
		action: childOfDemo,
		references: { attempt_id: TOGETHER },
	},
	assignment: {
		pk: ID,
		action: MOVE,
		references: { student_id: STUDENT },
	},
	assignment_prompt: {
		pk: ID,
		action: { type: "move", stays: isDemo("demo-prompt") },
		uniques: { assignment_prompt_org_library_ref_uq: { probe: "supersede" } },
		references: { library_ref: EXTERNAL },
	},
	assignment_test: {
		pk: ID,
		action: { type: "move", stays: isDemo("demo-test") },
		uniques: { assignment_test_org_library_ref_uq: { probe: "supersede" } },
		references: { library_ref: EXTERNAL },
	},
	assignment_test_part: {
		pk: ID,
		action: { type: "follow", via: "test_id" },
		uniques: { assignment_test_part_test_part_unique: "unchanged" },
		references: { test_id: TOGETHER, prompt_id: TOGETHER },
	},
	attendance_absence_shift: {
		pk: ID,
		action: MOVE,
		uniques: {
			attendance_absence_shift_source_uq: "unchanged",
			attendance_absence_shift_makeup_uq: "unchanged",
			attendance_absence_shift_enrollment_makeup_uq: "unchanged",
		},
		references: {
			class_id: TOGETHER,
			enrollment_id: TOGETHER,
			source_lesson_id: TOGETHER,
			makeup_lesson_id: TOGETHER,
		},
	},
	center: {
		pk: ORG_ID,
		action: {
			type: "empty",
			note: "Nguồn là không gian riêng của một giáo viên, không phải một trung tâm.",
		},
	},
	class: {
		pk: ID,
		action: MOVE,
		references: { syllabus_id: TOGETHER },
	},
	class_assignment: {
		pk: ID,
		action: MOVE,
		references: {
			class_id: TOGETHER,
			prompt_id: TOGETHER,
			class_study_pack_id: softly("class_study_pack"),
		},
	},
	class_assignment_target: {
		pk: ID,
		action: MOVE,
		uniques: {
			class_assignment_target_assignment_student_uq: { probe: "block" },
		},
		references: { assignment_id: TOGETHER, student_id: STUDENT },
	},
	class_material: {
		pk: ["class_id", "material_id"],
		action: MOVE,
		uniques: { class_material_class_pinned_uq: "unchanged" },
		references: { class_id: TOGETHER, material_id: TOGETHER },
	},
	class_session: {
		pk: ID,
		action: MOVE,
		uniques: { class_session_class_date_uq: "unchanged" },
		references: { class_id: TOGETHER },
	},
	class_session_meeting: {
		pk: ID,
		action: MOVE,
		uniques: { class_session_meeting_class_date_uq: "unchanged" },
		references: {
			class_id: TOGETHER,
			zoom_account_id: EXTERNAL,
			zoom_meeting_id: EXTERNAL,
		},
	},
	class_study_pack: {
		pk: ID,
		action: MOVE,
		uniques: { class_study_pack_class_pack_active_uq: "unchanged" },
		references: { class_id: TOGETHER, pack_id: TOGETHER },
	},
	class_teacher_assignment: {
		pk: ID,
		action: {
			type: "empty",
			note: "Chỉ trung tâm mới có phân công lớp; công cụ thêm dòng ở trung tâm đích.",
		},
	},
	comment_bank: {
		pk: ID,
		action: MOVE,
		uniques: { comment_bank_org_operation_uidx: { probe: "clear" } },
		references: { operation_id: EXTERNAL },
	},
	course: {
		pk: ID,
		action: {
			type: "move",
			stays: isUntouchedCourse,
			note: "Khóa mặc định chưa sửa ở lại; trung tâm đích có bộ mặc định riêng.",
		},
		uniques: { course_org_category_name_uq: { probe: "suffix" } },
		references: { category_id: TOGETHER },
	},
	course_catalog_seed: {
		pk: ORG_ID,
		action: { type: "stay", note: "Cờ đã tạo danh mục mặc định." },
	},
	course_category: {
		pk: ID,
		action: {
			type: "move",
			stays: isUntouchedCategory,
			note: "Nhóm mặc định chỉ chuyển khi có khóa tự thêm hoặc đã sửa bên trong.",
		},
		uniques: { course_category_org_name_uq: { probe: "suffix" } },
	},
	credit_usage_log: {
		pk: ID,
		action: {
			type: "stay",
			note: "Sổ chỉ ghi thêm, đi cùng ví cũ; số dư chuyển bằng bút toán đối ứng.",
		},
		uniques: { credit_usage_log_idempotency_key_idx: "unchanged" },
		references: { actor_user_id: HISTORY, ref_id: HISTORY },
	},
	credit_wallet: {
		pk: ORG_ID,
		action: {
			type: "convert",
			note: "Ví ở lại; số dư chuyển sang ví đích bằng hai bút toán đối ứng.",
		},
	},
	dictionary_cache: { pk: ["word"], action: OUTSIDE },
	dictionary_vi_entry: { pk: ["word"], action: OUTSIDE },
	enrollment: {
		pk: ID,
		action: MOVE,
		uniques: { enrollment_class_student_uq: { probe: "block" } },
		references: { class_id: TOGETHER, student_id: STUDENT },
	},
	exam_import_job: {
		pk: ID,
		action: MOVE,
		references: { published_test_id: softly("assignment_test") },
	},
	feedback_dispatch: {
		pk: ID,
		action: MOVE,
		uniques: {
			feedback_dispatch_auto_dedupe_uq: "unchanged",
			feedback_dispatch_pending_manual_uq: { probe: "suffix" },
		},
		references: {
			form_id: TOGETHER,
			student_id: STUDENT,
			class_id: TOGETHER,
			enrollment_id: TOGETHER,
			trigger_rule_id: TOGETHER,
			manual_batch_id: TOGETHER,
			snoozed_session_id: EXTERNAL,
		},
	},
	feedback_form: {
		pk: ID,
		action: {
			type: "move",
			note: "Biểu mẫu dùng chung (org_id rỗng) không thuộc trung tâm nào, giữ nguyên.",
		},
		references: { created_by_user_id: HISTORY, updated_by_user_id: HISTORY },
	},
	feedback_manual_batch: {
		pk: ID,
		action: MOVE,
		references: {
			form_id: TOGETHER,
			class_id: TOGETHER,
			target_class_ids_json: HISTORY,
			triggered_by_user_id: HISTORY,
		},
	},
	feedback_question: {
		pk: ID,
		action: { type: "follow", via: "form_id" },
		references: { form_id: TOGETHER },
	},
	feedback_response: {
		pk: ID,
		action: MOVE,
		uniques: { feedback_response_dispatch_uq: "unchanged" },
		references: {
			dispatch_id: TOGETHER,
			form_id: TOGETHER,
			student_id: STUDENT,
			class_id: TOGETHER,
			enrollment_id: TOGETHER,
		},
	},
	feedback_response_answer: {
		pk: ID,
		action: MOVE,
		uniques: { feedback_response_answer_response_question_uq: "unchanged" },
		references: {
			response_id: TOGETHER,
			form_id: TOGETHER,
			question_id: softly("feedback_question"),
			single_option_id: HISTORY,
		},
	},
	feedback_trigger_rule: {
		pk: ID,
		action: MOVE,
		uniques: { feedback_trigger_rule_uniqueness_uq: { probe: "block" } },
		references: {
			form_id: TOGETHER,
			class_id: TOGETHER,
			created_by_user_id: HISTORY,
		},
		recomputed: {
			// Khóa chống trùng có mã trung tâm ở giữa. Quy tắc cho cả trung tâm giữ
			// khóa cũ: hai giáo viên cùng dùng một biểu mẫu dùng chung sẽ ra cùng một
			// khóa mới, và khóa đó phải để dành cho quy tắc của chủ trung tâm.
			uniqueness_key: (t, scope) =>
				sql`CASE WHEN ${t}.scope = 'class' THEN replace(${t}.uniqueness_key, ${scope.sourceOrgId}, ${scope.targetOrgId}) ELSE ${t}.uniqueness_key END`,
		},
	},
	grading_feedback_audio_draft: {
		pk: ATTEMPT_ID,
		action: childOfDemo,
		references: { attempt_id: TOGETHER },
	},
	holiday_session_cancel: {
		pk: ID,
		action: MOVE,
		uniques: { holiday_session_cancel_class_date_uq: "unchanged" },
		references: { holiday_id: TOGETHER, class_id: TOGETHER },
	},
	holiday_session_shift: {
		pk: ID,
		action: MOVE,
		uniques: {
			holiday_session_shift_class_original_uq: "unchanged",
			holiday_session_shift_class_makeup_uq: "unchanged",
		},
		references: { holiday_id: TOGETHER, class_id: TOGETHER },
	},
	invoice: {
		pk: ID,
		action: MOVE,
		uniques: {
			invoice_payment_code_uq: "unchanged",
			invoice_pay_token_uq: "unchanged",
		},
		references: {
			student_id: STUDENT,
			enrollment_id: softly("enrollment"),
		},
	},
	lead: { pk: ID, action: MOVE },
	lesson: {
		pk: ID,
		action: MOVE,
		references: { class_id: TOGETHER, enrollment_id: TOGETHER },
	},
	lesson_material: {
		pk: ["class_id", "date", "material_id"],
		action: MOVE,
		references: { class_id: TOGETHER, material_id: TOGETHER },
	},
	library_test: { pk: ID, action: OUTSIDE },
	library_test_part: { pk: ID, action: OUTSIDE },
	maintenance_setting: { pk: ID, action: OUTSIDE },
	material: {
		pk: ID,
		action: MOVE,
		references: { folder_id: TOGETHER },
	},
	material_folder: {
		pk: ID,
		action: MOVE,
		uniques: { material_folder_org_parent_name_uq: { probe: "suffix" } },
		references: { parent_id: TOGETHER },
	},
	mcp_token: {
		pk: ID,
		action: {
			type: "convert",
			note: "Thu hồi token của giáo viên; tách ngược cũng không mở lại, giáo viên tạo token mới.",
		},
		uniques: { mcp_token_hash_uq: "unchanged" },
	},
	membership: {
		pk: ID,
		action: {
			type: "convert",
			note: "Sửa dòng đang có: trung tâm đích, vai trò giáo viên đứng lớp.",
		},
		uniques: { membership_org_user_uq: { probe: "block" } },
	},
	membership_suspension: {
		pk: ID,
		action: { type: "empty", note: "Chỉ trung tâm mới ngưng thành viên." },
	},
	message_template: {
		pk: ID,
		action: {
			type: "move",
			stays: isUntouchedTemplate,
			note: "Mẫu mặc định chưa sửa ở lại; mẫu đã sửa hoặc tự thêm chuyển sang.",
		},
		uniques: { message_template_org_default_slug_uq: { probe: "clear" } },
	},
	message_template_seed: {
		pk: ORG_ID,
		action: { type: "stay", note: "Cờ đã tạo bộ mẫu tin mặc định." },
	},
	notif: { pk: ID, action: MOVE },
	notification_record: {
		pk: ID,
		action: MOVE,
		uniques: { notification_record_org_idempotency_key: { probe: "suffix" } },
		references: { student_id: STUDENT, ref_id: HISTORY },
	},
	org_bank_link: {
		pk: ORG_ID,
		action: {
			type: "convert",
			note: "Gỡ liên kết ở nguồn; số tài khoản cũ sang danh sách trước đây của đích.",
		},
		uniques: {
			org_bank_link_company_xid_uq: "unchanged",
			org_bank_link_bank_account_xid_uq: "unchanged",
		},
		references: {
			company_xid: EXTERNAL,
			bank_account_xid: EXTERNAL,
			past_bank_account_xids: EXTERNAL,
		},
	},
	org_event: {
		pk: ID,
		action: MOVE,
		references: { created_by_user_id: HISTORY },
	},
	org_merge_batch: { pk: ID, action: OUTSIDE },
	org_merge_ledger: {
		pk: ["batch_id", "table_name", "row_id", "field"],
		action: OUTSIDE,
	},
	organization: { pk: ID, action: OUTSIDE },
	organization_holiday: {
		pk: ID,
		action: {
			type: "move",
			note: "Kỳ nghỉ toàn trung tâm đổi thành kỳ nghỉ của các lớp được chuyển.",
		},
		references: { created_by_user_id: HISTORY },
	},
	organization_holiday_class: {
		pk: ID,
		action: { type: "follow", via: "holiday_id" },
		uniques: { organization_holiday_class_holiday_class_uq: "unchanged" },
		references: { holiday_id: TOGETHER, class_id: TOGETHER },
	},
	payment_transaction: {
		pk: ID,
		action: MOVE,
		uniques: { payment_transaction_provider_txn_uq: "unchanged" },
		references: {
			invoice_id: softly("invoice"),
			provider_txn_id: EXTERNAL,
			bank_account_xid: EXTERNAL,
		},
	},
	placement_test: {
		pk: ORG_ID,
		action: { type: "stay", note: "Mỗi trung tâm một bài test đầu vào." },
	},
	placement_test_audio: {
		pk: ID,
		action: { type: "stay", note: "File nghe đi cùng bài test đầu vào." },
	},
	placement_test_submission: {
		pk: ID,
		action: MOVE,
		uniques: { placement_test_submission_result_token_uq: "unchanged" },
		references: {
			lead_id: TOGETHER,
			student_id: STUDENT,
			final_course_id: {
				type: "repoint",
				note: "Khóa mặc định ở lại thì trỏ sang khóa cùng tên của trung tâm đích.",
			},
			ai_writing_response_id: EXTERNAL,
			ai_speaking_response_id: EXTERNAL,
		},
	},
	prompt_owner: {
		pk: ["kind", "item_id"],
		action: {
			type: "convert",
			note: "Đánh dấu mọi nội dung được chuyển là của riêng giáo viên ở trung tâm đích.",
		},
		// Bảng mà `item_id` trỏ tới tùy theo `kind`, nên dấu được đổi cùng nội dung.
		references: { class_id: TOGETHER, item_id: HISTORY },
	},
	quiz_attempt: {
		pk: ID,
		action: { type: "move", stays: isDemo("demo-attempt") },
		uniques: {
			quiz_attempt_assignment_student_uq: { probe: "block" },
			quiz_attempt_practice_in_progress_uq: { probe: "block" },
		},
		references: {
			assignment_id: TOGETHER,
			student_id: STUDENT,
			test_id: TOGETHER,
		},
	},
	quiz_attempt_annotation: {
		pk: ID,
		action: childOfDemo,
		references: { attempt_id: TOGETHER },
	},
	quiz_attempt_media: {
		pk: ID,
		action: childOfDemo,
		uniques: { quiz_attempt_media_attempt_pos_uq: "unchanged" },
		references: { attempt_id: TOGETHER },
	},
	quiz_explanation_cache: { pk: ID, action: OUTSIDE },
	report: { pk: ID, action: MOVE, references: { student_id: STUDENT } },
	session: { pk: ID, action: OUTSIDE },
	session_package: {
		pk: ID,
		action: MOVE,
		uniques: {
			session_package_enrollment_uq: "unchanged",
			session_package_parked_student_uq: { probe: "block" },
		},
		references: { student_id: STUDENT, enrollment_id: TOGETHER },
	},
	speaking_transcript_analysis: {
		pk: ATTEMPT_ID,
		action: childOfDemo,
		references: { attempt_id: TOGETHER, ai_response_id: EXTERNAL },
	},
	staff_invitation: {
		pk: ID,
		action: { type: "empty", note: "Chỉ trung tâm mới mời nhân sự." },
	},
	student: {
		pk: ID,
		action: {
			type: "move",
			stays: isDemo("demo-student"),
			note: "Hồ sơ trùng đã duyệt cũng ở lại; tham chiếu trỏ sang hồ sơ đích.",
		},
		uniques: { student_org_email_uq: { probe: "block" } },
	},
	student_invitation: {
		pk: ID,
		action: MOVE,
		uniques: {
			student_invitation_org_email_pending_uq: { probe: "cancel-source" },
		},
	},
	study_pack: {
		pk: ID,
		action: {
			type: "move",
			note: "Bộ đề hệ thống (org_id rỗng) không thuộc trung tâm nào, giữ nguyên.",
		},
		uniques: { study_pack_org_source_pack_uq: { probe: "clear" } },
		references: { source_pack_id: softly("study_pack") },
	},
	study_pack_exercise: { pk: ID, action: OUTSIDE },
	study_pack_item: {
		pk: ID,
		action: { type: "follow", via: "pack_id" },
		uniques: { study_pack_item_pack_day_source_uq: "unchanged" },
		references: {
			pack_id: TOGETHER,
			source_id: softly(
				"assignment_prompt",
				(t) => sql`${t}.source_kind = 'org_prompt'`,
			),
		},
	},
	syllabus: {
		pk: ID,
		action: MOVE,
		uniques: { syllabus_class_unique: "unchanged" },
		references: { class_id: softly("class"), source_template_id: TOGETHER },
	},
	syllabus_lesson: {
		pk: ID,
		action: MOVE,
		references: { module_id: TOGETHER },
	},
	syllabus_lesson_material: {
		pk: ["syllabus_lesson_id", "material_id"],
		action: MOVE,
		references: { syllabus_lesson_id: TOGETHER, material_id: TOGETHER },
	},
	syllabus_module: {
		pk: ID,
		action: MOVE,
		references: { syllabus_id: TOGETHER },
	},
	teacher_notification: {
		pk: ID,
		action: MOVE,
		uniques: { teacher_notification_org_idempotency_key: { probe: "suffix" } },
		references: { student_id: STUDENT, ref_id: HISTORY },
	},
	teacher_notification_read: {
		pk: ["notification_id", "user_id"],
		action: { type: "follow", via: "notification_id" },
		references: { notification_id: TOGETHER },
	},
	teacher_ui_mode: { pk: ["user_id"], action: OUTSIDE },
	user: { pk: ID, action: OUTSIDE },
	user_write_lock: { pk: ["user_id"], action: OUTSIDE },
	verification: { pk: ID, action: OUTSIDE },
	vocab_card: {
		pk: ID,
		action: { type: "follow", via: "student_id" },
		uniques: { vocab_card_student_word_uq: { probe: "block" } },
		references: { student_id: STUDENT, word_id: softly("vocab_word") },
	},
	vocab_deck: {
		pk: ID,
		action: MOVE,
		references: {
			class_id: TOGETHER,
			group_id: TOGETHER,
			source_deck_id: softly("vocab_deck"),
			source_library_deck_id: EXTERNAL,
		},
	},
	vocab_group: {
		pk: ID,
		action: MOVE,
		uniques: { vocab_group_org_normalized_name_uq: { probe: "suffix" } },
	},
	vocab_library_course: { pk: ID, action: OUTSIDE },
	vocab_library_deck: { pk: ID, action: OUTSIDE },
	vocab_library_word: { pk: ID, action: OUTSIDE },
	vocab_review_log: {
		pk: ID,
		action: { type: "follow", via: "student_id" },
		references: {
			student_id: STUDENT,
			card_id: HISTORY,
			deck_id: HISTORY,
		},
	},
	vocab_suggestion: {
		pk: ID,
		action: MOVE,
		uniques: { vocab_suggestion_student_deck_uq: { probe: "block" } },
		references: { student_id: STUDENT, deck_id: TOGETHER },
	},
	vocab_word: {
		pk: ID,
		action: { type: "follow", via: "deck_id" },
		references: { deck_id: TOGETHER },
	},
	weekly_student_report_config: {
		pk: ORG_ID,
		action: {
			type: "convert",
			note: "Ở lại và tắt, để không gửi báo cáo rỗng cho trung tâm cũ.",
		},
	},
	weekly_student_report_run: {
		pk: ID,
		action: {
			type: "stay",
			note: "Báo cáo tuần của trung tâm cũ; khóa tuần trùng với trung tâm đích.",
		},
		uniques: { weekly_student_report_run_org_idem_uq: "unchanged" },
	},
	workspace_settings: {
		pk: ORG_ID,
		action: {
			type: "stay",
			note: "Bảng cũ không còn màn hình nào đọc hay ghi.",
		},
	},
	zoom_account: { pk: ID, action: OUTSIDE },
};

export function ruleOf(table: string): TableRule {
	const rule = Object.hasOwn(TABLE_RULES, table)
		? TABLE_RULES[table]
		: undefined;
	if (!rule) throw new Error(`no merge rule for table: ${table}`);
	return rule;
}
