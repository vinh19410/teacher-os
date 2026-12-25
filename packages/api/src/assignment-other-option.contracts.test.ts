import { describe, expect, test } from "vitest";
import {
	ASSIGNMENT_OTHER_LABEL,
	ASSIGNMENT_OTHER_TYPE,
	ASSIGNMENT_PART_TYPES,
	ASSIGNMENT_SKILLS,
	ASSIGNMENT_STANDARD_PART_TYPES,
	ASSIGNMENT_TEST_PRESETS,
	type AssignmentSkill,
	answerKindByType,
	assignmentPromptCreateSchema,
	assignmentWritingSectionSchema,
	isOtherPart,
	libraryExerciseAllowedTypes,
	libraryExerciseCreateSchema,
	otherPartOf,
	quizTypeDisplay,
	WRITING_MIN_WORDS,
	writingPartLabel,
} from "./contracts";
import { practiceTypeLabel } from "./lib/practice-type-catalog";
import { librarySkillTypes } from "./library-contracts";
import {
	canonicalizeQuestionStatType,
	questionStatTypeLabel,
} from "./question-type-stats-contracts";

function readyPrompt(skill: AssignmentSkill, part: string, type: string) {
	const auto = skill !== "writing" && skill !== "speaking";
	return {
		skill,
		part,
		type,
		title: "Bài tập dạng khác",
		band: "6.5",
		source: "",
		prompt: auto ? "" : "<p>Write an email to your landlord.</p>",
		passage: skill === "reading" ? "<p>Short passage.</p>" : "",
		intro: "",
		transcript: "",
		cueTopic: "",
		cuePoints: "",
		audioName: "",
		...(skill === "listening"
			? { audioFileId: "11111111-1111-4111-8111-111111111111.mp3" }
			: {}),
		questions: auto
			? [{ stem: "Correct the mistake.", answer: "goes", alts: "" }]
			: [],
		note: "",
		status: "ready",
	};
}

