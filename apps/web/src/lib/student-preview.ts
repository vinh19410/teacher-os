import {
	type AssignmentQuestion,
	isAssignmentImageUrl,
	type StudentQuizGroup,
	type StudyPackItemDetailView,
	sanitizeStudentDisplayTitle,
} from "@teacher-os/api/contracts";
import { sanitizeAnswerSetKeys } from "@teacher-os/api/lib/grade-quiz";
import { readShadowingTiming } from "@teacher-os/api/lib/shadowing";
import {
	buildStudentQuizContent,
	type StudentQuizContentInput,
} from "@teacher-os/api/lib/student-quiz-content";
import { isLibraryImageBasedType } from "@teacher-os/api/library-contracts";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import type { QuizTakeDetail } from "@teacher-os/ui/lib/quiz-take-model";
import {
	isAutoSkill,
	type QuestionItem,
} from "@/components/assignments/assignment-presets";
import type { PreviewDraft } from "@/lib/assignment-preview-draft";
import { isValidPin } from "@/lib/image-pin";
import type { AssignmentPrompt } from "@/lib/mock-data";
import { PORTAL } from "@/lib/portal";
import {
	assignmentPromptAudioUrl,
	assignmentTempAudioUrl,
} from "@/lib/repos/assignment-audio";

/** Một đề đã dựng đúng như payload học viên nhận, kèm phần chỉ dùng sau khi nộp thử. */
export interface StudentPreview {
	/** Đổi khi nguồn đề hoặc nội dung đổi; bài làm thử reset theo khóa này. */
	key: string;
	/** Nội dung học viên thấy. Không có đáp án. */
	detail: QuizTakeDetail;
	/** Câu hỏi còn đáp án, cùng thứ tự với `detail.questions`. Chỉ dùng để chấm thử. */
	fullQuestions: AssignmentQuestion[];
	/** Ghi chú và transcript chỉ hiện sau khi nộp thử. */
	note: string;
	transcript: string;
}

/** Item soạn/draft có thể thiếu field ở runtime (JSON cũ) — ép về contract
 * với cùng rule như `parseQuizQuestions`/`parsePin` phía server. Câu có stem
 * rỗng được giữ lại vì học viên cũng thấy câu đó. */
function normalizeQuestion(item: QuestionItem): AssignmentQuestion {
	return {
		stem: typeof item.stem === "string" ? item.stem : "",
		opts: Array.isArray(item.opts)
			? item.opts.filter(
					(option): option is string => typeof option === "string",
				)
			: null,
		answer: typeof item.answer === "string" ? item.answer : "",
		alts: typeof item.alts === "string" ? item.alts : "",
		type: typeof item.type === "string" && item.type !== "" ? item.type : null,
		pin: isValidPin(item.pin) ? item.pin : null,
		...(typeof item.answerSet === "string" && item.answerSet.trim() !== ""
			? { answerSet: item.answerSet.trim() }
			: {}),
		...(typeof item.translation === "string" && item.translation.trim() !== ""
			? { translation: item.translation }
			: {}),
		...(typeof item.explanation === "string" &&
		!isEmptyRichText(item.explanation)
			? { explanation: item.explanation }
			: {}),
		...readShadowingTiming(item),
	};
}

/** Khu chủ trung tâm không mở khung YouTube trong CSP: bài ở đó nghe bằng MP3. */
function previewVideo(youtubeId: string | null | undefined): string | null {
	return PORTAL === "center" ? null : (youtubeId ?? null);
}

function buildStudentPreview({
	sourceId,
	title,
	transcript,
	questions,
	...content
}: Omit<StudentQuizContentInput, "questions"> & {
	sourceId: string;
	title: string;
	transcript: string;
	questions: readonly QuestionItem[];
}): StudentPreview {
	const fullQuestions = sanitizeAnswerSetKeys(
		// Trang soạn giữ sẵn hàng câu hỏi trống cả khi đề là Writing/Speaking.
		isAutoSkill(content.skill) ? questions.map(normalizeQuestion) : [],
	);
	const detail: QuizTakeDetail = {
		title: sanitizeStudentDisplayTitle(title, content.classType),
		...buildStudentQuizContent({ ...content, questions: fullQuestions }),
	};
	return {
		// Gồm cả đáp án: sửa đáp án rồi xem lại phải chấm theo đáp án mới.
		key: JSON.stringify([sourceId, detail, fullQuestions]),
		detail,
		fullQuestions,
		note: content.note,
		transcript,
	};
}

/**
 * Đề reading thông thường giữ nguyên ảnh minh hoạ hợp lệ (`https://`,
 * `/public/library-images/...`, `/study-pack-images/...`); URL `https://` còn
 * sót khi giáo viên chuyển từ dạng `diagram`/`map` sang non-reading/non-image
 * phải bị lọc bỏ ở preview draft (#269).
 */
