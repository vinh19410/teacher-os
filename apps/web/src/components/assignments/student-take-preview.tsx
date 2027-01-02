import { gradeQuiz, type QuizGrade } from "@teacher-os/api/lib/grade-quiz";
import { isAnsweredValue } from "@teacher-os/api/lib/quiz-parts";
import { BackButton } from "@teacher-os/ui/components/back-button";
import {
	QuizExitGuardDialog,
	QuizSubmitGuardDialog,
} from "@teacher-os/ui/components/quiz/quiz-lifecycle-dialogs";
import {
	QuizRuntimeExitContent,
	QuizRuntimeHeaderBar,
	quizRuntimeExitClassName,
} from "@teacher-os/ui/components/quiz/quiz-runtime-header-bar";
import {
	type QuizTakeAudio,
	QuizTakeLayout,
} from "@teacher-os/ui/components/quiz/quiz-take-layout";
import {
	SpeakingSubmissionFrame,
	SpeakingUploadDropzone,
} from "@teacher-os/ui/components/quiz/speaking-upload-area";
import { ThemeToggle } from "@teacher-os/ui/components/theme-toggle";
import {
	resolveSubmitDialogCopy,
	SPEAKING_MEDIA_REQUIRED_REASON,
} from "@teacher-os/ui/lib/quiz-submit-copy";
import { useQuizTakeModel } from "@teacher-os/ui/lib/quiz-take-model";
import {
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { PreviewAttemptReview } from "@/components/assignments/preview-attempt-review";
import type { StudentPreview } from "@/lib/student-preview";

const FOCUSABLE =
	'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const NOT_SUBMITTED_NOTICE =
	"Học viên sẽ nộp bài ở bước này. Bản xem trước không nộp bài.";
const NOT_UPLOADED_NOTICE =
	"Học viên sẽ tải file bài nói lên ở đây. Bản xem trước không tải file lên.";
const NOT_RECORDED_NOTICE =
	"Học viên sẽ ghi âm ở bước này. Bản xem trước không ghi âm.";
const LOOKUP_UNAVAILABLE = "Bản xem trước không tra từ.";

async function lookupUnavailable(): Promise<never> {
	throw Object.assign(new Error(LOOKUP_UNAVAILABLE), { unavailable: true });
}

export interface StudentTakePreviewProps {
	preview: StudentPreview;
	audio: QuizTakeAudio;
	onClose: () => void;
	closeLabel: string;
	/** Nhãn nút thoát trong màn học viên, theo nơi học viên mở bài. */
	exitLabel?: string;
	/** Nút riêng của giáo viên trên thanh xem trước, ví dụ «Chỉnh sửa». */
	actions?: ReactNode;
	closeOnEscape?: boolean;
	/**
	 * Mã của đề đang xem khi bản xem trước có nhiều đề. Bài làm thử được nhớ theo
	 * mã này, để chuyển sang đề khác rồi quay lại vẫn còn.
	 */
	slot?: string;
}

/** Một lượt làm thử. */
interface PreviewWork {
	/** `StudentPreview.key` của đề đã làm: nội dung đề đổi thì bỏ bài làm cũ. */
	key: string;
	answers: Record<number, string>;
	essay: string;
	grade: QuizGrade | null;
	attempt: number;
}

const NO_WORK: Omit<PreviewWork, "key"> = {
	answers: {},
	essay: "",
	grade: null,
	attempt: 0,
};

function isUnsubmitted({ answers, essay, grade }: PreviewWork): boolean {
	return (
		grade === null &&
		(Object.values(answers).some((value) => isAnsweredValue(value)) ||
			essay.trim().length > 0)
	);
}

/**
 * Bản xem trước toàn màn hình: một thanh mỏng của giáo viên ở trên, bên dưới là
 * đúng màn làm bài của học viên. Bài làm chỉ nằm trong bộ nhớ của component.
 */
export function StudentTakePreview({
	preview,
	audio,
	onClose,
	closeLabel,
	exitLabel = "Danh sách bài tập",
	actions,
	closeOnEscape = false,
	slot = "",
}: StudentTakePreviewProps) {
	const overlayRef = useRef<HTMLDivElement>(null);
	const screenRef = useRef<HTMLDivElement>(null);
	/** Đường thoát của học viên: hỏi lại khi đang làm dở. Phiên làm thử gán vào. */
	const exitRef = useRef(onClose);
	const [notice, setNotice] = useState<string | null>(null);
	/** Bài làm thử của từng đề, theo `slot`. */
	const workRef = useRef(new Map<string, PreviewWork>());
	const sessionKey = `${slot}:${preview.key}`;

	// Đổi đề thì bắt đầu từ đầu màn; focus ở lại nút vừa bấm.
	// biome-ignore lint/correctness/useExhaustiveDependencies: chạy lại theo đề đang xem
	useEffect(() => {
		if (screenRef.current) screenRef.current.scrollTop = 0;
		setNotice(null);
	}, [sessionKey]);

	const showScreenTop = useCallback(() => {
		if (screenRef.current) screenRef.current.scrollTop = 0;
		overlayRef.current?.focus({ preventScroll: true });
	}, []);

	useEffect(() => {
		const previousFocus =
			document.activeElement instanceof HTMLElement
				? document.activeElement
				: null;
		const previousOverflow = document.body.style.overflow;
		overlayRef.current?.focus();
		document.body.style.overflow = "hidden";
		return () => {
			document.body.style.overflow = previousOverflow;
			if (previousFocus?.isConnected) previousFocus.focus();
		};
	}, []);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			const overlay = overlayRef.current;
			if (event.defaultPrevented || overlay === null) return;
			// Hộp thoại nộp bài, thoát bài tự xử lý Esc và Tab của nó.
			if (overlay.querySelector('[role="alertdialog"]') !== null) return;
			// Hộp thoại khác đang mở đè lên (ví dụ bảng tìm kiếm ⌘K) giữ phím của nó.
			const openDialogs = document.querySelectorAll(
				'[role="dialog"], [role="alertdialog"]',
			);
			if ([...openDialogs].some((dialog) => !overlay.contains(dialog))) return;
			if (event.key === "Escape" && closeOnEscape) {
				exitRef.current();
				return;
			}
			if (event.key !== "Tab") return;
			const focusables = [
				...overlay.querySelectorAll<HTMLElement>(FOCUSABLE),
			].filter((element) => element.getClientRects().length > 0);
			const first = focusables[0];
			const last = focusables[focusables.length - 1];
			if (!first || !last) return;
			const active = document.activeElement;
			const outside = active === null || !overlay.contains(active);
			if (event.shiftKey && (active === first || active === overlay)) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && active === last) {
				event.preventDefault();
				first.focus();
			} else if (outside) {
				event.preventDefault();
				first.focus();
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [closeOnEscape]);

	return createPortal(
		<div
			ref={overlayRef}
			role="dialog"
			aria-modal="true"
			aria-label={`Xem trước phía học viên: ${preview.detail.title}`}
			tabIndex={-1}
			className="fixed inset-0 z-50 flex flex-col bg-background text-foreground outline-none"
		>
			<div
				data-testid="student-preview-bar"
				className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-border border-b bg-muted px-2 py-1.5 sm:px-4"
			>
				<BackButton size="compact" onClick={onClose}>
					{closeLabel}
				</BackButton>
				<p
					role="status"
					className="order-last w-full text-muted-foreground text-xs sm:order-none sm:w-auto sm:min-w-56 sm:flex-1"
				>
					{notice ?? "Bản xem trước — bài làm không được lưu."}
				</p>
				{actions}
			</div>
			<div
				ref={screenRef}
				data-testid="student-preview-screen"
				className="relative min-h-0 flex-1 overflow-y-auto"
			>
				<PreviewSession
					key={sessionKey}
					preview={preview}
					audio={audio}
					onClose={onClose}
					onNotice={setNotice}
					exitLabel={exitLabel}
					exitRef={exitRef}
					slot={slot}
					work={workRef.current}
					onScreenChange={showScreenTop}
				/>
			</div>
		</div>,
		document.body,
	);
}

