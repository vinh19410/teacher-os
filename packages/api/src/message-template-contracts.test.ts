import { describe, expect, test } from "vitest";
import {
	buildSampleTemplateValues,
	CURRENT_MESSAGE_TEMPLATE_SEED_VERSION,
	DEFAULT_MESSAGE_TEMPLATES,
	extractTemplateVariables,
	getVariablesForCategory,
	isMessageTemplateCategory,
	MESSAGE_TEMPLATE_BODY_MAX,
	MESSAGE_TEMPLATE_CATEGORIES,
	MESSAGE_TEMPLATE_CATEGORY_LABELS,
	MESSAGE_TEMPLATE_DESCRIPTION_MAX,
	MESSAGE_TEMPLATE_TITLE_MAX,
	MESSAGE_TEMPLATE_VARIABLES,
	messageTemplateCreateSchema,
	messageTemplateResetDefaultsSchema,
	messageTemplateUpdateSchema,
	renderMessageTemplate,
	WEEKLY_LESSON_DEFAULT_SLUG,
	WEEKLY_TEMPLATE_VARIABLE_KEYS,
} from "./message-template-contracts";

describe("message-template-contracts", () => {
	test("declares exactly 3 fixed categories with Vietnamese labels", () => {
		expect(MESSAGE_TEMPLATE_CATEGORIES).toEqual([
			"tuition",
			"feedback",
			"daily_lesson",
		]);
		expect(MESSAGE_TEMPLATE_CATEGORY_LABELS).toEqual({
			tuition: "Gửi học phí",
			feedback: "Xin feedback",
			daily_lesson: "Gửi bài học daily",
		});
		expect(isMessageTemplateCategory("tuition")).toBe(true);
		expect(isMessageTemplateCategory("feedback")).toBe(true);
		expect(isMessageTemplateCategory("daily_lesson")).toBe(true);
		expect(isMessageTemplateCategory("other")).toBe(false);
		expect(isMessageTemplateCategory(null)).toBe(false);
	});

	test("provides 10 default templates (3 tuition, 3 feedback, 4 daily_lesson) with valid seedVersion and variables", () => {
		expect(CURRENT_MESSAGE_TEMPLATE_SEED_VERSION).toBe(2);
		expect(WEEKLY_LESSON_DEFAULT_SLUG).toBe("daily-lesson-weekly-prep");
		expect(WEEKLY_TEMPLATE_VARIABLE_KEYS).toEqual([
			"week_schedule",
			"week_lessons",
			"week_vocabulary",
			"week_range",
		]);
		expect(DEFAULT_MESSAGE_TEMPLATES).toHaveLength(10);
		const slugs = new Set(DEFAULT_MESSAGE_TEMPLATES.map((t) => t.slug));
		expect(slugs.size).toBe(10);

		const knownKeys = new Set<string>(
			MESSAGE_TEMPLATE_VARIABLES.map((v) => v.key),
		);
		const expectedCounts = {
			tuition: 3,
			feedback: 3,
			daily_lesson: 4,
		} as const;

		for (const cat of MESSAGE_TEMPLATE_CATEGORIES) {
			const inCat = DEFAULT_MESSAGE_TEMPLATES.filter((t) => t.category === cat);
			expect(inCat, cat).toHaveLength(expectedCounts[cat]);
			for (const tpl of inCat) {
				expect(Number.isInteger(tpl.seedVersion)).toBe(true);
				expect(tpl.seedVersion).toBeGreaterThanOrEqual(1);
				expect(tpl.seedVersion).toBeLessThanOrEqual(
					CURRENT_MESSAGE_TEMPLATE_SEED_VERSION,
				);
				expect(tpl.title.length).toBeGreaterThan(0);
				expect(tpl.title.length).toBeLessThanOrEqual(
					MESSAGE_TEMPLATE_TITLE_MAX,
				);
				expect(tpl.description.length).toBeLessThanOrEqual(
					MESSAGE_TEMPLATE_DESCRIPTION_MAX,
				);
				expect(tpl.body.length).toBeGreaterThan(0);
				expect(tpl.body.length).toBeLessThanOrEqual(MESSAGE_TEMPLATE_BODY_MAX);
				const vars = extractTemplateVariables(tpl.body);
				expect(vars.length).toBeGreaterThan(0);
				for (const key of vars) {
					expect(knownKeys.has(key), `${tpl.slug}: unknown {{${key}}}`).toBe(
						true,
					);
				}
			}
		}

		expect(
			DEFAULT_MESSAGE_TEMPLATES.filter((t) => t.seedVersion === 1),
		).toHaveLength(9);
		const v2Seeds = DEFAULT_MESSAGE_TEMPLATES.filter(
			(t) => t.seedVersion === 2,
		);
		expect(v2Seeds).toHaveLength(1);
		const weekly = v2Seeds[0];
		expect(weekly?.slug).toBe(WEEKLY_LESSON_DEFAULT_SLUG);
		expect(weekly?.category).toBe("daily_lesson");
		expect(weekly?.sortOrder).toBe(3);
		expect(weekly?.title).toBe("Gửi lịch học & bài giảng cả tuần");
		expect(weekly?.description).toBe(
			"Gửi học viên đầu tuần gồm khung giờ học trong tuần, link bài giảng từng buổi và nhóm từ vựng của tuần.",
		);
		expect(weekly?.body).toBe(
			[
				"Chào {{student_name}}, lớp {{class_name}} có lịch học lúc {{week_schedule}} nhé ạ ⏰",
				"",
				"🔗 Xem trước bài giảng & tài liệu tại:",
				"{{week_lessons}}",
				"{{week_vocabulary}}",
				"",
				"NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ, ĐỂ CÓ THỂ SỬA ĐƯỢC NHIỀU BÀI LUYỆN TẬP HƠN EM NHÉ!!!",
			].join("\n"),
		);
		expect(extractTemplateVariables(weekly?.body ?? "")).toEqual([
			"student_name",
			"class_name",
			"week_schedule",
			"week_lessons",
			"week_vocabulary",
		]);
	});

	test("declares 27 variables and scopes 4 weekly variables exclusively to daily_lesson", () => {
		expect(MESSAGE_TEMPLATE_VARIABLES).toHaveLength(27);

		const tuitionVars = getVariablesForCategory("tuition").map((v) => v.key);
		expect(tuitionVars).toContain("student_name");
		expect(tuitionVars).toContain("amount");
		expect(tuitionVars).toContain("pay_link");
		expect(tuitionVars).not.toContain("zoom_link");

		const dailyList = getVariablesForCategory("daily_lesson");
		expect(dailyList).toHaveLength(15);
		const dailyVars = dailyList.map((v) => v.key);
		expect(dailyVars).toContain("student_name");
		expect(dailyVars).toContain("session_date");
		expect(dailyVars).toContain("homework");
		expect(dailyVars).toContain("zoom_link");
		expect(dailyVars).not.toContain("pay_link");

		const feedbackVars = getVariablesForCategory("feedback").map((v) => v.key);
		expect(feedbackVars).toContain("student_name");
		expect(feedbackVars).toContain("sessions_progress");
		expect(feedbackVars).toContain("target_band");

		for (const weeklyKey of WEEKLY_TEMPLATE_VARIABLE_KEYS) {
			expect(dailyVars).toContain(weeklyKey);
			expect(tuitionVars).not.toContain(weeklyKey);
			expect(feedbackVars).not.toContain(weeklyKey);
		}

		const byKey = new Map(dailyList.map((v) => [v.key, v]));
		expect(byKey.get("week_schedule")?.label).toBe("Lịch học trong tuần");
		expect(byKey.get("week_schedule")?.sampleValue).toBe("19:00–20:30 (T2+T4)");
		expect(byKey.get("week_lessons")?.label).toBe(
			"Danh sách bài học trong tuần",
		);
		expect(byKey.get("week_lessons")?.sampleValue).toBe(
			"Lesson 20: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-21\nLesson 21: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-23",
		);
		expect(byKey.get("week_vocabulary")?.label).toBe("Từ vựng trong tuần");
		expect(byKey.get("week_vocabulary")?.sampleValue).toBe(
			"Vocabulary (WEEK 7): https://lms.msmy.io.vn/student/practice/vocabulary/groups/grp-week-7",
		);
		expect(byKey.get("week_range")?.label).toBe("Khoảng ngày trong tuần");
		expect(byKey.get("week_range")?.sampleValue).toBe("21–27/12");
	});

	test("extractTemplateVariables returns ordered unique variable keys", () => {
		expect(
			extractTemplateVariables(
				"Chào {{student_name}}, lớp {{ class_name }} nhắc {{student_name}} đóng {{amount}}.",
			),
		).toEqual(["student_name", "class_name", "amount"]);
	});

	test("renderMessageTemplate performs single-pass substitution and tracks missing keys", () => {
		const result = renderMessageTemplate(
			"Chào {{student_name}}, đóng {{ amount }} qua {{pay_link}} trước {{due_date}}.",
			{
				student_name: " Nguyễn Minh ",
				amount: "3.200.000đ",
				pay_link: "",
				due_date: null,
			},
		);
		expect(result.text).toBe(
			"Chào Nguyễn Minh, đóng 3.200.000đ qua {{pay_link}} trước {{due_date}}.",
		);
		expect(result.missingKeys).toEqual(["pay_link", "due_date"]);
	});

	test("renderMessageTemplate is immune to nested placeholder injection (single-pass)", () => {
		const result = renderMessageTemplate(
			"Học viên {{student_name}} cần đóng {{amount}}.",
			{
				student_name: "Minh {{amount}}",
				amount: "5.000.000đ",
			},
		);
		expect(result.text).toBe("Học viên Minh {{amount}} cần đóng 5.000.000đ.");
		expect(result.missingKeys).toEqual([]);
	});

	test("buildSampleTemplateValues populates all default templates with zero missing keys", () => {
		for (const tpl of DEFAULT_MESSAGE_TEMPLATES) {
			const values = buildSampleTemplateValues(tpl.category);
			const rendered = renderMessageTemplate(tpl.body, values);
			expect(rendered.missingKeys, tpl.slug).toEqual([]);
		}
	});

	test("renderMessageTemplate omitKeys handles all 6 boundary cases and ReadonlySet", () => {
		const weekly = DEFAULT_MESSAGE_TEMPLATES.find(
			(t) => t.slug === WEEKLY_LESSON_DEFAULT_SLUG,
		);
		if (!weekly) throw new Error("Expected weekly default template");

		// 1) Default weekly template preserves exactly 1 blank line before reminder
		const case1 = renderMessageTemplate(
			weekly.body,
			{
				student_name: "các bạn",
				class_name: "[IB] Vy 1-1",
				week_schedule: "19:00–20:30 (T2+T4)",
				week_lessons:
					"Lesson 20: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-21",
			},
			{ omitKeys: ["week_vocabulary"] },
		);
		expect(case1.text).toBe(
			[
				"Chào các bạn, lớp [IB] Vy 1-1 có lịch học lúc 19:00–20:30 (T2+T4) nhé ạ ⏰",
				"",
				"🔗 Xem trước bài giảng & tài liệu tại:",
				"Lesson 20: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-21",
				"",
				"NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ, ĐỂ CÓ THỂ SỬA ĐƯỢC NHIỀU BÀI LUYỆN TẬP HƠN EM NHÉ!!!",
			].join("\n"),
		);
		expect(case1.missingKeys).toEqual([]);

		// 2) Blank lines on both sides collapse to 1 blank line
		expect(
			renderMessageTemplate(
				"A\n\n{{week_vocabulary}}\n\nB",
				{},
				{ omitKeys: ["week_vocabulary"] },
			),
		).toEqual({ text: "A\n\nB", missingKeys: [] });

		// 3) Standalone at start of body (with whitespace padding & ReadonlySet)
		expect(
			renderMessageTemplate(
				"  {{ week_vocabulary }}\t\n\nA",
				{},
				{ omitKeys: new Set(["week_vocabulary"]) },
			),
		).toEqual({ text: "A", missingKeys: [] });

		// 4) Standalone at end of body
		expect(
			renderMessageTemplate(
				"A\n\n{{week_vocabulary}}",
				{},
				{ omitKeys: ["week_vocabulary"] },
			),
		).toEqual({ text: "A", missingKeys: [] });

		// 5) Inline token replaced with empty string, line preserved
		expect(
			renderMessageTemplate(
				"Bài: {{week_lessons}} {{week_vocabulary}}!",
				{ week_lessons: "L20" },
				{ omitKeys: ["week_vocabulary"] },
			),
		).toEqual({ text: "Bài: L20 !", missingKeys: [] });

		// 6) Nested placeholder injection preserved verbatim (single-pass)
		expect(
			renderMessageTemplate(
				"Chào {{student_name}}\n{{week_vocabulary}}",
				{ student_name: "Vy\n{{week_vocabulary}}" },
				{ omitKeys: ["week_vocabulary"] },
			),
		).toEqual({
			text: "Chào Vy\n{{week_vocabulary}}",
			missingKeys: [],
		});
	});

	test("renderMessageTemplate omitStandaloneKeys omits only standalone lines and preserves inline missingKeys", () => {
		const weekly = DEFAULT_MESSAGE_TEMPLATES.find(
			(t) => t.slug === WEEKLY_LESSON_DEFAULT_SLUG,
		);
		if (!weekly) throw new Error("Expected weekly default template");

		// Standalone line omitted cleanly on default weekly template
		const standaloneWeekly = renderMessageTemplate(
			weekly.body,
			{
				student_name: "các bạn",
				class_name: "[IB] Vy 1-1",
				week_schedule: "19:00–20:30 (T2+T4)",
				week_lessons:
					"Lesson 20: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-21",
			},
			{ omitStandaloneKeys: new Set(["week_vocabulary"]) },
		);
		expect(standaloneWeekly.text).not.toContain("{{week_vocabulary}}");
		expect(standaloneWeekly.text).not.toContain("\n\n\n");
		expect(standaloneWeekly.missingKeys).toEqual([]);

		// Blank lines on both sides / start / end
		expect(
			renderMessageTemplate(
				"A\n\n{{week_vocabulary}}\n\nB",
				{},
				{ omitStandaloneKeys: ["week_vocabulary"] },
			),
		).toEqual({ text: "A\n\nB", missingKeys: [] });
		expect(
			renderMessageTemplate(
				"{{week_vocabulary}}\n\nA",
				{},
				{ omitStandaloneKeys: ["week_vocabulary"] },
			),
		).toEqual({ text: "A", missingKeys: [] });
		expect(
			renderMessageTemplate(
				"A\n\n{{week_vocabulary}}",
				{},
				{ omitStandaloneKeys: ["week_vocabulary"] },
			),
		).toEqual({ text: "A", missingKeys: [] });

		// Inline without value keeps token and reports missingKeys
		expect(
			renderMessageTemplate(
				"Ôn {{week_vocabulary}} nhé",
				{ week_vocabulary: "" },
				{ omitStandaloneKeys: ["week_vocabulary"] },
			),
		).toEqual({
			text: "Ôn {{week_vocabulary}} nhé",
			missingKeys: ["week_vocabulary"],
		});

		// Inline with value substitutes normally
		expect(
			renderMessageTemplate(
				"Ôn {{week_vocabulary}} nhé",
				{ week_vocabulary: "Vocab 7" },
				{ omitStandaloneKeys: ["week_vocabulary"] },
			),
		).toEqual({
			text: "Ôn Vocab 7 nhé",
			missingKeys: [],
		});

		// Mixed standalone + inline without value: standalone line dropped (keeping 1 paragraph separator), inline kept & reported missing
		expect(
			renderMessageTemplate(
				"Ôn {{week_vocabulary}} nhé\n{{week_vocabulary}}\n\nXong",
				{},
				{ omitStandaloneKeys: ["week_vocabulary"] },
			),
		).toEqual({
			text: "Ôn {{week_vocabulary}} nhé\n\nXong",
			missingKeys: ["week_vocabulary"],
		});

		// Nested placeholder injection preserved verbatim (single-pass)
		expect(
			renderMessageTemplate(
				"Chào {{student_name}}\n{{week_vocabulary}}",
				{ student_name: "Vy\n{{week_vocabulary}}" },
				{ omitStandaloneKeys: ["week_vocabulary"] },
			),
		).toEqual({
			text: "Chào Vy\n{{week_vocabulary}}",
			missingKeys: [],
		});
	});

	test("Zod schemas validate strict input and enforce invariants", () => {
		expect(
			messageTemplateCreateSchema.safeParse({
				category: "tuition",
				title: "  Nhắc học phí  ",
				description: "  Mô tả ngắn ",
				body: "  Chào {{student_name}}  ",
			}).data,
		).toEqual({
			category: "tuition",
			title: "Nhắc học phí",
			description: "Mô tả ngắn",
			body: "Chào {{student_name}}",
		});

		expect(
			messageTemplateCreateSchema.safeParse({
				category: "invalid",
				title: "A",
				body: "B",
			}).success,
		).toBe(false);

		expect(
			messageTemplateCreateSchema.safeParse({
				category: "feedback",
				title: "A",
				body: "B",
				extra: true,
			}).success,
		).toBe(false);

		expect(messageTemplateUpdateSchema.safeParse({}).success).toBe(false);
		expect(
			messageTemplateUpdateSchema.safeParse({ title: "Tiêu đề mới" }).success,
		).toBe(true);

		expect(messageTemplateResetDefaultsSchema.parse({})).toEqual({
			mode: "missing_only",
		});
		expect(
			messageTemplateResetDefaultsSchema.parse({
				mode: "restore_all",
				category: "daily_lesson",
			}),
		).toEqual({
			mode: "restore_all",
			category: "daily_lesson",
		});
	});
});
