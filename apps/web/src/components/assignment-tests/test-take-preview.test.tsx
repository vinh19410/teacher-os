// @vitest-environment jsdom

import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PreviewDraft } from "@/lib/assignment-preview-draft";
import { TestTakePreview, type TestTakePreviewPart } from "./test-take-preview";

afterEach(cleanup);

function draft(overrides: Partial<PreviewDraft> = {}): PreviewDraft {
	return {
		task: "p1",
		genre: "note",
		skill: "reading",
		part: "p1",
		type: "note",
		title: "Otters",
		band: "6.0",
		source: "",
		prompt: "",
		note: "SECRET note",
		status: "ready",
		items: [
			{
				stem: "They live near ____.",
				opts: null,
				answer: "SECRET water",
				alts: "SECRET alt",
			},
			{ stem: "They eat ____.", opts: null, answer: "SECRET fish", alts: "" },
		],
		...overrides,
	};
}

const PARTS: TestTakePreviewPart[] = [
	{ part: "p1", label: "Passage 1", draft: draft({ savedPromptId: "a" }) },
	{ part: "p2", label: "Passage 2", draft: null },
	{
		part: "p3",
		label: "Passage 3",
		draft: draft({ savedPromptId: "c", title: "Glass" }),
	},
];

function open(
	props: Partial<React.ComponentProps<typeof TestTakePreview>> = {},
) {
	const onClose = vi.fn();
	const element = (
		next: Partial<React.ComponentProps<typeof TestTakePreview>> = {},
	) => (
		<TestTakePreview
			parts={PARTS}
			classType={null}
			onClose={onClose}
			{...props}
			{...next}
		/>
	);
	const view = render(element());
	return {
		onClose,
		update: (next: typeof props) => view.rerender(element(next)),
	};
}

const tab = (name: RegExp | string) =>
	within(
		screen.getByRole("navigation", { name: "Các phần của bộ đề" }),
	).getByRole<HTMLButtonElement>("button", { name });
const title = () =>
	screen
		.getByTestId("student-preview-screen")
		.querySelector('[data-slot="quiz-take-layout"] h1')?.textContent;
const blank = (number: number) =>
	screen.getByLabelText<HTMLInputElement>(`Điền đáp án câu ${number}`);
const answer = (number: number, value: string) =>
	fireEvent.change(blank(number), { target: { value } });

