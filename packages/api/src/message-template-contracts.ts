import { z } from "zod";

/**
 * Shared contracts, catalog biến, 10 mẫu tin nhắn mặc định và pure single-pass
 * renderer cho Ngân hàng mẫu tin nhắn theo tổ chức (`orgId`).
 */

export const MESSAGE_TEMPLATE_CATEGORIES = [
	"tuition",
	"feedback",
	"daily_lesson",
] as const;
export type MessageTemplateCategory =
	(typeof MESSAGE_TEMPLATE_CATEGORIES)[number];

export const MESSAGE_TEMPLATE_CATEGORY_LABELS: Record<
	MessageTemplateCategory,
	string
> = {
	tuition: "Gửi học phí",
	feedback: "Xin feedback",
	daily_lesson: "Gửi bài học daily",
};

export function isMessageTemplateCategory(
	value: unknown,
): value is MessageTemplateCategory {
	return (
		typeof value === "string" &&
		(MESSAGE_TEMPLATE_CATEGORIES as readonly string[]).includes(value)
	);
}

export const MESSAGE_TEMPLATE_TITLE_MAX = 120;
export const MESSAGE_TEMPLATE_DESCRIPTION_MAX = 240;
export const MESSAGE_TEMPLATE_BODY_MAX = 4000;
export const MESSAGE_TEMPLATE_SEARCH_MAX = 100;

export const MESSAGE_TEMPLATE_ERROR_CODES = {
	FORBIDDEN: "MESSAGE_TEMPLATE_FORBIDDEN",
	NOT_FOUND: "MESSAGE_TEMPLATE_NOT_FOUND",
} as const;
export type MessageTemplateErrorCode =
	(typeof MESSAGE_TEMPLATE_ERROR_CODES)[keyof typeof MESSAGE_TEMPLATE_ERROR_CODES];

export const CURRENT_MESSAGE_TEMPLATE_SEED_VERSION = 2;

export const WEEKLY_LESSON_DEFAULT_SLUG = "daily-lesson-weekly-prep";

export const WEEKLY_TEMPLATE_VARIABLE_KEYS = [
	"week_schedule",
	"week_lessons",
	"week_vocabulary",
	"week_range",
] as const;

export type MessageTemplateVariableScope = MessageTemplateCategory | "all";

export interface MessageTemplateVariableDef {
	readonly key: string;
	readonly token: string;
	readonly label: string;
	readonly categories: readonly MessageTemplateVariableScope[];
	readonly sampleValue: string;
}

