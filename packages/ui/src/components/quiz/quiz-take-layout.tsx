import { serializeShadowingProgress } from "@teacher-os/api/lib/shadowing";
import { Button } from "@teacher-os/ui/components/button";
import {
	type QuickDictionaryLookupFn,
	QuickDictionaryPopover,
	type QuickDictionaryPopoverRequest,
	QuickDictionaryStatusControl,
	resolveQuickDictionaryPolicy,
} from "@teacher-os/ui/components/quiz/quick-dictionary-popover";
import { QuizEssayFooter } from "@teacher-os/ui/components/quiz/quiz-essay-footer";
import { QuizNavigator } from "@teacher-os/ui/components/quiz/quiz-navigator";
import { QuizPaper } from "@teacher-os/ui/components/quiz/quiz-paper";
import { scrollToQuestion } from "@teacher-os/ui/components/quiz/quiz-question-item";
import {
	isReadingSplitPane,
	QuizReadingSplitLayout,
} from "@teacher-os/ui/components/quiz/quiz-reading-layout";
import { QuizSpeakingFooter } from "@teacher-os/ui/components/quiz/quiz-speaking-footer";
import { ShadowingLessonWorkspace } from "@teacher-os/ui/components/quiz/shadowing-lesson-workspace";
import {
	StudyAnnotationProvider,
	type StudyAnnotationProviderProps,
	StudyAnnotationToolbar,
} from "@teacher-os/ui/components/quiz/study-annotation-context";
import type {
	QuizTakeDetail,
	QuizTakeModel,
} from "@teacher-os/ui/lib/quiz-take-model";
import type { ShadowingRecognizer } from "@teacher-os/ui/lib/shadowing-recognizer";
import { shouldShowReadingIllustration } from "@teacher-os/ui/lib/study-pack-images";
import { cn } from "@teacher-os/ui/lib/utils";
import {
	type ReactNode,
	type SyntheticEvent,
	useCallback,
	useRef,
	useState,
} from "react";

export interface QuizTakeAudio {
	src: string | null;
	loading: boolean;
	error: boolean;
	onError?: (event: SyntheticEvent<HTMLAudioElement>) => void;
	onRetry?: () => void;
	crossOrigin?: "anonymous" | "use-credentials";
}

export interface QuizTakeLayoutProps {
	/**
	 * `viewport`: màn hình đứng riêng, cao bằng cửa sổ (học viên).
	 * `parent`: nằm trong một vùng cuộn có sẵn chiều cao (bản xem trước).
	 */
	frame?: "viewport" | "parent";
	detail: QuizTakeDetail;
	model: QuizTakeModel;
	header: ReactNode;
	/** Dải thông báo ngay dưới header. */
	banners?: ReactNode;
	answers: Record<number, string>;
	onAnswer: (q: number, value: string) => void;
	essay: string;
	onEssayChange: (value: string) => void;
	/** Hạt giống xáo trộn lựa chọn, ổn định trong suốt một lượt làm bài. */
	shuffleSeed: string;
	audio: QuizTakeAudio;
	onSubmitClick: () => void;
	submitDisabled: boolean;
	/** Tắt phím tắt shadowing khi có hộp thoại đang mở. */
	shortcutsDisabled?: boolean;
	/** Bài shadowing: nhận cú bấm ghi âm thay cho micro (bản xem trước). */
	onRecordAttempt?: () => void;
	/** Bài shadowing: nhận diện dự phòng và báo khi đang chấm một lượt nói. */
	shadowingRecognizer?: ShadowingRecognizer | null;
	onShadowingScoringChange?: (scoring: boolean) => void;
	speaking: {
		/** Khu vực nộp file; null khi chưa có lượt làm bài. */
		panel: ReactNode;
		mediaCount: number;
		inFlightCount: number;
	};
	annotationsEditable?: boolean;
	/** Nơi lưu phần tô sáng. Bỏ trống thì chỉ giữ trong bộ nhớ của màn này. */
	annotationStorage?: Pick<
		StudyAnnotationProviderProps,
		"getSurfaceItems" | "setSurfaceItems" | "onClearAll" | "totalCount"
	>;
	lookupWord: QuickDictionaryLookupFn;
	resolveDictionaryAudioUrl?: (audioPath: string) => string;
	/** Hộp thoại của từng màn. */
	children?: ReactNode;
}