function PreviewSession({
	preview,
	audio,
	onClose,
	onNotice,
	exitLabel,
	exitRef,
	slot,
	work,
	onScreenChange,
}: {
	preview: StudentPreview;
	audio: QuizTakeAudio;
	onClose: () => void;
	onNotice: (notice: string | null) => void;
	exitLabel: string;
	exitRef: RefObject<() => void>;
	slot: string;
	work: Map<string, PreviewWork>;
	/** Gọi khi đổi giữa làm bài và kết quả, như khi học viên sang trang mới. */
	onScreenChange: () => void;
}) {
	const { detail } = preview;
	// Gửi kèm cookie như trình phát của học viên.
	const takeAudio: QuizTakeAudio = { ...audio, crossOrigin: "use-credentials" };
	const [restored] = useState(() => {
		const saved = work.get(slot);
		return saved?.key === preview.key ? saved : NO_WORK;
	});
	const [answers, setAnswers] = useState(restored.answers);
	const [essay, setEssay] = useState(restored.essay);
	const [grade, setGrade] = useState(restored.grade);
	const [attempt, setAttempt] = useState(restored.attempt);
	useEffect(() => {
		work.set(slot, { key: preview.key, answers, essay, grade, attempt });
	}, [work, slot, preview.key, answers, essay, grade, attempt]);
	const [submitOpen, setSubmitOpen] = useState(false);
	const [exitOpen, setExitOpen] = useState(false);
	const model = useQuizTakeModel({ detail, answers, essay });
	const shuffleSeed = `preview:${attempt}`;

	const handleAnswer = (q: number, value: string) => {
		setAnswers((previous) => ({ ...previous, [q]: value }));
	};
	const handleReset = () => {
		setAnswers({});
		setEssay("");
		setGrade(null);
		setAttempt((count) => count + 1);
	};

	const handleExit = () => {
		if ([...work.values()].some(isUnsubmitted)) setExitOpen(true);
		else onClose();
	};
	useEffect(() => {
		exitRef.current = handleExit;
	});

	const graded = grade !== null;
	const shownScreen = useRef({ graded, attempt });
	useEffect(() => {
		const shown = shownScreen.current;
		if (shown.graded === graded && shown.attempt === attempt) return;
		shownScreen.current = { graded, attempt };
		onScreenChange();
	}, [graded, attempt, onScreenChange]);

	const exitDialog = (
		<QuizExitGuardDialog
			open={exitOpen}
			hasUnsavedChanges={false}
			onContinue={() => setExitOpen(false)}
			onExit={onClose}
		/>
	);

	if (grade) {
		return (
			<main className="mx-auto w-full max-w-[960px] px-4 py-6">
				<PreviewAttemptReview
					preview={preview}
					parts={model.parts}
					answers={answers}
					essay={essay}
					grade={grade}
					audio={audio}
					shuffleSeed={shuffleSeed}
					onReset={handleReset}
				/>
				{exitDialog}
			</main>
		);
	}

	const { isSpeaking, isShadowing } = model;
	const canGrade = preview.fullQuestions.length > 0 && !isShadowing;
	const submitCopy = resolveSubmitDialogCopy({
		...model,
		totalQuestions: model.allQuestions.length,
		mediaCount: 0,
	});
	const handleSubmitClick = () => setSubmitOpen(true);
	const handleConfirmSubmit = () => {
		setSubmitOpen(false);
		if (!canGrade) {
			onNotice(NOT_SUBMITTED_NOTICE);
			return;
		}
		onNotice(null);
		setGrade(
			gradeQuiz(
				preview.fullQuestions,
				Object.fromEntries(Object.entries(answers)),
				{ promptType: detail.type },
			),
		);
	};
	const handleUploadAttempt = () => onNotice(NOT_UPLOADED_NOTICE);

	return (
		<QuizTakeLayout
			key={attempt}
			frame="parent"
			detail={detail}
			model={model}
			header={
				<QuizRuntimeHeaderBar
					title={detail.title}
					saveState={isSpeaking ? null : "saved"}
					onSubmitClick={handleSubmitClick}
					submitDisabled={isSpeaking}
					submitDisabledReason={
						isSpeaking ? SPEAKING_MEDIA_REQUIRED_REASON : null
					}
					exitControl={
						<button
							type="button"
							data-testid="quiz-exit-button"
							onClick={handleExit}
							className={quizRuntimeExitClassName()}
						>
							<QuizRuntimeExitContent label={exitLabel} />
						</button>
					}
				>
					{isShadowing ? <ThemeToggle /> : null}
				</QuizRuntimeHeaderBar>
			}
			answers={answers}
			onAnswer={handleAnswer}
			essay={essay}
			onEssayChange={setEssay}
			shuffleSeed={shuffleSeed}
			audio={takeAudio}
			onSubmitClick={handleSubmitClick}
			submitDisabled={isSpeaking}
			shortcutsDisabled={submitOpen || exitOpen}
			onRecordAttempt={() => onNotice(NOT_RECORDED_NOTICE)}
			speaking={{
				panel: (
					<div>
						<SpeakingSubmissionFrame
							counterText="0/10 file"
							counterTone="empty"
						>
							<SpeakingUploadDropzone
								compact={false}
								remainingSlots={10}
								onFiles={handleUploadAttempt}
								onReject={handleUploadAttempt}
							/>
						</SpeakingSubmissionFrame>
						<span
							role="status"
							aria-live="polite"
							data-testid="speaking-upload-live-status"
							className="sr-only"
						/>
					</div>
				),
				mediaCount: 0,
				inFlightCount: 0,
			}}
			lookupWord={lookupUnavailable}
		>
			{exitDialog}
			<QuizSubmitGuardDialog
				open={submitOpen}
				unansweredCount={model.unansweredCount}
				title={submitCopy.title}
				description={submitCopy.description}
				tone={submitCopy.tone}
				onConfirm={handleConfirmSubmit}
				onCancel={() => setSubmitOpen(false)}
			/>
		</QuizTakeLayout>
	);
}
