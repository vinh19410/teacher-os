import { Button } from "@teacher-os/ui/components/button";
import { TranscriptBody } from "@teacher-os/ui/components/quiz/transcript-body";
import { ChevronDown, ChevronUp, Headphones } from "lucide-react";
import type { RefObject } from "react";

export interface ShadowingLessonMediaProps {
	open: boolean;
	onOpenChange: (next: boolean) => void;
	hasAudio: boolean;
	audioRef: RefObject<HTMLAudioElement | null>;
	audioSrc?: string | null;
	audioLoading: boolean;
	audioError?: string | null;
	onRetryAudio?: () => void;
	audioCrossOrigin?: "anonymous" | "use-credentials";
	/** Người học bấm phát file toàn bài. */
	onPlay: () => void;
	/** Lời thoại toàn bài; bỏ trống khi người học đang ẩn transcript. */
	transcript: string;
}

/** Khung gập «Audio & transcript toàn bài»; không có gì để hiện thì không dựng. */
export function ShadowingLessonMedia({
	open,
	onOpenChange,
	hasAudio,
	audioRef,
	audioSrc,
	audioLoading,
	audioError,
	onRetryAudio,
	audioCrossOrigin,
	onPlay,
	transcript,
}: ShadowingLessonMediaProps) {
	if (!hasAudio && !transcript) return null;
	return (
		<section className="rounded-xl border border-border bg-card shadow-xs">
			<button
				type="button"
				aria-expanded={open}
				onClick={() => onOpenChange(!open)}
				className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left font-medium text-foreground text-sm hover:bg-muted/40"
			>
				<span className="inline-flex items-center gap-2">
					<Headphones className="size-4 text-primary" aria-hidden="true" />
					{transcript
						? "Audio & transcript toàn bài (nghe tham khảo)"
						: "Audio toàn bài (nghe tham khảo)"}
				</span>
				{open ? (
					<ChevronUp
						className="size-4 text-muted-foreground"
						aria-hidden="true"
					/>
				) : (
					<ChevronDown
						className="size-4 text-muted-foreground"
						aria-hidden="true"
					/>
				)}
			</button>
			{open ? (
				<div className="space-y-4 border-border border-t px-4 py-4">
					{hasAudio ? (
						audioSrc ? (
							<audio
								ref={audioRef}
								controls
								src={audioSrc}
								crossOrigin={audioCrossOrigin}
								onPlay={onPlay}
								className="w-full"
							>
								<track kind="captions" />
							</audio>
						) : audioError ? (
							<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-destructive text-xs">
								<span>{audioError}</span>
								{onRetryAudio && (
									<Button
										type="button"
										variant="outline"
										size="xs"
										onClick={onRetryAudio}
									>
										Thử lại audio
									</Button>
								)}
							</div>
						) : audioLoading ? (
							<p className="text-muted-foreground text-xs">
								Đang tải file nghe toàn bài…
							</p>
						) : null
					) : null}
					{transcript ? (
						<TranscriptBody text={transcript} className="text-sm" />
					) : null}
				</div>
			) : null}
		</section>
	);
}
