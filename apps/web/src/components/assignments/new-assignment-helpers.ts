import {
	DEFAULT_ASSIGNMENT_BAND,
	isAssignmentImageUrl,
	isExternalAssignmentImageUrl,
} from "@teacher-os/api/contracts";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import {
	isAutoSkill,
	isImageBased,
} from "@/components/assignments/assignment-presets";
import {
	clozeStemIssue,
	imagePinIssue,
	invalidMcqChoiceIssue,
	optionBankIssue,
	wordBankIssue,
} from "@/components/assignments/composer-transitions";
import type { ComposerValue } from "@/components/assignments/prompt-composer";
import type { PreviewDraft } from "@/lib/assignment-preview-draft";
import type { AssignmentPrompt } from "@/lib/mock-data";
import {
	normalizeDraftItems,
	normalizeLegacyRichText,
} from "@/lib/rich-text-legacy";

export type MissingRequirement = {
	id: string;
	label: string;
	fieldId?: string;
};

export function hasComposerListeningAudio(
	value: Pick<ComposerValue, "audioFileId" | "hasSavedAudio">,
): boolean {
	if (
		typeof value.audioFileId === "string" &&
		value.audioFileId.trim().length > 0
	) {
		return true;
	}
	if (value.audioFileId === null) {
		return false;
	}
	return Boolean(value.hasSavedAudio);
}

function countAnswers(value: ComposerValue) {
	return value.items.filter((item) => item.answer.trim()).length;
}

function hasCoreContent(value: ComposerValue) {
	if (!value.title.trim()) return false;
	if (value.skill === "writing") return !isEmptyRichText(value.prompt);
	if (
		isAutoSkill(value.skill) &&
		value.writing != null &&
		isEmptyRichText(value.writing.prompt)
	)
		return false;
	if (value.skill === "reading")
		return (
			!isEmptyRichText(value.passage) &&
			value.items.some((item) => item.stem.trim())
		);
	if (
		value.skill === "listening" ||
		value.skill === "grammar" ||
		value.skill === "vocabulary"
	)
		return value.items.some((item) => item.stem.trim().length > 0);
	return value.part === "part2"
		? !!value.cueTopic.trim()
		: !isEmptyRichText(value.prompt);
}

