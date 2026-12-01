import { describe, expect, it } from "vitest";
import {
	studentOnboardingPayloadSchema,
	studentOnboardingStructureSchema,
} from "./contracts";
import {
	getOnboardingTargetConstraint,
	parseCefrLevel,
	parseIeltsBand,
	validateOnboardingConsistency,
} from "./onboarding-consistency";

describe("parseIeltsBand", () => {
	it("parses standard, comma-decimal, plus, and Vietnamese open-ended IELTS bands", () => {
		expect(parseIeltsBand("7")).toEqual({
			value: 7,
			isPlus: false,
			display: "7.0",
		});
		expect(parseIeltsBand("7.0")).toEqual({
			value: 7,
			isPlus: false,
			display: "7.0",
		});
		expect(parseIeltsBand("6,5")).toEqual({
			value: 6.5,
			isPlus: false,
			display: "6.5",
		});
		expect(parseIeltsBand("8.0+")).toEqual({
			value: 8,
			isPlus: true,
			display: "8.0+",
		});
		expect(parseIeltsBand("7 trở lên")).toEqual({
			value: 7,
			isPlus: true,
			display: "7.0+",
		});
		expect(parseIeltsBand("Band 5.5")).toEqual({
			value: 5.5,
			isPlus: false,
			display: "5.5",
		});
		expect(parseIeltsBand("6.5 IELTS")).toEqual({
			value: 6.5,
			isPlus: false,
			display: "6.5",
		});
		expect(parseIeltsBand("IELTS 7.0")).toEqual({
			value: 7,
			isPlus: false,
			display: "7.0",
		});
		expect(parseIeltsBand("IELTS Band 7.0")).toEqual({
			value: 7,
			isPlus: false,
			display: "7.0",
		});
	});

	it("rejects TOEIC, CEFR, out-of-range, non-half-step, and range strings", () => {
		expect(parseIeltsBand("800 TOEIC")).toBeNull();
		expect(parseIeltsBand("800")).toBeNull();
		expect(parseIeltsBand("B1")).toBeNull();
		expect(parseIeltsBand("B1 trở lên")).toBeNull();
		expect(parseIeltsBand("10.0")).toBeNull();
		expect(parseIeltsBand("9.5")).toBeNull();
		expect(parseIeltsBand("7.3")).toBeNull();
		expect(parseIeltsBand("6.0 - 6.5")).toBeNull();
		expect(parseIeltsBand("7.0 (2020)")).toBeNull();
		expect(parseIeltsBand("")).toBeNull();
		expect(parseIeltsBand(null)).toBeNull();
	});
});

describe("parseCefrLevel", () => {
	it("parses CEFR levels and distinguishes plus vs open-ended bounds", () => {
		expect(parseCefrLevel("Pre-A1")).toEqual({
			code: "Pre-A1",
			rank: 0,
			maxRank: 0,
			isPlus: false,
			isOpenEnded: false,
			display: "Pre-A1",
		});
		expect(parseCefrLevel("Pre A1")).toEqual({
			code: "Pre-A1",
			rank: 0,
			maxRank: 0,
			isPlus: false,
			isOpenEnded: false,
			display: "Pre-A1",
		});
		expect(parseCefrLevel("A1")).toMatchObject({
			code: "A1",
			rank: 1,
			maxRank: 1,
		});
		expect(parseCefrLevel("A2")).toMatchObject({
			code: "A2",
			rank: 2,
			maxRank: 2,
		});
		expect(parseCefrLevel("A2+")).toEqual({
			code: "A2",
			rank: 2,
			maxRank: 3,
			isPlus: true,
			isOpenEnded: false,
			display: "A2+",
		});
		expect(parseCefrLevel("B1")).toMatchObject({
			code: "B1",
			rank: 3,
			maxRank: 3,
		});
		expect(parseCefrLevel("B1 trở lên")).toEqual({
			code: "B1",
			rank: 3,
			maxRank: 6,
			isPlus: false,
			isOpenEnded: true,
			display: "B1 trở lên",
		});
		expect(parseCefrLevel("B2 CEFR")).toMatchObject({
			code: "B2",
			rank: 4,
			maxRank: 4,
		});
		expect(parseCefrLevel("CEFR B2")).toMatchObject({
			code: "B2",
			rank: 4,
			maxRank: 4,
		});
		expect(parseCefrLevel("B2+")).toEqual({
			code: "B2",
			rank: 4,
			maxRank: 5,
			isPlus: true,
			isOpenEnded: false,
			display: "B2+",
		});
		expect(parseCefrLevel("C1")).toMatchObject({
			code: "C1",
			rank: 5,
			maxRank: 5,
		});
		expect(parseCefrLevel("C2")).toMatchObject({
			code: "C2",
			rank: 6,
			maxRank: 6,
		});
	});

	it("fails open on compound placement strings and non-CEFR strings", () => {
		expect(parseCefrLevel("A2+ / B1 thấp")).toBeNull();
		expect(parseCefrLevel("7.0 IELTS")).toBeNull();
		expect(parseCefrLevel("7")).toBeNull();
		expect(parseCefrLevel("800 TOEIC")).toBeNull();
		expect(parseCefrLevel("")).toBeNull();
		expect(parseCefrLevel(null)).toBeNull();
	});
});