/**
 * Khung màn làm bài: header, thanh bút tô và từ điển, đề bài, thanh tiến độ.
 * Học viên và bản xem trước của giáo viên render chung component này. Phần gọi
 * mạng (autosave, tải file, nộp bài) nằm ở nơi dùng, không nằm ở đây.
 */
export function QuizTakeLayout({
	frame = "viewport",
	detail,
	model,
	header,
	banners,
	answers,
	onAnswer,
	essay,
	onEssayChange,
	shuffleSeed,
	audio,
	onSubmitClick,
	submitDisabled,
	shortcutsDisabled = false,
	onRecordAttempt,
	shadowingRecognizer,
	onShadowingScoringChange,
	speaking,
	annotationsEditable = true,
	annotationStorage,
	lookupWord,
	resolveDictionaryAudioUrl,
	children,
}: QuizTakeLayoutProps) {
	const [currentQuestion, setCurrentQuestion] = useState<number | null>(null);
	const [dictionaryRequest, setDictionaryRequest] =
		useState<QuickDictionaryPopoverRequest | null>(null);
	const [dictionaryContainer, setDictionaryContainer] =
		useState<HTMLElement | null>(null);
	const rootRef = useRef<HTMLDivElement>(null);
	const dictionarySeqRef = useRef(0);
	const handleLookupWord = useCallback(
		(word: string, anchorRect?: DOMRect | null) => {
			dictionarySeqRef.current += 1;
			setDictionaryContainer(
				rootRef.current?.closest<HTMLElement>(
					'[role="dialog"][aria-modal="true"]',
				) ?? null,
			);
			setDictionaryRequest({
				word,
				anchorRect: anchorRect ?? null,
				seq: dictionarySeqRef.current,
			});
		},
		[],
	);
	const handleCloseDictionary = useCallback(() => {
		setDictionaryRequest(null);
	}, []);
	const handleSelectQuestion = (q: number) => {
		setCurrentQuestion(q);
		scrollToQuestion(q);
	};

	const { isShadowing, isSpeaking, isWriting, hasHybridWriting } = model;
	const hasMedia = speaking.mediaCount > 0;
	// Writing và Speaking không có số câu: footer hiện số từ hoặc số file, giữ
	// chung testid navigator-progress.
	const navigator = isSpeaking ? (
		<QuizSpeakingFooter
			hasMedia={hasMedia}
			mediaCount={speaking.mediaCount}
			inFlightCount={speaking.inFlightCount}
		/>
	) : isWriting ? (
		<QuizEssayFooter text={model.essayText} minWords={model.minWords} />
	) : (
		<QuizNavigator
			parts={model.parts}
			answers={answers}
			current={currentQuestion}
			onSelect={handleSelectQuestion}
			writingProgress={
				hasHybridWriting
					? { wordCount: model.wordCount, minWords: model.minWords }
					: null
			}
		/>
	);
	// Reading có passage → split-pane: bài đọc trái, bài làm phải, cuộn độc
	// lập; skill khác / passage rỗng giữ 1 cột.
	const splitPane = isReadingSplitPane(detail.skill, detail.passage);
	const enableStudyAnnotations =
		(detail.skill === "reading" || detail.skill === "listening") &&
		!isShadowing;
	const dictionaryPolicy = resolveQuickDictionaryPolicy({
		mode: "take",
		timeLimitSeconds: detail.timeLimitSeconds,
	});
	const dictionaryEnabled = dictionaryPolicy === "enabled";

	const paper = (
		<QuizPaper
			detail={detail}
			parts={model.parts}
			answers={answers}
			onAnswer={onAnswer}
			currentQuestion={currentQuestion}
			shuffleSeed={shuffleSeed}
			hidePassage={splitPane}
			audioSrc={audio.src}
			audioLoading={audio.loading}
			audioError={audio.error}
			audioCrossOrigin={audio.crossOrigin}
			onAudioError={audio.onError}
			onAudioRetry={audio.onRetry}
			writingSection={detail.writing ?? null}
			essay={essay}
			onEssayChange={onEssayChange}
		/>
	);

	const content = isShadowing ? (
		<main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
			<ShadowingLessonWorkspace
				mode="take"
				title={detail.title}
				hideTitle
				level={detail.level}
				intro={detail.intro}
				sentences={model.shadowingSentences}
				progressByIndex={model.shadowingProgressByIndex}
				onCommitProgress={(index, next) =>
					onAnswer(index, serializeShadowingProgress(next))
				}
				onResetProgress={() => {
					for (let i = 0; i < model.shadowingSentences.length; i += 1) {
						if (model.shadowingProgressByIndex[i] || answers[i]) {
							onAnswer(i, "");
						}
					}
				}}
				onRecordAttempt={onRecordAttempt}
				recognizer={shadowingRecognizer}
				onScoringChange={onShadowingScoringChange}
				shortcutsDisabled={shortcutsDisabled}
				dictionary={
					dictionaryEnabled
						? { lookupWord, resolveAudioUrl: resolveDictionaryAudioUrl }
						: undefined
				}
				headerActions={
					dictionaryEnabled ? null : (
						<QuickDictionaryStatusControl policy={dictionaryPolicy} />
					)
				}
				youtubeId={detail.youtubeId}
				hasAudio={Boolean(detail.hasAudio)}
				audioSrc={audio.src}
				audioLoading={audio.loading}
				audioError={audio.error ? "Không tải được audio toàn bài." : null}
				onRetryAudio={audio.onRetry}
				onAudioError={audio.onError}
				audioCrossOrigin={audio.crossOrigin}
				summaryActions={
					<Button
						type="button"
						size="sm"
						onClick={onSubmitClick}
						disabled={submitDisabled}
					>
						Nộp bài
					</Button>
				}
			/>
		</main>
	) : splitPane ? (
		<div className="flex min-h-0 flex-1 flex-col">
			<QuizReadingSplitLayout
				fillParent
				passage={detail.passage}
				illustrationUrl={
					shouldShowReadingIllustration({
						skill: detail.skill,
						type: detail.type,
						questions: detail.questions,
						imageUrl: detail.imageUrl,
					})
						? detail.imageUrl
						: undefined
				}
				illustrationAlt={
					detail.title
						? `Hình minh hoạ ${detail.title}`
						: "Hình minh hoạ bài đọc"
				}
				navigator={navigator}
			>
				<div className="mx-auto w-full max-w-[720px]">{paper}</div>
			</QuizReadingSplitLayout>
		</div>
	) : (
		<>
			<main
				className={`mx-auto w-full flex-1 px-4 py-6 ${model.hasClassify ? "max-w-[960px]" : "max-w-[720px]"}`}
			>
				{paper}
				{isSpeaking && speaking.panel && (
					<div className="mt-6 flex flex-col gap-4">
						{speaking.panel}
						{!hasMedia && (
							<p className="text-muted-foreground text-sm">
								Tải file bài nói lên để nộp bài.
							</p>
						)}
					</div>
				)}
			</main>
			{navigator}
		</>
	);

	return (
		<div
			ref={rootRef}
			data-slot="quiz-take-layout"
			className={cn(
				"flex flex-col bg-muted/30",
				frame === "viewport" ? "min-h-svh" : "min-h-full",
				splitPane &&
					(frame === "viewport"
						? "lg:h-svh lg:overflow-hidden"
						: "lg:h-full lg:overflow-hidden"),
			)}
		>
			{header}
			{banners}
			{enableStudyAnnotations ? (
				<StudyAnnotationProvider
					mode={annotationsEditable ? "edit" : "readonly"}
					{...annotationStorage}
					dictionaryPolicy={dictionaryPolicy}
					onLookupWord={dictionaryEnabled ? handleLookupWord : undefined}
				>
					<StudyAnnotationToolbar
						rightSlot={
							<QuickDictionaryStatusControl
								policy={dictionaryPolicy}
								onLookupWord={dictionaryEnabled ? handleLookupWord : undefined}
							/>
						}
					/>
					{content}
					{dictionaryEnabled && (
						<QuickDictionaryPopover
							request={dictionaryRequest}
							onClose={handleCloseDictionary}
							lookupWord={lookupWord}
							resolveAudioUrl={resolveDictionaryAudioUrl}
							portalContainer={dictionaryContainer}
						/>
					)}
				</StudyAnnotationProvider>
			) : (
				content
			)}
			{children}
		</div>
	);
}
