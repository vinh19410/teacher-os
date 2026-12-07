import { describe, expect, test } from "vitest";
import {
	COMMUNICATION_RUBRIC_MILESTONES,
	COMMUNICATION_SPEAKING_RUBRIC,
	COMMUNICATION_WRITING_RUBRIC,
	communicationRubricForSkill,
	formatCommunicationRubricForPrompt,
	getCommunicationCriterionDescriptor,
	getCommunicationRubricLevel,
} from "./communication-rubric";

describe("communication-rubric (FOU&FT thang 100)", () => {
	test("bao phủ liên tục mọi điểm nguyên từ 0 đến 100 cho cả Speaking và Writing", () => {
		for (const skill of ["speaking", "writing"] as const) {
			for (let score = 0; score <= 100; score += 1) {
				const level = getCommunicationRubricLevel(skill, score);
				expect(level).not.toBeNull();
				expect(score).toBeGreaterThanOrEqual(level?.minScore ?? -1);
				expect(score).toBeLessThanOrEqual(level?.maxScore ?? -1);
			}
		}
	});

	test("khớp các mốc Rubric PDF Speaking và Writing", () => {
		expect(COMMUNICATION_RUBRIC_MILESTONES).toEqual([0, 20, 40, 60, 80, 100]);
		expect(communicationRubricForSkill("speaking")).toBe(
			COMMUNICATION_SPEAKING_RUBRIC,
		);
		expect(communicationRubricForSkill("writing")).toBe(
			COMMUNICATION_WRITING_RUBRIC,
		);

		expect(
			getCommunicationCriterionDescriptor("speaking", "fluency", 100),
		).toEqual({
			scoreLabel: "100 (Band 5)",
			description:
				"Nói lưu loát, có thể ngập ngừng khi tìm vocab; ý tưởng logic và mạch lạc",
		});
		expect(
			getCommunicationCriterionDescriptor("speaking", "pronunciation", 0),
		).toEqual({
			scoreLabel: "0",
			description: "Không trả lời",
		});

		expect(getCommunicationCriterionDescriptor("writing", "task", 95)).toEqual({
			scoreLabel: "90–100 (Band 5)",
			description:
				"Có topic sentence rõ ràng; phát triển 1–2 ý chính; có giải thích và ví dụ; độ sâu vừa đủ cho một đoạn hoàn chỉnh.",
		});
		expect(
			getCommunicationCriterionDescriptor("writing", "coherence", 80),
		).toEqual({
			scoreLabel: "80 (Band 4)",
			description:
				"Liên kết còn yếu; dùng từ nối nhưng chưa hợp lý; logic đoạn chưa mượt.",
		});
		expect(
			getCommunicationCriterionDescriptor("writing", "task", 0)?.description,
		).toBe("Không viết gì hoặc hoàn toàn không liên quan.");
	});

	test("trả null cho giá trị không hợp lệ hoặc key lạ", () => {
		expect(getCommunicationRubricLevel("speaking", null)).toBeNull();
		expect(getCommunicationRubricLevel("writing", Number.NaN)).toBeNull();
		expect(
			getCommunicationCriterionDescriptor("writing", "unknown", 80),
		).toBeNull();
	});

	test("formatCommunicationRubricForPrompt chứa đủ các mức điểm", () => {
		const speakingPrompt = formatCommunicationRubricForPrompt("speaking");
		expect(speakingPrompt).toContain("100 (Band 5)");
		expect(speakingPrompt).toContain("Không trả lời");

		const writingPrompt = formatCommunicationRubricForPrompt("writing");
		expect(writingPrompt).toContain("90–100 (Band 5)");
		expect(writingPrompt).toContain("Không viết gì");
	});
});
