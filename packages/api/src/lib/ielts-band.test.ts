import { describe, expect, test } from "vitest";
import {
	communicationOverallScore,
	criterionLabel,
	criterionLabelForScale,
	essayTaskOf,
	estimateObjectiveIeltsBand,
	formatBand,
	formatCommunicationScore,
	formatCriterionScoreForScale,
	formatObjectiveIeltsBandValue,
	formatObjectiveScoreWithBand,
	formatOverallGrade,
	formatOverallGradeBadge,
	gradeScaleOf,
	gradingScaleForClassType,
	hasGradableTask,
	ieltsOverallBand,
	isAutoGradableSkill,
	isBandStep,
	isCommunicationScore,
	isGradableSkill,
	isGradingScale,
	isScoreValidForScale,
	overallScoreForScale,
	roundScoreForScale,
} from "./ielts-band";

describe("ieltsOverallBand — quy ước làm tròn IELTS", () => {
	test(".25 lên .5, .75 lên số nguyên kế", () => {
		expect(ieltsOverallBand([6, 6.5, 6, 6.5])).toBe(6.5); // avg 6.25
		expect(ieltsOverallBand([7, 7, 7, 8])).toBe(7.5); // avg 7.25
		expect(ieltsOverallBand([6.5, 7, 7, 7])).toBe(7); // avg 6.875
	});

	test(".125 và .75 giữ nguyên bậc 0.5 gần nhất", () => {
		expect(ieltsOverallBand([6, 6, 6, 6.5])).toBe(6); // avg 6.125
		expect(ieltsOverallBand([6.5, 6.5, 7, 7])).toBe(7); // avg 6.75
	});

	test("biên 0 và 9", () => {
		expect(ieltsOverallBand([0, 0, 0, 0])).toBe(0);
		expect(ieltsOverallBand([9, 9, 9, 9])).toBe(9);
	});

	test("mảng rỗng throw", () => {
		expect(() => ieltsOverallBand([])).toThrow();
	});
});

describe("isBandStep — 0..9 bước 0.5", () => {
	test("nhận 0, 5.5, 9", () => {
		expect(isBandStep(0)).toBe(true);
		expect(isBandStep(5.5)).toBe(true);
		expect(isBandStep(9)).toBe(true);
	});

	test("từ chối ngoài khoảng, lẻ 0.25 và non-finite", () => {
		expect(isBandStep(-0.5)).toBe(false);
		expect(isBandStep(9.5)).toBe(false);
		expect(isBandStep(6.25)).toBe(false);
		expect(isBandStep(Number.NaN)).toBe(false);
		expect(isBandStep(Number.POSITIVE_INFINITY)).toBe(false);
	});
});

describe("criterionLabel — nhãn IELTS theo skill/part", () => {
	test("Writing: task1 → Task Achievement, còn lại → Task Response", () => {
		expect(criterionLabel("writing", "task", "task1")).toBe("Task Achievement");
		expect(criterionLabel("writing", "task", "task2")).toBe("Task Response");
	});

	test("Speaking và các nhãn tiêu chí còn lại", () => {
		expect(criterionLabel("speaking", "pronunciation", "part2")).toBe(
			"Pronunciation",
		);
		expect(criterionLabel("writing", "coherence", "task1")).toBe(
			"Coherence & Cohesion",
		);
		expect(criterionLabel("speaking", "fluency", "part1")).toBe(
			"Fluency & Coherence",
		);
		expect(criterionLabel("writing", "lexical", "task2")).toBe(
			"Lexical Resource",
		);
		expect(criterionLabel("writing", "grammar", "task1")).toBe(
			"Grammatical Range & Accuracy",
		);
	});

	test("key lạ trả về chính key đó", () => {
		expect(criterionLabel("writing", "unknown", "task1")).toBe("unknown");
	});
});

describe("isGradableSkill", () => {
	test("reading/listening không chấm được, writing/speaking chấm được", () => {
		expect(isGradableSkill("reading")).toBe(false);
		expect(isGradableSkill("listening")).toBe(false);
		expect(isGradableSkill("writing")).toBe(true);
		expect(isGradableSkill("speaking")).toBe(true);
	});
});

describe("formatBand — hiển thị 1 chữ số thập phân", () => {
	test("7 → '7.0', 6.5 → '6.5'", () => {
		expect(formatBand(7)).toBe("7.0");
		expect(formatBand(6.5)).toBe("6.5");
	});
});

