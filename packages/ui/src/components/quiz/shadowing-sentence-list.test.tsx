// @vitest-environment jsdom
import type { ShadowingSentenceProgress } from "@teacher-os/api/lib/shadowing";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShadowingSentenceList } from "./shadowing-sentence-list";

const COUNT = 20;
const makeSentences = () =>
	Array.from({ length: COUNT }, (_, i) => ({
		stem: `Sentence ${i + 1}.`,
		translation: `Câu ${i + 1}.`,
	}));

/** Khung giả: jsdom không dàn trang nên mọi vị trí lấy từ đây. */
const layout = {
	listTop: 0,
	listHeight: 300,
	scrollTop: 0,
	rowHeight: () =>
		(document.querySelector("li [lang='vi']") === null ? 50 : 100) +
		(document.querySelector("li [data-slot='sentence-ipa']") ? 30 : 0),
};
/** Trang và nút «Bản dịch»: nội dung phía trên nút cao thêm thì nút bị đẩy xuống. */
const page = { scrollTop: 0, pushed: 0 };
let frames: FrameRequestCallback[] = [];
const nextFrame = () => {
	const due = frames;
	frames = [];
	for (const run of due) run(0);
};
let scrolls: ScrollToOptions[] = [];
const scrollIntoView = vi.fn();

const contentHeight = () =>
	COUNT * layout.rowHeight() +
	Number.parseFloat(document.querySelector("ol")?.style.paddingBottom || "0");
/** Như trình duyệt: không cuộn quá đầu hay cuối nội dung. */
const clampScroll = (value: number) =>
	Math.min(Math.max(0, value), contentHeight() - layout.listHeight);

const rect = (top: number, height: number) =>
	({
		top,
		height,
		bottom: top + height,
		left: 0,
		right: 0,
		width: 0,
	}) as DOMRect;

/** Khoảng của câu so với mép trên danh sách. */
const rowSpan = (index: number) => {
	const top = index * layout.rowHeight() - layout.scrollTop;
	return { top, bottom: top + layout.rowHeight() };
};
const expectRowInList = (index: number) => {
	const { top, bottom } = rowSpan(index);
	expect(top).toBeGreaterThanOrEqual(0);
	expect(bottom).toBeLessThanOrEqual(layout.listHeight);
};

beforeEach(() => {
	Object.assign(layout, { listTop: 0, listHeight: 300, scrollTop: 0 });
	Object.assign(page, { scrollTop: 0, pushed: 0 });
	frames = [];
	scrolls = [];
	scrollIntoView.mockClear();
	vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) =>
		frames.push(run),
	);
	vi.stubGlobal("innerHeight", 800);
	const proto = HTMLElement.prototype;
	vi.spyOn(proto, "getBoundingClientRect").mockImplementation(function (
		this: HTMLElement,
	) {
		if (this.tagName === "OL") return rect(layout.listTop, layout.listHeight);
		if (this.tagName === "LI") {
			const index = Array.from(this.parentElement?.children ?? []).indexOf(
				this,
			);
			return rect(layout.listTop + rowSpan(index).top, layout.rowHeight());
		}
		return rect(500 + page.pushed - page.scrollTop, 0);
	});
	vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(function (
		this: Element,
	) {
		return this.tagName === "OL" ? layout.scrollTop : page.scrollTop;
	});
	vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation(function (
		this: Element,
		value,
	) {
		if (this.tagName === "OL") layout.scrollTop = clampScroll(value);
		else page.scrollTop = value;
	});
	Object.defineProperty(document, "scrollingElement", {
		configurable: true,
		value: document.documentElement,
	});
	vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(
		contentHeight,
	);
	vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(
		() => layout.listHeight,
	);
	Object.assign(Element.prototype, {
		scrollIntoView,
		scrollTo(options: ScrollToOptions) {
			scrolls.push(options);
			layout.scrollTop = clampScroll(options.top ?? 0);
		},
	});
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Reflect.deleteProperty(Element.prototype, "scrollTo");
	Reflect.deleteProperty(Element.prototype, "scrollIntoView");
	Reflect.deleteProperty(document, "scrollingElement");
	Reflect.deleteProperty(document, "elementFromPoint");
});

function List({
	activeIndex,
	progress = {},
	ipaLoaded = true,
}: {
	activeIndex: number;
	ipaLoaded?: boolean;
	progress?: Record<number, ShadowingSentenceProgress>;
}) {
	const [shown, setShown] = useState(true);
	const [ipaShown, setIpaShown] = useState(false);
	return (
		<ShadowingSentenceList
			sentences={makeSentences()}
			progressByIndex={progress}
			practicedCount={0}
			activeIndex={activeIndex}
			onSelect={() => undefined}
			translationShown={shown}
			onTranslationShownChange={setShown}
			ipaShown={ipaShown}
			onIpaShownChange={setIpaShown}
			ipaLines={
				ipaShown && ipaLoaded
					? makeSentences().map((_, index) => `ipa ${index + 1}`)
					: null
			}
		/>
	);
}

