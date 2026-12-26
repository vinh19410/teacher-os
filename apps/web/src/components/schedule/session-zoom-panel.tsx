import {
	type KernelSessionMeetingRow,
	RECORDING_RETENTION_DAYS,
	ZOOM_ERROR_CODES,
} from "@teacher-os/api/contracts";
import {
	formatRecordingExpiryVN,
	RecordingPlayerModal,
} from "@teacher-os/ui/components/recording-player-modal";
import {
	AlertTriangle,
	ClipboardCopy,
	Copy,
	ExternalLink,
	Film,
	Loader2,
	RefreshCw,
	RotateCcw,
	Video,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { formatSessionDate, isSafeHttpsUrl } from "@/lib/class-sessions";
import { copyTextToClipboard } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import { isHttpError } from "@/lib/kernel-load-state";
import { reauth } from "@/lib/reauth";
import {
	createSessionZoom,
	forceResetSessionZoom,
	sessionRecordingVideoUrl,
	syncSessionRecording,
	updateSessionRecording,
} from "@/lib/repos/zoom-meeting";
import { useViewerRole } from "@/lib/viewer-role";
import {
	outOfScopeLiveHint,
	sessionZoomResetCopy,
} from "@/lib/zoom-reset-copy";

function mapSessionResetError(err: unknown): string {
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
			return "Bạn không có quyền thực hiện thao tác tạo lại phòng Zoom.";
		}
		if (err.status === 404) {
			return "Không tìm thấy buổi học này. Tải lại trang rồi thử lại.";
		}
		if (err.status === 409) {
			return (
				serverMsg || "Không thể tạo lại Zoom cho buổi học đã hủy hoặc nghỉ lễ."
			);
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
		return serverMsg || "Không tạo lại được Zoom cho buổi học.";
	}
	return "Không kết nối được máy chủ. Kiểm tra mạng và thử lại.";
}

