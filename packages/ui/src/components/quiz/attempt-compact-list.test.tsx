// @vitest-environment jsdom

import type { QuizAttemptItem } from "@teacher-os/api/contracts";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AttemptCompactList } from "./attempt-compact-list";

afterEach(cleanup);

describe("AttemptCompactList", () => {
	it("renders classify rows with stem, clean IPA column names using font-sans (not font-mono), and 'Chưa xếp' for skipped items", () => {
		const items: QuizAttemptItem[] = [
			{ verdict: "correct", key: "/ɪ/", answer: "/ɪ/", stem: "built" },
			{ verdict: "wrong", key: "/ʌ/", answer: "/ɒ/", stem: "under" },
			{ verdict: "skipped", key: "/eɪ/ / /ɪ/", answer: null, stem: "either" },
		];

		const { container, getAllByRole } = render(
			<AttemptCompactList items={items} />,
		);
		const rows = getAllByRole("listitem");
		expect(rows).toHaveLength(3);

		expect(rows[0]?.textContent).toContain("1");
		expect(rows[0]?.textContent).toContain("built");
		expect(rows[0]?.textContent).toContain("/ɪ/");
		expect(rows[0]?.textContent).toContain("Đáp án: /ɪ/");

		expect(rows[1]?.textContent).toContain("2");
		expect(rows[1]?.textContent).toContain("under");
		const wrongBadge = rows[1]?.querySelector('[data-verdict="wrong"]');
		expect(wrongBadge?.textContent).toBe("/ɒ/");
		expect(wrongBadge?.className).toContain("line-through");
		expect(wrongBadge?.className).toContain("font-sans");
		expect(wrongBadge?.className).not.toContain("font-mono");
		expect(rows[1]?.textContent).toContain("Đáp án: /ʌ/");

		expect(rows[2]?.textContent).toContain("3");
		expect(rows[2]?.textContent).toContain("either");
		expect(rows[2]?.textContent).toContain("Chưa xếp");
		expect(rows[2]?.textContent).toContain("Đáp án: /eɪ/ / /ɪ/");

		const answerSpan = rows[2]?.querySelector("span.text-verdict-correct");
		expect(answerSpan?.className).toContain("font-sans");
		expect(answerSpan?.className).not.toContain("font-mono");

		expect(container.textContent).not.toContain("\t");
	});

	it("renders XSS stem safely as text nodes", () => {
		const { container } = render(
			<AttemptCompactList
				items={[
					{
						verdict: "correct",
						key: "/eɪ/",
						answer: "/eɪ/",
						stem: "<script>alert(1)</script>",
					},
				]}
			/>,
		);
		expect(container.querySelector("script")).toBeNull();
		expect(container.textContent).toContain("<script>alert(1)</script>");
	});

	it("stacked: full question text above the student's answer and the key", () => {
		const longStem =
			"According to Victor and Olivia, academics thought that Polynesian migration from the east was impossible due to";
		const { getAllByRole } = render(
			<AttemptCompactList
				stemLayout="stacked"
				items={[
					{ verdict: "wrong", key: "vi", answer: "i", stem: longStem },
					{
						verdict: "skipped",
						key: "TRUE",
						answer: null,
						stem: "Paragraph C ____",
					},
				]}
			/>,
		);
		const rows = getAllByRole("listitem");
		expect(rows).toHaveLength(2);

		const stem = rows[0]?.querySelector(
			'[data-testid="attempt-item-question"]',
		);
		expect(stem?.textContent).toBe(longStem);
		expect(stem?.className).toContain("break-words");
		expect(stem?.className).not.toContain("truncate");
		const wrong = rows[0]?.querySelector('[data-verdict="wrong"]');
		expect(wrong?.textContent).toBe("i");
		expect(rows[0]?.textContent).toContain("Đáp án: vi");
		if (!stem || !wrong) throw new Error("missing stem or answer");
		expect(
			stem.compareDocumentPosition(wrong) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();

		expect(rows[1]?.textContent).toContain("Paragraph C ____");
		expect(
			rows[1]?.querySelector('[data-verdict="skipped"]')?.textContent,
		).toBe("—");
	});

	it("stacked: an item without question text falls back to the one-line row", () => {
		const { getByRole, queryByTestId } = render(
			<AttemptCompactList
				stemLayout="stacked"
				items={[{ verdict: "correct", key: "TRUE", answer: "TRUE" }]}
			/>,
		);
		expect(queryByTestId("attempt-item-question")).toBeNull();
		expect(getByRole("listitem").textContent).toContain("Đáp án: TRUE");
	});

	it("preserves legacy DOM 100% when item.stem is omitted", () => {
		const { getAllByRole } = render(
			<AttemptCompactList
				items={[
					{ verdict: "correct", key: "TRUE", answer: "TRUE" },
					{ verdict: "skipped", key: "FALSE", answer: null },
				]}
			/>,
		);
		const rows = getAllByRole("listitem");
		expect(rows[0]?.querySelector("span.truncate")?.textContent).toBe("TRUE");
		expect(rows[1]?.querySelector("span.truncate")?.textContent).toBe("—");
		const keySpan = Array.from(rows[0]?.querySelectorAll("span") ?? []).find(
			(el) => el.textContent?.startsWith("Đáp án:"),
		);
		expect(keySpan?.className).toContain("font-mono");
		expect(keySpan?.className).toContain("text-verdict-correct");
	});
});
