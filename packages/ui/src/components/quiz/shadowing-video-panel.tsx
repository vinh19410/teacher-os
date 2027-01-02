import { Button } from "@teacher-os/ui/components/button";
import type { ShadowingSegment } from "@teacher-os/ui/components/quiz/use-shadowing-segment";
import type { ShadowingSource } from "@teacher-os/ui/lib/shadowing-playback";
import { cn } from "@teacher-os/ui/lib/utils";
import { buildYoutubeEmbedUrl } from "@teacher-os/ui/lib/youtube-embed";
import { RotateCcw, Volume2 } from "lucide-react";

const SOURCE_LABELS: Record<ShadowingSource, string> = {
	video: "video gốc",
	audio: "audio của bài",
	speech: "giọng máy",
};

/**
 * Video gốc của bài và dòng báo cạnh nó. Dòng báo không bao giờ đè lên video:
 * người học phải bấm được nút của YouTube.
 */
export function ShadowingVideoPanel({
	segment,
	youtubeId,
	title,
	fallback,
	hidden,
}: {
	segment: ShadowingSegment;
	youtubeId: string;
	title: string;
	/** Nguồn sẽ dùng nếu bỏ qua video; `undefined` khi không còn nguồn nào. */
	fallback: ShadowingSource | undefined;
	hidden: boolean;
}) {
	const { status, showVideo, videoOff } = segment;
	const fallbackLabel = fallback ? SOURCE_LABELS[fallback] : null;

	if (!showVideo) {
		const reason =
			videoOff === "skipped" ? "Đã tắt video." : "Không phát được video.";
		return (
			<div
				role="status"
				className={cn(
					"flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3 text-foreground text-sm",
					hidden && "hidden",
				)}
			>
				<span>
					{reason}{" "}
					{fallbackLabel
						? `Đang dùng ${fallbackLabel} để đọc mẫu.`
						: "Bạn vẫn luyện và nộp bài được."}
				</span>
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={segment.retryVideo}
				>
					<RotateCcw className="size-3.5" aria-hidden="true" />
					{videoOff === "skipped" ? "Bật lại video" : "Thử lại video"}
				</Button>
			</div>
		);
	}

	const hint =
		status.phase === "blocked"
			? "Trình duyệt chưa cho tự phát. Chạm vào video hoặc bấm «Nghe mẫu» lần nữa."
			: status.slow
				? "Video đang tải chậm."
				: null;

	return (
		<section
			aria-label="Video gốc của bài"
			className={cn(
				// Màn hẹp thì danh sách câu nằm xa phía dưới, nên video bám theo khi cuộn.
				"top-14 z-20 mx-auto w-full max-w-xl space-y-2 [@media(min-height:600px)]:@max-[760px]/workspace:sticky",
				hidden && "hidden",
			)}
		>
			<div className="aspect-video w-full scroll-mt-16 overflow-hidden rounded-xl border border-border bg-muted">
				<iframe
					key={segment.videoKey}
					ref={segment.frameRef}
					title={`Video gốc: ${title}`}
					src={buildYoutubeEmbedUrl(youtubeId, window.location.origin)}
					allow="autoplay; encrypted-media; fullscreen"
					referrerPolicy="strict-origin-when-cross-origin"
					onLoad={segment.onFrameLoad}
					className="size-full"
				/>
			</div>
			{hint ? (
				<div
					role="status"
					className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3.5 py-2 text-foreground text-xs"
				>
					<span>{hint}</span>
					{fallbackLabel ? (
						<Button
							type="button"
							variant="outline"
							size="xs"
							onClick={segment.skipVideo}
						>
							<Volume2 className="size-3.5" aria-hidden="true" />
							Dùng {fallbackLabel}
						</Button>
					) : null}
				</div>
			) : null}
		</section>
	);
}
