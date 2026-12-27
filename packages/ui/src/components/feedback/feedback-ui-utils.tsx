import {
	type AdminFeedbackRuleView,
	FEEDBACK_ERROR_CODES,
	type FeedbackDispatchStatus,
	type FeedbackFormStatus,
	type FeedbackQuestionType,
	type FeedbackRuleClassType,
} from "@teacher-os/api/feedback-contracts";
import {
	type FeedbackWords,
	isFeedbackRequestError,
	useFeedbackClient,
} from "@teacher-os/ui/components/feedback/feedback-client";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { cn } from "@teacher-os/ui/lib/utils";
import { X } from "lucide-react";
import {
	type ReactNode,
	type RefObject,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";

/** Khung trang; khu chủ trung tâm đã có lề sẵn trong vỏ ứng dụng. */
export function useFeedbackPageClass(): string {
	const { scope } = useFeedbackClient();
	return cn(
		"mx-auto flex w-full max-w-7xl flex-col gap-5",
		scope === "platform" && "p-4 md:p-6",
	);
}

/** Chữ trên nút gửi tay ngay một biểu mẫu. */
export function useSendNowLabel(): string {
	return useFeedbackClient().scope === "platform" ? "Trigger ngay" : "Gửi ngay";
}

export const FORM_STATUS_LABELS: Record<FeedbackFormStatus, string> = {
	draft: "Nháp",
	active: "Đang hoạt động",
	archived: "Lưu trữ",
};

export const QUESTION_TYPE_LABELS: Record<FeedbackQuestionType, string> = {
	single_choice: "Chọn 1 đáp án",
	multiple_choice: "Chọn nhiều đáp án",
	rating: "Đánh giá 1–5 sao",
	textarea: "Trả lời tự luận",
};

export const CLASS_TYPE_LABELS: Record<FeedbackRuleClassType, string> = {
	ielts: "IELTS",
	communication: "Giao tiếp",
};

export const DISPATCH_STATUS_LABELS: Record<FeedbackDispatchStatus, string> = {
	pending: "Chờ nộp",
	submitted: "Đã nộp",
	dismissed: "Đã bỏ qua",
	cancelled: "Đã thu hồi",
};

export function useMediaQuery(query: string, defaultValue = true): boolean {
	const [matches, setMatches] = useState<boolean>(() => {
		if (
			typeof window === "undefined" ||
			typeof window.matchMedia !== "function"
		) {
			return defaultValue;
		}
		return window.matchMedia(query).matches;
	});

	useEffect(() => {
		if (
			typeof window === "undefined" ||
			typeof window.matchMedia !== "function"
		) {
			return;
		}
		const mql = window.matchMedia(query);
		setMatches(mql.matches);
		const onChange = (event: MediaQueryListEvent) => {
			setMatches(event.matches);
		};
		if (typeof mql.addEventListener === "function") {
			mql.addEventListener("change", onChange);
			return () => mql.removeEventListener("change", onChange);
		}
		mql.addListener(onChange);
		return () => mql.removeListener(onChange);
	}, [query]);

	return matches;
}

export function useIsDesktop(): boolean {
	return useMediaQuery("(min-width: 1024px)", true);
}

const FOCUSABLE_SELECTOR =
	"button:not([disabled]), [href], input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

function isElementVisibleForFocus(el: HTMLElement, root: HTMLElement): boolean {
	if (el === document.activeElement) return true;
	if (el.hidden) return false;
	let cur: HTMLElement | null = el;
	while (cur && cur !== root) {
		if (cur.hidden || cur.hasAttribute("inert")) return false;
		if (
			typeof window !== "undefined" &&
			typeof window.getComputedStyle === "function"
		) {
			const style = window.getComputedStyle(cur);
			if (style.display === "none" || style.visibility === "hidden") {
				return false;
			}
		}
		cur = cur.parentElement;
	}
	return true;
}

export function useFocusTrap(
	open: boolean,
	containerRef: RefObject<HTMLElement | null>,
	onEscape?: () => void,
): void {
	const previousFocusRef = useRef<HTMLElement | null>(null);
	const onEscapeRef = useRef(onEscape);
	onEscapeRef.current = onEscape;

	useEffect(() => {
		if (!open) return;
		previousFocusRef.current =
			document.activeElement instanceof HTMLElement
				? document.activeElement
				: null;

		const container = containerRef.current;
		if (container) {
			container.focus();
		}

		const handleKeyDown = (event: globalThis.KeyboardEvent) => {
			if (event.key === "Escape") {
				onEscapeRef.current?.();
				return;
			}
			const panel = containerRef.current;
			if (event.key !== "Tab" || !panel) return;
			const focusables = Array.from(
				panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
			).filter((el) => isElementVisibleForFocus(el, panel));
			if (focusables.length === 0) {
				event.preventDefault();
				panel.focus();
				return;
			}
			const first = focusables[0];
			const last = focusables[focusables.length - 1];
			if (!first || !last) return;
			const active = document.activeElement;
			if (
				event.shiftKey &&
				(active === first || active === panel || !panel.contains(active))
			) {
				event.preventDefault();
				last.focus();
			} else if (
				!event.shiftKey &&
				(active === last || !panel.contains(active))
			) {
				event.preventDefault();
				first.focus();
			}
		};

		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
			const prev = previousFocusRef.current;
			previousFocusRef.current = null;
			if (prev?.isConnected) {
				prev.focus();
			}
		};
	}, [open, containerRef]);
}