export function missingRequirementsFor(
	value: ComposerValue,
	status: "draft" | "ready",
): MissingRequirement[] {
	const missing: MissingRequirement[] = [];

	// 1. Dạng đề (chỉ bắt buộc khi status === "ready")
	if (status === "ready" && !value.type.trim()) {
		missing.push({
			id: "type",
			label: "Chọn dạng đề trước khi lưu sẵn sàng giao.",
			fieldId: "assignment-field-type",
		});
	}

	// 2. Tiêu đề bài tập
	if (!value.title.trim()) {
		missing.push({
			id: "title",
			label: "Nhập tiêu đề bài tập.",
			fieldId: "assignment-field-title",
		});
	}

	// 3. Nội dung đề / bài đọc / cueTopic
	if (value.skill === "writing") {
		if (isEmptyRichText(value.prompt)) {
			missing.push({
				id: "prompt",
				label: "Dán hoặc soạn đề trước khi lưu.",
				fieldId: "assignment-field-prompt",
			});
		}
	} else if (value.skill === "reading") {
		if (isEmptyRichText(value.passage)) {
			missing.push({
				id: "passage",
				label: "Nhập đoạn đọc.",
				fieldId: "assignment-field-passage",
			});
		}
		if (!value.items.some((item) => item.stem.trim())) {
			missing.push({
				id: "reading-questions",
				label: "Thêm ít nhất 1 câu hỏi có nội dung.",
				fieldId: "assignment-field-questions",
			});
		}
	} else if (
		value.skill === "listening" ||
		value.skill === "grammar" ||
		value.skill === "vocabulary"
	) {
		if (!value.items.some((item) => item.stem.trim().length > 0)) {
			missing.push({
				id: "auto-questions",
				label: "Thêm ít nhất 1 câu hỏi có nội dung.",
				fieldId: "assignment-field-questions",
			});
		}
	} else if (value.skill === "speaking") {
		if (value.part === "part2") {
			if (!value.cueTopic.trim()) {
				missing.push({
					id: "cueTopic",
					label: "Nhập chủ đề cue card.",
					fieldId: "assignment-field-cueTopic",
				});
			}
		} else if (isEmptyRichText(value.prompt)) {
			missing.push({
				id: "prompt",
				label: "Dán hoặc soạn đề trước khi lưu.",
				fieldId: "assignment-field-prompt",
			});
		}
	}

	// Phần Writing đi kèm trong bài gộp (isAutoSkill)
	if (
		isAutoSkill(value.skill) &&
		value.writing != null &&
		isEmptyRichText(value.writing.prompt)
	) {
		missing.push({
			id: "writingPrompt",
			label: "Dán hoặc soạn đề phần Writing trước khi lưu.",
			fieldId: "assignment-field-writing-prompt",
		});
	}

	// 4. File nghe
	if (
		value.skill === "listening" &&
		status === "ready" &&
		!hasComposerListeningAudio(value)
	) {
		missing.push({
			id: "audioName",
			label: "Đính file nghe (MP3, WAV, M4A…).",
			fieldId: "assignment-field-audio",
		});
	}

	// 5. Ảnh minh họa
	const trimmedImageUrl = value.imageUrl.trim();
	if (isImageBased(value.skill, value.type)) {
		if (trimmedImageUrl && !isExternalAssignmentImageUrl(trimmedImageUrl)) {
			missing.push({
				id: "imageUrl",
				label: "Chỉ nhận link ảnh https (tối đa 500 ký tự).",
				fieldId: "assignment-field-image",
			});
		} else if (status === "ready" && !trimmedImageUrl) {
			missing.push({
				id: "imageUrl",
				label: "Dán link ảnh (https) trước khi lưu.",
				fieldId: "assignment-field-image",
			});
		}
	} else if (
		value.skill === "reading" &&
		trimmedImageUrl &&
		!isAssignmentImageUrl(trimmedImageUrl)
	) {
		missing.push({
			id: "imageUrl",
			label: "Chỉ nhận link ảnh https hoặc ảnh đã tải lên (tối đa 500 ký tự).",
			fieldId: "assignment-field-image",
		});
	}

	// 6. Ngân hàng từ / Lỗi cú pháp câu hỏi / Ghim nhãn ảnh
	const bankIssue = optionBankIssue(value, status);
	if (bankIssue) {
		missing.push({
			id: "optionBank",
			label: bankIssue,
			fieldId: "assignment-field-questions",
		});
	}

	const wbIssue = wordBankIssue(value);
	if (wbIssue) {
		missing.push({
			id: "wordBank",
			label: wbIssue,
			fieldId: "assignment-field-wordBank",
		});
	}

	const stemIssue = clozeStemIssue(value, status);
	if (stemIssue) {
		missing.push({
			id: "questions-stem",
			label: stemIssue,
			fieldId: "assignment-field-questions",
		});
	}

	const pinIssue = value.imageUrl.trim() ? imagePinIssue(value, status) : null;
	if (pinIssue && !stemIssue) {
		missing.push({
			id: "questions-pin",
			label: pinIssue,
			fieldId: "assignment-field-questions",
		});
	}

	// 7. Đáp án chấm tự động
	const choiceIssue = invalidMcqChoiceIssue(value);
	if (choiceIssue) {
		missing.push({
			id: "answers-choice",
			label: choiceIssue,
			fieldId: "assignment-field-questions",
		});
	}
	if (
		isAutoSkill(value.skill) &&
		status === "ready" &&
		countAnswers(value) !== value.items.length
	) {
		missing.push({
			id: "answers",
			label: "Khóa đáp án đúng cho mọi câu trước khi lưu sẵn sàng giao.",
			fieldId: "assignment-field-questions",
		});
	}

	return missing;
}

