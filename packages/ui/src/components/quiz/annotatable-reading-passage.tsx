import { AnnotatableTextSurface } from "@teacher-os/ui/components/quiz/annotatable-text-surface";
import type {
	ReadingAnnotationConfig,
	ReadingAnnotationMode,
} from "@teacher-os/ui/components/quiz/study-annotation-context";
import type {
	ActiveEvidenceFocus,
	EvidenceHighlightTarget,
} from "@teacher-os/ui/lib/evidence-highlights";
import type { ReactNode } from "react";

export type { ReadingAnnotationConfig, ReadingAnnotationMode };

/**
 * Wrapper tương thích ngược cho bài đọc Reading (`surfaceId="passage"`, `variant="full"`).
 * Toàn bộ logic lõi nằm ở `AnnotatableTextSurface` để dùng chung cho câu hỏi,
 * đoạn dẫn, và bài Listening (LMS-FB-26 / LMS-FB-24).
 */
export function AnnotatableReadingPassage({
	passage,
	annotations,
	beforeContent,
	evidenceHighlights = [],
	activeEvidence = null,
	onSelectEvidenceQuestion,
}: {
	passage: string;
	annotations: ReadingAnnotationConfig;
	beforeContent?: ReactNode;
	evidenceHighlights?: readonly EvidenceHighlightTarget[];
	activeEvidence?: ActiveEvidenceFocus | null;
	onSelectEvidenceQuestion?: (questionIndex: number) => void;
}) {
	return (
		<AnnotatableTextSurface
			surfaceId="passage"
			variant="full"
			text={passage}
			annotations={annotations}
			beforeContent={beforeContent}
			evidenceHighlights={evidenceHighlights}
			activeEvidence={activeEvidence}
			onSelectEvidenceQuestion={onSelectEvidenceQuestion}
			evidenceSource="passage"
			showEvidenceBadges
		/>
	);
}
