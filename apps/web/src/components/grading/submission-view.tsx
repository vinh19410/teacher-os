import {
	ASSIGNMENT_IMAGE_SRC_PATTERN,
	ASSIGNMENT_OTHER_LABEL,
	isOtherPart,
	type QuizAttemptMediaItem,
	SPEAKING_STT_MAX_BYTES,
	type SpeakingAnalysisSkippedFile,
	type TeacherSubmission,
	type TeacherSubmissionPromptPart,
	WRITING_MIN_WORDS,
} from "@teacher-os/api/contracts";
import { pauseOtherMediaElements } from "@teacher-os/api/lib/feedback-audio";
import {
	formatMediaSize,
	isVideoMediaType,
	resolveAttemptMediaItems,
} from "@teacher-os/api/lib/quiz-media";
import {
	extractInlineWordBank,
	parseSpeakingGuidance,
} from "@teacher-os/api/lib/speaking-word-bank";
import { countWords } from "@teacher-os/api/lib/word-count";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import { RichTextBody } from "@teacher-os/ui/components/assignments/rich-text-body";
import {
	SpeakingWordBankCard,
	WordBankCard,
} from "@teacher-os/ui/components/assignments/speaking-word-bank-card";
import { EssayWithHighlights } from "@teacher-os/ui/components/quiz/essay-with-highlights";
import {
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	ChevronUp,
	Download,
	FileText,
	Loader2,
	Play,
	ZoomIn,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { SectionLabel } from "@/components/ui/section-label";
import { cn } from "@/lib/cn";
import { isHttpError } from "@/lib/kernel-load-state";
import { reauth } from "@/lib/reauth";
import { fetchSubmissionMediaObjectUrl } from "@/lib/repos/grading";
import {
	AnnotatableEssay,
	type AnnotatableEssayProps,
} from "./annotatable-essay";
import {
	SpeakingTranscriptPanel,
	type SpeakingTranscriptPanelProps,
} from "./speaking-transcript-panel";
import { SubmissionMediaPlayer } from "./submission-media-player";

function formatPromptPartLabel(part: string, index: number): string {
	switch (part) {
		case "task1":
			return "Task 1";
		case "task2":
			return "Task 2";
		case "part1":
			return "Part 1";
		case "part2":
			return "Part 2";
		case "part3":
			return "Part 3";
		default:
			if (isOtherPart(part)) return ASSIGNMENT_OTHER_LABEL;
			return part.trim() !== "" ? part : `Phần ${index + 1}`;
	}
}

function mediaItemKey(item: QuizAttemptMediaItem): string {
	return `${item.id}:${item.uploadedAt}:${item.type}:${item.size}:${item.name}`;
}

function triggerBlobDownload(blobUrl: string, fileName: string): void {
	const anchor = document.createElement("a");
	anchor.href = blobUrl;
	anchor.download = fileName;
	anchor.style.display = "none";
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
}

function safeRevokeBlobUrl(url: string): void {
	if (typeof URL.revokeObjectURL !== "function") return;
	try {
		URL.revokeObjectURL(url);
	} catch {
		// Bỏ qua trong môi trường test jsdom nếu không có.
	}
}

/**
 * Đề bài + bài làm của một lượt nộp Writing/Speaking (#319, LMS-FB-17/#1179, multi-upload).
 * Essay và nhận xét là plain text render qua JSX text node — không dùng
 * dangerouslySetInnerHTML, không có bề mặt XSS. Ảnh Task 1 chỉ render khi
 * URL qua pattern allowlist; `referrerPolicy` ngăn URL trang chấm lộ qua
 * Referer tới host ảnh. `annotation` bật công cụ highlight cho bài Writing
 * (#332) — vắng mặt thì essay chỉ hiển thị kèm highlight sẵn có.
 */
export function SubmissionView({
	submission: sub,
	annotation,
	speakingTranscript,
}: {
	submission: TeacherSubmission;
	annotation?: Omit<AnnotatableEssayProps, "essay" | "annotations">;
	speakingTranscript?: SpeakingTranscriptPanelProps;
}) {
	const [promptOpen, setPromptOpen] = useState(true);
	const [lightboxImage, setLightboxImage] = useState<{
		url: string;
		alt: string;
	} | null>(null);

	const mediaItems = useMemo(
		() =>
			resolveAttemptMediaItems({
				attemptId: sub.attemptId,
				media: sub.media,
				mediaItems: sub.mediaItems,
			}),
		[sub.attemptId, sub.media, sub.mediaItems],
	);
	const isMultiFile = mediaItems.length >= 2;
	const [activeIndex, setActiveIndex] = useState(0);
	const [allListOpen, setAllListOpen] = useState(false);
	const safeIndex =
		mediaItems.length > 0 ? Math.min(activeIndex, mediaItems.length - 1) : 0;
	const activeFile = mediaItems[safeIndex] ?? null;

	const mediaIsVideo = activeFile !== null && isVideoMediaType(activeFile.type);
	const playerKey = activeFile ? mediaItemKey(activeFile) : null;

	const [mediaUrlCache, setMediaUrlCache] = useState<Record<string, string>>(
		{},
	);
	const mediaUrlCacheRef = useRef<Record<string, string>>({});
	mediaUrlCacheRef.current = mediaUrlCache;

	const [downloadingId, setDownloadingId] = useState<string | null>(null);
	const [downloadError, setDownloadError] = useState<string | null>(null);
	const downloadControllerRef = useRef<AbortController | null>(null);

	const mediaContainerRef = useRef<HTMLDivElement>(null);
	const hadFocusInMediaRef = useRef(false);
	const prevMediaSnapshotRef = useRef<{
		attemptId: string;
		wasVideo: boolean;
		playerKey: string | null;
	}>({
		attemptId: sub.attemptId,
		wasVideo: mediaIsVideo,
		playerKey,
	});
	const [convertedFromVideo, setConvertedFromVideo] = useState(false);

	const storeCachedUrl = useCallback((key: string, url: string) => {
		setMediaUrlCache((prev) => {
			if (prev[key] === url) return prev;
			if (prev[key]) safeRevokeBlobUrl(prev[key]);
			const next = { ...prev, [key]: url };
			mediaUrlCacheRef.current = next;
			return next;
		});
	}, []);

	// Thu hồi blob cache khi đổi attempt hoặc unmount hoàn toàn.
	useEffect(() => {
		return () => {
			downloadControllerRef.current?.abort();
			downloadControllerRef.current = null;
			for (const url of Object.values(mediaUrlCacheRef.current)) {
				safeRevokeBlobUrl(url);
			}
			mediaUrlCacheRef.current = {};
		};
	}, []);

	// Dọn các key cache lỗi thời khi mediaItems thay đổi trong cùng attempt.
	useEffect(() => {
		const validKeys = new Set(mediaItems.map(mediaItemKey));
		setMediaUrlCache((prev) => {
			let changed = false;
			const next: Record<string, string> = {};
			for (const [key, url] of Object.entries(prev)) {
				if (validKeys.has(key)) {
					next[key] = url;
				} else {
					safeRevokeBlobUrl(url);
					changed = true;
				}
			}
			if (!changed) return prev;
			mediaUrlCacheRef.current = next;
			return next;
		});
	}, [mediaItems]);

	useEffect(() => {
		const prev = prevMediaSnapshotRef.current;
		if (prev.attemptId !== sub.attemptId) {
			downloadControllerRef.current?.abort();
			downloadControllerRef.current = null;
			for (const url of Object.values(mediaUrlCacheRef.current)) {
				safeRevokeBlobUrl(url);
			}
			mediaUrlCacheRef.current = {};
			setMediaUrlCache({});
			setActiveIndex(0);
			setAllListOpen(false);
			setDownloadingId(null);
			setDownloadError(null);
			prevMediaSnapshotRef.current = {
				attemptId: sub.attemptId,
				wasVideo: mediaIsVideo,
				playerKey,
			};
			hadFocusInMediaRef.current = false;
			setConvertedFromVideo(false);
			return;
		}

		if (
			mediaItems.length === 1 &&
			prev.wasVideo &&
			activeFile !== null &&
			!mediaIsVideo
		) {
			setConvertedFromVideo(true);
		}

		const keyChanged = prev.playerKey !== null && prev.playerKey !== playerKey;
		prevMediaSnapshotRef.current = {
			attemptId: sub.attemptId,
			wasVideo: prev.wasVideo || mediaIsVideo,
			playerKey,
		};

		if (keyChanged && hadFocusInMediaRef.current && mediaContainerRef.current) {
			const active = document.activeElement;
			const focusWasLost =
				active === null || active === document.body || !active.isConnected;
			if (focusWasLost) {
				const target = mediaContainerRef.current.querySelector<HTMLElement>(
					'[data-testid="submission-media-player-slot"] button:not([disabled]), [data-testid="submission-media-player-slot"] audio[controls], [data-testid="submission-media-player-slot"] video[controls], button:not([disabled]), a[href], audio[controls], video[controls], [tabindex]:not([tabindex="-1"])',
				);
				target?.focus({ preventScroll: true });
			}
		}
	}, [sub.attemptId, activeFile, mediaItems.length, mediaIsVideo, playerKey]);

	const selectMediaFile = useCallback(
		(nextIndex: number) => {
			if (mediaItems.length === 0) return;
			const clamped = Math.max(0, Math.min(mediaItems.length - 1, nextIndex));
			if (clamped === safeIndex) return;
			pauseOtherMediaElements();
			setActiveIndex(clamped);
			setDownloadError(null);
		},
		[mediaItems.length, safeIndex],
	);

	const handleDownloadFile = useCallback(
		async (item: QuizAttemptMediaItem) => {
			if (downloadingId !== null) return;
			setDownloadError(null);
			const key = mediaItemKey(item);
			const cached = mediaUrlCacheRef.current[key];
			if (cached) {
				triggerBlobDownload(cached, item.name);
				return;
			}

			downloadControllerRef.current?.abort();
			const controller = new AbortController();
			downloadControllerRef.current = controller;
			setDownloadingId(item.id);
			try {
				const objectUrl = await fetchSubmissionMediaObjectUrl(sub.attemptId, {
					...(sub.mediaItems || isMultiFile ? { mediaId: item.id } : {}),
					signal: controller.signal,
				});
				if (controller.signal.aborted) {
					safeRevokeBlobUrl(objectUrl);
					return;
				}
				storeCachedUrl(key, objectUrl);
				triggerBlobDownload(objectUrl, item.name);
			} catch (error) {
				if (controller.signal.aborted) return;
				if (isHttpError(error) && error.status === 401) {
					reauth();
					return;
				}
				setDownloadError("Không tải được file. Thử lại.");
			} finally {
				if (downloadControllerRef.current === controller) {
					downloadControllerRef.current = null;
				}
				if (!controller.signal.aborted) {
					setDownloadingId(null);
				}
			}
		},
		[downloadingId, isMultiFile, storeCachedUrl, sub.attemptId, sub.mediaItems],
	);

	const skippedByMediaId = useMemo(() => {
		const map = new Map<string, SpeakingAnalysisSkippedFile>();
		for (const sf of speakingTranscript?.analysis?.skippedFiles ?? []) {
			map.set(sf.mediaId, sf);
		}
		return map;
	}, [speakingTranscript?.analysis?.skippedFiles]);

	const minWords = WRITING_MIN_WORDS[sub.part];
	const parts: TeacherSubmissionPromptPart[] =
		sub.promptParts && sub.promptParts.length > 0
			? sub.promptParts
			: [
					{
						part: sub.part,
						prompt: sub.prompt.prompt,
						imageUrl: sub.prompt.imageUrl,
						cueTopic: sub.prompt.cueTopic,
						cuePoints: sub.prompt.cuePoints,
						note: sub.prompt.note,
						...(sub.prompt.intro !== undefined
							? { intro: sub.prompt.intro }
							: {}),
						...(sub.prompt.wordBank !== undefined
							? { wordBank: sub.prompt.wordBank }
							: {}),
					},
				];
	const hasMultipleParts = parts.length > 1;
	const hasAnyWritingContent = parts.some((p) => {
		const img = p.imageUrl.trim();
		return (
			p.prompt.trim() !== "" ||
			(img !== "" && ASSIGNMENT_IMAGE_SRC_PATTERN.test(img))
		);
	});

	const totalMediaBytes = mediaItems.reduce((sum, item) => sum + item.size, 0);
	const activeSkipped = activeFile
		? (skippedByMediaId.get(activeFile.id) ?? null)
		: null;
	const activeTooLargeForStt =
		(activeFile !== null && activeFile.size > SPEAKING_STT_MAX_BYTES) ||
		activeSkipped?.reason === "media_too_large";

	return (
		<div className="flex flex-col gap-6">
			{sub.objective && (
				<div
					data-testid="hybrid-objective-score"
					className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-sm"
				>
					<span className="text-muted-foreground">
						Phần trắc nghiệm (chấm tự động)
					</span>
					<strong className="font-semibold text-foreground tabular-nums">
						{sub.objective.correctCount}/{sub.objective.totalCount} câu đúng
					</strong>
				</div>
			)}
			<section
				aria-label="Đề bài"
				data-testid="submission-prompt-card"
				className="rounded-lg border border-border bg-muted/25"
			>
				<div className="flex items-center justify-between gap-2 px-4 py-3">
					<div className="flex flex-wrap items-center gap-2">
						<FileText
							aria-hidden="true"
							className="size-4 shrink-0 text-muted-foreground"
						/>
						<span className="font-semibold text-foreground text-xs uppercase tracking-wider">
							Đề bài
						</span>
						{hasMultipleParts && (
							<span className="rounded bg-muted px-1.5 py-0.5 font-medium text-muted-foreground text-xs">
								{parts.length} phần
							</span>
						)}
						{sub.skill === "writing" && minWords !== undefined && (
							<span className="rounded bg-muted px-1.5 py-0.5 font-mono text-muted-foreground text-xs">
								Tối thiểu {minWords} từ
							</span>
						)}
					</div>
					<button
						type="button"
						data-testid="submission-prompt-toggle"
						aria-expanded={promptOpen}
						onClick={() => setPromptOpen((open) => !open)}
						className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 font-medium text-muted-foreground text-xs transition-colors hover:bg-muted hover:text-foreground focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
					>
						{promptOpen ? (
							<>
								Thu gọn
								<ChevronUp aria-hidden="true" className="size-3.5" />
							</>
						) : (
							<>
								Mở rộng
								<ChevronDown aria-hidden="true" className="size-3.5" />
							</>
						)}
					</button>
				</div>

				{promptOpen && (
					<div
						data-testid="submission-prompt-body"
						className="flex flex-col gap-4 border-border border-t px-4 py-3.5"
					>
						{sub.skill === "writing" ? (
							hasAnyWritingContent ? (
								parts.map((partItem, idx) => {
									const partImageUrl = partItem.imageUrl.trim();
									const hasValidImage =
										partImageUrl !== "" &&
										ASSIGNMENT_IMAGE_SRC_PATTERN.test(partImageUrl);
									const partLabel = formatPromptPartLabel(partItem.part, idx);
									const imageAlt = `Hình minh hoạ đề ${partLabel}`;
									const promptWordBank = extractInlineWordBank(partItem.prompt);
									const hasVisiblePrompt =
										promptWordBank.visibleText.trim() !== "" &&
										!isEmptyRichText(promptWordBank.visibleText);
									return (
										<div
											key={`${partItem.part}-${idx}`}
											data-testid={`submission-prompt-part-${idx}`}
											className="flex flex-col gap-3 border-border/60 not-first:border-t not-first:pt-3"
										>
											{(hasMultipleParts || partItem.title) && (
												<div className="flex flex-wrap items-center gap-2">
													{hasMultipleParts && (
														<span className="rounded bg-primary/10 px-2 py-0.5 font-semibold text-primary text-xs">
															{partLabel}
														</span>
													)}
													{partItem.title && (
														<p className="font-medium text-foreground text-sm">
															{partItem.title}
														</p>
													)}
												</div>
											)}
											{hasVisiblePrompt && (
												<RichTextBody text={promptWordBank.visibleText} />
											)}
											{promptWordBank.chunks.length > 0 && (
												<WordBankCard
													chunks={promptWordBank.chunks}
													subtitle={promptWordBank.subtitle || undefined}
												/>
											)}
											{hasValidImage && (
												<button
													type="button"
													data-testid="submission-prompt-image-trigger"
													aria-label={`Phóng to ${imageAlt}`}
													onClick={() =>
														setLightboxImage({
															url: partImageUrl,
															alt: imageAlt,
														})
													}
													className="group relative w-fit overflow-hidden rounded-md border border-border text-left focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
												>
													<img
														src={partImageUrl}
														alt={imageAlt}
														referrerPolicy="no-referrer"
														loading="lazy"
														className="max-h-96 rounded-md transition-opacity group-hover:opacity-90"
													/>
													<span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md bg-black/70 px-2 py-1 font-medium text-white text-xs opacity-90 transition-opacity group-hover:opacity-100">
														<ZoomIn aria-hidden="true" className="size-3.5" />
														Phóng to
													</span>
												</button>
											)}
										</div>
									);
								})
							) : (
								<p
									data-testid="submission-prompt-empty"
									className="text-muted-foreground text-sm italic"
								>
									Chưa có nội dung đề bài trong bản ghi
								</p>
							)
						) : (
							parts.map((partItem, idx) => {
								const partLabel = formatPromptPartLabel(partItem.part, idx);
								const guidance = parseSpeakingGuidance({
									intro: partItem.intro ?? "",
									note: partItem.note,
									wordBank: partItem.wordBank,
									hideTeacherAnswerKey: false,
								});
								return (
									<div
										key={`${partItem.part}-${idx}`}
										data-testid={`submission-prompt-part-${idx}`}
										className="flex flex-col gap-3 border-border/60 not-first:border-t not-first:pt-3"
									>
										{(hasMultipleParts || partItem.title) && (
											<div className="flex flex-wrap items-center gap-2">
												{hasMultipleParts && (
													<span className="rounded bg-primary/10 px-2 py-0.5 font-semibold text-primary text-xs">
														{partLabel}
													</span>
												)}
												{partItem.title && (
													<p className="font-medium text-foreground text-sm">
														{partItem.title}
													</p>
												)}
											</div>
										)}
										{partItem.prompt !== "" && (
											<RichTextBody text={partItem.prompt} />
										)}
										{partItem.cueTopic !== "" && (
											<div className="rounded-lg border border-border bg-muted/50 p-4">
												<p className="font-medium text-foreground text-sm">
													Describe {partItem.cueTopic}
												</p>
												<ul className="mt-2 list-disc pl-5 text-muted-foreground text-sm">
													{partItem.cuePoints
														.split("\n")
														.filter(Boolean)
														.map((point) => (
															<li key={point}>{point}</li>
														))}
												</ul>
											</div>
										)}
										{guidance.chunks.length > 0 ? (
											<SpeakingWordBankCard
												chunks={guidance.chunks}
												title={guidance.title}
												subtitle={guidance.subtitle || undefined}
											/>
										) : null}
									</div>
								);
							})
						)}
					</div>
				)}
			</section>

			<section aria-label="Bài làm của học viên" className="min-w-0">
				<SectionLabel>Bài làm của học viên</SectionLabel>
				{sub.skill === "writing" ? (
					sub.essay !== null && sub.essay.trim() !== "" ? (
						<div className="flex flex-col gap-2">
							<p
								className="text-muted-foreground text-sm"
								data-testid="essay-word-count"
							>
								Chọn chữ để chú thích · {countWords(sub.essay)} từ
								{minWords !== undefined ? ` · tối thiểu ${minWords}` : ""}
							</p>
							{annotation ? (
								<AnnotatableEssay
									essay={sub.essay}
									annotations={sub.annotations ?? []}
									{...annotation}
								/>
							) : (
								<EssayWithHighlights
									essay={sub.essay}
									annotations={sub.annotations ?? []}
									data-testid="essay-text"
									className="border-border border-l-2 pl-5 text-foreground text-lg leading-[1.9]"
								/>
							)}
						</div>
					) : (
						<p className="text-muted-foreground text-sm">
							Học viên đã nộp bài trống.
						</p>
					)
				) : activeFile !== null ? (
					<div className="flex min-w-0 flex-col gap-2">
						{isMultiFile ? (
							<p
								data-testid="submission-media-summary"
								className="text-muted-foreground text-xs tabular-nums"
							>
								Bài nói gồm {mediaItems.length} file · Tổng{" "}
								{formatMediaSize(totalMediaBytes)}
							</p>
						) : (
							<div className="flex flex-wrap items-center justify-between gap-2">
								<p
									data-testid="submission-media-meta"
									className="min-w-0 break-words text-muted-foreground text-xs"
								>
									{activeFile.name} · {formatMediaSize(activeFile.size)}
								</p>
								<Button
									type="button"
									variant="ghost"
									size="sm"
									data-testid="submission-media-download-btn"
									aria-label={`Tải về ${activeFile.name}`}
									disabled={downloadingId !== null}
									onClick={() => void handleDownloadFile(activeFile)}
									className="h-7 shrink-0 px-2 text-xs"
								>
									{downloadingId === activeFile.id ? (
										<Loader2
											aria-hidden="true"
											className="size-3.5 animate-spin motion-reduce:animate-none"
										/>
									) : (
										<Download aria-hidden="true" className="size-3.5" />
									)}
									Tải về
								</Button>
							</div>
						)}

						<div
							ref={mediaContainerRef}
							data-testid="submission-media-container"
							data-media-kind={mediaIsVideo ? "video" : "audio"}
							data-media-count={mediaItems.length}
							onFocusCapture={() => {
								hadFocusInMediaRef.current = true;
							}}
							onBlurCapture={(event) => {
								if (
									!mediaContainerRef.current?.contains(
										event.relatedTarget as Node | null,
									)
								) {
									hadFocusInMediaRef.current = false;
								}
							}}
							className={cn(
								mediaIsVideo
									? "min-w-0 rounded-lg border border-border bg-card p-3"
									: "min-w-0 rounded-lg border border-border bg-card/95 p-3 shadow-xs backdrop-blur-xs lg:sticky lg:top-3 lg:z-10",
								isMultiFile && "flex flex-col gap-2.5",
							)}
						>
							{isMultiFile && (
								<>
									<fieldset
										data-testid="submission-media-switcher"
										aria-label="Chọn file bài nói"
										className="m-0 flex min-w-0 items-center gap-1.5 border-0 p-0"
									>
										<Button
											type="button"
											variant="outline"
											size="icon-sm"
											data-testid="submission-media-prev-btn"
											aria-label="File trước"
											disabled={safeIndex === 0}
											onClick={() => selectMediaFile(safeIndex - 1)}
											className="shrink-0"
										>
											<ChevronLeft aria-hidden="true" className="size-4" />
										</Button>
										<div className="scroll-fade-x flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
											{mediaItems.map((item, idx) => {
												const isActive = idx === safeIndex;
												const skipped = skippedByMediaId.get(item.id);
												const hasWarn =
													item.size > SPEAKING_STT_MAX_BYTES ||
													skipped !== undefined;
												return (
													<button
														key={mediaItemKey(item)}
														type="button"
														data-testid="submission-media-tab"
														data-index={idx + 1}
														aria-pressed={isActive}
														title={
															hasWarn
																? `File ${idx + 1}: ${item.name} (không có transcript tự động)`
																: `File ${idx + 1}: ${item.name}`
														}
														onClick={() => selectMediaFile(idx)}
														className={cn(
															"inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 font-medium text-xs transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
															isActive
																? "border-primary bg-primary text-primary-foreground shadow-xs"
																: "border-input bg-background text-foreground hover:bg-accent dark:bg-input-surface dark:hover:bg-input-surface-hover",
														)}
													>
														<span className="tabular-nums">File {idx + 1}</span>
														{hasWarn && (
															<>
																<span
																	aria-hidden="true"
																	className="size-1.5 shrink-0 rounded-full bg-warn"
																/>
																<span className="sr-only">
																	{" "}
																	(không có transcript tự động)
																</span>
															</>
														)}
													</button>
												);
											})}
										</div>
										<Button
											type="button"
											variant="outline"
											size="icon-sm"
											data-testid="submission-media-next-btn"
											aria-label="File tiếp theo"
											disabled={safeIndex >= mediaItems.length - 1}
											onClick={() => selectMediaFile(safeIndex + 1)}
											className="shrink-0"
										>
											<ChevronRight aria-hidden="true" className="size-4" />
										</Button>
									</fieldset>

									<div
										data-testid="submission-media-meta"
										className="flex min-w-0 flex-wrap items-center justify-between gap-2"
									>
										<div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 lg:flex-nowrap">
											<span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground text-xs tabular-nums">
												File {safeIndex + 1}/{mediaItems.length}
											</span>
											<span
												className="min-w-0 truncate font-medium text-foreground text-xs sm:text-sm"
												title={activeFile.name}
											>
												{activeFile.name}
											</span>
											<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
												· {formatMediaSize(activeFile.size)}
											</span>
											{activeTooLargeForStt ? (
												<span className="shrink-0 rounded border border-warn/50 bg-warn-soft px-1.5 py-0.5 font-medium text-[11px] text-foreground">
													Không có transcript (&gt; 25 MB)
												</span>
											) : activeSkipped ? (
												<span className="shrink-0 rounded border border-warn/50 bg-warn-soft px-1.5 py-0.5 font-medium text-[11px] text-foreground">
													Không có transcript
												</span>
											) : null}
										</div>
										<Button
											type="button"
											variant="outline"
											size="sm"
											data-testid="submission-media-download-btn"
											aria-label={`Tải về File ${safeIndex + 1}: ${activeFile.name}`}
											disabled={downloadingId !== null}
											onClick={() => void handleDownloadFile(activeFile)}
											className="h-7 shrink-0 px-2 text-xs"
										>
											{downloadingId === activeFile.id ? (
												<Loader2
													aria-hidden="true"
													className="size-3.5 animate-spin motion-reduce:animate-none"
												/>
											) : (
												<Download aria-hidden="true" className="size-3.5" />
											)}
											Tải về
										</Button>
									</div>
								</>
							)}

							<div data-testid="submission-media-player-slot">
								<SubmissionMediaPlayer
									key={playerKey ?? activeFile.uploadedAt}
									media={activeFile}
									mediaId={isMultiFile ? activeFile.id : undefined}
									attemptId={sub.attemptId}
									cachedUrl={
										isMultiFile && playerKey
											? (mediaUrlCache[playerKey] ?? null)
											: undefined
									}
									onUrlLoaded={
										isMultiFile && playerKey
											? (url) => storeCachedUrl(playerKey, url)
											: undefined
									}
									playButtonAriaLabel={
										isMultiFile
											? `${mediaIsVideo ? "Xem bài nói" : "Nghe bài nói"} — File ${safeIndex + 1}: ${activeFile.name}`
											: undefined
									}
								/>
							</div>

							{downloadError && (
								<p role="alert" className="mt-1 text-destructive text-xs">
									{downloadError}
								</p>
							)}

							{!isMultiFile && convertedFromVideo && !mediaIsVideo && (
								<p
									data-testid="submission-media-converted-note"
									className="mt-2 text-muted-foreground text-xs"
								>
									Đã tự động tách riêng phần âm thanh từ video.
								</p>
							)}
						</div>

						{isMultiFile && (
							<div className="flex flex-col gap-2">
								<div>
									<Button
										type="button"
										variant="ghost"
										size="sm"
										data-testid="submission-media-list-toggle"
										aria-expanded={allListOpen}
										onClick={() => setAllListOpen((open) => !open)}
									>
										{allListOpen ? (
											<>
												<ChevronUp aria-hidden="true" className="size-3.5" />
												Thu gọn danh sách
											</>
										) : (
											<>
												<ChevronDown aria-hidden="true" className="size-3.5" />
												{`Xem danh sách cả ${mediaItems.length} file`}
											</>
										)}
									</Button>
								</div>

								{allListOpen && (
									<ol
										data-testid="submission-media-all-list"
										aria-label="Danh sách đầy đủ file bài nói"
										className="flex flex-col gap-2 rounded-lg border border-border bg-muted/20 p-2.5"
									>
										{mediaItems.map((item, idx) => {
											const skipped = skippedByMediaId.get(item.id);
											const tooLarge =
												item.size > SPEAKING_STT_MAX_BYTES ||
												skipped?.reason === "media_too_large";
											const hasSkippedOther =
												!tooLarge && skipped !== undefined;
											return (
												<li
													key={mediaItemKey(item)}
													className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2"
												>
													<div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
														<span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground text-xs tabular-nums">
															File {idx + 1}/{mediaItems.length}
														</span>
														<span className="min-w-0 break-words font-medium text-foreground text-xs">
															{item.name}
														</span>
														<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
															{formatMediaSize(item.size)}
														</span>
														{tooLarge ? (
															<span className="shrink-0 rounded border border-warn/50 bg-warn-soft px-1.5 py-0.5 font-medium text-[11px] text-foreground">
																&gt; 25 MB
															</span>
														) : hasSkippedOther ? (
															<span className="shrink-0 rounded border border-warn/50 bg-warn-soft px-1.5 py-0.5 font-medium text-[11px] text-foreground">
																Lỗi transcript
															</span>
														) : speakingTranscript?.analysis?.status ===
															"ready" ? (
															<span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
																Có transcript
															</span>
														) : null}
													</div>
													<div className="flex shrink-0 items-center gap-1.5">
														<Button
															type="button"
															variant="outline"
															size="sm"
															aria-label={`Nghe File ${idx + 1}: ${item.name}`}
															onClick={() => selectMediaFile(idx)}
															className="h-7 px-2 text-xs"
														>
															<Play aria-hidden="true" className="size-3" />
															Nghe
														</Button>
														<Button
															type="button"
															variant="ghost"
															size="sm"
															data-testid="submission-media-download-btn"
															aria-label={`Tải về File ${idx + 1}: ${item.name}`}
															disabled={downloadingId !== null}
															onClick={() => void handleDownloadFile(item)}
															className="h-7 px-2 text-xs"
														>
															<Download
																aria-hidden="true"
																className="size-3.5"
															/>
															Tải về
														</Button>
													</div>
												</li>
											);
										})}
									</ol>
								)}
							</div>
						)}

						{speakingTranscript && (
							<SpeakingTranscriptPanel
								{...speakingTranscript}
								mediaIsVideo={mediaIsVideo}
								mediaItems={mediaItems}
								onSelectMediaFile={selectMediaFile}
								externalLiveAnnouncement={
									!isMultiFile && convertedFromVideo && !mediaIsVideo
										? "Đã tự động tách riêng phần âm thanh từ video. Trình phát đã chuyển sang định dạng âm thanh."
										: speakingTranscript.externalLiveAnnouncement
								}
							/>
						)}
					</div>
				) : (
					<p className="text-muted-foreground text-sm">
						Bài này được nộp khi chưa có file bài nói.
					</p>
				)}
			</section>

			<Modal
				open={lightboxImage !== null}
				onClose={() => setLightboxImage(null)}
				title={lightboxImage?.alt ?? "Hình minh hoạ đề bài"}
				size="xl"
				scrollableBody
			>
				{lightboxImage && (
					<div
						data-testid="submission-image-lightbox"
						className="flex items-center justify-center"
					>
						<img
							src={lightboxImage.url}
							alt={lightboxImage.alt}
							referrerPolicy="no-referrer"
							className="max-h-[75vh] w-auto max-w-full rounded-md object-contain"
						/>
					</div>
				)}
			</Modal>
		</div>
	);
}
