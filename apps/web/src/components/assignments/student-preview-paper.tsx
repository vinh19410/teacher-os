import type { AssignmentWritingSection } from "@teacher-os/api/contracts";
import { isClassifyType } from "@teacher-os/api/lib/classify";
import {
	extractInlineWordBank,
	parseSpeakingGuidance,
} from "@teacher-os/api/lib/speaking-word-bank";
import { htmlToPlainText, isEmptyRichText } from "@teacher-os/api/rich-text";
import { ClozeStemText } from "@teacher-os/ui/components/assignments/cloze-stem";
import { OptionBankList } from "@teacher-os/ui/components/assignments/option-bank-list";
import { PinOverlay } from "@teacher-os/ui/components/assignments/pin-overlay";
import { RichTextBody } from "@teacher-os/ui/components/assignments/rich-text-body";
import {
	SpeakingWordBankCard,
	WordBankCard,
} from "@teacher-os/ui/components/assignments/speaking-word-bank-card";
import { ClassifyPreviewBoard } from "@teacher-os/ui/components/quiz/classify-preview-board";
import { ReadingIllustrationFigure } from "@teacher-os/ui/components/quiz/reading-illustration-figure";
import {
	resolveAssignmentImageSrc,
	shouldShowReadingIllustration,
} from "@teacher-os/ui/lib/study-pack-images";
import { isValidPin } from "@/lib/image-pin";
import {
	isAutoSkill,
	isBankableType,
	kindOf,
	partOf,
	type QuestionItem,
	wordCount,
} from "./assignment-presets";

