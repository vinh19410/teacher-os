// @vitest-environment jsdom
import {
	type QuizAttemptMediaItem,
	SPEAKING_ANALYSIS_ERROR_CODES,
	SPEAKING_QUOTE_MAX,
	type SpeakingAnalysisPatchInput,
	type SpeakingAnalysisSkippedFile,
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
	parseMultiFileTranscriptSections,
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
		const analyzingSpinner = screen
			.getByTestId("speaking-transcript-loading")
			.querySelector("svg");
		expect(analyzingSpinner?.getAttribute("class")).toContain(
			"motion-reduce:animate-none",
		);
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

describe("SpeakingTranscriptPanel — multi-file", () => {
	const media3: QuizAttemptMediaItem[] = [
		{
			id: "qam-1",
			position: 1,
			name: "part1-intro.mp3",
			type: "audio/mpeg",
			size: 512 * 1024,
			uploadedAt: "2026-12-17T08:00:00.000Z",
		},
		{
			id: "qam-2",
			position: 3,
			name: "part2-long.wav",
			type: "audio/wav",
			size: 30 * 1024 * 1024,
			uploadedAt: "2026-12-17T08:01:00.000Z",
		},
		{
			id: "qam-3",
			position: 4,
			name: "part3-discussion.m4a",
			type: "audio/mp4",
			size: 2 * 1024 * 1024,
			uploadedAt: "2026-12-17T08:02:00.000Z",
		},
	];

	test("parseMultiFileTranscriptSections tách [File k], khớp skippedFiles theo mediaId/ordinal (không dùng raw position) và fallback khi thiếu header", () => {
		const normalText =
			"[File 1]\nHello world.\n\n[File 2]\nGood morning everyone.";
		const normal = parseMultiFileTranscriptSections(
			normalText,
			media3.slice(0, 2),
			undefined,
			"ready",
		);
		expect(normal.formatFallback).toBe(false);
		expect(normal.transcribedCount).toBe(2);
		expect(normal.skippedCount).toBe(0);
		expect(normal.sections[0]).toMatchObject({
			ordinal: 1,
			status: "ready",
			text: "Hello world.",
			contentStart: "[File 1]\n".length,
		});
		expect(normal.sections[1]).toMatchObject({
			ordinal: 2,
			status: "ready",
			text: "Good morning everyone.",
		});

		// Position không liên tục [1, 3, 4], ordinal=2 khớp qam-2 (mặc dù position=3)
		const skipped: SpeakingAnalysisSkippedFile[] = [
			{
				mediaId: "qam-other-id",
				position: 99,
				ordinal: 2,
				name: "part2-long.wav",
				size: 30 * 1024 * 1024,
				reason: "media_too_large",
			},
			{
				mediaId: "qam-3",
				position: 4,
				ordinal: 3,
				name: "part3-discussion.m4a",
				size: 2 * 1024 * 1024,
				reason: "failed",
			},
		];
		const partial = parseMultiFileTranscriptSections(
			"[File 1]\nWell, I live in Da Nang.",
			media3,
			skipped,
			"ready",
		);
		expect(partial.formatFallback).toBe(false);
		expect(partial.transcribedCount).toBe(1);
		expect(partial.skippedCount).toBe(2);
		expect(partial.retryableSkippedCount).toBe(1);
		expect(partial.sections[0]?.status).toBe("ready");
		expect(partial.sections[1]?.status).toBe("too_large");
		expect(partial.sections[2]?.status).toBe("error");
		expect(partial.sections[2]?.retryable).toBe(true);

		const fallback = parseMultiFileTranscriptSections(
			"Plain combined transcript without file headers.",
			media3.slice(0, 2),
			undefined,
			"ready",
		);
		expect(fallback.formatFallback).toBe(true);
	});

	test("render partial multi-file, nhảy Nghe, Thử lại file lỗi, badge File k, chặn bôi đen chéo file, highlight đúng offset và sao chép theo file", async () => {
		const transcriptText =
			"[File 1]\nI really enjoy go to the coffee shop.\n\n[File 3]\nPublic transport should be free.";
		const grammarStart = transcriptText.indexOf("enjoy go");
		const ideaStart = transcriptText.indexOf("Public transport");
		const skipped: SpeakingAnalysisSkippedFile[] = [
			{
				mediaId: "qam-2",
				position: 3,
				ordinal: 2,
				name: "part2-long.wav",
				size: 30 * 1024 * 1024,
				reason: "media_too_large",
			},
			{
				mediaId: "qam-failed-temp",
				position: 99,
				ordinal: 3,
				name: "part3-discussion.m4a",
				size: 2 * 1024 * 1024,
				reason: "failed",
			},
		];
		// Khi File 3 thực sự bị skip (không có [File 3]) ta dùng case 2 file ready + 1 file > 25MB hoặc 1 ready + 1 >25MB + 1 failed:
		// Để test cả 3 section (1 ready, 2 > 25 MB, 3 skipped-error + grammar/idea trên File 1/3) ta kiểm tra partial với File 1 & File 3 ready, File 2 > 25 MB; và 1 render riêng cho nút Thử lại file lỗi.
		const partialTwoReady = parseMultiFileTranscriptSections(
			transcriptText,
			media3,
			[skipped[0]!],
			"ready",
		);
		expect(partialTwoReady.transcribedCount).toBe(2);

		const onSelectMediaFile = vi.fn();
		const onTriggerAnalysis = vi.fn().mockResolvedValue(undefined);
		const onSaveChanges = vi.fn().mockResolvedValue(undefined);

		const writeTextMock = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText: writeTextMock },
			configurable: true,
		});

		const { rerender } = render(
			<SpeakingTranscriptPanel
				attemptId="att-multi-1"
				mediaItems={media3}
				onSelectMediaFile={onSelectMediaFile}
				analysis={buildView({
					transcript: transcriptText,
					wordCount: 14,
					skippedFiles: [skipped[0]!],
					grammarIssues: [
						buildGrammarIssue({
							id: "g-f1",
							quote: "enjoy go",
							start: grammarStart,
							end: grammarStart + "enjoy go".length,
						}),
					],
					ideaSuggestions: [
						buildIdeaSuggestion({
							id: "i-f3",
							targetQuote: "Public transport",
							start: ideaStart,
							end: ideaStart + "Public transport".length,
						}),
					],
				})}
				readOnly={false}
				feedbackLength={0}
				onTriggerAnalysis={onTriggerAnalysis}
				onSaveChanges={onSaveChanges}
				onInsertFeedback={vi.fn()}
			/>,
		);

		// Status badge partial + banner partial warning
		const badge = screen.getByTestId("speaking-transcript-status-badge");
		expect(badge.getAttribute("data-partial")).toBe("true");
		expect(badge.textContent).toContain("Đã phân tích (2/3 file)");
		expect(
			screen.getByTestId("speaking-transcript-partial-warning"),
		).toBeTruthy();

		// 3 sections & headers mang data-transcript-chrome="true" + select-none
		const sections = screen.getAllByTestId("speaking-transcript-file-section");
		expect(sections).toHaveLength(3);
		const headers = screen.getAllByTestId("speaking-transcript-file-header");
		expect(headers).toHaveLength(3);
		for (const h of headers) {
			expect(h.getAttribute("data-transcript-chrome")).toBe("true");
			expect(h.className).toContain("select-none");
		}
		expect(
			screen.getByTestId("speaking-transcript-file-warning").textContent,
		).toContain("30 MB");

		// Bấm Nghe trên File 3 -> gọi onSelectMediaFile(2)
		const playBtns = screen.getAllByTestId("speaking-transcript-play-file-btn");
		fireEvent.click(playBtns[2]!);
		expect(onSelectMediaFile).toHaveBeenCalledWith(2);

		// Badge File k trên thẻ grammar & idea
		const itemBadges = screen.getAllByTestId("speaking-item-file-badge");
		expect(itemBadges.map((el) => el.textContent)).toContain("File 1");
		fireEvent.click(screen.getByTestId("speaking-suggestions-tab-idea"));
		expect(
			screen
				.getAllByTestId("speaking-item-file-badge")
				.map((el) => el.textContent),
		).toContain("File 3");

		// Bôi đen xuyên File 1 -> File 3: báo lỗi alert và vô hiệu hoá nút Thêm ghi chú
		const body = screen.getByTestId("speaking-transcript-body");
		const f1Text = within(sections[0]!).getByText(/coffee shop/).firstChild!;
		const f3Text = within(sections[2]!).getByText(/should be free/).firstChild!;
		vi.spyOn(window, "getSelection").mockReturnValue({
			rangeCount: 1,
			isCollapsed: false,
			getRangeAt: () =>
				({
					startContainer: f1Text,
					startOffset: 0,
					endContainer: f3Text,
					endOffset: 5,
				}) as unknown as Range,
			removeAllRanges: vi.fn(),
		} as unknown as Selection);
		fireEvent.mouseUp(body);
		expect(screen.getByRole("alert").textContent).toBe(
			"Vui lòng chỉ bôi đen văn bản trong cùng một file bài nói.",
		);
		expect(
			(
				screen.getByTestId(
					"speaking-transcript-add-highlight-btn",
				) as HTMLButtonElement
			).disabled,
		).toBe(true);

		// Bôi đen trong cùng File 3 ("be free"): offset chính xác vào transcriptText & lưu highlight
		const beFreeStr = "be free";
		const f3NodeText = f3Text.textContent ?? "";
		const localIdx = f3NodeText.indexOf(beFreeStr);
		expect(localIdx).toBeGreaterThanOrEqual(0);
		vi.spyOn(window, "getSelection").mockReturnValue({
			rangeCount: 1,
			isCollapsed: false,
			getRangeAt: () =>
				({
					startContainer: f3Text,
					startOffset: localIdx,
					endContainer: f3Text,
					endOffset: localIdx + beFreeStr.length,
				}) as unknown as Range,
			removeAllRanges: vi.fn(),
		} as unknown as Selection);
		fireEvent.mouseUp(body);
		const addBtn = screen.getByTestId(
			"speaking-transcript-add-highlight-btn",
		) as HTMLButtonElement;
		expect(addBtn.disabled).toBe(false);
		fireEvent.click(addBtn);

		const form = screen.getByTestId("speaking-transcript-highlight-form");
		fireEvent.change(within(form).getByLabelText(/Cách sửa/), {
			target: { value: "be free of charge" },
		});
		fireEvent.click(screen.getByTestId("speaking-transcript-form-save-btn"));
		await vi.waitFor(() => {
			expect(onSaveChanges).toHaveBeenCalledTimes(1);
		});
		const savedGrammar = onSaveChanges.mock.calls[0]?.[0]?.grammarIssues?.[1];
		expect(savedGrammar).toMatchObject({
			quote: "be free",
			start: transcriptText.indexOf("be free"),
			end: transcriptText.indexOf("be free") + "be free".length,
			source: "teacher",
		});

		// Sao chép theo từng file
		fireEvent.click(screen.getByTestId("speaking-transcript-copy-btn"));
		await vi.waitFor(() => {
			expect(writeTextMock).toHaveBeenCalledTimes(1);
		});
		const copied = writeTextMock.mock.calls[0]?.[0] as string;
		expect(copied).toContain(
			"[File 1: part1-intro.mp3]\nI really enjoy go to the coffee shop.",
		);
		expect(copied).toContain(
			"[File 2: part2-long.wav — Không có transcript: vượt quá giới hạn 25 MB]",
		);
		expect(copied).toContain(
			"[File 3: part3-discussion.m4a]\nPublic transport should be free.",
		);

		// Nút "Thử lại file lỗi" khi có file skipped retryable (failed)
		rerender(
			<SpeakingTranscriptPanel
				attemptId="att-multi-2"
				mediaItems={media3}
				onSelectMediaFile={onSelectMediaFile}
				analysis={buildView({
					transcript: "[File 1]\nHello world.",
					wordCount: 2,
					skippedFiles: [
						skipped[0]!,
						{
							mediaId: "qam-3",
							position: 4,
							ordinal: 3,
							name: "part3-discussion.m4a",
							size: 2 * 1024 * 1024,
							reason: "failed",
						},
					],
					grammarIssues: [],
					ideaSuggestions: [],
				})}
				readOnly={false}
				feedbackLength={0}
				onTriggerAnalysis={onTriggerAnalysis}
				onSaveChanges={onSaveChanges}
				onInsertFeedback={vi.fn()}
			/>,
		);
		expect(
			screen.getByTestId("speaking-transcript-status-badge").textContent,
		).toContain("Đã phân tích (1/3 file)");
		const localRetryBtn = screen.getByRole("button", {
			name: "Thử lại phân tích File 3: part3-discussion.m4a",
		});
		expect(localRetryBtn).toBeTruthy();
		fireEvent.click(localRetryBtn);
		expect(onTriggerAnalysis).toHaveBeenCalledWith("full");

		fireEvent.click(screen.getByTestId("speaking-transcript-retry-failed-btn"));
		expect(onTriggerAnalysis).toHaveBeenCalledTimes(2);
		expect(onTriggerAnalysis).toHaveBeenLastCalledWith("full");
	});

	test("bôi đen tới cuối dòng trong File 1 (endContainer là element cha, boundary === null) vẫn giữ đúng span trong File 1 không báo lỗi xuyên file", async () => {
		const media2 = media3.slice(0, 2).map((item, idx) => ({
			...item,
			position: idx,
			size: 512 * 1024,
		}));
		const transcriptText =
			"[File 1]\nHello world from file one.\n\n[File 2]\nSecond file starts here.";
		const onSaveChanges = vi.fn().mockResolvedValue(undefined);

		render(
			<SpeakingTranscriptPanel
				attemptId="att-multi-boundary"
				mediaItems={media2}
				analysis={buildView({
					transcript: transcriptText,
					wordCount: 9,
					grammarIssues: [],
					ideaSuggestions: [],
				})}
				readOnly={false}
				feedbackLength={0}
				onTriggerAnalysis={vi.fn().mockResolvedValue(undefined)}
				onSaveChanges={onSaveChanges}
				onInsertFeedback={vi.fn()}
			/>,
		);

		const sections = screen.getAllByTestId("speaking-transcript-file-section");
		expect(sections).toHaveLength(2);
		const section1 = sections[0]!;
		const f1Span = section1.querySelector("[data-start]")!;
		const f1TextNode = f1Span.firstChild!;
		const f1Wrapper = f1Span.parentElement!;
		const body = screen.getByTestId("speaking-transcript-body");

		// Case 1: triple-click / kéo hết dòng khiến endContainer là wrapper <div> bao ngoài đoạn File 1 (boundary === null)
		vi.spyOn(window, "getSelection").mockReturnValue({
			rangeCount: 1,
			isCollapsed: false,
			getRangeAt: () =>
				({
					startContainer: f1TextNode,
					startOffset: 0,
					endContainer: f1Wrapper,
					endOffset: f1Wrapper.childNodes.length,
				}) as unknown as Range,
			removeAllRanges: vi.fn(),
		} as unknown as Selection);
		fireEvent.mouseUp(body);

		expect(screen.queryByRole("alert")).toBeNull();
		const addBtn = screen.getByTestId(
			"speaking-transcript-add-highlight-btn",
		) as HTMLButtonElement;
		expect(addBtn.disabled).toBe(false);
		const selBar = screen.getByTestId("speaking-transcript-selection-bar");
		expect(selBar.textContent).toContain("Hello world from file one.");
		expect(selBar.textContent).not.toContain("Second file");

		// Case 2: endContainer là chính phần tử section1 tại cuối childNodes (boundary === null)
		vi.spyOn(window, "getSelection").mockReturnValue({
			rangeCount: 1,
			isCollapsed: false,
			getRangeAt: () =>
				({
					startContainer: f1TextNode,
					startOffset: 0,
					endContainer: section1,
					endOffset: section1.childNodes.length,
				}) as unknown as Range,
			removeAllRanges: vi.fn(),
		} as unknown as Selection);
		fireEvent.mouseUp(body);

		expect(screen.queryByRole("alert")).toBeNull();
		expect(addBtn.disabled).toBe(false);
		expect(selBar.textContent).toContain("Hello world from file one.");

		fireEvent.click(addBtn);
		const form = screen.getByTestId("speaking-transcript-highlight-form");
		fireEvent.change(within(form).getByLabelText(/Cách sửa/), {
			target: { value: "Hello everyone from file one." },
		});
		fireEvent.click(screen.getByTestId("speaking-transcript-form-save-btn"));
		await vi.waitFor(() => {
			expect(onSaveChanges).toHaveBeenCalledTimes(1);
		});
		const expectedStart = transcriptText.indexOf("Hello world from file one.");
		expect(onSaveChanges.mock.calls[0]?.[0]?.grammarIssues?.[0]).toMatchObject({
			quote: "Hello world from file one.",
			start: expectedStart,
			end: expectedStart + "Hello world from file one.".length,
			source: "teacher",
		});
	});
});
