import {
	criterionLabelForScale,
	formatBand,
	formatCommunicationScore,
	gradeScaleOf,
} from "@teacher-os/api/lib/ielts-band";
import { EssayWithHighlights } from "@teacher-os/ui/components/quiz/essay-with-highlights";
import Loader from "@/components/loader";
import { FeedbackAudioPlayer } from "@/components/quiz/feedback-audio-player";
import { useAttemptSummary } from "@/lib/repos/quiz";

/**
 * Xem lại bài Writing đã chấm (design-v2 `WritingReview`, phase 11 #378):
 * trái là bài viết kèm highlight + ghi chú của giáo viên (`EssayWithHighlights`
 * #332/#336), phải là band tổng + điểm từng tiêu chí (nhãn qua
 * `criterionLabel` — Task Achievement/Response theo part). Dữ liệu từ
 * GET /api/student/attempts/:attemptId (summary đã gồm grade + annotations).
 */
export function WritingReview({ attemptId }: { attemptId: string }) {
	const summaryQuery = useAttemptSummary(attemptId);

	if (summaryQuery.isLoading) {
		return <Loader />;
	}
	if (summaryQuery.isError || !summaryQuery.data) {
		return (
			<div className="mt-4 rounded-lg border border-dashed py-8 text-center text-muted-foreground text-sm">
				Không tải được nhận xét của giáo viên. Vui lòng thử lại.
			</div>
		);
	}

	const summary = summaryQuery.data;
	const grade = summary.grade ?? null;
	const scale = grade ? gradeScaleOf(grade) : "ielts";
	const isComm = scale === "communication_100";
	const annotations = summary.annotations ?? [];
	const audio = grade?.feedbackAudio ?? null;
	const hasAudio = audio !== null;
	const hasText = Boolean(grade && grade.feedback.trim().length > 0);

	return (
		<div
			data-testid="writing-review"
			className="mt-4 grid gap-6 lg:grid-cols-[1.3fr_1fr] lg:items-start"
		>
			<div className="min-w-0 rounded-lg border p-5 text-base leading-8">
				<EssayWithHighlights
					essay={summary.essay ?? ""}
					annotations={annotations}
					inlineNotes
				/>
			</div>
			<div className="min-w-0 self-start rounded-lg border bg-card p-5">
				{isComm && (
					<div className="mb-2 inline-flex items-center rounded-md border border-border bg-muted/60 px-2 py-0.5 font-medium text-[11px] text-foreground">
						Giao tiếp · Thang điểm 100
					</div>
				)}
				<div className="mb-2 text-muted-foreground text-sm">
					{isComm ? "Điểm tổng" : "Band tổng"}
				</div>
				<div className="font-semibold text-5xl tabular-nums leading-none tracking-tight">
					{grade
						? isComm
							? formatCommunicationScore(grade.band)
							: formatBand(grade.band)
						: "—"}
				</div>
				{grade &&
					Object.entries(grade.scores).map(([key, value]) => (
						<div
							key={key}
							className="flex justify-between border-t py-2.5 text-sm first-of-type:mt-4"
						>
							<span>
								{criterionLabelForScale(
									summary.skill === "speaking" ? "speaking" : "writing",
									key,
									summary.part ?? "task2",
									scale,
								)}
							</span>
							<span className="font-medium tabular-nums">
								{isComm ? formatCommunicationScore(value) : value.toFixed(1)}
							</span>
						</div>
					))}
				{grade && hasAudio && audio && (
					<div className="mt-4 flex flex-col gap-3">
						<FeedbackAudioPlayer
							key={audio.uploadedAt}
							attemptId={attemptId}
							audio={audio}
							compact
						/>
						{hasText && (
							<div className="flex flex-col gap-1">
								<span
									data-testid="student-text-feedback-label"
									className="font-medium text-muted-foreground text-xs"
								>
									Nhận xét văn bản
								</span>
								<p
									data-testid="grade-feedback"
									className="whitespace-pre-wrap break-words border-border border-l-2 pl-3 text-muted-foreground text-sm italic"
								>
									“{grade.feedback}”
								</p>
							</div>
						)}
					</div>
				)}
				{grade && !hasAudio && hasText && (
					<p
						data-testid="grade-feedback"
						className="mt-4 whitespace-pre-wrap break-words border-border border-l-2 pl-3 text-muted-foreground text-sm italic"
					>
						“{grade.feedback}”
					</p>
				)}
				{!grade && (
					<p className="mt-4 border-l-2 pl-3 text-muted-foreground text-sm italic">
						Giáo viên chưa chấm bài này.
					</p>
				)}
			</div>
		</div>
	);
}
