// @vitest-environment jsdom

import { OptionBankList } from "@teacher-os/ui/components/assignments/option-bank-list";
import { cleanup, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ClassifyPreviewBoard } from "./classify-preview-board";

afterEach(cleanup);

const BANK = ["/eɪ/\tplace", "/ɒ/\thot", "/ɪ/\tquick", "/ʌ/\tup"];
const QUESTIONS = [
	{ q: 0, number: 1, stem: "built", answer: "C", alts: "" },
	{ q: 1, number: 2, stem: "say", answer: "A", alts: "C" },
	{ q: 2, number: 3, stem: "long", answer: "B", alts: "" },
	{ q: 3, number: 4, stem: "under", answer: "D", alts: "" },
];

describe("ClassifyPreviewBoard", () => {
	it("renders shuffled Word Bank and uniform columns without leaking answers or raw \\t when showAnswers=false", () => {
		const { container, getByTestId } = render(
			<ClassifyPreviewBoard
				optionBank={BANK}
				questions={QUESTIONS}
				shuffleSeed="preview-seed-1"
			/>,
		);

		expect(container.textContent).not.toContain("\t");
		const bank = getByTestId("classify-word-bank");
		const chips = within(bank).getAllByTestId(/^classify-word-chip-/);
		expect(chips).toHaveLength(4);
		expect(
			chips.map((c) => Number(c.getAttribute("data-question"))),
		).not.toEqual([0, 1, 2, 3]);
		expect(bank.textContent).not.toContain("#1");

		// Column headers and examples clean, non-draggable
		expect(getByTestId("classify-col-header-A").textContent).toBe("/eɪ/");
		expect(getByTestId("classify-col-example-A").textContent).toContain(
			"place",
		);
		expect(
			getByTestId("classify-col-example-A").getAttribute("draggable"),
		).toBe("false");
		expect(getByTestId("classify-columns").className).toContain(
			"items-stretch",
		);
	});

	it("places words in answer columns with clean alt tags when showAnswers=true", () => {
		const { container, getByTestId, queryByTestId } = render(
			<ClassifyPreviewBoard
				optionBank={BANK}
				questions={[
					...QUESTIONS,
					{ q: 4, number: 5, stem: "unassigned", answer: "" },
				]}
				shuffleSeed="preview-seed-2"
				compact
				showAnswers
			/>,
		);

		expect(container.textContent).not.toContain("\t");
		expect(queryByTestId("classify-word-bank")).toBeNull();
		expect(getByTestId("classify-col-A").textContent).toContain("say");
		expect(getByTestId("classify-col-A").textContent).toContain("+ /ɪ/");
		expect(getByTestId("classify-col-C").textContent).toContain("built");
		expect(container.textContent).toContain("Từ chưa gán cột (1)");
		expect(container.textContent).toContain("unassigned");
	});

	it("renders XSS payloads as literal text nodes and handles empty optionBank safely", () => {
		const { container } = render(
			<ClassifyPreviewBoard
				optionBank={["<script>alert(1)</script>\t<img src=x>"]}
				questions={[{ q: 0, stem: "<b>word</b>", answer: "A" }]}
				shuffleSeed="xss"
			/>,
		);
		expect(container.querySelector("script")).toBeNull();
		expect(container.querySelector("img")).toBeNull();
		expect(container.textContent).toContain("<script>alert(1)</script>");
		expect(container.textContent).toContain("<b>word</b>");

		const emptyRender = render(
			<ClassifyPreviewBoard
				optionBank={[]}
				questions={[]}
				shuffleSeed="empty"
			/>,
		);
		expect(emptyRender.container.textContent).toContain(
			"Chưa có cột phân loại.",
		);
	});

	it("OptionBankList defensively strips \\t<example> via classifyColumnTitle", () => {
		const { container } = render(
			<OptionBankList bank={["/eɪ/\tplace", "/ɒ/\thot"]} kind="letter" />,
		);
		expect(container.textContent).toContain("/eɪ/");
		expect(container.textContent).toContain("/ɒ/");
		expect(container.textContent).not.toContain("\t");
		expect(container.textContent).not.toContain("place");
	});
});