describe("isAutoGradableSkill, essayTaskOf & hasGradableTask (#574)", () => {
	test("isAutoGradableSkill nhận 4 kỹ năng tự chấm và từ chối writing/speaking", () => {
		expect(isAutoGradableSkill("reading")).toBe(true);
		expect(isAutoGradableSkill("listening")).toBe(true);
		expect(isAutoGradableSkill("grammar")).toBe(true);
		expect(isAutoGradableSkill("vocabulary")).toBe(true);
		expect(isAutoGradableSkill("writing")).toBe(false);
		expect(isAutoGradableSkill("speaking")).toBe(false);
		expect(isAutoGradableSkill("")).toBe(false);
	});

	test("đề Writing thuần trả hybrid=false và hasGradableTask=true", () => {
		const row = {
			skill: "writing",
			part: "task2",
			prompt: "<p>Discuss both views.</p>",
			writingPart: null,
			writingPrompt: "",
		};
		expect(essayTaskOf(row)).toEqual({
			skill: "writing",
			part: "task2",
			prompt: "<p>Discuss both views.</p>",
			hybrid: false,
		});
		expect(hasGradableTask(row)).toBe(true);
	});

	test("đề Speaking thuần: essayTaskOf=null nhưng hasGradableTask=true", () => {
		const row = { skill: "speaking", part: "part2", prompt: "" };
		expect(essayTaskOf(row)).toBeNull();
		expect(hasGradableTask(row)).toBe(true);
	});

	test("đề Reading thuần không có writing: cả hai trả null/false", () => {
		const row = {
			skill: "reading",
			part: "p1",
			prompt: "",
			writingPart: null,
		};
		expect(essayTaskOf(row)).toBeNull();
		expect(hasGradableTask(row)).toBe(false);
	});

	test("đề gộp phẳng và nested đều trả descriptor Writing hybrid=true", () => {
		expect(
			essayTaskOf({
				skill: "grammar",
				part: "g1",
				prompt: "",
				writingPart: "task1",
				writingPrompt: "<p>Describe the chart.</p>",
			}),
		).toEqual({
			skill: "writing",
			part: "task1",
			prompt: "<p>Describe the chart.</p>",
			hybrid: true,
		});

		const nested = {
			skill: "reading",
			part: "p1",
			prompt: "",
			writing: {
				part: "task2",
				type: "discuss",
				prompt: "<p>Write an essay.</p>",
			},
		};
		expect(essayTaskOf(nested)).toEqual({
			skill: "writing",
			part: "task2",
			prompt: "<p>Write an essay.</p>",
			hybrid: true,
		});
		expect(hasGradableTask(nested)).toBe(true);
		expect(hasGradableTask({ skill: "vocabulary", hasWriting: true })).toBe(
			true,
		);
	});

	test("phòng thủ: speaking kèm writingPart sai invariant không biến thành writing", () => {
		expect(
			essayTaskOf({
				skill: "speaking",
				writingPart: "task2",
				writingPrompt: "<p>Invalid</p>",
			}),
		).toBeNull();
	});
});

describe("thang điểm Giao tiếp (communication_100) vs IELTS", () => {
	test("phân giải gradingScale theo loại lớp và object điểm", () => {
		expect(isGradingScale("ielts")).toBe(true);
		expect(isGradingScale("communication_100")).toBe(true);
		expect(isGradingScale("other")).toBe(false);

		expect(gradingScaleForClassType("communication")).toBe("communication_100");
		expect(gradingScaleForClassType("ielts")).toBe("ielts");
		expect(gradingScaleForClassType(undefined)).toBe("ielts");

		expect(gradeScaleOf({ scale: "communication_100" })).toBe(
			"communication_100",
		);
		expect(gradeScaleOf({ scale: "ielts" })).toBe("ielts");
		expect(gradeScaleOf(null)).toBe("ielts");
	});

	test("isCommunicationScore và isScoreValidForScale kiểm chuẩn số nguyên 0..100", () => {
		expect(isCommunicationScore(0)).toBe(true);
		expect(isCommunicationScore(83)).toBe(true);
		expect(isCommunicationScore(100)).toBe(true);
		expect(isCommunicationScore(-1)).toBe(false);
		expect(isCommunicationScore(101)).toBe(false);
		expect(isCommunicationScore(80.5)).toBe(false);
		expect(isCommunicationScore(Number.NaN)).toBe(false);

		expect(isScoreValidForScale(85, "communication_100")).toBe(true);
		expect(isScoreValidForScale(85, "ielts")).toBe(false);
		expect(isScoreValidForScale(6.5, "ielts")).toBe(true);
		expect(isScoreValidForScale(6.5, "communication_100")).toBe(false);
	});

	test("communicationOverallScore & overallScoreForScale làm tròn số nguyên", () => {
		expect(communicationOverallScore([80, 80, 80, 80])).toBe(80);
		expect(communicationOverallScore([80, 81, 80, 80])).toBe(80); // 80.25 -> 80
		expect(communicationOverallScore([80, 85, 85, 90])).toBe(85);
		expect(communicationOverallScore([80, 81, 81, 81])).toBe(81); // 80.75 -> 81
		expect(() => communicationOverallScore([])).toThrow();

		expect(overallScoreForScale([80, 90, 85, 85], "communication_100")).toBe(
			85,
		);
		expect(overallScoreForScale([6, 6.5, 6, 6.5], "ielts")).toBe(6.5);
	});

	test("roundScoreForScale và định dạng điểm theo scale", () => {
		expect(roundScoreForScale(84.6, "communication_100")).toBe(85);
		expect(roundScoreForScale(120, "communication_100")).toBe(100);
		expect(roundScoreForScale(-5, "communication_100")).toBe(0);
		expect(roundScoreForScale(6.3, "ielts")).toBe(6.5);

		expect(formatCommunicationScore(85)).toBe("85/100");
		expect(formatOverallGrade(85, "communication_100")).toBe("85/100");
		expect(formatOverallGrade(6.5, "ielts")).toBe("6.5");
		expect(formatOverallGradeBadge(85, "communication_100")).toBe("85/100");
		expect(formatOverallGradeBadge(6.5, "ielts")).toBe("Band 6.5");
		expect(formatCriterionScoreForScale(80, "communication_100")).toBe(
			"80/100",
		);
		expect(formatCriterionScoreForScale(7, "ielts")).toBe("7.0");
	});

	test("criterionLabelForScale theo PDF FOU&FT cho Giao tiếp và giữ IELTS", () => {
		expect(
			criterionLabelForScale(
				"speaking",
				"fluency",
				"part2",
				"communication_100",
			),
		).toBe("Fluency");
		expect(
			criterionLabelForScale("speaking", "fluency", "part2", "ielts"),
		).toBe("Fluency & Coherence");
		expect(
			criterionLabelForScale("writing", "task", "task1", "communication_100"),
		).toBe("Task Response");
		expect(criterionLabelForScale("writing", "task", "task1", "ielts")).toBe(
			"Task Achievement",
		);
	});
});

