import {
	QUIZ_MEDIA_TYPES,
	SPEAKING_AUDIO_MAX_BYTES,
	SPEAKING_MEDIA_MAX_FILES,
	SPEAKING_VIDEO_INPUT_MAX_BYTES,
} from "@teacher-os/api/contracts";
import type { QuizMediaRejectReason } from "@teacher-os/api/lib/quiz-media";
import { buttonVariants } from "@teacher-os/ui/components/button";
import { MediaDropzone } from "@teacher-os/ui/components/quiz/media-dropzone";
import { cn } from "@teacher-os/ui/lib/utils";
import type { ReactNode } from "react";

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

const COUNTER_TONE_CLASSES = {
	full: "rounded-md bg-muted px-2 py-0.5 font-medium text-foreground",
	active: "font-medium text-foreground",
	empty: "text-muted-foreground",
} as const;

/** Khung khu vực nộp bài nói: tiêu đề và bộ đếm file. */
export function SpeakingSubmissionFrame({
	counterText,
	counterTone,
	children,
}: {
	counterText: string;
	counterTone: keyof typeof COUNTER_TONE_CLASSES;
	children: ReactNode;
}) {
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
						COUNTER_TONE_CLASSES[counterTone],
					)}
				>
					{counterText}
				</span>
			</div>

			<div className="flex flex-col gap-3">{children}</div>
		</section>
	);
}

/** Vùng chọn hoặc kéo thả file bài nói. */
export function SpeakingUploadDropzone({
	compact,
	remainingSlots,
	disabled = false,
	onFiles,
	onReject,
}: {
	/** Dạng gọn khi đã có file. */
	compact: boolean;
	remainingSlots: number;
	disabled?: boolean;
	onFiles: (files: File[]) => void;
	onReject: (reason: QuizMediaRejectReason, file?: File) => void;
}) {
	return (
		<MediaDropzone
			accept={MEDIA_ACCEPT}
			maxBytes={SPEAKING_AUDIO_MAX_BYTES}
			videoMaxBytes={SPEAKING_VIDEO_INPUT_MAX_BYTES}
			disabled={disabled}
			multiple
			variant={compact ? "compact" : "default"}
			actionLabel={compact ? "Thêm file" : "Chọn file"}
			draggingLabel={compact ? "Thả để thêm file" : "Thả để tải lên"}
			ariaLabel={
				compact
					? "Kéo thả file vào đây hoặc thêm file"
					: "Kéo thả file vào đây hoặc chọn file"
			}
			promptLabel={
				compact ? (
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
				compact ? (
					<span>
						Còn thêm được {remainingSlots}/{SPEAKING_MEDIA_MAX_FILES} file · âm
						thanh ≤ 50 MB hoặc video ≤ 200 MB/file.
					</span>
				) : (
					<>
						<span>
							Tối đa {SPEAKING_MEDIA_MAX_FILES} file · âm thanh tối đa 50
							MB/file hoặc video tối đa 200 MB/file.
						</span>
						<span className="mt-1 block">
							Có thể chọn nhiều file cùng lúc. Với video, hệ thống tự tách riêng
							phần âm thanh (tối đa 50 MB) để tải nhanh hơn.
						</span>
					</>
				)
			}
		/>
	);
}
