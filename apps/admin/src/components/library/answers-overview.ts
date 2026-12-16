import {
	formatClassifyAnswerDisplay,
	isClassifyType,
} from "@teacher-os/api/lib/classify";
import { ALT_SEPARATOR } from "@teacher-os/api/lib/grade-quiz";
import type {
	LibraryPartDto,
	LibrarySkill,
} from "@teacher-os/api/library-contracts";
import { htmlToPlainText } from "@teacher-os/api/rich-text";
import { effectiveGroups } from "./group-model";
import {
	computeLibraryTestRanges,
	type PartDraft,
	type PartSlot,
	resolvePartValues,
} from "./test-outline-model";

/**
 * Dữ liệu panel kiểm tra đáp án (Task 2.4): hàng cho MỌI câu của đề theo
 * số thứ tự fold (cùng `resolvePartValues` của cây đề), kèm các đáp án
 * thay thế tách bằng đúng separator của grader.
 */

export interface AnswerOverviewRow {
	number: number;
	part: string;
	partLabel: string;
	groupIndex: number;
	/** Offset câu TRONG NHÓM (`openRowByGroup`/id hàng `group-…-q{n}` của
	 * PartForm theo index trong nhóm, không phải index trong part) — dùng
	 * làm focusTarget khi nhảy từ panel kiểm tra đáp án. */
	questionOffset: number;
	answer: string;
	alts: string[];
	missing: boolean;
	stem?: string;
	isClassify?: boolean;
}
export interface AnswersOverviewSource {
	skill: LibrarySkill;
	slots: readonly PartSlot[];
	partsBySlot: ReadonlyMap<string, LibraryPartDto>;
	drafts: ReadonlyMap<string, PartDraft>;
}

export function buildAnswersOverview(
	source: AnswersOverviewSource,
): AnswerOverviewRow[] {
	const entries = resolvePartValues(
		source.skill,
		source.slots,
		source.partsBySlot,
		source.drafts,
	);
	const ranges = computeLibraryTestRanges(
		entries.map((entry) => ({
			part: entry.part,
			count: entry.state === "empty" ? 0 : entry.value.questions.length,
		})),
	);
	const rows: AnswerOverviewRow[] = [];
	for (const [index, entry] of entries.entries()) {
		if (entry.state === "empty") continue;
		const qStart = ranges[index]?.qStart ?? 1;
		for (const [gi, group] of effectiveGroups(entry.value).entries()) {
			for (const [offset, question] of entry.value.questions
				.slice(group.startIndex, group.startIndex + group.count)
				.entries()) {
				const qType = question.type ?? group.type;
				const isClassify = isClassifyType(qType);
				const rawAnswer = question.answer.trim();
				const rawAlts = question.alts
					.split(ALT_SEPARATOR)
					.map((alt) => alt.trim())
					.filter((alt) => alt.length > 0);
				rows.push({
					number: qStart + group.startIndex + offset,
					part: entry.part,
					partLabel: entry.label,
					groupIndex: gi,
					questionOffset: offset,
					...(isClassify
						? {
								stem: htmlToPlainText(question.stem).trim(),
								isClassify: true,
							}
						: {}),
					answer:
						isClassify && rawAnswer
							? (formatClassifyAnswerDisplay(rawAnswer, group.optionBank) ??
								rawAnswer)
							: rawAnswer,
					alts: isClassify
						? rawAlts.map(
								(alt) =>
									formatClassifyAnswerDisplay(alt, group.optionBank) ?? alt,
							)
						: rawAlts,
					missing: rawAnswer.length === 0,
				});
			}
		}
	}
	return rows;
}
