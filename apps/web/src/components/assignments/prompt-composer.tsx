import type { AssignmentWritingSection } from "@teacher-os/api/contracts";
import { ASSIGNMENT_BANDS } from "@teacher-os/api/contracts";
import { htmlToPlainText } from "@teacher-os/api/rich-text";
import { SpeakingWordBankEditor } from "@teacher-os/ui/components/assignments/editor/speaking-word-bank-editor";
import { ReadingIllustrationFigure } from "@teacher-os/ui/components/quiz/reading-illustration-figure";
import { resolveAssignmentImageSrc } from "@teacher-os/ui/lib/study-pack-images";
import { AlertTriangle, AudioLines, ImageUp, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChipFilter } from "@/components/ui/chip-filter";
import { Field, Input, Textarea } from "@/components/ui/field";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { SectionLabel } from "@/components/ui/section-label";
import {
	ASSIGNMENT_AUDIO_ACCEPT,
	assignmentPromptAudioUrl,
	assignmentTempAudioUrl,
	uploadAssignmentAudio,
} from "@/lib/repos/assignment-audio";
import { uploadAssignmentImage } from "@/lib/repos/assignment-images";
import {
	defaultTypeIdOf,
	isAutoSkill,
	isImageBased,
	partOf,
	type QuestionItem,
	SKILLS,
	selectedTypeOf,
	skillOf,
	typeOf,
	wordCount,
} from "./assignment-presets";
import { QuestionKeyEditor } from "./question-key-editor";

export interface ComposerValue {
	skill: string;
	part: string;
	type: string;
	title: string;
	band: string;
	source: string;
	prompt: string;
	passage: string;
	intro: string;
	transcript: string;
	cueTopic: string;
	cuePoints: string;
	audioName: string;
	audioFileId?: string | null;
	hasSavedAudio?: boolean;
	savedPromptId?: string;
	imageUrl: string;
	/** Phase-02 FR3 — structured option bank rows for bankable matching types. */
	optionBank: string[];
	/** Speaking-only suggested chunks (Word Bank). */
	wordBank: string[];
	note: string;
	items: QuestionItem[];
	/** #574: phần Writing đi kèm cho đề tự chấm. */
	writing?: AssignmentWritingSection | null;
}

