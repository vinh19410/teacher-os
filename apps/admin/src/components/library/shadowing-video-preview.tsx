import {
	buildYoutubeEmbedUrl,
	createYoutubeEmbed,
	type YoutubeEmbedController,
	type YoutubeEmbedPhase,
} from "@teacher-os/ui/lib/youtube-embed";
import { type RefObject, useEffect, useRef, useState } from "react";

/** Video để admin nghe và lấy mốc. Gắn lại (đổi `key`) khi đổi video. */
export function ShadowingVideoPreview({
	videoId,
	controllerRef,
}: {
	videoId: string;
	controllerRef: RefObject<YoutubeEmbedController | null>;
}) {
	const frameRef = useRef<HTMLIFrameElement>(null);
	const [phase, setPhase] = useState<YoutubeEmbedPhase>("idle");

	useEffect(() => {
		const frame = frameRef.current;
		if (!frame) return;
		const controller = createYoutubeEmbed({
			frame,
			onStatus: (status) => setPhase(status.phase),
		});
		controllerRef.current = controller;
		return () => {
			controller.destroy();
			controllerRef.current = null;
		};
	}, [controllerRef]);

	return (
		<div className="sticky top-2 z-10 flex w-full max-w-sm flex-col gap-2 rounded-lg border bg-card p-2 shadow-sm">
			<iframe
				ref={frameRef}
				title="Video của bài"
				src={buildYoutubeEmbedUrl(videoId, window.location.origin)}
				allow="autoplay; encrypted-media; fullscreen"
				referrerPolicy="strict-origin-when-cross-origin"
				onLoad={() => controllerRef.current?.connect()}
				className="aspect-video w-full rounded-md bg-muted"
			/>
			{phase === "failed" ? (
				<p role="alert" className="text-destructive text-xs">
					Không phát được video này. Video có thể đã bị gỡ hoặc chủ kênh không
					cho nhúng; học viên sẽ nghe audio của bài hoặc giọng máy.
				</p>
			) : phase === "blocked" ? (
				<p role="status" className="text-foreground text-xs">
					Trình duyệt chưa cho tự phát. Chạm vào video rồi bấm lại.
				</p>
			) : null}
		</div>
	);
}