export const MESSAGE_TEMPLATE_VARIABLES: readonly MessageTemplateVariableDef[] =
	[
		{
			key: "student_name",
			token: "{{student_name}}",
			label: "Tên học viên",
			categories: ["all"],
			sampleValue: "Minh Anh",
		},
		{
			key: "class_name",
			token: "{{class_name}}",
			label: "Tên lớp học",
			categories: ["all"],
			sampleValue: "IELTS Pre-Intermediate K12",
		},
		{
			key: "teacher_name",
			token: "{{teacher_name}}",
			label: "Tên giáo viên",
			categories: ["all"],
			sampleValue: "Cô Mỹ",
		},
		{
			key: "today",
			token: "{{today}}",
			label: "Ngày hôm nay",
			categories: ["all"],
			sampleValue: "05/12/2026",
		},
		{
			key: "invoice_code",
			token: "{{invoice_code}}",
			label: "Mã hóa đơn",
			categories: ["tuition"],
			sampleValue: "INV-9A8B7C6D",
		},
		{
			key: "amount",
			token: "{{amount}}",
			label: "Tổng học phí",
			categories: ["tuition"],
			sampleValue: "4.800.000đ",
		},
		{
			key: "remaining_amount",
			token: "{{remaining_amount}}",
			label: "Số tiền còn lại",
			categories: ["tuition"],
			sampleValue: "4.800.000đ",
		},
		{
			key: "due_date",
			token: "{{due_date}}",
			label: "Hạn thanh toán",
			categories: ["tuition"],
			sampleValue: "10/12/2026",
		},
		{
			key: "pay_link",
			token: "{{pay_link}}",
			label: "Link thanh toán & QR",
			categories: ["tuition"],
			sampleValue: "https://lms.msmy.io.vn/pay/sample-token",
		},
		{
			key: "bank_name",
			token: "{{bank_name}}",
			label: "Ngân hàng nhận",
			categories: ["tuition"],
			sampleValue: "MB Bank",
		},
		{
			key: "account_number",
			token: "{{account_number}}",
			label: "Số tài khoản",
			categories: ["tuition"],
			sampleValue: "0929060994",
		},
		{
			key: "account_holder",
			token: "{{account_holder}}",
			label: "Chủ tài khoản",
			categories: ["tuition"],
			sampleValue: "DO THUC MY",
		},
		{
			key: "transfer_memo",
			token: "{{transfer_memo}}",
			label: "Nội dung chuyển khoản",
			categories: ["tuition"],
			sampleValue: "TKP9A8B7C6D",
		},
		{
			key: "invoice_note",
			token: "{{invoice_note}}",
			label: "Ghi chú hóa đơn",
			categories: ["tuition"],
			sampleValue: "Học phí khóa 16 buổi tháng 12",
		},
		{
			key: "sessions_progress",
			token: "{{sessions_progress}}",
			label: "Tiến độ buổi học",
			categories: ["feedback"],
			sampleValue: "4/16 buổi",
		},
		{
			key: "target_band",
			token: "{{target_band}}",
			label: "Mục tiêu khóa học",
			categories: ["feedback"],
			sampleValue: "Band 6.5 IELTS",
		},
		{
			key: "session_date",
			token: "{{session_date}}",
			label: "Ngày buổi học",
			categories: ["daily_lesson"],
			sampleValue: "05/12/2026",
		},
		{
			key: "session_time",
			token: "{{session_time}}",
			label: "Khung giờ học",
			categories: ["daily_lesson"],
			sampleValue: "19:30–21:00",
		},
		{
			key: "session_topic",
			token: "{{session_topic}}",
			label: "Chủ đề buổi học",
			categories: ["daily_lesson"],
			sampleValue: "Reading: Matching Headings & Paraphrasing",
		},
		{
			key: "session_objectives",
			token: "{{session_objectives}}",
			label: "Mục tiêu buổi học",
			categories: ["daily_lesson"],
			sampleValue: "Nắm chiến lược đọc đoạn chủ đề và tránh bẫy từ đồng nghĩa",
		},
		{
			key: "homework",
			token: "{{homework}}",
			label: "Bài tập về nhà",
			categories: ["daily_lesson"],
			sampleValue:
				"Làm Passage 2 Cambridge 18 (hạn 07/12/2026) và ôn bộ từ Unit 3",
		},
		{
			key: "session_link",
			token: "{{session_link}}",
			label: "Link chi tiết buổi học",
			categories: ["daily_lesson"],
			sampleValue:
				"https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-05",
		},
		{
			key: "zoom_link",
			token: "{{zoom_link}}",
			label: "Link phòng học Zoom",
			categories: ["daily_lesson"],
			sampleValue: "https://zoom.us/j/1234567890",
		},
		{
			key: "week_schedule",
			token: "{{week_schedule}}",
			label: "Lịch học trong tuần",
			categories: ["daily_lesson"],
			sampleValue: "19:00–20:30 (T2+T4)",
		},
		{
			key: "week_lessons",
			token: "{{week_lessons}}",
			label: "Danh sách bài học trong tuần",
			categories: ["daily_lesson"],
			sampleValue:
				"Lesson 20: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-21\nLesson 21: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-23",
		},
		{
			key: "week_vocabulary",
			token: "{{week_vocabulary}}",
			label: "Từ vựng trong tuần",
			categories: ["daily_lesson"],
			sampleValue:
				"Vocabulary (WEEK 7): https://lms.msmy.io.vn/student/practice/vocabulary/groups/grp-week-7",
		},
		{
			key: "week_range",
			token: "{{week_range}}",
			label: "Khoảng ngày trong tuần",
			categories: ["daily_lesson"],
			sampleValue: "21–27/12",
		},
	] as const;

