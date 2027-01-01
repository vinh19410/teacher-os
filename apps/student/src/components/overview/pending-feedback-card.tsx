import { FEEDBACK_LIMITS } from "@teacher-os/api/feedback-contracts";
import { Button } from "@teacher-os/ui/components/button";
import { ArrowRight, TriangleAlert } from "lucide-react";
import { formatStudentFeedbackContext } from "@/components/feedback/student-feedback-modal";
import { cn } from "@/lib/cn";
import { requestFeedbackReopen } from "@/lib/feedback-reopen-request";
import {
	listOutstandingFeedback,
	useStudentPendingFeedback,
} from "@/lib/repos/feedback";

/**
 * Thẻ cảnh báo khảo sát bắt buộc chưa hoàn thành. Cố ý không có nút ẩn: thẻ chỉ
 * mất khi học viên đã gửi, hoặc khi trung tâm thu hồi hay đóng khảo sát.
 */
export function PendingFeedbackCard({
	orgId,
	isOrgAligned,
	className,
}: {
	orgId: string;
	isOrgAligned: boolean;
	className?: string;
}) {
	// Popup host ở layout `_auth` là nơi duy nhất gọi API; thẻ chỉ đọc chung cache.
	const { data } = useStudentPendingFeedback({ enabled: false, orgId });
	const outstanding =
		isOrgAligned && data?.orgId === orgId ? listOutstandingFeedback(data) : [];
	const first = outstanding[0];
	if (!first) return null;

	const countLabel =
		outstanding.length >= FEEDBACK_LIMITS.STUDENT_PENDING_LIMIT
			? `${FEEDBACK_LIMITS.STUDENT_PENDING_LIMIT}+`
			: String(outstanding.length);

	return (
		<section
			aria-labelledby="pending-feedback-heading"
			data-testid="pending-feedback-card"
			className={cn(
				"rounded-xl border border-destructive bg-destructive-soft p-5 shadow-sm",
				className,
			)}
		>
			<div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
				<div className="flex min-w-0 items-start gap-3.5">
					<div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-destructive text-white dark:text-background">
						<TriangleAlert aria-hidden="true" className="size-5" />
					</div>
					<div className="min-w-0 space-y-1">
						<h2
							id="pending-feedback-heading"
							className="font-semibold text-base text-foreground tracking-tight"
						>
							Bạn còn <span className="tabular-nums">{countLabel}</span> khảo
							sát chưa hoàn thành
						</h2>
						<p className="break-words font-medium text-foreground text-sm [overflow-wrap:anywhere]">
							{first.form.title}
							<span className="font-normal">
								{" · "}
								{formatStudentFeedbackContext(first, false)}
							</span>
						</p>
						<p className="text-foreground text-sm leading-relaxed">
							Khảo sát này là bắt buộc. Cảnh báo sẽ hiện cho tới khi bạn gửi
							xong.
						</p>
					</div>
				</div>
				<Button
					type="button"
					data-testid="pending-feedback-open-btn"
					onClick={requestFeedbackReopen}
					className="min-h-11 shrink-0 sm:min-h-9"
				>
					<span>Làm khảo sát</span>
					<ArrowRight aria-hidden="true" className="size-4" />
				</Button>
			</div>
		</section>
	);
}