export function PromptComposer({
	value,
	errors = {},
	showErrors,
	status,
	lockPart = false,
	allowWriting,
	onAudioUploadingChange,
	onFieldChange,
}: {
	value: ComposerValue;
	errors?: Record<string, string | undefined>;
	showErrors: boolean;
	/** Threaded to the key editor for FR9 (missing answers block `ready` only). */
	status: "draft" | "ready";
	/**
	 * Full-test builder (phase-03 Task 3.2): khóa skill/part của slot khi
	 * composer nhúng vào test-builder — giáo viên không thể đổi skill giữa
	 * chừng làm part lệch preset của test. ChipFilter đổi skill/part được
	 * thay bằng chip tĩnh; `/assignments/new` giữ nguyên hành vi (false).
	 */
	lockPart?: boolean;
	allowWriting?: boolean;
	onAudioUploadingChange?: (uploading: boolean) => void;
	onFieldChange: (patch: Partial<ComposerValue>) => void;
}) {
	const skill = skillOf(value.skill);
	const part = partOf(value.skill, value.part);
	const selectedType = selectedTypeOf(value.skill, value.part, value.type);
	const isAuto = isAutoSkill(value.skill);
	const isCue = value.skill === "speaking" && value.part === "part2";
	const showReadingIllustrationInput =
		value.skill === "reading" && !isImageBased(value.skill, value.type);
	const showReadingIllustrationRef = useRef(showReadingIllustrationInput);
	showReadingIllustrationRef.current = showReadingIllustrationInput;
	const uploadRequestSeqRef = useRef(0);
	const [uploadingImage, setUploadingImage] = useState(false);
	const [uploadImageError, setUploadImageError] = useState<string | null>(null);
	const invalidatePendingUpload = () => {
		uploadRequestSeqRef.current += 1;
		setUploadingImage(false);
	};
	useEffect(() => {
		if (!showReadingIllustrationInput) {
			uploadRequestSeqRef.current += 1;
			setUploadingImage(false);
			setUploadImageError(null);
		}
	}, [showReadingIllustrationInput]);
	const isListeningSkill = value.skill === "listening";
	const isListeningSkillRef = useRef(isListeningSkill);
	isListeningSkillRef.current = isListeningSkill;
	const audioUploadSeqRef = useRef(0);
	const audioAbortRef = useRef<AbortController | null>(null);
	const onAudioUploadingChangeRef = useRef(onAudioUploadingChange);
	onAudioUploadingChangeRef.current = onAudioUploadingChange;
	const [uploadingAudio, setUploadingAudio] = useState(false);
	const [audioUploadProgress, setAudioUploadProgress] = useState(0);
	const [uploadAudioError, setUploadAudioError] = useState<string | null>(null);
	const cancelPendingAudioUpload = () => {
		audioUploadSeqRef.current += 1;
		audioAbortRef.current?.abort();
		audioAbortRef.current = null;
		setUploadingAudio(false);
		setAudioUploadProgress(0);
		onAudioUploadingChangeRef.current?.(false);
	};
	useEffect(() => {
		if (!isListeningSkill) {
			audioUploadSeqRef.current += 1;
			audioAbortRef.current?.abort();
			audioAbortRef.current = null;
			setUploadingAudio(false);
			setAudioUploadProgress(0);
			setUploadAudioError(null);
			onAudioUploadingChangeRef.current?.(false);
		}
	}, [isListeningSkill]);
	useEffect(() => {
		return () => {
			audioUploadSeqRef.current += 1;
			audioAbortRef.current?.abort();
			audioAbortRef.current = null;
			onAudioUploadingChangeRef.current?.(false);
		};
	}, []);
	const audioPreviewSrc =
		typeof value.audioFileId === "string" && value.audioFileId.trim().length > 0
			? assignmentTempAudioUrl(value.audioFileId.trim())
			: value.audioFileId !== null && value.hasSavedAudio && value.savedPromptId
				? assignmentPromptAudioUrl(value.savedPromptId)
				: null;
	const hasRealAudio = Boolean(
		audioPreviewSrc || (value.hasSavedAudio && value.audioFileId !== null),
	);
	const showMissingAudioWarning =
		isListeningSkill &&
		!uploadingAudio &&
		!hasRealAudio &&
		value.audioName.trim().length > 0;
	const writingSpec = skillOf("writing");
	const activeWriting = value.writing ?? null;
	const activeWritingPart = activeWriting
		? partOf("writing", activeWriting.part)
		: null;
	const activeWritingType = activeWriting
		? typeOf("writing", activeWriting.part, activeWriting.type)
		: null;
	return (
		<Card variant="white" className="flex flex-col gap-4">
			<div>
				<SectionLabel>Đề bài</SectionLabel>
				<h2 className="font-semibold text-[22px]">{skill.heading}</h2>
			</div>
			{lockPart ? (
				// Slot đã khóa skill/part — hiển thị chip tĩnh từ value, không
				// ChipFilter (đổi skill/part giữa chừng làm lệch preset test).
				<div className="flex flex-wrap gap-2">
					<span className="rounded-md rounded-md bg-muted px-[14px] py-[6px] font-medium text-primary text-xs">
						{skill.name}
					</span>
					<span className="rounded-md rounded-md border border-input bg-transparent px-[14px] py-[6px] font-medium text-xs">
						{part.label}
					</span>
				</div>
			) : (
				<>
					<div className="flex flex-col gap-1.5">
						<span className="text-muted-foreground text-xs">Kỹ năng</span>
						<ChipFilter
							options={SKILLS.map((entry) => entry.name)}
							value={skill.name}
							onChange={(label) => {
								const next =
									SKILLS.find((entry) => entry.name === label) ?? SKILLS[0];
								// ChipFilter re-fires on the selected chip — a stray click on
								// the current skill must not confirm or wipe (#269 guard,
								// review #2: the patch below always carries part/type).
								if (next.id === value.skill) return;
								onFieldChange({
									skill: next.id,
									part: next.parts[0].id,
									type: defaultTypeIdOf(next.id, next.parts[0].id),
								});
							}}
						/>
					</div>
					<div className="flex flex-col gap-1.5">
						<span className="text-muted-foreground text-xs">
							{skill.partLabel}
						</span>
						<ChipFilter
							ariaLabel={skill.partLabel}
							options={skill.parts.map((entry) => entry.label)}
							value={part.label}
							onChange={(label) => {
								const next =
									skill.parts.find((entry) => entry.label === label) ??
									skill.parts[0];
								// Same re-fire guard: the patch always carries the part's
								// default type, so a stray click could otherwise reset the
								// type (review #2).
								if (next.id === value.part) return;
								onFieldChange({
									part: next.id,
									type: defaultTypeIdOf(value.skill, next.id),
								});
							}}
						/>
					</div>
				</>
			)}
			<div
				id="assignment-field-type"
				tabIndex={-1}
				className="flex scroll-mt-24 scroll-mb-28 flex-col gap-1.5 outline-none"
			>
				<span className="text-muted-foreground text-xs">{skill.typeLabel}</span>
				<ChipFilter
					ariaLabel={skill.typeLabel}
					options={part.types.map((entry) => entry.label)}
					value={selectedType?.label ?? ""}
					onChange={(label) => {
						const chosen = part.types.find((entry) => entry.label === label);
						if (chosen) {
							onFieldChange({ type: chosen.id });
						}
					}}
				/>
				{showErrors && errors.type && (
					<p className="text-destructive text-xs">{errors.type}</p>
				)}
			</div>
			<Field
				label="Tiêu đề"
				error={showErrors ? errors.title : undefined}
				htmlFor="assignment-field-title"
			>
				<Input
					id="assignment-field-title"
					className="scroll-mt-24 scroll-mb-28"
					value={value.title}
					onChange={(event) => onFieldChange({ title: event.target.value })}
				/>
			</Field>
			<div className="grid grid-cols-2 gap-5 max-app:grid-cols-1">
				<div className="flex flex-col gap-1.5">
					<span className="text-muted-foreground text-xs">Band mục tiêu</span>
					<ChipFilter
						options={[...ASSIGNMENT_BANDS]}
						value={value.band}
						onChange={(band) => onFieldChange({ band })}
					/>
				</div>
				<Field label="Nguồn đề">
					<Input
						value={value.source}
						onChange={(event) => onFieldChange({ source: event.target.value })}
					/>
				</Field>
			</div>
			{value.skill === "writing" && (
				<div id="assignment-field-prompt" className="scroll-mt-24 scroll-mb-28">
					<Field
						label="Nội dung đề"
						help={part.help}
						error={showErrors ? errors.prompt : undefined}
					>
						<RichTextEditor
							value={value.prompt}
							onChange={(prompt) => onFieldChange({ prompt })}
							placeholder="Dán hoặc soạn đề bài…"
							contentClassName="[&_.ProseMirror]:min-h-42"
						/>
					</Field>
				</div>
			)}
			{(value.skill === "reading" ||
				value.skill === "grammar" ||
				value.skill === "vocabulary") && (
				<div
					id="assignment-field-passage"
					className="scroll-mt-24 scroll-mb-28"
				>
					<Field
						label={
							value.skill === "reading"
								? "Đoạn đọc"
								: "Đoạn đọc / Ngữ cảnh (không bắt buộc)"
						}
						help={part.help}
						error={showErrors ? errors.passage : undefined}
					>
						<RichTextEditor
							value={value.passage}
							onChange={(passage) => onFieldChange({ passage })}
							placeholder="Dán đoạn đọc vào đây…"
							contentClassName="[&_.ProseMirror]:min-h-52"
						/>
					</Field>
				</div>
			)}
			{(value.skill === "reading" ||
				value.skill === "grammar" ||
				value.skill === "vocabulary") && (
				<span className="-mt-3 text-right text-muted-foreground text-xs">
					{wordCount(htmlToPlainText(value.passage))} từ
				</span>
			)}
			{showReadingIllustrationInput && (
				<div
					id="assignment-field-image"
					tabIndex={-1}
					data-testid="composer-reading-illustration-section"
					className="scroll-mt-24 scroll-mb-28 rounded-lg border border-border bg-muted/30 p-3.5 outline-none"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div>
							<p className="font-medium text-foreground text-xs">
								Ảnh minh hoạ bài đọc (tuỳ chọn)
							</p>
							<p className="mt-0.5 text-muted-foreground text-xs">
								Hỗ trợ PNG, JPG, WebP (tối đa 5 MB) hoặc dán link https://
							</p>
						</div>
						{value.imageUrl.trim() && (
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => {
									invalidatePendingUpload();
									setUploadImageError(null);
									onFieldChange({ imageUrl: "" });
								}}
							>
								<Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								Xoá ảnh
							</Button>
						)}
					</div>
					<div className="mt-2.5 flex flex-wrap items-center gap-2">
						<label className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 font-medium text-foreground text-xs transition-colors focus-within:shadow-[var(--focus-ring)] hover:border-primary hover:text-primary">
							<ImageUp className="h-3.5 w-3.5" aria-hidden="true" />
							<span>{uploadingImage ? "Đang tải ảnh…" : "Tải ảnh từ máy"}</span>
							<input
								type="file"
								className="sr-only"
								accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
								disabled={uploadingImage}
								onChange={async (e) => {
									const file = e.target.files?.[0];
									e.target.value = "";
									if (!file) return;
									const requestSeq = ++uploadRequestSeqRef.current;
									setUploadImageError(null);
									setUploadingImage(true);
									try {
										const uploaded = await uploadAssignmentImage(file);
										if (
											uploadRequestSeqRef.current !== requestSeq ||
											!showReadingIllustrationRef.current
										) {
											return;
										}
										onFieldChange({ imageUrl: uploaded.imageUrl });
									} catch (error) {
										if (
											uploadRequestSeqRef.current !== requestSeq ||
											!showReadingIllustrationRef.current
										) {
											return;
										}
										setUploadImageError(
											error instanceof Error
												? error.message
												: "Tải ảnh lên thất bại.",
										);
									} finally {
										if (uploadRequestSeqRef.current === requestSeq) {
											setUploadingImage(false);
										}
									}
								}}
							/>
						</label>
						<Input
							value={value.imageUrl}
							onChange={(e) => {
								invalidatePendingUpload();
								setUploadImageError(null);
								onFieldChange({ imageUrl: e.target.value });
							}}
							placeholder="https://... hoặc tải ảnh từ máy"
							aria-label="Link ảnh minh hoạ bài đọc"
							className="min-w-[220px] flex-1 bg-background"
						/>
					</div>
					{(uploadImageError || (showErrors && errors.imageUrl)) && (
						<p role="alert" className="mt-1.5 text-destructive text-xs">
							{uploadImageError ?? errors.imageUrl}
						</p>
					)}
					{resolveAssignmentImageSrc(value.imageUrl) && (
						<ReadingIllustrationFigure
							imageUrl={value.imageUrl}
							alt={value.title || "Xem trước ảnh minh hoạ bài đọc"}
							className="mb-0"
						/>
					)}
				</div>
			)}
			{value.skill === "listening" && (
				<div
					id="assignment-field-audio"
					tabIndex={-1}
					className="scroll-mt-24 scroll-mb-28 rounded-lg border border-border bg-muted/30 p-3.5 outline-none"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div>
							<p className="font-medium text-foreground text-xs">File nghe</p>
							<p className="mt-0.5 text-muted-foreground text-xs">
								Hỗ trợ MP3, M4A, AAC, WAV, OGG, WebM (tối đa 50 MB)
							</p>
						</div>
						{(value.audioName || hasRealAudio || uploadingAudio) && (
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => {
									cancelPendingAudioUpload();
									setUploadAudioError(null);
									onFieldChange({
										audioFileId: null,
										audioName: "",
										hasSavedAudio: false,
									});
								}}
							>
								Gỡ file
							</Button>
						)}
					</div>
					{showMissingAudioWarning && (
						<div
							role="alert"
							data-testid="composer-missing-audio-warning"
							className="mt-2.5 flex items-start gap-2 rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-foreground text-xs"
						>
							<AlertTriangle
								aria-hidden="true"
								className="mt-0.5 size-4 shrink-0 text-warn"
							/>
							<span>
								Đề nghe này chưa có file âm thanh trên hệ thống — học viên hiện
								không thể nghe. Vui lòng chọn và tải lại file nghe (MP3, WAV,
								M4A…).
							</span>
						</div>
					)}
					<div className="mt-2.5 flex flex-wrap items-center gap-2">
						<label className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 font-medium text-foreground text-xs transition-colors focus-within:shadow-[var(--focus-ring)] hover:border-primary hover:text-primary">
							<AudioLines className="h-3.5 w-3.5" aria-hidden="true" />
							<input
								type="file"
								className="sr-only"
								data-testid="composer-audio-input"
								accept={ASSIGNMENT_AUDIO_ACCEPT}
								disabled={uploadingAudio}
								onChange={async (event) => {
									const file = event.target.files?.[0];
									event.target.value = "";
									if (!file) return;
									cancelPendingAudioUpload();
									const requestSeq = audioUploadSeqRef.current;
									const controller = new AbortController();
									audioAbortRef.current = controller;
									setUploadAudioError(null);
									setUploadingAudio(true);
									setAudioUploadProgress(0);
									onAudioUploadingChangeRef.current?.(true);
									try {
										const uploaded = await uploadAssignmentAudio(file, {
											signal: controller.signal,
											onProgress: (pct) => {
												if (
													audioUploadSeqRef.current === requestSeq &&
													isListeningSkillRef.current
												) {
													setAudioUploadProgress(pct);
												}
											},
										});
										if (
											audioUploadSeqRef.current !== requestSeq ||
											!isListeningSkillRef.current
										) {
											return;
										}
										onFieldChange({
											audioFileId: uploaded.audioFileId,
											audioName: uploaded.audioName,
										});
									} catch (error) {
										if (
											error instanceof DOMException &&
											error.name === "AbortError"
										) {
											return;
										}
										if (
											audioUploadSeqRef.current !== requestSeq ||
											!isListeningSkillRef.current
										) {
											return;
										}
										setUploadAudioError(
											error instanceof Error
												? error.message
												: "Tải file nghe lên thất bại.",
										);
									} finally {
										if (audioUploadSeqRef.current === requestSeq) {
											audioAbortRef.current = null;
											setUploadingAudio(false);
											setAudioUploadProgress(0);
											onAudioUploadingChangeRef.current?.(false);
										}
									}
								}}
							/>
							<span>
								{uploadingAudio
									? `Đang tải file nghe (${audioUploadProgress}%)…`
									: hasRealAudio
										? "Thay file nghe"
										: "Đính file nghe / MP3 hoặc WAV"}
							</span>
						</label>
						{value.audioName ? (
							<span className="truncate font-medium text-foreground text-sm">
								{value.audioName}
							</span>
						) : null}
					</div>
					{uploadingAudio && (
						<div className="mt-2.5 flex items-center gap-2.5">
							<div
								role="progressbar"
								aria-valuemin={0}
								aria-valuemax={100}
								aria-valuenow={audioUploadProgress}
								aria-label="Tiến độ tải file nghe"
								className="h-2 flex-1 overflow-hidden rounded-full bg-muted"
							>
								<div
									className="h-full bg-primary transition-[width] duration-150"
									style={{ width: `${audioUploadProgress}%` }}
								/>
							</div>
							<span className="text-muted-foreground text-xs tabular-nums">
								{audioUploadProgress}%
							</span>
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => {
									cancelPendingAudioUpload();
									setUploadAudioError(null);
								}}
							>
								Huỷ
							</Button>
						</div>
					)}
					{audioPreviewSrc && (
						<div className="mt-2.5">
							{/* biome-ignore lint/a11y/useMediaCaption: Listening audio preview has no caption track */}
							<audio
								controls
								preload="metadata"
								src={audioPreviewSrc}
								aria-label="Nghe thử file nghe"
								className="w-full"
								data-testid="composer-listening-audio-player"
							/>
						</div>
					)}
					<p className="mt-1.5 text-[11px] text-muted-foreground">
						{hasRealAudio
							? "Sẽ phát cho học viên khi được giao"
							: "Section này khoảng 8–10 phút"}
					</p>
					{(uploadAudioError || (showErrors && errors.audioName)) && (
						<p role="alert" className="mt-1 text-destructive text-xs">
							{uploadAudioError ?? errors.audioName}
						</p>
					)}
				</div>
			)}
			{isAuto && (
				<div
					id="assignment-field-questions"
					tabIndex={-1}
					className="scroll-mt-24 scroll-mb-28 outline-none"
				>
					<QuestionKeyEditor
						skill={value.skill}
						partId={value.part}
						typeId={value.type}
						intro={value.intro}
						items={value.items}
						showErrors={showErrors}
						status={status}
						imageUrl={value.imageUrl}
						optionBank={value.optionBank}
						imageUrlError={showErrors ? errors.imageUrl : undefined}
						optionBankError={showErrors ? errors.optionBank : undefined}
						questionsError={showErrors ? errors.questions : undefined}
						onIntroChange={(intro) => onFieldChange({ intro })}
						onImageUrlChange={(imageUrl) => onFieldChange({ imageUrl })}
						onItemsChange={(items) => onFieldChange({ items })}
						onBankChange={(optionBank) => onFieldChange({ optionBank })}
						imageId="assignment-field-image"
						showExplanation
					/>
				</div>
			)}
			{isAuto &&
				(allowWriting ?? !lockPart) &&
				(activeWriting && activeWritingPart && activeWritingType ? (
					<div
						className="flex flex-col gap-3 rounded-lg border border-border bg-muted/20 p-4"
						data-testid="composer-writing-section"
					>
						<div className="flex items-center justify-between gap-2">
							<div>
								<p className="font-semibold text-foreground text-sm">
									Phần Writing đi kèm
								</p>
								<p className="text-muted-foreground text-xs">
									Học viên viết bài tự luận sau khi làm câu hỏi trắc nghiệm.
								</p>
							</div>
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onFieldChange({ writing: null })}
							>
								Bỏ phần Writing
							</Button>
						</div>
						<div className="flex flex-col gap-1.5">
							<span className="text-muted-foreground text-xs">
								{writingSpec.partLabel}
							</span>
							<ChipFilter
								ariaLabel={`${writingSpec.partLabel} Writing`}
								options={writingSpec.parts.map((entry) => entry.label)}
								value={activeWritingPart.label}
								onChange={(label) => {
									const next =
										writingSpec.parts.find((entry) => entry.label === label) ??
										writingSpec.parts[0];
									if (next.id === activeWriting.part) return;
									onFieldChange({
										writing: {
											part: next.id,
											type:
												defaultTypeIdOf("writing", next.id) || next.types[0].id,
											prompt: activeWriting.prompt,
										},
									});
								}}
							/>
						</div>
						<div className="flex flex-col gap-1.5">
							<span className="text-muted-foreground text-xs">
								{writingSpec.typeLabel}
							</span>
							<ChipFilter
								ariaLabel={`${writingSpec.typeLabel} Writing`}
								options={activeWritingPart.types.map((entry) => entry.label)}
								value={activeWritingType.label}
								onChange={(label) =>
									onFieldChange({
										writing: {
											...activeWriting,
											type:
												activeWritingPart.types.find(
													(entry) => entry.label === label,
												)?.id ?? activeWritingPart.types[0].id,
										},
									})
								}
							/>
						</div>
						<div
							id="assignment-field-writing-prompt"
							className="scroll-mt-24 scroll-mb-28"
						>
							<Field
								label="Đề bài phần Writing"
								help={activeWritingPart.help}
								error={showErrors ? errors.writingPrompt : undefined}
							>
								<RichTextEditor
									value={activeWriting.prompt}
									onChange={(prompt) =>
										onFieldChange({
											writing: { ...activeWriting, prompt },
										})
									}
									placeholder="Dán hoặc soạn đề Writing…"
									contentClassName="[&_.ProseMirror]:min-h-36"
								/>
							</Field>
						</div>
						<span className="-mt-2 text-right text-muted-foreground text-xs">
							{wordCount(htmlToPlainText(activeWriting.prompt))} từ
						</span>
					</div>
				) : (
					<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border border-dashed bg-muted/30 px-4 py-3">
						<div>
							<p className="font-medium text-foreground text-sm">
								Gộp thêm phần Writing (tuỳ chọn)
							</p>
							<p className="text-muted-foreground text-xs">
								Giao trắc nghiệm và tự luận Writing trong cùng một bài tập.
							</p>
						</div>
						<Button
							type="button"
							variant="secondary"
							size="sm"
							onClick={() =>
								onFieldChange({
									writing: { part: "task2", type: "discuss", prompt: "" },
								})
							}
						>
							Thêm phần Writing
						</Button>
					</div>
				))}
			{value.skill === "listening" && (
				<Field
					label="Transcript (chỉ giáo viên)"
					help="Dán lời thoại để đối chiếu khi chấm."
				>
					<RichTextEditor
						value={value.transcript}
						onChange={(transcript) => onFieldChange({ transcript })}
						placeholder="Dán lời thoại…"
						contentClassName="[&_.ProseMirror]:min-h-32"
					/>
				</Field>
			)}
			{value.skill === "speaking" &&
				(isCue ? (
					<>
						<Field
							label="Chủ đề cue card"
							error={showErrors ? errors.cueTopic : undefined}
							htmlFor="assignment-field-cueTopic"
						>
							<Input
								id="assignment-field-cueTopic"
								className="scroll-mt-24 scroll-mb-28"
								value={value.cueTopic}
								onChange={(event) =>
									onFieldChange({ cueTopic: event.target.value })
								}
							/>
						</Field>
						<Field label="You should say">
							<Textarea
								value={value.cuePoints}
								onChange={(event) =>
									onFieldChange({ cuePoints: event.target.value })
								}
							/>
						</Field>
					</>
				) : (
					<div
						id="assignment-field-prompt"
						className="scroll-mt-24 scroll-mb-28"
					>
						<Field
							label="Câu hỏi giám khảo"
							help={part.help}
							error={showErrors ? errors.prompt : undefined}
						>
							<RichTextEditor
								value={value.prompt}
								onChange={(prompt) => onFieldChange({ prompt })}
								placeholder="Soạn câu hỏi giám khảo…"
								contentClassName="[&_.ProseMirror]:min-h-42"
							/>
						</Field>
					</div>
				))}
			{value.skill === "speaking" && (
				<div
					id="assignment-field-wordBank"
					className="scroll-mt-24 scroll-mb-28"
				>
					<SpeakingWordBankEditor
						id="assignment-field-wordBank-input"
						value={value.wordBank}
						onChange={(wordBank) => onFieldChange({ wordBank })}
						error={showErrors ? errors.wordBank : undefined}
					/>
				</div>
			)}
			<Field
				label="Hướng dẫn thêm (không bắt buộc)"
				help={
					value.skill === "speaking"
						? "Hiển thị cho học viên (dòng bắt đầu bằng Answer key:, Đáp án:, Hướng dẫn chấm: hoặc Teacher's note: sẽ tự ẩn). Chunks gợi ý nên nhập ở Word Bank phía trên."
						: undefined
				}
			>
				<RichTextEditor
					value={value.note}
					onChange={(note) => onFieldChange({ note })}
					placeholder="Ghi chú thêm cho học viên…"
					contentClassName="[&_.ProseMirror]:min-h-22"
				/>
			</Field>
			{isAuto && (
				<span className="text-right text-muted-foreground text-xs">
					{value.items.length} câu ·{" "}
					{value.items.filter((item) => item.answer.trim()).length}/
					{value.items.length} đáp án đã khóa
				</span>
			)}
		</Card>
	);
}
