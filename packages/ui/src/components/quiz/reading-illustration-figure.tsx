import {
	isExternalAssignmentImageUrl,
	isPublicLibraryImagePath,
} from "@teacher-os/api/contracts";
import { resolveAssignmentImageSrc } from "@teacher-os/ui/lib/study-pack-images";
import { cn } from "@teacher-os/ui/lib/utils";
import { useState } from "react";

/**
 * Ảnh minh hoạ bài đọc (tỉ lệ 16:9, gọn tối đa 540px để không crop dẹt trên
 * split-pane desktop và không đẩy văn bản bài đọc xuống quá sâu).
 */
export function ReadingIllustrationFigure({
	imageUrl,
	alt,
	className,
}: {
	imageUrl: string | null | undefined;
	alt?: string;
	className?: string;
}) {
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	const trimmed = imageUrl?.trim() ?? "";
	const resolvedSrc = resolveAssignmentImageSrc(trimmed);

	if (!resolvedSrc || failedSrc === resolvedSrc) {
		return null;
	}

	const isExternalOrR2 =
		isExternalAssignmentImageUrl(trimmed) || isPublicLibraryImagePath(trimmed);

	return (
		<figure
			data-testid="reading-passage-illustration"
			className={cn(
				"mt-3 mb-4 w-full max-w-[540px] select-none overflow-hidden rounded-lg border border-border bg-muted/30",
				className,
			)}
		>
			<img
				src={resolvedSrc}
				alt={alt?.trim() || "Hình minh hoạ bài đọc"}
				width={960}
				height={540}
				loading="eager"
				decoding="async"
				draggable={false}
				referrerPolicy={isExternalOrR2 ? "no-referrer" : undefined}
				onError={() => setFailedSrc(resolvedSrc)}
				className="aspect-[16/9] w-full object-cover dark:brightness-95"
			/>
		</figure>
	);
}
