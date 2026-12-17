import type { QuizAttemptMedia } from "@teacher-os/api/contracts";
import { pauseOtherMediaElements } from "@teacher-os/api/lib/feedback-audio";
import { isVideoMediaType } from "@teacher-os/api/lib/quiz-media";
import { Button } from "@teacher-os/ui/components/button";
import { Loader2Icon, PlayIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isHttpError, reauth } from "@/lib/query-client";
import { fetchQuizMediaObjectUrl } from "@/lib/repos/quiz";

/**
 * Phát lại file bài nói (#305, multi-upload). `localUrl` (file vừa chọn,
 * blob của chính File) → phát ngay, không tốn mạng. Không có → nút
 * "Nghe lại bài nói" tải blob qua API khi học viên bấm (có header org,
 * xem `fetchQuizMediaObjectUrl`). Blob tự tải được revoke khi unmount;
 * caller key component theo 5-tuple
 * `` `${media.id}:${media.uploadedAt}:${media.type}:${media.size}:${media.name}` ``
 * để mỗi file luôn có player riêng biệt.
 */
export function QuizMediaPlayer({
	media,
	attemptId,
	mediaId,
	localUrl = null,
	playButtonAriaLabel,
	onObjectUrlLoaded,
	onObjectUrlRevoked,
}: {
	media: QuizAttemptMedia;
	attemptId: string;
	mediaId?: string;
	localUrl?: string | null;
	playButtonAriaLabel?: string;
	onObjectUrlLoaded?: (url: string) => void;
	onObjectUrlRevoked?: () => void;
}) {
	const [fetchedUrl, setFetchedUrl] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const [loadError, setLoadError] = useState(false);
	const [playbackError, setPlaybackError] = useState(false);
	const isVideo = isVideoMediaType(media.type);

	const onLoadedRef = useRef(onObjectUrlLoaded);
	onLoadedRef.current = onObjectUrlLoaded;
	const onRevokedRef = useRef(onObjectUrlRevoked);
	onRevokedRef.current = onObjectUrlRevoked;

	// Tải dở khi unmount (Xoá đổi key, rời trang trong app): hủy
	// request và không tạo URL mới — blob tới sau unmount sẽ không ai revoke.
	const loadController = useRef<AbortController | null>(null);
	useEffect(() => {
		return () => loadController.current?.abort();
	}, []);

	useEffect(() => {
		return () => {
			if (fetchedUrl) {
				onRevokedRef.current?.();
				URL.revokeObjectURL(fetchedUrl);
			}
		};
	}, [fetchedUrl]);

	const url = localUrl ?? fetchedUrl;

	const load = async () => {
		const controller = new AbortController();
		loadController.current = controller;
		setLoading(true);
		setLoadError(false);
		try {
			const objectUrl = await fetchQuizMediaObjectUrl(
				attemptId,
				mediaId
					? { mediaId, signal: controller.signal }
					: { signal: controller.signal },
			);
			if (controller.signal.aborted) {
				URL.revokeObjectURL(objectUrl);
				return;
			}
			setFetchedUrl(objectUrl);
			onLoadedRef.current?.(objectUrl);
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

	if (url === null) {
		return (
			<div className="flex flex-wrap items-center gap-3">
				<Button
					type="button"
					variant="outline"
					size="sm"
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
					{isVideo ? "Xem lại bài nói" : "Nghe lại bài nói"}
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
					src={url}
					controls
					playsInline
					preload="metadata"
					aria-label={
						playButtonAriaLabel
							? `Bản ghi bài nói — ${media.name}`
							: "Bản ghi bài nói"
					}
					onPlay={(e) => pauseOtherMediaElements(e.currentTarget)}
					onError={() => setPlaybackError(true)}
					className="max-h-80 w-full rounded-md border border-border bg-primary/5"
				/>
			) : (
				// biome-ignore lint/a11y/useMediaCaption: bài nói học viên tự ghi âm, không có phụ đề.
				<audio
					src={url}
					controls
					preload="metadata"
					aria-label={
						playButtonAriaLabel
							? `Bản ghi bài nói — ${media.name}`
							: "Bản ghi bài nói"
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
						href={url}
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
