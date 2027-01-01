import type { GradingQueueItemV2 } from "@teacher-os/api/contracts";
import { isGradableSkill } from "@teacher-os/api/lib/ielts-band";
import {
	type AssignmentsSearchParams,
	validateAssignmentsSearch,
} from "@/components/assignments/assignment-bank-helpers";
import {
	ASSIGNMENT_FILTERS,
	type AssignmentFilter,
} from "@/lib/class-assignment-work";
import type { ClassGroup } from "@/lib/mock-data";

/** Khung nhìn của khu Bài tập & chấm bài. "grading" nằm ở `/grading`, các khung
 * còn lại ở `/assignments`: hàng chờ chấm và kho đề đều dùng `q`, `skill`,
 * `status` với bộ giá trị khác nhau nên không thể chung một route. */
export type HomeworkHubView = "grading" | "assigned" | "bank" | "tests";
export type AssignmentsHubView = Exclude<HomeworkHubView, "grading">;

export interface AssignmentsHubSearch extends AssignmentsSearchParams {
	view?: AssignmentsHubView;
	classId?: string;
	/** Bộ lọc tiến độ của khung "Đã giao". */
	work?: Exclude<AssignmentFilter, "all">;
}

export function parseHubClassId(value: unknown): string | undefined {
	if (typeof value !== "string" && typeof value !== "number") return undefined;
	const id = String(value).trim();
	return id === "" ? undefined : id;
}

export function validateAssignmentsHubSearch(
	input: Record<string, unknown>,
): AssignmentsHubSearch {
	const view = (["assigned", "bank", "tests"] as const).find(
		(id) => id === input.view,
	);
	const classId = parseHubClassId(input.classId);
	const work = ASSIGNMENT_FILTERS.map((f) => f.id)
		.filter((id) => id !== "all")
		.find((id) => id === input.work);
	return {
		...validateAssignmentsSearch(input),
		...(view ? { view } : {}),
		...(classId ? { classId } : {}),
		...(work ? { work } : {}),
	};
}

/**
 * Khung nhìn mà URL `/assignments` yêu cầu. Link cũ chỉ mang bộ lọc kho đề nên
 * bộ lọc đó đủ để mở kho đề. `null` = URL không nói gì, để khu tự chọn.
 */
export function resolveAssignmentsHubView(
	search: AssignmentsHubSearch,
): AssignmentsHubView | null {
	if (search.view) return search.view;
	if (search.q || search.skill || search.part || search.status || search.sort) {
		return "bank";
	}
	return search.work ? "assigned" : null;
}

/** Link về kho đề. `/assignments` trần để khu tự chọn khung nhìn nên trang con
 * của kho đề phải nói rõ; giao diện đầy đủ bỏ qua tham số này. */
export const BANK_SEARCH = { view: "bank" } as const;

/** Link tới danh sách bộ đề; có ở cả hai kiểu giao diện. */
export const TESTS_SEARCH = { view: "tests" } as const;

export function isAutoGradedItem(
	item: Pick<GradingQueueItemV2, "skill">,
): boolean {
	return !isGradableSkill(item.skill);
}

/** Bài mẫu dùng thử nằm trong hàng chờ nhưng không phải việc phải làm. */
const DEMO_ATTEMPT_PREFIX = "demo-attempt:";

export function countAwaitingGrade(
	items: readonly GradingQueueItemV2[],
	classId?: string,
): number {
	return items.filter(
		(item) =>
			!item.attemptId.startsWith(DEMO_ATTEMPT_PREFIX) &&
			!isAutoGradedItem(item) &&
			item.grade === null &&
			(!classId || item.classId === classId),
	).length;
}

export const ALL_CLASSES_LABEL = "Tất cả";

export interface HubClassOption {
	id: string;
	label: string;
}

/**
 * Chip lớp cho bộ lọc: chỉ các lớp có dữ liệu, theo thứ tự của trang Lớp học.
 * `ChipFilter` nhận diện chip bằng nhãn nên lớp trùng tên phải được đánh số.
 * Lớp đang chọn luôn có chip, kể cả khi link trỏ tới lớp không còn nữa.
 */
export function buildHubClassOptions(
	classes: readonly Pick<ClassGroup, "id" | "name">[],
	withData: ReadonlyMap<string, string | undefined>,
	selectedId?: string,
): HubClassOption[] {
	const rows = classes
		.filter((c) => withData.has(c.id) || c.id === selectedId)
		.map((c) => ({ id: c.id, name: c.name }));
	const known = new Set(rows.map((r) => r.id));
	for (const [id, name] of withData) {
		if (id && !known.has(id)) {
			known.add(id);
			rows.push({ id, name: name || "Lớp học" });
		}
	}
	if (selectedId && !known.has(selectedId)) {
		rows.push({ id: selectedId, name: "Lớp không tìm thấy" });
	}

	const used = new Set([ALL_CLASSES_LABEL]);
	return rows.map(({ id, name }) => {
		let label = name;
		for (let n = 2; used.has(label); n++) label = `${name} (${n})`;
		used.add(label);
		return { id, label };
	});
}
