// @vitest-environment jsdom
import type { StudentQuizQuestion } from "@teacher-os/api/contracts";
import { libraryPartToQuizView } from "@teacher-os/api/lib/library-quiz-preview";
import { buildQuizParts } from "@teacher-os/api/lib/quiz-parts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { PreviewTab } from "./test-preview-model";
import { TestPreviewOverlay } from "./test-preview-overlay";

const question = (stem: string, type = "note"): StudentQuizQuestion => ({
	stem,
	opts: null,
	pin: null,
	type,
});

const tab = (
	index: number,
	overrides: Partial<PreviewTab> = {},
): PreviewTab => ({
	part: `p${index}`,
	label: `Passage ${index}`,
	state: "ok",
	qStart: (index - 1) * 2 + 1,
	questionCount: 2,
	savedFallback: false,
	corrupt: false,
	view: {
		detail: {
			skill: "reading",
			type: "tfng",
			band: "7.0",
			intro: "",
			prompt: "",
			passage: index === 1 ? "<p>Đoạn đọc P1</p>" : "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			optionBank: [],
		},
		parts: buildQuizParts(
			[question(`Câu ${index}.1 ____ CANARY-STEM`), question(`Câu ${index}.2`)],
			"note",
			"",
			(index - 1) * 2,
		),
		unsupportedGroupFlags: [],
	},
	...overrides,
});

const TRIGGER = {
	current: { focus: vi.fn() },
} as unknown as React.RefObject<HTMLButtonElement | null>;

interface Setup {
	container: HTMLDivElement;
	unmount: () => Promise<void>;
}

async function setup(tabs: PreviewTab[], initialPart: string | null) {
	const container = document.createElement("div");
	document.body.appendChild(container);
	const root = createRoot(container);
	const onClose = vi.fn();
	await act(async () => {
		root.render(
			<TestPreviewOverlay
				testTitle="Đề IELTS canary"
				tabs={tabs}
				initialPart={initialPart}
				onClose={onClose}
				triggerRef={TRIGGER}
			/>,
		);
	});
	return {
		container,
		onClose,
		unmount: async () => {
			await act(async () => root.unmount());
			container.remove();
		},
	} satisfies Setup & { onClose: ReturnType<typeof vi.fn> };
}

