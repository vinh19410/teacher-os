import type { GradableSkill } from "./ielts-band";

/** Các mốc chọn nhanh trên thanh chấm thang điểm 100 lớp Giao tiếp. */
export const COMMUNICATION_RUBRIC_MILESTONES = [
	0, 20, 40, 60, 80, 100,
] as const;

export type CommunicationRubricLevelKey =
	| "band5"
	| "band4"
	| "band3"
	| "band2"
	| "band1"
	| "band0";

export interface CommunicationRubricRow {
	readonly levelKey: CommunicationRubricLevelKey;
	readonly scoreLabel: string;
	readonly milestone: (typeof COMMUNICATION_RUBRIC_MILESTONES)[number];
	readonly minScore: number;
	readonly maxScore: number;
	readonly descriptors: Readonly<Record<string, string>>;
}

/**
 * Rubric Speaking Giao tiếp FOU&FT (PDF `RUBRIC SPEAKING&WRITING - FOU&FT`).
 * Dùng chung key (`fluency`, `lexical`, `grammar`, `pronunciation`) với
 * `SPEAKING_CRITERIA` để không thay đổi shape JSON trong DB.
 */
export const COMMUNICATION_SPEAKING_RUBRIC: readonly CommunicationRubricRow[] =
	[
		{
			levelKey: "band5",
			scoreLabel: "100 (Band 5)",
			milestone: 100,
			minScore: 90,
			maxScore: 100,
			descriptors: {
				fluency:
					"Nói lưu loát, có thể ngập ngừng khi tìm vocab; ý tưởng logic và mạch lạc",
				lexical:
					"Sử dụng đủ từ vựng để thảo luận các topics; thỉnh thoảng có lỗi trong lựa chọn vocab nhưng vẫn dễ hiểu",
				grammar:
					"Sử dụng cấu trúc đơn giản và phức tạp; có lỗi thường xuyên (5–8 lần) nhưng ý nghĩa vẫn rõ ràng",
				pronunciation:
					"Phát âm rõ, tự nhiên; tuy có 1 vài từ phát âm sai. Có ngữ điệu nhưng chưa ổn định.",
			},
		},
		{
			levelKey: "band4",
			scoreLabel: "80 (Band 4)",
			milestone: 80,
			minScore: 70,
			maxScore: 89,
			descriptors: {
				fluency:
					"Trả lời câu hỏi khá tốt, nói khá lưu loát, đôi khi ngập ngừng do suy nghĩ idea.",
				lexical: "Sử dụng từ vựng đa dạng, linh động phù hợp với topics",
				grammar:
					"Sử dụng được cấu trúc ngữ pháp đơn giản và phức tạp; nhưng đôi khi còn mắc lỗi ngữ pháp (VD: quên chia quá khứ, dùng thì sai, từ loại sai…)",
				pronunciation:
					"Phát âm rõ ràng, vẫn còn lỗi sai nhưng có thể hiểu được. Ngữ điệu có nhưng ít.",
			},
		},
		{
			levelKey: "band3",
			scoreLabel: "60 (Band 3)",
			milestone: 60,
			minScore: 50,
			maxScore: 69,
			descriptors: {
				fluency:
					"Nghe hiểu, tuy nhiên thường xuyên ngập ngừng và ậm ừ nhiều khi nói; câu bị ngắn; đôi khi khó khăn trong việc phát triển ý tưởng",
				lexical: "Từ vựng cơ bản, đủ hỗ trợ ý tưởng, đôi khi lặp từ và sai từ.",
				grammar: "Sử dụng cấu trúc ngữ pháp cơ bản; hay sai grammar.",
				pronunciation:
					"Phát âm khá rõ ràng, có thể hiểu được ý chính, nhưng nhiều đoạn còn khó hiểu. Chưa có ngữ điệu.",
			},
		},
		{
			levelKey: "band2",
			scoreLabel: "40 (Band 2)",
			milestone: 40,
			minScore: 30,
			maxScore: 49,
			descriptors: {
				fluency:
					"Phản xạ còn chậm, Không lưu loát; thường xuyên ngập ngừng; câu rất ngắn và thiếu mạch lạc, logic",
				lexical:
					"Từ vựng rất hạn chế, hay quên từ vựng, không thể truyền đạt ý tưởng đầy đủ.",
				grammar:
					"Cấu trúc câu rất cơ bản; lỗi ngữ pháp thường xuyên; ý không rõ ràng",
				pronunciation:
					"Phát âm còn nhiều lỗi; ngắt nhịp, gây cản trở giao tiếp; đôi khi khó hiểu.",
			},
		},
		{
			levelKey: "band1",
			scoreLabel: "20 (Band 1)",
			milestone: 20,
			minScore: 1,
			maxScore: 29,
			descriptors: {
				fluency:
					"Không hiểu câu hỏi, Không nói được trọn vẹn 1 câu, 1 câu chỉ nói được 3–5 từ rồi ngừng",
				lexical: "Từ vựng rất hạn chế; không thể truyền đạt ý tưởng",
				grammar:
					"Rất ít cấu trúc ngữ pháp chỉ dùng câu đơn; lỗi thường xuyên, sai quá nhiều grammar.",
				pronunciation: "Phát âm rất khó hiểu; thường xuyên phát âm sai.",
			},
		},
		{
			levelKey: "band0",
			scoreLabel: "0",
			milestone: 0,
			minScore: 0,
			maxScore: 0,
			descriptors: {
				fluency: "Không trả lời",
				lexical: "Không trả lời",
				grammar: "Không trả lời",
				pronunciation: "Không trả lời",
			},
		},
	];

