import { Button } from "@teacher-os/ui/components/button";
import { useEffect, useId, useRef } from "react";

/**
 * Overlay focus-trapped tối giản — @teacher-os/ui chưa có dialog primitive
 * và kế hoạch cấm thêm dependency. Escape = cancel, Tab xoay trong card.
 */
export function QuizDialog({
	open,
	title,
	description,
	helperText,
	confirmLabel,
	cancelLabel,
	onConfirm,
	onCancel,
	onDismiss,
	confirmDisabled,
	tone = "default",
}: {
	open: boolean;
	title: string;
	description: string;
	helperText?: string;
	confirmLabel: string;
	cancelLabel: string;
	onConfirm: () => void;
	onCancel: () => void;
	/** Callback khi nhấn Escape (mặc định dùng `onCancel`). */
	onDismiss?: () => void;
	confirmDisabled?: boolean;
	tone?: "default" | "danger";
}) {
	const titleId = useId();
	const descriptionId = useId();
	const helperId = useId();
	const cardRef = useRef<HTMLDivElement>(null);
	const onDismissRef = useRef(onDismiss ?? onCancel);
	onDismissRef.current = onDismiss ?? onCancel;

	useEffect(() => {
		if (!open) return;
		const prev =
			document.activeElement instanceof HTMLElement
				? document.activeElement
				: null;
		const cardEl = cardRef.current;
		cardEl?.focus();

		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				onDismissRef.current();
				return;
			}
			if (event.key !== "Tab" || cardRef.current === null) return;
			const focusables = Array.from(
				cardRef.current.querySelectorAll<HTMLElement>(
					"button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
				),
			).filter(
				(el) =>
					!el.hasAttribute("disabled") &&
					el.getAttribute("aria-disabled") !== "true",
			);
			if (focusables.length === 0) return;
			const first = focusables[0];
			const last = focusables[focusables.length - 1];
			const active = document.activeElement;
			const outsideCard = active === null || !cardRef.current.contains(active);
			if (
				event.shiftKey &&
				(active === cardRef.current || active === first || outsideCard)
			) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && (active === last || outsideCard)) {
				event.preventDefault();
				first.focus();
			}
		};

		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
			const active = document.activeElement;
			const focusInsideOrLost =
				active === null ||
				active === document.body ||
				Boolean(cardEl?.contains(active));
			if (
				focusInsideOrLost &&
				prev !== null &&
				prev !== document.body &&
				prev.isConnected &&
				!prev.hasAttribute("disabled") &&
				prev.getAttribute("aria-disabled") !== "true"
			) {
				prev.focus();
			}
		};
	}, [open]);

	if (!open) return null;

	return (
		<div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4">
			<div
				ref={cardRef}
				role="alertdialog"
				aria-modal="true"
				aria-labelledby={titleId}
				aria-describedby={
					helperText ? `${descriptionId} ${helperId}` : descriptionId
				}
				tabIndex={-1}
				className="max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-lg border border-border bg-card p-5 text-card-foreground shadow-lg focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
			>
				<h2 id={titleId} className="font-semibold text-foreground">
					{title}
				</h2>
				<p
					id={descriptionId}
					className="mt-2 text-muted-foreground text-sm leading-relaxed"
				>
					{description}
				</p>
				{helperText && (
					<p
						id={helperId}
						data-testid="quiz-dialog-helper"
						className="mt-3 rounded-md border border-border bg-muted/50 px-3 py-2 text-muted-foreground text-xs leading-relaxed"
					>
						{helperText}
					</p>
				)}
				<div className="mt-5 flex flex-wrap justify-end gap-2">
					<Button type="button" variant="ghost" onClick={onCancel}>
						{cancelLabel}
					</Button>
					<Button
						type="button"
						variant={tone === "danger" ? "destructive" : "default"}
						onClick={onConfirm}
						disabled={confirmDisabled}
					>
						{confirmLabel}
					</Button>
				</div>
			</div>
		</div>
	);
}

/** Vòng đời bắt đầu: vào take screen lần đầu, chưa có attempt. */
export function QuizStartDialog({
	open,
	starting,
	onStart,
	onCancel,
}: {
	open: boolean;
	starting: boolean;
	onStart: () => void;
	onCancel: () => void;
}) {
	return (
		<QuizDialog
			open={open}
			title="Bắt đầu làm bài"
			description="Bạn có muốn bắt đầu làm bài ngay bây giờ không?"
			confirmLabel="Bắt đầu"
			cancelLabel="Quay lại"
			onConfirm={onStart}
			onCancel={onCancel}
			confirmDisabled={starting}
		/>
	);
}

/** Vòng đời resume: vào lại khi còn attempt in_progress + có answers. */
export function QuizResumeDialog({
	open,
	onResume,
	onCancel,
}: {
	open: boolean;
	onResume: () => void;
	onCancel: () => void;
}) {
	return (
		<QuizDialog
			open={open}
			title="Tiếp tục bài làm"
			description="Bạn có bài làm chưa hoàn thành. Bạn có muốn tiếp tục không?"
			helperText='Hãy chọn "Tiếp tục" để khôi phục bài làm và mở khóa nút "Nộp bài".'
			confirmLabel="Tiếp tục"
			cancelLabel="Quay lại"
			onConfirm={onResume}
			onCancel={onCancel}
		/>
	);
}

/** Xác nhận rời bài làm khi đang `in_progress` và có nội dung đang làm dở / chưa lưu (LMS-FB-29). */
export function QuizExitGuardDialog({
	open,
	hasUnsavedChanges,
	onContinue,
	onExit,
}: {
	open: boolean;
	hasUnsavedChanges: boolean;
	onContinue: () => void;
	onExit: () => void;
}) {
	return (
		<QuizDialog
			open={open}
			title="Rời khỏi bài làm?"
			description={
				hasUnsavedChanges
					? "Bạn đang làm dở bài tập và có thay đổi chưa lưu. Bạn muốn tiếp tục làm hay lưu tiến độ rồi thoát?"
					: "Bạn đang làm dở bài tập. Tiến độ hiện tại đã được lưu để bạn quay lại tiếp tục sau."
			}
			confirmLabel="Tiếp tục làm"
			cancelLabel={hasUnsavedChanges ? "Lưu & Thoát" : "Thoát"}
			onConfirm={onContinue}
			onCancel={onExit}
			onDismiss={onContinue}
		/>
	);
}

/** Chốt nộp bài: giữ cảnh báo `danger` khi còn thiếu bài và xác nhận `default` khi đủ bài.
 * Đề Writing (#304) và xác nhận nộp đủ (#981) truyền `title`/`description`/`tone`. */
export function QuizSubmitGuardDialog({
	open,
	unansweredCount,
	title,
	description,
	tone = "danger",
	confirmDisabled,
	onConfirm,
	onCancel,
}: {
	open: boolean;
	unansweredCount: number;
	title?: string;
	description?: string;
	tone?: "default" | "danger";
	confirmDisabled?: boolean;
	onConfirm: () => void;
	onCancel: () => void;
}) {
	return (
		<QuizDialog
			open={open}
			title={title ?? "Bạn còn câu hỏi chưa làm"}
			description={
				description ??
				`Bạn còn ${unansweredCount} câu hỏi chưa làm. Bạn có muốn nộp bài không? Sau khi nộp, bạn không thể thay đổi đáp án.`
			}
			confirmLabel="Nộp bài"
			cancelLabel="Quay lại"
			onConfirm={onConfirm}
			onCancel={onCancel}
			confirmDisabled={confirmDisabled}
			tone={tone}
		/>
	);
}