const vnDateTimeFormatter = new Intl.DateTimeFormat("vi-VN", {
	timeZone: "Asia/Ho_Chi_Minh",
	day: "2-digit",
	month: "2-digit",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
});

const vnTimeFormatter = new Intl.DateTimeFormat("vi-VN", {
	timeZone: "Asia/Ho_Chi_Minh",
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
});

export function formatFeedbackDateTime(iso: string | null | undefined): string {
	if (!iso) return "—";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "—";
	const parts = vnDateTimeFormatter.formatToParts(date);
	const get = (type: Intl.DateTimeFormatPartTypes) =>
		parts.find((p) => p.type === type)?.value ?? "";
	return `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")}`;
}

export function formatFeedbackTime(iso: string | null | undefined): string {
	if (!iso) return "";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	return vnTimeFormatter.format(date);
}

export function formatViDecimal(
	value: number | null | undefined,
	digits = 1,
): string {
	if (value === null || value === undefined || Number.isNaN(value)) return "—";
	const fixed =
		Number.isInteger(value) && digits === 1
			? String(value)
			: value.toFixed(digits);
	return fixed.replace(".", ",");
}

export function formatViPercentage(value: number): string {
	if (!Number.isFinite(value)) return "0%";
	const str = Number.isInteger(value)
		? String(value)
		: value.toFixed(1).replace(".", ",");
	return `${str}%`;
}

export function feedbackErrorMessage(
	err: unknown,
	fallback: string,
	words: FeedbackWords,
): string {
	if (isFeedbackRequestError(err)) {
		switch (err.code) {
			case FEEDBACK_ERROR_CODES.FORM_EMPTY_QUESTIONS:
				return `${words.formCapitalized} cần ít nhất 1 câu hỏi hợp lệ trước khi kích hoạt.`;
			case FEEDBACK_ERROR_CODES.FORM_QUESTION_TYPE_LOCKED:
				return "Không thể đổi loại câu hỏi đã có dữ liệu phản hồi. Hãy tạo bản sao nếu muốn đổi cấu trúc.";
			case FEEDBACK_ERROR_CODES.FORM_VERSION_CONFLICT:
				return `${words.formCapitalized} vừa được cập nhật ở phiên khác. Vui lòng tải lại phiên bản mới nhất.`;
			case FEEDBACK_ERROR_CODES.FORM_IN_USE:
				return `${words.formCapitalized} đã có dữ liệu phát hoặc phản hồi nên không thể xóa vĩnh viễn. Vui lòng chuyển sang Lưu trữ.`;
			case FEEDBACK_ERROR_CODES.RULE_DUPLICATE:
				return "Quy tắc này bị trùng với một quy tắc đã tồn tại.";
			case FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH:
				return `Phạm vi lựa chọn không khớp với tổ chức của ${words.form}.`;
			case FEEDBACK_ERROR_CODES.TARGET_EMPTY:
				return "Không có học viên đang học (active) nào trong mục tiêu đã chọn.";
			default:
				return err.serverMessage ?? err.message ?? fallback;
		}
	}
	return err instanceof Error ? err.message : fallback;
}

export function FeedbackStatusBadge({
	status,
	testId,
}: {
	status: FeedbackFormStatus;
	testId?: string;
}) {
	const style =
		status === "active"
			? "border-success/40 bg-success-soft text-foreground"
			: status === "draft"
				? "border-warn/50 bg-warn-soft text-foreground"
				: "border-border bg-muted text-muted-foreground";
	const dot =
		status === "active"
			? "bg-success"
			: status === "draft"
				? "bg-warn"
				: "bg-muted-foreground";

	return (
		<span
			data-testid={testId}
			data-status={status}
			className={cn(
				"inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 font-medium text-xs",
				style,
			)}
		>
			<span
				aria-hidden="true"
				className={cn("inline-block size-1.5 rounded-full", dot)}
			/>
			{FORM_STATUS_LABELS[status]}
		</span>
	);
}

