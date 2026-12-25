import { describe, expect, test } from "vitest";
import {
	buildDuplicateSyllabusName,
	duplicateSyllabusResponseSchema,
	duplicateSyllabusSchema,
	SYLLABUS_DESCRIPTION_MAX_LENGTH,
	SYLLABUS_DUPLICATE_SUFFIX,
	SYLLABUS_LEVEL_MAX_LENGTH,
	SYLLABUS_NAME_MAX_LENGTH,
	syllabusCreateSchema,
} from "./contracts";

describe("duplicateSyllabusSchema", () => {
	test("chấp nhận payload đầy đủ hợp lệ cho IELTS và Communication", () => {
		const ielts = duplicateSyllabusSchema.safeParse({
			name: "IELTS Writing 7.0 (Bản sao)",
			type: "ielts",
			level: "Band 7.0",
			skills: ["Writing", "Speaking"],
			description: "Lộ trình luyện viết & nói.",
		});
		expect(ielts.success).toBe(true);

		const comm = duplicateSyllabusSchema.safeParse({
			name: "Giao tiếp cơ bản (Bản sao)",
			type: "communication",
			level: "",
			skills: [],
			description: "",
		});
		expect(comm.success).toBe(true);
	});

	test("chấp nhận payload tối giản chỉ có name (kế thừa metadata gốc từ server)", () => {
		const parsed = duplicateSyllabusSchema.safeParse({
			name: "Bản sao tối giản",
		});
		expect(parsed.success).toBe(true);
		if (!parsed.success) return;
		expect(parsed.data).toEqual({ name: "Bản sao tối giản" });
	});

	test("trim name, level, description và kiểm tra giới hạn độ dài", () => {
		const trimmed = duplicateSyllabusSchema.safeParse({
			name: "  IELTS Reading  ",
			level: "  Band 6.5  ",
			description: "  Mô tả đã trim  ",
		});
		expect(trimmed.success).toBe(true);
		if (trimmed.success) {
			expect(trimmed.data).toEqual({
				name: "IELTS Reading",
				level: "Band 6.5",
				description: "Mô tả đã trim",
			});
		}

		expect(duplicateSyllabusSchema.safeParse({ name: "" }).success).toBe(false);
		expect(
			duplicateSyllabusSchema.safeParse({ name: "   \t\n " }).success,
		).toBe(false);
		expect(
			duplicateSyllabusSchema.safeParse({
				name: "a".repeat(SYLLABUS_NAME_MAX_LENGTH),
			}).success,
		).toBe(true);
		expect(
			duplicateSyllabusSchema.safeParse({
				name: "a".repeat(SYLLABUS_NAME_MAX_LENGTH + 1),
			}).success,
		).toBe(false);
		expect(
			duplicateSyllabusSchema.safeParse({
				name: "Valid",
				level: "b".repeat(SYLLABUS_LEVEL_MAX_LENGTH + 1),
			}).success,
		).toBe(false);
		expect(
			duplicateSyllabusSchema.safeParse({
				name: "Valid",
				description: "c".repeat(SYLLABUS_DESCRIPTION_MAX_LENGTH + 1),
			}).success,
		).toBe(false);
	});

	test("từ chối trường lạ ngoài hợp đồng (.strict())", () => {
		for (const extra of [
			{ id: "sy-fake" },
			{ orgId: "org-fake" },
			{ classId: "cl-1" },
			{ sourceTemplateId: "sy-src" },
			{ totalLessons: 99 },
			{ modules: [] },
			{ createdAt: "2026-12-18T00:00:00.000Z" },
		]) {
			const res = duplicateSyllabusSchema.safeParse({
				name: "Valid",
				...extra,
			});
			expect(res.success).toBe(false);
		}
	});

	test("kiểm tra ràng buộc chéo type <-> skills", () => {
		expect(
			duplicateSyllabusSchema.safeParse({
				name: "IELTS thiếu skill",
				type: "ielts",
				skills: [],
			}).success,
		).toBe(false);

		expect(
			duplicateSyllabusSchema.safeParse({
				name: "Giao tiếp thừa skill",
				type: "communication",
				skills: ["Writing"],
			}).success,
		).toBe(false);

		expect(
			duplicateSyllabusSchema.safeParse({
				name: "Skill trùng lặp",
				type: "ielts",
				skills: ["Writing", "Writing"],
			}).success,
		).toBe(false);

		// Cho phép gửi { name, type: "ielts" } không kèm skills để server merge/validate với bản gốc.
		expect(
			duplicateSyllabusSchema.safeParse({
				name: "Chỉ gửi type",
				type: "ielts",
			}).success,
		).toBe(true);
	});
});