describe("validateOnboardingConsistency", () => {
	it("flags issue #898 reproduction (ielts + beginner + entryScore 7 + targetScore 5.0)", () => {
		const issues = validateOnboardingConsistency({
			examInterest: "ielts",
			currentLevel: "beginner",
			entryScore: "7",
			targetScore: "5.0",
		});

		expect(issues.map((i) => i.code)).toEqual([
			"LEVEL_ENTRY_SCORE_MISMATCH",
			"TARGET_BELOW_ENTRY_SCORE",
		]);
		expect(issues[0]?.field).toBe("entryScore");
		expect(issues[0]?.message).toContain("7.0");
		expect(issues[0]?.message).toContain("7.0 trở lên");
		expect(issues[1]?.field).toBe("targetScore");
		expect(issues[1]?.message).toContain("Band 7.0");
	});

	it("enforces all IELTS boundary pairs for Rules 1, 2, and 3", () => {
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "beginner",
				entryScore: "4.0",
				targetScore: "5.0",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "beginner",
				entryScore: "4.5",
			}).map((i) => i.code),
		).toEqual(["LEVEL_ENTRY_SCORE_MISMATCH"]);
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "basic",
				entryScore: "4.0",
				targetScore: "5.0",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "basic",
				entryScore: "4.5",
			}).map((i) => i.code),
		).toEqual(["LEVEL_ENTRY_SCORE_MISMATCH"]);
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "intermediate",
				entryScore: "5.5",
				targetScore: "5.0",
			}).map((i) => i.code),
		).toEqual(["TARGET_BELOW_ENTRY_SCORE"]);
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "intermediate",
				entryScore: "4.5",
				targetScore: "5.0",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "upper-intermediate",
				targetScore: "5.5",
			}).map((i) => i.code),
		).toEqual(["TARGET_BELOW_CURRENT_LEVEL"]);
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "upper-intermediate",
				targetScore: "6.0",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "advanced",
				targetScore: "6.5",
			}).map((i) => i.code),
		).toEqual(["TARGET_BELOW_CURRENT_LEVEL"]);
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "advanced",
				entryScore: "7.0",
				targetScore: "7.0",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "advanced",
				entryScore: "8.5",
				targetScore: "8.0+",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "advanced",
				entryScore: "9.0",
				targetScore: "8.0+",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "unsure",
				entryScore: "7.0",
				targetScore: "7.0",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "unsure",
				entryScore: "7.0",
				targetScore: "6.5",
			}).map((i) => i.code),
		).toEqual(["TARGET_BELOW_ENTRY_SCORE"]);
		// Cross-scale entryScore fails open
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "intermediate",
				entryScore: "B2",
				targetScore: "6.5",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "ielts",
				currentLevel: "beginner",
				entryScore: "800 TOEIC",
				targetScore: "5.0",
			}),
		).toEqual([]);
	});

	it("enforces all Communication CEFR boundary pairs including A2+ vs open-ended", () => {
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "beginner",
				entryScore: "Pre-A1",
				targetScore: "A2",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "beginner",
				entryScore: "A1",
				targetScore: "A2",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "beginner",
				entryScore: "A2",
			}).map((i) => i.code),
		).toEqual(["LEVEL_ENTRY_SCORE_MISMATCH"]);
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "basic",
				entryScore: "A2",
				targetScore: "A2",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "basic",
				entryScore: "B1",
			}).map((i) => i.code),
		).toEqual(["LEVEL_ENTRY_SCORE_MISMATCH"]);
		// A2+ overlaps basic (A1-A2) and intermediate (B1), NOT upper-intermediate/advanced
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "basic",
				entryScore: "A2+",
				targetScore: "B1",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "intermediate",
				entryScore: "A2+",
				targetScore: "B1",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "upper-intermediate",
				entryScore: "A2+",
			}).map((i) => i.code),
		).toEqual(["LEVEL_ENTRY_SCORE_MISMATCH"]);
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "advanced",
				entryScore: "A2+",
			}).map((i) => i.code),
		).toEqual(["LEVEL_ENTRY_SCORE_MISMATCH"]);
		// Open-ended "B1 trở lên"
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "basic",
				entryScore: "B1 trở lên",
			}).map((i) => i.code),
		).toEqual(["LEVEL_ENTRY_SCORE_MISMATCH"]);
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "upper-intermediate",
				entryScore: "B1 trở lên",
				targetScore: "B2",
			}),
		).toEqual([]);
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "intermediate",
				entryScore: "B1 trở lên",
				targetScore: "A2",
			}).map((i) => i.code),
		).toEqual(["TARGET_BELOW_ENTRY_SCORE", "TARGET_BELOW_CURRENT_LEVEL"]);
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "advanced",
				targetScore: "B2",
			}).map((i) => i.code),
		).toEqual(["TARGET_BELOW_CURRENT_LEVEL"]);
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "advanced",
				entryScore: "C2",
				targetScore: "C2",
			}),
		).toEqual([]);
		// Compound string fails open
		expect(
			validateOnboardingConsistency({
				examInterest: "communication",
				currentLevel: "beginner",
				entryScore: "A2+ / B1 thấp",
				targetScore: "A2",
			}),
		).toEqual([]);
	});
});