export function StudentPreviewPaper(props: {
	promptId?: string;
	skill?: string;
	part?: string;
	type?: string;
	title: string;
	band?: string;
	source?: string;
	prompt: string;
	note: string;
	status?: string;
	passage?: string;
	intro?: string;
	cueTopic?: string;
	cuePoints?: string;
	audioName?: string;
	audioSrc?: string | null;
	hasAudio?: boolean;
	imageUrl?: string;
	/** Phase-02 FR6 — structured option bank, rendered as a labeled list. */
	optionBank?: string[];
	/** Speaking-only suggested chunks (Word Bank). */
	wordBank?: string[];
	items?: QuestionItem[];
	task?: string;
	genre?: string;
	writing?: AssignmentWritingSection | null;
}) {
	const skillId = props.skill ?? "writing";
	const partId = props.part ?? props.task ?? "task2";
	const typeId = props.type ?? props.genre ?? "";
	const part = partOf(skillId, partId);
	const isAuto = isAutoSkill(skillId);
	const introWordBank = isAuto
		? extractInlineWordBank(props.intro ?? "")
		: null;
	const visibleIntro = introWordBank
		? introWordBank.visibleText
		: (props.intro ?? "");
	const passageWordBank =
		skillId === "grammar" || skillId === "vocabulary"
			? extractInlineWordBank(props.passage ?? "")
			: null;
	const visiblePassage = passageWordBank
		? passageWordBank.visibleText
		: (props.passage ?? "");
	const writingPromptWordBank =
		skillId === "writing" ? extractInlineWordBank(props.prompt) : null;
	const visibleWritingPrompt = writingPromptWordBank
		? writingPromptWordBank.visibleText
		: props.prompt;
	const speakingGuidance =
		skillId === "speaking"
			? parseSpeakingGuidance({
					intro: props.intro ?? "",
					note: props.note ?? "",
					wordBank: props.wordBank,
					hideTeacherAnswerKey: true,
				})
			: null;
	// FR6: bankable matching types show the structured bank; an empty bank
	// (legacy prompts) falls back to the intro text AND warns — never silent.
	// Đề trộn dạng: bank hiện khi type đề HOẶC bất kỳ câu bankable (#286).
	const bankTypeId = isBankableType(skillId, typeId)
		? typeId
		: ((props.items ?? []).find(
				(item) => item.type && isBankableType(skillId, item.type),
			)?.type ?? null);
	const bankable = bankTypeId !== null;
	const isClassify = isClassifyType(typeId);
	const bank = props.optionBank ?? [];
	const bankKind = kindOf(bankTypeId ?? typeId);
	// The preview draft never passes the server contract — this renderer is
	// the only guard, so verify the scheme here before any <img> exists.
	const rawImageUrl = props.imageUrl?.trim() ?? "";
	// Phase-04 FR2/FR5 — image-based pairs are skill-qualified (reading
	// diagram + listening map); writing task1's shared `map` id stays clear.
	const imageBased =
		(skillId === "reading" && typeId === "diagram") ||
		(skillId === "listening" && typeId === "map");
	const resolvedImageUrl = resolveAssignmentImageSrc(rawImageUrl);
	const diagramImageUrl =
		imageBased && resolvedImageUrl ? resolvedImageUrl : "";
	const readingIllustrationUrl = shouldShowReadingIllustration({
		skill: skillId,
		type: typeId,
		questions: props.items,
		imageUrl: rawImageUrl,
	})
		? rawImageUrl
		: "";
	// Pins render over the image when present; legacy rows (or a pin-less
	// draft) keep the plain thumbnail + key list below — never broken.
	const pinnedItems = (props.items ?? []).filter((item) =>
		isValidPin(item.pin),
	);
	return (
		<div className="rounded-lg rounded-xl border bg-card p-5 shadow-sm">
			<p className="text-muted-foreground text-xs">Xem trước phía học viên</p>
			<p className="mt-1 font-semibold text-[17px]">
				{props.title.trim() || "Chưa đặt tên đề"}
			</p>
			<p className="mt-1.5 text-muted-foreground text-xs">{part.spec}</p>
			{skillId === "listening" &&
				(props.audioSrc ? (
					<div className="mt-3 flex flex-col gap-2 rounded-md border border-border bg-muted p-3 text-sm">
						{props.audioName?.trim() && (
							<span className="font-medium text-foreground text-xs">
								🔊 {props.audioName.trim()}
							</span>
						)}
						{/* biome-ignore lint/a11y/useMediaCaption: Listening exam preview audio has no caption track */}
						<audio
							controls
							preload="metadata"
							src={props.audioSrc}
							aria-label="Bài nghe"
							className="w-full"
						/>
					</div>
				) : !props.hasAudio && props.audioName?.trim() ? (
					<p
						role="alert"
						className="mt-3 rounded-md border border-warn/40 bg-warn-soft p-3 text-foreground text-sm"
					>
						🔊 {props.audioName.trim()} — File nghe chưa có trên hệ thống.
					</p>
				) : (
					<p className="mt-3 rounded-md rounded-md bg-muted p-3 text-sm">
						🔊 {props.audioName?.trim() || "Chưa đính file nghe"}
					</p>
				))}
			{skillId === "reading" && (
				<>
					{readingIllustrationUrl && (
						<ReadingIllustrationFigure
							imageUrl={readingIllustrationUrl}
							alt="Hình minh hoạ bài đọc"
							className="mt-3"
						/>
					)}
					{isEmptyRichText(props.passage ?? "") ? (
						<p className="mt-3 text-sm leading-[1.55]">
							Đoạn đọc sẽ hiện ở đây.
						</p>
					) : (
						<RichTextBody
							text={props.passage ?? ""}
							className="mt-3 text-sm leading-[1.55]"
						/>
					)}
				</>
			)}
			{(skillId === "grammar" || skillId === "vocabulary") &&
				(!isEmptyRichText(visiblePassage) ||
					(passageWordBank?.chunks.length ?? 0) > 0) && (
					<>
						{!isEmptyRichText(visiblePassage) && (
							<RichTextBody
								text={visiblePassage}
								className="mt-3 text-sm leading-[1.55]"
							/>
						)}
						{passageWordBank && passageWordBank.chunks.length > 0 && (
							<WordBankCard
								chunks={passageWordBank.chunks}
								subtitle={passageWordBank.subtitle || undefined}
								className="mt-3"
							/>
						)}
					</>
				)}
			{diagramImageUrl &&
				(pinnedItems.length > 0 ? (
					<PinOverlay
						imageUrl={diagramImageUrl}
						items={props.items ?? []}
						qStart={part.qStart ?? 1}
					/>
				) : (
					<img
						src={diagramImageUrl}
						alt="Ảnh biểu đồ đề Reading"
						className="mt-3 max-h-72 rounded-md border border-border"
						referrerPolicy="no-referrer"
						loading="lazy"
					/>
				))}
			{isAuto && (
				<div className="mt-3 flex flex-col gap-2">
					{!isEmptyRichText(visibleIntro) && (
						<RichTextBody
							text={visibleIntro}
							className="text-muted-foreground text-sm"
						/>
					)}
					{introWordBank && introWordBank.chunks.length > 0 && (
						<WordBankCard
							chunks={introWordBank.chunks}
							subtitle={introWordBank.subtitle || undefined}
						/>
					)}
					{isClassify ? (
						<ClassifyPreviewBoard
							optionBank={bank}
							questions={(props.items ?? [])
								.filter((item) => item.stem.trim().length > 0)
								.map((item, idx) => ({
									stem: item.stem,
									q: idx,
									number: (part.qStart ?? 1) + idx,
								}))}
							shuffleSeed={props.promptId ?? (props.title.trim() || "preview")}
							showAnswers={false}
						/>
					) : (
						<>
							{bankable && <OptionBankList bank={bank} kind={bankKind} />}
							{(props.items ?? []).map((item, index) => (
								<div key={index} className="text-sm">
									<strong>{(part.qStart ?? 1) + index}.</strong>{" "}
									{item.stem.trim() ? (
										<ClozeStemText
											stem={item.stem}
											answer={item.answer}
											// Widget theo type TỪNG CÂU (đề trộn dạng) — câu không
											// khai type đi theo dạng đề.
											typeId={item.type ?? typeId}
											number={(part.qStart ?? 1) + index}
										/>
									) : (
										"Câu hỏi sẽ hiện ở đây."
									)}
									{item.opts?.map((option, optionIndex) => (
										<div
											key={optionIndex}
											className="ml-5 text-muted-foreground"
										>
											{String.fromCharCode(65 + optionIndex)} {option}
										</div>
									))}
								</div>
							))}
						</>
					)}
				</div>
			)}
			{isAuto && props.writing != null && (
				<div className="mt-4 flex flex-col gap-1.5 border-border border-t pt-4">
					<p className="font-semibold text-foreground text-sm">
						Phần 2 · Writing (
						{props.writing.part === "task1" ? "Task 1" : "Task 2"})
					</p>
					{isEmptyRichText(props.writing.prompt) ? (
						<div className="text-muted-foreground text-sm leading-[1.55]">
							Đề phần Writing sẽ hiện ở đây khi bạn soạn.
						</div>
					) : (
						<RichTextBody
							text={props.writing.prompt}
							className="text-sm leading-[1.55]"
						/>
					)}
				</div>
			)}
			{speakingGuidance &&
				(!isEmptyRichText(speakingGuidance.visibleIntro) ||
					!isEmptyRichText(speakingGuidance.visibleNote) ||
					speakingGuidance.chunks.length > 0) && (
					<div className="mt-3 flex flex-col gap-3">
						{!isEmptyRichText(speakingGuidance.visibleIntro) && (
							<RichTextBody
								text={speakingGuidance.visibleIntro}
								className="text-muted-foreground text-sm"
							/>
						)}
						{!isEmptyRichText(speakingGuidance.visibleNote) && (
							<RichTextBody
								text={speakingGuidance.visibleNote}
								className="text-muted-foreground text-sm"
							/>
						)}
						{speakingGuidance.chunks.length > 0 && (
							<SpeakingWordBankCard
								chunks={speakingGuidance.chunks}
								title={speakingGuidance.title}
								subtitle={speakingGuidance.subtitle || undefined}
							/>
						)}
					</div>
				)}
			{skillId === "speaking" && partId === "part2" && (
				<div className="mt-3 text-sm">
					<p>Describe {props.cueTopic || "the topic"}.</p>
					<p className="mt-2 font-medium">You should say:</p>
					<ul className="ml-5 list-disc">
						{(props.cuePoints ?? "")
							.split("\n")
							.filter(Boolean)
							.map((point) => (
								<li key={point}>{point}</li>
							))}
					</ul>
				</div>
			)}
			{!isAuto &&
				!(skillId === "speaking" && partId === "part2") &&
				(isEmptyRichText(props.prompt) ? (
					// RichTextBody renders a block div — a div cannot sit inside the
					// old <p> wrapper (invalid nesting), so this is a <div> now.
					<div className="mt-3 text-sm leading-[1.55]">
						Đề sẽ hiện ở đây khi bạn soạn.
					</div>
				) : (
					<>
						{!isEmptyRichText(
							skillId === "writing" ? visibleWritingPrompt : props.prompt,
						) && (
							<RichTextBody
								text={
									skillId === "writing" ? visibleWritingPrompt : props.prompt
								}
								className="mt-3 text-sm leading-[1.55]"
							/>
						)}
						{writingPromptWordBank &&
							writingPromptWordBank.chunks.length > 0 && (
								<WordBankCard
									chunks={writingPromptWordBank.chunks}
									subtitle={writingPromptWordBank.subtitle || undefined}
									className="mt-3"
								/>
							)}
					</>
				))}
			{!isEmptyRichText(props.prompt) && skillId === "writing" && (
				<p className="mt-2 text-muted-foreground text-xs">
					{wordCount(htmlToPlainText(props.prompt))} từ
				</p>
			)}
		</div>
	);
}