export const MESSAGE_TEMPLATE_VARIABLE_MAP: Readonly<
	Record<string, MessageTemplateVariableDef>
> = Object.fromEntries(MESSAGE_TEMPLATE_VARIABLES.map((v) => [v.key, v]));

export function getVariablesForCategory(
	category: MessageTemplateCategory,
): MessageTemplateVariableDef[] {
	return MESSAGE_TEMPLATE_VARIABLES.filter(
		(v) => v.categories.includes("all") || v.categories.includes(category),
	);
}

export function buildSampleTemplateValues(
	category?: MessageTemplateCategory,
): Record<string, string> {
	const vars = category
		? getVariablesForCategory(category)
		: MESSAGE_TEMPLATE_VARIABLES;
	return Object.fromEntries(vars.map((v) => [v.key, v.sampleValue]));
}

export interface DefaultMessageTemplateSeed {
	readonly slug: string;
	readonly category: MessageTemplateCategory;
	readonly title: string;
	readonly description: string;
	readonly body: string;
	readonly sortOrder: number;
	readonly seedVersion: number;
}

export const DEFAULT_MESSAGE_TEMPLATES: readonly DefaultMessageTemplateSeed[] =
	[
		{
			slug: "tuition-invoice-new",
			category: "tuition",
			title: "Thông báo học phí kỳ mới",
			description:
				"Gửi ngay khi xuất hóa đơn học phí mới kèm link QR và thông tin chuyển khoản.",
			sortOrder: 0,
			seedVersion: 1,
			body: [
				"Chào {{student_name}} (và gia đình), {{teacher_name}} gửi thông báo học phí lớp {{class_name}} như sau ạ:",
				"• Mã hóa đơn: {{invoice_code}}",
				"• Ghi chú: {{invoice_note}}",
				"• Số tiền cần đóng: {{remaining_amount}} (tổng {{amount}})",
				"• Hạn thanh toán: {{due_date}}",
				"",
				"👉 Mở mã QR & theo dõi xác nhận tự động tại đây: {{pay_link}}",
				"Hoặc chuyển khoản qua {{bank_name}} · STK {{account_number}} ({{account_holder}}) với nội dung: {{transfer_memo}}",
				"",
				"Khi chuyển khoản xong hệ thống sẽ tự động cập nhật ngay ạ. Cảm ơn {{student_name}} rất nhiều!",
			].join("\n"),
		},
		{
			slug: "tuition-reminder-gentle",
			category: "tuition",
			title: "Nhắc học phí sắp đến hạn",
			description:
				"Tin nhắn nhẹ nhàng nhắc học viên/phụ huynh trước hoặc đúng ngày hạn đóng.",
			sortOrder: 1,
			seedVersion: 1,
			body: [
				"Chào {{student_name}}, {{teacher_name}} nhắc nhẹ học phí lớp {{class_name}} ({{invoice_code}}) còn {{remaining_amount}} có hạn đóng vào ngày {{due_date}} nhé ạ.",
				"",
				"Bạn có thể quét QR thanh toán nhanh tại link này: {{pay_link}}",
				"• Ngân hàng: {{bank_name}} — STK: {{account_number}} ({{account_holder}})",
				"• Nội dung CK: {{transfer_memo}}",
				"",
				"Nếu bạn đã chuyển khoản rồi thì nhắn {{teacher_name}} kiểm tra lại giúp nhé. Cảm ơn bạn!",
			].join("\n"),
		},
		{
			slug: "tuition-reminder-overdue",
			category: "tuition",
			title: "Nhắc học phí quá hạn",
			description:
				"Dùng khi hóa đơn đã qua hạn đóng, nhắc lịch sự để chốt thanh toán sớm.",
			sortOrder: 2,
			seedVersion: 1,
			body: [
				"Chào {{student_name}}, {{teacher_name}} kiểm tra thấy khoản học phí lớp {{class_name}} ({{invoice_code}}) số tiền {{remaining_amount}} đã qua hạn {{due_date}}.",
				"",
				"Nhờ {{student_name}} thu xếp hoàn tất trong hôm nay ({{today}}) qua link QR: {{pay_link}}",
				"Thông tin chuyển khoản: {{bank_name}} · {{account_number}} · {{account_holder}} · Nội dung: {{transfer_memo}}",
				"",
				"Nếu cần hỗ trợ chia đợt hoặc gia hạn, bạn cứ nhắn thẳng {{teacher_name}} nhé!",
			].join("\n"),
		},
		{
			slug: "feedback-first-week",
			category: "feedback",
			title: "Xin cảm nhận sau những buổi đầu",
			description:
				"Hỏi thăm mức độ theo kịp, tốc độ giảng và trải nghiệm lớp ở tuần học đầu tiên.",
			sortOrder: 0,
			seedVersion: 1,
			body: [
				"Chào {{student_name}}, mình đã đi qua {{sessions_progress}} cùng lớp {{class_name}} rồi nè 🌱",
				"",
				"{{teacher_name}} muốn hỏi thăm nhanh cảm nhận của bạn sau những buổi đầu:",
				"1. Tốc độ giảng trên lớp có vừa với bạn không?",
				"2. Phần tài liệu, bài tập về nhà và từ vựng có chỗ nào bạn thấy bị quá tải hay chưa rõ không?",
				"3. Có điều gì bạn muốn {{teacher_name}} điều chỉnh để bạn học thoải mái và bám sát mục tiêu {{target_band}} hơn không?",
				"",
				"Bạn cứ chia sẻ thật lòng để cô hỗ trợ sát nhất cho bạn nhé!",
			].join("\n"),
		},
		{
			slug: "feedback-midterm",
			category: "feedback",
			title: "Xin feedback giữa khóa",
			description:
				"Chốt đánh giá giữa lộ trình để điều chỉnh phương pháp kèm cặp kịp thời.",
			sortOrder: 1,
			seedVersion: 1,
			body: [
				"Chào {{student_name}}, lớp {{class_name}} của mình đã hoàn thành {{sessions_progress}} — đi được nửa chặng đường hướng tới {{target_band}} rồi đó ạ!",
				"",
				"Bạn dành 1 phút nhắn cho {{teacher_name}} vài cảm nhận giữa khóa nhé:",
				"• Kỹ năng nào bạn thấy mình tiến bộ rõ nhất?",
				"• Kỹ năng hoặc dạng bài nào bạn vẫn còn lấn cấn cần cô kèm thêm?",
				"• Nhịp độ sửa bài & đồng hành hiện tại có điểm nào cần cải thiện không?",
				"",
				"Feedback của {{student_name}} giúp lớp mình đi nửa sau hiệu quả hơn rất nhiều. Cảm ơn bạn!",
			].join("\n"),
		},
		{
			slug: "feedback-end-course",
			category: "feedback",
			title: "Xin feedback & cảm nhận cuối khóa",
			description:
				"Mời học viên chia sẻ trải nghiệm tổng kết khóa học và kết quả đạt được.",
			sortOrder: 2,
			seedVersion: 1,
			body: [
				"Chúc mừng {{student_name}} đã hoàn thành chặng {{sessions_progress}} cùng lớp {{class_name}} (mục tiêu {{target_band}}) 🎉",
				"",
				"Cảm ơn bạn đã tin tưởng và nỗ lực cùng {{teacher_name}} suốt thời gian qua. Nếu thuận tiện, bạn cho {{teacher_name}} xin đôi dòng cảm nhận chân thật nhất về quá trình học, cách giảng dạy và sự đồng hành của lớp nhé!",
				"Mỗi chia sẻ của {{student_name}} là động lực cực lớn cho {{teacher_name}} và các bạn khóa sau. Chúc bạn tự tin bứt phá điểm số sắp tới!",
			].join("\n"),
		},
		{
			slug: "daily-lesson-recap",
			category: "daily_lesson",
			title: "Tổng kết bài học & bài tập sau buổi",
			description:
				"Gửi ngay sau buổi học gồm chủ đề đã học, mục tiêu, bài tập về nhà và link buổi học.",
			sortOrder: 0,
			seedVersion: 1,
			body: [
				"Chào {{student_name}}, {{teacher_name}} gửi tổng kết buổi học lớp {{class_name}} ngày {{session_date}} ({{session_time}}) ạ:",
				"",
				"📘 Nội dung buổi học: {{session_topic}}",
				"🎯 Mục tiêu trọng tâm: {{session_objectives}}",
				"📝 Bài tập về nhà: {{homework}}",
				"",
				"👉 Mở tài liệu, recording và nộp bài trực tiếp tại đây: {{session_link}}",
				"",
				"Có chỗ nào chưa rõ khi làm bài, bạn cứ chụp lại nhắn {{teacher_name}} giải đáp ngay nhé!",
			].join("\n"),
		},
		{
			slug: "daily-lesson-prep",
			category: "daily_lesson",
			title: "Nhắc chuẩn bị trước buổi học",
			description:
				"Nhắc học viên trước giờ vào lớp kèm link buổi học và phòng Zoom.",
			sortOrder: 1,
			seedVersion: 1,
			body: [
				"Chào {{student_name}}, hôm nay ({{session_date}}) lớp {{class_name}} có lịch học lúc {{session_time}} nhé ạ ⏰",
				"",
				"📘 Chủ đề hôm nay: {{session_topic}}",
				"🔗 Xem trước bài giảng & tài liệu tại: {{session_link}}",
				"💻 Link vào lớp Zoom: {{zoom_link}}",
				"",
				"{{student_name}} nhớ vào trước 5 phút kiểm tra mic/tai nghe và chuẩn bị vở ghi cùng {{teacher_name}} nhé!",
			].join("\n"),
		},
		{
			slug: "daily-lesson-checkin",
			category: "daily_lesson",
			title: "Nhắc ôn bài & từ vựng hằng ngày",
			description:
				"Check-in nhẹ hằng ngày giữa các buổi để giữ nhịp làm bài tập và ôn từ vựng.",
			sortOrder: 2,
			seedVersion: 1,
			body: [
				"Chào {{student_name}} ({{today}}), hôm nay bạn đã dành 15 phút ôn bài lớp {{class_name}} chưa nè? 💪",
				"",
				"📌 Việc cần ưu tiên từ buổi {{session_date}} ({{session_topic}}):",
				"• {{homework}}",
				"• Mở nhanh bài học & từ vựng tại: {{session_link}}",
				"",
				"Làm đều mỗi ngày một chút sẽ nhẹ hơn dồn sát giờ học rất nhiều. Cần {{teacher_name}} hỗ trợ gì cứ nhắn nhé!",
			].join("\n"),
		},
		{
			slug: WEEKLY_LESSON_DEFAULT_SLUG,
			category: "daily_lesson",
			title: "Gửi lịch học & bài giảng cả tuần",
			description:
				"Gửi học viên đầu tuần gồm khung giờ học trong tuần, link bài giảng từng buổi và nhóm từ vựng của tuần.",
			sortOrder: 3,
			seedVersion: 2,
			body: [
				"Chào {{student_name}}, lớp {{class_name}} có lịch học lúc {{week_schedule}} nhé ạ ⏰",
				"",
				"🔗 Xem trước bài giảng & tài liệu tại:",
				"{{week_lessons}}",
				"{{week_vocabulary}}",
				"",
				"NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ, ĐỂ CÓ THỂ SỬA ĐƯỢC NHIỀU BÀI LUYỆN TẬP HƠN EM NHÉ!!!",
			].join("\n"),
		},
	] as const;