/**
 * Rubric Writing Giao tiếp FOU&FT (PDF `RUBRIC SPEAKING&WRITING - FOU&FT`).
 * Dùng chung key (`task`, `coherence`, `lexical`, `grammar`) với
 * `WRITING_CRITERIA` để không thay đổi shape JSON trong DB.
 */
export const COMMUNICATION_WRITING_RUBRIC: readonly CommunicationRubricRow[] = [
	{
		levelKey: "band5",
		scoreLabel: "90–100 (Band 5)",
		milestone: 100,
		minScore: 90,
		maxScore: 100,
		descriptors: {
			task: "Có topic sentence rõ ràng; phát triển 1–2 ý chính; có giải thích và ví dụ; độ sâu vừa đủ cho một đoạn hoàn chỉnh.",
			coherence:
				"Mạch lạc; có logic; cohesive devices dùng phù hợp dù đôi khi chưa tự nhiên.",
			lexical:
				"Từ vựng đủ rộng để diễn đạt; paraphrase được; lặp từ nhẹ; lỗi từ vựng nhỏ nhưng không ảnh hưởng nhiều.",
			grammar:
				"Có câu phức; lỗi rải rác nhưng không gây khó hiểu; kiểm soát cấu trúc khá tốt.",
		},
	},
	{
		levelKey: "band4",
		scoreLabel: "80 (Band 4)",
		milestone: 80,
		minScore: 70,
		maxScore: 89,
		descriptors: {
			task: "Có ý chính nhưng chưa rõ; phát triển ý còn mỏng; thiếu ví dụ hoặc giải thích cụ thể.",
			coherence:
				"Liên kết còn yếu; dùng từ nối nhưng chưa hợp lý; logic đoạn chưa mượt.",
			lexical: "Từ vựng hạn chế; lặp nhiều; lỗi dùng từ gây hiểu sai nhẹ.",
			grammar:
				"Câu đơn là chủ yếu; câu phức chưa chính xác; lỗi ngữ pháp thường xuyên.",
		},
	},
	{
		levelKey: "band3",
		scoreLabel: "60 (Band 3)",
		milestone: 60,
		minScore: 50,
		maxScore: 69,
		descriptors: {
			task: "Ý rời rạc; thiếu topic sentence; không phát triển được lập luận.",
			coherence:
				"Hầu như không có liên kết; câu nối câu nhưng không có logic; không có cohesive devices.",
			lexical: "Rất ít từ vựng; diễn đạt khó khăn; nhiều lỗi từ.",
			grammar: "Lỗi ngữ pháp nghiêm trọng; câu sai cấu trúc liên tục.",
		},
	},
	{
		levelKey: "band2",
		scoreLabel: "40 (Band 2)",
		milestone: 40,
		minScore: 30,
		maxScore: 49,
		descriptors: {
			task: "Viết được vài câu nhưng không rõ ý; không phù hợp yêu cầu đoạn.",
			coherence: "Không có tổ chức; câu rời rạc.",
			lexical: "Từ vựng quá hạn chế; sai hầu hết.",
			grammar: "Không tạo được câu đúng ngữ pháp.",
		},
	},
	{
		levelKey: "band1",
		scoreLabel: "20 (Band 1)",
		milestone: 20,
		minScore: 1,
		maxScore: 29,
		descriptors: {
			task: "Vài từ hoặc một câu không rõ nghĩa.",
			coherence: "Không có cohesion.",
			lexical: "Không có vốn từ đủ để diễn đạt.",
			grammar: "Câu không có cấu trúc.",
		},
	},
	{
		levelKey: "band0",
		scoreLabel: "0 (Band 0)",
		milestone: 0,
		minScore: 0,
		maxScore: 0,
		descriptors: {
			task: "Không viết gì hoặc hoàn toàn không liên quan.",
			coherence: "—",
			lexical: "—",
			grammar: "—",
		},
	},
];

export function communicationRubricForSkill(
	skill: GradableSkill,
): readonly CommunicationRubricRow[] {
	return skill === "writing"
		? COMMUNICATION_WRITING_RUBRIC
		: COMMUNICATION_SPEAKING_RUBRIC;
}

/**
 * Tra cứu hàng Rubric FOU&FT tương ứng với điểm số nguyên 0–100.
 * Giá trị ngoài khoảng được kẹp về [0, 100]; NaN/non-finite trả null.
 */
export function getCommunicationRubricLevel(
	skill: GradableSkill,
	score: number | null | undefined,
): CommunicationRubricRow | null {
	if (typeof score !== "number" || !Number.isFinite(score)) return null;
	const clamped = Math.min(100, Math.max(0, Math.round(score)));
	const rows = communicationRubricForSkill(skill);
	return (
		rows.find((row) => clamped >= row.minScore && clamped <= row.maxScore) ??
		rows[rows.length - 1] ??
		null
	);
}

/** Mô tả Rubric FOU&FT cho một tiêu chí cụ thể tại mức điểm đang chấm. */
export function getCommunicationCriterionDescriptor(
	skill: GradableSkill,
	criterionKey: string,
	score: number | null | undefined,
): { scoreLabel: string; description: string } | null {
	const row = getCommunicationRubricLevel(skill, score);
	if (!row) return null;
	const description = row.descriptors[criterionKey];
	if (!description) return null;
	return { scoreLabel: row.scoreLabel, description };
}

/** Chuyển bảng Rubric thành text gọn để nhúng vào prompt AI chấm nháp. */
export function formatCommunicationRubricForPrompt(
	skill: GradableSkill,
): string {
	const rows = communicationRubricForSkill(skill);
	return rows
		.map((row) => {
			const parts = Object.entries(row.descriptors)
				.map(([k, desc]) => `${k}: ${desc}`)
				.join(" | ");
			return `- Mức ${row.scoreLabel}: ${parts}`;
		})
		.join("\n");
}
