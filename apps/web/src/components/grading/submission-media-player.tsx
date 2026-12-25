import type { QuizAttemptMedia } from "@teacher-os/api/contracts";
import { pauseOtherMediaElements } from "@teacher-os/api/lib/feedback-audio";
import { isVideoMediaType } from "@teacher-os/api/lib/quiz-media";
import { Loader2Icon, PlayIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { isHttpError } from "@/lib/kernel-load-state";
import { reauth } from "@/lib/reauth";
import { fetchSubmissionMediaObjectUrl } from "@/lib/repos/grading";

/**
 * Phát lại file bài nói học viên cho giáo viên chấm (#319, multi-upload).
 * Nút tải blob qua `/api/grading/:attemptId/media` (hoặc `.../media/:mediaId`)
 * khi bấm. Khi truyền `cachedUrl` + `onUrlLoaded`, lớp cha (`SubmissionView`)
 * giữ cache theo `mediaId` để chuyển tab qua lại không phải fetch lại mạng và
 * thu hồi đồng bộ khi đổi `attemptId`/unmount.
 */
export function SubmissionMediaPlayer({
	media,
	attemptId,
	mediaId,
	cachedUrl,
	onUrlLoaded,
	playButtonAriaLabel,
}: {
	media: QuizAttemptMedia;
	attemptId: string;
	mediaId?: string;
	cachedUrl?: string | null;
	onUrlLoaded?: (url: string) => void;
	playButtonAriaLabel?: string;
}) {
	const [fetchedUrl, setFetchedUrl] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const [loadError, setLoadError] = useState(false);
	const [playbackError, setPlaybackError] = useState(false);
	const isVideo = isVideoMediaType(media.type);

	const managedByParent = cachedUrl !== undefined;
	const onUrlLoadedRef = useRef(onUrlLoaded);
	onUrlLoadedRef.current = onUrlLoaded;

	// Tải dở khi unmount (rời trang chấm hoặc chuyển tab): hủy request để
	// blob tới sau unmount không bị bỏ sót.
	const loadController = useRef<AbortController | null>(null);
	useEffect(() => {
		return () => loadController.current?.abort();
	}, []);

	useEffect(() => {
		return () => {
			if (fetchedUrl && !managedByParent) {
				URL.revokeObjectURL(fetchedUrl);
			}
		};
	}, [fetchedUrl, managedByParent]);

	const activeUrl = cachedUrl ?? fetchedUrl;

	const load = async () => {
		const controller = new AbortController();
		loadController.current = controller;
		setLoading(true);
		setLoadError(false);
		try {
			const objectUrl = await fetchSubmissionMediaObjectUrl(
				attemptId,
				mediaId
					? { mediaId, signal: controller.signal }
					: { signal: controller.signal },
			);
			if (controller.signal.aborted) {
				URL.revokeObjectURL(objectUrl);
				return;
			}
			if (managedByParent && onUrlLoadedRef.current) {
				onUrlLoadedRef.current(objectUrl);
			} else {
				setFetchedUrl(objectUrl);
				onUrlLoadedRef.current?.(objectUrl);
			}
		} catch (error) {
			if (controller.signal.aborted) return;
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			setLoadError(true);
		} finally {
			if (!controller.signal.aborted) setLoading(false);
		}
	};

	if (activeUrl === null) {
		return (
			<div className="flex flex-wrap items-center gap-3">
				<Button
					type="button"
					variant="secondary"
					aria-label={playButtonAriaLabel}
					onClick={() => void load()}
					disabled={loading}
				>
					{loading ? (
						<Loader2Icon
							aria-hidden
							className="animate-spin motion-reduce:animate-none"
						/>
					) : (
						<PlayIcon aria-hidden />
					)}
					{isVideo ? "Xem bài nói" : "Nghe bài nói"}
				</Button>
				{loadError && (
					<p role="alert" className="text-destructive text-sm">
						Không tải được file. Thử lại.
					</p>
				)}
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-2">
			{isVideo ? (
				// biome-ignore lint/a11y/useMediaCaption: bài nói học viên tự quay, không có phụ đề.
				<video
					src={activeUrl}
					controls
					playsInline
					preload="metadata"
					aria-label={
						playButtonAriaLabel
							? `Bài nói của học viên — ${media.name}`
							: "Bài nói của học viên"
					}
					onPlay={(e) => pauseOtherMediaElements(e.currentTarget)}
					onError={() => setPlaybackError(true)}
					className="max-h-80 w-full rounded-md border border-border bg-muted/50"
				/>
			) : (
				// biome-ignore lint/a11y/useMediaCaption: bài nói học viên tự ghi âm, không có phụ đề.
				<audio
					src={activeUrl}
					controls
					preload="metadata"
					aria-label={
						playButtonAriaLabel
							? `Bài nói của học viên — ${media.name}`
							: "Bài nói của học viên"
					}
					onPlay={(e) => pauseOtherMediaElements(e.currentTarget)}
					onError={() => setPlaybackError(true)}
					className="w-full"
				/>
			)}
			{playbackError && (
				<p role="alert" className="text-muted-foreground text-sm">
					Trình duyệt không phát được định dạng này.{" "}
					<a
						href={activeUrl}
						download={media.name}
						className="rounded-xs text-primary underline-offset-4 hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
					>
						Tải file về
					</a>
				</p>
			)}
		</div>
	);
}