describe("duplicateSyllabusResponseSchema", () => {
	test("xác thực response thành công và từ chối payload sai", () => {
		expect(
			duplicateSyllabusResponseSchema.safeParse({ ok: true, id: "sy-1" })
				.success,
		).toBe(true);
		expect(
			duplicateSyllabusResponseSchema.safeParse({ id: "sy-1" }).success,
		).toBe(false);
		expect(
			duplicateSyllabusResponseSchema.safeParse({ ok: true, id: "" }).success,
		).toBe(false);
		expect(
			duplicateSyllabusResponseSchema.safeParse({
				ok: true,
				id: "sy-1",
				extra: true,
			}).success,
		).toBe(false);
	});
});

describe("buildDuplicateSyllabusName", () => {
	test("tạo tên mặc định và trim khoảng trắng hai đầu", () => {
		expect(buildDuplicateSyllabusName("IELTS Writing 7.0")).toBe(
			`IELTS Writing 7.0${SYLLABUS_DUPLICATE_SUFFIX}`,
		);
		expect(buildDuplicateSyllabusName("  IELTS Writing 7.0  ")).toBe(
			`IELTS Writing 7.0${SYLLABUS_DUPLICATE_SUFFIX}`,
		);
		expect(buildDuplicateSyllabusName("IELTS 7.0 (Bản sao)")).toBe(
			"IELTS 7.0 (Bản sao) (Bản sao)",
		);
	});

	test("trả về tên dự phòng khi nguồn rỗng hoặc toàn khoảng trắng", () => {
		expect(buildDuplicateSyllabusName("")).toBe("Giáo trình (Bản sao)");
		expect(buildDuplicateSyllabusName("   \t\n  ")).toBe(
			"Giáo trình (Bản sao)",
		);
	});

	test("giữ đúng trần 500 ký tự ở biên 490 và cắt chuỗi 500 ký tự", () => {
		const exact = buildDuplicateSyllabusName("a".repeat(490));
		expect(exact.length).toBe(500);
		expect(exact).toBe(`${"a".repeat(490)}${SYLLABUS_DUPLICATE_SUFFIX}`);

		const cut = buildDuplicateSyllabusName("a".repeat(500));
		expect(cut.length).toBe(500);
		expect(cut).toBe(`${"a".repeat(490)}${SYLLABUS_DUPLICATE_SUFFIX}`);
	});

	test("xóa khoảng trắng thừa trước hậu tố sau khi cắt", () => {
		const input = `${"a".repeat(488)}   ${"b".repeat(20)}`;
		const result = buildDuplicateSyllabusName(input);
		expect(result.length).toBeLessThanOrEqual(500);
		expect(result).toBe(`${"a".repeat(488)}${SYLLABUS_DUPLICATE_SUFFIX}`);
	});

	test("không cắt đôi cặp UTF-16 surrogate (emoji) tại ranh giới 490", () => {
		const input = `${"a".repeat(489)}🎯${"b".repeat(10)}`;
		const result = buildDuplicateSyllabusName(input);
		expect(result.length).toBeLessThanOrEqual(500);
		expect(result).toBe(`${"a".repeat(489)}${SYLLABUS_DUPLICATE_SUFFIX}`);
		// Không chứa high surrogate mồ côi (\uD800..\uDBFF không theo sau bởi \uDC00..\uDFFF)
		expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(result)).toBe(false);
	});
});

describe("syllabusCreateSchema compatibility", () => {
	test("giữ nguyên hành vi validate sau khi tái sử dụng classTypeSchema & syllabusSkillsSchema", () => {
		expect(
			syllabusCreateSchema.safeParse({
				name: "IELTS 6.5",
				type: "ielts",
				skills: ["Writing"],
			}).success,
		).toBe(true);
		expect(
			syllabusCreateSchema.safeParse({
				name: "IELTS thiếu skill",
				type: "ielts",
				skills: [],
			}).success,
		).toBe(false);
		expect(
			syllabusCreateSchema.safeParse({
				name: "Giao tiếp",
				type: "communication",
				skills: [],
			}).success,
		).toBe(true);
		expect(
			syllabusCreateSchema.safeParse({
				name: "Skill trùng",
				type: "ielts",
				skills: ["Writing", "Writing"],
			}).success,
		).toBe(false);
	});
});