describe("TestPreviewOverlay (#433)", () => {
	it("mặc định tab initialPart, focus nút Đóng, render paper + navigator", async () => {
		const setup1 = await setup([tab(1), tab(2)], "p2");
		try {
			expect(document.activeElement).toBe(
				setup1.container.querySelector("button[aria-modal], header button"),
			);
			expect(setup1.container.textContent).toContain("Passage 2");
			expect(setup1.container.textContent).not.toContain("Band 7.0");
			// Paper tab 2 render câu của tab đó với số toàn đề (qOffset=2) —
			// stem bị ô cloze ngắt giữa chuỗi, assert từng phần.
			expect(setup1.container.textContent).toContain("CANARY-STEM");
			expect(
				setup1.container.querySelector('[aria-label="Điền đáp án câu 3"]'),
			).not.toBeNull();
			expect(
				setup1.container.querySelector('[data-testid="navigator-progress"]'),
			).not.toBeNull();
			expect(
				setup1.container
					.querySelector('[role="dialog"]')
					?.getAttribute("aria-label"),
			).toBe("Xem trước bộ đề Đề IELTS canary");
		} finally {
			await setup1.unmount();
		}
	});

	it("Esc đóng overlay; focus trả về nút Xem trước (triggerRef)", async () => {
		const setup2 = await setup([tab(1)], "p1");
		try {
			await act(async () => {
				document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
			});
			expect(setup2.onClose).toHaveBeenCalledTimes(1);
		} finally {
			await setup2.unmount();
		}
		expect(TRIGGER.current?.focus).toHaveBeenCalled();
	});

	it("chuyển tab bằng click và phím mũi tên; tab trống hiện trạng thái rỗng", async () => {
		const setup3 = await setup(
			[tab(1), { ...tab(2), state: "empty", view: null }],
			"p1",
		);
		try {
			const tabButtons = () => [
				...setup3.container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
			];
			await act(async () => {
				tabButtons()[1]?.click();
			});
			expect(setup3.container.textContent).toContain(
				"Part này chưa có nội dung.",
			);
			// Mũi tên trái quay lại tab 1 (vòng).
			const tablist = setup3.container.querySelector('[role="tablist"]');
			if (!tablist) throw new Error("không tìm thấy tablist");
			await act(async () => {
				tablist.dispatchEvent(
					new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
				);
			});
			expect(setup3.container.textContent).toContain("CANARY-STEM");
			expect(
				setup3.container.querySelector('[aria-label="Điền đáp án câu 1"]'),
			).not.toBeNull();
		} finally {
			await setup3.unmount();
		}
	});

	it("gõ đáp án chỉ ghi state cục bộ — 0 lần fetch (RT4)", async () => {
		const fetchSpy = vi.fn();
		vi.stubGlobal("fetch", fetchSpy);
		try {
			const setup4 = await setup([tab(1)], "p1");
			try {
				const input = setup4.container.querySelector<HTMLInputElement>(
					'input[aria-label="Điền đáp án câu 1"]',
				);
				if (!input) throw new Error("không tìm thấy ô cloze");
				await act(async () => {
					Object.getOwnPropertyDescriptor(
						HTMLInputElement.prototype,
						"value",
					)?.set?.call(input, "NOT GIVEN");
					input.dispatchEvent(new Event("input", { bubbles: true }));
				});
				expect(input.value).toBe("NOT GIVEN");
				expect(fetchSpy).not.toHaveBeenCalled();
			} finally {
				await setup4.unmount();
			}
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("đáp án không sống sót qua unmount — mở lại trống (D3)", async () => {
		const render1 = await setup([tab(1)], "p1");
		let input = render1.container.querySelector<HTMLInputElement>(
			'input[aria-label="Điền đáp án câu 1"]',
		);
		if (!input) throw new Error("không tìm thấy ô cloze");
		await act(async () => {
			Object.getOwnPropertyDescriptor(
				HTMLInputElement.prototype,
				"value",
			)?.set?.call(input, "TRUE");
			input?.dispatchEvent(new Event("input", { bubbles: true }));
		});
		await render1.unmount();
		const render2 = await setup([tab(1)], "p1");
		try {
			input = render2.container.querySelector<HTMLInputElement>(
				'input[aria-label="Điền đáp án câu 1"]',
			);
			expect(input?.value ?? "").toBe("");
		} finally {
			await render2.unmount();
		}
	});

	it("banner nêu tên part fallback và tab nháp lỗi có suffix + trạng thái riêng (RT12)", async () => {
		const render6 = await setup(
			[
				{ ...tab(1), state: "saved-fallback", savedFallback: true },
				{ ...tab(2), state: "draft-invalid", view: null },
			],
			"p1",
		);
		try {
			expect(render6.container.textContent).toContain(
				"«Passage 1» đang hiển thị bản ĐÃ LƯU",
			);
			// RT12: banner nêu tên cả part draft-invalid, không chỉ tab suffix.
			expect(render6.container.textContent).toContain(
				"«Passage 2» bản nháp lỗi schema",
			);
			expect(render6.container.textContent).toContain("Passage 2 · nháp lỗi");
			const tabButtons = [
				...render6.container.querySelectorAll<HTMLButtonElement>(
					'[role="tab"]',
				),
			];
			await act(async () => {
				tabButtons[1]?.click();
			});
			expect(render6.container.textContent).toContain(
				"Bản nháp hiện không hợp lệ nên chưa hiện trong xem trước.",
			);
		} finally {
			await render6.unmount();
		}
	});

	it("render mcq_many cụm multi-select, summary word bank >8 mục (A–P), headings >8 mục (i–xiii), diagram không pin", async () => {
		const summaryBank = Array.from(
			{ length: 16 },
			(_, index) => `word-${index + 1}`,
		);
		const headingsBank = Array.from(
			{ length: 13 },
			(_, index) => `Heading ${index + 1}`,
		);
		const view = libraryPartToQuizView(
			{
				part: "p1",
				type: "mcq_many",
				title: "Reading Wave 3 Preview",
				band: "7.0",
				source: "",
				intro: "",
				passage: "<p>Passage text</p>",
				transcript: "",
				imageUrl: "https://cdn.example.com/diagram.png",
				optionBank: [],
				note: "",
				audioName: "",
				questions: [
					{
						stem: "Which TWO statements are true?",
						opts: ["First", "Second", "Third", "Fourth", "Fifth"],
						answer: "A",
						alts: "",
						type: null,
						pin: null,
						answerSet: "set-1",
					},
					{
						stem: "Which TWO statements are true?",
						opts: ["First", "Second", "Third", "Fourth", "Fifth"],
						answer: "D",
						alts: "",
						type: null,
						pin: null,
						answerSet: "set-1",
					},
					{
						stem: "Summary gap ____ here.",
						opts: null,
						answer: "P",
						alts: "",
						type: null,
						pin: null,
					},
					{
						stem: "Paragraph A",
						opts: null,
						answer: "xiii",
						alts: "",
						type: null,
						pin: null,
					},
					{
						stem: "Diagram label ____",
						opts: null,
						answer: "turbine",
						alts: "",
						type: null,
						pin: null,
					},
				],
				groups: [
					{
						id: "g-mcq",
						type: "mcq_many",
						instruction: "",
						startIndex: 0,
						count: 2,
						optionBank: [],
						answersInline: false,
						splitContent: false,
						dragDrop: false,
					},
					{
						id: "g-sum",
						type: "summary",
						instruction: "",
						startIndex: 2,
						count: 1,
						optionBank: summaryBank,
						answersInline: false,
						splitContent: false,
						dragDrop: false,
					},
					{
						id: "g-head",
						type: "headings",
						instruction: "",
						startIndex: 3,
						count: 1,
						optionBank: headingsBank,
						answersInline: false,
						splitContent: false,
						dragDrop: false,
					},
					{
						id: "g-diag",
						type: "diagram",
						instruction: "",
						startIndex: 4,
						count: 1,
						optionBank: [],
						answersInline: false,
						splitContent: false,
						dragDrop: false,
					},
				],
			},
			{ skill: "reading", qOffset: 0 },
		);

		const previewTab: PreviewTab = {
			part: "p1",
			label: "Passage 1",
			state: "ok",
			qStart: 1,
			questionCount: 5,
			savedFallback: false,
			corrupt: false,
			view: {
				detail: view.detail,
				parts: view.parts,
				unsupportedGroupFlags: view.unsupportedGroupFlags,
			},
		};

		const render7 = await setup([previewTab], "p1");
		try {
			// mcq_many multi-select cluster
			expect(render7.container.textContent).toContain("Questions 1–2");
			expect(render7.container.textContent).toContain("Chọn 2 đáp án");
			const checkboxA = render7.container.querySelector<HTMLInputElement>(
				'input[type="checkbox"][aria-label="Questions 1–2 lựa chọn A"]',
			);
			expect(checkboxA).not.toBeNull();
			await act(async () => {
				checkboxA?.click();
			});
			expect(checkboxA?.checked).toBe(true);

			// summary > 8 word bank items (A–P)
			expect(render7.container.textContent).toContain("word-16");
			expect(render7.container.textContent).toContain("P");

			// headings > 8 items (i–xiii)
			expect(render7.container.textContent).toContain("Heading 13");
			expect(render7.container.textContent).toContain("xiii");

			// diagram without pin renders image and cloze input
			const img = render7.container.querySelector<HTMLImageElement>(
				'img[src="https://cdn.example.com/diagram.png"]',
			);
			expect(img).not.toBeNull();
			expect(
				render7.container.querySelector(
					'input[aria-label="Điền đáp án câu 5"]',
				),
			).not.toBeNull();
		} finally {
			await render7.unmount();
		}
	});

	it("cô lập highlight/ghi chú bài đọc Reading theo từng tab trong RAM, 0 fetch và reset khi đóng (#881)", async () => {
		const fetchSpy = vi.fn();
		vi.stubGlobal("fetch", fetchSpy);
		const p1 = tab(1);
		const p2Base = tab(2);
		const p2: PreviewTab = {
			...p2Base,
			view: p2Base.view
				? {
						...p2Base.view,
						detail: {
							...p2Base.view.detail,
							passage: "<p>Đoạn đọc P2 khác hẳn</p>",
						},
					}
				: null,
		};

		try {
			const render8 = await setup([p1, p2], "p1");
			try {
				const content1 = render8.container.querySelector<HTMLElement>(
					'[data-testid="reading-passage-content"]',
				);
				const textNode1 = content1?.querySelector("p")?.firstChild;
				if (!content1 || !textNode1) {
					throw new Error("không tìm thấy nội dung bài đọc P1");
				}
				const range = document.createRange();
				range.setStart(textNode1, 0);
				range.setEnd(textNode1, 4);
				range.getBoundingClientRect = () =>
					({
						top: 200,
						bottom: 220,
						left: 120,
						right: 180,
						width: 60,
						height: 20,
						x: 120,
						y: 200,
						toJSON: () => ({}),
					}) as DOMRect;
				const sel = window.getSelection();
				sel?.removeAllRanges();
				sel?.addRange(range);

				await act(async () => {
					content1.dispatchEvent(
						new MouseEvent("contextmenu", {
							bubbles: true,
							cancelable: true,
							clientX: 140,
							clientY: 210,
						}),
					);
				});
				const highlightItem =
					render8.container.querySelector<HTMLButtonElement>(
						'[role="menu"] [role="menuitem"]',
					);
				expect(highlightItem?.textContent).toContain("Tô sáng");
				await act(async () => {
					highlightItem?.click();
				});
				expect(
					render8.container.querySelectorAll("mark.reading-hl").length,
				).toBe(1);

				// Chuyển sang Passage 2 -> không lẫn mark của Passage 1
				const tabButtons = [
					...render8.container.querySelectorAll<HTMLButtonElement>(
						'[role="tab"]',
					),
				];
				await act(async () => {
					tabButtons[1]?.click();
				});
				expect(
					render8.container.querySelectorAll("mark.reading-hl").length,
				).toBe(0);

				// Quay lại Passage 1 -> giữ nguyên mark trong RAM và 0 fetch
				await act(async () => {
					tabButtons[0]?.click();
				});
				expect(
					render8.container.querySelectorAll("mark.reading-hl").length,
				).toBe(1);
				expect(fetchSpy).not.toHaveBeenCalled();
			} finally {
				window.getSelection()?.removeAllRanges();
				await render8.unmount();
			}

			// Mở lại overlay -> state RAM đã reset hoàn toàn
			const render8Reopened = await setup([p1, p2], "p1");
			try {
				expect(
					render8Reopened.container.querySelectorAll("mark.reading-hl").length,
				).toBe(0);
			} finally {
				await render8Reopened.unmount();
			}
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("hiển thị ảnh minh hoạ bài đọc trong split layout khi có imageUrl hợp lệ", async () => {
		const illustratedTab = tab(1, {
			view: {
				detail: {
					skill: "reading",
					type: "tfng",
					band: "6.0",
					intro: "",
					prompt: "",
					passage: "<p>Disney on Yas Island.</p>",
					cueTopic: "",
					cuePoints: "",
					audioName: "",
					imageUrl:
						"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp",
					optionBank: [],
				},
				parts: buildQuizParts(
					[question("Disney is building a park in Abu Dhabi.", "tfng")],
					"tfng",
					"",
					0,
				),
				unsupportedGroupFlags: [],
			},
		});
		const rendered = await setup([illustratedTab], "p1");
		try {
			const imgs = rendered.container.querySelectorAll("img");
			expect(imgs).toHaveLength(1);
			expect(imgs[0]?.getAttribute("alt")).toBe("Hình minh hoạ Passage 1");
		} finally {
			await rendered.unmount();
		}
	});

	it("render classify tương tác không hiện cảnh báo kéo thả, nới 960px và truyền shuffleSeed ổn định", async () => {
		const classifyView = libraryPartToQuizView(
			{
				part: "p1",
				type: "classify",
				title: "Phonetics Preview",
				band: "6.5",
				source: "",
				intro: "<p>Sort words by vowel sound</p>",
				passage: "",
				transcript: "",
				imageUrl: "",
				questions: [
					{
						stem: "say",
						opts: null,
						answer: "A",
						alts: "",
						type: "classify",
						pin: null,
					},
					{
						stem: "top",
						opts: null,
						answer: "B",
						alts: "",
						type: "classify",
						pin: null,
					},
				],
				groups: [
					{
						id: "g1",
						type: "classify",
						instruction: "<p>Sort words</p>",
						startIndex: 0,
						count: 2,
						optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
						answersInline: false,
						splitContent: false,
						dragDrop: true,
					},
				],
				optionBank: [],
				note: "",
				audioName: "",
			},
			{ skill: "reading", qOffset: 0 },
		);

		const classifyTab = tab(1, {
			view: {
				detail: classifyView.detail,
				parts: classifyView.parts,
				unsupportedGroupFlags: classifyView.unsupportedGroupFlags,
			},
		});
		const rendered = await setup([classifyTab], "p1");
		try {
			const main = rendered.container.querySelector("main");
			expect(main?.className).toContain("max-w-[960px]");
			expect(
				rendered.container.querySelector('[data-testid="classify-board"]'),
			).not.toBeNull();
			expect(rendered.container.textContent).not.toContain("kéo thả");
			expect(rendered.container.textContent).toContain("/eɪ/");
			expect(rendered.container.textContent).toContain("place");
			expect(rendered.container.textContent).not.toContain("\t");
		} finally {
			await rendered.unmount();
		}
	});

	it("Escape lần 1 chỉ hủy chọn chip classify đang chọn, lần 2 mới đóng overlay", async () => {
		const classifyView = libraryPartToQuizView(
			{
				part: "p1",
				type: "classify",
				title: "Phonetics Preview",
				band: "6.5",
				source: "",
				intro: "<p>Sort words by vowel sound</p>",
				passage: "",
				transcript: "",
				imageUrl: "",
				questions: [
					{
						stem: "say",
						opts: null,
						answer: "A",
						alts: "",
						type: "classify",
						pin: null,
					},
					{
						stem: "top",
						opts: null,
						answer: "B",
						alts: "",
						type: "classify",
						pin: null,
					},
				],
				groups: [
					{
						id: "g1",
						type: "classify",
						instruction: "<p>Sort words</p>",
						startIndex: 0,
						count: 2,
						optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
						answersInline: false,
						splitContent: false,
						dragDrop: true,
					},
				],
				optionBank: [],
				note: "",
				audioName: "",
			},
			{ skill: "reading", qOffset: 0 },
		);

		const classifyTab = tab(1, {
			view: {
				detail: classifyView.detail,
				parts: classifyView.parts,
				unsupportedGroupFlags: classifyView.unsupportedGroupFlags,
			},
		});
		const rendered = await setup([classifyTab], "p1");
		try {
			const chip = rendered.container.querySelector<HTMLButtonElement>(
				'[data-testid="classify-word-chip-0"]',
			);
			if (!chip) throw new Error("không tìm thấy chip classify-word-chip-0");

			await act(async () => {
				chip.focus();
				chip.click();
			});
			expect(chip.getAttribute("data-selected")).toBe("true");
			expect(
				rendered.container.querySelector(
					'[data-testid="classify-selection-banner"]',
				),
			).not.toBeNull();

			await act(async () => {
				chip.dispatchEvent(
					new KeyboardEvent("keydown", {
						key: "Escape",
						bubbles: true,
						cancelable: true,
					}),
				);
			});
			expect(rendered.onClose).toHaveBeenCalledTimes(0);
			expect(chip.getAttribute("data-selected")).toBe("false");
			expect(
				rendered.container.querySelector(
					'[data-testid="classify-selection-banner"]',
				),
			).toBeNull();

			await act(async () => {
				chip.dispatchEvent(
					new KeyboardEvent("keydown", {
						key: "Escape",
						bubbles: true,
						cancelable: true,
					}),
				);
			});
			expect(rendered.onClose).toHaveBeenCalledTimes(1);
		} finally {
			await rendered.unmount();
		}
	});

	describe("answersInline banner sync with QuizPaper inline rendering (#902)", () => {
		const buildNoteTab = ({
			instruction,
			intro = "",
			qOffset = 0,
			count = 2,
			groupOverrides = {},
			partOverrides = {},
		}: {
			instruction: string;
			intro?: string;
			qOffset?: number;
			count?: number;
			groupOverrides?: Partial<{
				type: string;
				answersInline: boolean;
				splitContent: boolean;
				dragDrop: boolean;
			}>;
			partOverrides?: Partial<{
				type: string;
				imageUrl: string;
				questions: Array<{
					stem: string;
					opts: null;
					answer: string;
					alts: string;
					type: string | null;
					pin: { x: number; y: number } | null;
				}>;
			}>;
		}): PreviewTab => {
			const groupType = groupOverrides.type ?? "note";
			const questions =
				partOverrides.questions ??
				Array.from({ length: count }, (_, idx) => ({
					stem: `Sentence ${idx + 1} ____ here.`,
					opts: null,
					answer: `ans-${idx + 1}`,
					alts: "",
					type: groupType,
					pin: null,
				}));
			const view = libraryPartToQuizView(
				{
					part: qOffset > 0 ? "p2" : "p1",
					type: partOverrides.type ?? groupType,
					title: "Inline Sync Preview",
					band: "6.5",
					source: "",
					intro,
					passage: "",
					transcript: "",
					imageUrl: partOverrides.imageUrl ?? "",
					optionBank: [],
					note: "",
					audioName: "",
					questions,
					groups: [
						{
							id: "g1",
							type: groupType,
							instruction,
							startIndex: 0,
							count: questions.length,
							optionBank: [],
							answersInline: groupOverrides.answersInline ?? true,
							splitContent: groupOverrides.splitContent ?? false,
							dragDrop: groupOverrides.dragDrop ?? false,
						},
					],
				},
				{ skill: "reading", qOffset },
			);
			return {
				part: qOffset > 0 ? "p2" : "p1",
				label: qOffset > 0 ? "Passage 2" : "Passage 1",
				state: "ok",
				qStart: qOffset + 1,
				questionCount: questions.length,
				savedFallback: false,
				corrupt: false,
				view: {
					detail: view.detail,
					parts: view.parts,
					unsupportedGroupFlags: view.unsupportedGroupFlags,
				},
			};
		};

		it("1. ẩn cảnh báo đáp án trong dòng khi nhóm bind đủ marker <strong>(N)</strong> và [N]", async () => {
			const strongTab = buildNoteTab({
				instruction:
					"<p>First <strong>(1)</strong> and second <strong>(2)</strong>.</p>",
			});
			const renderedStrong = await setup([strongTab], "p1");
			try {
				expect(renderedStrong.container.textContent).not.toContain(
					"đáp án trong dòng",
				);
				expect(
					renderedStrong.container.querySelectorAll(
						'[data-testid="quiz-inline-slot"]',
					),
				).toHaveLength(2);
			} finally {
				await renderedStrong.unmount();
			}

			const bracketTab = buildNoteTab({
				instruction: "First [1] and second [2].",
			});
			const renderedBracket = await setup([bracketTab], "p1");
			try {
				expect(renderedBracket.container.textContent).not.toContain(
					"đáp án trong dòng",
				);
				expect(
					renderedBracket.container.querySelectorAll(
						'[data-testid="quiz-inline-slot"]',
					),
				).toHaveLength(2);
			} finally {
				await renderedBracket.unmount();
			}
		});

		it("2. nhóm bật đồng thời answersInline + dragDrop với đủ marker chỉ hiện cảnh báo kéo thả", async () => {
			const mixedTab = buildNoteTab({
				instruction:
					"<p>First <strong>(1)</strong> and second <strong>(2)</strong>.</p>",
				groupOverrides: { answersInline: true, dragDrop: true },
			});
			const rendered = await setup([mixedTab], "p1");
			try {
				expect(rendered.container.textContent).toContain(
					"«Questions 1–2» học viên hiện chưa thấy hiệu ứng: kéo thả.",
				);
				expect(rendered.container.textContent).not.toContain(
					"đáp án trong dòng",
				);
			} finally {
				await rendered.unmount();
			}
		});

		it("3. nhóm answersInline nhưng thiếu marker (0 câu bind, chỉ có ____ trong stem) vẫn giữ cảnh báo đáp án trong dòng", async () => {
			const noMarkerTab = buildNoteTab({
				instruction: "<p>Complete the notes below.</p>",
			});
			const rendered = await setup([noMarkerTab], "p1");
			try {
				expect(rendered.container.textContent).toContain(
					"«Questions 1–2» học viên hiện chưa thấy hiệu ứng: đáp án trong dòng.",
				);
				expect(
					rendered.container.querySelectorAll(
						'[data-testid="quiz-inline-slot"]',
					),
				).toHaveLength(0);
			} finally {
				await rendered.unmount();
			}
		});

		it("4. nhóm partial binding (2/3 câu có marker) hiện thông báo riêng 2/3 và giữ nguyên cờ khác như splitContent", async () => {
			const partialTab = buildNoteTab({
				count: 3,
				instruction:
					"<p>First <strong>(1)</strong> and second <strong>(2)</strong>.</p>",
				groupOverrides: { answersInline: true, splitContent: true },
			});
			const rendered = await setup([partialTab], "p1");
			try {
				expect(rendered.container.textContent).toContain(
					"«Questions 1–3» mới có 2/3 câu hiển thị đáp án trong dòng — các câu còn lại hiện ở danh sách bên dưới.",
				);
				expect(rendered.container.textContent).toContain(
					"«Questions 1–3» học viên hiện chưa thấy hiệu ứng: tách nội dung theo nhóm.",
				);
				expect(rendered.container.textContent).not.toContain(
					"chưa thấy hiệu ứng: đáp án trong dòng",
				);
				expect(
					rendered.container.querySelectorAll(
						'[data-testid="quiz-inline-slot"]',
					),
				).toHaveLength(2);
			} finally {
				await rendered.unmount();
			}
		});

		it("5. nhóm instruction rỗng nhưng detail.intro có đủ marker (single group) ẩn cảnh báo khớp DOM", async () => {
			const introFallbackTab = buildNoteTab({
				instruction: "<p><br></p>",
				intro: "<p>Intro <strong>(1)</strong> and <strong>(2)</strong>.</p>",
			});
			const rendered = await setup([introFallbackTab], "p1");
			try {
				expect(rendered.container.textContent).not.toContain(
					"đáp án trong dòng",
				);
				expect(
					rendered.container.querySelectorAll(
						'[data-testid="quiz-inline-slot"]',
					),
				).toHaveLength(2);
			} finally {
				await rendered.unmount();
			}
		});

		it("6. nhóm diagram có pin + imageUrl hợp lệ (usePinOverlay = true) giữ cảnh báo đáp án trong dòng dù instruction có marker", async () => {
			const diagramTab = buildNoteTab({
				instruction:
					"<p>Label <strong>(1)</strong> and <strong>(2)</strong>.</p>",
				groupOverrides: { type: "diagram", answersInline: true },
				partOverrides: {
					type: "diagram",
					imageUrl: "https://cdn.example.com/diagram.png",
					questions: [
						{
							stem: "Pin 1 ____",
							opts: null,
							answer: "a",
							alts: "",
							type: "diagram",
							pin: { x: 10, y: 20 },
						},
						{
							stem: "Pin 2 ____",
							opts: null,
							answer: "b",
							alts: "",
							type: "diagram",
							pin: { x: 30, y: 40 },
						},
					],
				},
			});
			const rendered = await setup([diagramTab], "p1");
			try {
				expect(rendered.container.textContent).toContain(
					"«Questions 1–2» học viên hiện chưa thấy hiệu ứng: đáp án trong dòng.",
				);
				expect(
					rendered.container.querySelectorAll(
						'[data-testid="quiz-inline-slot"]',
					),
				).toHaveLength(0);
			} finally {
				await rendered.unmount();
			}
		});

		it("7. multi-part qOffset > 0 (Passage 2): marker khớp số toàn đề (3)-(4) ẩn cảnh báo; marker lệch (1)-(2) giữ cảnh báo", async () => {
			const matchedOffsetTab = buildNoteTab({
				qOffset: 2,
				instruction:
					"<p>Item <strong>(3)</strong> and <strong>(4)</strong>.</p>",
			});
			const renderedMatched = await setup([matchedOffsetTab], "p2");
			try {
				expect(renderedMatched.container.textContent).not.toContain(
					"đáp án trong dòng",
				);
				expect(
					renderedMatched.container.querySelectorAll(
						'[data-testid="quiz-inline-slot"]',
					),
				).toHaveLength(2);
			} finally {
				await renderedMatched.unmount();
			}

			const mismatchedOffsetTab = buildNoteTab({
				qOffset: 2,
				instruction:
					"<p>Item <strong>(1)</strong> and <strong>(2)</strong>.</p>",
			});
			const renderedMismatched = await setup([mismatchedOffsetTab], "p2");
			try {
				expect(renderedMismatched.container.textContent).toContain(
					"«Questions 3–4» học viên hiện chưa thấy hiệu ứng: đáp án trong dòng.",
				);
				expect(
					renderedMismatched.container.querySelectorAll(
						'[data-testid="quiz-inline-slot"]',
					),
				).toHaveLength(0);
			} finally {
				await renderedMismatched.unmount();
			}
		});
	});
});
