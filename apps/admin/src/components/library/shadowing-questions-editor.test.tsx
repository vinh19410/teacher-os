// @vitest-environment jsdom

import type { AssignmentQuestion } from "@teacher-os/api/contracts";
import { YOUTUBE_EMBED_ORIGIN } from "@teacher-os/ui/lib/youtube-embed";
import { act, type ReactNode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	findShadowingMediaProblem,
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

	it("giữ mốc khi chuẩn hoá, sửa chữ và đổi thứ tự câu", () => {
		const timed: AssignmentQuestion[] = [
			{ ...baseQuestions[0], stem: "Line one", startMs: 2_220, endMs: 4_780 },
			{ ...baseQuestions[1], stem: "Line two" },
		] as AssignmentQuestion[];
		expect(normalizeShadowingQuestions(timed)[0]).toMatchObject({
			startMs: 2_220,
			endMs: 4_780,
		});
		expect("startMs" in (normalizeShadowingQuestions(timed)[1] ?? {})).toBe(
			false,
		);

		const onChange = vi.fn();
		const host = mount(
			<ShadowingQuestionsEditor questions={timed} onChange={onChange} />,
		);
		act(() => {
			host
				.querySelector<HTMLButtonElement>(
					'button[aria-label="Di chuyển câu 2 lên"]',
				)
				?.click();
		});
		expect(onChange.mock.calls[0]?.[0][1]).toMatchObject({
			stem: "Line one",
			startMs: 2_220,
			endMs: 4_780,
		});
	});

	it("báo đúng câu khi link sai, thiếu mốc hoặc mốc ngược", () => {
		const [first, second] = baseQuestions as [
			AssignmentQuestion,
			AssignmentQuestion,
		];
		expect(findShadowingMediaProblem("", baseQuestions)).toBeNull();
		expect(
			findShadowingMediaProblem("https://vimeo.com/1", baseQuestions),
		).toContain("link YouTube");
		expect(
			findShadowingMediaProblem("", [first, { ...second, startMs: 10 }]),
		).toBe("Câu 2: Câu này còn thiếu mốc kết thúc.");
		expect(
			findShadowingMediaProblem("", [{ ...first, startMs: 20, endMs: 20 }]),
		).toContain("phải sau");
		expect(
			findShadowingMediaProblem("", [
				{ ...first, startMs: Number.NaN, endMs: Number.NaN },
			]),
		).toContain("phải là số giây");
	});

	it("nhập giây, lấy mốc hiện tại từ video và nghe thử đúng đoạn", () => {
		let latest: AssignmentQuestion[] = [];
		function Harness() {
			const [questions, setQuestions] = useState(baseQuestions);
			const [link, setLink] = useState("");
			latest = questions;
			return (
				<ShadowingQuestionsEditor
					questions={questions}
					onChange={setQuestions}
					youtubeLink={link}
					onYoutubeLinkChange={setLink}
				/>
			);
		}
		const host = mount(<Harness />);
		const button = (label: string) =>
			host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
		expect(host.querySelector("iframe")).toBeNull();
		expect(button("Nghe thử đoạn câu 1")).toBeNull();

		const start = host.querySelector("#shadowing-start-0") as HTMLInputElement;
		setInputValue(start, "2,");
		expect(start.value).toBe("2,");
		setInputValue(start, "1:23");
		expect(start.value).toBe("1:23");
		expect(latest[0]?.startMs).toBeNaN();
		setInputValue(start, "2,225");
		expect(latest[0]?.startMs).toBe(2_225);

		setInputValue(
			host.querySelector('input[inputmode="url"]') as HTMLInputElement,
			"https://www.youtube.com/watch?v=t6-fT0hjTvc&t=3s",
		);
		const frame = host.querySelector("iframe") as HTMLIFrameElement;
		expect(frame.src).toContain("/embed/t6-fT0hjTvc?");
		expect(button("Nghe thử đoạn câu 1")?.disabled).toBe(true);

		const target = frame.contentWindow as Window;
		const post = vi.spyOn(target, "postMessage").mockReturnValue(undefined);
		const fromPlayer = (event: string, info?: unknown) =>
			act(() => {
				window.dispatchEvent(
					new MessageEvent("message", {
						origin: YOUTUBE_EMBED_ORIGIN,
						source: target,
						data: JSON.stringify({ event, info }),
					}),
				);
			});
		act(() => {
			frame.dispatchEvent(new Event("load"));
		});
		fromPlayer("onReady");
		fromPlayer("infoDelivery", { currentTime: 4.78, playerState: 2 });
		act(() => button("Lấy mốc hiện tại làm mốc kết thúc câu 1")?.click());
		expect(latest[0]).toMatchObject({ startMs: 2_225, endMs: 4_780 });
		expect(
			(host.querySelector("#shadowing-end-0") as HTMLInputElement).value,
		).toBe("4.78");

		post.mockClear();
		act(() => button("Nghe thử đoạn câu 1")?.click());
		expect(
			post.mock.calls.some(([raw]) => {
				const message = JSON.parse(String(raw));
				return message.func === "seekTo" && message.args[0] === 2.225;
			}),
		).toBe(true);

		// Video hỏng thì không lấy được mốc nào, và mốc đang có phải còn nguyên.
		fromPlayer("onError", 150);
		const capture = button("Lấy mốc hiện tại làm mốc bắt đầu câu 1");
		expect(capture?.disabled).toBe(true);
		expect(button("Nghe thử đoạn câu 1")?.disabled).toBe(true);
		expect(latest[0]).toMatchObject({ startMs: 2_225, endMs: 4_780 });
		const retry = [...host.querySelectorAll("button")].find(
			(item) => item.textContent === "Thử lại video",
		);
		act(() => retry?.click());
		expect(capture?.disabled).toBe(false);
		// Trình nhúng mới chưa báo vị trí nào.
		act(() => capture?.click());
		expect(latest[0]?.startMs).toBe(2_225);
	});
});