const PLACEHOLDER_REGEX = /\{\{\s*([a-z0-9_]+)\s*\}\}/g;
const STANDALONE_PLACEHOLDER_LINE_RE =
	/^[ \t]*\{\{\s*([a-z0-9_]+)\s*\}\}[ \t]*$/;

/** Trích danh sách tên biến duy nhất theo thứ tự xuất hiện trong `body`. */
export function extractTemplateVariables(body: string): string[] {
	const seen = new Set<string>();
	const ordered: string[] = [];
	for (const match of body.matchAll(PLACEHOLDER_REGEX)) {
		const key = match[1];
		if (key && !seen.has(key)) {
			seen.add(key);
			ordered.push(key);
		}
	}
	return ordered;
}

export interface RenderMessageTemplateOptions {
	/**
	 * Khóa biến chủ động ẩn ở cả dòng đứng độc lập (xóa dòng kèm tối đa 1 dòng
	 * trống liền kề dư thừa) lẫn vị trí inline (thay bằng `""`), không bao giờ
	 * đưa vào `missingKeys`.
	 */
	omitKeys?: ReadonlySet<string> | readonly string[];
	/**
	 * Khóa biến CHỈ ẩn khi đứng độc lập trên một dòng riêng
	 * (`/^[ \t]*\{\{\s*([a-z0-9_]+)\s*\}\}[ \t]*$/`, kèm tối đa 1 dòng trống
	 * liền kề dư thừa) mà không báo `missingKeys`. Nếu nằm inline và không có
	 * giá trị thì vẫn giữ nguyên token và đưa vào `missingKeys`.
	 */
	omitStandaloneKeys?: ReadonlySet<string> | readonly string[];
}

