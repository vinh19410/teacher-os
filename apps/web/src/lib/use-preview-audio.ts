import type { QuizTakeAudio } from "@teacher-os/ui/components/quiz/quiz-take-layout";
import { useState } from "react";

/**
 * File nghe của bản xem trước, phát thẳng từ URL. Khi file hỏng, trình phát đổi
 * sang dòng báo lỗi kèm «Thử lại» như màn học viên; thử lại gắn trình phát mới
 * nên trình duyệt tải lại file.
 */
export function usePreviewAudio(src: string | null): QuizTakeAudio {
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	return {
		src,
		loading: false,
		error: src !== null && failedSrc === src,
		onError: () => setFailedSrc(src),
		onRetry: () => setFailedSrc(null),
	};
}