export function actionCopyFor(value: ComposerValue, status: "draft" | "ready") {
	const auto = isAutoSkill(value.skill);
	if (!value.title.trim())
		return {
			title: "Đặt tên đề rồi lưu vào ngân hàng.",
			sub: "Chưa giao lớp.",
		};
	if (status === "ready" && !value.type.trim())
		return {
			title: "Chưa chọn dạng đề",
			sub: "Chọn dạng đề trước khi lưu sẵn sàng giao.",
		};
	if (
		value.skill === "listening" &&
		status === "ready" &&
		!hasComposerListeningAudio(value)
	)
		return {
			title: "Thiếu file nghe",
			sub: "Đính file nghe trước khi lưu sẵn sàng giao.",
		};
	if (
		isImageBased(value.skill, value.type) &&
		value.imageUrl.trim() &&
		!isExternalAssignmentImageUrl(value.imageUrl)
	)
		return {
			title: "Link ảnh chưa hợp lệ",
			sub: "Ảnh chỉ nhận link https (tối đa 500 ký tự). Sửa link trước khi lưu.",
		};
	if (
		value.skill === "reading" &&
		value.imageUrl.trim() &&
		!isAssignmentImageUrl(value.imageUrl)
	)
		return {
			title: "Link ảnh chưa hợp lệ",
			sub: "Ảnh chỉ nhận link https (tối đa 500 ký tự) hoặc ảnh tải lên hợp lệ. Sửa link trước khi lưu.",
		};
	// Phase-04 FR2 mirror: image-based pairs (reading diagram + listening map,
	// skill-qualified) gate ready on the image AND per-question pins.
	const pinIssue = imagePinIssue(value, status);
	if (pinIssue)
		return {
			title: "Thiếu ảnh hoặc ghim nhãn",
			sub: pinIssue,
		};
	// Phase-02 FR2/FR3 mirror: the option-bank rules surface as one message —
	// the same text the bank panel and the save gate show.
	const bankIssue = optionBankIssue(value, status);
	if (bankIssue)
		return {
			title: "Ngân hàng lựa chọn chưa đạt",
			sub: bankIssue,
		};
	const wbIssue = wordBankIssue(value);
	if (wbIssue)
		return {
			title: "Word Bank chưa hợp lệ",
			sub: wbIssue,
		};
	// Phase-03 FR7 mirror: marker count + caps block with the row message.
	const stemIssue = clozeStemIssue(value, status);
	if (stemIssue)
		return {
			title: "Câu hỏi chưa hợp lệ",
			sub: stemIssue,
		};
	const choiceIssue = invalidMcqChoiceIssue(value);
	if (choiceIssue)
		return {
			title: "Đáp án trắc nghiệm chưa hợp lệ",
			sub: choiceIssue,
		};
	if (auto && status === "ready" && countAnswers(value) !== value.items.length)
		return {
			title: "Thiếu đáp án chấm tự động",
			sub: "Khóa đáp án đúng cho mọi câu trước khi lưu sẵn sàng giao.",
		};
	if (auto && value.writing != null && isEmptyRichText(value.writing.prompt))
		return {
			title: "Thiếu đề phần Writing",
			sub: "Nhập nội dung đề cho phần Writing đi kèm hoặc bỏ phần Writing.",
		};
	if (!hasCoreContent(value))
		return {
			title: "Thiếu nội dung đề",
			sub: "Soạn xong rồi lưu vào ngân hàng. Chưa giao lớp.",
		};
	if (status === "draft")
		return {
			title: "Lưu bản nháp",
			sub:
				auto && countAnswers(value) !== value.items.length
					? "Bản nháp chưa đủ đáp án — chưa chấm tự động được."
					: "Bản nháp chưa hiện khi giao từ trang Lớp học.",
		};
	return {
		title: "Sẵn sàng lưu vào ngân hàng",
		sub: auto
			? `${countAnswers(value)}/${value.items.length} đáp án đã khóa. Chưa giao lớp.`
			: "Chưa giao lớp. Giao sau ở trang Lớp học.",
	};
}

/** Snapshot for the preview page (sessionStorage handoff). Includes
 * `transcript` — the preview round trip must never drop it (phase-01 FR6) —
 * and `optionBank` (phase-02 FR7, same rule). */
export function previewDraftFrom(
	value: ComposerValue,
	status: "draft" | "ready",
): PreviewDraft {
	return {
		task: value.part,
		genre: value.type,
		skill: value.skill,
		part: value.part,
		type: value.type,
		title: value.title,
		band: value.band,
		source: value.source,
		prompt: value.prompt,
		passage: value.passage,
		intro: value.intro,
		transcript: value.transcript,
		cueTopic: value.cueTopic,
		cuePoints: value.cuePoints,
		audioName: value.audioName,
		...(value.audioFileId !== undefined
			? { audioFileId: value.audioFileId }
			: {}),
		...(value.hasSavedAudio !== undefined
			? { hasSavedAudio: value.hasSavedAudio }
			: {}),
		...(value.savedPromptId !== undefined
			? { savedPromptId: value.savedPromptId }
			: {}),
		imageUrl: value.imageUrl,
		optionBank: value.optionBank,
		wordBank: value.wordBank,
		items: value.items,
		note: value.note,
		status,
		writing: value.writing ?? null,
	};
}

export function promptToComposerValue(prompt: AssignmentPrompt): ComposerValue {
	const restore = (text: string | undefined) =>
		normalizeLegacyRichText(text ?? "");
	return {
		skill: prompt.skill ?? "writing",
		part: prompt.part ?? prompt.task ?? "task2",
		type: prompt.type ?? prompt.genre ?? "",
		title: prompt.title ?? "",
		band: prompt.band || DEFAULT_ASSIGNMENT_BAND,
		source: prompt.source ?? "",
		prompt: restore(prompt.prompt),
		passage: restore(prompt.passage),
		intro: restore(prompt.intro),
		transcript: restore(prompt.transcript),
		note: restore(prompt.note),
		cueTopic: prompt.cueTopic ?? "",
		cuePoints: prompt.cuePoints ?? "",
		audioName: prompt.audioName ?? "",
		audioFileId: undefined,
		hasSavedAudio: Boolean(prompt.hasAudio || prompt.audioUrl?.trim()),
		savedPromptId: prompt.id,
		imageUrl: prompt.imageUrl ?? "",
		optionBank: prompt.optionBank ?? [],
		wordBank: prompt.wordBank ?? [],
		items: normalizeDraftItems(prompt.questions ?? []),
		writing: prompt.writing
			? {
					...prompt.writing,
					prompt: restore(prompt.writing.prompt),
				}
			: null,
	};
}

export function missingRequirementsForPrompt(
	prompt: AssignmentPrompt,
	status: "draft" | "ready",
): MissingRequirement[] {
	return missingRequirementsFor(promptToComposerValue(prompt), status);
}