export interface RenderedMessageTemplate {
	text: string;
	missingKeys: string[];
}

/**
 * Render mẫu tin nhắn theo 1 lượt quét duy nhất (`single-pass`):
 * - Tiền xử lý dòng chỉ chạy trên `body` gốc trước khi thay `values`.
 * - Không bao giờ quét lại giá trị đã thay (tránh nested template injection).
 * - Biến thiếu hoặc rỗng được giữ nguyên `{{key}}` và liệt kê duy nhất trong `missingKeys`.
 */
export function renderMessageTemplate(
	body: string,
	values: Readonly<Record<string, string | null | undefined>>,
	options?: RenderMessageTemplateOptions,
): RenderedMessageTemplate {
	const omitSet = new Set<string>(options?.omitKeys ?? []);
	const standaloneOmitSet = new Set<string>(omitSet);
	for (const key of options?.omitStandaloneKeys ?? []) {
		standaloneOmitSet.add(key);
	}

	let preprocessed = body;
	if (standaloneOmitSet.size > 0) {
		const lines = body.split(/\r?\n/);
		const out: string[] = [];
		let justDropped = false;
		for (const line of lines) {
			const match = STANDALONE_PLACEHOLDER_LINE_RE.exec(line);
			if (match?.[1] && standaloneOmitSet.has(match[1])) {
				justDropped = true;
				continue;
			}
			if (
				justDropped &&
				line.trim() === "" &&
				(out.length === 0 || out[out.length - 1]?.trim() === "")
			) {
				justDropped = false;
				continue;
			}
			out.push(line);
			justDropped = false;
		}
		if (justDropped && out.length > 0 && out[out.length - 1]?.trim() === "") {
			out.pop();
		}
		preprocessed = out.join("\n");
	}

	const missingSet = new Set<string>();
	const missingKeys: string[] = [];

	const text = preprocessed.replace(
		PLACEHOLDER_REGEX,
		(fullMatch, key: string) => {
			if (omitSet.has(key)) {
				return "";
			}
			const raw = values[key];
			const trimmed = typeof raw === "string" ? raw.trim() : "";
			if (!trimmed) {
				if (!missingSet.has(key)) {
					missingSet.add(key);
					missingKeys.push(key);
				}
				return fullMatch;
			}
			return trimmed;
		},
	);

	return { text, missingKeys };
}

