// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShadowingLessonWorkspace } from "./shadowing-lesson-workspace";

const SENTENCES = [{ stem: "One two." }, { stem: "Three four." }];
const speak = vi.fn();
const played: string[] = [];

const key = (name: string, over: KeyboardEventInit = {}) =>
	fireEvent.keyDown(document.body, { key: name, ...over });
const position = () =>
	screen.getByTestId("shadowing-sentence-pos").textContent ?? "";
const open = () =>
	fireEvent.click(screen.getByRole("button", { name: "Phím tắt" }));
const dialog = () => screen.getByRole("dialog", { name: "Phím tắt" });
const close = () =>
	fireEvent.click(within(dialog()).getByRole("button", { name: "Đóng" }));
const startChange = (label: string) =>
	fireEvent.click(
		within(dialog()).getByRole("button", { name: `Đổi phím «${label}»` }),
	);

function renderLesson() {
	return render(
		<ShadowingLessonWorkspace
			mode="take"
			title="Bài"
			sentences={SENTENCES}
			progressByIndex={{}}
			onCommitProgress={vi.fn()}
			onResetProgress={vi.fn()}
		/>,
	);
}

beforeEach(() => {
	window.localStorage.clear();
	speak.mockClear();
	played.length = 0;
	vi.stubGlobal("speechSynthesis", {
		speak,
		cancel: vi.fn(),
		getVoices: () => [],
	});
	vi.stubGlobal(
		"SpeechSynthesisUtterance",
		class {
			constructor(readonly text: string) {}
		},
	);
	vi.stubGlobal("navigator", {
		...navigator,
		mediaDevices: {
			getUserMedia: async () => ({ getTracks: () => [{ stop: vi.fn() }] }),
		},
	});
	vi.stubGlobal(
		"MediaRecorder",
		class {
			state = "inactive";
			mimeType = "";
			ondataavailable: ((event: { data: Blob }) => void) | null = null;
			onstop: (() => void) | null = null;
			start() {
				this.state = "recording";
			}
			stop() {
				this.state = "inactive";
				this.ondataavailable?.({ data: new Blob(["abc"]) });
				this.onstop?.();
			}
		},
	);
	vi.stubGlobal(
		"Audio",
		class {
			src = "";
			currentTime = 0;
			pause() {}
			removeAttribute() {}
			async play() {
				played.push(this.src);
			}
		},
	);
	let recordings = 0;
	URL.createObjectURL = () => `blob:${++recordings}`;
	URL.revokeObjectURL = () => undefined;
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("shadowing shortcuts", () => {
	it("takes a whole lesson through listening, recording, playing back and moving on", async () => {
		renderLesson();
		for (const [index, sentence] of SENTENCES.entries()) {
			expect(position()).toContain(`Câu 0${index + 1}`);
			key(" ");
			expect(speak.mock.calls.at(-1)?.[0].text).toBe(sentence.stem);
			await act(async () => void key("r"));
			expect(screen.getByRole("button", { name: "Dừng ghi âm" })).toBeTruthy();
			await act(async () => void key("r"));
			key("l");
			expect(played.at(-1)).toBe(`blob:${index + 1}`);
			key("ArrowRight");
		}
		expect(played).toHaveLength(2);
	});

	it("starts the sentence over while it is still being read, where Space would stop it", () => {
		renderLesson();
		key(" ");
		key("p");
		expect(speak).toHaveBeenCalledTimes(2);
		expect(screen.getByRole("button", { name: "Dừng nghe" })).toBeTruthy();
		key(" ");
		expect(speak).toHaveBeenCalledTimes(2);
		expect(screen.getByRole("button", { name: "Nghe mẫu" })).toBeTruthy();
	});

	it("says so when there is no recording to play yet", () => {
		renderLesson();
		key("l");
		expect(screen.getByText("Bạn chưa ghi âm câu này.")).toBeTruthy();
	});

	it.each([
		["Ctrl+R", "r", { ctrlKey: true }],
		["Cmd+R", "r", { metaKey: true }],
		["Tab", "Tab", {}],
		["a letter still being composed", "r", { isComposing: true }],
	])("leaves %s to the browser", (_name, name, over) => {
		renderLesson();
		// `fireEvent` trả `false` khi có ai gọi preventDefault.
		expect(key(name, over)).toBe(true);
		expect(screen.getByRole("button", { name: "Bắt đầu ghi âm" })).toBeTruthy();
	});

	it("runs nothing while the learner types the sentence or stands on a button", () => {
		renderLesson();
		fireEvent.click(screen.getByRole("button", { name: /Gõ câu để/ }));
		const input = screen.getByLabelText(/Gõ lại câu/);
		const button = screen.getByRole("button", { name: "Câu sau" });
		for (const target of [input, button]) {
			for (const name of [" ", "p", "r", "l", "ArrowLeft", "ArrowRight"]) {
				expect(fireEvent.keyDown(target, { key: name })).toBe(true);
			}
		}
		expect(speak).not.toHaveBeenCalled();
		expect(position()).toContain("Câu 01");
	});

	it("does not start and stop a recording over and over while the key is held", async () => {
		renderLesson();
		await act(async () => void key("r"));
		key("r", { repeat: true });
		expect(screen.getByRole("button", { name: "Dừng ghi âm" })).toBeTruthy();
	});
});

describe("shortcut table", () => {
	it("lists every action and stops the sound when it opens", () => {
		renderLesson();
		key(" ");
		open();
		expect(screen.getByRole("button", { name: "Nghe mẫu" })).toBeTruthy();
		expect(
			within(dialog())
				.getAllByRole("listitem")
				.map((row) => row.textContent),
		).toEqual([
			"Nghe mẫu / dừngSpaceĐổi",
			"Phát lại câu từ đầuPĐổi",
			"Ghi âm / dừng ghiRĐổi",
			"Nghe lại bản ghi của bạnLĐổi",
			"Câu trước←Đổi",
			"Câu sau→Đổi",
		]);
		speak.mockClear();
		key("p");
		expect(speak).not.toHaveBeenCalled();
	});

	it("uses a new key at once and after a reload, and frees the old one", () => {
		renderLesson();
		open();
		startChange("Câu sau");
		key("N");
		close();
		expect(document.activeElement?.getAttribute("role")).toBe("group");
		key("ArrowRight");
		expect(position()).toContain("Câu 01");
		key("n");
		expect(position()).toContain("Câu 02");

		cleanup();
		renderLesson();
		key("n");
		expect(position()).toContain("Câu 02");
	});

	it("refuses a key that is taken or belongs to the browser, and keeps waiting", () => {
		renderLesson();
		open();
		startChange("Câu sau");
		key("r");
		const status = within(dialog()).getByRole("status");
		expect(status.textContent).toContain("«Ghi âm / dừng ghi»");
		key("F5");
		expect(status.textContent).toContain("không dùng được");
		expect(key("r", { ctrlKey: true })).toBe(true);
		key("k");
		expect(status.textContent).toContain("sang phím K");
	});

	it("keeps a key that another tab has just changed", () => {
		renderLesson();
		const stored = "teacher-os:shadowing-settings";
		window.localStorage.setItem(
			stored,
			JSON.stringify({
				keys: {
					play: " ",
					replay: "p",
					record: "g",
					playRecording: "l",
					previous: "ArrowLeft",
					next: "ArrowRight",
				},
			}),
		);
		act(() => {
			window.dispatchEvent(new StorageEvent("storage", { key: stored }));
		});
		open();
		startChange("Câu sau");
		key("n");
		const { keys } = JSON.parse(window.localStorage.getItem(stored) ?? "{}");
		expect(keys).toMatchObject({ record: "g", next: "n" });
	});

	it("does not press «Đổi» again when Space is released", () => {
		renderLesson();
		open();
		startChange("Nghe mẫu / dừng");
		key(" ");
		expect(fireEvent.keyUp(document.body, { key: " " })).toBe(false);
		expect(fireEvent.keyUp(document.body, { key: " " })).toBe(true);
	});

	it("restores the defaults", () => {
		renderLesson();
		open();
		startChange("Ghi âm / dừng ghi");
		key("g");
		fireEvent.click(screen.getByRole("button", { name: "Khôi phục mặc định" }));
		expect(within(dialog()).getByText("R")).toBeTruthy();
		expect(within(dialog()).queryByText("G")).toBeNull();
	});

	it("keeps Esc and Tab inside itself when the lesson sits in a modal", () => {
		const outer = vi.fn();
		document.addEventListener("keydown", outer);
		render(
			<div role="dialog" aria-modal="true" aria-label="Làm thử">
				<ShadowingLessonWorkspace
					mode="take"
					title="Bài"
					sentences={SENTENCES}
					progressByIndex={{}}
					onCommitProgress={vi.fn()}
					onResetProgress={vi.fn()}
				/>
			</div>,
		);
		open();
		expect(
			screen.getByRole("dialog", { name: "Làm thử" }).contains(dialog()),
		).toBe(true);
		const closeButton = within(dialog()).getByRole("button", { name: "Đóng" });
		expect(document.activeElement).toBe(closeButton);
		fireEvent.keyDown(closeButton, { key: "Tab" });
		expect(document.activeElement).toBe(
			within(dialog()).getAllByRole("button")[0],
		);
		startChange("Câu sau");
		key("Escape");
		expect(dialog()).toBeTruthy();
		key("Escape");
		expect(screen.queryByRole("dialog", { name: "Phím tắt" })).toBeNull();
		document.removeEventListener("keydown", outer);
		expect(outer).not.toHaveBeenCalled();
	});
});