describe("TestTakePreview", () => {
	it("mở phần đầu tiên có đề trên màn làm bài của học viên, không lộ đáp án", () => {
		open({
			parts: [{ part: "p0", label: "Passage 0", draft: null }, ...PARTS],
		});
		expect(title()).toBe("Otters");
		expect(tab("Passage 1").getAttribute("aria-current")).toBe("true");
		expect(screen.getByTestId("quiz-exit-button").textContent).toBe("Về bộ đề");
		expect(document.body.innerHTML).not.toContain("SECRET");
	});

	it("mở đúng phần đang soạn khi được chỉ định", () => {
		open({ initialPart: "p3" });
		expect(title()).toBe("Glass");
	});

	it("mỗi phần đánh số từ câu 1; phần chưa có đề không mở được", () => {
		open();
		expect(tab(/Passage 2.*chưa có đề/).disabled).toBe(true);
		fireEvent.click(tab("Passage 3"));
		expect(title()).toBe("Glass");
		expect(blank(1)).toBeTruthy();
		expect(screen.queryByLabelText("Điền đáp án câu 3")).toBeNull();
	});

	it("giữ bài làm và kết quả của từng phần khi chuyển qua lại", () => {
		open();
		answer(1, "river");
		fireEvent.click(tab("Passage 3"));
		expect(blank(1).value).toBe("");
		answer(1, "secret water");
		fireEvent.click(
			screen.getAllByRole("button", { name: "Nộp bài" })[0] as HTMLElement,
		);
		fireEvent.click(
			within(screen.getByRole("alertdialog")).getByRole("button", {
				name: "Nộp bài",
			}),
		);
		expect(screen.getByTestId("attempt-correct-count").textContent).toBe("1");
		fireEvent.click(tab("Passage 1"));
		expect(blank(1).value).toBe("river");
		fireEvent.click(tab("Passage 3"));
		expect(screen.getByTestId("attempt-correct-count").textContent).toBe("1");
	});

	it("hai phần nháp giống hệt nhau không dùng chung bài làm", () => {
		open({
			parts: [
				{ part: "p1", label: "Passage 1", draft: draft() },
				{ part: "p2", label: "Passage 2", draft: draft() },
			],
		});
		answer(1, "river");
		fireEvent.click(tab("Passage 2"));
		expect(blank(1).value).toBe("");
	});

	it("đổi phần thì đổi file nghe", () => {
		const listening = (overrides: Partial<PreviewDraft>) =>
			draft({ skill: "listening", part: "s1", ...overrides });
		open({
			parts: [
				{
					part: "s1",
					label: "Section 1",
					draft: listening({ savedPromptId: "saved", hasSavedAudio: true }),
				},
				{
					part: "s2",
					label: "Section 2",
					draft: listening({ audioFileId: "temp-file", audioName: "b.mp3" }),
				},
			],
		});
		const src = () => document.querySelector("audio")?.getAttribute("src");
		expect(src()).toContain("saved");
		fireEvent.click(tab("Section 2"));
		expect(src()).toContain("temp-file");
	});

	it("nút thoát hỏi lại khi một phần khác còn bài chưa nộp", () => {
		const { onClose } = open();
		answer(1, "river");
		fireEvent.click(tab("Passage 3"));
		fireEvent.click(screen.getByTestId("quiz-exit-button"));
		expect(screen.getByRole("alertdialog")).toBeTruthy();
		expect(onClose).not.toHaveBeenCalled();
	});

	it("Esc ở màn kết quả cũng hỏi lại khi phần khác còn làm dở", () => {
		const { onClose } = open();
		answer(1, "river");
		fireEvent.click(tab("Passage 3"));
		fireEvent.click(
			screen.getAllByRole("button", { name: "Nộp bài" })[0] as HTMLElement,
		);
		fireEvent.click(
			within(screen.getByRole("alertdialog")).getByRole("button", {
				name: "Nộp bài",
			}),
		);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.getByRole("alertdialog")).toBeTruthy();
		expect(onClose).not.toHaveBeenCalled();
	});

	it("đề đổi nội dung khi đang xem thì bỏ bài làm cũ và không hỏi lại khi thoát", () => {
		const { onClose, update } = open();
		answer(1, "river");
		update({
			parts: PARTS.map((entry) =>
				entry.part === "p1"
					? {
							...entry,
							draft: draft({ savedPromptId: "a", title: "Otters 2" }),
						}
					: entry,
			),
		});
		expect(title()).toBe("Otters 2");
		expect(blank(1).value).toBe("");
		fireEvent.click(screen.getByTestId("quiz-exit-button"));
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("chưa làm gì thì thoát ngay, kể cả bằng Esc", () => {
		const { onClose } = open();
		fireEvent.click(screen.getByTestId("quiz-exit-button"));
		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(2);
	});

	it("đề của phần đang xem bị xóa thì chuyển sang phần còn đề; hết đề thì đóng", () => {
		const { onClose, update } = open({ initialPart: "p3" });
		const gone = PARTS.map((entry) =>
			entry.part === "p3" ? { ...entry, draft: null } : entry,
		);
		update({ parts: gone });
		expect(title()).toBe("Otters");
		expect(tab(/Passage 3.*chưa có đề/).disabled).toBe(true);
		expect(onClose).not.toHaveBeenCalled();
		update({ parts: gone.map((entry) => ({ ...entry, draft: null })) });
		expect(onClose).toHaveBeenCalled();
	});
});
