import {
	GRADING_FEEDBACK_AUDIO_ERROR_CODES,
	GRADING_FEEDBACK_AUDIO_MAX_BYTES,
	GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC,
	GRADING_FEEDBACK_AUDIO_MIN_DURATION_SEC,
	type GradingFeedbackAudio,
} from "@teacher-os/api/contracts";
import {
	feedbackAudioDownloadFilename,
	formatAudioDuration,
	formatAudioFileSize,
	GRADING_FEEDBACK_AUDIO_WARN_REMAINING_SEC,
	pauseOtherMediaElements,
	pickSupportedFeedbackAudioMime,
	resolveFeedbackAudioUploadMeta,
} from "@teacher-os/api/lib/feedback-audio";
import { isLikelyInAppBrowser } from "@teacher-os/api/placement-test-contracts";
import { maintenanceWatch } from "@teacher-os/ui/lib/maintenance-watch";
import {
	AlertCircle,
	AlertTriangle,
	Loader2,
	Mic,
	Play,
	RotateCcw,
	Square,
	Trash2,
	Undo2,
	Volume2,
	X,
} from "lucide-react";
import {
	type MutableRefObject,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { isHttpError } from "@/lib/kernel-load-state";
import { reauth } from "@/lib/reauth";

export type FeedbackAudioSyncState = "draft" | "published" | "staged";

export type FeedbackAudioRecorderStatus =
	| "idle"
	| "requesting_mic"
	| "recording"
	| "uploading"
	| "upload_error"
	| "ready"
	| "pending_delete"
	| "error"
	| "unsupported";

export type FeedbackAudioErrorKind =
	| "permission_denied"
	| "not_found"
	| "mic_interrupted"
	| "unsupported_browser"
	| "too_short"
	| "file_too_large"
	| "delete_failed"
	| "upload_failed";

export interface FeedbackAudioUploadInput {
	blob: Blob;
	contentType: string;
	durationSec: number;
}

export interface FeedbackAudioRecorderProps {
	audio: GradingFeedbackAudio | null;
	syncState?: FeedbackAudioSyncState;
	isPublished?: boolean;
	hasPublishedPrevious?: boolean;
	pendingDelete?: boolean;
	readOnly?: boolean;
	disabled?: boolean;
	disabledReason?: string | null;
	resetKey?: string;
	externalLocalUrl?: string | null;
	onUpload: (
		input: FeedbackAudioUploadInput,
		opts: { signal: AbortSignal },
	) => Promise<void>;
	onDelete: () => Promise<void>;
	onUndo?: () => void;
	onFetchAudioUrl: (signal: AbortSignal) => Promise<string>;
	onStateChange?: (state: FeedbackAudioRecorderStatus) => void;
	onLocalUrlChange?: (url: string | null) => void;
	onUnauthorized?: () => void;
	stopButtonRef?: MutableRefObject<HTMLButtonElement | null>;
}

interface PendingUploadRecord {
	blob: Blob;
	contentType: string;
	durationSec: number;
	localUrl: string;
	autoStopped: boolean;
}

interface InlineErrorState {
	kind: FeedbackAudioErrorKind;
	message: string;
	retryAction: "record" | "delete" | "none";
}

interface UploadErrorState {
	kind: FeedbackAudioErrorKind;
	retryable: boolean;
	message: string;
}

type RecorderPhase =
	| "idle"
	| "requesting_mic"
	| "recording"
	| "uploading"
	| "upload_error";

const WARN_AT_SECONDS =
	GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC -
	GRADING_FEEDBACK_AUDIO_WARN_REMAINING_SEC;

function isAudioRecordingSupported(): boolean {
	if (typeof window === "undefined" || typeof navigator === "undefined") {
		return false;
	}
	if (window.isSecureContext === false) {
		return false;
	}
	return (
		typeof navigator.mediaDevices?.getUserMedia === "function" &&
		typeof window.MediaRecorder === "function"
	);
}

function classifyMediaError(error: unknown): {
	kind: FeedbackAudioErrorKind;
	message: string;
} {
	const name =
		typeof error === "object" && error !== null && "name" in error
			? String((error as { name?: unknown }).name ?? "")
			: "";
	if (
		name === "NotAllowedError" ||
		name === "PermissionDeniedError" ||
		name === "SecurityError"
	) {
		return {
			kind: "permission_denied",
			message:
				"Bạn chưa cấp quyền sử dụng Micro cho trang này. Hãy bấm biểu tượng ổ khoá trên thanh địa chỉ để cho phép Micro rồi thử lại.",
		};
	}
	if (name === "NotFoundError" || name === "DevicesNotFoundError") {
		return {
			kind: "not_found",
			message:
				"Không tìm thấy thiết bị Micro nào trên máy. Vui lòng kiểm tra kết nối Micro rồi thử lại.",
		};
	}
	return {
		kind: "mic_interrupted",
		message:
			"Kết nối Micro bị gián đoạn hoặc đang được ứng dụng khác (như Zoom/Meet) sử dụng. Kiểm tra lại Micro và thử ghi lại.",
	};
}

function classifyUploadError(error: unknown): UploadErrorState {
	if (isHttpError(error)) {
		const code = error.code ?? error.reason;
		if (
			error.status === 413 ||
			code === GRADING_FEEDBACK_AUDIO_ERROR_CODES.AUDIO_TOO_LARGE
		) {
			return {
				kind: "file_too_large",
				retryable: false,
				message:
					"Bản ghi âm vượt quá giới hạn dung lượng 15 MB. Vui lòng ghi ngắn gọn hơn rồi thử lại.",
			};
		}
		if (
			error.status === 415 ||
			code === GRADING_FEEDBACK_AUDIO_ERROR_CODES.UNSUPPORTED_AUDIO_TYPE
		) {
			return {
				kind: "upload_failed",
				retryable: false,
				message: "Định dạng âm thanh không được hỗ trợ. Vui lòng ghi lại.",
			};
		}
		if (error.status === 400) {
			if (code === GRADING_FEEDBACK_AUDIO_ERROR_CODES.AUDIO_TOO_SHORT) {
				return {
					kind: "too_short",
					retryable: false,
					message:
						"Bản ghi quá ngắn (tối thiểu 1 giây). Vui lòng giữ nút ghi lâu hơn một chút.",
				};
			}
			return {
				kind: "upload_failed",
				retryable: false,
				message:
					"Bản ghi âm không hợp lệ hoặc vượt thời lượng cho phép. Vui lòng ghi lại.",
			};
		}
		if (error.status === 403) {
			return {
				kind: "upload_failed",
				retryable: false,
				message: "Bạn không có quyền tải bản ghi âm nhận xét cho bài này.",
			};
		}
		if (error.status === 409) {
			return {
				kind: "upload_failed",
				retryable: false,
				message:
					"Trạng thái bài chấm vừa thay đổi ở nơi khác. Hãy tải lại trang hoặc ghi lại.",
			};
		}
	}
	return {
		kind: "upload_failed",
		retryable: true,
		message:
			"Không tải được bản ghi âm lên máy chủ. Vui lòng kiểm tra mạng và thử tải lại.",
	};
}

function classifyDeleteError(error: unknown): string {
	if (isHttpError(error)) {
		if (error.status === 403) {
			return "Bạn không có quyền xoá bản ghi âm này.";
		}
		if (error.status === 409) {
			return "Không xoá được vì trạng thái bài chấm đã thay đổi. Vui lòng tải lại trang.";
		}
	}
	return "Không xoá được bản ghi âm. Vui lòng thử lại.";
}

function stopTracks(stream: MediaStream | null): void {
	if (!stream) return;
	for (const track of stream.getTracks()) {
		try {
			track.stop();
		} catch {
			// Bỏ qua lỗi dừng track khi thiết bị đã ngắt.
		}
	}
}

function safeRevokeObjectUrl(url: string | null | undefined): void {
	if (!url || typeof URL.revokeObjectURL !== "function") return;
	try {
		URL.revokeObjectURL(url);
	} catch {
		// Bỏ qua nếu URL không hợp lệ trong môi trường test.
	}
}

/**
 * Khối ghi âm nhận xét song song văn bản cho giáo viên (`ux-spec.md` Mục 1.3 & 5.6).
 * Hỗ trợ đủ 9 trạng thái: idle, requesting_mic, recording, uploading, upload_error,
 * ready (draft/published/staged), pending_delete, error (8 mã), unsupported, readOnly.
 */
export function FeedbackAudioRecorder({
	audio,
	syncState = "draft",
	isPublished = false,
	hasPublishedPrevious = false,
	pendingDelete = false,
	readOnly = false,
	disabled = false,
	disabledReason = null,
	resetKey,
	externalLocalUrl = null,
	onUpload,
	onDelete,
	onUndo,
	onFetchAudioUrl,
	onStateChange,
	onLocalUrlChange,
	onUnauthorized,
	stopButtonRef,
}: FeedbackAudioRecorderProps) {
	const [phase, setPhase] = useState<RecorderPhase>("idle");
	const [elapsedSec, setElapsedSec] = useState(0);
	const [isReRecording, setIsReRecording] = useState(false);
	const [autoStoppedNotice, setAutoStoppedNotice] = useState(false);
	const [inlineError, setInlineError] = useState<InlineErrorState | null>(null);
	const [pendingUpload, setPendingUpload] =
		useState<PendingUploadRecord | null>(null);
	const [uploadError, setUploadError] = useState<UploadErrorState | null>(null);

	// Local URL sở hữu bởi component khi vừa ghi nháp (!isPublished).
	const [ownedLocalUrl, setOwnedLocalUrl] = useState<string | null>(null);
	const [fetchedUrl, setFetchedUrl] = useState<string | null>(null);
	const [fetchingAudio, setFetchingAudio] = useState(false);
	const [fetchError, setFetchError] = useState(false);
	const [playbackError, setPlaybackError] = useState(false);

	const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
	const [deleting, setDeleting] = useState(false);
	const [liveStatus, setLiveStatus] = useState("");

	const sessionTokenRef = useRef(0);
	const unmountedRef = useRef(false);
	const intentionalStopRef = useRef(false);
	const discardingRef = useRef(false);
	const autoStoppedRef = useRef(false);
	const warned30sRef = useRef(false);
	const startedAtRef = useRef(0);
	const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const streamRef = useRef<MediaStream | null>(null);
	const trackCleanupRef = useRef<(() => void) | null>(null);
	const recorderRef = useRef<MediaRecorder | null>(null);
	const uploadAbortRef = useRef<AbortController | null>(null);
	const uploadAbortedByUserRef = useRef(false);
	const fetchAbortRef = useRef<AbortController | null>(null);

	const ownedLocalUrlRef = useRef<string | null>(null);
	ownedLocalUrlRef.current = ownedLocalUrl;
	const pendingUploadRef = useRef<PendingUploadRecord | null>(null);
	pendingUploadRef.current = pendingUpload;
	const fetchedUrlRef = useRef<string | null>(null);
	fetchedUrlRef.current = fetchedUrl;
	const onLocalUrlChangeRef = useRef(onLocalUrlChange);
	onLocalUrlChangeRef.current = onLocalUrlChange;
	const onUnauthorizedRef = useRef(onUnauthorized);
	onUnauthorizedRef.current = onUnauthorized;

	const recordBtnRef = useRef<HTMLButtonElement | null>(null);
	const reRecordBtnRef = useRef<HTMLButtonElement | null>(null);
	const stopBtnRef = useRef<HTMLButtonElement | null>(null);
	const retryUploadBtnRef = useRef<HTMLButtonElement | null>(null);
	const deleteBtnRef = useRef<HTMLButtonElement | null>(null);
	const undoBtnRef = useRef<HTMLButtonElement | null>(null);
	const audioRef = useRef<HTMLAudioElement | null>(null);
	const lastTriggerRef = useRef<"record" | "re-record">("record");
	const shouldAutoPlayFetchedRef = useRef(false);

	const supported = isAudioRecordingSupported();
	const effectiveSyncState: FeedbackAudioSyncState = isPublished
		? syncState
		: "draft";

	const effectiveState: FeedbackAudioRecorderStatus =
		phase === "requesting_mic"
			? "requesting_mic"
			: phase === "recording"
				? "recording"
				: phase === "uploading"
					? "uploading"
					: phase === "upload_error"
						? "upload_error"
						: pendingDelete && isPublished
							? "pending_delete"
							: audio !== null
								? "ready"
								: inlineError !== null
									? "error"
									: !readOnly && !supported
										? "unsupported"
										: "idle";

	useEffect(() => {
		onStateChange?.(effectiveState);
	}, [effectiveState, onStateChange]);

	const clearTimer = useCallback(() => {
		if (timerRef.current !== null) {
			clearInterval(timerRef.current);
			timerRef.current = null;
		}
	}, []);

	const teardownMedia = useCallback(() => {
		clearTimer();
		intentionalStopRef.current = true;
		if (trackCleanupRef.current) {
			trackCleanupRef.current();
			trackCleanupRef.current = null;
		}
		const rec = recorderRef.current;
		recorderRef.current = null;
		if (rec && rec.state !== "inactive") {
			try {
				rec.stop();
			} catch {
				// Bỏ qua lỗi stop recorder đã đóng.
			}
		}
		stopTracks(streamRef.current);
		streamRef.current = null;
	}, [clearTimer]);

	const cleanupOwnedResources = useCallback(() => {
		sessionTokenRef.current += 1;
		teardownMedia();
		if (uploadAbortRef.current) {
			uploadAbortRef.current.abort();
			uploadAbortRef.current = null;
		}
		if (fetchAbortRef.current) {
			fetchAbortRef.current.abort();
			fetchAbortRef.current = null;
		}
		safeRevokeObjectUrl(ownedLocalUrlRef.current);
		ownedLocalUrlRef.current = null;
		safeRevokeObjectUrl(pendingUploadRef.current?.localUrl);
		pendingUploadRef.current = null;
		safeRevokeObjectUrl(fetchedUrlRef.current);
		fetchedUrlRef.current = null;
	}, [teardownMedia]);

	useEffect(() => {
		unmountedRef.current = false;
		return () => {
			unmountedRef.current = true;
			cleanupOwnedResources();
		};
	}, [cleanupOwnedResources]);

	const prevResetKeyRef = useRef(resetKey);
	useEffect(() => {
		if (prevResetKeyRef.current === resetKey) return;
		prevResetKeyRef.current = resetKey;
		cleanupOwnedResources();
		onLocalUrlChangeRef.current?.(null);
		setPhase("idle");
		setElapsedSec(0);
		setIsReRecording(false);
		setAutoStoppedNotice(false);
		setInlineError(null);
		setPendingUpload(null);
		setUploadError(null);
		setOwnedLocalUrl(null);
		setFetchedUrl(null);
		setFetchingAudio(false);
		setFetchError(false);
		setPlaybackError(false);
		setConfirmDeleteOpen(false);
		setDeleting(false);
		setLiveStatus("");
	}, [resetKey, cleanupOwnedResources]);

	// Khi metadata audio đổi (ghi lại hoặc bài đã publish có bản mới), xoá fetchedUrl cũ.
	const prevAudioStampRef = useRef(audio?.uploadedAt ?? null);
	useEffect(() => {
		const nextStamp = audio?.uploadedAt ?? null;
		if (prevAudioStampRef.current === nextStamp) return;
		prevAudioStampRef.current = nextStamp;
		if (fetchAbortRef.current) {
			fetchAbortRef.current.abort();
			fetchAbortRef.current = null;
		}
		setFetchedUrl((prev) => {
			safeRevokeObjectUrl(prev);
			return null;
		});
		setFetchingAudio(false);
		setFetchError(false);
		setPlaybackError(false);
		if (nextStamp === null && ownedLocalUrlRef.current) {
			safeRevokeObjectUrl(ownedLocalUrlRef.current);
			setOwnedLocalUrl(null);
			onLocalUrlChangeRef.current?.(null);
		}
	}, [audio?.uploadedAt]);

	const restoreTriggerFocus = useCallback(() => {
		requestAnimationFrame(() => {
			if (unmountedRef.current) return;
			if (lastTriggerRef.current === "re-record" && reRecordBtnRef.current) {
				reRecordBtnRef.current.focus();
			} else if (recordBtnRef.current) {
				recordBtnRef.current.focus();
			}
		});
	}, []);

	const executeUpload = useCallback(
		async (record: PendingUploadRecord) => {
			const controller = new AbortController();
			uploadAbortRef.current = controller;
			uploadAbortedByUserRef.current = false;
			setPendingUpload(record);
			setUploadError(null);
			setPhase("uploading");

			try {
				await onUpload(
					{
						blob: record.blob,
						contentType: record.contentType,
						durationSec: record.durationSec,
					},
					{ signal: controller.signal },
				);
				if (unmountedRef.current || controller.signal.aborted) {
					return;
				}
				uploadAbortRef.current = null;
				setPendingUpload(null);
				setUploadError(null);
				setConfirmDeleteOpen(false);
				setFetchError(false);
				setPlaybackError(false);
				setFetchedUrl((prev) => {
					safeRevokeObjectUrl(prev);
					return null;
				});

				if (isPublished) {
					// Parent tạo và sở hữu externalLocalUrl cho bản staged post-publish.
					safeRevokeObjectUrl(record.localUrl);
					setLiveStatus(
						"Đã ghi bản nhận xét mới — bấm Cập nhật điểm để gửi cho học viên.",
					);
				} else {
					setOwnedLocalUrl((prev) => {
						if (prev && prev !== record.localUrl) {
							safeRevokeObjectUrl(prev);
						}
						return record.localUrl;
					});
					onLocalUrlChangeRef.current?.(record.localUrl);
					setLiveStatus("Đã lưu bản ghi âm nháp.");
				}
				if (record.autoStopped) {
					setAutoStoppedNotice(true);
				}
				setPhase("idle");
			} catch (err) {
				uploadAbortRef.current = null;
				if (unmountedRef.current) {
					safeRevokeObjectUrl(record.localUrl);
					return;
				}
				if (isHttpError(err) && err.status === 401) {
					safeRevokeObjectUrl(record.localUrl);
					setPendingUpload(null);
					setPhase("idle");
					(onUnauthorizedRef.current ?? reauth)();
					return;
				}
				if (uploadAbortedByUserRef.current || controller.signal.aborted) {
					setUploadError({
						kind: "upload_failed",
						retryable: true,
						message:
							"Đã huỷ tải bản ghi âm lên máy chủ. Bạn có thể thử tải lại hoặc huỷ bản ghi này.",
					});
					setPhase("upload_error");
					return;
				}
				const classified = classifyUploadError(err);
				setUploadError(classified);
				setPhase("upload_error");
				requestAnimationFrame(() => {
					if (!unmountedRef.current && classified.retryable) {
						retryUploadBtnRef.current?.focus();
					}
				});
			}
		},
		[isPublished, onUpload],
	);

	const startRecording = useCallback(
		async (trigger: "record" | "re-record") => {
			if (readOnly || disabled) return;
			if (!isAudioRecordingSupported()) {
				setInlineError({
					kind: "unsupported_browser",
					retryAction: "none",
					message:
						"Trình duyệt hiện tại chưa hỗ trợ ghi âm trực tiếp — bạn vẫn có thể nhập nhận xét bằng văn bản.",
				});
				return;
			}

			lastTriggerRef.current = trigger;
			const token = sessionTokenRef.current + 1;
			sessionTokenRef.current = token;
			setInlineError(null);
			setAutoStoppedNotice(false);
			setConfirmDeleteOpen(false);
			setIsReRecording(audio !== null || pendingDelete);
			setElapsedSec(0);
			setPhase("requesting_mic");

			pauseOtherMediaElements();

			let stream: MediaStream;
			try {
				stream = await navigator.mediaDevices.getUserMedia({
					audio: true,
					video: false,
				});
			} catch (err) {
				if (token !== sessionTokenRef.current || unmountedRef.current) return;
				const classified = classifyMediaError(err);
				setInlineError({
					kind: classified.kind,
					retryAction: "record",
					message: classified.message,
				});
				setPhase("idle");
				return;
			}

			if (token !== sessionTokenRef.current || unmountedRef.current) {
				stopTracks(stream);
				return;
			}

			// Cấp quyền micro xong mới biết đang bảo trì: không thu ngầm dưới trang đó.
			if (maintenanceWatch.isActive()) {
				stopTracks(stream);
				setPhase("idle");
				return;
			}

			const mime = pickSupportedFeedbackAudioMime(window.MediaRecorder);
			let recorder: MediaRecorder;
			try {
				recorder = mime
					? new window.MediaRecorder(stream, { mimeType: mime })
					: new window.MediaRecorder(stream);
			} catch {
				stopTracks(stream);
				setInlineError({
					kind: "mic_interrupted",
					retryAction: "record",
					message:
						"Không thể khởi tạo bộ ghi âm. Vui lòng kiểm tra Micro và thử lại.",
				});
				setPhase("idle");
				return;
			}

			streamRef.current = stream;
			recorderRef.current = recorder;
			intentionalStopRef.current = false;
			discardingRef.current = false;
			autoStoppedRef.current = false;
			warned30sRef.current = false;
			const chunks: Blob[] = [];

			const tracks = stream.getTracks();
			const onTrackEnded = () => {
				if (
					intentionalStopRef.current ||
					token !== sessionTokenRef.current ||
					unmountedRef.current
				) {
					return;
				}
				discardingRef.current = true;
				teardownMedia();
				setPhase("idle");
				setInlineError({
					kind: "mic_interrupted",
					retryAction: "record",
					message:
						"Kết nối Micro bị gián đoạn hoặc đang được ứng dụng khác (như Zoom/Meet) sử dụng. Kiểm tra lại Micro và thử ghi lại.",
				});
			};
			for (const track of tracks) {
				track.addEventListener("ended", onTrackEnded);
			}
			trackCleanupRef.current = () => {
				for (const track of tracks) {
					track.removeEventListener("ended", onTrackEnded);
				}
			};

			recorder.ondataavailable = (event: BlobEvent) => {
				if (event.data && event.data.size > 0) {
					chunks.push(event.data);
				}
			};

			recorder.onstop = () => {
				clearTimer();
				intentionalStopRef.current = true;
				if (trackCleanupRef.current) {
					trackCleanupRef.current();
					trackCleanupRef.current = null;
				}
				stopTracks(streamRef.current);
				streamRef.current = null;
				recorderRef.current = null;

				if (
					token !== sessionTokenRef.current ||
					unmountedRef.current ||
					discardingRef.current
				) {
					setPhase("idle");
					restoreTriggerFocus();
					return;
				}

				const durationMs = Math.max(0, Date.now() - startedAtRef.current);
				const resolvedType = recorder.mimeType || mime || "audio/webm";
				const blob = new Blob(chunks, { type: resolvedType });

				if (
					(!autoStoppedRef.current &&
						durationMs < GRADING_FEEDBACK_AUDIO_MIN_DURATION_SEC * 1000) ||
					blob.size === 0
				) {
					setInlineError({
						kind: "too_short",
						retryAction: "record",
						message:
							"Bản ghi quá ngắn (tối thiểu 1 giây). Vui lòng giữ nút ghi lâu hơn một chút.",
					});
					setPhase("idle");
					return;
				}

				if (blob.size > GRADING_FEEDBACK_AUDIO_MAX_BYTES) {
					setInlineError({
						kind: "file_too_large",
						retryAction: "record",
						message:
							"Bản ghi âm vượt quá giới hạn dung lượng 15 MB. Vui lòng ghi ngắn gọn hơn rồi thử lại.",
					});
					setPhase("idle");
					return;
				}

				const durationSec = autoStoppedRef.current
					? GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC
					: Math.min(
							GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC,
							Math.max(
								GRADING_FEEDBACK_AUDIO_MIN_DURATION_SEC,
								Math.round(durationMs / 1000),
							),
						);

				void (async () => {
					let headBytes: Uint8Array | null = null;
					try {
						const buf = await blob.slice(0, 64).arrayBuffer();
						headBytes = new Uint8Array(buf);
					} catch {
						headBytes = null;
					}
					if (token !== sessionTokenRef.current || unmountedRef.current) return;
					const { contentType } = resolveFeedbackAudioUploadMeta(
						blob.type,
						headBytes,
					);
					const localUrl = URL.createObjectURL(blob);
					if (pendingUploadRef.current?.localUrl) {
						safeRevokeObjectUrl(pendingUploadRef.current.localUrl);
					}
					await executeUpload({
						blob,
						contentType,
						durationSec,
						localUrl,
						autoStopped: autoStoppedRef.current,
					});
				})();
			};

			startedAtRef.current = Date.now();
			try {
				recorder.start();
			} catch {
				teardownMedia();
				setInlineError({
					kind: "mic_interrupted",
					retryAction: "record",
					message:
						"Không thể bắt đầu ghi âm. Vui lòng kiểm tra Micro và thử lại.",
				});
				setPhase("idle");
				return;
			}

			setPhase("recording");
			setLiveStatus("Đã bắt đầu ghi âm nhận xét.");
			requestAnimationFrame(() => {
				if (!unmountedRef.current) {
					stopBtnRef.current?.focus();
				}
			});

			timerRef.current = setInterval(() => {
				const elapsed = Math.min(
					GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC,
					Math.floor((Date.now() - startedAtRef.current) / 1000),
				);
				setElapsedSec(elapsed);
				if (elapsed >= WARN_AT_SECONDS && !warned30sRef.current) {
					warned30sRef.current = true;
					setLiveStatus("Còn 30 giây trước khi đạt giới hạn 5 phút.");
				}
				if (
					elapsed >= GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC &&
					!autoStoppedRef.current
				) {
					autoStoppedRef.current = true;
					intentionalStopRef.current = true;
					setLiveStatus("Đã đạt thời lượng tối đa 05:00 — đang lưu bản ghi.");
					clearTimer();
					const active = recorderRef.current;
					if (active && active.state !== "inactive") {
						try {
							active.stop();
						} catch {
							// Bỏ qua lỗi khi recorder vừa dừng.
						}
					}
				}
			}, 250);
		},
		[
			audio,
			clearTimer,
			disabled,
			executeUpload,
			pendingDelete,
			readOnly,
			restoreTriggerFocus,
			teardownMedia,
		],
	);

	// Trang bảo trì che mất nút Dừng. Dừng thu và giữ lại đoạn đã ghi để tải lên sau.
	useEffect(
		() =>
			maintenanceWatch.subscribe(() => {
				const active = recorderRef.current;
				if (
					!maintenanceWatch.isActive() ||
					!active ||
					active.state === "inactive"
				) {
					return;
				}
				intentionalStopRef.current = true;
				clearTimer();
				active.stop();
			}),
		[clearTimer],
	);

	const handleCancelRequestOrRecording = useCallback(() => {
		sessionTokenRef.current += 1;
		discardingRef.current = true;
		intentionalStopRef.current = true;
		if (phase === "requesting_mic") {
			teardownMedia();
			setPhase("idle");
			restoreTriggerFocus();
			return;
		}
		if (phase === "recording") {
			const rec = recorderRef.current;
			if (rec && rec.state !== "inactive") {
				try {
					rec.stop();
				} catch {
					teardownMedia();
					setPhase("idle");
					restoreTriggerFocus();
				}
			} else {
				teardownMedia();
				setPhase("idle");
				restoreTriggerFocus();
			}
		}
	}, [phase, restoreTriggerFocus, teardownMedia]);

	const handleStopAndSave = useCallback(() => {
		if (phase !== "recording") return;
		intentionalStopRef.current = true;
		discardingRef.current = false;
		clearTimer();
		const rec = recorderRef.current;
		if (rec && rec.state !== "inactive") {
			try {
				rec.stop();
			} catch {
				teardownMedia();
				setPhase("idle");
			}
		}
	}, [clearTimer, phase, teardownMedia]);

	const handleCancelUpload = useCallback(() => {
		if (phase !== "uploading" || !uploadAbortRef.current) return;
		uploadAbortedByUserRef.current = true;
		uploadAbortRef.current.abort();
	}, [phase]);

	const handleRetryUpload = useCallback(() => {
		if (!pendingUpload) return;
		void executeUpload(pendingUpload);
	}, [executeUpload, pendingUpload]);

	const handleDiscardPendingUpload = useCallback(() => {
		if (pendingUploadRef.current?.localUrl) {
			safeRevokeObjectUrl(pendingUploadRef.current.localUrl);
		}
		setPendingUpload(null);
		setUploadError(null);
		setPhase("idle");
		restoreTriggerFocus();
	}, [restoreTriggerFocus]);

	const handleFetchForPlayback = useCallback(async () => {
		if (fetchingAudio) return;
		if (fetchAbortRef.current) {
			fetchAbortRef.current.abort();
		}
		const controller = new AbortController();
		fetchAbortRef.current = controller;
		setFetchingAudio(true);
		setFetchError(false);
		setPlaybackError(false);
		setLiveStatus("Đang tải bản ghi âm…");
		try {
			const url = await onFetchAudioUrl(controller.signal);
			if (controller.signal.aborted || unmountedRef.current) {
				safeRevokeObjectUrl(url);
				return;
			}
			shouldAutoPlayFetchedRef.current = true;
			setFetchedUrl((prev) => {
				safeRevokeObjectUrl(prev);
				return url;
			});
		} catch (err) {
			if (controller.signal.aborted || unmountedRef.current) return;
			if (isHttpError(err) && err.status === 401) {
				(onUnauthorizedRef.current ?? reauth)();
				return;
			}
			setFetchError(true);
		} finally {
			if (!controller.signal.aborted && !unmountedRef.current) {
				setFetchingAudio(false);
			}
		}
	}, [fetchingAudio, onFetchAudioUrl]);

	useEffect(() => {
		if (!fetchedUrl || !shouldAutoPlayFetchedRef.current) return;
		shouldAutoPlayFetchedRef.current = false;
		const el = audioRef.current;
		if (!el) return;
		pauseOtherMediaElements(el);
		try {
			const res = el.play?.();
			if (res && typeof res.catch === "function") {
				void res.catch(() => {
					// Trình duyệt có thể chặn autoplay sau async fetch — giữ nguyên player cho người dùng bấm phát.
				});
			}
		} catch {
			// Bỏ qua trong JSDOM hoặc khi trình duyệt chặn autoplay.
		}
	}, [fetchedUrl]);

	const handleConfirmDelete = useCallback(async () => {
		if (deleting) return;
		setDeleting(true);
		setInlineError(null);
		try {
			await onDelete();
			if (unmountedRef.current) return;
			setConfirmDeleteOpen(false);
			setAutoStoppedNotice(false);
			if (ownedLocalUrlRef.current) {
				safeRevokeObjectUrl(ownedLocalUrlRef.current);
				setOwnedLocalUrl(null);
				onLocalUrlChangeRef.current?.(null);
			}
			if (fetchedUrlRef.current) {
				safeRevokeObjectUrl(fetchedUrlRef.current);
				setFetchedUrl(null);
			}
			setLiveStatus("Đã xoá bản ghi âm.");
			requestAnimationFrame(() => {
				if (unmountedRef.current) return;
				if (undoBtnRef.current) {
					undoBtnRef.current.focus();
				} else {
					recordBtnRef.current?.focus();
				}
			});
		} catch (err) {
			if (unmountedRef.current) return;
			if (isHttpError(err) && err.status === 401) {
				(onUnauthorizedRef.current ?? reauth)();
				return;
			}
			setInlineError({
				kind: "delete_failed",
				retryAction: "delete",
				message: classifyDeleteError(err),
			});
		} finally {
			if (!unmountedRef.current) {
				setDeleting(false);
			}
		}
	}, [deleting, onDelete]);

	useEffect(() => {
		if (!confirmDeleteOpen) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape" && !deleting) {
				event.preventDefault();
				setConfirmDeleteOpen(false);
				requestAnimationFrame(() => {
					deleteBtnRef.current?.focus();
				});
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [confirmDeleteOpen, deleting]);

	const activePlayUrl = externalLocalUrl ?? ownedLocalUrl ?? fetchedUrl;
	const isInAppWebView =
		typeof navigator !== "undefined" &&
		isLikelyInAppBrowser(navigator.userAgent);

	const renderInlineErrorBanner = (err: InlineErrorState) => {
		const isWarnStyle =
			err.kind === "not_found" ||
			err.kind === "too_short" ||
			err.kind === "unsupported_browser";
		return (
			<div
				role="alert"
				data-testid="audio-feedback-error"
				data-error-kind={err.kind}
				className={cn(
					"flex flex-col gap-2 rounded-lg border p-3 text-foreground text-xs",
					isWarnStyle
						? "border-warn/50 bg-warn-soft"
						: "border-destructive/40 bg-destructive-soft",
				)}
			>
				<div className="flex items-start gap-2">
					<AlertCircle
						aria-hidden="true"
						className={cn(
							"mt-0.5 size-4 shrink-0",
							isWarnStyle ? "text-warn" : "text-destructive",
						)}
					/>
					<p className="leading-relaxed">{err.message}</p>
				</div>
				<div className="flex flex-wrap gap-2">
					{err.retryAction === "record" && !readOnly && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							className="min-h-11 border-input bg-background sm:min-h-8"
							disabled={disabled}
							onClick={() =>
								void startRecording(
									audio !== null || pendingDelete ? "re-record" : "record",
								)
							}
						>
							{err.kind === "mic_interrupted"
								? "Thử ghi lại"
								: err.kind === "too_short" || err.kind === "file_too_large"
									? "Ghi lại"
									: "Thử lại"}
						</Button>
					)}
					{err.retryAction === "delete" && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							className="min-h-11 border-input bg-background sm:min-h-8"
							disabled={deleting}
							onClick={() => void handleConfirmDelete()}
						>
							Thử lại
						</Button>
					)}
					<Button
						type="button"
						variant="ghost"
						size="sm"
						className="min-h-11 sm:min-h-8"
						onClick={() => setInlineError(null)}
					>
						Đóng
					</Button>
				</div>
			</div>
		);
	};

	const renderBody = () => {
		if (effectiveState === "requesting_mic") {
			return (
				<div
					aria-busy="true"
					className="flex @[340px]:flex-row flex-col @[340px]:items-center @[340px]:justify-between gap-2.5 rounded-lg border border-border bg-muted/30 p-3"
				>
					<div className="flex min-w-0 items-start gap-2.5">
						<Loader2
							aria-hidden="true"
							className="mt-0.5 size-4 shrink-0 text-muted-foreground motion-safe:animate-spin motion-reduce:animate-none"
						/>
						<div className="min-w-0">
							<p className="font-medium text-foreground text-sm">
								Đang xin quyền Micro…
							</p>
							<p className="text-muted-foreground text-xs">
								Bấm Cho phép trên hộp thoại của trình duyệt.
							</p>
						</div>
					</div>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						data-testid="audio-feedback-cancel-btn"
						className="min-h-11 @[340px]:w-auto w-full sm:min-h-8"
						onClick={handleCancelRequestOrRecording}
					>
						Huỷ
					</Button>
				</div>
			);
		}

		if (effectiveState === "recording") {
			const progressPct = Math.min(
				100,
				Math.round(
					(elapsedSec / GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC) * 100,
				),
			);
			const nearLimit = elapsedSec >= WARN_AT_SECONDS;

			return (
				<div className="flex flex-col gap-2.5 rounded-lg border border-destructive/50 bg-destructive-soft p-3.5 transition-colors duration-150">
					<div className="flex items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							<span
								aria-hidden="true"
								className="size-2.5 shrink-0 rounded-full bg-destructive motion-safe:animate-pulse motion-reduce:ring-2 motion-reduce:ring-destructive/30"
							/>
							<span className="font-medium text-foreground text-sm">
								Đang ghi âm
							</span>
						</div>
						<span
							data-testid="audio-feedback-timer"
							className="font-mono font-semibold text-foreground text-sm tabular-nums"
						>
							{formatAudioDuration(elapsedSec)} /{" "}
							{formatAudioDuration(GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC)}
						</span>
					</div>

					<div
						role="progressbar"
						aria-label="Thời lượng ghi âm"
						aria-valuemin={0}
						aria-valuemax={GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC}
						aria-valuenow={elapsedSec}
						className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
					>
						<div
							className={cn(
								"h-full transition-all duration-150",
								nearLimit ? "bg-warn" : "bg-primary",
							)}
							style={{ width: `${progressPct}%` }}
						/>
					</div>

					{isReRecording && (
						<p className="text-muted-foreground text-xs">
							Bản ghi cũ vẫn được giữ nguyên cho tới khi bạn bấm Dừng &amp; lưu.
						</p>
					)}

					{nearLimit && (
						<p
							data-testid="audio-feedback-limit-warning"
							className="rounded-md border border-warn/50 bg-warn-soft px-2.5 py-1.5 text-foreground text-xs"
						>
							Sắp đạt giới hạn 05:00 — hệ thống sẽ tự dừng và giữ bản ghi.
						</p>
					)}

					<div className="flex flex-wrap items-center gap-2">
						<Button
							ref={(el) => {
								stopBtnRef.current = el;
								if (stopButtonRef) {
									stopButtonRef.current = el;
								}
							}}
							type="button"
							variant="default"
							size="sm"
							data-testid="audio-feedback-stop-btn"
							className="min-h-11 flex-1 sm:min-h-9"
							onClick={handleStopAndSave}
						>
							<Square aria-hidden="true" className="size-3.5 fill-current" />
							Dừng &amp; lưu
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							data-testid="audio-feedback-cancel-btn"
							className="min-h-11 border-input bg-background sm:min-h-9"
							onClick={handleCancelRequestOrRecording}
						>
							<X aria-hidden="true" className="size-3.5" />
							Huỷ
						</Button>
					</div>
				</div>
			);
		}

		if (effectiveState === "uploading") {
			return (
				<div
					aria-busy="true"
					data-testid="audio-feedback-uploading"
					className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3.5"
				>
					<div className="flex items-center justify-between gap-2">
						<div className="flex min-w-0 items-center gap-2">
							<Loader2
								aria-hidden="true"
								className="size-4 shrink-0 text-muted-foreground motion-safe:animate-spin motion-reduce:animate-none"
							/>
							<span className="font-medium text-foreground text-sm">
								Đang tải bản ghi âm lên…
							</span>
						</div>
						{pendingUpload && (
							<span className="font-mono text-muted-foreground text-xs tabular-nums">
								{formatAudioDuration(pendingUpload.durationSec)}
							</span>
						)}
					</div>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<p className="text-muted-foreground text-xs">
							Vui lòng giữ trang mở trong giây lát.
						</p>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							data-testid="audio-feedback-upload-cancel-btn"
							className="min-h-11 sm:min-h-8"
							onClick={handleCancelUpload}
						>
							Huỷ tải lên
						</Button>
					</div>
				</div>
			);
		}

		if (effectiveState === "upload_error" && uploadError) {
			return (
				<div
					role="alert"
					data-testid="audio-feedback-error"
					data-error-kind={uploadError.kind}
					className="flex flex-col gap-2.5 rounded-lg border border-destructive/50 bg-destructive-soft p-3.5 text-foreground"
				>
					<div className="flex items-start justify-between gap-2">
						<div className="flex min-w-0 items-start gap-2">
							<AlertCircle
								aria-hidden="true"
								className="mt-0.5 size-4 shrink-0 text-destructive"
							/>
							<div className="min-w-0">
								<p className="font-medium text-foreground text-sm">
									Không tải được bản ghi âm lên máy chủ
								</p>
								<p className="mt-0.5 text-foreground text-xs leading-relaxed">
									{uploadError.message}
								</p>
							</div>
						</div>
						{pendingUpload && (
							<span className="shrink-0 font-mono text-muted-foreground text-xs tabular-nums">
								{formatAudioDuration(pendingUpload.durationSec)}
							</span>
						)}
					</div>

					{uploadError.retryable && pendingUpload?.localUrl && (
						// biome-ignore lint/a11y/useMediaCaption: bản ghi âm nhận xét tạm của giáo viên không có phụ đề.
						<audio
							controls
							preload="metadata"
							src={pendingUpload.localUrl}
							aria-label="Bản ghi âm tạm chưa tải lên"
							className="h-11 w-full min-w-0 sm:h-10"
							onPlay={(e) => pauseOtherMediaElements(e.currentTarget)}
						/>
					)}

					<div className="flex flex-wrap gap-2">
						{uploadError.retryable && (
							<Button
								ref={retryUploadBtnRef}
								type="button"
								variant="default"
								size="sm"
								data-testid="audio-feedback-retry-upload-btn"
								className="min-h-11 sm:min-h-8"
								onClick={handleRetryUpload}
							>
								Thử tải lại
							</Button>
						)}
						<Button
							ref={reRecordBtnRef}
							type="button"
							variant="outline"
							size="sm"
							data-testid="audio-feedback-re-record-btn"
							className="min-h-11 border-input bg-background sm:min-h-8"
							disabled={disabled}
							onClick={() => void startRecording("re-record")}
						>
							Ghi lại
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							data-testid="audio-feedback-discard-btn"
							className="min-h-11 sm:min-h-8"
							onClick={handleDiscardPendingUpload}
						>
							Huỷ bản ghi này
						</Button>
					</div>
				</div>
			);
		}

		if (effectiveState === "pending_delete") {
			return (
				<div
					data-testid="audio-feedback-pending-delete"
					className="flex flex-col gap-2.5 rounded-lg border border-warn/60 bg-warn-soft p-3.5 text-foreground"
				>
					<div className="flex items-start gap-2">
						<AlertTriangle
							aria-hidden="true"
							className="mt-0.5 size-4 shrink-0 text-warn"
						/>
						<div className="min-w-0">
							<p className="font-medium text-foreground text-sm">
								Bản ghi âm sẽ bị gỡ sau khi cập nhật
							</p>
							<p className="mt-0.5 text-muted-foreground text-xs">
								Học viên vẫn nghe bản ghi cũ cho đến khi bạn bấm “Cập nhật
								điểm”.
							</p>
						</div>
					</div>
					{inlineError && renderInlineErrorBanner(inlineError)}
					<div className="flex flex-wrap gap-2">
						{onUndo && (
							<Button
								ref={undoBtnRef}
								type="button"
								variant="outline"
								size="sm"
								data-testid="audio-feedback-undo-btn"
								className="min-h-11 border-input bg-background sm:min-h-8"
								disabled={disabled}
								onClick={() => {
									setInlineError(null);
									setLiveStatus("Đã khôi phục bản ghi âm.");
									onUndo();
								}}
							>
								<Undo2 aria-hidden="true" className="size-3.5" />
								Hoàn tác
							</Button>
						)}
						{!readOnly && (
							<Button
								ref={reRecordBtnRef}
								type="button"
								variant="ghost"
								size="sm"
								data-testid="audio-feedback-re-record-btn"
								className="min-h-11 sm:min-h-8"
								disabled={disabled || !supported}
								onClick={() => void startRecording("re-record")}
							>
								<Mic aria-hidden="true" className="size-3.5" />
								Ghi âm mới
							</Button>
						)}
					</div>
				</div>
			);
		}

		if (effectiveState === "ready" && audio) {
			const durationLabel =
				audio.durationSec !== null
					? formatAudioDuration(audio.durationSec)
					: "--:--";
			const badgeDotClass =
				effectiveSyncState === "published" ? "bg-success" : "bg-warn";
			const badgeLabel =
				effectiveSyncState === "published"
					? "Đã gửi học viên"
					: effectiveSyncState === "staged"
						? "Bản mới · Chờ cập nhật điểm"
						: "Nháp · Chưa gửi học viên";

			return (
				<div className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3.5 shadow-xs">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex min-w-0 flex-wrap items-center gap-2">
							<Volume2
								aria-hidden="true"
								className="size-4 shrink-0 text-primary"
							/>
							<span className="font-medium text-foreground text-sm">
								Nhận xét ghi âm
							</span>
							<Badge
								variant="outline"
								data-testid="audio-feedback-status-badge"
								data-sync={effectiveSyncState}
							>
								<span
									aria-hidden="true"
									className={cn("size-1.5 rounded-full", badgeDotClass)}
								/>
								{badgeLabel}
							</Badge>
						</div>
						<span
							data-testid="audio-feedback-duration"
							className="font-mono text-muted-foreground text-xs tabular-nums"
						>
							{durationLabel}
							{audio.size > 0 ? ` · ${formatAudioFileSize(audio.size)}` : ""}
						</span>
					</div>

					{activePlayUrl ? (
						<div className="flex flex-col gap-2">
							{/* biome-ignore lint/a11y/useMediaCaption: bản ghi âm nhận xét của giáo viên không có phụ đề. */}
							<audio
								ref={audioRef}
								data-testid="audio-feedback-player"
								controls
								preload="metadata"
								src={activePlayUrl}
								aria-label="Bản ghi âm nhận xét của giáo viên"
								className="h-11 w-full min-w-0 sm:h-10"
								onPlay={(e) => pauseOtherMediaElements(e.currentTarget)}
								onError={() => setPlaybackError(true)}
							/>
							{playbackError && (
								<p
									role="alert"
									className="rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-xs"
								>
									Trình duyệt không phát được định dạng này.{" "}
									<a
										href={activePlayUrl}
										download={feedbackAudioDownloadFilename(audio.type)}
										className="font-medium text-primary underline underline-offset-4"
									>
										Tải bản ghi về
									</a>
								</p>
							)}
						</div>
					) : (
						<div className="flex flex-col gap-2">
							<Button
								type="button"
								variant="outline"
								size="sm"
								data-testid="audio-feedback-play-btn"
								className="min-h-11 w-full border-input sm:min-h-9 sm:w-auto sm:self-start"
								disabled={fetchingAudio}
								onClick={() => void handleFetchForPlayback()}
							>
								{fetchingAudio ? (
									<Loader2
										aria-hidden="true"
										className="size-3.5 motion-safe:animate-spin motion-reduce:animate-none"
									/>
								) : (
									<Play aria-hidden="true" className="size-3.5" />
								)}
								{fetchingAudio
									? "Đang tải…"
									: `Nghe lại nhận xét (${durationLabel})`}
							</Button>
							{fetchError && (
								<div
									role="alert"
									className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-xs"
								>
									<span>Không tải được bản ghi âm. Thử lại.</span>
									<Button
										type="button"
										variant="outline"
										size="sm"
										className="min-h-9 border-input bg-background sm:min-h-7"
										onClick={() => void handleFetchForPlayback()}
									>
										Thử lại
									</Button>
								</div>
							)}
						</div>
					)}

					{autoStoppedNotice && (
						<p className="text-muted-foreground text-xs">
							Đã dừng tự động ở mức tối đa 05:00.
						</p>
					)}

					{isPublished && effectiveSyncState === "staged" && (
						<p className="rounded-md border border-warn/50 bg-warn-soft px-2.5 py-1.5 text-foreground text-xs">
							Học viên vẫn đang nghe bản ghi cũ cho tới khi bạn bấm “Cập nhật
							điểm”.
						</p>
					)}

					{inlineError && renderInlineErrorBanner(inlineError)}

					{readOnly ? (
						<p className="text-muted-foreground text-xs">
							Bài đã chốt điểm — chế độ chỉ xem.
						</p>
					) : (
						<>
							<div className="flex flex-wrap items-center gap-2">
								{supported && (
									<Button
										ref={reRecordBtnRef}
										type="button"
										variant="outline"
										size="sm"
										data-testid="audio-feedback-re-record-btn"
										className="min-h-11 border-input sm:min-h-8"
										disabled={disabled || deleting}
										onClick={() => void startRecording("re-record")}
									>
										<RotateCcw aria-hidden="true" className="size-3.5" />
										Ghi lại
									</Button>
								)}
								{isPublished &&
									effectiveSyncState === "staged" &&
									hasPublishedPrevious &&
									onUndo && (
										<Button
											ref={undoBtnRef}
											type="button"
											variant="ghost"
											size="sm"
											data-testid="audio-feedback-undo-btn"
											className="min-h-11 sm:min-h-8"
											disabled={disabled || deleting}
											onClick={() => {
												setInlineError(null);
												setLiveStatus("Đã khôi phục bản ghi âm.");
												onUndo();
											}}
										>
											<Undo2 aria-hidden="true" className="size-3.5" />
											Hoàn tác về bản cũ
										</Button>
									)}
								<Button
									ref={deleteBtnRef}
									type="button"
									variant="ghost"
									size="sm"
									data-testid="audio-feedback-delete-btn"
									className="min-h-11 text-muted-foreground hover:text-destructive sm:min-h-8"
									disabled={disabled || deleting}
									onClick={() => {
										setInlineError(null);
										setConfirmDeleteOpen(true);
									}}
								>
									<Trash2 aria-hidden="true" className="size-3.5" />
									Xoá
								</Button>
							</div>

							{confirmDeleteOpen && (
								<div
									role="alertdialog"
									aria-label="Xác nhận xoá nhận xét ghi âm"
									data-testid="audio-feedback-delete-confirm"
									className="flex @[360px]:flex-row flex-col @[360px]:items-center @[360px]:justify-between gap-2 rounded-md border border-destructive/40 bg-destructive-soft p-3 text-foreground text-xs"
								>
									<p className="leading-relaxed">
										{!isPublished
											? "Xoá bản ghi âm nhận xét nháp này?"
											: hasPublishedPrevious
												? "Đánh dấu gỡ bản ghi âm này? Bản ghi sẽ bị xoá khỏi kết quả học viên sau khi bạn bấm “Cập nhật điểm”."
												: "Xoá bản ghi âm chưa lưu này?"}
									</p>
									<div className="flex shrink-0 flex-wrap gap-2">
										<Button
											type="button"
											variant="destructive"
											size="sm"
											data-testid="audio-feedback-delete-confirm-btn"
											className="min-h-11 sm:min-h-8"
											disabled={deleting}
											onClick={() => void handleConfirmDelete()}
										>
											{deleting ? "Đang xoá…" : "Xoá bản ghi"}
										</Button>
										<Button
											type="button"
											variant="outline"
											size="sm"
											data-testid="audio-feedback-delete-cancel-btn"
											className="min-h-11 border-input bg-background sm:min-h-8"
											disabled={deleting}
											onClick={() => {
												setConfirmDeleteOpen(false);
												requestAnimationFrame(() => {
													deleteBtnRef.current?.focus();
												});
											}}
										>
											Giữ lại
										</Button>
									</div>
								</div>
							)}
						</>
					)}
					{disabled && disabledReason && !readOnly && (
						<p className="text-muted-foreground text-xs">{disabledReason}</p>
					)}
				</div>
			);
		}

		if (effectiveState === "error" && inlineError) {
			return renderInlineErrorBanner(inlineError);
		}

		if (readOnly) {
			return (
				<div className="rounded-lg border border-border bg-muted/25 px-3 py-2.5 text-muted-foreground text-xs">
					Bài đã chốt điểm — không có nhận xét ghi âm.
				</div>
			);
		}

		if (effectiveState === "unsupported") {
			return (
				<div className="rounded-lg border border-warn/50 bg-warn-soft p-3 text-foreground text-xs leading-relaxed">
					<p>
						Trình duyệt hiện tại chưa hỗ trợ ghi âm trực tiếp — bạn vẫn có thể
						nhập nhận xét bằng văn bản. Hãy dùng Chrome, Safari hoặc Edge
						(HTTPS) để ghi âm.
					</p>
					{isInAppWebView && (
						<p className="mt-1">
							Nếu đang mở trong trình duyệt tích hợp, hãy chọn Mở bằng Safari /
							Chrome.
						</p>
					)}
				</div>
			);
		}

		return (
			<div className="flex flex-col gap-2.5 rounded-lg border border-border bg-muted/25 p-3">
				<div className="flex @[340px]:flex-row flex-col @[340px]:items-center @[340px]:justify-between gap-2.5">
					<div className="flex min-w-0 items-center gap-2.5">
						<Mic
							aria-hidden="true"
							className="size-4 shrink-0 text-muted-foreground"
						/>
						<div className="min-w-0">
							<p className="font-medium text-foreground text-sm">
								Nhận xét ghi âm
							</p>
							<p className="text-muted-foreground text-xs">
								Tuỳ chọn · Tối đa 05:00
							</p>
						</div>
					</div>
					<Button
						ref={recordBtnRef}
						type="button"
						variant="outline"
						size="sm"
						data-testid="audio-feedback-record-btn"
						className="min-h-11 @[340px]:w-auto w-full border-input sm:min-h-8"
						disabled={disabled}
						onClick={() => void startRecording("record")}
					>
						<Mic aria-hidden="true" className="size-3.5" />
						Ghi âm nhận xét
					</Button>
				</div>
				{disabled && disabledReason && (
					<p className="text-muted-foreground text-xs">{disabledReason}</p>
				)}
			</div>
		);
	};

	return (
		<section
			aria-label="Nhận xét ghi âm"
			data-testid="audio-feedback-recorder"
			data-state={effectiveState}
			className="@container flex flex-col gap-2"
		>
			<p
				className="sr-only"
				aria-live="polite"
				data-testid="audio-feedback-live-status"
			>
				{liveStatus}
			</p>
			{renderBody()}
		</section>
	);
}
