import type { FeedbackQuestionView } from "@teacher-os/api/feedback-contracts";
import { useFeedbackWords } from "@teacher-os/ui/components/feedback/feedback-client";
import {
	FeedbackFormFields,
	type PreviewAnswerDraft,
	validatePreviewAnswers,
} from "@teacher-os/ui/components/feedback/feedback-form-fields";
import { useFocusTrap } from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { cn } from "@teacher-os/ui/lib/utils";
import { MessageSquareText, RotateCcw, X } from "lucide-react";
import { useDeferredValue, useId, useRef, useState } from "react";
import { toast } from "sonner";

export interface FeedbackLivePreviewProps {
	title: string;
	description: string;
	allowSkip: boolean;
	questions: FeedbackQuestionView[];
	mode?: "inline" | "modal";
	open?: boolean;
	onCloseModal?: () => void;
}

export function FeedbackLivePreview({
	title,
	description,
	allowSkip,
	questions,
	mode = "inline",
	open = true,
	onCloseModal,
}: FeedbackLivePreviewProps) {
	const words = useFeedbackWords();
	const [viewportMode, setViewportMode] = useState<"desktop" | "mobile">(
		"desktop",
	);
	const [answers, setAnswers] = useState<Record<string, PreviewAnswerDraft>>(
		{},
	);
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [summaryAlert, setSummaryAlert] = useState<string | null>(null);
	const modalRef = useRef<HTMLDivElement>(null);
	const idPrefix = useId();

	const deferredTitle = useDeferredValue(title);
	const deferredDescription = useDeferredValue(description);
	const deferredQuestions = useDeferredValue(questions);

	useFocusTrap(mode === "modal" && open, modalRef, onCloseModal);

	if (mode === "modal" && !open) return null;

	const hasRequired = deferredQuestions.some((q) => q.required);

	const handleReset = () => {
		setAnswers({});
		setErrors({});
		setSummaryAlert(null);
	};

	const handleSimulateSubmit = () => {
		const res = validatePreviewAnswers(deferredQuestions, answers);
		const missingCount = Object.keys(res.errors).length;
		if (missingCount > 0) {
			setErrors(res.errors);
			setSummaryAlert(
				`Vui lòng hoàn thành ${missingCount} câu hỏi bắt buộc còn thiếu.`,
			);
			return;
		}
		setErrors({});
		setSummaryAlert(null);
		toast.info("Đây là chế độ xem trước — phản hồi chưa được gửi thật.");
	};

	const previewCard = (
		<div
			data-testid="feedback-live-preview"
			className="flex flex-col gap-3 rounded-xl border bg-card p-4 text-card-foreground shadow-sm"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
				<span className="font-semibold text-foreground text-sm">
					Xem trước {words.popup} học viên
				</span>
				<div className="flex items-center gap-1.5">
					<fieldset className="m-0 inline-flex rounded-md border-0 bg-muted p-0.5">
						<legend className="sr-only">Kích thước xem trước</legend>
						<button
							type="button"
							data-testid="feedback-preview-mode-desktop"
							aria-pressed={viewportMode === "desktop"}
							onClick={() => setViewportMode("desktop")}
							className={cn(
								"rounded px-2 py-1 font-medium text-xs transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)]",
								viewportMode === "desktop"
									? "bg-background text-foreground shadow-sm"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							Desktop
						</button>
						<button
							type="button"
							data-testid="feedback-preview-mode-mobile"
							aria-pressed={viewportMode === "mobile"}
							onClick={() => setViewportMode("mobile")}
							className={cn(
								"rounded px-2 py-1 font-medium text-xs transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)]",
								viewportMode === "mobile"
									? "bg-background text-foreground shadow-sm"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							Mobile
						</button>
					</fieldset>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						data-testid="feedback-preview-reset-btn"
						onClick={handleReset}
						className="h-7 gap-1 px-2 text-xs"
					>
						<RotateCcw aria-hidden="true" className="size-3.5" />
						Đặt lại
					</Button>
				</div>
			</div>

			<div
				className={cn(
					"mx-auto w-full transition-[max-width] duration-150",
					viewportMode === "mobile" ? "max-w-[345px]" : "max-w-full",
				)}
			>
				<div className="flex max-h-[68svh] flex-col overflow-hidden rounded-xl border bg-card text-card-foreground shadow-lg">
					<div className="shrink-0 border-b px-4 py-3.5">
						<div className="flex items-start justify-between gap-2">
							<div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
								<MessageSquareText aria-hidden="true" className="size-4" />
							</div>
							<span
								aria-hidden="true"
								className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground"
							>
								<X className="size-4" />
							</span>
						</div>
						<div className="mt-2 inline-flex flex-wrap items-center gap-1.5 rounded-md bg-muted/60 px-2.5 py-1 text-muted-foreground text-xs">
							Lớp IELTS Foundation K12 · Sau buổi học thứ 3
						</div>
						<h3
							className={cn(
								"mt-2.5 break-words font-semibold text-base tracking-tight",
								deferredTitle.trim()
									? "text-foreground"
									: "text-muted-foreground",
							)}
						>
							{deferredTitle.trim() || "Tiêu đề khảo sát sẽ hiển thị tại đây"}
						</h3>
						{deferredDescription.trim() && (
							<p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground text-xs leading-relaxed">
								{deferredDescription.trim()}
							</p>
						)}
						{hasRequired && (
							<p className="mt-1.5 text-muted-foreground text-xs">
								<span className="text-destructive">*</span> Câu hỏi bắt buộc
							</p>
						)}
					</div>

					<div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
						{summaryAlert && (
							<div
								role="alert"
								className="rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-xs"
							>
								{summaryAlert}
							</div>
						)}
						<FeedbackFormFields
							questions={deferredQuestions}
							answers={answers}
							errors={errors}
							idPrefix={idPrefix}
							onChange={(questionId, val) => {
								setAnswers((prev) => {
									const next = { ...prev };
									if (val === undefined) delete next[questionId];
									else next[questionId] = val;
									return next;
								});
								setErrors((prev) => {
									if (!prev[questionId]) return prev;
									const next = { ...prev };
									delete next[questionId];
									return next;
								});
								setSummaryAlert(null);
							}}
						/>
					</div>

					<div className="shrink-0 border-t px-4 py-3">
						<div className="flex flex-wrap items-center justify-between gap-2">
							{allowSkip ? (
								<Button
									type="button"
									variant="ghost"
									size="sm"
									className="text-muted-foreground"
								>
									Bỏ qua
								</Button>
							) : (
								<span />
							)}
							<div className="flex flex-wrap items-center gap-2">
								<Button type="button" variant="outline" size="sm">
									Để sau
								</Button>
								<Button type="button" size="sm" onClick={handleSimulateSubmit}>
									Gửi phản hồi
								</Button>
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	);

	if (mode === "modal") {
		return (
			<div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
				<button
					type="button"
					tabIndex={-1}
					aria-label="Đóng xem trước"
					className="fixed inset-0 bg-black/50"
					onClick={onCloseModal}
				/>
				<div
					ref={modalRef}
					role="dialog"
					aria-modal="true"
					aria-label={`Xem trước ${words.popup} học viên`}
					tabIndex={-1}
					className="relative z-10 max-h-[92svh] w-full max-w-lg overflow-y-auto rounded-xl focus-visible:outline-none"
				>
					<div className="flex justify-end pb-2">
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={onCloseModal}
							className="bg-card"
						>
							Đóng xem trước
						</Button>
					</div>
					{previewCard}
				</div>
			</div>
		);
	}

	return previewCard;
}
