// @vitest-environment jsdom
import {
	SPEAKING_ANALYSIS_ERROR_CODES,
	SPEAKING_QUOTE_MAX,
	type SpeakingAnalysisPatchInput,
	type SpeakingGrammarIssue,
	type SpeakingIdeaSuggestion,
	type SpeakingTranscriptAnalysisView,
} from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
	SpeakingTranscriptPanel,
	type SpeakingTranscriptPanelProps,
} from "./speaking-transcript-panel";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const SAMPLE_TRANSCRIPT =
	"In my free time, I really enjoy go to the coffee shop with my friends yesterday.";

function buildGrammarIssue(
	overrides?: Partial<SpeakingGrammarIssue>,
): SpeakingGrammarIssue {
	const quote = overrides?.quote ?? "enjoy go";
	const rawStart =
		overrides?.start !== undefined
			? overrides.start
			: SAMPLE_TRANSCRIPT.indexOf(quote);
	const start = rawStart !== null && rawStart >= 0 ? rawStart : null;
	const end =
		overrides?.end !== undefined
			? overrides.end
			: start !== null
				? start + quote.length
				: null;
	return {
		id: "g-ai-1",
		category: "grammar",
		quote,
		start,
		end,
		correction: "enjoy going",
		explanation: "Sau enjoy cần dùng V-ing.",
		source: "ai",
		...overrides,
	};
}

function buildIdeaSuggestion(
	overrides?: Partial<SpeakingIdeaSuggestion>,
): SpeakingIdeaSuggestion {
	const targetQuote =
		overrides && "targetQuote" in overrides
			? (overrides.targetQuote ?? null)
			: "the coffee shop";
	const idx = targetQuote ? SAMPLE_TRANSCRIPT.indexOf(targetQuote) : -1;
	return {
		id: "i-ai-1",
		category: "expand",
		title: "Thêm cảm xúc cá nhân",
		currentGap: "Chưa giải thích lý do yêu thích.",
		suggestion: "Nêu cảm giác thư giãn khi trò chuyện cùng bạn bè.",
		samplePhrase: "It helps me unwind after a long week.",
		targetQuote,
		start: idx >= 0 ? idx : null,
		end: idx >= 0 && targetQuote ? idx + targetQuote.length : null,
		source: "ai",
		...overrides,
	};
}

function buildView(
	overrides?: Partial<SpeakingTranscriptAnalysisView>,
): SpeakingTranscriptAnalysisView {
	const nowIso = "2026-12-14T10:00:00.000Z";
	return {
		status: "ready",
		transcript: SAMPLE_TRANSCRIPT,
		wordCount: 16,
		grammarIssues: [buildGrammarIssue()],
		ideaSuggestions: [buildIdeaSuggestion()],
		errorCode: null,
		transcribeModel: "gpt-4o-transcribe",
		analysisModel: "gpt-6-luna",
		startedAt: nowIso,
		completedAt: nowIso,
		updatedAt: nowIso,
		...overrides,
	};
}

function renderPanel(overrides?: Partial<SpeakingTranscriptPanelProps>) {
	const onTriggerAnalysis = vi.fn(async () => {});
	const onSaveChanges = vi.fn(async (_patch: SpeakingAnalysisPatchInput) => {});
	const onInsertFeedback = vi.fn(() => ({ inserted: true, truncated: false }));
	const utils = render(
		<SpeakingTranscriptPanel
			attemptId="att-1"
			analysis={buildView()}
			readOnly={false}
			onTriggerAnalysis={onTriggerAnalysis}
			onSaveChanges={onSaveChanges}
			onInsertFeedback={onInsertFeedback}
			{...overrides}
		/>,
	);
	return {
		...utils,
		onTriggerAnalysis,
		onSaveChanges,
		onInsertFeedback,
	};
}

