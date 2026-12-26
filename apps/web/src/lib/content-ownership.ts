import type { ContentOwnership } from "@teacher-os/api/contracts";
import { useIsClassScoped } from "./class-scope";

/** Máy chủ từ chối vì phân công lớp vừa đổi so với dữ liệu đang hiển thị. */
export const CONTENT_FORBIDDEN_MESSAGE =
	"Bạn không còn quyền với lớp hoặc nội dung này. Có thể chủ trung tâm vừa đổi phân công lớp; hãy tải lại trang.";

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

/** Vì sao giáo viên đứng lớp chỉ đọc được nội dung này. */
export function contentReadOnlyReason(
	ownership: ContentOwnership | undefined,
): string {
	if (!ownership || ownership.shared) {
		return "Nội dung này nằm trong kho chung nên bạn chỉ xem và giao được.";
	}
	return ownership.isMine
		? "Nội dung này đang được dùng ở một lớp bạn không còn phụ trách nên không sửa hay xóa được."
		: "Nội dung này do giáo viên khác soạn nên bạn chỉ xem và giao được.";
}

/** Nội dung của mình nhưng đang bị khóa vì một lớp không còn phụ trách dùng nó. */
export function isLockedOwnContent({ ownership }: OwnedContent): boolean {
	return Boolean(ownership?.isMine && !ownership.shared && !ownership.canEdit);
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
