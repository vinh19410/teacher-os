import { useQueryClient } from "@tanstack/react-query";
import {
	QUIZ_MEDIA_TYPES,
	type QuizAttemptMedia,
	type QuizAttemptMediaItem,
	SPEAKING_AUDIO_MAX_BYTES,
	SPEAKING_MEDIA_MAX_FILES,
	SPEAKING_VIDEO_INPUT_MAX_BYTES,
	STUDENT_MEDIA_ERROR_CODES,
} from "@teacher-os/api/contracts";
import {
	formatMediaSize,
	isVideoMediaType,
	type QuizMediaRejectReason,
	resolveAttemptMediaItems,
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
import { Button, buttonVariants } from "@teacher-os/ui/components/button";
import { MediaDropzone } from "@teacher-os/ui/components/quiz/media-dropzone";
import { cn } from "@teacher-os/ui/lib/utils";
import {
	AlertTriangleIcon,
	CheckCircle2Icon,
	ClockIcon,
	Loader2Icon,
	MusicIcon,
	VideoIcon,
	XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { QuizDialog } from "@/components/quiz/quiz-lifecycle-dialogs";
import { QuizMediaPlayer } from "@/components/quiz/quiz-media-player";
import {
	type ExtractedFromMeta,
	MAX_FILES_REACHED_NOTICE,
	MAX_FILES_STATIC_NOTICE,
	rejectMessage,
} from "@/components/quiz/speaking-upload-state";
import { formatVietnamSubmittedAt } from "@/lib/attempt-format";
import { isHttpError } from "@/lib/query-client";
import {
	appendQuizDetailMediaItem,
	deleteQuizMediaItem,
	type QuizTakeSource,
	quizDetailQueryOptions,
	removeQuizDetailMediaItem,
	uploadQuizMediaItem,
} from "@/lib/repos/quiz";
import {
	type SpeakingBatchNotice,
	type SpeakingUploadQueueItem,
	SpeakingUploadQueueManager,
	type SpeakingUploadQueueSnapshot,
	speakingFileFingerprint,
} from "@/lib/speaking-upload-queue";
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

export interface LocalSpeakingPreview {
	url: string;
	extractedFrom: ExtractedFromMeta | null;
}

export interface SpeakingQueueStatus {
	uploading: boolean;
	extracting: boolean;
	inFlightCount: number;
	failedCount: number;
}

/** Key 5-tuple bất biến cho player / card bài nói Speaking (`reconciled-decisions.md` §6.7). */
export function speakingMediaItemKey(
	item: Pick<
		QuizAttemptMediaItem,
		"id" | "uploadedAt" | "type" | "size" | "name"
	>,
): string {
	return `${item.id}:${item.uploadedAt}:${item.type}:${item.size}:${item.name}`;
}

function MediaKindIcon({ type }: { type: string }) {
	return isVideoMediaType(type) ? (
		<VideoIcon aria-hidden />
	) : (
		<MusicIcon aria-hidden />
	);
}

const EMPTY_QUEUE_SNAPSHOT: SpeakingUploadQueueSnapshot = {
	items: [],
	inFlightCount: 0,
	extractingCount: 0,
	errorCount: 0,
	retryableErrorCount: 0,
	busy: false,
	batchTotal: 0,
	batchCompleted: 0,
	batchPercent: 0,
};

type PendingFocusTarget =
	| { kind: "selector"; selector: string }
	| { kind: "delete-index"; index: number };

/**
 * Phần hiển thị thuần props của panel nộp nhiều file bài nói Speaking (0..10 file)
 * để test SSR/markup từng trạng thái độc lập không cần gọi mạng.
 */
export function SpeakingSubmissionView({
	attemptId,
	mediaItems,
	queueSnapshot = EMPTY_QUEUE_SNAPSHOT,
	notice = null,
	localPreviews = {},
	disabled = false,
	deletingId = null,
	onFiles,
	onReject,
	onDismissNotice,
	onCancelItem,
	onRetryItem,
	onRetryAll,
	onDismissError,
	onDismissAllErrors,
	onRequestDelete,
}: {
	attemptId: string;
	mediaItems: readonly QuizAttemptMediaItem[];
	queueSnapshot?: SpeakingUploadQueueSnapshot;
	notice?: SpeakingBatchNotice | null;
	localPreviews?: Readonly<Record<string, LocalSpeakingPreview>>;
	disabled?: boolean;
	deletingId?: string | null;
	onFiles: (files: File[]) => void;
	onReject: (reason: QuizMediaRejectReason, file?: File) => void;
	onDismissNotice?: () => void;
	onCancelItem: (id: string) => void;
	onRetryItem: (id: string) => void;
	onRetryAll: () => void;
	onDismissError: (id: string) => void;
	onDismissAllErrors: () => void;
	onRequestDelete: (item: QuizAttemptMediaItem, index: number) => void;
}) {
	const savedCount = mediaItems.length;
	const {
		items: queueItems,
		inFlightCount,
		errorCount,
		retryableErrorCount,
		batchTotal,
		batchCompleted,
		batchPercent,
	} = queueSnapshot;
	const occupiedSlots = savedCount + inFlightCount;
	const remainingSlots = Math.max(0, SPEAKING_MEDIA_MAX_FILES - occupiedSlots);
	const totalSavedBytes = mediaItems.reduce((sum, item) => sum + item.size, 0);
	const isMaxReached = occupiedSlots >= SPEAKING_MEDIA_MAX_FILES;
	const isFullSaved =
		savedCount === SPEAKING_MEDIA_MAX_FILES && inFlightCount === 0;
	const isCompactDropzone = occupiedSlots > 0 || queueItems.length > 0;
	const isMultiQueue = queueItems.length > 1;

	let counterText: string;
	if (inFlightCount > 0) {
		counterText = `${savedCount}/${SPEAKING_MEDIA_MAX_FILES} file · đang tải ${inFlightCount}`;
	} else if (savedCount === 0) {
		counterText = `0/${SPEAKING_MEDIA_MAX_FILES} file`;
	} else {
		counterText = `${savedCount}/${SPEAKING_MEDIA_MAX_FILES} file · ${formatMediaSize(totalSavedBytes)}`;
	}

	const showBatchHeader =
		(inFlightCount > 0 && (queueItems.length >= 2 || batchTotal >= 2)) ||
		(inFlightCount === 0 && errorCount >= 2) ||
		(inFlightCount > 0 && errorCount > 0);
	const invalidQueueCount = queueItems.filter(
		(item) => item.status === "error" && item.fromValidation,
	).length;

	return (
		<section aria-labelledby="speaking-submission-heading">
			<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
				<h2
					id="speaking-submission-heading"
					className="font-mono text-[11px] text-muted-foreground uppercase tracking-[0.08em]"
				>
					Bài nói của bạn
				</h2>
				<span
					data-testid="speaking-file-counter"
					className={cn(
						"font-mono text-xs tabular-nums",
						isFullSaved
							? "rounded-md bg-muted px-2 py-0.5 font-medium text-foreground"
							: savedCount > 0 || inFlightCount > 0
								? "font-medium text-foreground"
								: "text-muted-foreground",
					)}
				>
					{counterText}
				</span>
			</div>

			<div className="flex flex-col gap-3">
				{notice && (
					<div
						role={notice.tone === "destructive" ? "alert" : "status"}
						data-testid="speaking-batch-notice"
						data-tone={notice.tone}
						className={cn(
							"flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-foreground text-sm",
							notice.tone === "destructive"
								? "border-destructive/40 bg-destructive-soft"
								: "border-warn/50 bg-warn-soft",
						)}
					>
						<p className="min-w-0 flex-1 whitespace-normal break-words">
							{notice.message}
						</p>
						{onDismissNotice && (
							<Button
								type="button"
								variant="ghost"
								size="icon-xs"
								onClick={onDismissNotice}
								aria-label="Đóng thông báo"
								className="shrink-0 text-muted-foreground hover:text-foreground"
							>
								<XIcon aria-hidden="true" />
							</Button>
						)}
					</div>
				)}

				{savedCount > 0 && (
					<ol
						data-testid="speaking-media-list"
						aria-label="Danh sách file bài nói đã tải lên"
						className="flex flex-col gap-2.5"
					>
						{mediaItems.map((item, idx) => {
							const preview = localPreviews[item.id] ?? null;
							const itemKey = speakingMediaItemKey(item);
							const isVideo = isVideoMediaType(item.type);
							const playerLabel = isVideo
								? "Xem lại bài nói"
								: "Nghe lại bài nói";
							return (
								<li
									key={itemKey}
									data-testid="speaking-media-item"
									data-media-id={item.id}
									data-index={idx + 1}
									className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-card p-3"
								>
									<div className="flex min-w-0 items-start gap-2.5">
										<span
											aria-hidden="true"
											className="mt-1 inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-muted font-medium font-mono text-muted-foreground text-xs tabular-nums"
										>
											{idx + 1}
										</span>
										<Attachment
											state="done"
											className="min-w-0 flex-1 rounded-md bg-background"
										>
											<AttachmentMedia>
												<MediaKindIcon type={item.type} />
											</AttachmentMedia>
											<AttachmentContent>
												<AttachmentTitle
													data-testid="speaking-media-name"
													title={item.name}
												>
													{item.name}
												</AttachmentTitle>
												<AttachmentDescription className="whitespace-normal break-words">
													{formatMediaSize(item.size)}
													{item.uploadedAt &&
														` · Đã tải lên ${formatVietnamSubmittedAt(item.uploadedAt)}`}
												</AttachmentDescription>
											</AttachmentContent>
											<AttachmentActions className="gap-1">
												<AttachmentAction
													size="sm"
													variant="ghost"
													data-testid="speaking-delete-btn"
													aria-label={
														savedCount === 1
															? "Xoá"
															: `Xoá file ${idx + 1}: ${item.name}`
													}
													onClick={() => onRequestDelete(item, idx)}
													disabled={disabled || deletingId === item.id}
												>
													Xoá
												</AttachmentAction>
											</AttachmentActions>
										</Attachment>
									</div>

									{preview?.extractedFrom && (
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
												{formatMediaSize(preview.extractedFrom.size)} →{" "}
												{formatMediaSize(item.size)}) để tải nhanh và hỗ trợ
												chấm bài.
											</span>
										</p>
									)}

									<QuizMediaPlayer
										key={itemKey}
										media={item}
										mediaId={item.id}
										attemptId={attemptId}
										localUrl={preview?.url ?? null}
										playButtonAriaLabel={
											savedCount > 1
												? `${playerLabel} — File ${idx + 1}: ${item.name}`
												: undefined
										}
									/>
								</li>
							);
						})}
					</ol>
				)}

				{queueItems.length > 0 && (
					<div
						data-testid="speaking-upload-queue"
						className="flex flex-col gap-2"
					>
						{showBatchHeader && (
							<div className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/30 px-3 py-2.5">
								{inFlightCount > 0 ? (
									<>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="font-medium text-foreground text-xs tabular-nums">
												Đang xử lý {batchCompleted}/{batchTotal} file…
											</span>
											<span className="font-mono text-muted-foreground text-xs tabular-nums">
												{batchPercent}%
											</span>
										</div>
										<div
											role="progressbar"
											aria-label="Tiến trình tải lên đợt hiện tại"
											aria-valuemin={0}
											aria-valuemax={100}
											aria-valuenow={batchPercent}
											aria-valuetext={`${batchCompleted}/${batchTotal} file đã hoàn tất`}
											className="h-1.5 w-full overflow-hidden rounded-full bg-muted ring-1 ring-border/70 ring-inset"
										>
											<div
												className="h-full bg-primary transition-[width] motion-reduce:transition-none"
												style={{ width: `${batchPercent}%` }}
											/>
										</div>
										{invalidQueueCount > 0 && (
											<p
												role="alert"
												className="font-medium text-destructive text-xs"
											>
												{invalidQueueCount} file không hợp lệ đã bị bỏ qua. Các
												file hợp lệ đang được tải lên.
											</p>
										)}
									</>
								) : (
									<div className="flex flex-wrap items-center justify-between gap-2">
										<p
											role="alert"
											className="font-medium text-destructive text-xs tabular-nums"
										>
											{errorCount} file chưa tải lên được
										</p>
										<div className="flex flex-wrap items-center gap-1.5">
											{retryableErrorCount >= 2 && remainingSlots > 0 && (
												<Button
													type="button"
													variant="outline"
													size="sm"
													data-testid="speaking-retry-all-btn"
													disabled={disabled}
													onClick={onRetryAll}
												>
													{`Thử lại tất cả (${retryableErrorCount})`}
												</Button>
											)}
											<Button
												type="button"
												variant="ghost"
												size="sm"
												data-testid="speaking-dismiss-all-errors-btn"
												disabled={disabled}
												onClick={onDismissAllErrors}
											>
												Bỏ các file lỗi
											</Button>
										</div>
									</div>
								)}
							</div>
						)}

						<ul aria-label="Hàng đợi tải lên" className="flex flex-col gap-2">
							{queueItems.map((item) => (
								<QueueItemRow
									key={item.id}
									item={item}
									isMultiQueue={isMultiQueue}
									useInlineAlert={inFlightCount === 0 && errorCount === 1}
									remainingSlots={remainingSlots}
									disabled={disabled}
									onCancel={() => onCancelItem(item.id)}
									onRetry={() => onRetryItem(item.id)}
									onDismissError={() => onDismissError(item.id)}
								/>
							))}
						</ul>
					</div>
				)}

				{isMaxReached ? (
					<div
						data-testid="speaking-max-files-notice"
						tabIndex={-1}
						className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-muted-foreground text-xs focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none sm:text-sm"
					>
						{isFullSaved ? (
							<CheckCircle2Icon
								aria-hidden="true"
								className="mt-0.5 size-4 shrink-0 text-success"
							/>
						) : (
							<ClockIcon
								aria-hidden="true"
								className="mt-0.5 size-4 shrink-0 text-muted-foreground"
							/>
						)}
						<span>{MAX_FILES_STATIC_NOTICE}</span>
					</div>
				) : (
					<MediaDropzone
						accept={MEDIA_ACCEPT}
						maxBytes={SPEAKING_AUDIO_MAX_BYTES}
						videoMaxBytes={SPEAKING_VIDEO_INPUT_MAX_BYTES}
						disabled={disabled}
						multiple
						variant={isCompactDropzone ? "compact" : "default"}
						actionLabel={isCompactDropzone ? "Thêm file" : "Chọn file"}
						draggingLabel={
							isCompactDropzone ? "Thả để thêm file" : "Thả để tải lên"
						}
						ariaLabel={
							isCompactDropzone
								? "Kéo thả file vào đây hoặc thêm file"
								: "Kéo thả file vào đây hoặc chọn file"
						}
						promptLabel={
							isCompactDropzone ? (
								<>
									Kéo thả thêm file vào đây hoặc{" "}
									<span
										className={cn(
											buttonVariants({ variant: "outline", size: "sm" }),
											"ml-1 align-middle",
										)}
									>
										Thêm file
									</span>
								</>
							) : undefined
						}
						onFiles={onFiles}
						onReject={onReject}
						hint={
							isCompactDropzone ? (
								<span>
									Còn thêm được {remainingSlots}/{SPEAKING_MEDIA_MAX_FILES} file
									· âm thanh ≤ 50 MB hoặc video ≤ 200 MB/file.
								</span>
							) : (
								<>
									<span>
										Tối đa {SPEAKING_MEDIA_MAX_FILES} file · âm thanh tối đa 50
										MB/file hoặc video tối đa 200 MB/file.
									</span>
									<span className="mt-1 block">
										Có thể chọn nhiều file cùng lúc. Với video, hệ thống tự tách
										riêng phần âm thanh (tối đa 50 MB) để tải nhanh hơn.
									</span>
								</>
							)
						}
					/>
				)}
			</div>
		</section>
	);
}

function QueueItemRow({
	item,
	isMultiQueue,
	useInlineAlert,
	remainingSlots,
	disabled,
	onCancel,
	onRetry,
	onDismissError,
}: {
	item: SpeakingUploadQueueItem;
	isMultiQueue: boolean;
	useInlineAlert: boolean;
	remainingSlots: number;
	disabled: boolean;
	onCancel: () => void;
	onRetry: () => void;
	onDismissError: () => void;
}) {
	if (item.status === "queued") {
		return (
			<li data-testid="speaking-upload-item" data-upload-stage="queued">
				<Attachment
					state="idle"
					data-testid="speaking-upload-attachment"
					data-upload-stage="queued"
					className="w-full rounded-md border-border bg-background"
				>
					<AttachmentMedia>
						<ClockIcon aria-hidden="true" className="text-muted-foreground" />
					</AttachmentMedia>
					<AttachmentContent>
						<AttachmentTitle title={item.displayName}>
							{item.displayName}
						</AttachmentTitle>
						<AttachmentDescription className="whitespace-normal break-words">
							{formatMediaSize(item.displaySize)} · Đang chờ tải lên…
						</AttachmentDescription>
					</AttachmentContent>
					<AttachmentActions>
						<AttachmentAction
							size="sm"
							variant="ghost"
							onClick={onCancel}
							data-testid="speaking-cancel-btn"
							aria-label={isMultiQueue ? `Hủy ${item.displayName}` : "Hủy"}
						>
							Hủy
						</AttachmentAction>
					</AttachmentActions>
				</Attachment>
			</li>
		);
	}

	if (item.status === "extracting") {
		const hasPercent =
			typeof item.extractProgress === "number" &&
			Number.isFinite(item.extractProgress);
		const percent = hasPercent
			? Math.round(Math.max(0, Math.min(1, item.extractProgress ?? 0)) * 100)
			: null;
		return (
			<li data-testid="speaking-upload-item" data-upload-stage="extracting">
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
						<AttachmentTitle title={item.displayName}>
							{item.displayName}
						</AttachmentTitle>
						<AttachmentDescription className="whitespace-normal break-words">
							{formatMediaSize(item.displaySize)} · Đang tách âm thanh từ video…
							{percent !== null ? ` (${percent}%)` : ""}
						</AttachmentDescription>
						<div
							role="progressbar"
							aria-label={`Tiến trình tách âm thanh từ ${item.displayName}`}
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
							aria-label={isMultiQueue ? `Hủy tách ${item.displayName}` : "Hủy"}
						>
							Hủy
						</AttachmentAction>
					</AttachmentActions>
				</Attachment>
			</li>
		);
	}

	if (item.status === "uploading" || item.status === "processing") {
		const percent =
			item.status === "uploading" ? Math.round(item.uploadProgress * 100) : 100;
		return (
			<li data-testid="speaking-upload-item" data-upload-stage={item.status}>
				<Attachment
					state={item.status}
					data-testid="speaking-upload-attachment"
					data-upload-stage={item.status}
					className="w-full rounded-md border-border bg-background"
				>
					<AttachmentMedia>
						{item.status === "processing" ? (
							<Loader2Icon
								aria-hidden="true"
								className="animate-spin text-primary motion-reduce:animate-none"
							/>
						) : (
							<MediaKindIcon type={item.displayType} />
						)}
					</AttachmentMedia>
					<AttachmentContent>
						<AttachmentTitle title={item.displayName}>
							{item.displayName}
						</AttachmentTitle>
						<AttachmentDescription className="whitespace-normal break-words">
							{formatMediaSize(item.displaySize)} ·{" "}
							{item.status === "processing"
								? "Đang xử lý…"
								: `${percent}% đã tải`}
						</AttachmentDescription>
						<div
							role="progressbar"
							aria-label={`Tiến trình tải lên ${item.displayName}`}
							aria-valuemin={0}
							aria-valuemax={100}
							aria-valuenow={percent}
							aria-valuetext={`${percent}% — ${item.status === "processing" ? "Đang xử lý" : "Đang tải lên"}`}
							className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted ring-1 ring-border/70 ring-inset"
						>
							<div
								className="h-full bg-primary transition-[width] motion-reduce:transition-none"
								style={{ width: `${percent}%` }}
							/>
						</div>
					</AttachmentContent>
					{item.status === "uploading" && (
						<AttachmentActions>
							<AttachmentAction
								size="sm"
								variant="ghost"
								onClick={onCancel}
								data-testid="speaking-cancel-btn"
								aria-label={
									isMultiQueue ? `Hủy tải lên ${item.displayName}` : "Hủy"
								}
							>
								Hủy
							</AttachmentAction>
						</AttachmentActions>
					)}
				</Attachment>
			</li>
		);
	}

	const retryBlockedByLimit = item.retryable && remainingSlots === 0;
	return (
		<li data-testid="speaking-upload-item" data-upload-stage="error">
			<Attachment
				state="error"
				data-testid="speaking-upload-error"
				data-retryable={item.retryable ? "true" : "false"}
				className="w-full flex-wrap rounded-md bg-background sm:flex-nowrap"
			>
				<AttachmentMedia>
					<AlertTriangleIcon aria-hidden />
				</AttachmentMedia>
				<AttachmentContent className="min-w-[140px] basis-36">
					<AttachmentTitle title={item.displayName}>
						{item.displayName}
					</AttachmentTitle>
					<AttachmentDescription
						role={useInlineAlert ? "alert" : undefined}
						className="whitespace-normal break-words text-destructive group-data-[state=error]/attachment:text-destructive"
					>
						{`${formatMediaSize(item.displaySize)} · ${item.errorMessage ?? "Không tải lên được file."}`}
					</AttachmentDescription>
					{retryBlockedByLimit && (
						<span className="mt-1 block text-muted-foreground text-xs">
							Đã đạt tối đa 10 file — xoá bớt file để thử lại.
						</span>
					)}
				</AttachmentContent>
				<AttachmentActions className="flex-wrap gap-1">
					{item.retryable && (
						<AttachmentAction
							size="sm"
							variant="outline"
							onClick={onRetry}
							disabled={disabled || retryBlockedByLimit}
							data-testid="speaking-retry-btn"
							data-focus-target="retry"
							aria-label={
								isMultiQueue ? `Thử lại ${item.displayName}` : "Thử lại"
							}
						>
							Thử lại
						</AttachmentAction>
					)}
					<AttachmentAction
						size="sm"
						variant="ghost"
						onClick={onDismissError}
						data-testid="speaking-dismiss-error-btn"
						aria-label={isMultiQueue ? `Xoá lỗi ${item.displayName}` : "Xoá"}
					>
						Xoá
					</AttachmentAction>
				</AttachmentActions>
			</Attachment>
		</li>
	);
}

/**
 * Panel nộp bài Speaking (multi-file 1..10, mỗi file audio ≤ 50 MB hoặc video ≤ 200 MB):
 * dropzone multiple → hàng đợi 2 tầng (tách video tuần tự `1` + upload Strict FIFO `1`) →
 * danh sách file đã tải kèm player, preview local theo `mediaId` và nút Xoá từng file.
 */
export function SpeakingSubmissionPanel({
	source,
	attemptId,
	mediaItems,
	media = null,
	disabled,
	onUploadingChange,
	onExtractingChange,
	onQueueStatusChange,
	onAlreadySubmitted,
	onAuthError,
}: {
	source: QuizTakeSource;
	attemptId: string;
	mediaItems?: readonly QuizAttemptMediaItem[];
	media?: QuizAttemptMedia | null;
	disabled: boolean;
	onUploadingChange?: (uploading: boolean) => void;
	onExtractingChange?: (extracting: boolean) => void;
	onQueueStatusChange?: (status: SpeakingQueueStatus) => void;
	onAlreadySubmitted: () => void;
	onAuthError: () => void;
}) {
	const queryClient = useQueryClient();
	const resolvedMediaItems = useMemo(
		() =>
			mediaItems ??
			resolveAttemptMediaItems({
				id: attemptId,
				media,
			}),
		[mediaItems, attemptId, media],
	);

	const [queueSnapshot, setQueueSnapshot] =
		useState<SpeakingUploadQueueSnapshot>(EMPTY_QUEUE_SNAPSHOT);
	const [notice, setNotice] = useState<SpeakingBatchNotice | null>(null);
	const [announcement, setAnnouncement] = useState("");
	const [deleteTarget, setDeleteTarget] = useState<{
		item: QuizAttemptMediaItem;
		index: number;
	} | null>(null);
	const [deletingId, setDeletingId] = useState<string | null>(null);
	const [localPreviews, setLocalPreviews] = useState<
		Record<string, LocalSpeakingPreview>
	>({});

	const localPreviewMapRef = useRef<
		Map<string, LocalSpeakingPreview & { fingerprint: string }>
	>(new Map());
	const sessionFingerprintsRef = useRef<Set<string>>(new Set());
	const optimisticSavedIdsRef = useRef<Set<string>>(new Set());

	const resolvedItemsRef = useRef(resolvedMediaItems);
	resolvedItemsRef.current = resolvedMediaItems;
	const sourceRef = useRef(source);
	sourceRef.current = source;
	const attemptIdRef = useRef(attemptId);
	attemptIdRef.current = attemptId;
	const onAuthErrorRef = useRef(onAuthError);
	onAuthErrorRef.current = onAuthError;
	const onAlreadySubmittedRef = useRef(onAlreadySubmitted);
	onAlreadySubmittedRef.current = onAlreadySubmitted;

	const panelRef = useRef<HTMLDivElement>(null);
	const pendingFocusRef = useRef<PendingFocusTarget | null>(null);

	const busy = queueSnapshot.busy;
	const extracting = queueSnapshot.extractingCount > 0;
	const occupiedSlots = resolvedMediaItems.length + queueSnapshot.inFlightCount;

	const busyRef = useRef(false);
	busyRef.current = busy;
	const occupiedSlotsRef = useRef(0);
	occupiedSlotsRef.current = occupiedSlots;

	const getLiveSavedCount = useCallback(() => {
		const presentIds = new Set(resolvedItemsRef.current.map((item) => item.id));
		let extraOptimistic = 0;
		for (const optId of optimisticSavedIdsRef.current) {
			if (!presentIds.has(optId)) {
				extraOptimistic += 1;
			}
		}
		return resolvedItemsRef.current.length + extraOptimistic;
	}, []);

	const refetch = useCallback(() => {
		void queryClient.invalidateQueries({
			queryKey: quizDetailQueryOptions(sourceRef.current).queryKey,
		});
	}, [queryClient]);

	const syncPreviewState = useCallback(() => {
		const next: Record<string, LocalSpeakingPreview> = {};
		for (const [id, entry] of localPreviewMapRef.current) {
			next[id] = {
				url: entry.url,
				extractedFrom: entry.extractedFrom,
			};
		}
		setLocalPreviews(next);
	}, []);

	const revokePreviewById = useCallback(
		(mediaId: string) => {
			const existing = localPreviewMapRef.current.get(mediaId);
			if (!existing) return;
			URL.revokeObjectURL(existing.url);
			sessionFingerprintsRef.current.delete(existing.fingerprint);
			localPreviewMapRef.current.delete(mediaId);
			syncPreviewState();
		},
		[syncPreviewState],
	);

	// Tạo QueueManager gắn với attemptId hiện tại; hủy sạch khi đổi attemptId hoặc unmount.
	const queueManager = useMemo(() => {
		return new SpeakingUploadQueueManager({
			getSavedCount: getLiveSavedCount,
			getSessionUploadedFingerprints: () => sessionFingerprintsRef.current,
			extractAudio: (file, type, opts) =>
				extractAudioFileFromVideo(file, type, opts),
			uploadFile: (file, type, opts) =>
				uploadQuizMediaItem(attemptId, file, type, opts),
			onChange: (snapshot) => {
				setQueueSnapshot(snapshot);
			},
			onItemUploaded: (response, meta) => {
				optimisticSavedIdsRef.current.add(response.item.id);
				sessionFingerprintsRef.current.add(meta.fingerprint);

				const oldPreview = localPreviewMapRef.current.get(response.item.id);
				if (oldPreview) {
					URL.revokeObjectURL(oldPreview.url);
				}
				localPreviewMapRef.current.set(response.item.id, {
					url: URL.createObjectURL(meta.preparedFile),
					extractedFrom: meta.extractedFrom,
					fingerprint: meta.fingerprint,
				});
				syncPreviewState();

				void appendQuizDetailMediaItem(
					queryClient,
					sourceRef.current,
					response.item,
					response.media,
				);

				if (!queueManagerRef.current?.getSnapshot().busy) {
					const uploaded = response.item;
					setAnnouncement(
						meta.extractedFrom
							? `Đã tách âm thanh và tải lên ${uploaded.name} (${formatMediaSize(uploaded.size)}). Bạn có thể nghe lại hoặc nộp bài.`
							: `Đã tải lên ${uploaded.name}`,
					);
				}
			},
			onItemCancelled: (item) => {
				setAnnouncement(`Đã hủy tải lên ${item.displayName}.`);
			},
			onNotice: (nextNotice) => {
				setNotice(nextNotice);
			},
			onRefetch: refetch,
			onAuthError: () => {
				busyRef.current = false;
				onAuthErrorRef.current();
			},
			onAlreadySubmitted: () => {
				busyRef.current = false;
				onAlreadySubmittedRef.current();
			},
			onBatchFinished: ({ succeeded, total, errorCount }) => {
				if (total > 1) {
					const savedCountNow = getLiveSavedCount();
					setAnnouncement(
						`Đã tải xong ${succeeded}/${total} file. Hiện có ${savedCountNow}/${SPEAKING_MEDIA_MAX_FILES} file.`,
					);
				}
				if (total === 1 && succeeded === 0 && errorCount === 1) {
					pendingFocusRef.current = {
						kind: "selector",
						selector:
							'[data-testid="speaking-retry-btn"]:not(:disabled), [data-testid="speaking-dismiss-error-btn"]',
					};
					return;
				}
				if (
					occupiedSlotsRef.current >= SPEAKING_MEDIA_MAX_FILES &&
					(document.activeElement === null ||
						document.activeElement === document.body)
				) {
					pendingFocusRef.current = {
						kind: "selector",
						selector: '[data-testid="speaking-delete-btn"]',
					};
				}
			},
		});
	}, [attemptId, getLiveSavedCount, queryClient, refetch, syncPreviewState]);

	const queueManagerRef = useRef<SpeakingUploadQueueManager | null>(null);
	queueManagerRef.current = queueManager;

	useEffect(() => {
		setQueueSnapshot(queueManager.getSnapshot());
		return () => {
			queueManager.abortAll();
		};
	}, [queueManager]);

	// Dọn dẹp toàn bộ preview URL còn lại khi unmount hoặc đổi attemptId.
	// biome-ignore lint/correctness/useExhaustiveDependencies: attemptId reset dọn blob URLs của attempt trước.
	useEffect(() => {
		return () => {
			for (const entry of localPreviewMapRef.current.values()) {
				URL.revokeObjectURL(entry.url);
			}
			localPreviewMapRef.current.clear();
			sessionFingerprintsRef.current.clear();
			optimisticSavedIdsRef.current.clear();
			setLocalPreviews({});
		};
	}, [attemptId]);

	// Đồng bộ khi danh sách server thay đổi (xóa từ tab khác / refetch): revoke đúng preview của item bị mất.
	useEffect(() => {
		const presentIds = new Set(resolvedMediaItems.map((item) => item.id));
		for (const optId of [...optimisticSavedIdsRef.current]) {
			if (presentIds.has(optId)) {
				optimisticSavedIdsRef.current.delete(optId);
			}
		}
		let removedAny = false;
		for (const [id, entry] of [...localPreviewMapRef.current.entries()]) {
			if (!presentIds.has(id) && !optimisticSavedIdsRef.current.has(id)) {
				URL.revokeObjectURL(entry.url);
				sessionFingerprintsRef.current.delete(entry.fingerprint);
				localPreviewMapRef.current.delete(id);
				removedAny = true;
			}
		}
		if (removedAny) {
			syncPreviewState();
		}
	}, [resolvedMediaItems, syncPreviewState]);

	useEffect(() => {
		onUploadingChange?.(busy);
	}, [busy, onUploadingChange]);

	useEffect(() => {
		onExtractingChange?.(extracting);
	}, [extracting, onExtractingChange]);

	useEffect(() => {
		onQueueStatusChange?.({
			uploading: busy,
			extracting,
			inFlightCount: queueSnapshot.inFlightCount,
			failedCount: queueSnapshot.errorCount,
		});
	}, [
		busy,
		extracting,
		queueSnapshot.inFlightCount,
		queueSnapshot.errorCount,
		onQueueStatusChange,
	]);

	// Cảnh báo reload/đóng tab khi hàng đợi đang tách hoặc tải lên.
	useEffect(() => {
		const handler = (event: BeforeUnloadEvent) => {
			if (!busyRef.current) return;
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", handler);
		return () => window.removeEventListener("beforeunload", handler);
	}, []);

	// Chặn drop file ra ngoài dropzone làm trình duyệt điều hướng rời trang làm bài.
	useEffect(() => {
		const hasFiles = (event: DragEvent) =>
			Array.from(event.dataTransfer?.types ?? []).includes("Files");
		const onDragOver = (event: DragEvent) => {
			if (hasFiles(event)) event.preventDefault();
		};
		const onDrop = (event: DragEvent) => {
			if (!hasFiles(event) || event.defaultPrevented) return;
			event.preventDefault();
			if (occupiedSlotsRef.current >= SPEAKING_MEDIA_MAX_FILES) {
				setNotice({
					tone: "destructive",
					message: MAX_FILES_REACHED_NOTICE,
				});
				return;
			}
			setNotice({
				tone: "warn",
				message: "Thả file vào vùng tải lên để thêm bài nói.",
			});
		};
		window.addEventListener("dragover", onDragOver);
		window.addEventListener("drop", onDrop);
		return () => {
			window.removeEventListener("dragover", onDragOver);
			window.removeEventListener("drop", onDrop);
		};
	}, []);

	// Thực thi focus mục tiêu sau render khi phần tử đang focus bị unmount.
	useEffect(() => {
		const pending = pendingFocusRef.current;
		if (!pending || !panelRef.current) return;
		if (pending.kind === "selector") {
			const target = panelRef.current.querySelector<HTMLElement>(
				pending.selector,
			);
			if (target) {
				target.focus();
				pendingFocusRef.current = null;
			}
			return;
		}
		const deleteButtons = panelRef.current.querySelectorAll<HTMLElement>(
			'[data-testid="speaking-delete-btn"]',
		);
		if (deleteButtons.length > 0) {
			const safeIdx = Math.min(pending.index, deleteButtons.length - 1);
			deleteButtons[safeIdx]?.focus();
			pendingFocusRef.current = null;
			return;
		}
		const dropzone = panelRef.current.querySelector<HTMLElement>(
			'[data-slot="media-dropzone"]',
		);
		if (dropzone) {
			dropzone.focus();
			pendingFocusRef.current = null;
		}
	});

	const handlePickedFiles = useCallback(
		(files: File[]) => {
			setNotice(null);
			const res = queueManager.enqueueFiles(files);
			const snapshotAfter = queueManager.getSnapshot();
			const occupiedAfter = getLiveSavedCount() + snapshotAfter.inFlightCount;

			if (res.acceptedCount === 1) {
				const enqueuedId = res.enqueuedIds[0];
				const item = snapshotAfter.items.find((it) => it.id === enqueuedId);
				if (item) {
					setAnnouncement(
						item.isVideo
							? "Đang tách âm thanh từ video. Bạn có thể bấm Hủy để dừng."
							: `Đang tải lên ${item.displayName}`,
					);
				}
			} else if (res.acceptedCount > 1) {
				setAnnouncement(
					`Đã đưa ${res.acceptedCount} file vào hàng đợi tải lên.`,
				);
			}

			if (occupiedAfter >= SPEAKING_MEDIA_MAX_FILES) {
				pendingFocusRef.current = {
					kind: "selector",
					selector:
						'[data-testid="speaking-cancel-btn"], [data-testid="speaking-max-files-notice"]',
				};
			} else if (
				files.length === 1 &&
				res.acceptedCount === 0 &&
				snapshotAfter.items.length === 1 &&
				snapshotAfter.items[0]?.status === "error"
			) {
				pendingFocusRef.current = {
					kind: "selector",
					selector:
						'[data-testid="speaking-retry-btn"], [data-testid="speaking-dismiss-error-btn"]',
				};
			}
		},
		[getLiveSavedCount, queueManager],
	);

	const handleDropzoneReject = useCallback(
		(reason: QuizMediaRejectReason, file?: File) => {
			setNotice({
				tone: "destructive",
				message: rejectMessage(reason, file, {
					videoMaxBytes: SPEAKING_VIDEO_INPUT_MAX_BYTES,
				}),
			});
		},
		[],
	);

	const handleCancelItem = useCallback(
		(id: string) => {
			const wasFocusedInItem = Boolean(
				document.activeElement
					?.closest('[data-testid="speaking-upload-item"]')
					?.contains(document.activeElement),
			);
			queueManager.cancelItem(id);
			if (wasFocusedInItem) {
				pendingFocusRef.current = {
					kind: "selector",
					selector:
						'[data-testid="speaking-cancel-btn"], [data-slot="media-dropzone"], [data-testid="speaking-delete-btn"]',
				};
			}
		},
		[queueManager],
	);

	const handleConfirmDelete = async () => {
		if (!deleteTarget) return;
		const { item: target, index } = deleteTarget;
		const currentCount = resolvedMediaItems.length;
		setDeletingId(target.id);
		try {
			const res = await deleteQuizMediaItem(attemptIdRef.current, target.id);
			optimisticSavedIdsRef.current.delete(target.id);
			sessionFingerprintsRef.current.delete(
				speakingFileFingerprint({
					name: target.name,
					size: target.size,
					lastModified: Date.parse(target.uploadedAt) || 0,
				}),
			);
			revokePreviewById(target.id);
			await removeQuizDetailMediaItem(
				queryClient,
				sourceRef.current,
				target.id,
				res.media,
			);
			setNotice(null);
			setDeleteTarget(null);
			const nextCount = Math.max(0, currentCount - 1);
			pendingFocusRef.current =
				nextCount === 0
					? { kind: "selector", selector: '[data-slot="media-dropzone"]' }
					: { kind: "delete-index", index };
			setAnnouncement(
				nextCount === 0
					? "Đã xoá file bài nói"
					: `Đã xoá ${target.name}. Còn ${nextCount}/${SPEAKING_MEDIA_MAX_FILES} file.`,
			);
		} catch (error) {
			setDeleteTarget(null);
			if (isHttpError(error) && error.status === 401) {
				onAuthErrorRef.current();
			} else if (
				isHttpError(error) &&
				error.status === 409 &&
				error.code === STUDENT_MEDIA_ERROR_CODES.ATTEMPT_SUBMITTED
			) {
				onAlreadySubmittedRef.current();
			} else {
				setNotice({
					tone: "destructive",
					message: "Không xoá được file. Vui lòng thử lại.",
				});
				refetch();
			}
		} finally {
			setDeletingId(null);
		}
	};

	const savedCount = resolvedMediaItems.length;
	const deleteDescription = deleteTarget
		? savedCount <= 1
			? `File "${deleteTarget.item.name}" sẽ bị xoá. Bạn cần tải ít nhất 1 file bài nói lên trước khi nộp bài.`
			: `Chỉ file "${deleteTarget.item.name}" sẽ bị xoá. ${savedCount - 1} file bài nói còn lại vẫn được giữ nguyên.`
		: "";

	return (
		<div ref={panelRef}>
			<SpeakingSubmissionView
				attemptId={attemptId}
				mediaItems={resolvedMediaItems}
				queueSnapshot={queueSnapshot}
				notice={notice}
				localPreviews={localPreviews}
				disabled={disabled || deletingId !== null}
				deletingId={deletingId}
				onFiles={handlePickedFiles}
				onReject={handleDropzoneReject}
				onDismissNotice={() => setNotice(null)}
				onCancelItem={handleCancelItem}
				onRetryItem={(id) => {
					if (!queueManager.retryItem(id)) {
						setNotice({
							tone: "destructive",
							message: MAX_FILES_REACHED_NOTICE,
						});
					}
				}}
				onRetryAll={() => {
					queueManager.retryAll();
				}}
				onDismissError={(id) => queueManager.dismissError(id)}
				onDismissAllErrors={() => queueManager.dismissAllErrors()}
				onRequestDelete={(item, index) => setDeleteTarget({ item, index })}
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
				open={deleteTarget !== null}
				title="Xoá file bài nói?"
				description={deleteDescription}
				confirmLabel="Xoá"
				cancelLabel="Giữ lại"
				tone="danger"
				confirmDisabled={deletingId !== null}
				onConfirm={() => void handleConfirmDelete()}
				onCancel={() => {
					if (deletingId === null) setDeleteTarget(null);
				}}
			/>
		</div>
	);
}
