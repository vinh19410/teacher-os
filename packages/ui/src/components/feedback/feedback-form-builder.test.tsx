// @vitest-environment jsdom

import type { AdminFeedbackTargetOrgItem } from "@teacher-os/api/feedback-contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("sonner", () => ({
	toast: {
		success: vi.fn(),
		error: vi.fn(),
		info: vi.fn(),
		warning: vi.fn(),
	},
}));

import {
	createEmptyDraft,
	type FeedbackDraftState,
	FeedbackFormBuilder,
	validateFeedbackDraft,
} from "./feedback-form-builder";
import { FeedbackLivePreview } from "./feedback-live-preview";
import { FeedbackTestClient } from "./feedback-test-client";

const ORGS: AdminFeedbackTargetOrgItem[] = [
	{
		id: "org-1",
		name: "Cô Mỹ IELTS",
		activeClassCount: 3,
		activeStudentCount: 40,
	},
];

function setInputValue(
	el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
	val: string,
) {
	const proto =
		el instanceof HTMLTextAreaElement
			? HTMLTextAreaElement.prototype
			: el instanceof HTMLSelectElement
				? HTMLSelectElement.prototype
				: HTMLInputElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
	setter?.call(el, val);
	el.dispatchEvent(new Event("input", { bubbles: true }));
	el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("FeedbackFormBuilder + Live Preview", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		vi.restoreAllMocks();
	});

	function renderControlled(
		initial: FeedbackDraftState,
		extraProps?: {
			responseCount?: number;
			lockedQuestionIds?: ReadonlySet<string>;
		},
	) {
		let current = initial;
		const renderWith = (draft: FeedbackDraftState) => {
			current = draft;
			root.render(
				<FeedbackTestClient>
					<FeedbackFormBuilder
						draft={draft}
						onChange={(next) => {
							renderWith(next);
						}}
						orgs={ORGS}
						formStatus={extraProps?.responseCount ? "active" : "draft"}
						responseCount={extraProps?.responseCount ?? 0}
						lockedQuestionIds={extraProps?.lockedQuestionIds}
					/>
				</FeedbackTestClient>,
			);
		};
		act(() => {
			renderWith(initial);
		});
		return () => current;
	}

	it("thêm đủ 4 loại câu hỏi, di chuyển, nhân bản, xác nhận xóa an toàn & bảo toàn options khi đổi loại", () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		const getDraft = renderControlled(createEmptyDraft());

		// Thêm 4 loại câu hỏi
		act(() => {
			(
				container.querySelector(
					'[data-testid="feedback-add-question-single_choice"]',
				) as HTMLButtonElement
			).click();
		});
		act(() => {
			(
				container.querySelector(
					'[data-testid="feedback-add-question-multiple_choice"]',
				) as HTMLButtonElement
			).click();
		});
		act(() => {
			(
				container.querySelector(
					'[data-testid="feedback-add-question-rating"]',
				) as HTMLButtonElement
			).click();
		});
		act(() => {
			(
				container.querySelector(
					'[data-testid="feedback-add-question-textarea"]',
				) as HTMLButtonElement
			).click();
		});

		expect(getDraft().questions.map((q) => q.type)).toEqual([
			"single_choice",
			"multiple_choice",
			"rating",
			"textarea",
		]);

		// FE P1-5 & FE P1-6: nút xóa câu hỏi đổi text-foreground khi hover destructive-soft
		// và option radio/checkbox sr-only trong preview có focus-ring khi focus-visible
		const deleteQuestionBtn = container.querySelector(
			'[data-testid="feedback-question-delete-0"]',
		) as HTMLButtonElement;
		expect(deleteQuestionBtn.className).toContain("hover:bg-destructive-soft");
		expect(deleteQuestionBtn.className).toContain("hover:text-foreground");
		expect(deleteQuestionBtn.className).not.toContain("hover:text-destructive");

		const previewLabels = Array.from(
			container.querySelectorAll(
				'[data-testid="feedback-live-preview"] label:has(input.sr-only)',
			),
		);
		expect(previewLabels.length).toBeGreaterThanOrEqual(4);
		for (const lbl of previewLabels) {
			expect(lbl.className).toContain(
				"has-[:focus-visible]:shadow-[var(--focus-ring)]",
			);
		}

		// Nhập prompt & option cho câu 0 rồi đổi loại sang textarea -> đổi lại single_choice vẫn giữ option cũ
		act(() => {
			setInputValue(
				container.querySelector(
					'[data-testid="feedback-question-prompt-0"]',
				) as HTMLInputElement,
				"Tốc độ giảng bài?",
			);
			setInputValue(
				container.querySelector(
					'[data-testid="feedback-question-0-option-0"]',
				) as HTMLInputElement,
				"Vừa phải",
			);
			setInputValue(
				container.querySelector(
					'[data-testid="feedback-question-0-option-1"]',
				) as HTMLInputElement,
				"Hơi nhanh",
			);
		});

		act(() => {
			setInputValue(
				container.querySelector(
					'[data-testid="feedback-question-type-0"]',
				) as HTMLSelectElement,
				"textarea",
			);
		});
		expect(getDraft().questions[0]?.type).toBe("textarea");

		act(() => {
			setInputValue(
				container.querySelector(
					'[data-testid="feedback-question-type-0"]',
				) as HTMLSelectElement,
				"single_choice",
			);
		});
		expect(getDraft().questions[0]?.options.map((o) => o.label)).toEqual([
			"Vừa phải",
			"Hơi nhanh",
		]);

		// Di chuyển câu 0 xuống vị trí 1
		act(() => {
			(
				container.querySelector(
					'[data-testid="feedback-question-move-down-0"]',
				) as HTMLButtonElement
			).click();
		});
		expect(getDraft().questions[1]?.label).toBe("Tốc độ giảng bài?");

		// Câu 0 đang trống -> bấm Xóa xóa ngay lập tức
		act(() => {
			(
				container.querySelector(
					'[data-testid="feedback-question-delete-0"]',
				) as HTMLButtonElement
			).click();
		});
		expect(getDraft().questions).toHaveLength(3);

		// Câu 0 mới đã có nội dung -> bấm Xóa mở alertdialog xác nhận inline trước khi xóa
		act(() => {
			(
				container.querySelector(
					'[data-testid="feedback-question-delete-0"]',
				) as HTMLButtonElement
			).click();
		});
		const confirmAlert = container.querySelector('[role="alertdialog"]');
		expect(confirmAlert).not.toBeNull();
		expect(getDraft().questions).toHaveLength(3);

		// Khảo sát luôn bắt buộc: không còn công tắc hay nút bỏ qua ở bản xem trước
		expect(
			container.querySelector('[data-testid="feedback-allow-skip-switch"]'),
		).toBeNull();
		expect(getDraft().allowSkip).toBe(false);
		const preview = container.querySelector(
			'[data-testid="feedback-live-preview"]',
		)?.textContent;
		expect(preview).toContain("Để sau");
		expect(preview).not.toContain("Bỏ qua");
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it("khóa dropdown đổi loại câu hỏi cũ và hiện banner guardrail khi responseCount > 0", () => {
		const draft = createEmptyDraft();
		draft.title = "Khảo sát giữa khóa";
		draft.questions = [
			{
				id: "q-persisted",
				type: "rating",
				label: "Mức độ hài lòng?",
				description: "",
				required: true,
				options: [],
				minLabel: "Thấp",
				maxLabel: "Cao",
				placeholder: "",
				maxLength: 1000,
			},
		];

		renderControlled(draft, {
			responseCount: 12,
			lockedQuestionIds: new Set(["q-persisted"]),
		});

		const banner = container.querySelector(
			'[data-testid="feedback-builder-guardrail-banner"]',
		);
		expect(banner?.textContent).toContain("12");
		const typeSelect = container.querySelector(
			'[data-testid="feedback-question-type-0"]',
		) as HTMLSelectElement;
		expect(typeSelect.disabled).toBe(true);
	});

	it("cho nhập mô tả mở đầu tới 2000 ký tự và báo lỗi khi vượt", () => {
		const draft = createEmptyDraft();
		draft.title = "Khảo sát";
		draft.description = "ả".repeat(2000);
		renderControlled(draft);

		const input = container.querySelector<HTMLTextAreaElement>(
			'[data-testid="feedback-description-input"]',
		);
		expect(input?.maxLength).toBe(2000);
		expect(container.textContent).toContain("2000/2000 ký tự");
		expect(validateFeedbackDraft(draft, false).ok).toBe(true);

		draft.description += "ả";
		expect(validateFeedbackDraft(draft, false).errors.description).toContain(
			"2000",
		);
	});

	it("bản xem trước cho mô tả cuộn cùng câu hỏi, giữ tiêu đề và nút gửi cố định", () => {
		act(() => {
			root.render(
				<FeedbackTestClient>
					<FeedbackLivePreview
						title="Khảo sát cuối khóa"
						description="Mô tả rất dài"
						allowSkip
						questions={[]}
					/>
				</FeedbackTestClient>,
			);
		});

		const scrollArea = container.querySelector(
			'[data-testid="feedback-preview-scroll-area"]',
		);
		expect(scrollArea?.textContent).toContain("Mô tả rất dài");
		expect(scrollArea?.textContent).not.toContain("Khảo sát cuối khóa");
		expect(scrollArea?.textContent).not.toContain("Gửi phản hồi");
	});

	it("validateFeedbackDraft cho phép nháp 0 câu nhưng chặn kích hoạt khi 0 câu", () => {
		const draft = createEmptyDraft();
		draft.title = "Bản nháp hợp lệ";

		expect(validateFeedbackDraft(draft, false).ok).toBe(true);
		const activeCheck = validateFeedbackDraft(draft, true);
		expect(activeCheck.ok).toBe(false);
		expect(activeCheck.errors.questionsBanner).toContain("1 câu hỏi");
	});
});