export const messageTemplateCategorySchema = z.enum(
	MESSAGE_TEMPLATE_CATEGORIES,
);

export const messageTemplateCreateSchema = z
	.object({
		category: messageTemplateCategorySchema,
		title: z
			.string()
			.trim()
			.min(1, "Tiêu đề mẫu không được để trống.")
			.max(
				MESSAGE_TEMPLATE_TITLE_MAX,
				`Tiêu đề mẫu tối đa ${MESSAGE_TEMPLATE_TITLE_MAX} ký tự.`,
			),
		description: z
			.string()
			.trim()
			.max(
				MESSAGE_TEMPLATE_DESCRIPTION_MAX,
				`Mô tả ngắn tối đa ${MESSAGE_TEMPLATE_DESCRIPTION_MAX} ký tự.`,
			)
			.optional()
			.default(""),
		body: z
			.string()
			.trim()
			.min(1, "Nội dung mẫu không được để trống.")
			.max(
				MESSAGE_TEMPLATE_BODY_MAX,
				`Nội dung mẫu tối đa ${MESSAGE_TEMPLATE_BODY_MAX} ký tự.`,
			),
	})
	.strict();
export type MessageTemplateCreateInput = z.infer<
	typeof messageTemplateCreateSchema
>;

export const messageTemplateUpdateSchema = z
	.object({
		category: messageTemplateCategorySchema.optional(),
		title: z
			.string()
			.trim()
			.min(1, "Tiêu đề mẫu không được để trống.")
			.max(
				MESSAGE_TEMPLATE_TITLE_MAX,
				`Tiêu đề mẫu tối đa ${MESSAGE_TEMPLATE_TITLE_MAX} ký tự.`,
			)
			.optional(),
		description: z
			.string()
			.trim()
			.max(
				MESSAGE_TEMPLATE_DESCRIPTION_MAX,
				`Mô tả ngắn tối đa ${MESSAGE_TEMPLATE_DESCRIPTION_MAX} ký tự.`,
			)
			.optional(),
		body: z
			.string()
			.trim()
			.min(1, "Nội dung mẫu không được để trống.")
			.max(
				MESSAGE_TEMPLATE_BODY_MAX,
				`Nội dung mẫu tối đa ${MESSAGE_TEMPLATE_BODY_MAX} ký tự.`,
			)
			.optional(),
	})
	.strict()
	.refine(
		(val) =>
			val.category !== undefined ||
			val.title !== undefined ||
			val.description !== undefined ||
			val.body !== undefined,
		{
			message: "Cần ít nhất một trường cần cập nhật.",
		},
	);
