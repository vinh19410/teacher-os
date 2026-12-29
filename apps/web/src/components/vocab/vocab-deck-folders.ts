import {
	type KernelVocabDeckRow,
	type KernelVocabGroupRow,
	VOCAB_DECK_BULK_DELETE_MAX,
	VOCAB_DECK_BULK_GROUP_MAX,
} from "@teacher-os/api/contracts";
import { compareVocabDecksByLesson } from "@teacher-os/api/lib/vocab-sort";
import {
	contentOwnershipLabel,
	isPrivateContent,
} from "@/lib/content-ownership";

export const VI_NUMERIC_COLLATOR = new Intl.Collator("vi", {
	numeric: true,
	sensitivity: "base",
});

function normalizeClassId(classId: string | null | undefined): string | null {
	return typeof classId === "string" && classId.trim().length > 0
		? classId
		: null;
}

/**
 * Sắp xếp bộ từ phía giáo viên (#1178):
 * 1. Bộ độc lập (`classId` null/rỗng — Ngân hàng riêng / Kho chung) đứng trước.
 * 2. Các lớp theo tên tiếng Việt tự nhiên (`VI_NUMERIC_COLLATOR`), tie-break theo `classId`
 *    để hai lớp trùng tên (hoặc khác hoa/thường) không bị trộn xen kẽ buổi học.
 * 3. Trong cùng lớp: `compareVocabDecksByLesson` (`lessonNumber ASC NULLS LAST`, rồi số buổi
 *    trích từ tiêu đề, rồi tiêu đề tự nhiên, tie-break `deckId: deck.id`).
 */
export function compareTeacherVocabDecks(
	a: Pick<KernelVocabDeckRow, "id" | "classId" | "title" | "lessonNumber">,
	b: Pick<KernelVocabDeckRow, "id" | "classId" | "title" | "lessonNumber">,
	classNameById?: ReadonlyMap<string, string>,
): number {
	const aClassId = normalizeClassId(a.classId);
	const bClassId = normalizeClassId(b.classId);
	if (aClassId !== bClassId) {
		if (aClassId === null) return -1;
		if (bClassId === null) return 1;
		const aClassName = classNameById?.get(aClassId)?.trim() || aClassId;
		const bClassName = classNameById?.get(bClassId)?.trim() || bClassId;
		const classCmp = VI_NUMERIC_COLLATOR.compare(aClassName, bClassName);
		if (classCmp !== 0) return classCmp;
		return aClassId < bClassId ? -1 : 1;
	}
	return compareVocabDecksByLesson(
		{ deckId: a.id, title: a.title, lessonNumber: a.lessonNumber },
		{ deckId: b.id, title: b.title, lessonNumber: b.lessonNumber },
	);
}

/** Trả về bản sao mảng bộ từ đã sắp xếp theo `compareTeacherVocabDecks` (không mutate input). */
export function sortTeacherVocabDecks<
	T extends Pick<
		KernelVocabDeckRow,
		"id" | "classId" | "title" | "lessonNumber"
	>,
>(decks: ReadonlyArray<T>, classNameById?: ReadonlyMap<string, string>): T[] {
	return [...decks].sort((a, b) =>
		compareTeacherVocabDecks(a, b, classNameById),
	);
}

export function hasClassId(deck: Pick<KernelVocabDeckRow, "classId">): boolean {
	return typeof deck.classId === "string" && deck.classId.trim().length > 0;
}

export interface TeacherVocabSourceOption {
	value: string;
	label: string;
}

export interface TeacherVocabSourceScope {
	independentCount: number;
	classDeckCount: number;
	sourceOptions: TeacherVocabSourceOption[];
	effectiveSourceFilter: string;
	decks: KernelVocabDeckRow[];
}

/**
 * Chuẩn hoá danh sách lựa chọn nguồn (`Ngân hàng riêng` / `Theo lớp` / `Lớp ...` / `Tất cả nguồn`)
 * và lọc tập bộ từ tương ứng, dùng chung giữa `VocabDeckList` và `VocabGroupDetail` để không lệch
 * khi tham số `?source=` stale hoặc lớp không còn bộ từ trong nhóm.
 */
