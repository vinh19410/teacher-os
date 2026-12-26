// @vitest-environment jsdom

import type { AssignmentQuestion } from "@teacher-os/api/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	normalizeShadowingQuestions,
	ShadowingQuestionsEditor,
} from "./shadowing-questions-editor";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function mount(node: ReactNode): HTMLDivElement {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	act(() => {
		root?.render(node);
	});
	return container;
}

function setInputValue(input: HTMLInputElement, value: string) {
	const setter = Object.getOwnPropertyDescriptor(
		HTMLInputElement.prototype,
		"value",
	)?.set;
	act(() => {
		setter?.call(input, value);
		input.dispatchEvent(new Event("input", { bubbles: true }));
		input.dispatchEvent(new Event("change", { bubbles: true }));
	});
}

afterEach(() => {
	act(() => {
		root?.unmount();
	});
	container?.remove();
	root = null;
	container = null;
});

describe("ShadowingQuestionsEditor", () => {
	const baseQuestions: AssignmentQuestion[] = [
		{
			stem: "Line one",
			translation: "Dòng một",
			opts: null,
			answer: "PASS",
			alts: "",
			type: "shadowing",
			pin: null,
		},
		{
			stem: "Line two",
			opts: null,
			answer: "PASS",
			alts: "",
			type: "shadowing",
			pin: null,
		},
	];

	it("chuẩn hoá PASS/shadowing và xoá key translation khi rỗng", () => {
		const normalized = normalizeShadowingQuestions([
			{
				stem: "Hello",
				translation: "   ",
				opts: ["A", "B"],
				answer: "A",
				alts: "alt",
				type: "mcq",
			},
		]);
		expect(normalized).toEqual([
			{
				stem: "Hello",
				opts: null,
				answer: "PASS",
				alts: "",
				type: "shadowing",
				pin: null,
			},
		]);
		expect("translation" in (normalized[0] ?? {})).toBe(false);
	});

	it("thêm, sửa stem/translation, di chuyển lên/xuống và xoá câu", () => {
		const onChange = vi.fn();
		const host = mount(
			<ShadowingQuestionsEditor
				questions={baseQuestions}
				onChange={onChange}
			/>,
		);

		const translationInput = host.querySelector(
			"#shadowing-translation-0",
		) as HTMLInputElement;
		setInputValue(translationInput, "   ");
		const afterClearTranslation = onChange.mock.calls[0]?.[0] as
			| AssignmentQuestion[]
			| undefined;
		expect("translation" in (afterClearTranslation?.[0] ?? {})).toBe(false);

		onChange.mockReset();
		const moveUp2 = host.querySelector(
			'button[aria-label="Di chuyển câu 2 lên"]',
		) as HTMLButtonElement;
		act(() => {
			moveUp2.click();
		});
		const reordered = onChange.mock.calls[0]?.[0] as
			| AssignmentQuestion[]
			| undefined;
		expect(reordered?.[0]?.stem).toBe("Line two");

		onChange.mockReset();
		const addBtn = Array.from(host.querySelectorAll("button")).find((b) =>
			b.textContent?.includes("Thêm câu shadowing"),
		);
		act(() => {
			addBtn?.click();
		});
		const added = onChange.mock.calls[0]?.[0] as AssignmentQuestion[];
		expect(added).toHaveLength(3);
		expect(added[2]).toEqual({
			stem: "",
			opts: null,
			answer: "PASS",
			alts: "",
			type: "shadowing",
			pin: null,
		});

		onChange.mockReset();
		const remove1 = host.querySelector(
			'button[aria-label="Xoá câu 1"]',
		) as HTMLButtonElement;
		act(() => {
			remove1.click();
		});
		const afterRemove = onChange.mock.calls[0]?.[0] as AssignmentQuestion[];
		expect(afterRemove).toHaveLength(1);
		expect(afterRemove[0]?.stem).toBe("Line two");
	});

	it("báo lỗi stem rỗng khi status=ready & showErrors=true, khoá nút xoá khi chỉ còn 1 câu", () => {
		const host = mount(
			<ShadowingQuestionsEditor
				questions={[
					{
						stem: "",
						opts: null,
						answer: "PASS",
						alts: "",
						type: "shadowing",
					},
				]}
				onChange={vi.fn()}
				showErrors
				status="ready"
			/>,
		);
		expect(host.textContent).toContain("Câu shadowing chưa có lời thoại.");
		const removeBtn = host.querySelector(
			'button[aria-label="Xoá câu 1"]',
		) as HTMLButtonElement;
		expect(removeBtn.disabled).toBe(true);
	});
});
