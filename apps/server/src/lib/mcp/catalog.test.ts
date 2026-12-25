import { ASSIGNMENT_SKILLS } from "@teacher-os/api/contracts";
import { describe, expect, test } from "vitest";
import { buildAssignmentCatalog } from "./catalog";

describe("buildAssignmentCatalog: lựa chọn Khác", () => {
	test.each(ASSIGNMENT_SKILLS)(
		"%s: phần và dạng Khác có nhãn, hướng dẫn khớp với loại nội dung kỹ năng nhận",
		(skill) => {
			const catalog = buildAssignmentCatalog(skill).skills[0];
			const part = catalog?.parts.at(-1);
			expect(part).toMatchObject({ part: `${skill}_other`, label: "Khác" });
			const type = part?.types.at(-1);
			expect(type).toMatchObject({ id: "other", label: "Khác" });
			expect(type?.instruction).toContain(
				catalog?.supportsQuestions
					? "do not send opts"
					: "do not send questions",
			);
		},
	);

	test("phần Khác ghi rõ dạng ảnh phải là dạng của cả đề; phần chuẩn không đổi", () => {
		const parts = buildAssignmentCatalog("reading").skills[0]?.parts ?? [];
		const diagramNotes = parts.flatMap((part) =>
			part.types
				.filter((type) => type.id === "diagram")
				.map((type) => [
					part.part,
					type.instruction.includes("only as the prompt type"),
				]),
		);
		expect(diagramNotes).toContainEqual(["reading_other", true]);
		expect(
			diagramNotes.filter(([part, noted]) => part !== "reading_other" && noted),
		).toEqual([]);
	});
});
