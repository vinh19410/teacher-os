import type {
	ContentOwnership,
	KernelAssignmentTestRow,
	StudyPackItemView,
	StudyPackSummaryView,
} from "@teacher-os/api/contracts";
import { useIsClassScoped } from "./class-scope";

/** Máy chủ từ chối vì phân công lớp vừa đổi so với dữ liệu đang hiển thị. */
export const CONTENT_FORBIDDEN_MESSAGE =
	"Bạn không còn quyền với lớp hoặc nội dung này. Có thể chủ trung tâm vừa đổi phân công lớp; hãy tải lại trang.";

export interface OwnedContent {
	/** Vắng mặt nghĩa là nội dung thuộc kho chung của trung tâm. */
	ownership?: ContentOwnership;
}

/** Nội dung riêng của một giáo viên, chưa vào kho chung của trung tâm. */
export function isPrivateContent({ ownership }: OwnedContent): boolean {
	return ownership !== undefined && !ownership.shared;
}

/** Nội dung riêng của người khác: gắn vào bộ đề của mình thì thành bản sao. */
export function isSomeoneElsesPrivate(item: OwnedContent): boolean {
	return isPrivateContent(item) && item.ownership?.isMine === false;
}

/**
 * Các mục riêng nằm bên trong một nội dung khác: đề trong bộ đề hay Self Study
 * Plan, tài liệu trong giáo trình. Nội dung của kho chung không được chứa mục
 * riêng, nên những mục này phải vào kho chung trước.
 */
export function privateParts<T extends OwnedContent & { id: string }>(
	partIds: Iterable<string>,
	candidates: readonly T[],
): T[] {
	const ids = new Set(partIds);
	return candidates.filter(
		(candidate) => ids.has(candidate.id) && isPrivateContent(candidate),
	);
}

export function privateTestPrompts<T extends OwnedContent & { id: string }>(
	test: Pick<KernelAssignmentTestRow, "parts">,
	prompts: readonly T[],
): T[] {
	return privateParts(
		test.parts.map((part) => part.promptId),
		prompts,
	);
}

/** Chỉ đề của trung tâm mới có thể là đề riêng; bài thư viện thì không. */
export function privatePackPrompts<T extends OwnedContent & { id: string }>(
	items: readonly Pick<StudyPackItemView, "sourceKind" | "sourceId">[],
	prompts: readonly T[],
): T[] {
	return privateParts(
		items
			.filter((item) => item.sourceKind === "org_prompt")
			.map((item) => item.sourceId),
		prompts,
	);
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

/** Self Study Plan đến từ đâu: hệ thống, kho của trung tâm hay một giáo viên. */
export function studyPackSourceLabel(
	pack: Pick<StudyPackSummaryView, "scope" | "ownership">,
): string {
	if (pack.scope === "system") return "Hệ thống";
	return contentOwnershipLabel(pack.ownership) ?? "Trung tâm";
}

/** Vì sao giáo viên đứng lớp chỉ đọc được nội dung này. */
export function contentReadOnlyReason(
	ownership: ContentOwnership | undefined,
	/** Việc còn làm được; giáo trình chẳng hạn không giao như bài tập. */
	allowed = "chỉ xem và giao được",
): string {
	if (!ownership || ownership.shared) {
		return `Nội dung này nằm trong kho chung nên bạn ${allowed}.`;
	}
	return ownership.isMine
		? "Nội dung này đang được dùng ở một lớp bạn không còn phụ trách nên không sửa hay xóa được."
		: `Nội dung này do giáo viên khác soạn nên bạn ${allowed}.`;
}

/** Nội dung của mình nhưng đang bị khóa vì một lớp không còn phụ trách dùng nó. */
export function isLockedOwnContent(item: OwnedContent): boolean {
	const { ownership } = item;
	return Boolean(
		ownership?.isMine && isPrivateContent(item) && !ownership.canEdit,
	);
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
 * `null` nghĩa là nội dung gốc chỉ mình tác giả thấy; phần soạn thêm hay bản
 * sao phải giữ như vậy, kể cả khi họ chỉ dạy một lớp.
 */
export function defaultAuthoringClassId(
	classes: readonly { id: string }[],
	preferredClassId: string | null | undefined,
): string | undefined {
	if (preferredClassId === null) return undefined;
	const preferred = classes.find((cls) => cls.id === preferredClassId);
	if (preferred) return preferred.id;
	return classes.length === 1 ? classes[0]?.id : undefined;
}

/**
 * Lớp cho bản sao của một nội dung. Bản sao của nội dung riêng ở lớp mà tác giả
 * không còn dạy thì chỉ mình họ thấy, không tự chuyển sang lớp khác.
 */
export function copyClassId(
	classes: readonly { id: string }[],
	ownership: { classId: string | null; shared: boolean } | undefined,
	currentClassId: string | undefined,
): string | undefined {
	const sourceClassId = ownership?.classId;
	if (sourceClassId === null) return undefined;
	if (
		ownership &&
		!ownership.shared &&
		!classes.some((cls) => cls.id === sourceClassId)
	) {
		return undefined;
	}
	return defaultAuthoringClassId(classes, currentClassId ?? sourceClassId);
}

/**
 * Lớp cho nội dung gộp từ nhiều nguồn. Nguồn riêng của một lớp chỉ được lộ cho
 * đúng lớp đó: các nguồn riêng khác lớp nhau, hoặc thuộc lớp người gộp không
 * dạy, thì nội dung gộp chỉ mình họ thấy.
 */
export function mergedClassId(
	classes: readonly { id: string }[],
	sources: readonly OwnedContent[],
	currentClassId: string | undefined,
): string | undefined {
	const privateClassIds = new Set(
		sources
			.filter(isPrivateContent)
			.map((source) => source.ownership?.classId ?? null),
	);
	if (privateClassIds.size === 0) {
		return defaultAuthoringClassId(classes, currentClassId);
	}
	const [only] = privateClassIds;
	return privateClassIds.size === 1
		? classes.find((cls) => cls.id === only)?.id
		: undefined;
}