describe("lựa chọn Khác khi tạo bài tập", () => {
	test.each(ASSIGNMENT_SKILLS)(
		"%s: phần Khác là phần cuối và mọi phần đều kết thúc bằng dạng Khác",
		(skill) => {
			const config = ASSIGNMENT_PART_TYPES[skill];
			expect(config.parts.at(-1)).toBe(otherPartOf(skill));
			for (const part of config.parts) {
				expect(config.types[part]?.at(-1)).toBe(ASSIGNMENT_OTHER_TYPE);
			}
			expect(otherPartOf(skill).length).toBeLessThanOrEqual(20);
		},
	);

	test("id phần là duy nhất trên toàn danh mục để suy ra được kỹ năng", () => {
		const ids = ASSIGNMENT_SKILLS.flatMap(
			(skill) => ASSIGNMENT_PART_TYPES[skill].parts,
		);
		expect(new Set(ids).size).toBe(ids.length);
	});

	test.each(ASSIGNMENT_SKILLS)(
		"%s: lưu sẵn sàng giao được với phần Khác và với dạng Khác trong phần chuẩn",
		(skill) => {
			const standardPart = ASSIGNMENT_STANDARD_PART_TYPES[skill].parts[0] ?? "";
			for (const part of [otherPartOf(skill), standardPart]) {
				const parsed = assignmentPromptCreateSchema.safeParse(
					readyPrompt(skill, part, ASSIGNMENT_OTHER_TYPE),
				);
				expect(parsed.error?.issues ?? []).toEqual([]);
			}
		},
	);

	test("phần Khác của Reading nhận mọi dạng câu hỏi Reading, kể cả trộn trong một đề", () => {
		const base = readyPrompt("reading", otherPartOf("reading"), "tfng");
		const parsed = assignmentPromptCreateSchema.safeParse({
			...base,
			questions: [
				{ stem: "Statement.", answer: "TRUE", alts: "" },
				{ stem: "Statement.", answer: "YES", alts: "", type: "ynng" },
				{ stem: "Fix it.", answer: "goes", alts: "", type: "other" },
			],
		});
		expect(parsed.error?.issues ?? []).toEqual([]);
	});

	test("từ chối phần Khác của kỹ năng khác", () => {
		const parsed = assignmentPromptCreateSchema.safeParse(
			readyPrompt("reading", otherPartOf("listening"), ASSIGNMENT_OTHER_TYPE),
		);
		expect(parsed.error?.issues.map((issue) => issue.message)).toContain(
			"invalid part",
		);
	});

	test("dạng Khác vẫn bắt buộc đủ đáp án và đoạn đọc khi sẵn sàng giao", () => {
		const base = readyPrompt("reading", "p1", ASSIGNMENT_OTHER_TYPE);
		const parsed = assignmentPromptCreateSchema.safeParse({
			...base,
			passage: "",
			questions: [{ stem: "Fix it.", answer: "", alts: "" }],
		});
		const messages = parsed.error?.issues.map((issue) => issue.message) ?? [];
		expect(messages).toContain("passage required");
		expect(messages).toContain("answer required when ready");
	});

	test("câu dạng Khác không được kèm lựa chọn vì màn làm bài không hiển thị", () => {
		const base = readyPrompt("grammar", "g1", ASSIGNMENT_OTHER_TYPE);
		const parsed = assignmentPromptCreateSchema.safeParse({
			...base,
			questions: [
				{ stem: "Pick one.", opts: ["a", "b"], answer: "A", alts: "" },
			],
		});
		expect(parsed.error?.issues[0]?.path).toEqual(["questions", 0, "opts"]);
	});

	test.each([
		["reading", "diagram"],
		["listening", "map"],
	] as const)(
		"phần Khác %s: câu lẻ dạng ảnh %s bị từ chối vì đề không có chỗ gắn ảnh",
		(skill, type) => {
			const base = readyPrompt(
				skill,
				otherPartOf(skill),
				ASSIGNMENT_OTHER_TYPE,
			);
			const parsed = assignmentPromptCreateSchema.safeParse({
				...base,
				optionBank: type === "map" ? ["Gate", "Library"] : [],
				questions: [{ stem: "Label 1", answer: "A", alts: "", type }],
			});
			expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
				"image-based questions require an image-based prompt type",
			]);
		},
	);

	test("phần Writing đi kèm nhận dạng bài và dạng đề Khác", () => {
		expect(
			assignmentWritingSectionSchema.safeParse({
				part: otherPartOf("writing"),
				type: ASSIGNMENT_OTHER_TYPE,
				prompt: "<p>Write a short email.</p>",
			}).success,
		).toBe(true);
	});

	test("dạng Khác chấm theo chữ tự do, hiển thị nhãn thay vì id", () => {
		expect(answerKindByType[ASSIGNMENT_OTHER_TYPE]).toBeUndefined();
		expect(quizTypeDisplay(ASSIGNMENT_OTHER_TYPE).label).toBe(
			ASSIGNMENT_OTHER_LABEL,
		);
		for (const skill of ["writing", "speaking"] as const) {
			expect(practiceTypeLabel(skill, ASSIGNMENT_OTHER_TYPE)).toBe(
				ASSIGNMENT_OTHER_LABEL,
			);
		}
		expect(canonicalizeQuestionStatType("reading", ASSIGNMENT_OTHER_TYPE)).toBe(
			"other",
		);
		expect(questionStatTypeLabel(ASSIGNMENT_OTHER_TYPE)).toBe("Dạng khác");
	});

	test("nhãn phần Writing phân biệt Task 1, Task 2 và Khác; Khác không có số từ tối thiểu", () => {
		expect(writingPartLabel("task1")).toBe("Task 1");
		expect(writingPartLabel("task2")).toBe("Task 2");
		expect(writingPartLabel(otherPartOf("writing"))).toBe("Khác");
		expect(WRITING_MIN_WORDS[otherPartOf("writing")]).toBeUndefined();
		expect(isOtherPart("writing_other")).toBe(true);
		expect(isOtherPart("task2")).toBe(false);
	});

	test("thư viện admin và khung full test giữ danh mục chuẩn", () => {
		for (const skill of [
			"reading",
			"listening",
			"grammar",
			"vocabulary",
		] as const) {
			expect(libraryExerciseAllowedTypes(skill)).not.toContain(
				ASSIGNMENT_OTHER_TYPE,
			);
		}
		expect(librarySkillTypes("reading")).not.toContain(ASSIGNMENT_OTHER_TYPE);
		expect(librarySkillTypes("listening")).not.toContain(ASSIGNMENT_OTHER_TYPE);
		const exercise = {
			skill: "reading",
			part: "p1",
			type: "tfng",
			title: "Bài thư viện",
			passage: "<p>Short passage.</p>",
			questions: [{ stem: "Statement.", answer: "TRUE" }],
			status: "ready",
		};
		expect(libraryExerciseCreateSchema.safeParse(exercise).success).toBe(true);
		expect(
			libraryExerciseCreateSchema.safeParse({
				...exercise,
				part: otherPartOf("reading"),
			}).success,
		).toBe(false);
		for (const preset of Object.values(ASSIGNMENT_TEST_PRESETS)) {
			expect(preset.slots.some((slot) => isOtherPart(slot.part))).toBe(false);
		}
	});
});