describe("SpeakingTranscriptPanel", () => {
	test("render đúng mọi trạng thái UI: idle, loading-transcribing, loading-analyzing (không text & progressive), ready (<15 từ, 0 lỗi), failed (retryable & non-retryable), read-only", () => {
		// 1. idle (editable vs readonly)
		const idleEditable = renderPanel({ analysis: null, readOnly: false });
		expect(
			screen
				.getByTestId("speaking-transcript-panel")
				.getAttribute("data-status"),
		).toBe("idle");
		expect(screen.getByTestId("speaking-transcript-start-btn")).toBeTruthy();
		fireEvent.click(screen.getByTestId("speaking-transcript-start-btn"));
		expect(idleEditable.onTriggerAnalysis).toHaveBeenCalledWith("full");
		cleanup();

		renderPanel({ analysis: null, readOnly: true });
		expect(screen.queryByTestId("speaking-transcript-start-btn")).toBeNull();
		expect(
			screen.getByTestId("speaking-transcript-readonly-notice"),
		).toBeTruthy();
		cleanup();

		// 2. loading-transcribing
		renderPanel({
			analysis: buildView({
				status: "processing",
				transcript: "",
				wordCount: 0,
			}),
		});
		const loadingTrans = screen.getByTestId("speaking-transcript-loading");
		expect(loadingTrans.getAttribute("data-phase")).toBe("transcribing");
		cleanup();

		// 3. loading-analyzing without text vs progressive disclosure with text
		renderPanel({
			analysis: buildView({
				status: "transcribed",
				transcript: "",
				wordCount: 0,
				grammarIssues: [],
				ideaSuggestions: [],
			}),
		});
		expect(
			screen
				.getByTestId("speaking-transcript-loading")
				.getAttribute("data-phase"),
		).toBe("analyzing");
		cleanup();

		renderPanel({
			analysis: buildView({
				status: "transcribed",
				grammarIssues: [],
				ideaSuggestions: [],
			}),
		});
		expect(screen.getByTestId("speaking-transcript-body")).toBeTruthy();
		expect(screen.getByTestId("speaking-transcript-copy-btn")).toBeTruthy();
		expect(
			(
				screen.getByTestId(
					"speaking-suggestions-tab-grammar",
				) as HTMLButtonElement
			).disabled,
		).toBe(true);
		cleanup();

		// 4. ready với 0 grammar & >= 1 idea -> smart default mở tab Mở rộng ý
		renderPanel({
			analysis: buildView({
				grammarIssues: [],
				ideaSuggestions: [
					buildIdeaSuggestion({ targetQuote: null, start: null, end: null }),
				],
			}),
		});
		expect(
			screen
				.getByTestId("speaking-suggestions-tab-idea")
				.getAttribute("aria-selected"),
		).toBe("true");
		fireEvent.click(screen.getByTestId("speaking-suggestions-tab-grammar"));
		expect(screen.getByTestId("speaking-grammar-empty")).toBeTruthy();
		cleanup();

		// 5. ready với < 15 từ -> short speech banner
		renderPanel({
			analysis: buildView({
				transcript: "Hello my name is Minh.",
				wordCount: 5,
				grammarIssues: [],
				ideaSuggestions: [],
			}),
		});
		expect(screen.getByTestId("speaking-transcript-short-banner")).toBeTruthy();
		expect(
			screen.getByTestId("speaking-transcript-word-count").textContent,
		).toBe("5 từ");
		cleanup();

		// 6. failed non-retryable (MEDIA_TOO_LARGE, UNSUPPORTED_MEDIA, DISABLED, NO_AUDIO_TRACK, AUDIO_EXTRACT_FAILED, AUDIO_TOO_LARGE) -> ẩn retry btn & không dùng role=alert
		for (const { code, text } of [
			{
				code: SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
				text: "vượt quá giới hạn 25 MB",
			},
			{
				code: SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA,
				text: "Định dạng tệp bài nói hiện chưa được hỗ trợ chuyển văn bản tự động. Vui lòng dùng trình phát phía trên hoặc tải tệp về để chấm.",
			},
			{
				code: SPEAKING_ANALYSIS_ERROR_CODES.NO_AUDIO_TRACK,
				text: "Tệp video bài nộp không có âm thanh nên không thể tách audio và tạo transcript tự động. Vui lòng kiểm tra trực tiếp tệp bài nói qua trình phát phía trên.",
			},
			{
				code: SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED,
				text: "Không thể tách phần âm thanh từ tệp video này (tệp có thể bị lỗi hoặc codec chưa hỗ trợ). Vui lòng xem hoặc tải tệp gốc qua trình phát phía trên để chấm thủ công.",
			},
			{
				code: SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_TOO_LARGE,
				text: "Phần âm thanh của bài nói (sau khi tách khỏi video) vẫn vượt quá giới hạn 25 MB để tạo transcript tự động. Vui lòng nghe trực tiếp bài nói qua trình phát phía trên để chấm.",
			},
			{
				code: SPEAKING_ANALYSIS_ERROR_CODES.DISABLED,
				text: "chưa được cấu hình cho hệ thống",
			},
		]) {
			renderPanel({
				analysis: buildView({
					status: "failed",
					transcript: "",
					wordCount: 0,
					errorCode: code,
					grammarIssues: [],
					ideaSuggestions: [],
				}),
			});
			const errBox = screen.getByTestId("speaking-transcript-error");
			expect(errBox.getAttribute("data-error-code")).toBe(code);
			expect(errBox.getAttribute("data-retryable")).toBe("false");
			expect(errBox.getAttribute("role")).toBeNull();
			expect(errBox.textContent).toContain(text);
			expect(screen.queryByTestId("speaking-transcript-retry-btn")).toBeNull();
			if (
				code === SPEAKING_ANALYSIS_ERROR_CODES.NO_AUDIO_TRACK ||
				code === SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED ||
				code === SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_TOO_LARGE
			) {
				const dot = screen
					.getByTestId("speaking-transcript-status-badge")
					.querySelector("span.rounded-full");
				expect(dot?.className).toContain("bg-warn");
			}
			cleanup();
		}

		// 6b. loading-transcribing với mediaIsVideo = true hiển thị copy tách âm thanh
		renderPanel({
			mediaIsVideo: true,
			analysis: buildView({
				status: "processing",
				transcript: "",
				wordCount: 0,
				grammarIssues: [],
				ideaSuggestions: [],
			}),
		});
		expect(
			screen.getByTestId("speaking-transcript-status-badge").textContent,
		).toContain("Đang tách âm thanh…");
		expect(
			screen.getByTestId("speaking-transcript-loading").textContent,
		).toContain("1. Tách âm thanh từ video & chuyển thành văn bản");
		cleanup();

		// 7. failed retryable với partial transcript -> giữ transcript, Copy, selection bar & nút Thử phân tích lại
		const partialFail = renderPanel({
			analysis: buildView({
				status: "failed",
				errorCode: SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT,
				grammarIssues: [],
				ideaSuggestions: [],
			}),
		});
		expect(
			screen.getByTestId("speaking-transcript-error").getAttribute("role"),
		).toBe("alert");
		expect(screen.getByTestId("speaking-transcript-body")).toBeTruthy();
		expect(screen.getByTestId("speaking-transcript-copy-btn")).toBeTruthy();
		fireEvent.click(screen.getByTestId("speaking-transcript-retry-btn"));
		expect(partialFail.onTriggerAnalysis).toHaveBeenCalledWith("reanalyze");
		cleanup();

		// 8. read-only mode
		renderPanel({ readOnly: true });
		expect(
			screen
				.getByTestId("speaking-transcript-panel")
				.getAttribute("data-readonly"),
		).toBe("true");
		expect(
			screen.getByTestId("speaking-transcript-readonly-notice"),
		).toBeTruthy();
		expect(
			screen.queryByTestId("speaking-transcript-selection-bar"),
		).toBeNull();
		expect(
			screen.queryByTestId("speaking-transcript-reanalyze-btn"),
		).toBeNull();
		expect(screen.queryByTestId("speaking-grammar-edit-btn")).toBeNull();
		expect(screen.queryByTestId("speaking-grammar-delete-btn")).toBeNull();
		expect(
			(screen.getByTestId("speaking-grammar-insert-btn") as HTMLButtonElement)
				.disabled,
		).toBe(true);
	});

	test("render 4-channel overlap, <sup data-at aria-hidden>, live-status duy nhất và điều hướng 2 chiều bằng chuột + bàn phím", () => {
		// Giao cắt giữa grammar "enjoy go to the" và idea "go to the coffee"
		const grammarOverlap = buildGrammarIssue({
			id: "g-ov",
			quote: "enjoy go to the",
		});
		const ideaOverlap = buildIdeaSuggestion({
			id: "i-ov",
			targetQuote: "go to the coffee",
		});
		renderPanel({
			analysis: buildView({
				grammarIssues: [grammarOverlap],
				ideaSuggestions: [ideaOverlap],
			}),
		});

		expect(
			screen.getAllByTestId("speaking-transcript-live-status"),
		).toHaveLength(1);
		const live = screen.getByTestId("speaking-transcript-live-status");
		expect(live.getAttribute("aria-live")).toBe("polite");

		const body = screen.getByTestId("speaking-transcript-body");
		expect(body.getAttribute("lang")).toBe("en");
		const overlapEl = body.querySelector('[data-overlap="true"]');
		expect(overlapEl).toBeTruthy();
		const sups = body.querySelectorAll("sup[data-at][aria-hidden='true']");
		expect(sups).toHaveLength(2);
		expect(Array.from(sups).map((s) => s.textContent)).toEqual(["G1", "Ý1"]);

		// Tab keyboard ArrowRight -> chuyển sang tab Mở rộng ý, ArrowLeft -> quay lại Ngữ pháp
		const grammarTab = screen.getByTestId("speaking-suggestions-tab-grammar");
		const ideaTab = screen.getByTestId("speaking-suggestions-tab-idea");
		grammarTab.focus();
		fireEvent.keyDown(grammarTab, { key: "ArrowRight" });
		expect(ideaTab.getAttribute("aria-selected")).toBe("true");
		expect(screen.getByTestId("speaking-panel-idea")).toBeTruthy();

		// Bấm nút Ý1 trên thẻ -> nhảy active mark bên transcript
		fireEvent.click(screen.getByTestId("speaking-idea-jump-btn"));
		const ideaMark = screen
			.getAllByTestId("speaking-idea-mark")
			.find((m) => m.getAttribute("data-item-id") === "i-ov");
		expect(ideaMark?.getAttribute("data-active")).toBe("true");

		// Nhấn Enter trên grammar mark -> chuyển về tab Grammar và active card
		const grammarMark = screen.getAllByTestId("speaking-grammar-mark")[0]!;
		fireEvent.keyDown(grammarMark, { key: "Enter" });
		expect(grammarTab.getAttribute("aria-selected")).toBe("true");
		expect(
			screen.getByTestId("speaking-grammar-card").getAttribute("data-active"),
		).toBe("true");
	});

	test("bôi đen trên transcript để tạo Grammar & Idea mới, validation (rỗng, >300 ký tự, trùng lặp), và thêm Ý tưởng toàn bài", async () => {
		const { onSaveChanges } = renderPanel();
		const body = screen.getByTestId("speaking-transcript-body");
		const targetSpan = Array.from(body.querySelectorAll("[data-start]")).find(
			(el) => el.textContent?.includes("with my friends"),
		);
		expect(targetSpan).toBeTruthy();
		const textNode = targetSpan!.firstChild!;
		const localIdx = (textNode.textContent ?? "").indexOf("friends");

		// 1. Selection hợp lệ ("friends")
		const fakeRange = {
			startContainer: textNode,
			startOffset: localIdx,
			endContainer: textNode,
			endOffset: localIdx + "friends".length,
		} as unknown as Range;
		vi.spyOn(window, "getSelection").mockReturnValue({
			rangeCount: 1,
			isCollapsed: false,
			getRangeAt: () => fakeRange,
			removeAllRanges: vi.fn(),
		} as unknown as Selection);

		fireEvent.mouseUp(body);
		const addBtn = screen.getByTestId(
			"speaking-transcript-add-highlight-btn",
		) as HTMLButtonElement;
		expect(addBtn.disabled).toBe(false);

		fireEvent.click(addBtn);
		const form = screen.getByTestId("speaking-transcript-highlight-form");
		expect(form.textContent).toContain("friends");

		// Validation khi bỏ trống cả correction & explanation
		fireEvent.click(screen.getByTestId("speaking-transcript-form-save-btn"));
		expect(screen.getByRole("alert").textContent).toContain(
			"Vui lòng nhập ít nhất Cách sửa hoặc Giải thích",
		);
		expect(onSaveChanges).not.toHaveBeenCalled();

		// Lưu Grammar mới
		fireEvent.change(within(form).getByLabelText(/Cách sửa/), {
			target: { value: "close friends" },
		});
		fireEvent.click(screen.getByTestId("speaking-transcript-form-save-btn"));
		await vi.waitFor(() => {
			expect(onSaveChanges).toHaveBeenCalledTimes(1);
		});
		const savedGrammarCall = onSaveChanges.mock.calls[0]?.[0];
		expect(savedGrammarCall?.grammarIssues).toHaveLength(2);
		expect(savedGrammarCall?.grammarIssues?.[1]?.source).toBe("teacher");
		expect(savedGrammarCall?.grammarIssues?.[1]?.quote).toBe("friends");

		// 2. Mở form từ đoạn trùng với lỗi Grammar G1 ("enjoy go") -> báo overlap & disable Lưu
		const overlapSpan = screen.getAllByTestId("speaking-grammar-mark")[0]!;
		const overlapNode = overlapSpan.firstChild!;
		const overlapRange = {
			startContainer: overlapNode,
			startOffset: 0,
			endContainer: overlapNode,
			endOffset: "enjoy".length,
		} as unknown as Range;
		vi.spyOn(window, "getSelection").mockReturnValue({
			rangeCount: 1,
			isCollapsed: false,
			getRangeAt: () => overlapRange,
			removeAllRanges: vi.fn(),
		} as unknown as Selection);
		fireEvent.mouseUp(body);
		fireEvent.click(
			screen.getByTestId("speaking-transcript-add-highlight-btn"),
		);
		expect(screen.getByRole("alert").textContent).toContain("trùng với mục G1");
		expect(
			(
				screen.getByTestId(
					"speaking-transcript-form-save-btn",
				) as HTMLButtonElement
			).disabled,
		).toBe(true);

		// Chuyển qua tab Idea trong form (không trùng Idea -> cho lưu!)
		fireEvent.click(screen.getByTestId("speaking-transcript-type-idea-btn"));
		const ideaForm = screen.getByTestId("speaking-transcript-highlight-form");
		fireEvent.change(within(ideaForm).getByLabelText(/Tiêu đề \/ Điểm ý/), {
			target: { value: "Ý neo trên đoạn văn" },
		});
		fireEvent.change(within(ideaForm).getByLabelText(/Gợi ý mở rộng/), {
			target: { value: "Nói rõ tần suất gặp bạn bè." },
		});
		fireEvent.click(screen.getByTestId("speaking-transcript-form-save-btn"));
		await vi.waitFor(() => {
			expect(onSaveChanges).toHaveBeenCalledTimes(2);
		});
		const savedIdeaCall = onSaveChanges.mock.calls[1]?.[0];
		expect(savedIdeaCall?.ideaSuggestions?.[1]?.targetQuote).toBe("enjoy");
		expect(savedIdeaCall?.ideaSuggestions?.[1]?.source).toBe("teacher");

		// 3. Selection quá > 300 ký tự -> hiện alert lỗi ngay ở selection bar
		const longTranscript = `${SAMPLE_TRANSCRIPT} ${"extra ".repeat(60).trim()}`;
		renderPanel({
			analysis: buildView({
				transcript: longTranscript,
				wordCount: 76,
				grammarIssues: [],
				ideaSuggestions: [],
			}),
		});
		const allBodies = screen.getAllByTestId("speaking-transcript-body");
		const longBody = allBodies[allBodies.length - 1]!;
		const longSpan = longBody.querySelector("[data-start='0']")!;
		const longNode = longSpan.firstChild!;
		const longRange = {
			startContainer: longNode,
			startOffset: 0,
			endContainer: longNode,
			endOffset: SPEAKING_QUOTE_MAX + 10,
		} as unknown as Range;
		vi.spyOn(window, "getSelection").mockReturnValue({
			rangeCount: 1,
			isCollapsed: false,
			getRangeAt: () => longRange,
			removeAllRanges: vi.fn(),
		} as unknown as Selection);
		fireEvent.mouseUp(longBody);
		const longAlerts = screen
			.getAllByRole("alert")
			.filter((el) => el.textContent?.includes("300 ký tự"));
		expect(longAlerts.length).toBeGreaterThan(0);

		// 4. + Thêm gợi ý ý tưởng toàn bài ở tab Mở rộng ý (trên panel đầu)
		const ideaTabs = screen.getAllByTestId("speaking-suggestions-tab-idea");
		fireEvent.click(ideaTabs[0]!);
		fireEvent.click(screen.getAllByTestId("speaking-idea-add-btn")[0]!);
		const wholeForm = screen.getByTestId("speaking-idea-whole-form");
		fireEvent.change(within(wholeForm).getByLabelText(/Tiêu đề \/ Điểm ý/), {
			target: { value: "Kết bài tự nhiên" },
		});
		fireEvent.change(within(wholeForm).getByLabelText(/Gợi ý mở rộng/), {
			target: { value: "Tóm lại cảm nhận chung sau buổi đi chơi." },
		});
		fireEvent.click(screen.getByTestId("speaking-idea-whole-save-btn"));
		await vi.waitFor(() => {
			expect(onSaveChanges).toHaveBeenCalledTimes(3);
		});
		expect(
			onSaveChanges.mock.calls[2]?.[0]?.ideaSuggestions?.[1]?.targetQuote,
		).toBeNull();
	});

	test("sửa / xoá inline, hộp xác nhận Phân tích lại khi có ghi chú GV, và Chèn vào nhận xét kèm giới hạn 5.000 ký tự", async () => {
		const { onSaveChanges, onTriggerAnalysis, onInsertFeedback, rerender } =
			renderPanel({
				analysis: buildView({
					grammarIssues: [buildGrammarIssue({ id: "g-ai-1", source: "ai" })],
					ideaSuggestions: [
						buildIdeaSuggestion({ id: "i-ai-1", source: "ai" }),
					],
				}),
			});

		// Chỉ có AI notes -> Phân tích lại chạy thẳng không cần xác nhận
		fireEvent.click(screen.getByTestId("speaking-transcript-reanalyze-btn"));
		expect(
			screen.queryByTestId("speaking-transcript-reanalyze-confirm"),
		).toBeNull();
		expect(onTriggerAnalysis).toHaveBeenCalledWith("reanalyze");

		// Bấm Chèn vào nhận xét trên thẻ Grammar
		fireEvent.click(screen.getByTestId("speaking-grammar-insert-btn"));
		expect(onInsertFeedback).toHaveBeenCalledWith(
			'- Ngữ pháp: "enjoy go" → "enjoy going" (Sau enjoy cần dùng V-ing.)',
		);

		// Bấm Sửa thẻ Grammar -> Escape đóng form -> Mở lại và Lưu
		fireEvent.click(screen.getByTestId("speaking-grammar-edit-btn"));
		const card = screen.getByTestId("speaking-grammar-card");
		fireEvent.keyDown(within(card).getByLabelText(/Cách sửa/), {
			key: "Escape",
		});
		expect(within(card).queryByLabelText(/Cách sửa/)).toBeNull();

		fireEvent.click(screen.getByTestId("speaking-grammar-edit-btn"));
		fireEvent.change(within(card).getByLabelText(/Cách sửa/), {
			target: { value: "really enjoy going" },
		});
		fireEvent.click(within(card).getByRole("button", { name: "Lưu" }));
		await vi.waitFor(() => {
			expect(onSaveChanges).toHaveBeenCalledWith({
				grammarIssues: [
					expect.objectContaining({
						id: "g-ai-1",
						correction: "really enjoy going",
						source: "teacher",
					}),
				],
			});
		});

		// Xoá inline thẻ Grammar
		fireEvent.click(screen.getByTestId("speaking-grammar-delete-btn"));
		fireEvent.click(screen.getByTestId("speaking-grammar-delete-confirm-btn"));
		await vi.waitFor(() => {
			expect(onSaveChanges).toHaveBeenCalledWith({ grammarIssues: [] });
		});

		// Khi có ghi chú teacher -> Phân tích lại mở hộp xác nhận
		rerender(
			<SpeakingTranscriptPanel
				attemptId="att-1"
				analysis={buildView({
					grammarIssues: [buildGrammarIssue({ source: "teacher" })],
				})}
				readOnly={false}
				feedbackLength={5000}
				onTriggerAnalysis={onTriggerAnalysis}
				onSaveChanges={onSaveChanges}
				onInsertFeedback={onInsertFeedback}
			/>,
		);

		expect(screen.getByTestId("speaking-feedback-limit-note")).toBeTruthy();
		expect(
			(screen.getByTestId("speaking-grammar-insert-btn") as HTMLButtonElement)
				.disabled,
		).toBe(true);

		fireEvent.click(screen.getByTestId("speaking-transcript-reanalyze-btn"));
		expect(
			screen.getByTestId("speaking-transcript-reanalyze-confirm"),
		).toBeTruthy();
		fireEvent.click(
			screen.getByTestId("speaking-transcript-reanalyze-confirm-btn"),
		);
		expect(onTriggerAnalysis).toHaveBeenCalledTimes(2);
	});
});