/** Nơi quản lý một bộ từ: lớp, kho của trung tâm, hay riêng của một giáo viên. */
export function vocabDeckSourceLabel(
	deck: Pick<KernelVocabDeckRow, "classId" | "ownership">,
	classNameById: ReadonlyMap<string, string>,
	bankLabel = "Riêng",
): string {
	if (deck.classId !== null) {
		return `Lớp ${classNameById.get(deck.classId) ?? deck.classId}`;
	}
	return contentOwnershipLabel(deck.ownership) ?? bankLabel;
}

/**
 * Tên gọi của nhóm bộ từ không gắn lớp ở trung tâm có nhiều giáo viên. Bình thường
 * đó là kho chung; còn bộ từ riêng thì nhóm này không chỉ có kho chung nữa.
 */
export function centerIndependentLabel(
	decks: ReadonlyArray<Pick<KernelVocabDeckRow, "classId" | "ownership">>,
): string {
	return decks.some((deck) => deck.classId === null && isPrivateContent(deck))
		? "Kho chung và bộ riêng"
		: "Kho chung";
}

export function resolveTeacherVocabSourceScope(opts: {
	scopedDecks: ReadonlyArray<KernelVocabDeckRow>;
	classes: ReadonlyArray<{ id: string; name: string }>;
	isHubMode: boolean;
	sourceFilter?: string;
	defaultSourceFilter?: "independent" | "all";
	/** Tên gọi của các bộ từ không thuộc lớp nào. */
	independentLabel?: string;
}): TeacherVocabSourceScope {
	const {
		scopedDecks,
		classes,
		isHubMode,
		sourceFilter,
		defaultSourceFilter = "independent",
		independentLabel = "Ngân hàng riêng",
	} = opts;

	const classNameById = new Map<string, string>();
	for (const cls of classes) {
		classNameById.set(cls.id, cls.name);
	}

	if (!isHubMode) {
		return {
			independentCount: 0,
			classDeckCount: scopedDecks.length,
			sourceOptions: [],
			effectiveSourceFilter: "all",
			decks: sortTeacherVocabDecks(scopedDecks, classNameById),
		};
	}

	let independent = 0;
	let inClasses = 0;
	const classCounts = new Map<string, number>();
	for (const deck of scopedDecks) {
		if (deck.classId == null) {
			independent += 1;
		} else {
			inClasses += 1;
			classCounts.set(deck.classId, (classCounts.get(deck.classId) ?? 0) + 1);
		}
	}

	const sortedClasses = [...classCounts.entries()]
		.map(([id, count]) => ({
			id,
			name: classNameById.get(id) ?? id,
			count,
		}))
		.sort(
			(a, b) =>
				VI_NUMERIC_COLLATOR.compare(a.name, b.name) ||
				(a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
		);

	const sourceOptions: TeacherVocabSourceOption[] = [];
	if (defaultSourceFilter === "all") {
		sourceOptions.push({
			value: "all",
			label: `Tất cả nguồn (${scopedDecks.length})`,
		});
		sourceOptions.push({
			value: "independent",
			label: `${independentLabel} (${independent})`,
		});
		if (inClasses > 0) {
			sourceOptions.push({
				value: "all-classes",
				label: `Theo lớp (${inClasses})`,
			});
			for (const cls of sortedClasses) {
				sourceOptions.push({
					value: `class:${cls.id}`,
					label: `Lớp ${cls.name} (${cls.count})`,
				});
			}
		}
	} else {
		sourceOptions.push({
			value: "independent",
			label: `${independentLabel} (${independent})`,
		});
		if (inClasses > 0) {
			sourceOptions.push({
				value: "all-classes",
				label: `Theo lớp (${inClasses})`,
			});
			for (const cls of sortedClasses) {
				sourceOptions.push({
					value: `class:${cls.id}`,
					label: `Lớp ${cls.name} (${cls.count})`,
				});
			}
			sourceOptions.push({
				value: "all",
				label: `Tất cả nguồn (${scopedDecks.length})`,
			});
		}
	}

	const fallbackSource = sourceOptions.some(
		(opt) => opt.value === defaultSourceFilter,
	)
		? defaultSourceFilter
		: (sourceOptions[0]?.value ?? "all");
	const effectiveSourceFilter =
		sourceFilter && sourceOptions.some((opt) => opt.value === sourceFilter)
			? sourceFilter
			: fallbackSource;

	let decks: KernelVocabDeckRow[];
	if (effectiveSourceFilter === "independent") {
		decks = scopedDecks.filter((deck) => deck.classId == null);
	} else if (effectiveSourceFilter === "all-classes") {
		decks = scopedDecks.filter((deck) => deck.classId != null);
	} else if (effectiveSourceFilter.startsWith("class:")) {
		const filterClassId = effectiveSourceFilter.slice("class:".length);
		decks = scopedDecks.filter((deck) => deck.classId === filterClassId);
	} else {
		decks = [...scopedDecks];
	}

	return {
		independentCount: independent,
		classDeckCount: inClasses,
		sourceOptions,
		effectiveSourceFilter,
		decks: sortTeacherVocabDecks(decks, classNameById),
	};
}

export interface TeacherVocabFolderSection {
	key: string;
	groupId: string | null;
	name: string;
	decks: KernelVocabDeckRow[];
	totalWords: number;
	isUngrouped: boolean;
}

/**
 * Gom danh sách bộ từ (đã lọc) thành các khối thư mục theo thứ tự tên nhóm tiếng Việt;
 * sắp xếp bộ từ bên trong từng thư mục (kể cả `"Chưa phân nhóm"`) theo lớp rồi thứ tự buổi
 * (`compareTeacherVocabDecks`). Bỏ qua nhóm không có bộ từ nào trong tập đang hiển thị, và
 * đưa các bộ từ chưa phân nhóm (hoặc có `groupId` không còn tồn tại) vào khối `"Chưa phân nhóm"` ở cuối.
 */
export function groupTeacherVocabDecks(
	decks: ReadonlyArray<KernelVocabDeckRow>,
	groups: ReadonlyArray<KernelVocabGroupRow>,
	classNameById?: ReadonlyMap<string, string>,
): TeacherVocabFolderSection[] {
	if (decks.length === 0) return [];

	const sortedGroups = [...groups].sort((a, b) =>
		a.name.localeCompare(b.name, "vi"),
	);
	const validGroupIds = new Set(sortedGroups.map((g) => g.id));
	const decksByGroupId = new Map<string, KernelVocabDeckRow[]>();
	const ungroupedDecks: KernelVocabDeckRow[] = [];

	for (const deck of decks) {
		if (deck.groupId && validGroupIds.has(deck.groupId)) {
			const list = decksByGroupId.get(deck.groupId) ?? [];
			list.push(deck);
			decksByGroupId.set(deck.groupId, list);
		} else {
			ungroupedDecks.push(deck);
		}
	}

	const sections: TeacherVocabFolderSection[] = [];
	for (const group of sortedGroups) {
		const groupDecks = decksByGroupId.get(group.id);
		if (!groupDecks || groupDecks.length === 0) continue;
		const sortedGroupDecks = sortTeacherVocabDecks(groupDecks, classNameById);
		const totalWords = sortedGroupDecks.reduce(
			(sum, d) => sum + d.wordCount,
			0,
		);
		sections.push({
			key: group.id,
			groupId: group.id,
			name: group.name,
			decks: sortedGroupDecks,
			totalWords,
			isUngrouped: false,
		});
	}

	if (ungroupedDecks.length > 0) {
		const sortedUngroupedDecks = sortTeacherVocabDecks(
			ungroupedDecks,
			classNameById,
		);
		const totalWords = sortedUngroupedDecks.reduce(
			(sum, d) => sum + d.wordCount,
			0,
		);
		sections.push({
			key: "ungrouped",
			groupId: null,
			name: "Chưa phân nhóm",
			decks: sortedUngroupedDecks,
			totalWords,
			isUngrouped: true,
		});
	}

	return sections;
}

function dedupeAndChunkDeckIds(
	deckIds: ReadonlyArray<string>,
	maxPerBatch: number,
): string[][] {
	const limit = Math.max(1, Math.trunc(maxPerBatch));
	const unique = [...new Set(deckIds)];
	if (unique.length === 0) return [];
	const chunks: string[][] = [];
	for (let i = 0; i < unique.length; i += limit) {
		chunks.push(unique.slice(i, i + limit));
	}
	return chunks;
}

/** Khử trùng `deckIds` và chia thành từng lô tối đa 50 bộ từ (giới hạn `POST /decks/move-group`). */
export function chunkBulkMoveDeckIds(
	deckIds: ReadonlyArray<string>,
	maxPerBatch: number = VOCAB_DECK_BULK_GROUP_MAX,
): string[][] {
	return dedupeAndChunkDeckIds(deckIds, maxPerBatch);
}

/** Khử trùng `deckIds` và chia thành từng lô tối đa 50 bộ từ (giới hạn `POST /decks/delete-bulk`). */
export function chunkBulkDeleteDeckIds(
	deckIds: ReadonlyArray<string>,
	maxPerBatch: number = VOCAB_DECK_BULK_DELETE_MAX,
): string[][] {
	return dedupeAndChunkDeckIds(deckIds, maxPerBatch);
}

export interface VocabBulkDeleteContext {
	isClassContext: boolean;
	className: string | null;
	deckCount: number;
	totalWords: number;
	previewDecks: Array<{ id: string; title: string }>;
	remainingPreviewCount: number;
}

/**
 * Xác định ngữ cảnh xoá hàng loạt (lớp học vs ngân hàng/hỗn hợp), tên lớp (nếu chọn cùng 1 lớp),
 * tổng số từ và danh sách xem trước tối đa `previewLimit` bộ từ.
 */
export function resolveVocabBulkDeleteContext(opts: {
	filteredDecks: ReadonlyArray<KernelVocabDeckRow>;
	selectedDeckIds: ReadonlySet<string>;
	targetClassId: string | null;
	classNameById: ReadonlyMap<string, string>;
	previewLimit?: number;
}): VocabBulkDeleteContext {
	const {
		filteredDecks,
		selectedDeckIds,
		targetClassId,
		classNameById,
		previewLimit = 5,
	} = opts;
	const selectedDecks = filteredDecks.filter((d) => selectedDeckIds.has(d.id));
	let isClassContext = false;
	let className: string | null = null;

	if (targetClassId !== null) {
		isClassContext = true;
		className = classNameById.get(targetClassId) ?? null;
	} else if (selectedDecks.length > 0 && selectedDecks.every(hasClassId)) {
		isClassContext = true;
		const distinctClassIds = new Set(
			selectedDecks
				.map((d) => d.classId)
				.filter((id): id is string => typeof id === "string" && id.length > 0),
		);
		if (distinctClassIds.size === 1) {
			const [onlyClassId] = distinctClassIds;
			if (onlyClassId) {
				className = classNameById.get(onlyClassId) ?? null;
			}
		}
	}

	const totalWords = selectedDecks.reduce((sum, d) => sum + d.wordCount, 0);
	const clampedLimit = Math.max(0, Math.trunc(previewLimit));
	const previewDecks = selectedDecks
		.slice(0, clampedLimit)
		.map((d) => ({ id: d.id, title: d.title }));
	const remainingPreviewCount = Math.max(
		0,
		selectedDecks.length - previewDecks.length,
	);

	return {
		isClassContext,
		className,
		deckCount: selectedDecks.length,
		totalWords,
		previewDecks,
		remainingPreviewCount,
	};
}

/**
 * Kiểm tra xem mọi bộ từ đang chọn có đã thuộc sẵn `targetGroupId` (so sánh `deck.groupId ?? null` thô
 * để vẫn cho phép dọn bộ từ mang `groupId` mồ côi về `null`) hay không.
 */
export function areAllSelectedDecksInGroup(
	decks: ReadonlyArray<KernelVocabDeckRow>,
	selectedDeckIds: ReadonlySet<string>,
	targetGroupId: string | null,
): boolean {
	if (selectedDeckIds.size === 0) return true;
	let matched = 0;
	for (const deck of decks) {
		if (!selectedDeckIds.has(deck.id)) continue;
		matched += 1;
		if ((deck.groupId ?? null) !== targetGroupId) {
			return false;
		}
	}
	return matched > 0;
}

export interface TargetVocabDeckProvenance {
	targetIds: Set<string>;
	targetSourceDeckIds: Set<string>;
	targetSourceLibraryIds: Set<string>;
}

/**
 * Index canonical provenance identifiers already present at a destination scope
 * so client UI previews match `POST /api/kernel/vocab/decks/clone` deduplication.
 */
export function buildTargetVocabDeckProvenance(
	targetDecks: ReadonlyArray<
		Pick<KernelVocabDeckRow, "id" | "sourceDeckId" | "sourceLibraryDeckId">
	>,
): TargetVocabDeckProvenance {
	const targetIds = new Set<string>();
	const targetSourceDeckIds = new Set<string>();
	const targetSourceLibraryIds = new Set<string>();
	for (const deck of targetDecks) {
		targetIds.add(deck.id);
		if (deck.sourceDeckId) {
			targetSourceDeckIds.add(deck.sourceDeckId);
		}
		if (deck.sourceLibraryDeckId) {
			targetSourceLibraryIds.add(deck.sourceLibraryDeckId);
		}
	}
	return { targetIds, targetSourceDeckIds, targetSourceLibraryIds };
}

/**
 * Determine whether `deck` is already represented at `targetClassId` via
 * self-target, direct clone, transitive sibling, reverse hub, or library origin.
 */
export function isVocabDeckAlreadyInTarget(
	deck: Pick<
		KernelVocabDeckRow,
		"id" | "classId" | "sourceDeckId" | "sourceLibraryDeckId"
	>,
	targetClassId: string | null,
	provenance: TargetVocabDeckProvenance,
): boolean {
	if ((deck.classId ?? null) === targetClassId) return true;
	if (provenance.targetIds.has(deck.id)) return true;
	if (provenance.targetSourceDeckIds.has(deck.id)) return true;
	if (
		deck.sourceDeckId != null &&
		(provenance.targetIds.has(deck.sourceDeckId) ||
			provenance.targetSourceDeckIds.has(deck.sourceDeckId))
	) {
		return true;
	}
	if (
		deck.sourceLibraryDeckId != null &&
		provenance.targetSourceLibraryIds.has(deck.sourceLibraryDeckId)
	) {
		return true;
	}
	return false;
}

export interface GroupSourceBucket {
	key: string;
	sourceClassId: string | null;
	label: string;
	decks: KernelVocabDeckRow[];
}

/**
 * Split a group's decks by source scope ("Ngân hàng riêng" first, then classes sorted in Vietnamese)
 * so bulk class assignment never pulls duplicate siblings from multiple copies of the same group.
 */
export function resolveGroupSourceBuckets(
	decksInGroup: ReadonlyArray<KernelVocabDeckRow>,
	classesById: ReadonlyMap<string, { id: string; name: string }>,
): GroupSourceBucket[] {
	const independentDecks: KernelVocabDeckRow[] = [];
	const classBucketsMap = new Map<string, KernelVocabDeckRow[]>();

	for (const deck of decksInGroup) {
		if (!hasClassId(deck) || !deck.classId) {
			independentDecks.push(deck);
			continue;
		}
		const bucket = classBucketsMap.get(deck.classId) ?? [];
		bucket.push(deck);
		classBucketsMap.set(deck.classId, bucket);
	}

	const classBuckets: GroupSourceBucket[] = [];
	for (const [classId, decks] of classBucketsMap) {
		const className = classesById.get(classId)?.name;
		classBuckets.push({
			key: `class:${classId}`,
			sourceClassId: classId,
			label: className ? `Lớp ${className}` : "Lớp học",
			decks: sortTeacherVocabDecks(decks),
		});
	}
	classBuckets.sort(
		(a, b) =>
			VI_NUMERIC_COLLATOR.compare(a.label, b.label) ||
			(a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
	);

	const result: GroupSourceBucket[] = [];
	if (independentDecks.length > 0) {
		result.push({
			key: "independent",
			sourceClassId: null,
			label: "Ngân hàng riêng",
			decks: sortTeacherVocabDecks(independentDecks),
		});
	}
	result.push(...classBuckets);
	return result;
}

/**
 * Choose the initial source bucket key given an optional UI filter (`"all-classes"` -> first class bucket).
 */
export function pickDefaultGroupSourceKey(
	buckets: ReadonlyArray<GroupSourceBucket>,
	initialSource?: string | null,
): string {
	const firstBucket = buckets[0];
	if (!firstBucket) return "";
	if (initialSource === "all-classes") {
		return (
			buckets.find((b) => b.key.startsWith("class:"))?.key ?? firstBucket.key
		);
	}
	if (initialSource && buckets.some((b) => b.key === initialSource)) {
		return initialSource;
	}
	return firstBucket.key;
}