describe("getOnboardingTargetConstraint", () => {
	it("computes minimum allowed targets and hints for IELTS and Communication", () => {
		const c1 = getOnboardingTargetConstraint({
			examInterest: "ielts",
			currentLevel: "beginner",
			entryScore: "",
		});
		expect(c1.minTargetScore).toBeNull();
		expect(c1.hintMessage).toBeNull();
		expect(c1.isAllowed("5.0")).toBe(true);

		const c2 = getOnboardingTargetConstraint({
			examInterest: "ielts",
			currentLevel: "advanced",
			entryScore: "7",
		});
		expect(c2.minTargetScore).toBe("7.0");
		expect(c2.isAllowed("6.5")).toBe(false);
		expect(c2.isAllowed("7.0")).toBe(true);
		expect(c2.hintMessage).toContain("Band 7.0");

		const c3 = getOnboardingTargetConstraint({
			examInterest: "ielts",
			currentLevel: "advanced",
			entryScore: "8.5",
		});
		expect(c3.minTargetScore).toBe("8.0+");
		expect(c3.isAllowed("7.5")).toBe(false);
		expect(c3.isAllowed("8.0+")).toBe(true);
		expect(c3.hintMessage).toContain("Band 8.0+");

		const c4 = getOnboardingTargetConstraint({
			examInterest: "communication",
			currentLevel: "advanced",
			entryScore: "C2",
		});
		expect(c4.minTargetScore).toBe("C2");
		expect(c4.isAllowed("C1")).toBe(false);
		expect(c4.isAllowed("C2")).toBe(true);
		expect(c4.hintMessage).toContain("C2");

		const c5 = getOnboardingTargetConstraint({
			examInterest: "ielts",
			currentLevel: "advanced",
			entryScore: "",
		});
		expect(c5.reason).toBe("currentLevel");
		expect(c5.minTargetScore).toBe("7.0");
		expect(c5.isAllowed("6.5")).toBe(false);
		expect(c5.isAllowed("7.0")).toBe(true);
		expect(c5.hintMessage).toContain("7.0 trở lên");

		const c6 = getOnboardingTargetConstraint({
			examInterest: "communication",
			currentLevel: "advanced",
			entryScore: "",
		});
		expect(c6.reason).toBe("currentLevel");
		expect(c6.minTargetScore).toBe("C1");
		expect(c6.isAllowed("B2")).toBe(false);
		expect(c6.isAllowed("C1")).toBe(true);
		expect(c6.hintMessage).toContain("C1 trở lên");
	});
});

describe("onboarding schemas", () => {
	it("keeps structural vs consistency validation distinct", () => {
		const contradictory = {
			examInterest: "ielts",
			currentLevel: "beginner",
			targetScore: "5.0",
			learningGoals: ["study-abroad"],
			dailyStudyHours: "1-2",
			entryScore: "7",
		};
		expect(
			studentOnboardingStructureSchema.safeParse(contradictory).success,
		).toBe(true);
		expect(
			studentOnboardingPayloadSchema.safeParse(contradictory).success,
		).toBe(false);

		const invalidStructure = {
			...contradictory,
			targetScore: "999",
		};
		expect(
			studentOnboardingStructureSchema.safeParse(invalidStructure).success,
		).toBe(false);
		expect(
			studentOnboardingPayloadSchema.safeParse(invalidStructure).success,
		).toBe(false);
	});
});
