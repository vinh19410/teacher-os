// @vitest-environment jsdom

import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyItem, type QuestionItem } from "./assignment-presets";
import { ClassifyBoardEditor } from "./classify-board-editor";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function EditorHarness({
	initialBank = [] as string[],
	initialItems = [emptyItem("classify")] as QuestionItem[],
	showErrors = false,
	requireFilled = false,
	showExplanation = false,
	maxQuestions = 40,
	onBankChangeSpy,
	onItemsChangeSpy,
}: {
	initialBank?: string[];
	initialItems?: QuestionItem[];
	showErrors?: boolean;
	requireFilled?: boolean;
	showExplanation?: boolean;
	maxQuestions?: number;
	onBankChangeSpy?: (bank: string[]) => void;
	onItemsChangeSpy?: (items: QuestionItem[]) => void;
}) {
	const [bank, setBank] = useState<string[]>(initialBank);
	const [items, setItems] = useState<QuestionItem[]>(initialItems);
	return (
		<div>
			<ClassifyBoardEditor
				optionBank={bank}
				items={items}
				showErrors={showErrors}
				requireFilled={requireFilled}
				showExplanation={showExplanation}
				maxQuestions={maxQuestions}
				onBankChange={(next) => {
					onBankChangeSpy?.(next);
					setBank(next);
				}}
				onItemsChange={(next) => {
					onItemsChangeSpy?.(next);
					setItems(next);
				}}
			/>
			<pre data-testid="bank-out">{JSON.stringify(bank)}</pre>
			<pre data-testid="items-out">{JSON.stringify(items)}</pre>
		</div>
	);
}

