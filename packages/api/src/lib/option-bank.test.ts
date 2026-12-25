import { describe, expect, it } from "vitest";
import { isCompleteOptionBank, parseStrictOptionBank } from "./option-bank";

const complete = (
	type: string,
	answers: string[],
	optionBank: string[],
	skill = "reading",
) =>
	isCompleteOptionBank({
		skill,
		type,
		questions: answers.map((answer) => ({ answer })),
		optionBank,
	});

describe("isCompleteOptionBank", () => {
	it("chấp nhận bank phủ hết đáp án", () => {
		expect(complete("headings", ["iii", "i"], ["A", "B", "C"])).toBe(true);
	});

	it.each([
		["dạng không cần bank", "tfng", ["TRUE"], ["A", "B"]],
		["bank rỗng", "headings", ["i"], []],
		["đáp án vượt bank", "headings", ["iv"], ["A", "B", "C"]],
		["ít lựa chọn hơn số câu", "features", ["A", "B", "A"], ["X", "Y"]],
		["quá 8 mục", "headings", ["i"], Array(9).fill("H")],
		["cột classify trùng tên", "classify", ["A"], ["Plant", "plant"]],
		["sentend trùng đáp án", "sentend", ["A", "A"], ["X", "Y"]],
	])("từ chối: %s", (_name, type, answers, bank) => {
		expect(complete(type, answers, bank)).toBe(false);
	});
});

describe("parseStrictOptionBank", () => {
	it("phân biệt bank rỗng với dữ liệu hỏng", () => {
		expect(parseStrictOptionBank("")).toEqual([]);
		expect(parseStrictOptionBank("[]")).toEqual([]);
		for (const raw of ["null", "{", '["A"," "]', "[1]"]) {
			expect(parseStrictOptionBank(raw)).toBeNull();
		}
	});
});