const list = () => document.querySelector("ol") as HTMLElement;
const toggle = () =>
	fireEvent.click(screen.getByRole("button", { name: "Bản dịch" }));

describe("ShadowingSentenceList", () => {
	it("keeps numbers, score badges and the current sentence mark", () => {
		const base = { attempts: 1, last: null };
		render(
			<List
				activeIndex={1}
				progress={
					{
						0: { ...base, status: "pass", best: 92 },
						1: { ...base, status: "pass", best: null },
						2: { ...base, status: "retry", best: null },
					} as unknown as Record<number, ShadowingSentenceProgress>
				}
			/>,
		);
		const rows = screen.getAllByRole("listitem").slice(0, 4);
		expect(rows.map((row) => row.textContent)).toEqual([
			"01Sentence 1.Câu 1.92%",
			"02Sentence 2.Câu 2.Đạt",
			"03Sentence 3.Câu 3.Luyện",
			"04Sentence 4.Câu 4.",
		]);
		expect(
			rows.map((row) =>
				row.querySelector("button")?.getAttribute("aria-current"),
			),
		).toEqual([null, "step", null, null]);
	});

	it("brings a hidden sentence near the top, smoothly, without moving the page", () => {
		const { rerender } = render(<List activeIndex={0} />);
		rerender(<List activeIndex={6} />);
		expect(scrolls.at(-1)?.behavior).toBe("smooth");
		expectRowInList(6);
		expect(rowSpan(6).top).toBeLessThan(layout.listHeight / 3);
		rerender(<List activeIndex={2} />);
		expectRowInList(2);
		expect(scrollIntoView).not.toHaveBeenCalled();
	});

	it("stays still for a sentence that is already visible", () => {
		const { rerender } = render(<List activeIndex={0} />);
		rerender(<List activeIndex={2} />);
		expect(layout.scrollTop).toBe(0);
		// Lệnh cuộn tại chỗ hủy lần cuộn mượt còn dở.
		expect(scrolls.at(-1)).toEqual({ top: 0, behavior: "instant" });
	});

	it("keeps the current sentence in place when its IPA is shown or hidden", () => {
		const { rerender } = render(<List activeIndex={0} />);
		rerender(<List activeIndex={6} />);
		const { top } = rowSpan(6);
		const ipaToggle = screen.getByRole("button", {
			name: "IPA của danh sách câu",
		});
		fireEvent.click(ipaToggle);
		expect(screen.getByText("ipa 7")).toBeTruthy();
		expect(ipaToggle.getAttribute("aria-pressed")).toBe("true");
		expect(rowSpan(6).top).toBe(top);
		fireEvent.click(ipaToggle);
		expect(screen.queryByText("ipa 7")).toBeNull();
		expect(rowSpan(6).top).toBe(top);
	});

	it("keeps the current sentence in view when the IPA arrives late", () => {
		const { rerender } = render(<List activeIndex={0} ipaLoaded={false} />);
		rerender(<List activeIndex={6} ipaLoaded={false} />);
		fireEvent.click(
			screen.getByRole("button", { name: "IPA của danh sách câu" }),
		);
		rerender(<List activeIndex={6} />);
		expect(screen.getByText("ipa 7")).toBeTruthy();
		expectRowInList(6);
	});

	it("leaves the list where the learner scrolled while the IPA was loading", () => {
		const { rerender } = render(<List activeIndex={0} ipaLoaded={false} />);
		fireEvent.click(
			screen.getByRole("button", { name: "IPA của danh sách câu" }),
		);
		fireEvent.wheel(list());
		layout.scrollTop = 400;
		rerender(<List activeIndex={0} />);
		expect(screen.getByText("ipa 1")).toBeTruthy();
		expect(layout.scrollTop).toBe(400);
	});

	it("counts a sentence below the edge of the screen as hidden", () => {
		layout.listTop = 600;
		const { rerender } = render(<List activeIndex={0} />);
		rerender(<List activeIndex={2} />);
		expect(layout.listTop + rowSpan(2).bottom).toBeLessThanOrEqual(800);
	});

	it("lifts the last sentence above the edge of the screen, then drops the extra room", () => {
		layout.listTop = 600;
		const { rerender } = render(<List activeIndex={0} />);
		rerender(<List activeIndex={COUNT - 1} />);
		expect(layout.listTop + rowSpan(COUNT - 1).bottom).toBeLessThanOrEqual(800);
		rerender(<List activeIndex={0} />);
		expectRowInList(0);
		expect(contentHeight()).toBe(COUNT * layout.rowHeight());
	});

	it("leaves no blank under the last sentence", () => {
		const { rerender } = render(<List activeIndex={0} />);
		rerender(<List activeIndex={COUNT - 2} />);
		expectRowInList(COUNT - 2);
		expect(rowSpan(COUNT - 1).bottom).toBe(layout.listHeight);
		expect(contentHeight()).toBe(COUNT * layout.rowHeight());

		// Danh sách bị màn hình cắt: câu cuối dừng đúng ở mép màn hình.
		rerender(<List activeIndex={0} />);
		layout.listTop = 600;
		rerender(<List activeIndex={COUNT - 1} />);
		expect(layout.listTop + rowSpan(COUNT - 1).bottom).toBe(800);
	});

	it("takes the extra room back as the page reveals more of the list", () => {
		layout.listTop = 600;
		const { rerender } = render(<List activeIndex={0} />);
		rerender(<List activeIndex={COUNT - 1} />);
		layout.listTop = 550;
		fireEvent.scroll(window);
		expect(layout.listTop + rowSpan(COUNT - 1).bottom).toBe(800);
		layout.listTop = 300;
		fireEvent.scroll(window);
		expect(rowSpan(COUNT - 1).bottom).toBe(layout.listHeight);
		expect(contentHeight()).toBe(COUNT * layout.rowHeight());
	});

	it("shows as much as fits when the part on screen is shorter than the sentence", () => {
		layout.listTop = 710;
		const { rerender } = render(<List activeIndex={0} />);
		rerender(<List activeIndex={1} />);
		expect(rowSpan(1).top).toBe(0);
	});

	it("counts a sentence behind the pinned header or video as hidden", () => {
		const header = document.createElement("header");
		const video = document.createElement("iframe");
		header.getBoundingClientRect = () => rect(0, 56);
		video.getBoundingClientRect = () => rect(56, 200);
		document.elementFromPoint = (_x, y) =>
			y < 56 ? header : y < 256 ? video : list();
		layout.listTop = 0;
		layout.listHeight = 600;
		const { rerender } = render(<List activeIndex={10} />);
		rerender(<List activeIndex={9} />);
		rerender(<List activeIndex={8} />);
		expect(rowSpan(8).top).toBeGreaterThanOrEqual(256);
		expect(rowSpan(8).bottom).toBeLessThanOrEqual(600);
	});

	it("still follows inside the list when the whole list is off screen", () => {
		layout.listTop = 2000;
		const { rerender } = render(<List activeIndex={0} />);
		rerender(<List activeIndex={9} />);
		expectRowInList(9);
	});

	it("jumps without animation on first render and with reduced motion", () => {
		const { rerender } = render(<List activeIndex={8} />);
		expect(scrolls.every((call) => call.behavior === "instant")).toBe(true);
		expectRowInList(8);
		vi.stubGlobal("matchMedia", () => ({ matches: true }));
		rerender(<List activeIndex={0} />);
		expect(scrolls.at(-1)?.behavior).toBe("instant");
		expectRowInList(0);
	});

	it("does not pull the reader back when only scores change", () => {
		const { rerender } = render(<List activeIndex={0} />);
		const before = scrolls.length;
		fireEvent.wheel(list());
		layout.scrollTop = 700;
		rerender(
			<List
				activeIndex={0}
				progress={
					{ 0: { status: "pass", best: 90, attempts: 1, last: null } } as never
				}
			/>,
		);
		expect(scrolls).toHaveLength(before);
		expect(layout.scrollTop).toBe(700);
	});

	it("keeps the current sentence whole when translations come back", () => {
		const { rerender } = render(<List activeIndex={0} />);
		toggle();
		rerender(<List activeIndex={5} />);
		expect(rowSpan(5).bottom).toBe(layout.listHeight);
		toggle();
		expectRowInList(5);
	});

	it("keeps the sentence being read in place when the reader has scrolled away", () => {
		render(<List activeIndex={0} />);
		fireEvent.wheel(list());
		layout.scrollTop = 680;
		expect(rowSpan(7).top).toBe(20);
		toggle();
		expect(rowSpan(7).top).toBe(20);
		toggle();
		expect(rowSpan(7).top).toBe(20);
	});

	it("still keeps the current sentence whole after a swipe that left it in sight", () => {
		const { rerender } = render(<List activeIndex={0} />);
		toggle();
		rerender(<List activeIndex={5} />);
		fireEvent.touchMove(list());
		toggle();
		expectRowInList(5);
	});

	it("scrolls the page back by what the button moved, once the browser has settled", () => {
		render(<List activeIndex={0} />);
		toggle();
		page.pushed = -60;
		nextFrame();
		expect(page.scrollTop).toBe(0);
		nextFrame();
		expect(page.scrollTop).toBe(-60);
	});

	it("leaves the page alone when two quick presses cancel out, or the reader scrolls meanwhile", () => {
		render(<List activeIndex={0} />);
		toggle();
		page.pushed = -60;
		nextFrame();
		toggle();
		page.pushed = 0;
		nextFrame();
		nextFrame();
		expect(page.scrollTop).toBe(0);

		toggle();
		page.pushed = -60;
		fireEvent.wheel(document.body);
		nextFrame();
		nextFrame();
		expect(page.scrollTop).toBe(0);
	});
});
