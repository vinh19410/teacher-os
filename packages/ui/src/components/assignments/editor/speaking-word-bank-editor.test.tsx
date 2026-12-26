// @vitest-environment jsdom

import { ASSIGNMENT_WORD_BANK_MAX } from "@teacher-os/api/lib/speaking-word-bank";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpeakingWordBankEditor } from "./speaking-word-bank-editor";

afterEach(cleanup);

function ControlledEditor({
	initial = [] as string[],
	disabled = false,
	error,
	onSubmitForm = vi.fn(),
}: {
	initial?: string[];
	disabled?: boolean;
	error?: string;
	onSubmitForm?: () => void;
}) {
	const [chunks, setChunks] = useState(initial);
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				onSubmitForm();
			}}
		>
			<SpeakingWordBankEditor
				value={chunks}
				onChange={setChunks}
				disabled={disabled}
				error={error}
				id="word-bank-input"
			/>
		</form>
	);
}

describe("SpeakingWordBankEditor", () => {
	it("adds a single chunk on Enter without submitting the parent form", () => {
		const onSubmitForm = vi.fn();
		render(<ControlledEditor onSubmitForm={onSubmitForm} />);

		const input = screen.getByRole("textbox");
		fireEvent.change(input, { target: { value: "  live in + city/area  " } });
		fireEvent.keyDown(input, { key: "Enter" });

		expect(onSubmitForm).not.toHaveBeenCalled();
		expect(
			screen.getByTestId("speaking-word-bank-editor-list").textContent,
		).toContain("live in + city/area");
		expect(screen.getByText(`1/${ASSIGNMENT_WORD_BANK_MAX} cụm`)).toBeTruthy();
	});

	it("splits pasted 12-chunk Lesson 1 Homework 5.1 line into 12 chips", () => {
		render(<ControlledEditor />);
		const input = screen.getByRole("textbox");
		const pastedLine =
			"come from + city/country · live in + city/area · be born and raised in … · know sb for + time period · a close-knit family · share the same + noun with sb · be a huge fan of … · enjoy + N/V-ing · major in + field · dream of becoming a … · be known for … · a peaceful / vibrant atmosphere.";

		fireEvent.paste(input, {
			clipboardData: {
				getData: () => pastedLine,
			},
		});

		const list = screen.getByTestId("speaking-word-bank-editor-list");
		expect(list.querySelectorAll("li")).toHaveLength(12);
		expect(screen.getByText(`12/${ASSIGNMENT_WORD_BANK_MAX} cụm`)).toBeTruthy();
	});

	it("removes individual chips via accessible delete button and enforces max 40 cap", () => {
		const initial = Array.from(
			{ length: ASSIGNMENT_WORD_BANK_MAX },
			(_, idx) => `chunk-${idx + 1}`,
		);
		render(<ControlledEditor initial={initial} />);

		expect((screen.getByRole("textbox") as HTMLInputElement).disabled).toBe(
			true,
		);
		fireEvent.click(screen.getByRole("button", { name: "Xóa chunk chunk-1" }));

		const list = screen.getByTestId("speaking-word-bank-editor-list");
		expect(list.querySelectorAll("li")).toHaveLength(
			ASSIGNMENT_WORD_BANK_MAX - 1,
		);
		expect((screen.getByRole("textbox") as HTMLInputElement).disabled).toBe(
			false,
		);
	});

	it("locks input/buttons when disabled and renders role=alert error message", () => {
		render(
			<ControlledEditor
				initial={["be keen on …"]}
				disabled
				error="Word Bank không hợp lệ."
			/>,
		);
		expect((screen.getByRole("textbox") as HTMLInputElement).disabled).toBe(
			true,
		);
		expect(
			(
				screen.getByRole("button", {
					name: "Xóa chunk be keen on …",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
		expect(screen.getByRole("alert").textContent).toBe(
			"Word Bank không hợp lệ.",
		);
	});
});
