import { Button } from "@teacher-os/ui/components/web-kit/button";
import { claimAudioPlayback } from "@teacher-os/ui/lib/audio-playback-coordinator";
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
	onFailedChange,
	onRetry,
}: {
	videoId: string;
	controllerRef: RefObject<YoutubeEmbedController | null>;
	/** Video hỏng thì không còn vị trí nào để lấy mốc. */
	onFailedChange: (failed: boolean) => void;
	onRetry: () => void;
}) {
	const frameRef = useRef<HTMLIFrameElement>(null);
	const [phase, setPhase] = useState<YoutubeEmbedPhase>("idle");

	useEffect(() => {
		const frame = frameRef.current;
		if (!frame) return;
		let releaseAudio: (() => void) | null = null;
		const release = () => {
			releaseAudio?.();
			releaseAudio = null;
		};
		const controller = createYoutubeEmbed({
			frame,
			onPlay: () => {
				release();
				releaseAudio = claimAudioPlayback({ stop: () => controller.stop() });
			},
			onStatus: ({ phase: next }) => {
				setPhase(next);
				onFailedChange(next === "failed");
				if (next !== "waiting" && next !== "playing") release();
			},
		});
		controllerRef.current = controller;
		return () => {
			release();
			controller.destroy();
			controllerRef.current = null;
			onFailedChange(false);
		};
	}, [controllerRef, onFailedChange]);

	return (
		<div className="sticky top-2 z-10 flex w-full max-w-sm flex-col gap-2 rounded-lg border bg-card p-2 shadow-sm">
			<iframe
				ref={frameRef}
				title="Video của bài"
				src={buildYoutubeEmbedUrl(videoId, window.location.origin)}
				allow="autoplay; encrypted-media; fullscreen"
				referrerPolicy="strict-origin-when-cross-origin"
				onLoad={() => controllerRef.current?.connect()}
				className="aspect-video min-h-50 w-full rounded-md bg-muted"
			/>
			{phase === "failed" ? (
				<div className="flex flex-col items-start gap-2">
					<p role="alert" className="text-destructive text-xs">
						Không phát được video này. Video có thể đã bị gỡ hoặc chủ kênh không
						cho nhúng; học viên sẽ nghe audio của bài hoặc giọng máy.
					</p>
					<Button type="button" size="sm" variant="secondary" onClick={onRetry}>
						Thử lại video
					</Button>
				</div>
			) : phase === "blocked" ? (
				<p role="status" className="text-foreground text-xs">
					Trình duyệt chưa cho tự phát. Chạm vào video rồi bấm lại.
				</p>
			) : null}
		</div>
	);
}
