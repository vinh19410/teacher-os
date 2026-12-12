// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { VocabParaphrasePairsList } from "./vocab-paraphrase-pairs-list";

describe("VocabParaphrasePairsList (STORY-4.1c)", () => {
	afterEach(() => {
		cleanup();
	});

	it("returns null when paraphrasePairs is empty, null, or undefined", () => {
		const { container: c1 } = render(
			<VocabParaphrasePairsList paraphrasePairs={[]} />,
		);
		expect(c1.firstChild).toBeNull();

		const { container: c2 } = render(
			<VocabParaphrasePairsList paraphrasePairs={null} />,
		);
		expect(c2.firstChild).toBeNull();

		const { container: c3 } = render(<VocabParaphrasePairsList />);
		expect(c3.firstChild).toBeNull();
	});

	it("renders Paraphrase label, accessible aria-label, ⇄ arrow, and optional note badge", () => {
		render(
			<VocabParaphrasePairsList
				align="center"
				testId="custom-paraphrase-list"
				paraphrasePairs={[
					{
						source: "increase sharply",
						target: "surge",
						note: "Writing Task 1",
					},
					{
						source: "many people",
						target: "a large number of individuals",
					},
				]}
			/>,
		);

		const container = screen.getByTestId("custom-paraphrase-list");
		expect(container.textContent).toContain("Paraphrase:");
		expect(container.textContent).toContain("increase sharply");
		expect(container.textContent).toContain("⇄");
		expect(container.textContent).toContain("surge");
		expect(container.textContent).toContain("Writing Task 1");
		expect(
			screen.getByLabelText("increase sharply tương đương surge"),
		).toBeTruthy();
		expect(
			screen.getByLabelText(
				"many people tương đương a large number of individuals",
			),
		).toBeTruthy();
	});
});
