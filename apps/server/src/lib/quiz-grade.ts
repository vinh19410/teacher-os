import {
	type QuizAttemptGrade,
	speakingCommunicationScoresSchema,
	speakingGradeScoresSchema,
	writingCommunicationScoresSchema,
	writingGradeScoresSchema,
} from "@teacher-os/api/contracts";
import {
	type GradableSkill,
	type GradingScale,
	overallScoreForScale,
} from "@teacher-os/api/lib/ielts-band";

/** Cột grade_* → wire; null khi chưa chấm (thiếu scores hoặc gradedAt). */
export function toQuizAttemptGrade(row: {
	gradeScores: Record<string, number> | null;
	gradeScale?: string | null;
	gradeFeedback: string;
	gradedAt: Date | null;
	feedbackAudioKey?: string | null;
	feedbackAudioType?: string | null;
	feedbackAudioSize?: number | null;
	feedbackAudioDurationSec?: number | null;
	feedbackAudioUploadedAt?: Date | null;
}): QuizAttemptGrade | null {
	if (!row.gradeScores || !row.gradedAt) return null;
	const values = Object.values(row.gradeScores);
	if (values.length === 0) return null;
	const scale: GradingScale =
		row.gradeScale === "communication_100" ? "communication_100" : "ielts";
	const hasAudio =
		typeof row.feedbackAudioKey === "string" && row.feedbackAudioKey.length > 0;
	return {
		scores: row.gradeScores,
		band: overallScoreForScale(values, scale),
		feedback: row.gradeFeedback,
		gradedAt: row.gradedAt.toISOString(),
		...(scale === "communication_100" ? { scale } : {}),
		...(hasAudio
			? {
					feedbackAudio: {
						type: row.feedbackAudioType ?? "",
						size: row.feedbackAudioSize ?? 0,
						durationSec: row.feedbackAudioDurationSec ?? null,
						uploadedAt: row.feedbackAudioUploadedAt
							? row.feedbackAudioUploadedAt.toISOString()
							: "",
					},
				}
			: {}),
	};
}

function gradeScoresSchemaFor(skill: GradableSkill, scale: GradingScale) {
	if (scale === "communication_100") {
		return skill === "writing"
			? writingCommunicationScoresSchema
			: speakingCommunicationScoresSchema;
	}
	return skill === "writing"
		? writingGradeScoresSchema
		: speakingGradeScoresSchema;
}

/** Scores đúng bộ 4 tiêu chí của skill theo thang chấm (strict) — null nếu sai. */
export function parseGradeScores(
	skill: GradableSkill,
	scores: unknown,
	scale: GradingScale = "ielts",
): Record<string, number> | null {
	const parsed = gradeScoresSchemaFor(skill, scale).safeParse(scores);
	return parsed.success ? parsed.data : null;
}

const partialWritingGradeScoresSchema = writingGradeScoresSchema
	.partial()
	.strict();
const partialSpeakingGradeScoresSchema = speakingGradeScoresSchema
	.partial()
	.strict();
const partialWritingCommScoresSchema = writingCommunicationScoresSchema
	.partial()
	.strict();
const partialSpeakingCommScoresSchema = speakingCommunicationScoresSchema
	.partial()
	.strict();

/** Scores một phần cho "Lưu nháp" (0–4 tiêu chí đúng skill và đúng thang điểm). */
export function parsePartialGradeScores(
	skill: GradableSkill,
	scores: unknown,
	scale: GradingScale = "ielts",
): Record<string, number> | null {
	const schema =
		scale === "communication_100"
			? skill === "writing"
				? partialWritingCommScoresSchema
				: partialSpeakingCommScoresSchema
			: skill === "writing"
				? partialWritingGradeScoresSchema
				: partialSpeakingGradeScoresSchema;
	const parsed = schema.safeParse(scores);
	if (!parsed.success) return null;
	// Zod v4 partial() có thể giữ key undefined — lọc sạch thành Record<string, number>.
	return Object.fromEntries(
		Object.entries(parsed.data).filter(
			(entry): entry is [string, number] => entry[1] !== undefined,
		),
	);
}