export type MessageTemplateUpdateInput = z.infer<
	typeof messageTemplateUpdateSchema
>;

export const MESSAGE_TEMPLATE_RESET_MODES = [
	"missing_only",
	"restore_all",
] as const;
export type MessageTemplateResetMode =
	(typeof MESSAGE_TEMPLATE_RESET_MODES)[number];

export const messageTemplateResetDefaultsSchema = z
	.object({
		mode: z
			.enum(MESSAGE_TEMPLATE_RESET_MODES)
			.optional()
			.default("missing_only"),
		category: messageTemplateCategorySchema.optional(),
	})
	.strict();
export type MessageTemplateResetDefaultsInput = z.infer<
	typeof messageTemplateResetDefaultsSchema
>;

export interface MessageTemplateDto {
	id: string;
	category: MessageTemplateCategory;
	defaultSlug: string | null;
	isDefault: boolean;
	title: string;
	description: string;
	body: string;
	sortOrder: number;
	createdAt: string;
	updatedAt: string;
}

export interface MessageTemplateCategoryCounts {
	all: number;
	tuition: number;
	feedback: number;
	daily_lesson: number;
}

export interface MessageTemplateListResponse {
	items: MessageTemplateDto[];
	counts: MessageTemplateCategoryCounts;
}

export interface MessageTemplateResetResponse
	extends MessageTemplateListResponse {
	restoredCount: number;
}
