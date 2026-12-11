// @vitest-environment jsdom
import {
	COMMENT_SUGGESTION_ERROR_CODES,
	type CommentSuggestionResponse,
} from "@teacher-os/api/contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { HttpError } from "@/lib/kernel-load-state";
import {
	AiCommentSuggester,
	appendSuggestedComment,
} from "./ai-comment-suggester";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("AiCommentSuggester (#1180)", () => {
	test("gọi gợi ý mặc định (Ngắn gọn / Tiếng Việt), đổi chip Tone + Ngôn ngữ và Tạo lại", async () => {
		const onSuggest = vi.fn(
			async ({ tone, language }): Promise<CommentSuggestionResponse> => ({
				comment: `Gợi ý [${tone}/${language}]`,
				tone,
				language,
				model: "fake-v1",
				truncated: false,
			}),
		);
		const onCommit = vi.fn();

		render(
			<AiCommentSuggester
				currentComment=""
				maxLength={2000}
				onSuggest={onSuggest}
				onCommitComment={onCommit}
			/>,
		);

		fireEvent.click(screen.getByTestId("ai-comment-suggest-btn"));
		await waitFor(() => {
			expect(screen.getByTestId("ai-comment-preview-text").textContent).toBe(
				"Gợi ý [concise/vi]",
			);
		});
		expect(onSuggest).toHaveBeenCalledTimes(1);
		expect(onSuggest).toHaveBeenLastCalledWith(
			expect.objectContaining({ tone: "concise", language: "vi" }),
		);

		// Đổi chip Tone -> Khích lệ, Ngôn ngữ -> Song ngữ rồi bấm Tạo lại
		fireEvent.click(screen.getByTestId("ai-comment-tone-encouraging"));
		fireEvent.click(screen.getByTestId("ai-comment-lang-bilingual"));
		fireEvent.click(screen.getByTestId("ai-comment-regenerate-btn"));

		await waitFor(() => {
			expect(screen.getByTestId("ai-comment-preview-text").textContent).toBe(
				"Gợi ý [encouraging/bilingual]",
			);
		});
		expect(onSuggest).toHaveBeenCalledTimes(2);
		expect(onSuggest).toHaveBeenLastCalledWith(
			expect.objectContaining({ tone: "encouraging", language: "bilingual" }),
		);

		// Ô trống: bấm Áp dụng gọi onCommitComment ngay không cần xác nhận ghi đè
		fireEvent.click(screen.getByTestId("ai-comment-apply-btn"));
		expect(onCommit).toHaveBeenCalledWith("Gợi ý [encouraging/bilingual]");
		expect(screen.queryByTestId("ai-comment-preview-card")).toBeNull();
	});

	test("tuyệt đối không tự ghi đè: bấm Áp dụng khi đã có nhận xét hiện xác nhận inline; Chèn thêm nối cuối tôn trọng maxLength", async () => {
		const onSuggest = vi.fn(
			async (): Promise<CommentSuggestionResponse> => ({
				comment: "Bản gợi ý mới từ AI.",
				tone: "concise",
				language: "vi",
				truncated: false,
			}),
		);
		const onCommit = vi.fn();

		const { rerender } = render(
			<AiCommentSuggester
				currentComment="Nhận xét đang viết của giáo viên."
				maxLength={50}
				onSuggest={onSuggest}
				onCommitComment={onCommit}
			/>,
		);

		fireEvent.click(screen.getByTestId("ai-comment-suggest-btn"));
		await screen.findByTestId("ai-comment-preview-card");

		// Bấm Áp dụng -> hiện xác nhận inline, CHƯA ghi đè
		fireEvent.click(screen.getByTestId("ai-comment-apply-btn"));
		expect(onCommit).not.toHaveBeenCalled();
		expect(screen.getByTestId("ai-comment-overwrite-confirm")).toBeTruthy();

		// Bấm Hủy -> quay về 3 nút hành động, giữ nguyên nhận xét cũ
		fireEvent.click(screen.getByTestId("ai-comment-cancel-replace-btn"));
		expect(screen.queryByTestId("ai-comment-overwrite-confirm")).toBeNull();
		expect(onCommit).not.toHaveBeenCalled();

		// Bấm Chèn thêm -> nối xuống dòng hợp lý và tôn trọng maxLength = 50
		fireEvent.click(screen.getByTestId("ai-comment-append-btn"));
		expect(onCommit).toHaveBeenCalledTimes(1);
		const appended = onCommit.mock.calls[0]?.[0] as string;
		expect(appended.startsWith("Nhận xét đang viết của giáo viên.\n\n")).toBe(
			true,
		);
		expect(appended.length).toBeLessThanOrEqual(50);

		// Tạo lại và xác nhận thay thế tường minh
		rerender(
			<AiCommentSuggester
				currentComment="Nhận xét cũ"
				maxLength={50}
				onSuggest={onSuggest}
				onCommitComment={onCommit}
			/>,
		);
		fireEvent.click(screen.getByTestId("ai-comment-suggest-btn"));
		await screen.findByTestId("ai-comment-preview-card");
		fireEvent.click(screen.getByTestId("ai-comment-apply-btn"));
		fireEvent.click(screen.getByTestId("ai-comment-confirm-replace-btn"));
		expect(onCommit).toHaveBeenLastCalledWith("Bản gợi ý mới từ AI.");
	});

	test("hủy stale request bằng AbortController khi chuyển bài (resetKey) hoặc bấm Hủy", async () => {
		const signals: AbortSignal[] = [];
		const first = Promise.withResolvers<CommentSuggestionResponse>();
		const onSuggest = vi.fn(({ signal }: { signal: AbortSignal }) => {
			signals.push(signal);
			return first.promise;
		});

		const { rerender } = render(
			<AiCommentSuggester
				currentComment=""
				maxLength={2000}
				resetKey="attempt-1"
				onSuggest={onSuggest}
				onCommitComment={vi.fn()}
			/>,
		);

		fireEvent.click(screen.getByTestId("ai-comment-suggest-btn"));
		expect(signals).toHaveLength(1);
		expect(signals[0]?.aborted).toBe(false);

		// Chuyển bài -> hủy request cũ và bỏ qua kết quả về trễ
		rerender(
			<AiCommentSuggester
				currentComment=""
				maxLength={2000}
				resetKey="attempt-2"
				onSuggest={onSuggest}
				onCommitComment={vi.fn()}
			/>,
		);
		expect(signals[0]?.aborted).toBe(true);

		await act(async () => {
			first.resolve({
				comment: "Kết quả bài cũ về trễ",
				tone: "concise",
				language: "vi",
			});
			await Promise.resolve();
		});
		expect(screen.queryByTestId("ai-comment-preview-card")).toBeNull();
	});

	test("hiển thị lỗi rõ ràng cho 429 rate limit + Retry-After, timeout 504, và nút Thử lại hoạt động", async () => {
		const onSuggest = vi
			.fn()
			.mockRejectedValueOnce(
				new HttpError(429, "Too Many Requests", {
					code: COMMENT_SUGGESTION_ERROR_CODES.RATE_LIMITED,
					retryAfterSeconds: 42,
				}),
			)
			.mockRejectedValueOnce(
				new HttpError(504, "Gateway Timeout", {
					code: COMMENT_SUGGESTION_ERROR_CODES.TIMEOUT,
				}),
			)
			.mockResolvedValueOnce({
				comment: "Gợi ý thành công sau khi thử lại.",
				tone: "concise",
				language: "vi",
			});

		render(
			<AiCommentSuggester
				currentComment=""
				maxLength={2000}
				onSuggest={onSuggest}
				onCommitComment={vi.fn()}
			/>,
		);

		// Lần 1: 429
		fireEvent.click(screen.getByTestId("ai-comment-suggest-btn"));
		await waitFor(() => {
			expect(screen.getByTestId("ai-comment-error").textContent).toContain(
				"42 giây",
			);
		});

		// Lần 2: Thử lại -> 504 timeout
		fireEvent.click(screen.getByTestId("ai-comment-retry-btn"));
		await waitFor(() => {
			expect(screen.getByTestId("ai-comment-error").textContent).toContain(
				"quá thời gian chờ",
			);
		});

		// Lần 3: Thử lại -> thành công
		fireEvent.click(screen.getByTestId("ai-comment-retry-btn"));
		await waitFor(() => {
			expect(screen.getByTestId("ai-comment-preview-text").textContent).toBe(
				"Gợi ý thành công sau khi thử lại.",
			);
		});
		expect(screen.queryByTestId("ai-comment-error")).toBeNull();
	});

	test("ẩn hoàn toàn khi readOnly=true và khóa nút khi disabled=true", () => {
		const { rerender } = render(
			<AiCommentSuggester
				currentComment=""
				maxLength={2000}
				readOnly={true}
				onSuggest={vi.fn()}
				onCommitComment={vi.fn()}
			/>,
		);
		expect(screen.queryByTestId("ai-comment-suggester")).toBeNull();

		rerender(
			<AiCommentSuggester
				currentComment=""
				maxLength={2000}
				readOnly={false}
				disabled={true}
				onSuggest={vi.fn()}
				onCommitComment={vi.fn()}
			/>,
		);
		expect(
			(screen.getByTestId("ai-comment-suggest-btn") as HTMLButtonElement)
				.disabled,
		).toBe(true);
	});

	test("appendSuggestedComment nối chuỗi sạch trong giới hạn maxLength", () => {
		expect(appendSuggestedComment("", "Hello", 100)).toBe("Hello");
		expect(appendSuggestedComment("A", "B", 100)).toBe("A\n\nB");
		const clipped = appendSuggestedComment(
			"Existing note",
			"Very long text",
			20,
		);
		expect(clipped.length).toBeLessThanOrEqual(20);
		expect(clipped.startsWith("Existing note\n\n")).toBe(true);
	});
});
