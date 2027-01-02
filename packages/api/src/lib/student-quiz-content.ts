import {
	type AssignmentQuestion,
	classTypeUsesBand,
	resolveStudentQuizLevel,
	type StudentQuizDetail,
	type StudentQuizGroup,
} from "../contracts";
import { inferQuestionTypes } from "./infer-question-types";
import { resolveShadowingMedia } from "./shadowing";
import { stripSpeakingAnswerKeyLines } from "./speaking-word-bank";

/** Phần nội dung đề trong `StudentQuizDetail` — không gồm định danh lượt giao,
 * hạn nộp và lượt làm bài. */
export type StudentQuizContent = Pick<
	StudentQuizDetail,
	| "skill"
	| "part"
	| "type"
	| "band"
	| "level"
	| "intro"
	| "prompt"
	| "passage"
	| "cueTopic"
	| "cuePoints"
	| "audioName"
	| "hasAudio"
	| "youtubeId"
	| "imageUrl"
	| "optionBank"
	| "wordBank"
	| "note"
	| "questions"
	| "groups"
	| "writing"
>;

export interface StudentQuizContentInput {
	skill: string;
	part: string;
	type: string;
	band: string;
	level?: string | null;
	intro: string;
	prompt: string;
	passage: string;
	cueTopic: string;
	cuePoints: string;
	audioName: string;
	hasAudio: boolean;
	youtubeId?: string | null;
	imageUrl: string;
	optionBank: string[];
	wordBank: string[];
	note: string;
	/** Câu hỏi còn đủ đáp án — hàm này bỏ đáp án trước khi trả ra. */
	questions: readonly AssignmentQuestion[];
	groups: StudentQuizGroup[];
	writing: { part: string; type: string; prompt: string } | null;
	/** Loại lớp nhận bài; lớp giao tiếp không hiện band và cấp độ. */
	classType?: string | null;
}

/**
 * Nội dung đề đúng như học viên nhận khi làm bài. Route
 * `GET /api/student/assignments/:id/quiz` và bản xem trước của giáo viên cùng
 * gọi hàm này, nên hai bên luôn hiện cùng một đề. Đáp án, đáp án thay thế,
 * giải thích và ghi chú của đề tự chấm không bao giờ có trong kết quả.
 */
export function buildStudentQuizContent(
	input: StudentQuizContentInput,
): StudentQuizContent {
	const isSpeaking = input.skill === "speaking";
	const level = resolveStudentQuizLevel(input.level, input.classType);
	// Type hiệu dụng của câu: type riêng (đề trộn dạng) ?? type đề. Câu không
	// khai type trong đề điền chữ mà đáp án là T/F/NG (hoặc Y/N/NG) được suy ra
	// tfng/ynng để học viên có lựa chọn.
	const types = inferQuestionTypes(input.questions, input.type);
	const { timings, youtubeId } = resolveShadowingMedia(
		input.questions.map((question, index) => ({
			...question,
			type: types[index],
		})),
		input.type,
		input.youtubeId,
	);
	return {
		skill: input.skill,
		part: input.part,
		type: input.type,
		band: classTypeUsesBand(input.classType) ? input.band : "",
		...(level ? { level } : {}),
		intro: isSpeaking ? stripSpeakingAnswerKeyLines(input.intro) : input.intro,
		prompt: input.prompt,
		passage: input.passage,
		cueTopic: input.cueTopic,
		cuePoints: input.cuePoints,
		audioName: input.audioName,
		...(input.hasAudio ? { hasAudio: true } : {}),
		...(youtubeId ? { youtubeId } : {}),
		imageUrl: input.imageUrl,
		optionBank: input.optionBank,
		...(isSpeaking && input.wordBank.length > 0
			? { wordBank: input.wordBank }
			: {}),
		// Speaking không có đáp án nên "Hướng dẫn thêm" là hướng dẫn cho học
		// viên. Kỹ năng khác giữ kín ghi chú tới sau khi nộp.
		...(isSpeaking ? { note: stripSpeakingAnswerKeyLines(input.note) } : {}),
		questions: input.questions.map((question, index) => ({
			stem: question.stem,
			opts: question.opts,
			type: types[index] ?? input.type,
			pin: question.pin ?? null,
			...(question.answerSet ? { answerSet: question.answerSet } : {}),
			...(question.translation ? { translation: question.translation } : {}),
			...(timings[index] ?? {}),
		})),
		...(input.groups.length > 0 ? { groups: input.groups } : {}),
		...(input.writing ? { writing: input.writing } : {}),
	};
}
