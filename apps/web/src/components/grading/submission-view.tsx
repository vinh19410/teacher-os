import {
	ASSIGNMENT_IMAGE_SRC_PATTERN,
	type TeacherSubmission,
	type TeacherSubmissionPromptPart,
	WRITING_MIN_WORDS,
} from "@teacher-os/api/contracts";
import {
	formatMediaSize,
	isVideoMediaType,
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
import { ChevronDown, ChevronUp, FileText, ZoomIn } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/ui/modal";
import { SectionLabel } from "@/components/ui/section-label";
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
			return part.trim() !== "" ? part : `Phần ${index + 1}`;
	}
}

/**
 * Đề bài + bài làm của một lượt nộp Writing/Speaking (#319, LMS-FB-17/#1179).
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
	const mediaIsVideo = sub.media !== null && isVideoMediaType(sub.media.type);
	const playerKey = sub.media
		? `${sub.media.uploadedAt}:${sub.media.type}:${sub.media.size}:${sub.media.name}`
		: null;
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

	useEffect(() => {
		const prev = prevMediaSnapshotRef.current;
		if (prev.attemptId !== sub.attemptId) {
			prevMediaSnapshotRef.current = {
				attemptId: sub.attemptId,
				wasVideo: mediaIsVideo,
				playerKey,
			};
			hadFocusInMediaRef.current = false;
			setConvertedFromVideo(false);
			return;
		}

		if (prev.wasVideo && sub.media !== null && !mediaIsVideo) {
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
			const focusLostToBodyOrMedia =
				active === null ||
				active === document.body ||
				mediaContainerRef.current.contains(active);
			if (focusLostToBodyOrMedia) {
				const target = mediaContainerRef.current.querySelector<HTMLElement>(
					'button:not([disabled]), a[href], audio[controls], video[controls], [tabindex]:not([tabindex="-1"])',
				);
				target?.focus({ preventScroll: true });
			}
		}
	}, [sub.attemptId, sub.media, mediaIsVideo, playerKey]);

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
						className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium text-muted-foreground text-xs transition-colors hover:bg-muted hover:text-foreground focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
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
									const imageAlt = hasMultipleParts
										? `Hình minh hoạ đề ${partLabel}`
										: "Hình minh hoạ đề Task 1";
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

			<section aria-label="Bài làm của học viên">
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
				) : sub.media !== null ? (
					<div className="flex flex-col gap-2">
						<p
							data-testid="submission-media-meta"
							className="break-words text-muted-foreground text-xs"
						>
							{sub.media.name} · {formatMediaSize(sub.media.size)}
						</p>
						<div
							ref={mediaContainerRef}
							data-testid="submission-media-container"
							data-media-kind={mediaIsVideo ? "video" : "audio"}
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
							className={
								mediaIsVideo
									? "rounded-lg border border-border bg-card p-3"
									: "rounded-lg border border-border bg-card/95 p-3 shadow-xs backdrop-blur-xs lg:sticky lg:top-3 lg:z-10"
							}
						>
							<SubmissionMediaPlayer
								key={playerKey ?? sub.media.uploadedAt}
								media={sub.media}
								attemptId={sub.attemptId}
							/>
							{convertedFromVideo && !mediaIsVideo && (
								<p
									data-testid="submission-media-converted-note"
									className="mt-2 text-muted-foreground text-xs"
								>
									Đã tự động tách riêng phần âm thanh từ video.
								</p>
							)}
						</div>
						{speakingTranscript && (
							<SpeakingTranscriptPanel
								{...speakingTranscript}
								mediaIsVideo={mediaIsVideo}
								externalLiveAnnouncement={
									convertedFromVideo && !mediaIsVideo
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
