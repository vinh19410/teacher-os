import { QuizPaper } from "@teacher-os/ui/components/quiz/quiz-paper";
import { useQuizTakeModel } from "@teacher-os/ui/lib/quiz-take-model";
import { useState } from "react";
import type { AssignmentPrompt } from "@/lib/mock-data";
import { assignmentPromptAudioUrl } from "@/lib/repos/assignment-audio";
import { previewFromPrompt, type StudentPreview } from "@/lib/student-preview";
import { usePreviewAudio } from "@/lib/use-preview-audio";

/**
 * Phần đề và ô trả lời của học viên, đặt trong panel hẹp của ngân hàng và hộp
 * giao bài. Dùng chung `QuizPaper` với màn làm bài; header và thanh số câu chỉ
 * có ở bản xem trước toàn màn hình.
 */
export function PromptStudentPaper({
	prompt,
	classType,
	showDraftNote = false,
}: {
	prompt: AssignmentPrompt;
	/** Loại lớp sắp nhận bài, nếu đã biết. */
	classType?: string | null;
	showDraftNote?: boolean;
}) {
	const preview = previewFromPrompt(prompt, classType);
	return (
		<div className="flex flex-col gap-4">
			<PaperSession
				key={preview.key}
				preview={preview}
				audioSrc={
					preview.detail.hasAudio ? assignmentPromptAudioUrl(prompt.id) : null
				}
			/>
			{showDraftNote && (
				<p className="text-muted-foreground text-xs">
					Bản nháp chỉ bạn nhìn thấy. Học viên chưa nhận được đề này.
				</p>
			)}
		</div>
	);
}

function PaperSession({
	preview: { detail },
	audioSrc,
}: {
	preview: StudentPreview;
	audioSrc: string | null;
}) {
	const [answers, setAnswers] = useState<Record<number, string>>({});
	const [essay, setEssay] = useState("");
	const audio = usePreviewAudio(audioSrc);
	const { parts } = useQuizTakeModel({ detail, answers, essay });
	return (
		<QuizPaper
			detail={detail}
			parts={parts}
			answers={answers}
			onAnswer={(q, value) =>
				setAnswers((previous) => ({ ...previous, [q]: value }))
			}
			currentQuestion={null}
			shuffleSeed="preview:0"
			audioSrc={audio.src}
			audioError={audio.error}
			onAudioError={audio.onError}
			onAudioRetry={audio.onRetry}
			writingSection={detail.writing ?? null}
			essay={essay}
			onEssayChange={setEssay}
		/>
	);
}
