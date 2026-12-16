import type { GradingFeedbackAudio } from "@teacher-os/api/contracts";
import {
	feedbackAudioDownloadFilename,
	formatAudioDuration,
	pauseOtherMediaElements,
} from "@teacher-os/api/lib/feedback-audio";
import { Button } from "@teacher-os/ui/components/button";
import { AlertCircle, Loader2, Play, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { isHttpError, reauth } from "@/lib/query-client";
import { fetchStudentFeedbackAudioObjectUrl } from "@/lib/repos/quiz";

export type FeedbackAudioPlayerState =
	| "idle"
	| "loading"
	| "ready"
	| "load_error"
	| "playback_error";

function safeRevoke(url: string | null | undefined): void {
	if (!url || typeof URL.revokeObjectURL !== "function") return;
	try {
		URL.revokeObjectURL(url);
	} catch {
		// Bỏ qua trong môi trường test.
	}
}

/**
 * Trình phát nhận xét ghi âm của giáo viên trên cổng học viên (`ux-spec.md` Mục 3.2 & 5.6).
 * Tải on-demand qua 1 lần chạm, hỗ trợ 5 trạng thái (`idle`, `loading`, `ready`,
 * `load_error`, `playback_error`), chống phát chồng và tự dọn `ObjectURL`.
 */
export function FeedbackAudioPlayer({
	attemptId,
	audio,
	compact = false,
	onPlayStart,
	fetchAudioUrl = fetchStudentFeedbackAudioObjectUrl,
}: {
	attemptId: string;
	audio: GradingFeedbackAudio;
	compact?: boolean;
	onPlayStart?: () => void;
	fetchAudioUrl?: (attemptId: string, signal?: AbortSignal) => Promise<string>;
}) {
	const [fetchedUrl, setFetchedUrl] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const [loadError, setLoadError] = useState(false);
	const [playbackError, setPlaybackError] = useState(false);
	const [liveStatus, setLiveStatus] = useState("");

	const loadAbortRef = useRef<AbortController | null>(null);
	const fetchedUrlRef = useRef<string | null>(null);
	fetchedUrlRef.current = fetchedUrl;
	const audioRef = useRef<HTMLAudioElement | null>(null);
	const shouldAutoPlayRef = useRef(false);
	const onPlayStartRef = useRef(onPlayStart);
	onPlayStartRef.current = onPlayStart;

	const playerState: FeedbackAudioPlayerState = playbackError
		? "playback_error"
		: fetchedUrl
			? "ready"
			: loadError
				? "load_error"
				: loading
					? "loading"
					: "idle";

	useEffect(() => {
		return () => {
			loadAbortRef.current?.abort();
			loadAbortRef.current = null;
			safeRevoke(fetchedUrlRef.current);
			fetchedUrlRef.current = null;
		};
	}, []);

	const identityKey = `${attemptId}:${audio.uploadedAt}`;
	const prevIdentityRef = useRef(identityKey);
	useEffect(() => {
		if (prevIdentityRef.current === identityKey) return;
		prevIdentityRef.current = identityKey;
		loadAbortRef.current?.abort();
		loadAbortRef.current = null;
		setFetchedUrl((prev) => {
			safeRevoke(prev);
			return null;
		});
		setLoading(false);
		setLoadError(false);
		setPlaybackError(false);
		setLiveStatus("");
	}, [identityKey]);

	const handleLoad = useCallback(async () => {
		if (loading) return;
		loadAbortRef.current?.abort();
		const controller = new AbortController();
		loadAbortRef.current = controller;
		setLoading(true);
		setLoadError(false);
		setPlaybackError(false);
		setLiveStatus("Đang tải bản ghi âm nhận xét…");

		try {
			const url = await fetchAudioUrl(attemptId, controller.signal);
			if (controller.signal.aborted) {
				safeRevoke(url);
				return;
			}
			shouldAutoPlayRef.current = true;
			setFetchedUrl((prev) => {
				if (prev && prev !== url) safeRevoke(prev);
				return url;
			});
			setLiveStatus("Đã sẵn sàng phát nhận xét ghi âm.");
		} catch (err) {
			if (controller.signal.aborted) return;
			if (isHttpError(err) && err.status === 401) {
				reauth();
				return;
			}
			setLoadError(true);
			setLiveStatus("Không tải được bản ghi âm nhận xét.");
		} finally {
			if (!controller.signal.aborted) {
				setLoading(false);
			}
		}
	}, [attemptId, fetchAudioUrl, loading]);

	useEffect(() => {
		if (!fetchedUrl || !shouldAutoPlayRef.current) return;
		shouldAutoPlayRef.current = false;
		const el = audioRef.current;
		if (!el) return;
		el.focus?.();
		pauseOtherMediaElements(el);
		onPlayStartRef.current?.();
		try {
			const res = el.play?.();
			if (res && typeof res.catch === "function") {
				void res.catch(() => {
					// iOS Safari có thể chặn play sau async fetch — trình phát native sẵn sàng cho người dùng chạm lại.
				});
			}
		} catch {
			// Bỏ qua trong JSDOM hoặc khi trình duyệt chặn autoplay.
		}
	}, [fetchedUrl]);

	const durationStr =
		audio.durationSec !== null ? formatAudioDuration(audio.durationSec) : null;
	const downloadFilename = feedbackAudioDownloadFilename(audio.type);

	return (
		<div
			data-testid="student-audio-feedback-player"
			data-state={playerState}
			className={cn(
				"@container rounded-lg border border-border bg-muted/30",
				compact ? "p-2.5" : "p-3",
			)}
		>
			<p className="sr-only" aria-live="polite">
				{liveStatus}
			</p>

			{playerState === "idle" || playerState === "loading" ? (
				<div className="flex @[340px]:flex-row flex-col @[340px]:items-center @[340px]:justify-between gap-2.5">
					<div className="flex min-w-0 items-center gap-2.5">
						<span
							aria-hidden="true"
							className={cn(
								"flex shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary",
								compact ? "size-8" : "size-9",
							)}
						>
							<Volume2 aria-hidden="true" className="size-4" />
						</span>
						<div className="min-w-0">
							<p className="font-medium text-foreground text-sm">
								Nhận xét ghi âm
							</p>
							<p
								data-testid="student-audio-feedback-duration"
								className="font-mono text-muted-foreground text-xs tabular-nums"
							>
								{durationStr ? `Thời lượng ${durationStr}` : "Chạm để nghe"}
							</p>
						</div>
					</div>
					<Button
						type="button"
						variant="default"
						size="sm"
						data-testid="student-audio-feedback-play-btn"
						className="min-h-11 @[340px]:w-auto w-full sm:min-h-9"
						disabled={loading}
						onClick={() => void handleLoad()}
					>
						{loading ? (
							<Loader2
								aria-hidden="true"
								className="size-3.5 motion-safe:animate-spin motion-reduce:animate-none"
							/>
						) : (
							<Play aria-hidden="true" className="size-3.5 fill-current" />
						)}
						{loading ? "Đang tải bản ghi…" : "Nghe nhận xét"}
					</Button>
				</div>
			) : playerState === "load_error" ? (
				<div
					role="alert"
					className="flex flex-col gap-2.5 rounded-md border border-destructive/40 bg-destructive-soft p-3 text-foreground text-sm"
				>
					<div className="flex items-start gap-2">
						<AlertCircle
							aria-hidden="true"
							className="mt-0.5 size-4 shrink-0 text-destructive"
						/>
						<p className="leading-relaxed">
							Không tải được bản ghi âm nhận xét. Vui lòng thử lại.
						</p>
					</div>
					<Button
						type="button"
						variant="outline"
						size="sm"
						data-testid="student-audio-feedback-retry-btn"
						className="min-h-11 w-fit border-input bg-background sm:min-h-9"
						onClick={() => void handleLoad()}
					>
						Thử tải lại
					</Button>
				</div>
			) : (
				<div className="flex flex-col gap-2">
					<div className="flex items-center justify-between gap-2">
						<div className="flex min-w-0 items-center gap-1.5">
							<Volume2
								aria-hidden="true"
								className="size-3.5 shrink-0 text-primary"
							/>
							<span className="font-medium text-foreground text-xs">
								Nhận xét ghi âm
							</span>
						</div>
						{durationStr && (
							<span
								data-testid="student-audio-feedback-duration"
								className="shrink-0 font-mono text-muted-foreground text-xs tabular-nums"
							>
								{durationStr}
							</span>
						)}
					</div>
					{/* biome-ignore lint/a11y/useMediaCaption: bản ghi âm nhận xét của giáo viên không có phụ đề. */}
					<audio
						ref={audioRef}
						src={fetchedUrl ?? undefined}
						controls
						preload="metadata"
						aria-label="Nhận xét ghi âm của giáo viên"
						data-testid="student-audio-feedback-audio"
						className="h-11 w-full min-w-0 sm:h-10"
						onPlay={(e) => {
							pauseOtherMediaElements(e.currentTarget);
							onPlayStartRef.current?.();
						}}
						onError={() => setPlaybackError(true)}
					/>
					{playbackError && fetchedUrl && (
						<p
							role="alert"
							className="rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-xs"
						>
							Trình duyệt không phát được định dạng này.{" "}
							<a
								data-testid="student-audio-feedback-download-link"
								href={fetchedUrl}
								download={downloadFilename}
								className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4 sm:min-h-0"
							>
								Tải bản ghi về
							</a>
						</p>
					)}
				</div>
			)}
		</div>
	);
}
