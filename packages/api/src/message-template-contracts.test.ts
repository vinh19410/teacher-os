import { describe, expect, test } from "vitest";
import {
	buildSampleTemplateValues,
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

	test("provides 9 default templates (3 per category) with unique slugs and valid variables", () => {
		expect(DEFAULT_MESSAGE_TEMPLATES).toHaveLength(9);
		const slugs = new Set(DEFAULT_MESSAGE_TEMPLATES.map((t) => t.slug));
		expect(slugs.size).toBe(9);

		const knownKeys = new Set<string>(
			MESSAGE_TEMPLATE_VARIABLES.map((v) => v.key),
		);

		for (const cat of MESSAGE_TEMPLATE_CATEGORIES) {
			const inCat = DEFAULT_MESSAGE_TEMPLATES.filter((t) => t.category === cat);
			expect(inCat, cat).toHaveLength(3);
			for (const tpl of inCat) {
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
	});

	test("getVariablesForCategory includes shared variables and category-specific variables", () => {
		const tuitionVars = getVariablesForCategory("tuition").map((v) => v.key);
		expect(tuitionVars).toContain("student_name");
		expect(tuitionVars).toContain("amount");
		expect(tuitionVars).toContain("pay_link");
		expect(tuitionVars).not.toContain("zoom_link");

		const dailyVars = getVariablesForCategory("daily_lesson").map((v) => v.key);
		expect(dailyVars).toContain("student_name");
		expect(dailyVars).toContain("session_date");
		expect(dailyVars).toContain("homework");
		expect(dailyVars).toContain("zoom_link");
		expect(dailyVars).not.toContain("pay_link");

		const feedbackVars = getVariablesForCategory("feedback").map((v) => v.key);
		expect(feedbackVars).toContain("student_name");
		expect(feedbackVars).toContain("sessions_progress");
		expect(feedbackVars).toContain("target_band");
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
