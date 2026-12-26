import type { ContentOwnership } from "@teacher-os/api/contracts";
import { useIsClassScoped } from "./class-scope";

export interface OwnedContent {
	/** Vắng mặt nghĩa là nội dung thuộc kho chung của trung tâm. */
	ownership?: ContentOwnership;
}

/** `null` khi nội dung vốn thuộc kho chung, không của riêng ai. */
export function contentOwnershipLabel(
	ownership: ContentOwnership | undefined,
): string | null {
	if (!ownership) return null;
	const owner = ownership.isMine
		? "Của bạn"
		: `Của ${ownership.ownerName ?? "giáo viên đã rời trung tâm"}`;
	return ownership.shared ? `${owner} · đã vào kho chung` : owner;
}

/**
 * Người đang xem sửa và xóa được nội dung nào. Giáo viên đứng lớp chỉ sửa nội
 * dung của mình khi nó chưa vào kho chung; vai trò khác giữ quyền như cũ.
 */
export function useCanEditContent(): (item: OwnedContent) => boolean {
	const isClassScoped = useIsClassScoped();
	return (item) => !isClassScoped || item.ownership?.canEdit === true;
}

/**
 * Lớp mà nội dung mới của giáo viên đứng lớp được soạn cho: lớp của ngữ cảnh
 * hiện tại, hoặc lớp duy nhất họ dạy. Còn lại trả `undefined` để họ tự chọn.
 */
export function defaultAuthoringClassId(
	classes: readonly { id: string }[],
	preferredClassId: string | null | undefined,
): string | undefined {
	const preferred = classes.find((cls) => cls.id === preferredClassId);
	if (preferred) return preferred.id;
	return classes.length === 1 ? classes[0]?.id : undefined;
}
