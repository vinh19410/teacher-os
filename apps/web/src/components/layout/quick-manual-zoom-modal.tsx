import {
	ZOOM_ERROR_CODES,
	ZOOM_MANUAL_TOPIC_MAX,
	type ZoomManualResetRequest,
	type ZoomManualResetResponse,
} from "@teacher-os/api/contracts";
import {
	formatVietnamTimeHHMM,
	vietnamTodayISO,
} from "@teacher-os/api/vietnam-date";
import {
	AlertCircle,
	AlertTriangle,
	Check,
	CheckCircle2,
	ClipboardCopy,
	Copy,
	ExternalLink,
	Loader2,
	RotateCcw,
	Video,
} from "lucide-react";
import {
	type FormEvent,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { isSafeHttpsUrl } from "@/lib/class-sessions";
import { type ClipboardCopyResult, copyTextToClipboard } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import { isHttpError } from "@/lib/kernel-load-state";
import { reauth } from "@/lib/reauth";
import { forceCreateManualZoom } from "@/lib/repos/zoom-meeting";
import { useViewerRole } from "@/lib/viewer-role";
import { outOfScopeLiveHint, quickZoomCopy } from "@/lib/zoom-reset-copy";

const COPY_FEEDBACK_DURATION_MS = 2000;

function buildDefaultTopicPlaceholder(now: Date = new Date()): string {
	const dateISO = vietnamTodayISO(now);
	const [, mm = "01", dd = "01"] = dateISO.split("-");
	const hhmm = formatVietnamTimeHHMM(now);
	return `Phòng học Zoom thủ công — ${dd}/${mm} ${hhmm}`;
}

function mapQuickZoomError(err: unknown): string {
	if (isHttpError(err)) {
		const serverMsg =
			err.reason?.trim() ||
			(err.message && !err.message.startsWith("Yêu cầu thất bại")
				? err.message.trim()
				: "");
		if (err.status === 401) {
			reauth();
			return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
		}
		if (err.status === 403) {
			if (err.code === "FORBIDDEN") {
				return "Bạn không có quyền thực hiện thao tác tạo phòng Zoom nhanh.";
			}
			return serverMsg || "Bạn không có quyền thực hiện thao tác này.";
		}
		if (err.code === ZOOM_ERROR_CODES.NOT_CONFIGURED) {
			return "Chưa cấu hình Zoom cho hệ thống. Liên hệ quản trị để thêm hoặc bật tài khoản Zoom.";
		}
		if (err.code === ZOOM_ERROR_CODES.INVALID_CONFIG) {
			return "Cấu hình tài khoản Zoom chưa hợp lệ. Liên hệ quản trị để kiểm tra lại tài khoản Zoom host.";
		}
		if (err.code === ZOOM_ERROR_CODES.RATE_LIMITED) {
			return (
				serverMsg ||
				"Zoom đang giới hạn tần suất gọi API. Vui lòng thử lại sau ít phút."
			);
		}
		if (err.code === ZOOM_ERROR_CODES.API_ERROR) {
			return (
				serverMsg ||
				"Không thể kết nối tới Zoom để tạo phòng mới. Vui lòng thử lại."
			);
		}
		return serverMsg || "Không thể tạo phòng Zoom mới. Vui lòng thử lại.";
	}
	return "Không kết nối được máy chủ. Kiểm tra mạng và thử lại.";
}

export function QuickManualZoomModal({
	open,
	onClose,
}: {
	open: boolean;
	onClose: () => void;
}) {
	const urlInputId = useId();
	const copy = quickZoomCopy(useViewerRole());
	const [phase, setPhase] = useState<"idle" | "loading" | "success" | "error">(
		"idle",
	);
	const [topic, setTopic] = useState("");
	const [placeholder, setPlaceholder] = useState(() =>
		buildDefaultTopicPlaceholder(),
	);
	const [result, setResult] = useState<ZoomManualResetResponse | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [clipboardState, setClipboardState] = useState<
		"idle" | ClipboardCopyResult
	>("idle");
	const [copyFeedback, setCopyFeedback] = useState(false);
	const [liveStatus, setLiveStatus] = useState("");

	const topicInputRef = useRef<HTMLInputElement>(null);
	const urlInputRef = useRef<HTMLInputElement>(null);
	const copyBtnRef = useRef<HTMLButtonElement>(null);
	const copyTimerRef = useRef<number | null>(null);
	const rafRef = useRef<number | null>(null);
	const pendingClipboardFocusRef = useRef<{
		seq: number;
		mode: "blocked" | "unsupported";
	} | null>(null);
	const requestSeqRef = useRef(0);
	const mountedRef = useRef(true);

	const clearCopyTimer = useCallback(() => {
		if (copyTimerRef.current !== null) {
			window.clearTimeout(copyTimerRef.current);
			copyTimerRef.current = null;
		}
	}, []);

	const clearScheduledRaf = useCallback(() => {
		if (rafRef.current !== null) {
			cancelAnimationFrame(rafRef.current);
			rafRef.current = null;
		}
	}, []);

	const resetState = useCallback(() => {
		requestSeqRef.current += 1;
		pendingClipboardFocusRef.current = null;
		clearCopyTimer();
		clearScheduledRaf();
		setPhase("idle");
		setTopic("");
		setPlaceholder(buildDefaultTopicPlaceholder());
		setResult(null);
		setError(null);
		setClipboardState("idle");
		setCopyFeedback(false);
		setLiveStatus("");
	}, [clearCopyTimer, clearScheduledRaf]);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			requestSeqRef.current += 1;
			clearCopyTimer();
			clearScheduledRaf();
		};
	}, [clearCopyTimer, clearScheduledRaf]);

	useEffect(() => {
		if (open) {
			setPlaceholder(buildDefaultTopicPlaceholder());
		} else {
			resetState();
		}
	}, [open, resetState]);

	useEffect(() => {
		if (phase !== "success") return;
		const pending = pendingClipboardFocusRef.current;
		if (!pending) return;
		pendingClipboardFocusRef.current = null;
		if (pending.seq !== requestSeqRef.current) return;
		clearScheduledRaf();
		rafRef.current = requestAnimationFrame(() => {
			rafRef.current = null;
			if (!mountedRef.current || pending.seq !== requestSeqRef.current) return;
			if (pending.mode === "unsupported") {
				urlInputRef.current?.select();
			}
			copyBtnRef.current?.focus();
		});
	}, [phase, clearScheduledRaf]);

	const isSubmitting = phase === "loading";

	const handleClose = () => {
		if (isSubmitting) return;
		resetState();
		onClose();
	};

	const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		if (isSubmitting) return;

		requestSeqRef.current += 1;
		const seq = requestSeqRef.current;
		clearCopyTimer();
		clearScheduledRaf();
		setCopyFeedback(false);
		setError(null);
		setPhase("loading");
		setLiveStatus("Đang đóng phòng Zoom cũ và tạo phòng mới, vui lòng chờ.");

		const cleanedTopic = topic.replace(/[\r\n\0]+/g, " ").trim();
		const payload: ZoomManualResetRequest = cleanedTopic
			? { topic: cleanedTopic.slice(0, ZOOM_MANUAL_TOPIC_MAX) }
			: {};

		try {
			const res = await forceCreateManualZoom(payload);
			if (!mountedRef.current || seq !== requestSeqRef.current) return;

			const copyRes = await copyTextToClipboard(res.joinUrl);
			if (!mountedRef.current || seq !== requestSeqRef.current) return;

			if (copyRes === "blocked" || copyRes === "unsupported") {
				pendingClipboardFocusRef.current = { seq, mode: copyRes };
			} else {
				pendingClipboardFocusRef.current = null;
			}
			setResult(res);
			setClipboardState(copyRes);
			setPhase("success");
			setLiveStatus(
				copyRes === "copied"
					? "Đã tạo phòng Zoom mới và sao chép link."
					: "Đã tạo phòng Zoom mới. Trình duyệt chưa tự động sao chép link.",
			);
		} catch (err) {
			if (!mountedRef.current || seq !== requestSeqRef.current) return;
			const msg = mapQuickZoomError(err);
			setError(msg);
			setPhase("error");
			setLiveStatus("");
		}
	};

	const handleManualCopy = async () => {
		if (!result) return;
		const seq = requestSeqRef.current;
		const copyRes = await copyTextToClipboard(result.joinUrl);
		if (!mountedRef.current || seq !== requestSeqRef.current) return;

		setClipboardState(copyRes);
		if (copyRes === "copied") {
			clearCopyTimer();
			setCopyFeedback(true);
			setLiveStatus("Đã sao chép link Zoom.");
			copyTimerRef.current = window.setTimeout(() => {
				copyTimerRef.current = null;
				if (!mountedRef.current || seq !== requestSeqRef.current) return;
				setCopyFeedback(false);
				setLiveStatus("");
			}, COPY_FEEDBACK_DURATION_MS);
		} else if (copyRes === "unsupported") {
			urlInputRef.current?.select();
			setLiveStatus(
				"Trình duyệt không hỗ trợ sao chép tự động — link đã được bôi đen.",
			);
		} else {
			setLiveStatus("Trình duyệt chặn sao chép. Hãy chọn và sao chép link.");
		}
	};

	const handleCreateAnother = () => {
		resetState();
		clearScheduledRaf();
		rafRef.current = requestAnimationFrame(() => {
			rafRef.current = null;
			if (!mountedRef.current) return;
			topicInputRef.current?.focus();
		});
	};

	const isClipboardBlocked =
		clipboardState === "blocked" || clipboardState === "unsupported";
	const safeJoinUrl =
		result && isSafeHttpsUrl(result.joinUrl) ? result.joinUrl.trim() : "";
	const warningText =
		result?.warning?.trim() ||
		(result?.warnings?.filter(Boolean).join(" ").trim() ?? "");
	const endedCount = result?.endedMeetingsCount ?? 0;
	const liveHint = outOfScopeLiveHint(result?.outOfScopeLiveCount);
	const detailParts = result
		? [
				result.topic?.trim() || null,
				result.zoomMeetingId ? `ID phòng: ${result.zoomMeetingId}` : null,
			].filter((part): part is string => Boolean(part))
		: [];

	return (
		<Modal
			open={open}
			onClose={isSubmitting ? () => undefined : handleClose}
			size="md"
			title="Tạo phòng Zoom nhanh"
			description={copy.description}
		>
			{phase !== "success" || !result ? (
				<form onSubmit={(e) => void handleSubmit(e)}>
					<div className="flex items-start gap-2.5 rounded-md border border-warn/50 bg-warn-soft px-3 py-2.5 text-foreground text-xs">
						<AlertTriangle
							aria-hidden="true"
							className="mt-0.5 size-4 shrink-0 text-warn"
						/>
						<p>{copy.warning}</p>
					</div>

					<Field
						label="Tên phòng học (tùy chọn)"
						help="Để trống để hệ thống tự đặt tên theo giờ hiện tại."
					>
						<Input
							ref={topicInputRef}
							data-testid="quick-zoom-topic-input"
							value={topic}
							onChange={(e) => setTopic(e.target.value)}
							maxLength={ZOOM_MANUAL_TOPIC_MAX}
							placeholder={placeholder}
							disabled={isSubmitting}
						/>
					</Field>

					{phase === "error" && error && (
						<div
							role="alert"
							data-testid="quick-zoom-error-banner"
							className="flex items-start gap-2.5 rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2.5 text-foreground text-xs"
						>
							<AlertCircle
								aria-hidden="true"
								className="mt-0.5 size-4 shrink-0 text-destructive"
							/>
							<p>{error}</p>
						</div>
					)}

					<div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:flex-wrap sm:justify-end">
						<Button
							type="button"
							variant="secondary"
							data-testid="quick-zoom-cancel-btn"
							disabled={isSubmitting}
							onClick={handleClose}
							className="min-h-10 sm:min-h-9"
						>
							Hủy
						</Button>
						<Button
							type="submit"
							variant="danger"
							data-testid="quick-zoom-submit-btn"
							disabled={isSubmitting}
							aria-busy={isSubmitting || undefined}
							className="min-h-10 sm:min-h-9"
						>
							{isSubmitting ? (
								<>
									<Loader2
										aria-hidden="true"
										className="size-4 animate-spin motion-reduce:animate-none"
									/>
									Đang đóng phòng cũ &amp; tạo Zoom mới…
								</>
							) : (
								<>
									<RotateCcw aria-hidden="true" className="size-4" />
									Kết thúc &amp; tạo link mới
								</>
							)}
						</Button>
					</div>
				</form>
			) : (
				<>
					<div
						role="status"
						aria-live="polite"
						data-testid="quick-zoom-result-summary"
						className="flex items-start gap-2.5 rounded-md border border-success/40 bg-success-soft px-3 py-2.5 text-foreground text-xs"
					>
						<CheckCircle2
							aria-hidden="true"
							className="mt-0.5 size-4 shrink-0 text-success"
						/>
						<div className="min-w-0 flex-1">
							<p className="font-medium">
								{isClipboardBlocked ? (
									endedCount > 0 ? (
										<>
											Đã đóng <span className="tabular-nums">{endedCount}</span>{" "}
											phòng đang chạy · Đã tạo phòng mới
										</>
									) : (
										"Đã tạo phòng mới"
									)
								) : endedCount > 0 ? (
									<>
										Đã đóng <span className="tabular-nums">{endedCount}</span>{" "}
										phòng đang chạy · Đã sao chép link
									</>
								) : (
									"Đã tạo phòng mới · Đã sao chép link"
								)}
							</p>
							{detailParts.length > 0 && (
								<p className="mt-0.5 text-muted-foreground text-xs tabular-nums">
									{detailParts.join(" · ")}
								</p>
							)}
							{liveHint && (
								<p
									data-testid="quick-zoom-out-of-scope-hint"
									className="mt-0.5 text-muted-foreground text-xs"
								>
									{liveHint}
								</p>
							)}
						</div>
					</div>

					{isClipboardBlocked && (
						<div
							role="status"
							data-testid="quick-zoom-clipboard-fallback"
							className="flex items-start gap-2.5 rounded-md border border-warn/50 bg-warn-soft px-3 py-2.5 text-foreground text-xs"
						>
							<ClipboardCopy
								aria-hidden="true"
								className="mt-0.5 size-4 shrink-0 text-warn"
							/>
							<p>
								{clipboardState === "unsupported"
									? "Trình duyệt không hỗ trợ sao chép tự động — link đã được bôi đen, nhấn ⌘C / Ctrl+C để sao chép."
									: "Trình duyệt chặn tự động sao chép. Bấm nút Sao chép link bên dưới để chép ngay."}
							</p>
						</div>
					)}

					<div className="flex flex-col gap-1.5">
						<label
							htmlFor={urlInputId}
							className="font-medium text-muted-foreground text-xs"
						>
							Link phòng Zoom mới
						</label>
						<input
							id={urlInputId}
							ref={urlInputRef}
							type="text"
							readOnly
							value={result.joinUrl}
							aria-label="Link phòng Zoom mới"
							data-testid="quick-zoom-join-url"
							onFocus={(e) => e.currentTarget.select()}
							className="flex h-9 w-full min-w-0 select-all overflow-x-auto rounded-md border border-input bg-muted/40 px-3 py-1 font-mono text-base text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-xs"
						/>
					</div>

					<div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
						<Button
							ref={copyBtnRef}
							type="button"
							variant={isClipboardBlocked ? "primary" : "secondary"}
							data-testid="quick-zoom-copy-btn"
							onClick={() => void handleManualCopy()}
							className="min-h-10 sm:min-h-9"
						>
							{copyFeedback ? (
								<>
									<Check aria-hidden="true" className="size-4" />
									Đã sao chép
								</>
							) : isClipboardBlocked ? (
								<>
									<Copy aria-hidden="true" className="size-4" />
									Sao chép link
								</>
							) : (
								<>
									<Copy aria-hidden="true" className="size-4" />
									Sao chép lại
								</>
							)}
						</Button>

						{safeJoinUrl ? (
							<a
								href={safeJoinUrl}
								target="_blank"
								rel="noopener noreferrer"
								data-testid="quick-zoom-open-link"
								className={cn(
									buttonVariants({
										variant: isClipboardBlocked ? "secondary" : "primary",
									}),
									"min-h-10 sm:min-h-9",
								)}
							>
								<Video aria-hidden="true" className="size-4" />
								Mở Zoom
								<ExternalLink aria-hidden="true" className="size-3.5" />
							</a>
						) : (
							<p
								role="status"
								className="rounded-md border border-warn/50 bg-warn-soft px-2.5 py-2 text-foreground text-xs"
							>
								Liên kết phòng Zoom không đúng định dạng https:// nên không thể
								mở trực tiếp.
							</p>
						)}
					</div>

					{warningText && (
						<div
							role="status"
							data-testid="quick-zoom-warning-banner"
							className="flex items-start gap-2.5 rounded-md border border-warn/50 bg-warn-soft px-3 py-2.5 text-foreground text-xs"
						>
							<AlertTriangle
								aria-hidden="true"
								className="mt-0.5 size-4 shrink-0 text-warn"
							/>
							<p>
								<strong className="font-medium">Lưu ý từ Zoom:</strong>{" "}
								{warningText}
							</p>
						</div>
					)}

					<div className="flex flex-wrap items-center justify-between gap-2 border-border border-t pt-4">
						<Button
							type="button"
							variant="outline"
							size="sm"
							data-testid="quick-zoom-create-another-btn"
							onClick={handleCreateAnother}
						>
							Tạo phòng mới khác
						</Button>
						<Button
							type="button"
							variant="secondary"
							size="sm"
							data-testid="quick-zoom-close-btn"
							onClick={handleClose}
						>
							Đóng
						</Button>
					</div>
				</>
			)}
			<span className="sr-only" aria-live="polite">
				{liveStatus}
			</span>
		</Modal>
	);
}