export function sanitizeComposerDraftImageUrl(
	draft: PreviewDraft,
): PreviewDraft {
	const raw = draft.imageUrl?.trim() ?? "";
	if (!raw) return draft;
	const skillId = draft.skill ?? "writing";
	const typeId = draft.type ?? draft.genre ?? "discuss";
	const hasImageBasedType =
		isLibraryImageBasedType(skillId, typeId) ||
		(draft.items ?? []).some(
			(item) =>
				Boolean(item.type) && isLibraryImageBasedType(skillId, item.type ?? ""),
		);
	if (hasImageBasedType) return draft;
	if (skillId === "reading" && isAssignmentImageUrl(raw)) return draft;
	return { ...draft, imageUrl: "" };
}

/** File nghe của bản nháp: file vừa tải lên, hoặc file đã lưu cùng đề. */
export function previewAudioUrl(draft: PreviewDraft): string | null {
	const tempFileId = draft.audioFileId?.trim();
	if (tempFileId) return assignmentTempAudioUrl(tempFileId);
	const savedPromptId = draft.savedPromptId ?? draft.promptId;
	// `null` nghĩa là giáo viên đã gỡ file đã lưu.
	return draft.audioFileId !== null && draft.hasSavedAudio && savedPromptId
		? assignmentPromptAudioUrl(savedPromptId)
		: null;
}

export function previewFromDraft(
	draft: PreviewDraft,
	classType?: string | null,
): StudentPreview {
	return buildStudentPreview({
		sourceId: draft.savedPromptId ?? draft.promptId ?? "draft",
		title: draft.title,
		transcript: draft.transcript ?? "",
		skill: draft.skill ?? "writing",
		part: draft.part ?? draft.task,
		type: draft.type ?? draft.genre ?? "discuss",
		band: draft.band,
		level: draft.level,
		intro: draft.intro ?? "",
		prompt: draft.prompt,
		passage: draft.passage ?? "",
		cueTopic: draft.cueTopic ?? "",
		cuePoints: draft.cuePoints ?? "",
		audioName: draft.audioName ?? "",
		hasAudio: Boolean(
			draft.audioFileId || (draft.hasSavedAudio && draft.audioFileId !== null),
		),
		imageUrl: draft.imageUrl ?? "",
		youtubeId: previewVideo(draft.youtubeId),
		optionBank: draft.optionBank ?? [],
		wordBank: draft.wordBank ?? [],
		note: draft.note,
		questions: draft.items ?? [],
		// Đề trong ngân hàng của giáo viên không có nhóm câu; chỉ đề thư viện có.
		groups: [],
		writing: draft.writing ?? null,
		classType,
	});
}

/** Đề đã lưu trong ngân hàng, ở cùng hình dạng với bản nháp đang soạn. */
export function previewDraftFromPrompt(prompt: AssignmentPrompt): PreviewDraft {
	return {
		task: prompt.task,
		genre: prompt.genre,
		title: prompt.title,
		band: prompt.band,
		level: prompt.level,
		source: prompt.source,
		prompt: prompt.prompt,
		note: prompt.note ?? "",
		status: prompt.status,
		skill: prompt.skill,
		part: prompt.part,
		type: prompt.type,
		passage: prompt.passage,
		intro: prompt.intro,
		transcript: prompt.transcript,
		cueTopic: prompt.cueTopic,
		cuePoints: prompt.cuePoints,
		audioName: prompt.audioName,
		hasSavedAudio: Boolean(prompt.hasAudio || prompt.audioUrl?.trim()),
		savedPromptId: prompt.id,
		imageUrl: prompt.imageUrl,
		youtubeId: prompt.youtubeId,
		optionBank: prompt.optionBank,
		wordBank: prompt.wordBank ?? [],
		items: prompt.questions,
		writing: prompt.writing ?? null,
	};
}

export function previewFromPrompt(
	prompt: AssignmentPrompt,
	classType?: string | null,
): StudentPreview {
	return previewFromDraft(previewDraftFromPrompt(prompt), classType);
}

export function previewFromPackItem(
	packId: string,
	item: StudyPackItemDetailView,
): StudentPreview {
	const groups: StudentQuizGroup[] = (item.groups ?? []).map((group) => ({
		id: group.id,
		type: group.type,
		instruction: group.instruction,
		startIndex: group.startIndex,
		count: group.count,
		optionBank: [...group.optionBank],
		answersInline: group.answersInline,
		splitContent: group.splitContent,
		dragDrop: group.dragDrop,
	}));
	return buildStudentPreview({
		sourceId: `${packId}:${item.id}`,
		title: item.title,
		transcript: item.transcript,
		skill: item.skill,
		part: item.part,
		type: item.type,
		band: item.band,
		level: item.level,
		intro: item.intro,
		prompt: item.prompt,
		passage: item.passage,
		cueTopic: "",
		cuePoints: "",
		audioName: item.audioName,
		hasAudio: item.hasAudio,
		imageUrl: item.imageUrl,
		youtubeId: previewVideo(item.youtubeId),
		optionBank: item.optionBank,
		wordBank: [],
		note: item.exerciseNote,
		questions: item.questions,
		groups,
		writing: null,
	});
}
