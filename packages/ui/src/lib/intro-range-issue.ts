import {
	countIntroMarkers,
	splitQuizIntro,
} from "@teacher-os/api/lib/quiz-intro-sections";

/**
 * Hướng dẫn đề chia nhóm bằng các dòng "Questions X–Y" nằm trong văn bản, nên
 * thêm, xóa hay đổi chỗ câu không tự sửa các dòng đó. Trả lý do khi chúng
 * không còn khớp danh sách câu; null khi khớp hoặc hướng dẫn không chia nhóm.
 */
export function introRangeIssue(
	intro: string,
	items: readonly { type?: string | null }[],
	typeId: string,
): string | null {
	if (countIntroMarkers(intro) < 2) return null;
	const sections =
		splitQuizIntro(intro, Number.POSITIVE_INFINITY)?.sections ?? [];
	const last = sections[sections.length - 1];
	if (!last)
		return "Các dòng “Questions X–Y” trong hướng dẫn đề đang chồng lên nhau hoặc sai thứ tự nên đề không chia nhóm theo chúng. Sửa lại để mỗi dòng bắt đầu ngay sau câu cuối của dòng trước.";
	if (last.end !== items.length) {
		return `Hướng dẫn đề đang chia nhóm cho ${last.end} câu nhưng bài có ${items.length} câu. Sửa các dòng “Questions X–Y” trong hướng dẫn cho khớp để học viên thấy đúng nhóm.`;
	}
	const gap = sections.find(
		(section, index) => section.start !== (sections[index - 1]?.end ?? 0) + 1,
	);
	if (gap)
		return `Các dòng “Questions X–Y” trong hướng dẫn đề bỏ sót câu ${gap.start - 1}. Sửa lại để mỗi dòng bắt đầu ngay sau câu cuối của dòng trước.`;
	const mixed = sections.find((section) => {
		const types = items
			.slice(section.start - 1, section.end)
			.map((item) => item.type ?? typeId);
		return new Set(types).size > 1;
	});
	if (!mixed) return null;
	return `Nhóm “Questions ${mixed.start}–${mixed.end}” trong hướng dẫn đề đang chứa nhiều dạng câu hỏi. Sửa các dòng “Questions X–Y” hoặc đổi lại thứ tự câu để mỗi nhóm chỉ có một dạng.`;
}
