import type {
	LessonMaterialView,
	SyllabusBankMaterialRef,
} from "@teacher-os/api/material-contracts";
import type { SessionMaterialsResponse } from "@/lib/repos/materials";

/**
 * Tạo nhãn hiển thị tên sách gốc và khoảng trang đã cắt từ sách PDF.
 */
export function formatMaterialSliceBadge(
	item: Pick<
		LessonMaterialView,
		"sourceTitle" | "sourcePageStart" | "sourcePageEnd"
	>,
): string | null {
	if (item.sourcePageStart == null || item.sourcePageEnd == null) return null;
	const pages =
		item.sourcePageStart === item.sourcePageEnd
			? `tr. ${item.sourcePageStart}`
			: `tr. ${item.sourcePageStart}–${item.sourcePageEnd}`;
	return item.sourceTitle
		? `${item.sourceTitle} · ${pages}`
		: `Sách gốc · ${pages}`;
}

export interface PartitionedSessionMaterials {
	lectureItems: LessonMaterialView[];
	curriculumItems: SyllabusBankMaterialRef[];
	homeworkItems: LessonMaterialView[];
	totalCount: number;
}

/**
 * Tách và chống trùng lặp tài liệu của buổi học dùng chung cho cả popup
 * (`SessionMaterialsModal`) và chi tiết mở rộng ngoài list (`SessionExpandedDetails`).
 */
export function partitionSessionMaterials(
	response: SessionMaterialsResponse | undefined,
): PartitionedSessionMaterials {
	const items = response?.items ?? [];
	const directIds = new Set(items.map((m) => m.id));
	const curriculumItems = (response?.curriculumMaterials ?? []).filter(
		(m) => !directIds.has(m.id),
	);
	const lectureItems = items.filter(
		(m) => (m.category ?? "lecture") === "lecture",
	);
	const homeworkItems = items.filter((m) => m.category === "homework");
	const totalCount =
		lectureItems.length + curriculumItems.length + homeworkItems.length;
	return { lectureItems, curriculumItems, homeworkItems, totalCount };
}

/**
 * Chuẩn hoá ghi chú text tài liệu từ giáo trình: bỏ chuỗi rỗng và placeholder `"—"`.
 */
export function normalizeSyllabusMaterialNote(
	raw: string | null | undefined,
): string | null {
	const trimmed = raw?.trim() ?? "";
	if (!trimmed || trimmed === "—") return null;
	return trimmed;
}
