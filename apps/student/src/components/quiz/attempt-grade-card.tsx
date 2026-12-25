import type { QuizAttemptGrade } from "@teacher-os/api/contracts";
import {
	criteriaForSkill,
	criterionLabelForScale,
	formatBand,
	formatCommunicationScore,
	type GradableSkill,
	gradeScaleOf,
} from "@teacher-os/api/lib/ielts-band";
import { useEffect, useState } from "react";
import { FeedbackAudioPlayer } from "@/components/quiz/feedback-audio-player";
import { formatVietnamSubmittedAt } from "@/lib/attempt-format";
import { cn } from "@/lib/cn";

const APP_MEDIA_QUERY = "(min-width: 921px)";

/**
 * Kết quả chấm Writing/Speaking đọc-chi (#319). Band + nhận xét render qua
 * JSX text node (plain text, không dangerouslySetInnerHTML). Band tổng luôn
 * derive từ scores (ieltsOverallBand) — server đã gửi sẵn, hiển thị lại.
 *
 * `scrollable` (#336) = nhánh Writing chia 2 khung: heading + "Chấm lúc"
 * nằm NGOÀI card để biên trên card thẳng hàng card bài viết (cột trái cùng
 * cấu trúc heading → meta → card). Section giữ max-h + sticky; card bên
 * trong (flex-1 min-h-0) cuộn riêng, overscroll-contain, focusable bằng bàn
 * phím — heading luôn nhìn thấy khi dính sticky. `tabIndex` chỉ bật
 * ≥ 921px (nơi card thực sự cuộn) — dưới breakpoint card không cuộn, tab
 * stop là nhiễu. node env không có window → mặc định desktop để test markup
 * tĩnh; jsdom CÓ matchMedia (luôn matches=false) → rơi nhánh mobile.
 */
export function AttemptGradeCard({
	grade,
	skill,
	part,
	attemptId,
	onAudioPlayStart,
	scrollable = false,
	className,
}: {
	grade: QuizAttemptGrade;
	skill: GradableSkill;
	part: string;
	attemptId?: string;
	onAudioPlayStart?: () => void;
	/** #336: nhánh Writing chia khung — heading ngoài card + vùng cuộn. */
	scrollable?: boolean;
	className?: string;
}) {
	const [isWide, setIsWide] = useState(
		() =>
			typeof window === "undefined" ||
			typeof window.matchMedia !== "function" ||
			window.matchMedia(APP_MEDIA_QUERY).matches,
	);

	useEffect(() => {
		// Không cuộn thì không cần nghe resize (nhánh Speaking).
		if (!scrollable || typeof window.matchMedia !== "function") return;
		const mq = window.matchMedia(APP_MEDIA_QUERY);
		const onChange = (e: MediaQueryListEvent) => setIsWide(e.matches);
		mq.addEventListener("change", onChange);
		return () => mq.removeEventListener("change", onChange);
	}, [scrollable]);

	const scale = gradeScaleOf(grade);
	const isComm = scale === "communication_100";

	// Nhãn "Band tổng" / "Điểm tổng" mono uppercase + số extrabold cam.
	const bandBlock = (bandSizeClass: string) => (
		<div className="mt-2">
			{isComm && (
				<p className="mb-2 inline-flex items-center rounded-md border border-border bg-muted/60 px-2 py-0.5 font-medium text-[11px] text-foreground">
					Giao tiếp · Thang điểm 100
				</p>
			)}
			<p>
				<span className="font-mono text-[11px] text-muted-foreground uppercase tracking-[0.2em]">
					{isComm ? "Điểm tổng" : "Band tổng"}
				</span>
				<span
					className={cn(
						"mt-1 block font-extrabold text-primary leading-none tracking-[-0.03em]",
						bandSizeClass,
					)}
					data-testid="grade-band"
				>
					{isComm
						? formatCommunicationScore(grade.band)
						: formatBand(grade.band)}
				</span>
			</p>
		</div>
	);
	// Tiêu chí dạng hàng `border-t` theo design `Results` — nhãn trái, điểm mono phải.
	const criteriaBlock = (
		<dl className="mt-3">
			{criteriaForSkill(skill).map((key) =>
				grade.scores[key] !== undefined ? (
					<div
						key={key}
						className="flex items-baseline justify-between gap-4 border-border border-t py-2 text-sm"
					>
						<dt className="text-muted-foreground">
							{criterionLabelForScale(skill, key, part, scale)}
						</dt>
						<dd className="font-medium font-mono text-foreground">
							{isComm
								? formatCommunicationScore(grade.scores[key])
								: formatBand(grade.scores[key])}
						</dd>
					</div>
				) : null,
			)}
		</dl>
	);
	const audio = attemptId ? (grade.feedbackAudio ?? null) : null;
	const hasAudio = audio !== null;
	const hasText = grade.feedback.trim() !== "";
	const feedbackBlock =
		hasAudio || hasText ? (
			<>
				<h3 className="mt-4 font-medium text-foreground text-sm">Nhận xét</h3>
				<div className="mt-2 flex flex-col gap-3">
					{hasAudio && attemptId && (
						<FeedbackAudioPlayer
							key={audio.uploadedAt}
							attemptId={attemptId}
							audio={audio}
							compact={scrollable}
							onPlayStart={onAudioPlayStart}
						/>
					)}
					{hasText && (
						<div className="flex flex-col gap-1">
							{hasAudio && (
								<span
									data-testid="student-text-feedback-label"
									className="font-medium text-muted-foreground text-xs"
								>
									Nhận xét văn bản
								</span>
							)}
							<p
								className="whitespace-pre-wrap break-words text-[15px] italic leading-[1.7]"
								data-testid="grade-feedback"
							>
								{grade.feedback}
							</p>
						</div>
					)}
				</div>
			</>
		) : null;

	if (scrollable) {
		return (
			<section
				aria-labelledby="grade-heading"
				className={cn(
					"app:flex app:max-h-[calc(100svh-6rem)] app:flex-col",
					className,
				)}
				data-testid="attempt-grade"
			>
				<h2
					id="grade-heading"
					className="mt-6 mb-1 app:shrink-0 font-extrabold text-foreground tracking-[-0.02em]"
				>
					Kết quả chấm của giáo viên
				</h2>
				<p className="app:shrink-0 font-mono text-muted-foreground text-xs">
					Chấm lúc {formatVietnamSubmittedAt(grade.gradedAt)}
				</p>
				<div
					className="mt-2 app:min-h-0 min-w-0 app:flex-1 scroll-pb-4 app:overflow-y-auto app:overscroll-contain rounded-xl border bg-card p-5 pb-6 shadow-sm focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
					data-testid="attempt-grade-body"
					tabIndex={isWide ? 0 : undefined}
				>
					{bandBlock("text-7xl")}
					{criteriaBlock}
					{feedbackBlock}
				</div>
			</section>
		);
	}

	return (
		<section
			aria-labelledby="grade-heading"
			className={cn(
				"mt-6 rounded-lg rounded-xl border bg-card p-5 shadow-sm",
				className,
			)}
			data-testid="attempt-grade"
		>
			<h2
				id="grade-heading"
				className="font-extrabold text-foreground tracking-[-0.02em]"
			>
				Kết quả chấm của giáo viên
			</h2>
			{bandBlock("text-5xl")}
			{criteriaBlock}
			{feedbackBlock}
			<p className="mt-3 font-mono text-muted-foreground text-xs">
				Chấm lúc {formatVietnamSubmittedAt(grade.gradedAt)}
			</p>
		</section>
	);
}
