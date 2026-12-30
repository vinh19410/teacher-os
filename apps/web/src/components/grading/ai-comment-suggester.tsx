import {
	COMMENT_SUGGESTION_ERROR_CODES,
	type CommentSuggestionLanguage,
	type CommentSuggestionResponse,
	type CommentSuggestionTone,
} from "@teacher-os/api/contracts";
import { MAINTENANCE_CODE } from "@teacher-os/api/maintenance-contracts";
import { Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { isHttpError } from "@/lib/kernel-load-state";
import { reauth } from "@/lib/reauth";

export const AI_COMMENT_TONE_OPTIONS: ReadonlyArray<{
	value: CommentSuggestionTone;
	label: string;
}> = [
	{ value: "concise", label: "Ngắn gọn" },
	{ value: "detailed", label: "Chi tiết" },
	{ value: "encouraging", label: "Khích lệ" },
];

export const AI_COMMENT_LANGUAGE_OPTIONS: ReadonlyArray<{
	value: CommentSuggestionLanguage;
	label: string;
}> = [
	{ value: "vi", label: "Tiếng Việt" },
	{ value: "bilingual", label: "Song ngữ" },
];

export interface AiCommentSuggesterProps {
	/** Nội dung nhận xét hiện có trong textarea — dùng để chặn ghi đè ngoài ý muốn và nối khi Chèn thêm. */
	currentComment: string;
	/** Giới hạn ký tự tối đa của textarea (2000 cho Placement, 5000 cho Grading). */
	maxLength: number;
	/** Gọi API gợi ý nhận xét AI — bắt buộc nhận `signal` để hủy stale request. */
	onSuggest: (params: {
		tone: CommentSuggestionTone;
		language: CommentSuggestionLanguage;
		signal: AbortSignal;
	}) => Promise<CommentSuggestionResponse>;
	/** Callback khi GV xác nhận Áp dụng hoặc Chèn thêm — caller cập nhật state & kích hoạt auto-save. */
	onCommitComment: (nextComment: string) => void;
	/** Ẩn hoàn toàn khi bài đã publish hoặc người dùng không có quyền. */
	readOnly?: boolean;
	/** Khóa tạm thời (vd đang lưu điểm hoặc AI đang chấm nháp). */
	disabled?: boolean;
	/** Khóa định danh bài (submissionId / attemptId) — đổi bài sẽ hủy request cũ & xóa preview. */
	resetKey?: string;
	/** Hook xử lý 401; mặc định chuyển về đăng nhập (`reauth`). */
	onUnauthorized?: () => void;
}

/**
 * Nối bản nháp AI vào cuối nhận xét hiện tại với khoảng xuống dòng hợp lý,
 * luôn tôn trọng trần `maxLength`.
 */
export function appendSuggestedComment(
	current: string,
	suggestion: string,
	maxLength: number,
): string {
	const cleanSuggestion = suggestion.trim();
	if (maxLength <= 0) return "";
	if (current.trim().length === 0) {
		return cleanSuggestion.slice(0, maxLength);
	}
	if (current.length >= maxLength) {
		return current.slice(0, maxLength);
	}
	const trimmedRight = current.trimEnd();
	const separator = "\n\n";
	const remaining = maxLength - trimmedRight.length - separator.length;
	if (remaining <= 0) {
		return trimmedRight.slice(0, maxLength);
	}
	if (cleanSuggestion.length <= remaining) {
		return `${trimmedRight}${separator}${cleanSuggestion}`;
	}
	if (remaining === 1) {
		return `${trimmedRight}${separator}…`;
	}
	return `${trimmedRight}${separator}${cleanSuggestion.slice(0, remaining - 1).trimEnd()}…`;
}

function isAbortError(error: unknown): boolean {
	if (error instanceof DOMException && error.name === "AbortError") return true;
	if (error instanceof Error && error.name === "AbortError") return true;
	return false;
}

function formatSuggestionError(error: unknown): {
	message: string;
	canRetry: boolean;
} {
	if (isHttpError(error)) {
		if (
			error.status === 429 ||
			error.code === COMMENT_SUGGESTION_ERROR_CODES.RATE_LIMITED ||
			error.reason === COMMENT_SUGGESTION_ERROR_CODES.RATE_LIMITED
		) {
			const secs = error.retryAfterSeconds;
			return {
				message:
					secs && secs > 0
						? `Bạn đang yêu cầu gợi ý quá nhanh. Vui lòng thử lại sau ${secs} giây.`
						: "Bạn đang yêu cầu gợi ý quá nhanh. Vui lòng thử lại sau ít giây.",
				canRetry: true,
			};
		}
		if (
			error.status === 504 ||
			error.code === COMMENT_SUGGESTION_ERROR_CODES.TIMEOUT ||
			error.reason === COMMENT_SUGGESTION_ERROR_CODES.TIMEOUT
		) {
			return {
				message:
					"Yêu cầu gợi ý nhận xét AI quá thời gian chờ. Vui lòng thử lại.",
				canRetry: true,
			};
		}
		if (
			(error.status === 503 && error.code !== MAINTENANCE_CODE) ||
			error.code === COMMENT_SUGGESTION_ERROR_CODES.DISABLED ||
			error.reason === COMMENT_SUGGESTION_ERROR_CODES.DISABLED
		) {
			return {
				message: "Tính năng gợi ý nhận xét AI hiện chưa được cấu hình.",
				canRetry: false,
			};
		}
		if (error.status === 403) {
			return {
				message: "Bạn không có quyền sử dụng gợi ý nhận xét AI cho bài này.",
				canRetry: false,
			};
		}
		return {
			message: "Không tạo được gợi ý nhận xét AI lúc này. Vui lòng thử lại.",
			canRetry: true,
		};
	}
	if (
		(error instanceof DOMException && error.name === "TimeoutError") ||
		(error instanceof Error && error.name === "TimeoutError")
	) {
		return {
			message: "Yêu cầu gợi ý nhận xét AI quá thời gian chờ. Vui lòng thử lại.",
			canRetry: true,
		};
	}
	return {
		message:
			"Không kết nối được với máy chủ gợi ý AI. Kiểm tra mạng và thử lại.",
		canRetry: true,
	};
}

/**
 * Component Human-in-the-Loop dùng chung cho cả màn chấm Placement và
 * `/grading/$attemptId` (#1180):
 * - Chọn Tone (`Ngắn gọn` / `Chi tiết` / `Khích lệ`) & Ngôn ngữ (`Tiếng Việt` / `Song ngữ`).
 * - Preview Card với `Áp dụng`, `Chèn thêm`, `Tạo lại`, `Đóng`.
 * - Tuyệt đối không tự ghi đè nhận xét đang có: bấm `Áp dụng` khi có sẵn text
 *   luôn hiện xác nhận inline.
 * - Hủy stale request qua `AbortController` khi chuyển bài, đóng, hủy hoặc tạo lại.
 */
export function AiCommentSuggester({
	currentComment,
	maxLength,
	onSuggest,
	onCommitComment,
	readOnly = false,
	disabled = false,
	resetKey,
	onUnauthorized,
}: AiCommentSuggesterProps) {
	const [tone, setTone] = useState<CommentSuggestionTone>("concise");
	const [language, setLanguage] = useState<CommentSuggestionLanguage>("vi");
	const [controlsOpen, setControlsOpen] = useState(false);
	const [loading, setLoading] = useState(false);
	const [suggestion, setSuggestion] =
		useState<CommentSuggestionResponse | null>(null);
	const [errorState, setErrorState] = useState<{
		message: string;
		canRetry: boolean;
	} | null>(null);
	const [confirmingReplace, setConfirmingReplace] = useState(false);

	const abortRef = useRef<AbortController | null>(null);
	const requestSeqRef = useRef(0);
	const prevResetKeyRef = useRef(resetKey);

	const abortInFlight = useCallback(() => {
		if (abortRef.current) {
			abortRef.current.abort();
			abortRef.current = null;
		}
		requestSeqRef.current += 1;
	}, []);

	// Hủy request khi unmount
	useEffect(() => {
		return () => {
			abortRef.current?.abort();
			abortRef.current = null;
		};
	}, []);

	// Hủy request & dọn trạng thái khi chuyển bài (resetKey đổi) hoặc chuyển sang readOnly
	useEffect(() => {
		if (prevResetKeyRef.current !== resetKey) {
			prevResetKeyRef.current = resetKey;
			abortInFlight();
			setLoading(false);
			setSuggestion(null);
			setErrorState(null);
			setConfirmingReplace(false);
			setControlsOpen(false);
		}
	}, [resetKey, abortInFlight]);

	useEffect(() => {
		if (readOnly) {
			abortInFlight();
			setLoading(false);
			setConfirmingReplace(false);
		}
	}, [readOnly, abortInFlight]);

	const runSuggest = useCallback(
		async (
			nextTone: CommentSuggestionTone,
			nextLanguage: CommentSuggestionLanguage,
		) => {
			if (readOnly || disabled) return;
			abortInFlight();
			const seq = requestSeqRef.current;
			const controller = new AbortController();
			abortRef.current = controller;

			setControlsOpen(true);
			setLoading(true);
			setErrorState(null);
			setConfirmingReplace(false);

			try {
				const result = await onSuggest({
					tone: nextTone,
					language: nextLanguage,
					signal: controller.signal,
				});
				if (seq !== requestSeqRef.current || controller.signal.aborted) {
					return;
				}
				abortRef.current = null;
				setSuggestion(result);
			} catch (err) {
				if (
					seq !== requestSeqRef.current ||
					controller.signal.aborted ||
					isAbortError(err)
				) {
					return;
				}
				abortRef.current = null;
				if (isHttpError(err) && err.status === 401) {
					(onUnauthorized ?? reauth)();
					return;
				}
				setErrorState(formatSuggestionError(err));
			} finally {
				if (seq === requestSeqRef.current) {
					setLoading(false);
				}
			}
		},
		[readOnly, disabled, abortInFlight, onSuggest, onUnauthorized],
	);

	if (readOnly) {
		return null;
	}

	const hasExistingText = currentComment.trim().length > 0;
	const atMaxLength = currentComment.length >= maxLength;

	const handleApplyClick = () => {
		if (!suggestion || disabled) return;
		if (hasExistingText) {
			setConfirmingReplace(true);
			return;
		}
		onCommitComment(suggestion.comment.slice(0, maxLength));
		setSuggestion(null);
		setConfirmingReplace(false);
	};

	const handleConfirmReplace = () => {
		if (!suggestion || disabled) return;
		onCommitComment(suggestion.comment.slice(0, maxLength));
		setSuggestion(null);
		setConfirmingReplace(false);
	};

	const handleAppendClick = () => {
		if (!suggestion || disabled || atMaxLength) return;
		const next = appendSuggestedComment(
			currentComment,
			suggestion.comment,
			maxLength,
		);
		onCommitComment(next);
		setSuggestion(null);
		setConfirmingReplace(false);
	};

	const handleDismiss = () => {
		abortInFlight();
		setLoading(false);
		setSuggestion(null);
		setErrorState(null);
		setConfirmingReplace(false);
		setControlsOpen(false);
	};

	return (
		<div data-testid="ai-comment-suggester" className="flex flex-col gap-2.5">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={disabled}
					data-testid="ai-comment-suggest-btn"
					onClick={() => {
						if (loading) return;
						void runSuggest(tone, language);
					}}
				>
					{loading ? (
						<Loader2
							aria-hidden="true"
							className="mr-1.5 size-3.5 animate-spin"
						/>
					) : (
						<Sparkles aria-hidden="true" className="mr-1.5 size-3.5" />
					)}
					{loading ? "Đang tạo gợi ý AI…" : "✨ Gợi ý nhận xét AI"}
				</Button>
				{loading && (
					<Button
						type="button"
						variant="ghost"
						size="sm"
						data-testid="ai-comment-cancel-btn"
						onClick={() => {
							abortInFlight();
							setLoading(false);
						}}
					>
						Hủy
					</Button>
				)}
			</div>

			{controlsOpen && (
				<div
					data-testid="ai-comment-options"
					className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs"
				>
					<fieldset className="flex flex-wrap items-center gap-1.5">
						<legend className="sr-only">Giọng điệu nhận xét</legend>
						<span className="font-medium text-muted-foreground">
							Giọng điệu:
						</span>
						{AI_COMMENT_TONE_OPTIONS.map((opt) => {
							const active = tone === opt.value;
							return (
								<button
									key={opt.value}
									type="button"
									disabled={disabled || loading}
									aria-pressed={active}
									data-testid={`ai-comment-tone-${opt.value}`}
									onClick={() => setTone(opt.value)}
									className={cn(
										"rounded-full border px-2.5 py-0.5 font-medium transition-colors",
										active
											? "border-primary bg-primary text-primary-foreground"
											: "border-border bg-background text-foreground hover:bg-accent",
										(disabled || loading) && "cursor-not-allowed opacity-60",
									)}
								>
									{opt.label}
								</button>
							);
						})}
					</fieldset>
					<fieldset className="flex flex-wrap items-center gap-1.5">
						<legend className="sr-only">Ngôn ngữ nhận xét</legend>
						<span className="font-medium text-muted-foreground">Ngôn ngữ:</span>
						{AI_COMMENT_LANGUAGE_OPTIONS.map((opt) => {
							const active = language === opt.value;
							return (
								<button
									key={opt.value}
									type="button"
									disabled={disabled || loading}
									aria-pressed={active}
									data-testid={`ai-comment-lang-${opt.value}`}
									onClick={() => setLanguage(opt.value)}
									className={cn(
										"rounded-full border px-2.5 py-0.5 font-medium transition-colors",
										active
											? "border-primary bg-primary text-primary-foreground"
											: "border-border bg-background text-foreground hover:bg-accent",
										(disabled || loading) && "cursor-not-allowed opacity-60",
									)}
								>
									{opt.label}
								</button>
							);
						})}
					</fieldset>
				</div>
			)}

			{errorState && (
				<div
					role="alert"
					data-testid="ai-comment-error"
					className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive text-xs"
				>
					<span>{errorState.message}</span>
					<div className="flex items-center gap-1.5">
						{errorState.canRetry && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={disabled || loading}
								data-testid="ai-comment-retry-btn"
								onClick={() => void runSuggest(tone, language)}
							>
								<RefreshCw aria-hidden="true" className="mr-1 size-3" />
								Thử lại
							</Button>
						)}
						<Button
							type="button"
							variant="ghost"
							size="sm"
							data-testid="ai-comment-error-dismiss-btn"
							onClick={handleDismiss}
						>
							<X aria-hidden="true" className="size-3.5" />
							<span className="sr-only">Đóng</span>
						</Button>
					</div>
				</div>
			)}

			{suggestion && (
				<div
					data-testid="ai-comment-preview-card"
					className="flex flex-col gap-2.5 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm"
				>
					<div className="flex items-center justify-between gap-2">
						<span className="inline-flex items-center gap-1.5 font-medium text-foreground text-xs">
							<Sparkles aria-hidden="true" className="size-3.5 text-primary" />
							Bản nháp gợi ý từ AI (chưa áp dụng)
						</span>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							data-testid="ai-comment-dismiss-btn"
							aria-label="Đóng bản gợi ý AI"
							onClick={handleDismiss}
						>
							<X aria-hidden="true" className="size-3.5" />
						</Button>
					</div>
					<p
						data-testid="ai-comment-preview-text"
						className="whitespace-pre-wrap rounded-md border border-border/70 bg-background px-3 py-2 text-foreground text-sm leading-relaxed"
					>
						{suggestion.comment}
					</p>
					{suggestion.truncated && (
						<p
							data-testid="ai-comment-truncated-note"
							className="text-muted-foreground text-xs"
						>
							Gợi ý đã được rút gọn để vừa giới hạn {maxLength} ký tự.
						</p>
					)}
					{confirmingReplace ? (
						<div
							role="alertdialog"
							aria-label="Xác nhận thay thế nhận xét hiện tại"
							data-testid="ai-comment-overwrite-confirm"
							className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warn/50 bg-warn-soft px-3 py-2 text-foreground text-xs"
						>
							<span>
								Ô nhận xét đã có nội dung. Bạn có chắc muốn thay thế bằng bản
								gợi ý này không?
							</span>
							<div className="flex items-center gap-1.5">
								<Button
									type="button"
									size="sm"
									disabled={disabled}
									data-testid="ai-comment-confirm-replace-btn"
									onClick={handleConfirmReplace}
								>
									Xác nhận thay thế
								</Button>
								<Button
									type="button"
									variant="outline"
									size="sm"
									data-testid="ai-comment-cancel-replace-btn"
									onClick={() => setConfirmingReplace(false)}
								>
									Hủy
								</Button>
							</div>
						</div>
					) : (
						<div className="flex flex-wrap items-center gap-2">
							<Button
								type="button"
								size="sm"
								disabled={disabled || loading}
								data-testid="ai-comment-apply-btn"
								onClick={handleApplyClick}
							>
								Áp dụng
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={disabled || loading || atMaxLength}
								title={
									atMaxLength ? `Đã đạt giới hạn ${maxLength} ký tự` : undefined
								}
								data-testid="ai-comment-append-btn"
								onClick={handleAppendClick}
							>
								Chèn thêm
							</Button>
							<Button
								type="button"
								variant="ghost"
								size="sm"
								disabled={disabled || loading}
								data-testid="ai-comment-regenerate-btn"
								onClick={() => void runSuggest(tone, language)}
							>
								<RefreshCw aria-hidden="true" className="mr-1 size-3.5" />
								Tạo lại
							</Button>
						</div>
					)}
				</div>
			)}
		</div>
	);
}
