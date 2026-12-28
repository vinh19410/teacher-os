import { describe, expect, it } from "vitest";
import { resolveAttemptDetailGroups } from "./attempt-detail-groups";

const liveGroups = [
	{
		id: "part-1",
		type: "headings",
		instruction: "",
		startIndex: 0,
		count: 2,
		optionBank: ["Live H1", "Live H2"],
	},
	{
		id: "part-2",
		type: "features",
		instruction: "",
		startIndex: 2,
		count: 2,
		optionBank: ["Live F1", "Live F2"],
	},
];

describe("resolveAttemptDetailGroups (#1350)", () => {
	it("prefers attempt.groups when present", () => {
		const frozenGroups = [
			{
				id: "part-1",
				type: "tfng",
				instruction: "",
				startIndex: 0,
				count: 1,
				optionBank: [],
			},
			{
				id: "part-2",
				type: "headings",
				instruction: "",
				startIndex: 1,
				count: 1,
				optionBank: ["Frozen H1", "Frozen H2"],
			},
		];
		expect(
			resolveAttemptDetailGroups(
				{ optionBank: [], groups: frozenGroups },
				liveGroups,
			),
		).toEqual(frozenGroups);
	});

	it("does NOT fall back to live quizGroups when attempt.optionBank is explicitly frozen without attempt.groups", () => {
		expect(
			resolveAttemptDetailGroups(
				{ optionBank: ["Frozen H1", "Frozen H2"], groups: undefined },
				liveGroups,
			),
		).toBeUndefined();
	});

	it("falls back to quizGroups when neither attempt.optionBank nor attempt.groups is present", () => {
		expect(
			resolveAttemptDetailGroups(
				{ optionBank: undefined, groups: undefined },
				liveGroups,
			),
		).toEqual(liveGroups);
	});
});
