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

/** Video lớn vẫn phải nằm gọn trong màn hình, nên bề rộng có trần theo chiều cao. */
const SIZES = {
	normal: "max-w-xl [@media(min-height:600px)]:@max-[760px]/workspace:sticky",
	// Lớn mà bám theo khi cuộn thì che mất thẻ luyện; điện thoại thì cỡ nào cũng vậy.
	large:
		"max-w-[max(36rem,calc(60dvh*16/9))] [@media(min-height:600px)]:@max-[600px]/workspace:sticky",
	watch:
		"max-w-[max(36rem,calc((100dvh-19rem)*16/9))] [@media(min-height:600px)]:@max-[760px]/workspace:sticky",
} as const;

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
	size,
	watching,
}: {
	segment: ShadowingSegment;
	youtubeId: string;
	title: string;
	/** Nguồn sẽ dùng nếu bỏ qua video; `undefined` khi không còn nguồn nào. */
	fallback: ShadowingSource | undefined;
	hidden: boolean;
	size: "normal" | "large" | "watch";
	/** Đang xem liền mạch: chỉ có video, không đổi sang nguồn khác. */
	watching: boolean;
}) {
	const { status, showVideo, videoOff } = segment;
	const fallbackLabel = !watching && fallback ? SOURCE_LABELS[fallback] : null;

	const message = showVideo
		? status.phase === "blocked"
			? `Trình duyệt chưa cho tự phát. Chạm vào video hoặc bấm «${watching ? "Phát video" : "Nghe mẫu"}» lần nữa.`
			: status.slow
				? "Video đang tải chậm."
				: null
		: `${videoOff === "skipped" ? "Đã tắt video." : "Không phát được video."} ${
				watching
					? "Bạn vẫn luyện được ở «Luyện từng câu»."
					: fallbackLabel
						? `Đang dùng ${fallbackLabel} để đọc mẫu.`
						: "Bạn vẫn luyện và nộp bài được."
			}`;

	return (
		<section
			aria-label="Video gốc của bài"
			className={cn(
				showVideo &&
					// Màn hẹp thì danh sách câu nằm xa phía dưới, nên video bám theo khi cuộn.
					cn("top-14 z-20 mx-auto w-full", SIZES[size]),
				hidden && "hidden",
			)}
		>
			{showVideo ? (
				// YouTube đòi khung nhúng cao ít nhất 200px.
				<div className="aspect-video min-h-50 w-full scroll-mt-16 overflow-hidden rounded-xl border border-border bg-muted">
					<iframe
						key={`${youtubeId}-${segment.videoKey}`}
						ref={segment.frameRef}
						title={`Video gốc: ${title}`}
						src={buildYoutubeEmbedUrl(youtubeId, window.location.origin)}
						allow="autoplay; encrypted-media; fullscreen"
						referrerPolicy="strict-origin-when-cross-origin"
						onLoad={segment.onFrameLoad}
						className="size-full"
					/>
				</div>
			) : null}
			<div
				className={cn(
					message &&
						"flex flex-wrap items-center justify-between gap-2 border text-foreground",
					message &&
						(showVideo
							? "mt-2 rounded-lg border-warn/30 bg-warn-soft px-3.5 py-2 text-xs"
							: "rounded-xl border-border bg-card px-4 py-3 text-sm"),
				)}
			>
				{/* Luôn có mặt: trình đọc màn hình chỉ đọc chữ đổi trong vùng có sẵn. */}
				<span role="status">{message}</span>
				{!showVideo ? (
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={segment.retryVideo}
					>
						<RotateCcw className="size-3.5" aria-hidden="true" />
						{videoOff === "skipped" ? "Bật lại video" : "Thử lại video"}
					</Button>
				) : message && fallbackLabel ? (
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
		</section>
	);
}
