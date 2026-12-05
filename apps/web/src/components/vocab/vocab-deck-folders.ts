import {
	type KernelVocabDeckRow,
	type KernelVocabGroupRow,
	VOCAB_DECK_BULK_GROUP_MAX,
} from "@teacher-os/api/contracts";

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
 * bỏ qua nhóm không có bộ từ nào trong tập đang hiển thị, và đưa các bộ từ chưa phân
 * nhóm (hoặc có `groupId` không còn tồn tại) vào khối `"Chưa phân nhóm"` ở cuối.
 */
export function groupTeacherVocabDecks(
	decks: ReadonlyArray<KernelVocabDeckRow>,
	groups: ReadonlyArray<KernelVocabGroupRow>,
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
		const totalWords = groupDecks.reduce((sum, d) => sum + d.wordCount, 0);
		sections.push({
			key: group.id,
			groupId: group.id,
			name: group.name,
			decks: groupDecks,
			totalWords,
			isUngrouped: false,
		});
	}

	if (ungroupedDecks.length > 0) {
		const totalWords = ungroupedDecks.reduce((sum, d) => sum + d.wordCount, 0);
		sections.push({
			key: "ungrouped",
			groupId: null,
			name: "Chưa phân nhóm",
			decks: ungroupedDecks,
			totalWords,
			isUngrouped: true,
		});
	}

	return sections;
}

/** Khử trùng `deckIds` và chia thành từng lô tối đa 50 bộ từ (giới hạn `POST /decks/move-group`). */
export function chunkBulkMoveDeckIds(
	deckIds: ReadonlyArray<string>,
	maxPerBatch: number = VOCAB_DECK_BULK_GROUP_MAX,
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