describe("ClassifyBoardEditor", () => {
	it("shows 2 virtual columns without mutating empty optionBank, preserves spaces/example-before-title live-typing, and replaces initial empty item", () => {
		const onBankChangeSpy = vi.fn();
		const { getByLabelText, getByTestId, queryByText } = render(
			<EditorHarness onBankChangeSpy={onBankChangeSpy} />,
		);

		// Renders all 5 classify-editor-* testids
		expect(getByTestId("classify-editor")).toBeTruthy();
		expect(getByTestId("classify-editor-summary").textContent).toContain(
			"2/8 cột · 0/40 từ",
		);
		expect(getByTestId("classify-editor-add-col")).toBeTruthy();
		expect(getByTestId("classify-editor-col-A")).toBeTruthy();
		expect(getByTestId("classify-editor-col-B")).toBeTruthy();
		expect(getByTestId("classify-editor-add-word-A")).toBeTruthy();
		expect(getByTestId("classify-editor-add-word-B")).toBeTruthy();

		// Did NOT write optionBank on mount, and did NOT render pristine row in unassigned
		expect(onBankChangeSpy).not.toHaveBeenCalled();
		expect(queryByText(/Từ chưa gán cột/)).toBeNull();

		// Live-typing: trailing space preserved ("Past "), and typing example before title keeps "\tplace"
		const titleA = getByLabelText("Tên cột 1") as HTMLInputElement;
		fireEvent.change(titleA, { target: { value: "Past " } });
		expect(titleA.value).toBe("Past ");
		fireEvent.change(titleA, { target: { value: "Past Simple" } });
		expect(JSON.parse(getByTestId("bank-out").textContent ?? "[]")).toEqual([
			"Past Simple",
			"",
		]);

		const exB = getByLabelText("Ví dụ cột 2") as HTMLInputElement;
		fireEvent.change(exB, { target: { value: "place" } });
		expect(exB.value).toBe("place");
		expect(JSON.parse(getByTestId("bank-out").textContent ?? "[]")).toEqual([
			"Past Simple",
			"\tplace",
		]);
		expect(getByTestId("classify-editor-col-B").textContent).toContain(
			"Nhập tên cho cột trước khi thêm ví dụ mẫu.",
		);

		// Quick add via Enter replaces the initial pristine emptyItem("classify")
		const addA = getByTestId("classify-editor-add-word-A") as HTMLInputElement;
		addA.focus();
		fireEvent.change(addA, { target: { value: "went" } });
		fireEvent.keyDown(addA, { key: "Enter" });

		const savedItems = JSON.parse(
			getByTestId("items-out").textContent ?? "[]",
		) as QuestionItem[];
		expect(savedItems).toHaveLength(1);
		expect(savedItems[0]).toMatchObject({ stem: "went", answer: "A" });
		expect(addA.value).toBe("");
		expect(document.activeElement).toBe(addA);
	});

	it("supports Smart Multi-Paste (·, ,, ;, newline), respects maxQuestions cap, and surfaces duplicate/example soft warnings", () => {
		const { getByTestId, container } = render(
			<EditorHarness
				initialBank={["/eɪ/\tplace", "/ɒ/\thot"]}
				initialItems={[{ stem: "place", answer: "A", alts: "", opts: null }]}
				maxQuestions={4}
			/>,
		);

		// Duplicate / example soft warning on "place"
		expect(container.textContent).toContain("trùng với Ví dụ mẫu của cột /eɪ/");
		expect(container.querySelector(".bg-warn-soft")).toBeTruthy();

		const addA = getByTestId("classify-editor-add-word-A");
		fireEvent.paste(addA, {
			clipboardData: {
				getData: () => "say · space · strange · place",
			},
		});

		const savedItems = JSON.parse(
			getByTestId("items-out").textContent ?? "[]",
		) as QuestionItem[];
		// Started with 1, maxQuestions=4 => only 3 more pasted words accepted ("say", "space", "strange")
		expect(savedItems).toHaveLength(4);
		expect(savedItems.map((i) => i.stem)).toEqual([
			"place",
			"say",
			"space",
			"strange",
		]);
		expect(getByTestId("classify-editor-summary").textContent).toContain(
			"Đã dừng ở giới hạn tối đa 4 từ (bỏ qua 1 từ).",
		);
	});

	it("supports swapping columns (<-/->) and deleting populated columns safely (moving to unassigned + shifting answer/alts) or destructively", () => {
		const { getByLabelText, getByTestId, queryByText } = render(
			<EditorHarness
				initialBank={["/eɪ/\tplace", "/ɒ/\thot", "/ɪ/\tquick"]}
				initialItems={[
					{ stem: "say", answer: "A", alts: "B / C", opts: null },
					{ stem: "long", answer: "B", alts: "", opts: null },
					{ stem: "built", answer: "C", alts: "B", opts: null },
				]}
			/>,
		);

		// Swap Col A -> right (A <-> B)
		fireEvent.click(getByLabelText("Di chuyển cột A sang phải"));
		expect(JSON.parse(getByTestId("bank-out").textContent ?? "[]")).toEqual([
			"/ɒ/\thot",
			"/eɪ/\tplace",
			"/ɪ/\tquick",
		]);
		let items = JSON.parse(
			getByTestId("items-out").textContent ?? "[]",
		) as QuestionItem[];
		expect(items[0]).toMatchObject({ stem: "say", answer: "B", alts: "A / C" });
		expect(items[1]).toMatchObject({ stem: "long", answer: "A", alts: "" });
		expect(items[2]).toMatchObject({ stem: "built", answer: "C", alts: "A" });

		// Delete Col B (/eɪ/, has "say") -> inline confirm -> safe default keeps "say" in unassigned (answer="") & shifts C -> B
		const colB = getByTestId("classify-editor-col-B");
		fireEvent.click(within(colB).getByLabelText("Xóa cột /eɪ/"));
		expect(colB.textContent).toContain("Cột B đang có 1 từ");
		fireEvent.click(
			within(colB).getByRole("button", { name: "Xóa cột, giữ lại từ" }),
		);

		expect(JSON.parse(getByTestId("bank-out").textContent ?? "[]")).toEqual([
			"/ɒ/\thot",
			"/ɪ/\tquick",
		]);
		items = JSON.parse(
			getByTestId("items-out").textContent ?? "[]",
		) as QuestionItem[];
		expect(items[0]).toMatchObject({ stem: "say", answer: "", alts: "A / B" });
		expect(items[2]).toMatchObject({ stem: "built", answer: "B", alts: "A" });
		expect(queryByText("Từ chưa gán cột (1)")).toBeTruthy();

		// Re-assign "say" back to Col A using unassigned select, then add column C and test destructive delete
		const assignSelect = getByLabelText("Chọn cột cho từ say");
		fireEvent.change(assignSelect, { target: { value: "A" } });
		expect(queryByText(/Từ chưa gán cột/)).toBeNull();

		fireEvent.click(getByTestId("classify-editor-add-col"));
		const addC = getByTestId("classify-editor-add-word-C");
		fireEvent.change(addC, { target: { value: "temp" } });
		fireEvent.keyDown(addC, { key: "Enter" });
		const colC = getByTestId("classify-editor-col-C");
		fireEvent.click(within(colC).getByLabelText("Xóa cột C"));
		fireEvent.click(
			within(colC).getByRole("button", { name: "Xóa luôn 1 từ" }),
		);
		items = JSON.parse(
			getByTestId("items-out").textContent ?? "[]",
		) as QuestionItem[];
		expect(items.some((i) => i.stem === "temp")).toBe(false);
	});

	it("opens word detail drawer to move columns, toggle alts checkboxes, edit explanation, and caps columns at 8", () => {
		const eightCols = ["A", "B", "C", "D", "E", "F", "G", "H"];
		const { getByLabelText, getByTestId } = render(
			<EditorHarness
				initialBank={eightCols}
				initialItems={[{ stem: "either", answer: "A", alts: "", opts: null }]}
				showExplanation
			/>,
		);

		const addColBtn = getByTestId(
			"classify-editor-add-col",
		) as HTMLButtonElement;
		expect(addColBtn.disabled).toBe(true);
		expect(getByTestId("classify-editor-summary").textContent).toContain(
			"8/8 cột",
		);
		expect(getByTestId("classify-editor-summary").textContent).toContain(
			"Tối đa 8 cột",
		);

		// Open drawer on "either"
		fireEvent.click(getByLabelText("Tùy chọn từ either"));
		fireEvent.click(getByLabelText("Chấp nhận thêm cột B cho từ either"));
		fireEvent.click(getByLabelText("Chấp nhận thêm cột C cho từ either"));
		let items = JSON.parse(
			getByTestId("items-out").textContent ?? "[]",
		) as QuestionItem[];
		expect(items[0]?.alts).toBe("B / C");

		// Change primary column to B -> B automatically stripped from alts!
		fireEvent.change(getByLabelText("Chuyển cột cho từ either"), {
			target: { value: "B" },
		});
		items = JSON.parse(
			getByTestId("items-out").textContent ?? "[]",
		) as QuestionItem[];
		expect(items[0]).toMatchObject({ answer: "B", alts: "C" });
		expect(getByTestId("classify-editor").textContent).toContain(
			"Giải thích đáp án",
		);
	});

	it("strips the newly chosen column from alts when reassigning an unassigned word via quick Select", () => {
		const { getByLabelText, getByTestId, queryByText } = render(
			<EditorHarness
				initialBank={["/eɪ/\tplace", "/ɒ/\thot", "/ɪ/\tquick"]}
				initialItems={[{ stem: "say", answer: "A", alts: "C", opts: null }]}
			/>,
		);

		const colA = getByTestId("classify-editor-col-A");
		fireEvent.click(within(colA).getByLabelText("Xóa cột /eɪ/"));
		fireEvent.click(
			within(colA).getByRole("button", { name: "Xóa cột, giữ lại từ" }),
		);

		expect(queryByText("Từ chưa gán cột (1)")).toBeTruthy();
		let items = JSON.parse(
			getByTestId("items-out").textContent ?? "[]",
		) as QuestionItem[];
		expect(items[0]).toMatchObject({ stem: "say", answer: "", alts: "B" });

		fireEvent.change(getByLabelText("Chọn cột cho từ say"), {
			target: { value: "B" },
		});

		items = JSON.parse(
			getByTestId("items-out").textContent ?? "[]",
		) as QuestionItem[];
		expect(items[0]).toMatchObject({ stem: "say", answer: "B", alts: "" });
		expect(queryByText(/Từ chưa gán cột/)).toBeNull();
	});
});
