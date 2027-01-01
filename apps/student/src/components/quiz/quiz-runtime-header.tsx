import { Link } from "@tanstack/react-router";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import {
	QUIZ_SAVE_STATE_LABELS,
	QuizRuntimeHeaderBar,
} from "@teacher-os/ui/components/quiz/quiz-runtime-header-bar";
import type { ReactNode } from "react";
import type { QuizSaveState } from "@/lib/quiz-attempt-store";
import {
	type QuizRuntimeExitTarget,
	resolveQuizExitLabel,
	splitInternalReturnTo,
} from "@/lib/quiz-exit-target";

export type { QuizRuntimeExitTarget };

export { QUIZ_SAVE_STATE_LABELS };

/**
 * Header runtime của take screen (Selfomy parity): thoát về lớp/overview + tiêu
 * đề đề + trạng thái autosave + nút Nộp bài. `onSubmitClick === null` giấu
 * nút (màn start gate chưa có attempt); khi `submitDisabled` kèm
 * `submitDisabledReason`, nút giữ nguyên DOM node ổn định, nối `aria-describedby`
 * tới `sr-only` thường trực và hiện tooltip giải thích khi hover.
 */
export function QuizRuntimeHeader({
	title,
	dueText,
	saveState,
	onSubmitClick,
	submitDisabled,
	submitDisabledReason,
	exitTarget = { to: "/" },
	onExitClick,
	children,
}: {
	title: string;
	/** Hạn nộp đã định dạng, ví dụ "Hạn: 17:00 15/11" (#587). Rỗng/null = giấu hoàn toàn. */
	dueText?: string | null;
	/** null = chưa có attempt (start gate) — không hiện save-state. */
	saveState: QuizSaveState | null;
	/** null = giấu nút Nộp bài. */
	onSubmitClick: (() => void) | null;
	submitDisabled?: boolean;
	/** Lý do khóa nút Nộp bài để giải thích qua tooltip + aria-describedby. */
	submitDisabledReason?: string | null;
	/** Đích nút Thoát — ưu tiên returnTo hợp lệ → lớp (/classes/$classId?tab=assignments) → "/" (LMS-FB-29). */
	exitTarget?: QuizRuntimeExitTarget;
	/** Khi đang làm dở bài, intercept nút Thoát để mở Exit Guard Modal trước khi rời trang. */
	onExitClick?: (() => void) | null;
	children?: ReactNode;
}) {
	const exitClassName = backButtonVariants({ size: "compact" });
	const exitLabel = resolveQuizExitLabel(exitTarget);

	const renderExitControl = () => {
		if (onExitClick) {
			return (
				<button
					type="button"
					data-testid="quiz-exit-button"
					onClick={onExitClick}
					className={exitClassName}
				>
					<BackButtonIcon />
					{exitLabel}
				</button>
			);
		}
		if (exitTarget.to === "/practice/$skill") {
			return (
				<Link
					to="/practice/$skill"
					params={exitTarget.params}
					className={exitClassName}
				>
					<BackButtonIcon />
					{exitLabel}
				</Link>
			);
		}
		if (exitTarget.to === "/practice") {
			return (
				<Link to="/practice" className={exitClassName}>
					<BackButtonIcon />
					{exitLabel}
				</Link>
			);
		}
		if (exitTarget.to === "/classes/$classId") {
			return (
				<Link
					to="/classes/$classId"
					params={exitTarget.params}
					search={exitTarget.search}
					className={exitClassName}
				>
					<BackButtonIcon />
					{exitLabel}
				</Link>
			);
		}
		if (exitTarget.to === "returnTo") {
			const { pathname, search } = splitInternalReturnTo(exitTarget.href);
			return (
				<Link
					to={pathname as "/"}
					search={search as never}
					className={exitClassName}
				>
					<BackButtonIcon />
					{exitLabel}
				</Link>
			);
		}
		return (
			<Link to="/" className={exitClassName}>
				<BackButtonIcon />
				{exitLabel}
			</Link>
		);
	};

	return (
		<QuizRuntimeHeaderBar
			title={title}
			dueText={dueText}
			saveState={saveState}
			onSubmitClick={onSubmitClick}
			submitDisabled={submitDisabled}
			submitDisabledReason={submitDisabledReason}
			exitControl={renderExitControl()}
		>
			{children}
		</QuizRuntimeHeaderBar>
	);
}
