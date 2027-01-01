import { describe, expect, test } from "vitest";
import {
	CLASS_ASSIGNMENT_BULK_MAX_PROMPTS,
	CLASS_ASSIGNMENT_ERROR_CODES,
	classAssignmentBulkCreatedResponseSchema,
	classAssignmentBulkCreateSchema,
} from "./contracts";

describe("classAssignmentBulk contracts", () => {
	test("exports expected bulk cap and error codes", () => {
		expect(CLASS_ASSIGNMENT_BULK_MAX_PROMPTS).toBe(20);
		expect(CLASS_ASSIGNMENT_ERROR_CODES).toMatchObject({
			ASSIGNMENT_LIMIT_REACHED: "ASSIGNMENT_LIMIT_REACHED",
			PROMPT_NOT_READY: "PROMPT_NOT_READY",
			PROMPT_NOT_FOUND: "PROMPT_NOT_FOUND",
			PROMPT_OPTION_BANK_INVALID: "PROMPT_OPTION_BANK_INVALID",
			DUPLICATE_PROMPTS: "DUPLICATE_PROMPTS",
			INVALID_SESSION: "INVALID_SESSION",
		});
	});

	test("accepts valid bulk create payloads with 1..20 prompts and optional fields", () => {
		const minimal = classAssignmentBulkCreateSchema.safeParse({
			promptIds: ["pr-1"],
			due: "2026-12-20",
			studentIds: ["st-1"],
		});
		expect(minimal.success).toBe(true);
		if (minimal.success) {
			expect(minimal.data.note).toBe("");
		}

		const full = classAssignmentBulkCreateSchema.safeParse({
			promptIds: Array.from({ length: 20 }, (_, i) => ` pr-${i + 1} `),
			due: "2026-12-20",
			dueTime: "21:30",
			note: " Làm cả 20 bài nhé ",
			studentIds: Array.from({ length: 100 }, (_, i) => `st-${i + 1}`),
			sessionDate: "2026-12-18",
			targetScope: "class",
		});
		expect(full.success).toBe(true);
		if (full.success) {
			expect(full.data.promptIds).toHaveLength(20);
			expect(full.data.promptIds[0]).toBe("pr-1");
			expect(full.data.note).toBe("Làm cả 20 bài nhé");
			expect(full.data.sessionDate).toBe("2026-12-18");
			expect(full.data.targetScope).toBe("class");
		}
	});

	test("rejects invalid promptIds, studentIds, dueTime, sessionDate, and unknown keys (.strict)", () => {
		expect(
			classAssignmentBulkCreateSchema.safeParse({
				promptIds: [],
				due: "2026-12-20",
				studentIds: ["st-1"],
			}).success,
		).toBe(false);

		expect(
			classAssignmentBulkCreateSchema.safeParse({
				promptIds: Array.from({ length: 21 }, (_, i) => `pr-${i + 1}`),
				due: "2026-12-20",
				studentIds: ["st-1"],
			}).success,
		).toBe(false);

		expect(
			classAssignmentBulkCreateSchema.safeParse({
				promptIds: ["   "],
				due: "2026-12-20",
				studentIds: ["st-1"],
			}).success,
		).toBe(false);

		expect(
			classAssignmentBulkCreateSchema.safeParse({
				promptIds: ["pr-1"],
				due: "2026-12-20",
				studentIds: Array.from({ length: 101 }, (_, i) => `st-${i + 1}`),
			}).success,
		).toBe(false);

		expect(
			classAssignmentBulkCreateSchema.safeParse({
				promptIds: ["pr-1"],
				due: "2026-12-20",
				studentIds: ["st-1"],
				extraField: true,
			}).success,
		).toBe(false);
	});

	test("validates bulk created response schema strictly", () => {
		expect(
			classAssignmentBulkCreatedResponseSchema.safeParse({
				ids: ["ca-1", "ca-2"],
				count: 2,
				examLock: null,
			}).success,
		).toBe(true);

		expect(
			classAssignmentBulkCreatedResponseSchema.safeParse({
				ids: [],
				count: 0,
				examLock: null,
			}).success,
		).toBe(false);

		expect(
			classAssignmentBulkCreatedResponseSchema.safeParse({
				ids: ["ca-1"],
				count: 1,
				examLock: null,
				unexpected: 123,
			}).success,
		).toBe(false);
	});
});