export function SessionZoomPanel({
	classId,
	dateISO,
	zoom,
	status,
	meeting,
	canResetZoom = false,
	onRefreshed,
}: {
	classId: string;
	dateISO: string | null;
	zoom: string;
	status: string;
	meeting?: KernelSessionMeetingRow;
	canResetZoom?: boolean;
	onRefreshed: () => Promise<boolean>;
}) {
	const confirmPanelId = useId();
	const resetCopy = sessionZoomResetCopy(useViewerRole());
	const [creatingZoom, setCreatingZoom] = useState(false);
	const [syncingRec, setSyncingRec] = useState(false);
	const [editingRec, setEditingRec] = useState(false);
	const [recInput, setRecInput] = useState(meeting?.recordingUrl ?? "");
	const [savingRec, setSavingRec] = useState(false);
	const [playerOpen, setPlayerOpen] = useState(false);
	const [confirmingReset, setConfirmingReset] = useState(false);
	const [resettingZoom, setResettingZoom] = useState(false);
	const [resetError, setResetError] = useState<string | null>(null);
	const [clipboardFallback, setClipboardFallback] = useState<{
		url: string;
		mode: "blocked" | "unsupported";
	} | null>(null);
	const [resetWarning, setResetWarning] = useState<string | null>(null);
	const [liveHint, setLiveHint] = useState<string | null>(null);
	const [overrideJoinUrl, setOverrideJoinUrl] = useState<string | null>(null);

	const resetTriggerRef = useRef<HTMLButtonElement>(null);
	const resetCancelBtnRef = useRef<HTMLButtonElement>(null);
	const fallbackCopyBtnRef = useRef<HTMLButtonElement>(null);
	const fallbackUrlInputRef = useRef<HTMLInputElement>(null);
	const rafRef = useRef<number | null>(null);
	const resetSeqRef = useRef(0);
	const mountedRef = useRef(true);
	const activeSessionKey = `${classId}:${dateISO ?? ""}`;
	const activeSessionKeyRef = useRef(activeSessionKey);
	activeSessionKeyRef.current = activeSessionKey;

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			resetSeqRef.current += 1;
			if (rafRef.current !== null) {
				cancelAnimationFrame(rafRef.current);
				rafRef.current = null;
			}
		};
	}, []);

	useEffect(() => {
		void classId;
		void dateISO;
		resetSeqRef.current += 1;
		if (rafRef.current !== null) {
			cancelAnimationFrame(rafRef.current);
			rafRef.current = null;
		}
		setPlayerOpen(false);
		setConfirmingReset(false);
		setResettingZoom(false);
		setResetError(null);
		setClipboardFallback(null);
		setResetWarning(null);
		setLiveHint(null);
		setOverrideJoinUrl(null);
	}, [classId, dateISO]);

	useEffect(() => {
		if (!confirmingReset) return;
		const focusRaf = requestAnimationFrame(() => {
			resetCancelBtnRef.current?.focus();
		});
		return () => cancelAnimationFrame(focusRaf);
	}, [confirmingReset]);

	useEffect(() => {
		if (!confirmingReset) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || playerOpen) return;
			event.preventDefault();
			event.stopPropagation();
			event.stopImmediatePropagation();
			if (!resettingZoom) {
				setConfirmingReset(false);
				setResetError(null);
				resetTriggerRef.current?.focus();
			}
		};
		document.addEventListener("keydown", onKeyDown, true);
		return () => {
			document.removeEventListener("keydown", onKeyDown, true);
		};
	}, [confirmingReset, playerOpen, resettingZoom]);

	const effectiveJoinUrl = overrideJoinUrl ?? (zoom || meeting?.joinUrl || "");
	const safeEffectiveJoinUrl = isSafeHttpsUrl(effectiveJoinUrl)
		? effectiveJoinUrl.trim()
		: "";
	const recordingUrl = meeting?.recordingUrl || "";
	const recordingStatus = meeting?.recordingStatus ?? "none";
	const hasR2Video =
		Boolean(meeting?.hasRecordingVideo) &&
		meeting?.recordingStatus !== "expired" &&
		Boolean(dateISO);
	const isPartialR2 = hasR2Video && Boolean(meeting?.recordingPartial);
	const safeOriginalZoomUrl =
		isPartialR2 && isSafeHttpsUrl(recordingUrl) ? recordingUrl.trim() : "";
	const isExpired =
		meeting?.recordingStatus === "expired" && !hasR2Video && !recordingUrl;
	const isFallbackZoom =
		recordingStatus === "failed" && !hasR2Video && Boolean(recordingUrl);
	const showPassword =
		Boolean(meeting?.recordingPassword) &&
		((isPartialR2 && Boolean(safeOriginalZoomUrl)) ||
			(!hasR2Video &&
				Boolean(recordingUrl) &&
				(recordingStatus === "ready" || isFallbackZoom)));
	const expiryDateVN = hasR2Video
		? formatRecordingExpiryVN(meeting?.recordingExpiresAt)
		: null;
	const isInactive = status === "cancelled" || status === "holiday";
	const showResetButton = canResetZoom && !isInactive && Boolean(dateISO);

	if (!dateISO && !effectiveJoinUrl && !recordingUrl) {
		return null;
	}

	async function handleCreateZoom() {
		if (!dateISO || creatingZoom || resettingZoom) return;
		setCreatingZoom(true);
		try {
			const res = await createSessionZoom(classId, dateISO);
			toast.success(
				res.warning
					? `Đã tạo Zoom. ${res.warning}`
					: "Đã tạo link Zoom cho buổi học.",
			);
			await onRefreshed();
		} catch (err) {
			const code = isHttpError(err) ? err.code : undefined;
			if (code === "ZOOM_NOT_CONFIGURED") {
				toast.error(
					"Chưa cấu hình Zoom cho hệ thống. Liên hệ quản trị để thêm ZOOM_ACCOUNT_ID / ZOOM_CLIENT_ID / ZOOM_CLIENT_SECRET.",
				);
			} else {
				toast.error(
					err instanceof Error ? err.message : "Không tạo được Zoom.",
				);
			}
		} finally {
			setCreatingZoom(false);
		}
	}

	function handleOpenResetConfirm() {
		if (!showResetButton || creatingZoom || resettingZoom) return;
		setResetError(null);
		setConfirmingReset(true);
	}

	function handleCancelResetConfirm() {
		if (resettingZoom) return;
		setConfirmingReset(false);
		setResetError(null);
		resetTriggerRef.current?.focus();
	}

	async function handleConfirmResetZoom() {
		if (!dateISO || !showResetButton || resettingZoom) return;
		const sessionKey = activeSessionKey;
		resetSeqRef.current += 1;
		const seq = resetSeqRef.current;
		setResettingZoom(true);
		setResetError(null);

		try {
			const res = await forceResetSessionZoom(classId, dateISO);
			if (
				!mountedRef.current ||
				activeSessionKeyRef.current !== sessionKey ||
				resetSeqRef.current !== seq
			) {
				return;
			}
			setOverrideJoinUrl(res.joinUrl);
			setConfirmingReset(false);
			setResettingZoom(false);
			const warningText =
				res.warning?.trim() ||
				(res.warnings?.filter(Boolean).join(" ").trim() ?? "");
			setResetWarning(warningText || null);
			setLiveHint(outOfScopeLiveHint(res.outOfScopeLiveCount));

			const copyRes = await copyTextToClipboard(res.joinUrl);
			if (
				!mountedRef.current ||
				activeSessionKeyRef.current !== sessionKey ||
				resetSeqRef.current !== seq
			) {
				return;
			}

			if (copyRes === "copied") {
				setClipboardFallback(null);
				toast.success(
					res.endedMeetingsCount > 0
						? `Đã đóng ${res.endedMeetingsCount} phòng đang chạy, tạo lại Zoom và sao chép link mới.`
						: "Đã tạo lại phòng Zoom và sao chép link mới.",
				);
			} else {
				toast.success(
					res.endedMeetingsCount > 0
						? `Đã đóng ${res.endedMeetingsCount} phòng đang chạy và tạo lại link Zoom mới.`
						: "Đã tạo lại link Zoom mới cho buổi học.",
				);
				setClipboardFallback({ url: res.joinUrl, mode: copyRes });
				if (rafRef.current !== null) {
					cancelAnimationFrame(rafRef.current);
				}
				rafRef.current = requestAnimationFrame(() => {
					rafRef.current = null;
					if (
						!mountedRef.current ||
						activeSessionKeyRef.current !== sessionKey ||
						resetSeqRef.current !== seq
					) {
						return;
					}
					if (copyRes === "unsupported") {
						fallbackUrlInputRef.current?.select();
					}
					fallbackCopyBtnRef.current?.focus();
				});
			}

			await onRefreshed();
		} catch (err) {
			if (
				!mountedRef.current ||
				activeSessionKeyRef.current !== sessionKey ||
				resetSeqRef.current !== seq
			) {
				return;
			}
			const msg = mapSessionResetError(err);
			setResetError(msg);
			setResettingZoom(false);
			toast.error(msg);
		}
	}

	async function handleCopyZoom() {
		if (!effectiveJoinUrl) return;
		const copyRes = await copyTextToClipboard(effectiveJoinUrl);
		if (copyRes === "copied") {
			setClipboardFallback(null);
			toast.success("Đã sao chép link Zoom.");
		} else {
			toast.error("Không sao chép được link.");
		}
	}

	async function handleFallbackCopy() {
		if (!clipboardFallback) return;
		const copyRes = await copyTextToClipboard(clipboardFallback.url);
		if (copyRes === "copied") {
			setClipboardFallback(null);
			toast.success("Đã sao chép link Zoom.");
		} else if (copyRes === "unsupported") {
			fallbackUrlInputRef.current?.select();
		}
	}

	async function handleCopyPassword() {
		if (!meeting?.recordingPassword) return;
		try {
			await navigator.clipboard.writeText(meeting.recordingPassword);
			toast.success("Đã sao chép mật khẩu recording.");
		} catch {
			toast.error("Không sao chép được mật khẩu.");
		}
	}

	async function handleSyncRecording() {
		if (!dateISO || syncingRec) return;
		setSyncingRec(true);
		try {
			const res = await syncSessionRecording(classId, dateISO);
			if (res.hasRecordingVideo) {
				toast.success(
					res.message
						? `Đã lưu recording lên R2 cho buổi học. ${res.message}`
						: "Đã lưu recording lên R2 cho buổi học.",
				);
			} else if (res.status === "failed" && res.recordingUrl) {
				toast.info(
					res.message ||
						"Không lưu được recording lên R2 — tạm dùng link Zoom.",
				);
			} else if (res.status === "ready") {
				toast.success(
					res.message
						? `Đã cập nhật recording. ${res.message}`
						: "Đã cập nhật link recording cho buổi học.",
				);
			} else {
				toast.info(
					res.message ||
						"Recording chưa sẵn sàng trên Zoom. Hãy thử lại sau vài phút.",
				);
			}
			await onRefreshed();
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Không đồng bộ được recording.",
			);
		} finally {
			setSyncingRec(false);
		}
	}

	async function handleSaveManualRecording() {
		if (!dateISO || savingRec) return;
		const trimmed = recInput.trim();
		if (trimmed !== "" && !trimmed.startsWith("https://")) {
			toast.error("Link recording phải bắt đầu bằng https:// hoặc để trống.");
			return;
		}
		setSavingRec(true);
		try {
			await updateSessionRecording(classId, dateISO, trimmed);
			toast.success(
				trimmed ? "Đã lưu link recording." : "Đã xóa link recording.",
			);
			setEditingRec(false);
			await onRefreshed();
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Không lưu được link recording.",
			);
		} finally {
			setSavingRec(false);
		}
	}

	return (
		<div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3">
			<div className="flex flex-col gap-1.5">
				<span className="font-medium text-muted-foreground text-xs">
					Phòng học Zoom
				</span>
				{isInactive ? (
					<span className="text-muted-foreground text-xs">
						Buổi học đã hủy hoặc nghỉ lễ.
					</span>
				) : effectiveJoinUrl ? (
					<div className="flex flex-wrap items-center gap-2">
						{safeEffectiveJoinUrl && (
							<a
								href={safeEffectiveJoinUrl}
								target="_blank"
								rel="noopener noreferrer"
								className={cn(
									buttonVariants({ variant: "primary", size: "sm" }),
									"inline-flex items-center gap-1.5",
								)}
							>
								<Video aria-hidden="true" className="size-3.5" />
								Mở Zoom
								<ExternalLink aria-hidden="true" className="size-3" />
							</a>
						)}
						<Button
							type="button"
							variant="secondary"
							size="sm"
							disabled={resettingZoom}
							onClick={() => void handleCopyZoom()}
						>
							<Copy aria-hidden="true" className="size-3.5" />
							Sao chép
						</Button>
						{showResetButton && (
							<Button
								ref={resetTriggerRef}
								type="button"
								variant="outline"
								size="sm"
								data-testid="session-zoom-reset-btn"
								aria-expanded={confirmingReset}
								aria-controls={confirmingReset ? confirmPanelId : undefined}
								title={resetCopy.buttonTitle}
								disabled={creatingZoom || resettingZoom}
								onClick={handleOpenResetConfirm}
							>
								<RotateCcw aria-hidden="true" className="size-3.5" />
								Tạo lại Zoom
							</Button>
						)}
						<span className="w-full break-all text-muted-foreground text-xs">
							{effectiveJoinUrl}
						</span>
					</div>
				) : dateISO ? (
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="text-muted-foreground text-xs">
							Chưa có link phòng học cho buổi này.
						</span>
						<div className="flex flex-wrap items-center gap-2">
							<Button
								type="button"
								variant="secondary"
								size="sm"
								disabled={creatingZoom || resettingZoom}
								onClick={() => void handleCreateZoom()}
							>
								<Video aria-hidden="true" className="size-3.5" />
								{creatingZoom ? "Đang tạo Zoom…" : "Tạo link Zoom"}
							</Button>
							{showResetButton && (
								<Button
									ref={resetTriggerRef}
									type="button"
									variant="outline"
									size="sm"
									data-testid="session-zoom-reset-btn"
									aria-expanded={confirmingReset}
									aria-controls={confirmingReset ? confirmPanelId : undefined}
									title={resetCopy.buttonTitle}
									disabled={creatingZoom || resettingZoom}
									onClick={handleOpenResetConfirm}
								>
									<RotateCcw aria-hidden="true" className="size-3.5" />
									Đóng phòng cũ &amp; tạo mới
								</Button>
							)}
						</div>
					</div>
				) : (
					<span className="text-muted-foreground text-xs">Chưa có link.</span>
				)}

				{confirmingReset && showResetButton && (
					<section
						id={confirmPanelId}
						aria-label="Xác nhận tạo lại phòng Zoom"
						data-testid="session-zoom-reset-confirm"
						className="space-y-2 rounded-md border border-destructive/40 bg-muted/50 p-3"
					>
						<p className="font-medium text-foreground text-xs">
							{resetCopy.question}
						</p>
						<p className="text-muted-foreground text-xs">
							{effectiveJoinUrl
								? `${resetCopy.effect} Link cũ của buổi sẽ bị thay thế.`
								: resetCopy.effect}
						</p>
						{resetError && (
							<p
								role="alert"
								data-testid="session-zoom-reset-error"
								className="text-destructive text-xs"
							>
								{resetError}
							</p>
						)}
						<div className="flex flex-wrap items-center gap-2">
							<Button
								type="button"
								variant="danger"
								size="sm"
								data-testid="session-zoom-reset-confirm-btn"
								disabled={resettingZoom}
								aria-busy={resettingZoom || undefined}
								onClick={() => void handleConfirmResetZoom()}
							>
								{resettingZoom ? (
									<>
										<Loader2
											aria-hidden="true"
											className="size-3.5 animate-spin motion-reduce:animate-none"
										/>
										Đang đóng phòng cũ &amp; tạo mới…
									</>
								) : (
									"Xác nhận tạo lại & sao chép"
								)}
							</Button>
							<Button
								ref={resetCancelBtnRef}
								type="button"
								variant="secondary"
								size="sm"
								data-testid="session-zoom-reset-cancel-btn"
								disabled={resettingZoom}
								onClick={handleCancelResetConfirm}
							>
								Hủy
							</Button>
						</div>
					</section>
				)}

				{clipboardFallback && !isInactive && (
					<div
						role="status"
						data-testid="session-zoom-clipboard-fallback"
						className="space-y-2 rounded-md border border-warn/50 bg-warn-soft px-2.5 py-2 text-foreground text-xs"
					>
						<div className="flex items-start gap-2">
							<ClipboardCopy
								aria-hidden="true"
								className="mt-0.5 size-3.5 shrink-0 text-warn"
							/>
							<p>
								{clipboardFallback.mode === "unsupported"
									? "Trình duyệt không hỗ trợ sao chép tự động — link đã được bôi đen, nhấn ⌘C / Ctrl+C để sao chép."
									: "Trình duyệt chặn tự động sao chép. Bấm để chép link mới ngay."}
							</p>
						</div>
						{clipboardFallback.mode === "unsupported" && (
							<input
								ref={fallbackUrlInputRef}
								type="text"
								readOnly
								value={clipboardFallback.url}
								aria-label="Link phòng Zoom mới"
								onFocus={(e) => e.currentTarget.select()}
								className="flex h-8 w-full min-w-0 select-all overflow-x-auto rounded-md border border-input bg-background px-2.5 py-1 font-mono text-base text-foreground outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-xs"
							/>
						)}
						<div>
							<Button
								ref={fallbackCopyBtnRef}
								type="button"
								variant="primary"
								size="sm"
								data-testid="session-zoom-fallback-copy-btn"
								onClick={() => void handleFallbackCopy()}
							>
								<Copy aria-hidden="true" className="size-3.5" />
								Sao chép link mới
							</Button>
						</div>
					</div>
				)}

				{liveHint && !isInactive && (
					<p
						role="status"
						data-testid="session-zoom-out-of-scope-hint"
						className="text-muted-foreground text-xs"
					>
						{liveHint}
					</p>
				)}

				{resetWarning && !isInactive && (
					<div
						role="status"
						data-testid="session-zoom-warning-banner"
						className="flex items-start gap-2 rounded-md border border-warn/50 bg-warn-soft px-2.5 py-2 text-foreground text-xs"
					>
						<AlertTriangle
							aria-hidden="true"
							className="mt-0.5 size-3.5 shrink-0 text-warn"
						/>
						<p>
							<strong className="font-medium">Lưu ý từ Zoom:</strong>{" "}
							{resetWarning}
						</p>
					</div>
				)}
			</div>

			{dateISO && !isInactive && (
				<div className="flex flex-col gap-2 border-border border-t border-solid pt-2.5">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="font-medium text-muted-foreground text-xs">
							Recording buổi học
						</span>
						{isPartialR2 ? (
							<Badge variant="warn">Chỉ lưu đoạn chính</Badge>
						) : hasR2Video ? (
							<Badge variant="success" dot>
								Đã có recording
							</Badge>
						) : isFallbackZoom ? (
							<Badge variant="warn">Tạm dùng link Zoom</Badge>
						) : recordingUrl ? (
							<Badge variant="success" dot>
								Đã có recording
							</Badge>
						) : isExpired ? (
							<Badge variant="muted">
								Đã hết hạn lưu trữ ({RECORDING_RETENTION_DAYS} ngày)
							</Badge>
						) : recordingStatus === "pending" ? (
							<Badge variant="warn">Đang chờ recording</Badge>
						) : recordingStatus === "failed" ? (
							<Badge variant="danger">Recording lỗi</Badge>
						) : (
							<Badge variant="muted">Chưa có</Badge>
						)}
					</div>

					<div className="flex flex-wrap items-center gap-2">
						{hasR2Video ? (
							<>
								<Button
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => {
										setConfirmingReset(false);
										setPlayerOpen(true);
									}}
								>
									<Film aria-hidden="true" className="size-3.5" />
									Xem recording
								</Button>
								{safeOriginalZoomUrl && (
									<a
										href={safeOriginalZoomUrl}
										target="_blank"
										rel="noopener noreferrer"
										className={cn(
											buttonVariants({ variant: "secondary", size: "sm" }),
											"inline-flex items-center gap-1.5",
										)}
									>
										<ExternalLink aria-hidden="true" className="size-3.5" />
										Mở bản gốc trên Zoom
									</a>
								)}
							</>
						) : recordingUrl ? (
							<a
								href={recordingUrl}
								target="_blank"
								rel="noopener noreferrer"
								className={cn(
									buttonVariants({ variant: "secondary", size: "sm" }),
									"inline-flex items-center gap-1.5",
								)}
							>
								<Film aria-hidden="true" className="size-3.5" />
								Xem recording
								<ExternalLink aria-hidden="true" className="size-3" />
							</a>
						) : null}
						{meeting?.zoomMeetingId && (
							<Button
								type="button"
								variant="secondary"
								size="sm"
								disabled={syncingRec || resettingZoom}
								onClick={() => void handleSyncRecording()}
							>
								<RefreshCw
									aria-hidden="true"
									className={cn("size-3.5", syncingRec && "animate-spin")}
								/>
								{syncingRec ? "Đang đồng bộ…" : "Đồng bộ recording"}
							</Button>
						)}
						{!hasR2Video && (
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => {
									setRecInput(recordingUrl);
									setEditingRec((prev) => !prev);
								}}
							>
								{editingRec
									? "Đóng"
									: recordingUrl
										? "Sửa link"
										: "Gán link tay"}
							</Button>
						)}
					</div>

					{isPartialR2 && (
						<p
							role="note"
							className="rounded-md border border-warn/50 bg-warn-soft px-2.5 py-2 text-foreground text-xs"
						>
							Buổi học có nhiều đoạn ghi hình: hệ thống chỉ lưu đoạn chính trên
							R2, các đoạn còn lại vẫn giữ trên bản gốc Zoom.
						</p>
					)}

					{hasR2Video && expiryDateVN && (
						<p className="text-muted-foreground text-xs tabular-nums">
							Lưu đến {expiryDateVN}
						</p>
					)}

					{meeting?.recordingError && (
						<p className="text-destructive text-xs">{meeting.recordingError}</p>
					)}

					{showPassword && (
						<div className="flex flex-wrap items-center gap-2 text-xs">
							<span>
								{isPartialR2 ? "Mật khẩu bản gốc Zoom:" : "Mật khẩu recording:"}{" "}
								<span className="font-mono">{meeting?.recordingPassword}</span>
							</span>
							<Button
								type="button"
								variant="ghost"
								size="sm"
								aria-label={
									isPartialR2
										? "Sao chép mật khẩu bản gốc Zoom"
										: "Sao chép mật khẩu recording"
								}
								onClick={() => void handleCopyPassword()}
							>
								<Copy aria-hidden="true" className="size-3.5" />
							</Button>
						</div>
					)}

					{editingRec && !hasR2Video && (
						<div className="flex flex-wrap items-center gap-2">
							<Input
								aria-label="Link recording"
								value={recInput}
								onChange={(e) => setRecInput(e.target.value)}
								placeholder="https://zoom.us/rec/share/..."
								disabled={savingRec}
								className="min-w-0 flex-1"
							/>
							<Button
								type="button"
								size="sm"
								disabled={savingRec}
								onClick={() => void handleSaveManualRecording()}
							>
								{savingRec ? "Đang lưu…" : "Lưu"}
							</Button>
						</div>
					)}
				</div>
			)}

			{hasR2Video && dateISO && (
				<RecordingPlayerModal
					open={playerOpen}
					onClose={() => setPlayerOpen(false)}
					title={`Recording buổi học — ${formatSessionDate(dateISO)}`}
					videoUrl={sessionRecordingVideoUrl(classId, dateISO)}
					expiresAt={meeting?.recordingExpiresAt}
				/>
			)}
		</div>
	);
}
