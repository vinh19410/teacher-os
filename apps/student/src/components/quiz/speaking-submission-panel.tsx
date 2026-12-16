import { useQueryClient } from "@tanstack/react-query";
import {
	QUIZ_MEDIA_TYPES,
	type QuizAttemptMedia,
	SPEAKING_AUDIO_MAX_BYTES,
	SPEAKING_VIDEO_INPUT_MAX_BYTES,
} from "@teacher-os/api/contracts";
import {
	formatMediaSize,
	isVideoMediaType,
	type QuizMediaRejectReason,
} from "@teacher-os/api/lib/quiz-media";
import {
	Attachment,
	AttachmentAction,
	AttachmentActions,
	AttachmentContent,
	AttachmentDescription,
	AttachmentMedia,
	AttachmentTitle,
} from "@teacher-os/ui/components/attachment";
import {
	handlePickedFiles,
	MediaDropzone,
} from "@teacher-os/ui/components/quiz/media-dropzone";
import {
	AlertTriangleIcon,
	CheckCircle2Icon,
	Loader2Icon,
	MusicIcon,
	VideoIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { QuizDialog } from "@/components/quiz/quiz-lifecycle-dialogs";
import { QuizMediaPlayer } from "@/components/quiz/quiz-media-player";
import {
	type ExtractedFromMeta,
	progressState,
	rejectMessage,
	type SpeakingUploadState,
	uploadFailure,
} from "@/components/quiz/speaking-upload-state";
import { formatVietnamSubmittedAt } from "@/lib/attempt-format";
import { isHttpError } from "@/lib/query-client";
import {
	deleteQuizMedia,
	type QuizTakeSource,
	quizDetailQueryOptions,
	setQuizDetailMedia,
	uploadQuizMedia,
} from "@/lib/repos/quiz";
import { extractAudioFileFromVideo } from "@/lib/speaking-video-audio-extractor";

/** `accept` của input file: MIME allowlist + đuôi (Windows hay báo MIME rỗng). */
const MEDIA_ACCEPT = [
	...Object.keys(QUIZ_MEDIA_TYPES),
	".mp3",
	".m4a",
	".aac",
	".wav",
	".wave",
	".webm",
	".weba",
	".ogg",
	".oga",
	".opus",
	".mp4",
	".mov",
	".qt",
].join(",");

function MediaKindIcon({ type }: { type: string }) {
	return isVideoMediaType(type) ? (
		<VideoIcon aria-hidden />
	) : (
		<MusicIcon aria-hidden />
	);
}

/**
 * Phần hiển thị của panel nộp bài — thuần props, không gọi mạng, để test
 * markup từng trạng thái. Container `SpeakingSubmissionPanel` bên dưới giữ
 * state machine và gọi API.
 */
export function SpeakingSubmissionView({
	attemptId,
	media,
	state,
	notice,
	localUrl,
	extractedFrom = null,
	disabled,
	onFile,
	onReject,
	onCancel,
	onRetry,
	onPickOther,
	onReplace,
	onDelete,
}: {
	attemptId: string;
	media: QuizAttemptMedia | null;
	state: SpeakingUploadState;
	notice: string | null;
	localUrl: string | null;
	extractedFrom?: ExtractedFromMeta | null;
	disabled: boolean;
	onFile: (file: File, type: string) => void;
	onReject: (reason: QuizMediaRejectReason, file?: File) => void;
	onCancel: () => void;
	onRetry: () => void;
	onPickOther: () => void;
	onReplace: () => void;
	onDelete: () => void;
}) {
	const busy =
		state.kind === "extracting" ||
		state.kind === "uploading" ||
		state.kind === "processing";
	let uploadBlock: React.ReactNode = null;

	if (state.kind === "extracting") {
		const hasPercent =
			typeof state.progress === "number" && Number.isFinite(state.progress);
		const percent = hasPercent
			? Math.round(Math.max(0, Math.min(1, state.progress ?? 0)) * 100)
			: null;
		uploadBlock = (
			<Attachment
				state="processing"
				data-testid="speaking-upload-attachment"
				data-upload-stage="extracting"
				className="w-full rounded-md border-border bg-background"
			>
				<AttachmentMedia>
					<Loader2Icon
						aria-hidden="true"
						className="animate-spin text-primary motion-reduce:animate-none"
					/>
				</AttachmentMedia>
				<AttachmentContent>
					<AttachmentTitle title={state.file.name}>
						{state.file.name}
					</AttachmentTitle>
					<AttachmentDescription className="whitespace-normal break-words">
						{formatMediaSize(state.file.size)} · Đang tách âm thanh từ video…
						{percent !== null ? ` (${percent}%)` : ""}
					</AttachmentDescription>
					<div
						role="progressbar"
						aria-label="Tiến trình tách âm thanh từ video"
						aria-valuemin={0}
						aria-valuemax={100}
						{...(percent !== null ? { "aria-valuenow": percent } : {})}
						aria-valuetext={
							percent !== null
								? `${percent}% — Đang tách âm thanh từ video`
								: "Đang tách âm thanh từ video"
						}
						className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted ring-1 ring-border/70 ring-inset"
					>
						{percent !== null ? (
							<div
								className="h-full bg-primary transition-[width] motion-reduce:transition-none"
								style={{ width: `${percent}%` }}
							/>
						) : (
							<div className="h-full w-2/5 animate-pulse rounded-full bg-primary motion-reduce:w-full motion-reduce:animate-none motion-reduce:opacity-60" />
						)}
					</div>
				</AttachmentContent>
				<AttachmentActions>
					<AttachmentAction
						size="sm"
						variant="ghost"
						onClick={onCancel}
						data-testid="speaking-cancel-btn"
					>
						Hủy
					</AttachmentAction>
				</AttachmentActions>
			</Attachment>
		);
	} else if (state.kind === "uploading" || state.kind === "processing") {
		const percent =
			state.kind === "uploading" ? Math.round(state.progress * 100) : 100;
		uploadBlock = (
			<Attachment
				state={state.kind}
				data-testid="speaking-upload-attachment"
				data-upload-stage={state.kind}
				className="w-full rounded-md border-border bg-background"
			>
				<AttachmentMedia>
					<MediaKindIcon type={state.type} />
				</AttachmentMedia>
				<AttachmentContent>
					<AttachmentTitle title={state.file.name}>
						{state.file.name}
					</AttachmentTitle>
					<AttachmentDescription className="whitespace-normal break-words">
						{formatMediaSize(state.file.size)} ·{" "}
						{state.kind === "processing" ? "Đang xử lý…" : `${percent}% đã tải`}
					</AttachmentDescription>
					<div
						role="progressbar"
						aria-label="Tiến trình tải lên"
						aria-valuemin={0}
						aria-valuemax={100}
						aria-valuenow={percent}
						aria-valuetext={`${percent}% — ${state.kind === "processing" ? "Đang xử lý" : "Đang tải lên"}`}
						className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted ring-1 ring-border/70 ring-inset"
					>
						<div
							className="h-full bg-primary transition-[width] motion-reduce:transition-none"
							style={{ width: `${percent}%` }}
						/>
					</div>
				</AttachmentContent>
				{state.kind === "uploading" && (
					<AttachmentActions>
						<AttachmentAction
							size="sm"
							variant="ghost"
							onClick={onCancel}
							data-testid="speaking-cancel-btn"
						>
							Hủy
						</AttachmentAction>
					</AttachmentActions>
				)}
			</Attachment>
		);
	} else if (state.kind === "error") {
		uploadBlock = (
			<Attachment
				state="error"
				data-testid="speaking-upload-error"
				data-retryable={state.retryable ? "true" : "false"}
				className="w-full flex-wrap rounded-md bg-background sm:flex-nowrap"
			>
				<AttachmentMedia>
					<AlertTriangleIcon aria-hidden />
				</AttachmentMedia>
				<AttachmentContent>
					<AttachmentTitle title={state.file.name}>
						{state.file.name}
					</AttachmentTitle>
					<AttachmentDescription
						role="alert"
						className="whitespace-normal break-words text-destructive"
					>
						{state.message}
					</AttachmentDescription>
				</AttachmentContent>
				<AttachmentActions className="gap-1">
					{state.retryable && (
						<AttachmentAction
							size="sm"
							variant="outline"
							onClick={onRetry}
							disabled={disabled}
							data-focus-target="retry"
						>
							Thử lại
						</AttachmentAction>
					)}
					<AttachmentAction
						size="sm"
						variant="ghost"
						onClick={onPickOther}
						disabled={disabled}
						data-focus-target="pick-other"
					>
						Chọn file khác
					</AttachmentAction>
				</AttachmentActions>
			</Attachment>
		);
	}

	// File đã lưu luôn hiện (kể cả khi lần thay file vừa lỗi) — footer và nút
	// Nộp dựa trên file này, học viên phải thấy được thứ mình sẽ nộp. Chỉ ẩn
	// trong lúc đang tách hoặc đang tải file thay thế.
	const mediaBlock =
		media !== null && !busy ? (
			<div className="flex flex-col gap-3">
				<Attachment state="done" className="w-full rounded-md bg-background">
					<AttachmentMedia>
						<MediaKindIcon type={media.type} />
					</AttachmentMedia>
					<AttachmentContent>
						<AttachmentTitle
							data-testid="speaking-media-name"
							title={media.name}
						>
							{media.name}
						</AttachmentTitle>
						<AttachmentDescription>
							{formatMediaSize(media.size)}
							{media.uploadedAt &&
								` · Đã tải lên ${formatVietnamSubmittedAt(media.uploadedAt)}`}
						</AttachmentDescription>
					</AttachmentContent>
					<AttachmentActions className="gap-1">
						<AttachmentAction
							size="sm"
							variant="outline"
							onClick={onReplace}
							disabled={disabled}
							data-focus-target="replace"
						>
							Thay file
						</AttachmentAction>
						<AttachmentAction
							size="sm"
							variant="ghost"
							onClick={onDelete}
							disabled={disabled}
						>
							Xoá
						</AttachmentAction>
					</AttachmentActions>
				</Attachment>
				{extractedFrom && (
					<p
						data-testid="speaking-extracted-hint"
						className="flex items-start gap-1.5 text-muted-foreground text-xs"
					>
						<CheckCircle2Icon
							aria-hidden="true"
							className="mt-0.5 size-3.5 shrink-0 text-success"
						/>
						<span>
							Đã tách riêng phần âm thanh từ video (
							{formatMediaSize(extractedFrom.size)} →{" "}
							{formatMediaSize(media.size)}) để tải nhanh và hỗ trợ chấm bài.
						</span>
					</p>
				)}
				<QuizMediaPlayer
					key={`${media.uploadedAt}:${media.type}:${media.size}:${media.name}`}
					media={media}
					attemptId={attemptId}
					localUrl={localUrl}
				/>
			</div>
		) : null;

	const dropzone =
		media === null && state.kind === "idle" ? (
			<MediaDropzone
				accept={MEDIA_ACCEPT}
				maxBytes={SPEAKING_AUDIO_MAX_BYTES}
				videoMaxBytes={SPEAKING_VIDEO_INPUT_MAX_BYTES}
				disabled={disabled}
				onFile={onFile}
				onReject={onReject}
				hint={
					<>
						<span>
							Âm thanh (tối đa 25 MB) hoặc video quay bằng điện thoại (tối đa
							200 MB)
						</span>
						<span className="mt-1 block">
							Với video, hệ thống tự động chỉ tách phần âm thanh (tối đa 25 MB)
							để tải nhanh hơn và hỗ trợ chấm bài.
						</span>
					</>
				}
			/>
		) : null;

	const body = (
		<div className="flex flex-col gap-3">
			{uploadBlock}
			{mediaBlock}
			{dropzone}
		</div>
	);

	return (
		<section aria-labelledby="speaking-submission-heading">
			<h2
				id="speaking-submission-heading"
				className="mb-2 font-mono text-[11px] text-muted-foreground uppercase tracking-[0.08em]"
			>
				Bài nói của bạn
			</h2>
			{notice && (
				<p
					role="alert"
					className="mb-2 rounded-lg border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-sm"
				>
					{notice}
				</p>
			)}
			{body}
		</section>
	);
}

/**
 * Panel nộp bài Speaking (#305): dropzone → tách audio (nếu video) → tiến trình
 * tải lên → file đã tải kèm player, Thay file, Xoá. `media` đọc từ cache take
 * payload — panel không giữ bản sao: upload/xoá thành công ghi thẳng vào
 * cache, lỗi có thể đã commit phía server (mạng, conflict, hủy khi upload)
 * thì refetch để render theo server.
 */
export function SpeakingSubmissionPanel({
	source,
	attemptId,
	media,
	disabled,
	onUploadingChange,
	onExtractingChange,
	onAlreadySubmitted,
	onAuthError,
}: {
	source: QuizTakeSource;
	attemptId: string;
	media: QuizAttemptMedia | null;
	disabled: boolean;
	onUploadingChange: (uploading: boolean) => void;
	onExtractingChange?: (extracting: boolean) => void;
	onAlreadySubmitted: () => void;
	onAuthError: () => void;
}) {
	const queryClient = useQueryClient();
	const [state, setState] = useState<SpeakingUploadState>({ kind: "idle" });
	const [notice, setNotice] = useState<string | null>(null);
	const [announcement, setAnnouncement] = useState("");
	const [confirmDelete, setConfirmDelete] = useState(false);
	const [deleting, setDeleting] = useState(false);
	// Preview file vừa chọn bằng blob của chính File audio — gắn với uploadedAt
	// của lần upload đó, không bao giờ áp cho file khác (tab khác thay file).
	const [preview, setPreview] = useState<{
		url: string;
		uploadedAt: string;
		extractedFrom: ExtractedFromMeta | null;
	} | null>(null);
	const controllerRef = useRef<AbortController | null>(null);
	const replaceInputRef = useRef<HTMLInputElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	// Phần tử nhận focus sau lần render kế tiếp — phần tử đang focus (dropzone,
	// nút Xoá) bị unmount khi đổi trạng thái, không trả focus thì về <body>.
	const pendingFocus = useRef<string | null>(null);
	const extracting = state.kind === "extracting";
	const busy =
		extracting || state.kind === "uploading" || state.kind === "processing";
	// Handler beforeunload đọc ref, không đọc state: redirect (409/401) chạy
	// trong cùng call stack với setState nên listener cũ vẫn còn gắn — phải
	// tắt đồng bộ trước khi điều hướng, không thì trình duyệt hỏi "Leave
	// site?" và học viên bấm Ở lại sẽ kẹt.
	const busyRef = useRef(false);
	busyRef.current = busy;
	const extractingRef = useRef(false);
	extractingRef.current = extracting;
	const hasMediaRef = useRef(false);
	hasMediaRef.current = media !== null;
	const failedRef = useRef(false);
	failedRef.current = state.kind === "error";

	const refetch = () =>
		void queryClient.invalidateQueries({
			queryKey: quizDetailQueryOptions(source).queryKey,
		});
	const leaveFor = (navigate: () => void) => {
		busyRef.current = false;
		extractingRef.current = false;
		setState({ kind: "idle" });
		navigate();
	};

	useEffect(() => {
		onUploadingChange(busy);
	}, [busy, onUploadingChange]);

	useEffect(() => {
		onExtractingChange?.(extracting);
	}, [extracting, onExtractingChange]);

	useEffect(() => {
		return () => {
			controllerRef.current?.abort();
		};
	}, []);

	useEffect(() => {
		return () => {
			if (preview) URL.revokeObjectURL(preview.url);
		};
	}, [preview]);

	useEffect(() => {
		const handler = (event: BeforeUnloadEvent) => {
			if (!busyRef.current) return;
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", handler);
		return () => window.removeEventListener("beforeunload", handler);
	}, []);

	// Thả file ra ngoài dropzone (đã có file, đang lỗi…) mặc định làm trình
	// duyệt mở file và rời bài làm — chặn ở window, nhắc dùng vùng tải lên.
	useEffect(() => {
		const hasFiles = (event: DragEvent) =>
			Array.from(event.dataTransfer?.types ?? []).includes("Files");
		const onDragOver = (event: DragEvent) => {
			if (hasFiles(event)) event.preventDefault();
		};
		const onDrop = (event: DragEvent) => {
			if (!hasFiles(event) || event.defaultPrevented) return;
			event.preventDefault();
			setNotice(
				extractingRef.current
					? "Đang tách âm thanh từ video — đợi xử lý xong rồi thử lại."
					: busyRef.current
						? "Đang tải file — đợi tải xong rồi thử lại."
						: hasMediaRef.current
							? 'Dùng nút "Thay file" để đổi file bài nói.'
							: failedRef.current
								? 'Dùng nút "Chọn file khác" để chọn lại file.'
								: "Thả file vào vùng tải lên.",
			);
		};
		window.addEventListener("dragover", onDragOver);
		window.addEventListener("drop", onDrop);
		return () => {
			window.removeEventListener("dragover", onDragOver);
			window.removeEventListener("drop", onDrop);
		};
	}, []);

	useEffect(() => {
		if (pendingFocus.current === null) return;
		const target = panelRef.current?.querySelector<HTMLElement>(
			pendingFocus.current,
		);
		if (target) {
			target.focus();
			pendingFocus.current = null;
		}
	});

	const startUpload = (
		file: File,
		type: string,
		options?: {
			extractedFrom?: ExtractedFromMeta;
		},
	) => {
		const controller = new AbortController();
		controllerRef.current = controller;
		const extractedFrom = options?.extractedFrom;
		setNotice(null);
		setState(progressState(file, type, 0, extractedFrom));
		uploadQuizMedia(attemptId, file, type, {
			signal: controller.signal,
			onProgress: (fraction) =>
				setState(progressState(file, type, fraction, extractedFrom)),
		})
			.then(async (uploaded) => {
				await setQuizDetailMedia(queryClient, source, uploaded);
				setPreview({
					url: URL.createObjectURL(file),
					uploadedAt: uploaded.uploadedAt,
					extractedFrom: extractedFrom ?? null,
				});
				pendingFocus.current = '[data-focus-target="replace"]';
				setState({ kind: "idle" });
				setAnnouncement(
					extractedFrom
						? `Đã tách âm thanh và tải lên ${uploaded.name} (${formatMediaSize(uploaded.size)}). Bạn có thể nghe lại hoặc nộp bài.`
						: `Đã tải lên ${uploaded.name}`,
				);
			})
			.catch((error: unknown) => {
				const failure = uploadFailure(error);
				switch (failure.action) {
					case "cancelled":
						pendingFocus.current = hasMediaRef.current
							? '[data-focus-target="replace"]'
							: '[data-slot="media-dropzone"]';
						setState({ kind: "idle" });
						setAnnouncement("Đã hủy tải lên.");
						refetch();
						return;
					case "submitted":
						leaveFor(onAlreadySubmitted);
						return;
					case "reauth":
						leaveFor(onAuthError);
						return;
					case "notice":
						setState({ kind: "idle" });
						setNotice(failure.message);
						refetch();
						return;
					case "show":
						pendingFocus.current = failure.retryable
							? '[data-focus-target="retry"]'
							: '[data-focus-target="pick-other"]';
						setState({
							kind: "error",
							file,
							type,
							message: failure.message,
							retryable: failure.retryable,
							retryFile: file,
							retryType: type,
							...(extractedFrom ? { extractedFrom } : {}),
						});
						if (failure.refetch) refetch();
				}
			})
			.finally(() => {
				if (controllerRef.current === controller) controllerRef.current = null;
			});
	};

	const handlePickedFile = (file: File, type: string) => {
		if (!isVideoMediaType(type)) {
			startUpload(file, type);
			return;
		}
		const controller = new AbortController();
		controllerRef.current = controller;
		setNotice(null);
		pendingFocus.current = '[data-testid="speaking-cancel-btn"]';
		setState({ kind: "extracting", file, type, progress: null });
		setAnnouncement("Đang tách âm thanh từ video. Bạn có thể bấm Hủy để dừng.");

		void extractAudioFileFromVideo(file, type, { signal: controller.signal })
			.then((result) => {
				if (
					controller.signal.aborted ||
					(!result.ok && result.code === "aborted")
				) {
					pendingFocus.current = hasMediaRef.current
						? '[data-focus-target="replace"]'
						: '[data-slot="media-dropzone"]';
					setState({ kind: "idle" });
					setAnnouncement(
						hasMediaRef.current
							? "Đã hủy thay file. Giữ nguyên bài nói trước đó."
							: "Đã hủy tách âm thanh.",
					);
					return;
				}
				if (!result.ok) {
					pendingFocus.current = result.retryable
						? '[data-focus-target="retry"]'
						: '[data-focus-target="pick-other"]';
					setState({
						kind: "error",
						file,
						type,
						message: result.message,
						retryable: result.retryable,
						...(result.retryable ? { retryFile: file, retryType: type } : {}),
					});
					return;
				}
				setAnnouncement("Đã tách xong âm thanh. Đang tải bài nói lên.");
				startUpload(result.file, result.type, {
					extractedFrom: { name: file.name, size: file.size },
				});
			})
			.catch(() => {
				if (controller.signal.aborted) {
					pendingFocus.current = hasMediaRef.current
						? '[data-focus-target="replace"]'
						: '[data-slot="media-dropzone"]';
					setState({ kind: "idle" });
					setAnnouncement(
						hasMediaRef.current
							? "Đã hủy thay file. Giữ nguyên bài nói trước đó."
							: "Đã hủy tách âm thanh.",
					);
					return;
				}
				pendingFocus.current = '[data-focus-target="retry"]';
				setState({
					kind: "error",
					file,
					type,
					message:
						"Quá trình tách âm thanh bị gián đoạn. Hãy bấm Thử lại hoặc chọn file ghi âm trực tiếp.",
					retryable: true,
					retryFile: file,
					retryType: type,
				});
			})
			.finally(() => {
				if (controllerRef.current === controller) {
					controllerRef.current = null;
				}
			});
	};

	const handleReject = (reason: QuizMediaRejectReason, file?: File) => {
		setNotice(
			rejectMessage(reason, file, {
				videoMaxBytes: SPEAKING_VIDEO_INPUT_MAX_BYTES,
			}),
		);
	};

	const handleDelete = async () => {
		setDeleting(true);
		try {
			await deleteQuizMedia(attemptId);
			await setQuizDetailMedia(queryClient, source, null);
			setPreview(null);
			setNotice(null);
			setConfirmDelete(false);
			pendingFocus.current = '[data-slot="media-dropzone"]';
			setAnnouncement("Đã xoá file bài nói");
		} catch (error) {
			setConfirmDelete(false);
			if (isHttpError(error) && error.status === 401) {
				onAuthError();
			} else if (
				isHttpError(error) &&
				error.status === 409 &&
				error.code === "ATTEMPT_SUBMITTED"
			) {
				onAlreadySubmitted();
			} else {
				setNotice("Không xoá được file. Vui lòng thử lại.");
				refetch();
			}
		} finally {
			setDeleting(false);
		}
	};

	const activePreview =
		preview !== null &&
		media !== null &&
		preview.uploadedAt === media.uploadedAt
			? preview
			: null;

	return (
		<div ref={panelRef}>
			<SpeakingSubmissionView
				attemptId={attemptId}
				media={media}
				state={state}
				notice={notice}
				localUrl={activePreview?.url ?? null}
				extractedFrom={activePreview?.extractedFrom ?? null}
				disabled={disabled || deleting}
				onFile={handlePickedFile}
				onReject={handleReject}
				onCancel={() => controllerRef.current?.abort()}
				onRetry={() => {
					if (state.kind !== "error") return;
					const targetFile = state.retryFile ?? state.file;
					const targetType = state.retryType ?? state.type;
					if (isVideoMediaType(targetType)) {
						handlePickedFile(targetFile, targetType);
					} else {
						startUpload(targetFile, targetType, {
							extractedFrom: state.extractedFrom,
						});
					}
				}}
				onPickOther={() => {
					setState({ kind: "idle" });
					replaceInputRef.current?.click();
				}}
				onReplace={() => replaceInputRef.current?.click()}
				onDelete={() => setConfirmDelete(true)}
			/>
			{/* Input ẩn cho "Thay file"/"Chọn file khác" — cùng đường validate với
			 * dropzone (handlePickedFiles), lỗi hiện ở cùng alert của panel. */}
			<input
				ref={replaceInputRef}
				type="file"
				accept={MEDIA_ACCEPT}
				hidden
				tabIndex={-1}
				data-testid="speaking-replace-input"
				onChange={(event) => {
					const files = event.target.files;
					if (files && files.length > 0) {
						handlePickedFiles(
							files,
							SPEAKING_AUDIO_MAX_BYTES,
							handlePickedFile,
							handleReject,
							{ videoMaxBytes: SPEAKING_VIDEO_INPUT_MAX_BYTES },
						);
					}
					event.target.value = "";
				}}
			/>
			<span
				role="status"
				aria-live="polite"
				data-testid="speaking-upload-live-status"
				className="sr-only"
			>
				{announcement}
			</span>
			<QuizDialog
				open={confirmDelete}
				title="Xoá file bài nói?"
				description="File đã tải lên sẽ bị xoá. Bạn cần tải file khác lên trước khi nộp bài."
				confirmLabel="Xoá"
				cancelLabel="Giữ lại"
				tone="danger"
				confirmDisabled={deleting}
				onConfirm={() => void handleDelete()}
				onCancel={() => setConfirmDelete(false)}
			/>
		</div>
	);
}
