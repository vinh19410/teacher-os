import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { fetchVocabImageObjectUrl } from "@/lib/repos/vocab";

type ImageSize = "thumb" | "card" | "feedback";

const SIZE_CLASSES: Record<ImageSize, string> = {
	thumb:
		"size-12 shrink-0 rounded-md border border-border bg-muted/40 object-cover",
	card: "mx-auto max-h-44 w-auto max-w-full rounded-lg border border-border bg-muted/30 object-contain sm:max-h-48",
	feedback:
		"max-h-36 w-auto max-w-full rounded-lg border border-border bg-muted/30 object-contain sm:max-h-44",
};

/**
 * Hiển thị ảnh minh họa từ vựng qua `/api/student/vocab/image/:wordId`
 * (fetch blob + `URL.revokeObjectURL` khi unmount/đổi từ).
 * Hỗ trợ `lazy` với `IntersectionObserver` cho trang danh sách từ dài.
 */
export function VocabWordImage({
	wordId,
	alt,
	hasImage,
	size = "card",
	lazy = false,
	testId,
	className,
}: {
	wordId: string;
	alt: string;
	hasImage: boolean;
	size?: ImageSize;
	lazy?: boolean;
	testId?: string;
	className?: string;
}) {
	const hostRef = useRef<HTMLDivElement | null>(null);
	const [shouldLoad, setShouldLoad] = useState(
		!lazy || typeof IntersectionObserver === "undefined",
	);
	const [objectUrl, setObjectUrl] = useState<string | null>(null);
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		if (!hasImage) {
			setShouldLoad(false);
			return;
		}
		if (!lazy || typeof IntersectionObserver === "undefined") {
			setShouldLoad(true);
			return;
		}
		const el = hostRef.current;
		if (!el) return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					setShouldLoad(true);
					observer.disconnect();
				}
			},
			{ rootMargin: "120px" },
		);
		observer.observe(el);
		return () => observer.disconnect();
	}, [hasImage, lazy]);

	useEffect(() => {
		setFailed(false);
		if (!hasImage || !shouldLoad) {
			setObjectUrl(null);
			return;
		}
		const controller = new AbortController();
		let createdUrl: string | null = null;
		fetchVocabImageObjectUrl(wordId, controller.signal)
			.then((url) => {
				if (controller.signal.aborted) {
					URL.revokeObjectURL(url);
					return;
				}
				createdUrl = url;
				setObjectUrl(url);
			})
			.catch(() => {
				if (!controller.signal.aborted) {
					setObjectUrl(null);
					setFailed(true);
				}
			});
		return () => {
			controller.abort();
			if (createdUrl) {
				URL.revokeObjectURL(createdUrl);
			}
		};
	}, [hasImage, shouldLoad, wordId]);

	if (!hasImage || failed) {
		return null;
	}

	if (!objectUrl) {
		if (size === "thumb") {
			return (
				<div
					ref={hostRef}
					aria-hidden="true"
					className={cn(
						"size-12 shrink-0 rounded-md border border-border bg-muted/40",
						className,
					)}
				/>
			);
		}
		return <div ref={hostRef} aria-hidden="true" className="hidden" />;
	}

	return (
		<div ref={hostRef} className={size === "thumb" ? "shrink-0" : undefined}>
			<img
				src={objectUrl}
				alt={alt}
				data-testid={testId ?? `vocab-word-image-${wordId}`}
				onError={() => setFailed(true)}
				className={cn(SIZE_CLASSES[size], className)}
			/>
		</div>
	);
}