describe("estimateObjectiveIeltsBand — quy đổi Reading/Listening sang Band IELTS", () => {
	test("khớp toàn bộ 12 ngưỡng bảng quy đổi trên đề 40 câu", () => {
		const cases: Array<
			[correct: number, expected: { band: number | null; belowFour: boolean }]
		> = [
			[1, { band: null, belowFour: true }],
			[9, { band: null, belowFour: true }],
			[10, { band: 4, belowFour: false }],
			[12, { band: 4, belowFour: false }],
			[13, { band: 4.5, belowFour: false }],
			[14, { band: 4.5, belowFour: false }],
			[15, { band: 5, belowFour: false }],
			[18, { band: 5, belowFour: false }],
			[19, { band: 5.5, belowFour: false }],
			[22, { band: 5.5, belowFour: false }],
			[23, { band: 6, belowFour: false }],
			[26, { band: 6, belowFour: false }],
			[27, { band: 6.5, belowFour: false }],
			[29, { band: 6.5, belowFour: false }],
			[30, { band: 7, belowFour: false }],
			[31, { band: 7, belowFour: false }],
			[32, { band: 7.5, belowFour: false }],
			[34, { band: 7.5, belowFour: false }],
			[35, { band: 8, belowFour: false }],
			[36, { band: 8, belowFour: false }],
			[37, { band: 8.5, belowFour: false }],
			[38, { band: 8.5, belowFour: false }],
			[39, { band: 9, belowFour: false }],
			[40, { band: 9, belowFour: false }],
		];

		for (const [correctCount, expected] of cases) {
			for (const skill of ["reading", "listening"] as const) {
				expect(
					estimateObjectiveIeltsBand({
						skill,
						correctCount,
						totalCount: 40,
					}),
				).toEqual({
					scaledScore: correctCount,
					band: expected.band,
					belowFour: expected.belowFour,
					isExact: true,
					isShortQuiz: false,
				});
			}
		}
	});

	test("quy đổi bài lẻ, làm tròn .5 lên và gắn cờ isShortQuiz / belowFour", () => {
		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: 11,
				totalCount: 13,
			}),
		).toEqual({
			scaledScore: 34,
			band: 7.5,
			belowFour: false,
			isExact: false,
			isShortQuiz: false,
		});

		expect(
			estimateObjectiveIeltsBand({
				skill: "listening",
				correctCount: 8,
				totalCount: 10,
			}),
		).toEqual({
			scaledScore: 32,
			band: 7.5,
			belowFour: false,
			isExact: false,
			isShortQuiz: false,
		});

		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: 10,
				totalCount: 14,
			}),
		).toEqual({
			scaledScore: 29,
			band: 6.5,
			belowFour: false,
			isExact: false,
			isShortQuiz: false,
		});

		// 5 * 40 / 16 = 12.5 -> Math.round = 13 -> Band 4.5
		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: 5,
				totalCount: 16,
			}),
		).toEqual({
			scaledScore: 13,
			band: 4.5,
			belowFour: false,
			isExact: false,
			isShortQuiz: false,
		});

		// Bài ngắn < 10 câu (Self Study Plan)
		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: 5,
				totalCount: 6,
			}),
		).toEqual({
			scaledScore: 33,
			band: 7.5,
			belowFour: false,
			isExact: false,
			isShortQuiz: true,
		});

		// Quá 40 câu vẫn coi là bài ước tính (!isExact)
		expect(
			estimateObjectiveIeltsBand({
				skill: "listening",
				correctCount: 40,
				totalCount: 41,
			}),
		).toEqual({
			scaledScore: 39,
			band: 9,
			belowFour: false,
			isExact: false,
			isShortQuiz: false,
		});

		// Điểm rất thấp nhưng > 0 -> belowFour
		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: 1,
				totalCount: 100,
			}),
		).toEqual({
			scaledScore: 0,
			band: null,
			belowFour: true,
			isExact: false,
			isShortQuiz: false,
		});

		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: 2,
				totalCount: 13,
			}),
		).toEqual({
			scaledScore: 6,
			band: null,
			belowFour: true,
			isExact: false,
			isShortQuiz: false,
		});
	});

	test("trả null cho 0 câu đúng, dữ liệu không hợp lệ, skill ngoài reading/listening, shadowing và lớp communication", () => {
		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: 0,
				totalCount: 13,
			}),
		).toBeNull();
		expect(
			estimateObjectiveIeltsBand({
				skill: "listening",
				correctCount: 0,
				totalCount: 40,
			}),
		).toBeNull();
		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: 0,
				totalCount: 0,
			}),
		).toBeNull();
		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: -1,
				totalCount: 10,
			}),
		).toBeNull();
		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: 14,
				totalCount: 13,
			}),
		).toBeNull();
		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: 1.5,
				totalCount: 10,
			}),
		).toBeNull();
		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: Number.NaN,
				totalCount: 10,
			}),
		).toBeNull();
		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: 1,
				totalCount: Number.POSITIVE_INFINITY,
			}),
		).toBeNull();

		for (const skill of [
			"grammar",
			"vocabulary",
			"writing",
			"speaking",
			"",
			null,
			undefined,
		]) {
			expect(
				estimateObjectiveIeltsBand({
					skill,
					correctCount: 8,
					totalCount: 10,
				}),
			).toBeNull();
		}

		expect(
			estimateObjectiveIeltsBand({
				skill: "listening",
				correctCount: 8,
				totalCount: 10,
				isShadowing: true,
			}),
		).toBeNull();

		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: 8,
				totalCount: 10,
				isClassify: true,
			}),
		).toBeNull();
		expect(
			estimateObjectiveIeltsBand({
				skill: "listening",
				correctCount: 10,
				totalCount: 10,
				isClassify: true,
			}),
		).toBeNull();

		expect(
			estimateObjectiveIeltsBand({
				skill: "reading",
				correctCount: 11,
				totalCount: 13,
				classType: "communication",
			}),
		).toBeNull();
	});

	test("formatObjectiveIeltsBandValue và formatObjectiveScoreWithBand định dạng chuẩn", () => {
		const exact75 = estimateObjectiveIeltsBand({
			skill: "reading",
			correctCount: 34,
			totalCount: 40,
		});
		const exact70 = estimateObjectiveIeltsBand({
			skill: "reading",
			correctCount: 30,
			totalCount: 40,
		});
		const exactBelowFour = estimateObjectiveIeltsBand({
			skill: "listening",
			correctCount: 5,
			totalCount: 40,
		});
		const partial75 = estimateObjectiveIeltsBand({
			skill: "reading",
			correctCount: 11,
			totalCount: 13,
		});
		const partialBelowFour = estimateObjectiveIeltsBand({
			skill: "reading",
			correctCount: 2,
			totalCount: 13,
		});

		expect(exact75 && formatObjectiveIeltsBandValue(exact75)).toBe("7.5");
		expect(exact70 && formatObjectiveIeltsBandValue(exact70)).toBe("7.0");
		expect(
			exactBelowFour && formatObjectiveIeltsBandValue(exactBelowFour),
		).toBe("< 4.0");

		expect(formatObjectiveScoreWithBand(34, 40, exact75)).toBe(
			"34/40 · Band 7.5",
		);
		expect(formatObjectiveScoreWithBand(5, 40, exactBelowFour)).toBe(
			"5/40 · Band < 4.0",
		);
		expect(formatObjectiveScoreWithBand(11, 13, partial75)).toBe(
			"11/13 · ~Band 7.5",
		);
		expect(formatObjectiveScoreWithBand(2, 13, partialBelowFour)).toBe(
			"2/13 · ~Band < 4.0",
		);
		expect(formatObjectiveScoreWithBand(0, 13, null)).toBe("0/13");
	});
});
