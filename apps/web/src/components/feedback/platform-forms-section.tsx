import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useFeedbackWords } from "@teacher-os/ui/components/feedback/feedback-client";
import {
	FeedbackStatusBadge,
	feedbackErrorMessage,
} from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { platformFormsQueryOptions } from "@/lib/repos/center-feedback";
import { CopyPlatformFormButton } from "./copy-platform-form-button";

/** Biểu mẫu nền tảng soạn sẵn; không có biểu mẫu nào thì không hiện gì. */
export function PlatformFormsSection() {
	const words = useFeedbackWords();
	const query = useQuery(platformFormsQueryOptions());
	if (query.isPending || query.data?.items.length === 0) return null;

	return (
		<section
			aria-labelledby="platform-forms-title"
			data-testid="platform-forms-section"
			className="mt-8"
		>
			<h2
				id="platform-forms-title"
				className="font-semibold text-lg tracking-tight"
			>
				Biểu mẫu có sẵn của nền tảng
			</h2>
			<p className="mt-1 mb-3 text-muted-foreground text-sm">
				Sao chép về để sửa và gửi cho học viên của bạn. Biểu mẫu gốc không thay
				đổi.
			</p>
			{query.data ? (
				<ul className="divide-y rounded-xl border bg-card shadow-sm">
					{query.data.items.map((form) => (
						<li
							key={form.id}
							className="flex flex-wrap items-center justify-between gap-3 p-4"
						>
							<div className="min-w-0 flex-1 basis-60">
								<p className="flex flex-wrap items-center gap-2 font-medium">
									<span className="min-w-0 break-words [overflow-wrap:anywhere]">
										{form.title}
									</span>
									<FeedbackStatusBadge status={form.status} />
								</p>
								{form.description && (
									<p className="mt-0.5 line-clamp-2 text-muted-foreground text-sm">
										{form.description}
									</p>
								)}
								<p className="mt-0.5 text-muted-foreground text-xs">
									{form.questionCount} câu hỏi
									{form.dispatchCount > 0 &&
										` · học viên của bạn đã trả lời ${form.submittedCount}/${form.dispatchCount} lượt`}
								</p>
							</div>
							<div className="flex flex-wrap gap-2">
								{form.dispatchCount > 0 && (
									<Link
										to="/feedback/platform-forms/$formId"
										params={{ formId: form.id }}
										className={buttonVariants({
											variant: "outline",
											size: "sm",
										})}
										aria-label={`Xem kết quả cũ của ${form.title}`}
									>
										Xem kết quả cũ
									</Link>
								)}
								<CopyPlatformFormButton form={form} />
							</div>
						</li>
					))}
				</ul>
			) : (
				<div
					role="alert"
					className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 text-sm"
				>
					<p className="min-w-0 flex-1 basis-60">
						{feedbackErrorMessage(
							query.error,
							"Chưa tải được biểu mẫu của nền tảng.",
							words,
						)}
					</p>
					<Button
						variant="outline"
						size="sm"
						disabled={query.isFetching}
						onClick={() => void query.refetch()}
					>
						Thử lại
					</Button>
				</div>
			)}
		</section>
	);
}