export function DispatchStatusBadge({
	status,
}: {
	status: FeedbackDispatchStatus;
}) {
	const style =
		status === "submitted"
			? "border-success/40 bg-success-soft text-foreground"
			: status === "pending"
				? "border-warn/50 bg-warn-soft text-foreground"
				: "border-border bg-muted text-muted-foreground";
	const dot =
		status === "submitted"
			? "bg-success"
			: status === "pending"
				? "bg-warn"
				: "bg-muted-foreground";
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 font-medium text-xs",
				style,
			)}
		>
			<span
				aria-hidden="true"
				className={cn("inline-block size-1.5 rounded-full", dot)}
			/>
			{DISPATCH_STATUS_LABELS[status]}
		</span>
	);
}

export function buildRuleTriggerLabel(rule: AdminFeedbackRuleView): string {
	if (rule.triggerType === "course_end") {
		return "Cuối khóa học";
	}
	return `Sau buổi học thứ ${rule.milestoneSessionNumber ?? "?"}`;
}

export function buildRuleScopeLabel(
	rule: AdminFeedbackRuleView,
	multiOrg: boolean,
): string {
	if (rule.scope === "class") {
		const cls = rule.className ?? rule.classId ?? "Lớp cụ thể";
		return multiOrg && rule.orgName ? `${cls} (${rule.orgName})` : cls;
	}
	if (rule.classType) {
		const typeLabel = CLASS_TYPE_LABELS[rule.classType];
		const orgSuffix =
			rule.scope === "org" && rule.orgName
				? rule.orgName
				: multiOrg
					? "Tất cả tổ chức"
					: "";
		return orgSuffix
			? `Loại lớp: ${typeLabel} · ${orgSuffix}`
			: `Loại lớp: ${typeLabel}`;
	}
	if (rule.scope === "org" && rule.orgName) {
		return `Tất cả lớp · ${rule.orgName}`;
	}
	return multiOrg ? "Tất cả lớp · Tất cả tổ chức" : "Tất cả lớp";
}

export interface ConfirmActionDialogProps {
	open: boolean;
	title: string;
	description: string;
	warning?: string | null;
	confirmLabel: string;
	cancelLabel?: string;
	confirmVariant?: "default" | "destructive";
	busy?: boolean;
	error?: string | null;
	children?: ReactNode;
	onCancel: () => void;
	onConfirm?: () => void;
}

export function ConfirmActionDialog({
	open,
	title,
	description,
	warning,
	confirmLabel,
	cancelLabel = "Hủy",
	confirmVariant = "default",
	busy = false,
	error,
	children,
	onCancel,
	onConfirm,
}: ConfirmActionDialogProps) {
	const titleId = useId();
	const descId = useId();
	const panelRef = useRef<HTMLDivElement>(null);

	useFocusTrap(open, panelRef, () => {
		if (!busy) onCancel();
	});

	if (!open) return null;

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
			<button
				type="button"
				tabIndex={-1}
				aria-label="Đóng hộp thoại"
				className="fixed inset-0 bg-black/50"
				onClick={() => {
					if (!busy) onCancel();
				}}
			/>
			<div
				ref={panelRef}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				aria-describedby={descId}
				tabIndex={-1}
				className="relative z-10 flex w-full max-w-md flex-col gap-4 rounded-xl border bg-card p-5 text-card-foreground shadow-lg focus-visible:outline-none"
			>
				<div className="flex items-start justify-between gap-3">
					<h2 id={titleId} className="font-semibold text-base text-foreground">
						{title}
					</h2>
					<button
						type="button"
						disabled={busy}
						onClick={onCancel}
						aria-label="Đóng"
						className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus-ring)] disabled:opacity-50"
					>
						<X aria-hidden="true" className="size-4" />
					</button>
				</div>
				<p
					id={descId}
					className="text-muted-foreground text-sm leading-relaxed"
				>
					{description}
				</p>
				{warning && (
					<div className="rounded-lg border border-warn/50 bg-warn-soft px-3 py-2 text-foreground text-xs leading-relaxed">
						{warning}
					</div>
				)}
				{children}
				{error && (
					<div
						role="alert"
						className="rounded-lg border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-xs"
					>
						{error}
					</div>
				)}
				<div className="flex flex-wrap justify-end gap-2 pt-1">
					<Button
						type="button"
						variant="outline"
						disabled={busy}
						onClick={onCancel}
						className="min-h-11 sm:min-h-9"
					>
						{cancelLabel}
					</Button>
					{onConfirm && (
						<Button
							type="button"
							variant={confirmVariant}
							disabled={busy}
							onClick={onConfirm}
							className="min-h-11 sm:min-h-9"
						>
							{busy ? "Đang xử lý…" : confirmLabel}
						</Button>
					)}
				</div>
			</div>
		</div>
	);
}
