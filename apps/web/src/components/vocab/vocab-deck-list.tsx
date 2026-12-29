import { Link } from "@tanstack/react-router";
import type {
	KernelVocabDeckRow,
	KernelVocabGroupRow,
} from "@teacher-os/api/contracts";
import { formatVocabLessonDeckTitle } from "@teacher-os/api/lib/vocab-csv";
import { isClassScopedRole } from "@teacher-os/auth/role";
import {
	Check,
	ChevronDown,
	ChevronRight,
	Folder,
	FolderInput,
	FolderOpen,
	Link2,
	Plus,
	Trash2,
} from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { ShareToBankButton } from "@/components/content/share-to-bank-button";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { SectionLabel } from "@/components/ui/section-label";
import {
	contentReadOnlyReason,
	defaultAuthoringClassId,
	isPrivateContent,
	useCanEditContent,
} from "@/lib/content-ownership";
import { useData } from "@/lib/data-store";
import { PORTAL } from "@/lib/portal";
import {
	useVocabCopyLink,
	type VocabCopyLinkController,
} from "./use-vocab-copy-link";
import { VocabAssignGroupToClassModal } from "./vocab-assign-group-modal";
import {
	IMPORT_CSV_LABEL,
	VocabCsvImportDialog,
} from "./vocab-csv-import-dialog";
import { VocabDeckEditorDialog } from "./vocab-deck-editor";
import {
	areAllSelectedDecksInGroup,
	centerIndependentLabel,
	chunkBulkDeleteDeckIds,
	chunkBulkMoveDeckIds,
	groupTeacherVocabDecks,
	hasClassId,
	resolveTeacherVocabSourceScope,
	resolveVocabBulkDeleteContext,
	vocabDeckSourceLabel,
} from "./vocab-deck-folders";
import { VocabDeckWordsDialog } from "./vocab-deck-words-dialog";
import {
	VocabGroupManagerModal,
	type VocabGroupManagerModalProps,
} from "./vocab-group-manager-modal";
import { VocabGroupSelectField } from "./vocab-group-select-field";
import { VocabLibraryDialog } from "./vocab-library-dialog";
import { VocabSuggestDialog } from "./vocab-suggest-dialog";

function formatDeckLessonMeta(
	lessonNumber: number | null | undefined,
	topic: string | null | undefined,
): string | null {
	const cleanTopic = topic?.trim() ?? "";
	const hasLesson =
		typeof lessonNumber === "number" &&
		Number.isInteger(lessonNumber) &&
		lessonNumber >= 1;
	if (hasLesson && cleanTopic) {
		return `Buổi ${String(lessonNumber).padStart(2, "0")} · ${cleanTopic}`;
	}
	if (hasLesson) {
		return `Buổi ${String(lessonNumber).padStart(2, "0")}`;
	}
	return cleanTopic || null;
}

function DeckMetadataFields({
	groups,
	groupId,
	lessonNumber,
	topic,
	title,
	lessonInvalid,
	suggestedTitle,
	disabled = false,
	groupTestIdPrefix,
	onGroupChange,
	onLessonChange,
	onTopicChange,
	onTitleChange,
}: {
	groups: ReadonlyArray<KernelVocabGroupRow>;
	groupId: string;
	lessonNumber: string;
	topic: string;
	title: string;
	lessonInvalid: boolean;
	suggestedTitle: string;
	disabled?: boolean;
	groupTestIdPrefix: string;
	onGroupChange: (groupId: string) => void;
	onLessonChange: (value: string) => void;
	onTopicChange: (value: string) => void;
	onTitleChange: (value: string) => void;
}) {
	const lessonInputId = useId();
	const topicInputId = useId();
	const titleInputId = useId();

	return (
		<>
			<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
				<div className="flex flex-col gap-1.5">
					<label
						htmlFor={lessonInputId}
						className="font-medium text-foreground text-sm leading-none"
					>
						Buổi học (Lesson)
					</label>
					<Input
						id={lessonInputId}
						type="number"
						min={1}
						max={9999}
						value={lessonNumber}
						onChange={(e) => onLessonChange(e.target.value)}
						placeholder="Ví dụ: 1"
						aria-label="Số buổi học"
						aria-invalid={lessonInvalid || undefined}
						disabled={disabled}
					/>
					{lessonInvalid ? (
						<span className="text-destructive text-xs">
							Số buổi học phải là số nguyên từ 1 đến 9999.
						</span>
					) : null}
				</div>
				<div className="flex flex-col gap-1.5">
					<label
						htmlFor={topicInputId}
						className="font-medium text-foreground text-sm leading-none"
					>
						Chủ đề (Topic)
					</label>
					<Input
						id={topicInputId}
						maxLength={200}
						value={topic}
						onChange={(e) => onTopicChange(e.target.value)}
						placeholder="Ví dụ: Friends & Introductions"
						aria-label="Chủ đề"
						disabled={disabled}
					/>
				</div>
			</div>
			<VocabGroupSelectField
				groups={groups}
				value={groupId}
				onChange={onGroupChange}
				disabled={disabled}
				testIdPrefix={groupTestIdPrefix}
			/>
			<div className="flex flex-col gap-1.5">
				<label
					htmlFor={titleInputId}
					className="font-medium text-foreground text-sm leading-none"
				>
					Tiêu đề bộ từ
				</label>
				<Input
					id={titleInputId}
					maxLength={200}
					value={title}
					onChange={(e) => onTitleChange(e.target.value)}
					placeholder={suggestedTitle || "Ví dụ: Topic 1: Environment"}
					aria-label="Tiêu đề bộ từ"
					disabled={disabled}
				/>
			</div>
		</>
	);
}

function parseDeckMetaDraft(
	lessonText: string,
	topicText: string,
	titleText: string,
) {
	const trimmedLesson = lessonText.trim();
	let parsedLesson: number | null = null;
	if (trimmedLesson.length > 0) {
		if (!/^\d+$/.test(trimmedLesson)) {
			parsedLesson = Number.NaN;
		} else {
			const num = Number.parseInt(trimmedLesson, 10);
			parsedLesson = num >= 1 && num <= 9999 ? num : Number.NaN;
		}
	}
	const lessonInvalid = parsedLesson !== null && Number.isNaN(parsedLesson);
	const validLesson =
		parsedLesson !== null && !Number.isNaN(parsedLesson) ? parsedLesson : null;
	const cleanTopic = topicText.trim();
	const suggestedTitle = formatVocabLessonDeckTitle(validLesson, cleanTopic);
	const effectiveTitle = titleText.trim() || suggestedTitle;
	return {
		lessonInvalid,
		validLesson,
		cleanTopic,
		suggestedTitle,
		effectiveTitle,
	};
}

function DeckListRow({
	deck,
	sourceBadgeLabel,
	groupName,
	pendingCount,
	copied,
	selected,
	readOnly,
	onToggleSelect,
	onCopyLink,
	onSuggest,
	onView,
	onRename,
	onEdit,
	onDelete,
	onShared,
}: {
	deck: KernelVocabDeckRow;
	sourceBadgeLabel: string;
	groupName: string | null;
	pendingCount: number;
	copied: boolean;
	selected: boolean;
	/** Bộ từ người xem không được sửa: chỉ xem, gợi ý và gán vào lớp. */
	readOnly: boolean;
	onToggleSelect: (deckId: string) => void;
	onCopyLink?: (deck: { id: string; title: string }) => void;
	onSuggest: (deck: { id: string; title: string }) => void;
	onView: (deck: KernelVocabDeckRow) => void;
	onRename: (deck: KernelVocabDeckRow) => void;
	onEdit: (deckId: string) => void;
	onDelete: (deck: {
		id: string;
		title: string;
		classId: string | null;
	}) => void;
	onShared: () => Promise<unknown>;
}) {
	const lessonMeta = formatDeckLessonMeta(deck.lessonNumber, deck.topic);
	const canCopyStudentLink = Boolean(onCopyLink) && hasClassId(deck);
	return (
		<div
			data-testid={`vocab-deck-row-${deck.id}`}
			className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors ${
				selected ? "bg-muted/60" : "hover:bg-muted/50"
			}`}
		>
			<div
				className={`flex min-w-0 max-w-full flex-1 items-start gap-3 ${
					// Bộ riêng có thêm nút chia sẻ: hết chỗ thì hàng nút xuống dòng, không
					// ép tên bộ từ.
					isPrivateContent(deck) ? "basis-64" : ""
				}`}
			>
				{!readOnly && (
					<input
						type="checkbox"
						checked={selected}
						data-testid={`vocab-deck-select-${deck.id}`}
						aria-label={`Chọn bộ từ ${deck.title}`}
						onChange={() => onToggleSelect(deck.id)}
						className="mt-1 size-4 flex-none cursor-pointer rounded accent-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
					/>
				)}
				<div className="min-w-0 max-w-full flex-1">
					<div className="flex flex-wrap items-center gap-2">
						<p className="truncate font-medium text-foreground text-sm">
							{deck.title}
						</p>
						<span
							data-testid={`vocab-deck-source-badge-${deck.id}`}
							className="rounded rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground uppercase tracking-widest"
						>
							{sourceBadgeLabel}
						</span>
						{groupName ? (
							<span
								data-testid={`vocab-deck-group-badge-${deck.id}`}
								className="rounded-md border border-border bg-secondary px-1.5 py-0.5 text-foreground text-xs"
							>
								{groupName}
							</span>
						) : null}
						{deck.sourceLibraryDeckId ? (
							<span
								data-testid={`vocab-deck-library-badge-${deck.id}`}
								className="rounded rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground uppercase tracking-widest"
							>
								Thư viện
							</span>
						) : null}
						{pendingCount > 0 ? (
							<span
								data-testid={`vocab-deck-pending-badge-${deck.id}`}
								className="rounded rounded-md border border-input bg-transparent px-1.5 py-0.5 font-mono text-[10px] text-primary uppercase tracking-widest"
							>
								{pendingCount} chờ
							</span>
						) : null}
						{lessonMeta ? (
							<span
								data-testid={`vocab-deck-lesson-meta-${deck.id}`}
								className="rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground text-xs"
							>
								{lessonMeta}
							</span>
						) : null}
					</div>
					<p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
						{deck.wordCount} từ · {deck.lang}
					</p>
				</div>
			</div>
			<div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
				{canCopyStudentLink && onCopyLink ? (
					<Button
						type="button"
						size="sm"
						variant="secondary"
						data-testid={`vocab-copy-link-deck-${deck.id}`}
						aria-label={
							copied
								? `Đã sao chép link bộ từ ${deck.title}`
								: `Sao chép link bộ từ ${deck.title}`
						}
						onClick={() => onCopyLink({ id: deck.id, title: deck.title })}
					>
						{copied ? (
							<Check aria-hidden="true" className="size-3.5" />
						) : (
							<Link2 aria-hidden="true" className="size-3.5" />
						)}
						{copied ? "Đã sao chép" : "Sao chép link"}
					</Button>
				) : null}
				<Button
					size="sm"
					variant="secondary"
					data-testid={`vocab-suggest-deck-${deck.id}`}
					onClick={() => onSuggest({ id: deck.id, title: deck.title })}
				>
					Gợi ý
				</Button>
				<ShareToBankButton
					kind="vocab_deck"
					item={deck}
					compact
					onShared={onShared}
				/>
				{readOnly ? (
					<Button
						size="sm"
						variant="secondary"
						data-testid={`vocab-view-deck-${deck.id}`}
						onClick={() => onView(deck)}
					>
						Xem từ
					</Button>
				) : (
					<>
						<Button
							size="sm"
							variant="secondary"
							data-testid={`vocab-rename-deck-${deck.id}`}
							onClick={() => onRename(deck)}
						>
							Sửa
						</Button>
						<Button
							size="sm"
							variant="secondary"
							data-testid={`vocab-edit-deck-${deck.id}`}
							onClick={() => onEdit(deck.id)}
						>
							Soạn từ vựng
						</Button>
						<Button
							size="sm"
							variant="ghost"
							data-testid={`vocab-delete-deck-${deck.id}`}
							onClick={() =>
								onDelete({
									id: deck.id,
									title: deck.title,
									classId: deck.classId,
								})
							}
						>
							Xoá
						</Button>
					</>
				)}
			</div>
		</div>
	);
}

export interface VocabDeckListProps {
	classId?: string | null;
	lockedGroupId?: string | null;
	sourceFilter?: string;
	onSourceFilterChange?: (nextSource: string) => void;
	defaultSourceFilter?: "independent" | "all";
	copyController?: VocabCopyLinkController;
}

/**
 * Danh sách bộ từ vựng (#359, #363):
 * - Khi truyền `classId` (trang chi tiết lớp): chỉ hiển thị bộ từ thuộc lớp đó (`deck.classId === classId`).
 * - Khi `classId` là `null` hoặc không truyền (trang Từ vựng hub `/vocab`): mặc định lọc theo nguồn
 *   "Ngân hàng riêng" (`classId === null`) để tránh hiển thị lặp với các bản đã clone vào lớp học,
 *   đồng thời cung cấp bộ lọc nguồn ("Ngân hàng riêng" / "Theo lớp" / "Lớp {name}" / "Tất cả nguồn")
 *   kết hợp bộ lọc nhóm bộ từ.
 * - Khi truyền `lockedGroupId` (trang chi tiết nhóm `/vocab/groups/$groupId`): khóa danh sách theo
 *   nhóm đó, hiển thị dạng bảng phẳng kèm select-all và mặc định nguồn `"all"`.
 */
export function VocabDeckList({
	classId = null,
	lockedGroupId = null,
	sourceFilter: controlledSourceFilter,
	onSourceFilterChange,
	defaultSourceFilter,
	copyController,
}: VocabDeckListProps) {
	const { data, dispatch, refresh } = useData();
	const targetClassId =
		typeof classId === "string" && classId.length > 0 ? classId : null;
	const isHubMode = targetClassId === null;
	const isClassScoped = isClassScopedRole(data.viewer?.role);
	const canEditContent = useCanEditContent();
	// Trung tâm có nhiều giáo viên gọi bộ từ không gắn lớp là kho chung.
	const usesBankName = isClassScoped || PORTAL === "center";
	const isReadOnlyDeck = (deck: KernelVocabDeckRow) =>
		!hasClassId(deck) && !canEditContent(deck);
	const deckSourceLabel = (deck: KernelVocabDeckRow) =>
		vocabDeckSourceLabel(
			deck,
			classNameById,
			usesBankName ? "Kho chung" : undefined,
		);
	const normalizedLockedGroupId =
		typeof lockedGroupId === "string" && lockedGroupId.trim().length > 0
			? lockedGroupId.trim()
			: null;
	const isLockedGroup = normalizedLockedGroupId !== null;
	// Bộ từ của giáo viên đứng lớp luôn thuộc một lớp: mặc định chỉ xem kho chung
	// thì bộ vừa tạo sẽ không hiện ra.
	const resolvedDefaultSource: "independent" | "all" =
		defaultSourceFilter ??
		(isLockedGroup || isClassScoped ? "all" : "independent");

	const allScopedDecks = useMemo(() => {
		return data.vocabDecks.filter((deck) => {
			if (
				!isHubMode &&
				!(deck.classId != null && deck.classId === targetClassId)
			) {
				return false;
			}
			if (isLockedGroup && deck.groupId !== normalizedLockedGroupId) {
				return false;
			}
			return true;
		});
	}, [
		data.vocabDecks,
		isHubMode,
		isLockedGroup,
		normalizedLockedGroupId,
		targetClassId,
	]);

	const classNameById = useMemo(() => {
		const map = new Map<string, string>();
		for (const cls of data.classes) {
			map.set(cls.id, cls.name);
		}
		return map;
	}, [data.classes]);

	const [internalSourceFilter, setInternalSourceFilter] = useState<string>(
		resolvedDefaultSource,
	);
	const activeSourceFilter =
		controlledSourceFilter !== undefined
			? controlledSourceFilter
			: internalSourceFilter;

	const updateSourceFilter = (nextSource: string) => {
		if (onSourceFilterChange) {
			onSourceFilterChange(nextSource);
		}
		if (controlledSourceFilter === undefined) {
			setInternalSourceFilter(nextSource);
		}
	};

	const {
		independentCount,
		classDeckCount,
		sourceOptions,
		effectiveSourceFilter,
		decks,
	} = useMemo(
		() =>
			resolveTeacherVocabSourceScope({
				scopedDecks: allScopedDecks,
				classes: data.classes,
				isHubMode,
				sourceFilter: activeSourceFilter,
				defaultSourceFilter: resolvedDefaultSource,
				independentLabel: usesBankName
					? centerIndependentLabel(allScopedDecks)
					: undefined,
			}),
		[
			allScopedDecks,
			data.classes,
			isHubMode,
			activeSourceFilter,
			resolvedDefaultSource,
			usesBankName,
		],
	);

	// Bộ từ do giáo viên đứng lớp tạo luôn thuộc một lớp của họ. Ở trang chung,
	// họ chọn lớp trước; các vai trò khác tạo thẳng vào ngân hàng của trung tâm.
	const [pickedClassId, setPickedClassId] = useState("");
	const sourceClassId = effectiveSourceFilter.startsWith("class:")
		? effectiveSourceFilter.slice("class:".length)
		: undefined;
	const authoringClassId = isHubMode
		? isClassScoped
			? (data.classes.find((cls) => cls.id === pickedClassId)?.id ??
				defaultAuthoringClassId(data.classes, sourceClassId) ??
				null)
			: null
		: targetClassId;
	const canCreate = !isClassScoped || authoringClassId !== null;
	const showAuthoringClassSelect =
		isHubMode && isClassScoped && data.classes.length > 0;

	const pendingCountByDeckId = useMemo(() => {
		const map = new Map<string, number>();
		for (const sug of data.vocabSuggestions ?? []) {
			map.set(sug.deckId, (map.get(sug.deckId) ?? 0) + 1);
		}
		return map;
	}, [data.vocabSuggestions]);

	const sortedGroups = useMemo(
		() =>
			[...data.vocabGroups].sort((a, b) => a.name.localeCompare(b.name, "vi")),
		[data.vocabGroups],
	);

	const groupNameById = useMemo(() => {
		const map = new Map<string, string>();
		for (const group of data.vocabGroups) {
			map.set(group.id, group.name);
		}
		return map;
	}, [data.vocabGroups]);

	const { deckCountByGroupId, ungroupedCount } = useMemo(() => {
		const counts = new Map<string, number>();
		let ungrouped = 0;
		for (const deck of decks) {
			if (deck.groupId && groupNameById.has(deck.groupId)) {
				counts.set(deck.groupId, (counts.get(deck.groupId) ?? 0) + 1);
			} else {
				ungrouped += 1;
			}
		}
		return { deckCountByGroupId: counts, ungroupedCount: ungrouped };
	}, [decks, groupNameById]);

	const [groupFilter, setGroupFilter] = useState<string>("all");
	const effectiveGroupFilter = useMemo(() => {
		if (normalizedLockedGroupId) {
			return normalizedLockedGroupId;
		}
		if (groupFilter === "all" || groupFilter === "ungrouped") {
			return groupFilter;
		}
		return groupNameById.has(groupFilter) ? groupFilter : "all";
	}, [groupFilter, groupNameById, normalizedLockedGroupId]);

	const filteredDecks = useMemo(() => {
		if (normalizedLockedGroupId) {
			return decks;
		}
		if (effectiveGroupFilter === "all") return decks;
		if (effectiveGroupFilter === "ungrouped") {
			return decks.filter(
				(deck) => !deck.groupId || !groupNameById.has(deck.groupId),
			);
		}
		return decks.filter((deck) => deck.groupId === effectiveGroupFilter);
	}, [decks, effectiveGroupFilter, groupNameById, normalizedLockedGroupId]);

	const showSourceFilter = isHubMode && classDeckCount > 0;
	const showGroupFilter =
		!isLockedGroup &&
		decks.length > 0 &&
		(sortedGroups.length > 0 || effectiveGroupFilter !== "all");
	const showFilterBar = showSourceFilter || showGroupFilter;
	const hasActiveFilter =
		(!isLockedGroup && effectiveGroupFilter !== "all") ||
		(isHubMode && effectiveSourceFilter !== resolvedDefaultSource);

	const handleClearFilters = () => {
		if (!isLockedGroup) {
			setGroupFilter("all");
		}
		if (isHubMode) {
			updateSourceFilter(resolvedDefaultSource);
		}
	};

	const [createOpen, setCreateOpen] = useState(false);
	const [libraryOpen, setLibraryOpen] = useState(false);
	const [csvImportOpen, setCsvImportOpen] = useState(false);
	const [groupManagerOpen, setGroupManagerOpen] = useState(false);
	const [groupManagerInitialAction, setGroupManagerInitialAction] =
		useState<VocabGroupManagerModalProps["initialAction"]>(null);
	const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(
		() => new Set(),
	);
	const [selectedDeckIds, setSelectedDeckIds] = useState<Set<string>>(
		() => new Set(),
	);
	const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
	const [bulkMoveTargetGroupId, setBulkMoveTargetGroupId] = useState("");
	const [bulkMoveSaving, setBulkMoveSaving] = useState(false);
	const [bulkMoveError, setBulkMoveError] = useState<string | null>(null);
	const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
	const [bulkDeleteSaving, setBulkDeleteSaving] = useState(false);
	const [bulkDeleteError, setBulkDeleteError] = useState<string | null>(null);
	const [newTitle, setNewTitle] = useState("");
	const [newLessonNumber, setNewLessonNumber] = useState("");
	const [newTopic, setNewTopic] = useState("");
	const [newGroupId, setNewGroupId] = useState("");
	const [createSaving, setCreateSaving] = useState(false);
	const [renamingDeck, setRenamingDeck] = useState<KernelVocabDeckRow | null>(
		null,
	);
	const [renameTitle, setRenameTitle] = useState("");
	const [renameLessonNumber, setRenameLessonNumber] = useState("");
	const [renameTopic, setRenameTopic] = useState("");
	const [renameGroupId, setRenameGroupId] = useState("");
	const [renameSaving, setRenameSaving] = useState(false);
	const [editingDeckId, setEditingDeckId] = useState<string | null>(null);
	const [viewingDeck, setViewingDeck] = useState<KernelVocabDeckRow | null>(
		null,
	);
	const [suggestingDeck, setSuggestingDeck] = useState<{
		id: string;
		title: string;
	} | null>(null);
	const [deletingDeck, setDeletingDeck] = useState<{
		id: string;
		title: string;
		classId: string | null;
	} | null>(null);
	const [deleteSaving, setDeleteSaving] = useState(false);
	const internalCopy = useVocabCopyLink();
	const copy = copyController ?? internalCopy;
	const copiedDeckId =
		copy.copiedTarget?.kind === "deck" ? copy.copiedTarget.id : null;
	const copiedGroupId =
		copy.copiedTarget?.kind === "group" ? copy.copiedTarget.id : null;
	const {
		copiedTarget: activeCopiedTarget,
		clearCopyFeedback,
		clearIfMatches,
	} = copy;

	useEffect(() => {
		if (!activeCopiedTarget) return;
		if (activeCopiedTarget.kind === "deck") {
			const stillCopyable = filteredDecks.some(
				(deck) => deck.id === activeCopiedTarget.id && hasClassId(deck),
			);
			if (!stillCopyable) {
				clearCopyFeedback();
			}
			return;
		}
		const stillCopyableGroup = filteredDecks.some(
			(deck) => deck.groupId === activeCopiedTarget.id && hasClassId(deck),
		);
		if (!stillCopyableGroup) {
			clearCopyFeedback();
		}
	}, [activeCopiedTarget, clearCopyFeedback, filteredDecks]);

	const createDraft = useMemo(
		() => parseDeckMetaDraft(newLessonNumber, newTopic, newTitle),
		[newLessonNumber, newTopic, newTitle],
	);
	const renameDraft = useMemo(
		() => parseDeckMetaDraft(renameLessonNumber, renameTopic, renameTitle),
		[renameLessonNumber, renameTopic, renameTitle],
	);

	const resetCreateForm = () => {
		setNewTitle("");
		setNewLessonNumber("");
		setNewTopic("");
		setNewGroupId("");
	};

	const openCreateModal = (preselectedGroupId?: string) => {
		setNewTitle("");
		setNewLessonNumber("");
		setNewTopic("");
		const validId =
			preselectedGroupId && groupNameById.has(preselectedGroupId)
				? preselectedGroupId
				: "";
		setNewGroupId(validId);
		setCreateOpen(true);
	};

	const closeCreateModal = () => {
		setCreateOpen(false);
		resetCreateForm();
	};

	const activeFilterGroupId =
		effectiveGroupFilter !== "all" &&
		effectiveGroupFilter !== "ungrouped" &&
		groupNameById.has(effectiveGroupFilter)
			? effectiveGroupFilter
			: "";

	const folderSections = useMemo(
		() => groupTeacherVocabDecks(filteredDecks, sortedGroups, classNameById),
		[filteredDecks, sortedGroups, classNameById],
	);

	// Reset folder collapse, selection & bulk/dialog states when switching hub/class/group scope.
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset scoped UI state when targetClassId or normalizedLockedGroupId changes
	useEffect(() => {
		setCollapsedFolders(new Set());
		setSelectedDeckIds(new Set());
		setBulkMoveOpen(false);
		setBulkMoveError(null);
		setBulkDeleteOpen(false);
		setBulkDeleteError(null);
		setCreateOpen(false);
		setCsvImportOpen(false);
		setAssigningGroup(null);
		setRenamingDeck(null);
		setEditingDeckId(null);
		setSuggestingDeck(null);
		setViewingDeck(null);
		setDeletingDeck(null);
		setDeleteSaving(false);
	}, [targetClassId, normalizedLockedGroupId]);

	const [assigningGroup, setAssigningGroup] = useState<{
		id: string;
		name: string;
		initialSource: string | null;
	} | null>(null);

	// Prune selection against visible decks so hidden/filtered decks are never moved or deleted implicitly.
	useEffect(() => {
		if (bulkMoveSaving || bulkDeleteSaving) return;
		const visibleIds = new Set(filteredDecks.map((d) => d.id));
		setSelectedDeckIds((prev) => {
			if (prev.size === 0) return prev;
			let changed = false;
			const next = new Set<string>();
			for (const id of prev) {
				if (visibleIds.has(id)) {
					next.add(id);
				} else {
					changed = true;
				}
			}
			return changed ? next : prev;
		});
	}, [filteredDecks, bulkMoveSaving, bulkDeleteSaving]);

	useEffect(() => {
		if (!bulkMoveSaving && !bulkMoveError && selectedDeckIds.size === 0) {
			setBulkMoveOpen(false);
		}
	}, [bulkMoveSaving, bulkMoveError, selectedDeckIds.size]);

	useEffect(() => {
		if (!bulkDeleteSaving && !bulkDeleteError && selectedDeckIds.size === 0) {
			setBulkDeleteOpen(false);
		}
	}, [bulkDeleteSaving, bulkDeleteError, selectedDeckIds.size]);

	const toggleFolderExpanded = (folderKey: string) => {
		setCollapsedFolders((prev) => {
			const next = new Set(prev);
			if (next.has(folderKey)) {
				next.delete(folderKey);
			} else {
				next.add(folderKey);
			}
			return next;
		});
	};

	const allFoldersCollapsed =
		folderSections.length >= 2 &&
		effectiveGroupFilter === "all" &&
		folderSections.every((section) => collapsedFolders.has(section.key));

	const handleToggleAllFolders = () => {
		if (allFoldersCollapsed) {
			setCollapsedFolders(new Set());
		} else {
			setCollapsedFolders(new Set(folderSections.map((s) => s.key)));
		}
	};

	const handleToggleDeckSelect = (deckId: string) => {
		setSelectedDeckIds((prev) => {
			const next = new Set(prev);
			if (next.has(deckId)) {
				next.delete(deckId);
			} else {
				next.add(deckId);
			}
			return next;
		});
	};

	const selectableDecks = filteredDecks.filter((d) => !isReadOnlyDeck(d));

	const handleToggleFolderSelect = (
		folderDecks: readonly KernelVocabDeckRow[],
	) => {
		setSelectedDeckIds((prev) => {
			const allSelected =
				folderDecks.length > 0 && folderDecks.every((d) => prev.has(d.id));
			const next = new Set(prev);
			if (allSelected) {
				for (const d of folderDecks) next.delete(d.id);
			} else {
				for (const d of folderDecks) next.add(d.id);
			}
			return next;
		});
	};

	const handleSelectAllFiltered = () => {
		setSelectedDeckIds(new Set(selectableDecks.map((d) => d.id)));
	};

	const handleClearSelection = () => {
		setSelectedDeckIds(new Set());
	};

	const openBulkMoveModal = () => {
		if (bulkMoveSaving || bulkDeleteSaving || selectedDeckIds.size === 0) {
			return;
		}
		setBulkMoveTargetGroupId(activeFilterGroupId);
		setBulkMoveError(null);
		setBulkMoveOpen(true);
	};

	const bulkDeleteCtx = useMemo(
		() =>
			resolveVocabBulkDeleteContext({
				filteredDecks,
				selectedDeckIds,
				targetClassId,
				classNameById,
			}),
		[filteredDecks, selectedDeckIds, targetClassId, classNameById],
	);

	const openBulkDeleteModal = () => {
		if (bulkMoveSaving || bulkDeleteSaving || selectedDeckIds.size === 0) {
			return;
		}
		setBulkDeleteError(null);
		setBulkDeleteOpen(true);
	};

	const clearCopiedIfDeleted = (deletedIds: readonly string[]) => {
		for (const id of deletedIds) {
			clearIfMatches("deck", id);
		}
	};

	const effectiveBulkMoveGroupId =
		bulkMoveTargetGroupId.length > 0 && groupNameById.has(bulkMoveTargetGroupId)
			? bulkMoveTargetGroupId
			: null;

	const isBulkMoveNoop = areAllSelectedDecksInGroup(
		filteredDecks,
		selectedDeckIds,
		effectiveBulkMoveGroupId,
	);

	const handleBulkMoveSubmit = async () => {
		if (bulkMoveSaving || selectedDeckIds.size === 0 || isBulkMoveNoop) return;
		const targetGroupId = effectiveBulkMoveGroupId;
		const targetGroupLabel = targetGroupId
			? (groupNameById.get(targetGroupId) ?? "thư mục đã chọn")
			: "Chưa phân nhóm";
		const targetDeckIds = filteredDecks
			.filter((d) => selectedDeckIds.has(d.id))
			.map((d) => d.id);
		const batches = chunkBulkMoveDeckIds(targetDeckIds);
		if (batches.length === 0) return;

		setBulkMoveSaving(true);
		setBulkMoveError(null);
		try {
			if (batches.length === 1 && batches[0]) {
				const res = await dispatch({
					type: "move-vocab-decks-group",
					payload: { deckIds: batches[0], groupId: targetGroupId },
				});
				if (res.kind === "refreshed") {
					setSelectedDeckIds(new Set());
					setBulkMoveOpen(false);
					toast.success(
						`Đã chuyển ${batches[0].length} bộ từ sang "${targetGroupLabel}".`,
					);
					return;
				}
				if (res.kind === "committed") {
					setSelectedDeckIds(new Set());
					const msg =
						"Đã lưu thay đổi nhưng chưa đồng bộ danh sách — vui lòng tải lại trang.";
					toast.warning(msg);
					setBulkMoveError(msg);
					return;
				}
				const msg =
					res.kind === "definite-failure"
						? res.reason
							? `Không thể chuyển bộ từ (${res.reason}).`
							: "Không thể chuyển bộ từ. Vui lòng thử lại."
						: "Không rõ kết quả mạng — hãy kiểm tra danh sách bộ từ trước khi thử lại.";
				toast.error(msg);
				setBulkMoveError(msg);
				return;
			}

			const remaining = new Set(targetDeckIds);
			const totalTargetDecks = targetDeckIds.length;
			let movedDecks = 0;

			for (const batchIds of batches) {
				const res = await dispatch(
					{
						type: "move-vocab-decks-group",
						payload: { deckIds: batchIds, groupId: targetGroupId },
					},
					{ skipRefresh: true },
				);

				if (res.kind === "committed" || res.kind === "refreshed") {
					for (const id of batchIds) {
						remaining.delete(id);
					}
					movedDecks += batchIds.length;
					setSelectedDeckIds(new Set(remaining));
					continue;
				}

				if (movedDecks > 0 || res.kind === "outcome-unknown") {
					await refresh();
				}

				const msg =
					movedDecks > 0
						? res.kind === "outcome-unknown"
							? `Đã chuyển ${movedDecks}/${totalTargetDecks} bộ, nhưng không rõ kết quả mạng ở lượt tiếp theo (${remaining.size} bộ còn lại) — hãy kiểm tra danh sách bộ từ trước khi thử lại.`
							: `Đã chuyển ${movedDecks}/${totalTargetDecks} bộ — còn ${remaining.size} bộ chưa chuyển được${
									res.reason ? ` (${res.reason})` : ""
								}. Hãy bấm thử lại cho phần còn lại.`
						: res.kind === "definite-failure"
							? res.reason
								? `Không thể chuyển bộ từ (${res.reason}).`
								: "Không thể chuyển bộ từ. Vui lòng thử lại."
							: "Không rõ kết quả mạng — hãy kiểm tra danh sách bộ từ trước khi thử lại.";
				toast.error(msg);
				setBulkMoveError(msg);
				return;
			}

			const refreshed = await refresh();
			if (!refreshed) {
				const msg =
					"Đã chuyển bộ từ nhưng chưa xác nhận danh sách — vui lòng tải lại trang.";
				toast.warning(msg);
				setBulkMoveError(msg);
				return;
			}

			setSelectedDeckIds(new Set());
			setBulkMoveOpen(false);
			toast.success(
				`Đã chuyển ${totalTargetDecks} bộ từ sang "${targetGroupLabel}".`,
			);
		} finally {
			setBulkMoveSaving(false);
		}
	};

	const handleBulkDeleteSubmit = async () => {
		if (bulkDeleteSaving || selectedDeckIds.size === 0) return;
		const isClassAction = bulkDeleteCtx.isClassContext;
		const targetDeckIds = filteredDecks
			.filter((d) => selectedDeckIds.has(d.id))
			.map((d) => d.id);
		const batches = chunkBulkDeleteDeckIds(targetDeckIds);
		if (batches.length === 0) return;

		setBulkDeleteSaving(true);
		setBulkDeleteError(null);
		try {
			if (batches.length === 1 && batches[0]) {
				const batchIds = batches[0];
				const res = await dispatch({
					type: "delete-vocab-decks-bulk",
					payload: { deckIds: batchIds },
				});
				if (res.kind === "refreshed") {
					clearCopiedIfDeleted(batchIds);
					setSelectedDeckIds(new Set());
					setBulkDeleteOpen(false);
					const count = res.deleted ?? batchIds.length;
					toast.success(
						isClassAction
							? `Đã xoá ${count} bộ từ khỏi lớp.`
							: `Đã xoá ${count} bộ từ.`,
					);
					return;
				}
				if (res.kind === "committed") {
					clearCopiedIfDeleted(batchIds);
					setSelectedDeckIds(new Set());
					const msg =
						"Đã xoá bộ từ nhưng chưa đồng bộ danh sách — vui lòng tải lại trang.";
					toast.warning(msg);
					setBulkDeleteError(msg);
					return;
				}
				if (res.kind === "outcome-unknown") {
					await refresh();
					const msg =
						"Không rõ kết quả mạng — hãy kiểm tra danh sách bộ từ trước khi thử lại.";
					toast.error(msg);
					setBulkDeleteError(msg);
					return;
				}
				if (res.status === 404) {
					await refresh();
					const msg =
						"Một số bộ từ đã bị xoá hoặc không còn tồn tại — danh sách đã được làm mới. Hãy kiểm tra lại trước khi thử lại.";
					toast.error(msg);
					setBulkDeleteError(msg);
					return;
				}
				const msg = res.reason
					? `Không thể xoá bộ từ (${res.reason}).`
					: "Không thể xoá bộ từ. Vui lòng thử lại.";
				toast.error(msg);
				setBulkDeleteError(msg);
				return;
			}

			const remaining = new Set(targetDeckIds);
			const totalTargetDecks = targetDeckIds.length;
			let deletedDecks = 0;

			for (const batchIds of batches) {
				const res = await dispatch(
					{
						type: "delete-vocab-decks-bulk",
						payload: { deckIds: batchIds },
					},
					{ skipRefresh: true },
				);

				if (res.kind === "committed" || res.kind === "refreshed") {
					clearCopiedIfDeleted(batchIds);
					for (const id of batchIds) {
						remaining.delete(id);
					}
					deletedDecks += res.deleted ?? batchIds.length;
					setSelectedDeckIds(new Set(remaining));
					continue;
				}

				const isStale404 =
					res.kind === "definite-failure" && res.status === 404;
				if (deletedDecks > 0 || res.kind === "outcome-unknown" || isStale404) {
					await refresh();
				}

				const msg =
					deletedDecks > 0
						? res.kind === "outcome-unknown"
							? `Đã xoá ${deletedDecks}/${totalTargetDecks} bộ, nhưng không rõ kết quả mạng ở lượt tiếp theo (${remaining.size} bộ còn lại) — hãy kiểm tra danh sách bộ từ trước khi thử lại.`
							: isStale404
								? `Đã xoá ${deletedDecks}/${totalTargetDecks} bộ — một số bộ trong ${remaining.size} bộ còn lại đã bị xoá trước đó và danh sách đã được làm mới.`
								: `Đã xoá ${deletedDecks}/${totalTargetDecks} bộ — còn ${remaining.size} bộ chưa xoá được${
										res.reason ? ` (${res.reason})` : ""
									}. Hãy bấm thử lại cho phần còn lại.`
						: res.kind === "outcome-unknown"
							? "Không rõ kết quả mạng — hãy kiểm tra danh sách bộ từ trước khi thử lại."
							: isStale404
								? "Một số bộ từ đã bị xoá hoặc không còn tồn tại — danh sách đã được làm mới. Hãy kiểm tra lại trước khi thử lại."
								: res.reason
									? `Không thể xoá bộ từ (${res.reason}).`
									: "Không thể xoá bộ từ. Vui lòng thử lại.";
				toast.error(msg);
				setBulkDeleteError(msg);
				return;
			}

			const refreshed = await refresh();
			if (!refreshed) {
				const msg =
					"Đã xoá bộ từ nhưng chưa xác nhận danh sách — vui lòng tải lại trang.";
				toast.warning(msg);
				setBulkDeleteError(msg);
				return;
			}

			setSelectedDeckIds(new Set());
			setBulkDeleteOpen(false);
			toast.success(
				isClassAction
					? `Đã xoá ${deletedDecks} bộ từ khỏi lớp.`
					: `Đã xoá ${deletedDecks} bộ từ.`,
			);
		} finally {
			setBulkDeleteSaving(false);
		}
	};

	const openRenameModal = (deck: KernelVocabDeckRow) => {
		setRenamingDeck(deck);
		setRenameTitle(deck.title);
		setRenameLessonNumber(
			deck.lessonNumber != null ? String(deck.lessonNumber) : "",
		);
		setRenameTopic(deck.topic ?? "");
		setRenameGroupId(
			deck.groupId && groupNameById.has(deck.groupId) ? deck.groupId : "",
		);
	};

	const closeRenameModal = () => {
		setRenamingDeck(null);
		setRenameTitle("");
		setRenameLessonNumber("");
		setRenameTopic("");
		setRenameGroupId("");
	};

	const handleCreate = async () => {
		if (
			createDraft.effectiveTitle.length === 0 ||
			createDraft.lessonInvalid ||
			createSaving
		) {
			return;
		}
		setCreateSaving(true);
		try {
			const effectiveNewGroupId =
				newGroupId.length > 0 && groupNameById.has(newGroupId)
					? newGroupId
					: "";
			const result = await dispatch({
				type: "create-vocab-deck",
				payload: {
					classId: authoringClassId,
					title: createDraft.effectiveTitle,
					...(effectiveNewGroupId.length > 0
						? { groupId: effectiveNewGroupId }
						: {}),
					...(createDraft.validLesson !== null
						? { lessonNumber: createDraft.validLesson }
						: {}),
					...(createDraft.cleanTopic.length > 0
						? { topic: createDraft.cleanTopic }
						: {}),
				},
			});
			if (result.kind === "refreshed") {
				closeCreateModal();
				return;
			}
			if (result.kind === "committed") {
				toast.warning(
					"Đã tạo bộ từ nhưng chưa đồng bộ danh sách — vui lòng tải lại trang.",
				);
				return;
			}
			toast.error("Không thể tạo bộ từ. Vui lòng thử lại.");
		} finally {
			setCreateSaving(false);
		}
	};

	const handleRename = async () => {
		if (
			!renamingDeck ||
			renameDraft.effectiveTitle.length === 0 ||
			renameDraft.lessonInvalid ||
			renameSaving
		) {
			return;
		}
		setRenameSaving(true);
		try {
			const initialGroupId =
				renamingDeck.groupId && groupNameById.has(renamingDeck.groupId)
					? renamingDeck.groupId
					: "";
			const effectiveRenameGroupId =
				renameGroupId.length > 0 && groupNameById.has(renameGroupId)
					? renameGroupId
					: "";
			const groupChanged = effectiveRenameGroupId !== initialGroupId;
			const result = await dispatch({
				type: "rename-vocab-deck",
				payload: {
					deckId: renamingDeck.id,
					title: renameDraft.effectiveTitle,
					lessonNumber: renameDraft.validLesson,
					topic:
						renameDraft.cleanTopic.length > 0 ? renameDraft.cleanTopic : null,
					...(groupChanged
						? {
								groupId:
									effectiveRenameGroupId.length > 0
										? effectiveRenameGroupId
										: null,
							}
						: {}),
				},
			});
			if (result.kind === "refreshed") {
				toast.success(`Đã cập nhật bộ từ "${renameDraft.effectiveTitle}".`);
				closeRenameModal();
				return;
			}
			if (result.kind === "committed") {
				toast.warning(
					"Đã lưu thay đổi nhưng chưa đồng bộ danh sách — vui lòng tải lại trang.",
				);
				return;
			}
			toast.error("Không thể cập nhật bộ từ. Vui lòng thử lại.");
		} finally {
			setRenameSaving(false);
		}
	};

	const handleDeleteConfirm = async () => {
		if (!deletingDeck || deleteSaving) return;
		const deletedId = deletingDeck.id;
		const deletedTitle = deletingDeck.title;
		const isClassDeck = hasClassId({ classId: deletingDeck.classId });
		setDeleteSaving(true);
		try {
			const result = await dispatch({
				type: "delete-vocab-deck",
				deckId: deletedId,
			});
			if (result.kind === "refreshed") {
				clearIfMatches("deck", deletedId);
				toast.success(
					isClassDeck
						? `Đã xoá bộ từ "${deletedTitle}" khỏi lớp.`
						: `Đã xoá bộ từ "${deletedTitle}".`,
				);
			} else if (result.kind === "committed") {
				clearIfMatches("deck", deletedId);
				toast.warning(
					"Đã xoá bộ từ nhưng chưa đồng bộ danh sách — vui lòng tải lại trang.",
				);
			} else {
				toast.error("Không thể xoá bộ từ. Vui lòng thử lại.");
			}
			setDeletingDeck(null);
		} finally {
			setDeleteSaving(false);
		}
	};

	return (
		<Card className="p-5">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<SectionLabel>
					{PORTAL === "center" ? "Bộ từ vựng" : "Từ vựng SRS"}
				</SectionLabel>
				<div className="flex flex-wrap items-center gap-2">
					{showAuthoringClassSelect ? (
						<Select
							data-testid="vocab-authoring-class"
							aria-label="Tạo bộ từ cho lớp"
							value={authoringClassId ?? ""}
							onChange={(e) => setPickedClassId(e.target.value)}
							className="h-8 w-full min-w-0 max-w-full sm:w-56"
						>
							{authoringClassId === null ? (
								<option value="">Chọn lớp để tạo bộ từ</option>
							) : null}
							{data.classes.map((cls) => (
								<option key={cls.id} value={cls.id}>
									Tạo cho lớp {cls.name}
								</option>
							))}
						</Select>
					) : null}
					{!isLockedGroup && !isClassScoped ? (
						<Button
							size="sm"
							variant="secondary"
							data-testid="vocab-manage-groups-btn"
							onClick={() => {
								setGroupManagerInitialAction(null);
								setGroupManagerOpen(true);
							}}
						>
							Quản lý nhóm
						</Button>
					) : null}
					<Button
						size="sm"
						variant="secondary"
						data-testid="vocab-import-csv-btn"
						disabled={!canCreate}
						onClick={() => setCsvImportOpen(true)}
					>
						{IMPORT_CSV_LABEL}
					</Button>
					{!isLockedGroup ? (
						<Button
							size="sm"
							variant="secondary"
							data-testid="vocab-add-from-library"
							disabled={!canCreate}
							onClick={() => setLibraryOpen(true)}
						>
							Thêm từ thư viện
						</Button>
					) : null}
					<Button
						size="sm"
						disabled={!canCreate}
						onClick={() => openCreateModal(activeFilterGroupId)}
					>
						Tạo bộ từ
					</Button>
				</div>
			</div>

			{showFilterBar ? (
				<div className="mt-4 flex flex-wrap items-center justify-between gap-2">
					<div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
						{showSourceFilter ? (
							<Select
								data-testid="vocab-deck-source-filter"
								aria-label="Lọc bộ từ theo nguồn"
								value={effectiveSourceFilter}
								onChange={(e) => updateSourceFilter(e.target.value)}
								className="w-full min-w-0 max-w-full sm:w-56"
							>
								{sourceOptions.map((option) => (
									<option key={option.value} value={option.value}>
										{option.label}
									</option>
								))}
							</Select>
						) : null}
						{showGroupFilter ? (
							<Select
								data-testid="vocab-deck-group-filter"
								aria-label="Lọc bộ từ theo nhóm"
								value={effectiveGroupFilter}
								onChange={(e) => setGroupFilter(e.target.value)}
								className="w-full min-w-0 max-w-full sm:w-64"
							>
								<option value="all">Tất cả nhóm</option>
								{sortedGroups.map((group) => (
									<option key={group.id} value={group.id}>
										{group.name} ({deckCountByGroupId.get(group.id) ?? 0})
									</option>
								))}
								{ungroupedCount > 0 || effectiveGroupFilter === "ungrouped" ? (
									<option value="ungrouped">
										Chưa phân nhóm ({ungroupedCount})
									</option>
								) : null}
							</Select>
						) : null}
						{hasActiveFilter ? (
							<span
								data-testid="vocab-deck-group-filter-count"
								className="text-muted-foreground text-xs tabular-nums"
							>
								Hiển thị {filteredDecks.length} / {decks.length} bộ từ
							</span>
						) : null}
					</div>
					<div className="flex flex-wrap items-center gap-2">
						{!isLockedGroup &&
						folderSections.length >= 2 &&
						effectiveGroupFilter === "all" ? (
							<Button
								type="button"
								size="sm"
								variant="ghost"
								data-testid="vocab-folders-toggle-all"
								onClick={handleToggleAllFolders}
							>
								{allFoldersCollapsed ? "Mở rộng tất cả" : "Thu gọn tất cả"}
							</Button>
						) : null}
						{hasActiveFilter && filteredDecks.length > 0 ? (
							<Button
								type="button"
								size="sm"
								variant="ghost"
								data-testid="vocab-deck-group-filter-clear"
								onClick={handleClearFilters}
							>
								Xóa bộ lọc
							</Button>
						) : null}
					</div>
				</div>
			) : !isLockedGroup &&
				folderSections.length >= 2 &&
				effectiveGroupFilter === "all" ? (
				<div className="mt-4 flex justify-end">
					<Button
						type="button"
						size="sm"
						variant="ghost"
						data-testid="vocab-folders-toggle-all"
						onClick={handleToggleAllFolders}
					>
						{allFoldersCollapsed ? "Mở rộng tất cả" : "Thu gọn tất cả"}
					</Button>
				</div>
			) : null}

			{selectedDeckIds.size > 0 ? (
				<div
					data-testid="vocab-bulk-action-bar"
					className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/60 px-3.5 py-2.5"
				>
					<span className="font-medium text-foreground text-sm tabular-nums">
						Đã chọn {selectedDeckIds.size} bộ từ
					</span>
					<div className="flex flex-wrap items-center gap-2">
						{selectedDeckIds.size < selectableDecks.length ? (
							<Button
								type="button"
								size="sm"
								variant="secondary"
								disabled={bulkMoveSaving || bulkDeleteSaving}
								data-testid="vocab-bulk-select-all"
								onClick={handleSelectAllFiltered}
							>
								Chọn tất cả ({selectableDecks.length})
							</Button>
						) : null}
						<Button
							type="button"
							size="sm"
							variant="ghost"
							disabled={bulkMoveSaving || bulkDeleteSaving}
							data-testid="vocab-bulk-clear-selection"
							onClick={handleClearSelection}
						>
							Bỏ chọn
						</Button>
						<Button
							type="button"
							size="sm"
							disabled={bulkMoveSaving || bulkDeleteSaving}
							data-testid="vocab-bulk-move-btn"
							onClick={openBulkMoveModal}
						>
							<FolderInput aria-hidden="true" className="size-3.5" />
							Chuyển vào thư mục
						</Button>
						<Button
							type="button"
							size="sm"
							variant="danger"
							disabled={bulkMoveSaving || bulkDeleteSaving}
							data-testid="vocab-bulk-delete-btn"
							onClick={openBulkDeleteModal}
						>
							<Trash2 aria-hidden="true" className="size-3.5" />
							{bulkDeleteCtx.isClassContext ? "Xoá khỏi lớp" : "Xoá bộ từ"}
						</Button>
					</div>
				</div>
			) : null}

			{allScopedDecks.length === 0 ? (
				isLockedGroup ? (
					<div
						data-testid="vocab-deck-group-filter-empty"
						className="mt-4 flex flex-col items-start gap-2 rounded-md border border-border bg-muted/30 p-4 text-muted-foreground text-sm"
					>
						<p>Nhóm này chưa có bộ từ vựng nào.</p>
						<Button
							type="button"
							size="sm"
							variant="outline"
							data-testid="vocab-empty-group-add-deck"
							disabled={!canCreate}
							onClick={() => openCreateModal(normalizedLockedGroupId ?? "")}
						>
							<Plus aria-hidden="true" className="size-3.5" />
							Thêm bộ từ vào nhóm này
						</Button>
					</div>
				) : (
					<p className="mt-4 text-muted-foreground text-sm">
						{isHubMode
							? "Chưa có bộ từ vựng nào. Tạo bộ từ mới hoặc thêm từ thư viện để gợi ý cho học viên."
							: "Chưa có bộ từ vựng nào cho lớp này. Tạo bộ từ để học sinh học và ôn tập theo 5 cấp độ trí nhớ."}
					</p>
				)
			) : !isLockedGroup &&
				isHubMode &&
				decks.length === 0 &&
				effectiveSourceFilter === "independent" &&
				independentCount === 0 &&
				classDeckCount > 0 ? (
				<div
					data-testid="vocab-deck-source-empty"
					className="mt-4 flex flex-col items-start gap-2 rounded-md border border-border bg-muted/30 p-4 text-muted-foreground text-sm"
				>
					<p>
						Chưa có bộ từ nào trong{" "}
						{usesBankName ? "kho chung" : "ngân hàng riêng"}. Hiện có{" "}
						{classDeckCount} bộ từ đang gắn trong các lớp học.
					</p>
					<Button
						type="button"
						size="sm"
						variant="secondary"
						data-testid="vocab-deck-show-class-decks"
						onClick={() => updateSourceFilter("all-classes")}
					>
						Xem bộ từ theo lớp
					</Button>
				</div>
			) : filteredDecks.length === 0 ? (
				<div
					data-testid="vocab-deck-group-filter-empty"
					className="mt-4 flex flex-col items-start gap-2 rounded-md border border-border bg-muted/30 p-4 text-muted-foreground text-sm"
				>
					<p>
						{isLockedGroup
							? "Không có bộ từ nào khớp bộ lọc nguồn đã chọn."
							: effectiveGroupFilter !== "all"
								? "Không có bộ từ nào trong nhóm đã chọn."
								: "Không có bộ từ nào khớp bộ lọc đã chọn."}
					</p>
					<div className="flex flex-wrap items-center gap-2">
						{hasActiveFilter ? (
							<Button
								type="button"
								size="sm"
								variant="secondary"
								data-testid="vocab-deck-group-filter-clear"
								onClick={handleClearFilters}
							>
								Xóa bộ lọc
							</Button>
						) : null}
						{activeFilterGroupId ? (
							<Button
								type="button"
								size="sm"
								variant="outline"
								data-testid="vocab-empty-group-add-deck"
								disabled={!canCreate}
								onClick={() => openCreateModal(activeFilterGroupId)}
							>
								<Plus aria-hidden="true" className="size-3.5" />
								Thêm bộ từ vào nhóm này
							</Button>
						) : null}
					</div>
				</div>
			) : isLockedGroup ? (
				(() => {
					const totalWords = filteredDecks.reduce(
						(sum, d) => sum + d.wordCount,
						0,
					);
					const selectedCount = selectableDecks.filter((d) =>
						selectedDeckIds.has(d.id),
					).length;
					const allSelected =
						selectableDecks.length > 0 &&
						selectedCount === selectableDecks.length;
					const someSelected =
						selectedCount > 0 && selectedCount < selectableDecks.length;
					return (
						<div className="mt-4 overflow-hidden rounded-lg border border-border bg-card">
							<div className="flex flex-wrap items-center justify-between gap-2 border-border bg-muted/40 px-3.5 py-2.5">
								<label className="flex cursor-pointer items-center gap-2.5 text-foreground text-sm">
									<input
										type="checkbox"
										ref={(el) => {
											if (el) {
												el.indeterminate = someSelected;
											}
										}}
										checked={allSelected}
										data-testid="vocab-group-detail-select-all"
										aria-label="Chọn tất cả bộ từ trong nhóm"
										onChange={() => handleToggleFolderSelect(selectableDecks)}
										disabled={selectableDecks.length === 0}
										className="size-4 flex-none cursor-pointer rounded accent-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
									/>
									<span className="font-mono text-muted-foreground text-xs tabular-nums">
										{filteredDecks.length} bộ từ · {totalWords} từ
									</span>
								</label>
							</div>
							<div className="divide-y divide-border border-border border-t">
								{filteredDecks.map((deck) => {
									const canCopyStudentLink = hasClassId(deck);
									return (
										<DeckListRow
											key={deck.id}
											deck={deck}
											sourceBadgeLabel={deckSourceLabel(deck)}
											readOnly={isReadOnlyDeck(deck)}
											onView={setViewingDeck}
											groupName={null}
											pendingCount={pendingCountByDeckId.get(deck.id) ?? 0}
											copied={copiedDeckId === deck.id}
											selected={selectedDeckIds.has(deck.id)}
											onToggleSelect={handleToggleDeckSelect}
											onCopyLink={
												canCopyStudentLink
													? (target) => void copy.copyDeckLink(target)
													: undefined
											}
											onSuggest={setSuggestingDeck}
											onRename={openRenameModal}
											onEdit={setEditingDeckId}
											onDelete={setDeletingDeck}
											onShared={refresh}
										/>
									);
								})}
							</div>
						</div>
					);
				})()
			) : (
				<div className="mt-4 space-y-3">
					{folderSections.map((folder) => {
						const isExpanded =
							effectiveGroupFilter !== "all" ||
							!collapsedFolders.has(folder.key);
						const selectableInFolder = folder.decks.filter(
							(d) => !isReadOnlyDeck(d),
						);
						const selectedInFolder = selectableInFolder.filter((d) =>
							selectedDeckIds.has(d.id),
						).length;
						const allFolderSelected =
							selectableInFolder.length > 0 &&
							selectedInFolder === selectableInFolder.length;
						const someFolderSelected =
							selectedInFolder > 0 &&
							selectedInFolder < selectableInFolder.length;
						const panelId = `vocab-folder-panel-${folder.key}`;
						const folderGroupId =
							!folder.isUngrouped && folder.groupId ? folder.groupId : null;
						const canCopyFolderLink =
							folderGroupId !== null && folder.decks.some(hasClassId);
						const isFolderCopied =
							folderGroupId !== null && copiedGroupId === folderGroupId;
						const detailSearch: { classId?: string; source?: string } =
							!isHubMode && targetClassId
								? { classId: targetClassId }
								: isHubMode &&
										(effectiveSourceFilter === "all-classes" ||
											effectiveSourceFilter.startsWith("class:"))
									? { source: effectiveSourceFilter }
									: {};

						return (
							<section
								key={folder.key}
								data-testid={`vocab-folder-section-${folder.key}`}
								className="overflow-hidden rounded-lg border border-border bg-card"
							>
								<div className="flex flex-col gap-2 border-border bg-muted/40 px-3.5 py-2.5 lg:flex-row lg:items-center lg:justify-between">
									<div className="flex min-w-0 items-center gap-2.5 lg:flex-1">
										{selectableInFolder.length > 0 && (
											<input
												type="checkbox"
												ref={(el) => {
													if (el) {
														el.indeterminate = someFolderSelected;
													}
												}}
												checked={allFolderSelected}
												data-testid={`vocab-folder-select-${folder.key}`}
												aria-label={`Chọn tất cả bộ từ trong thư mục ${folder.name}`}
												onChange={() =>
													handleToggleFolderSelect(selectableInFolder)
												}
												className="size-4 flex-none cursor-pointer rounded accent-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
											/>
										)}
										<button
											type="button"
											aria-expanded={isExpanded}
											aria-controls={panelId}
											data-testid={`vocab-folder-toggle-${folder.key}`}
											onClick={() => toggleFolderExpanded(folder.key)}
											className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-accent/60 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
										>
											{isExpanded ? (
												<ChevronDown
													aria-hidden="true"
													className="size-4 shrink-0 text-muted-foreground"
												/>
											) : (
												<ChevronRight
													aria-hidden="true"
													className="size-4 shrink-0 text-muted-foreground"
												/>
											)}
											{isExpanded ? (
												<FolderOpen
													aria-hidden="true"
													className="size-4 shrink-0 text-foreground"
												/>
											) : (
												<Folder
													aria-hidden="true"
													className="size-4 shrink-0 text-muted-foreground"
												/>
											)}
											<span className="min-w-0 max-w-full truncate font-semibold text-foreground text-sm">
												{folder.name}
											</span>
											<span className="shrink-0 font-mono text-muted-foreground text-xs tabular-nums">
												{folder.decks.length} bộ từ · {folder.totalWords} từ
											</span>
										</button>
									</div>
									<div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 pl-6 lg:shrink-0 lg:pl-0">
										{folderGroupId ? (
											<Link
												to="/vocab/groups/$groupId"
												params={{ groupId: folderGroupId }}
												search={detailSearch}
												data-testid={`vocab-folder-detail-${folderGroupId}`}
												aria-label={`Xem chi tiết nhóm ${folder.name}`}
												className={buttonVariants({
													variant: "secondary",
													size: "sm",
												})}
											>
												Xem chi tiết
												<ChevronRight aria-hidden="true" className="size-3.5" />
											</Link>
										) : null}
										{canCopyFolderLink && folderGroupId ? (
											<Button
												type="button"
												size="sm"
												variant="secondary"
												data-testid={`vocab-folder-copy-link-${folderGroupId}`}
												aria-label={
													isFolderCopied
														? `Đã sao chép link nhóm ${folder.name}`
														: `Sao chép link nhóm ${folder.name}`
												}
												onClick={() =>
													void copy.copyGroupLink({
														id: folderGroupId,
														name: folder.name,
													})
												}
											>
												{isFolderCopied ? (
													<Check aria-hidden="true" className="size-3.5" />
												) : (
													<Link2 aria-hidden="true" className="size-3.5" />
												)}
												{isFolderCopied ? "Đã sao chép" : "Sao chép link"}
											</Button>
										) : null}
										{isHubMode && folderGroupId !== null ? (
											<Button
												type="button"
												size="sm"
												variant="secondary"
												data-testid={`vocab-folder-assign-class-${folderGroupId}`}
												aria-label={`Gán nhóm ${folder.name} vào lớp`}
												onClick={() =>
													setAssigningGroup({
														id: folderGroupId,
														name: folder.name,
														initialSource: effectiveSourceFilter,
													})
												}
											>
												Gán vào lớp
											</Button>
										) : null}
										<Button
											type="button"
											size="sm"
											variant="secondary"
											data-testid={`vocab-folder-add-deck-${folder.key}`}
											disabled={!canCreate}
											aria-label={`Thêm bộ từ vào ${folder.name}`}
											onClick={() => openCreateModal(folder.groupId ?? "")}
										>
											<Plus aria-hidden="true" className="size-3.5" />
											Thêm bộ từ
										</Button>
										{folderGroupId && !isClassScoped ? (
											<>
												<Button
													type="button"
													size="sm"
													variant="ghost"
													data-testid={`vocab-folder-rename-${folderGroupId}`}
													aria-label={`Đổi tên nhóm ${folder.name}`}
													onClick={() => {
														setGroupManagerInitialAction({
															type: "rename",
															groupId: folderGroupId,
														});
														setGroupManagerOpen(true);
													}}
												>
													Đổi tên
												</Button>
												<Button
													type="button"
													size="sm"
													variant="ghost"
													data-testid={`vocab-folder-delete-${folderGroupId}`}
													aria-label={`Xoá nhóm ${folder.name}`}
													onClick={() => {
														setGroupManagerInitialAction({
															type: "delete",
															groupId: folderGroupId,
														});
														setGroupManagerOpen(true);
													}}
												>
													Xoá
												</Button>
											</>
										) : null}
									</div>
								</div>
								{isExpanded ? (
									<div
										id={panelId}
										className="divide-y divide-border border-border border-t"
									>
										{folder.decks.map((deck) => {
											const groupName = deck.groupId
												? (groupNameById.get(deck.groupId) ?? null)
												: null;
											const canCopyStudentLink = hasClassId(deck);
											return (
												<DeckListRow
													key={deck.id}
													deck={deck}
													sourceBadgeLabel={deckSourceLabel(deck)}
													readOnly={isReadOnlyDeck(deck)}
													onView={setViewingDeck}
													groupName={groupName}
													pendingCount={pendingCountByDeckId.get(deck.id) ?? 0}
													copied={copiedDeckId === deck.id}
													selected={selectedDeckIds.has(deck.id)}
													onToggleSelect={handleToggleDeckSelect}
													onCopyLink={
														canCopyStudentLink
															? (target) => void copy.copyDeckLink(target)
															: undefined
													}
													onSuggest={setSuggestingDeck}
													onRename={openRenameModal}
													onEdit={setEditingDeckId}
													onDelete={setDeletingDeck}
													onShared={refresh}
												/>
											);
										})}
									</div>
								) : null}
							</section>
						);
					})}
				</div>
			)}

			<Modal
				open={createOpen}
				onClose={closeCreateModal}
				title="Tạo bộ từ vựng mới"
				footer={
					<>
						<Button
							variant="secondary"
							onClick={closeCreateModal}
							type="button"
						>
							Hủy
						</Button>
						<Button
							type="button"
							data-testid="vocab-create-deck-submit"
							disabled={
								createDraft.effectiveTitle.length === 0 ||
								createDraft.lessonInvalid ||
								createSaving
							}
							onClick={() => void handleCreate()}
						>
							{createSaving ? "Đang tạo..." : "Tạo bộ từ"}
						</Button>
					</>
				}
			>
				<p className="text-muted-foreground text-sm">
					{authoringClassId === null
						? "Bộ từ vựng độc lập thuộc trung tâm — bạn có thể gợi ý cho từng học viên bất kỳ lúc nào."
						: "Học sinh trong lớp sẽ thấy bộ từ này trên cổng học viên."}
				</p>
				<DeckMetadataFields
					groups={data.vocabGroups}
					groupId={newGroupId}
					lessonNumber={newLessonNumber}
					topic={newTopic}
					title={newTitle}
					lessonInvalid={createDraft.lessonInvalid}
					suggestedTitle={createDraft.suggestedTitle}
					disabled={createSaving}
					groupTestIdPrefix="vocab-create-deck-group"
					onGroupChange={setNewGroupId}
					onLessonChange={setNewLessonNumber}
					onTopicChange={setNewTopic}
					onTitleChange={setNewTitle}
				/>
			</Modal>

			<Modal
				open={renamingDeck !== null}
				onClose={closeRenameModal}
				title="Chỉnh sửa bộ từ vựng"
				footer={
					<>
						<Button
							variant="secondary"
							onClick={closeRenameModal}
							type="button"
						>
							Hủy
						</Button>
						<Button
							type="button"
							data-testid="vocab-rename-deck-submit"
							disabled={
								renameDraft.effectiveTitle.length === 0 ||
								renameDraft.lessonInvalid ||
								renameSaving
							}
							onClick={() => void handleRename()}
						>
							{renameSaving ? "Đang lưu..." : "Lưu thay đổi"}
						</Button>
					</>
				}
			>
				<DeckMetadataFields
					groups={data.vocabGroups}
					groupId={renameGroupId}
					lessonNumber={renameLessonNumber}
					topic={renameTopic}
					title={renameTitle}
					lessonInvalid={renameDraft.lessonInvalid}
					suggestedTitle={renameDraft.suggestedTitle}
					disabled={renameSaving}
					groupTestIdPrefix="vocab-edit-deck-group"
					onGroupChange={setRenameGroupId}
					onLessonChange={setRenameLessonNumber}
					onTopicChange={setRenameTopic}
					onTitleChange={setRenameTitle}
				/>
			</Modal>

			<Modal
				open={deletingDeck !== null}
				onClose={() => {
					if (!deleteSaving) setDeletingDeck(null);
				}}
				title={
					deletingDeck && hasClassId({ classId: deletingDeck.classId })
						? "Xoá bộ từ khỏi lớp?"
						: "Xoá bộ từ vựng?"
				}
				footer={
					<>
						<Button
							variant="secondary"
							disabled={deleteSaving}
							onClick={() => setDeletingDeck(null)}
							type="button"
						>
							Hủy
						</Button>
						<Button
							type="button"
							variant="danger"
							disabled={deleteSaving}
							data-testid="vocab-delete-deck-confirm"
							onClick={() => void handleDeleteConfirm()}
						>
							{deleteSaving
								? "Đang xoá..."
								: deletingDeck && hasClassId({ classId: deletingDeck.classId })
									? "Xoá khỏi lớp"
									: "Xoá bộ từ"}
						</Button>
					</>
				}
			>
				<p className="text-muted-foreground text-sm">
					{deletingDeck && hasClassId({ classId: deletingDeck.classId })
						? `Bộ từ "${deletingDeck.title}" và tiến độ học của học sinh trên bản sao trong lớp sẽ bị xoá vĩnh viễn. Bản gốc trong Ngân hàng riêng / Thư viện (nếu có) và lịch sử ôn tập không bị mất.`
						: `Bộ từ "${deletingDeck?.title}" và toàn bộ từ vựng, tiến độ học của học sinh trên bộ này sẽ bị xoá vĩnh viễn. Lịch sử ôn tập không bị mất.`}
				</p>
			</Modal>

			<VocabGroupManagerModal
				open={groupManagerOpen}
				initialAction={groupManagerInitialAction}
				onClose={() => {
					setGroupManagerOpen(false);
					setGroupManagerInitialAction(null);
				}}
			/>

			<Modal
				open={bulkMoveOpen}
				onClose={() => {
					if (!bulkMoveSaving) {
						setBulkMoveOpen(false);
					}
				}}
				title="Chuyển bộ từ vào thư mục"
				description={`Chọn thư mục đích cho ${selectedDeckIds.size} bộ từ đang chọn.`}
				footer={
					<>
						<Button
							type="button"
							variant="secondary"
							disabled={bulkMoveSaving}
							onClick={() => setBulkMoveOpen(false)}
						>
							Hủy
						</Button>
						{selectedDeckIds.size > 0 || !bulkMoveError ? (
							<Button
								type="button"
								data-testid="vocab-bulk-move-submit"
								disabled={
									bulkMoveSaving || selectedDeckIds.size === 0 || isBulkMoveNoop
								}
								onClick={() => void handleBulkMoveSubmit()}
							>
								{bulkMoveSaving
									? "Đang chuyển..."
									: `Chuyển ${selectedDeckIds.size} bộ từ`}
							</Button>
						) : null}
					</>
				}
			>
				<div data-testid="vocab-bulk-move-modal" className="space-y-3">
					<VocabGroupSelectField
						groups={data.vocabGroups}
						value={bulkMoveTargetGroupId}
						onChange={(nextGroupId) => {
							setBulkMoveTargetGroupId(nextGroupId);
							if (bulkMoveError) setBulkMoveError(null);
						}}
						disabled={bulkMoveSaving}
						testIdPrefix="vocab-bulk-move-group"
					/>
					{bulkMoveError ? (
						<p
							role="alert"
							data-testid="vocab-bulk-move-error"
							className="text-destructive text-xs"
						>
							{bulkMoveError}
						</p>
					) : null}
				</div>
			</Modal>

			<Modal
				open={bulkDeleteOpen}
				onClose={() => {
					if (!bulkDeleteSaving) {
						setBulkDeleteOpen(false);
					}
				}}
				title={
					bulkDeleteCtx.isClassContext
						? "Xoá bộ từ khỏi lớp?"
						: "Xoá bộ từ vựng?"
				}
				description={
					bulkDeleteCtx.deckCount > 0
						? bulkDeleteCtx.isClassContext
							? bulkDeleteCtx.className
								? `Đã chọn ${bulkDeleteCtx.deckCount} bộ từ (${bulkDeleteCtx.totalWords} từ) thuộc lớp ${bulkDeleteCtx.className}.`
								: `Đã chọn ${bulkDeleteCtx.deckCount} bộ từ (${bulkDeleteCtx.totalWords} từ) thuộc lớp học.`
							: `Đã chọn ${bulkDeleteCtx.deckCount} bộ từ (${bulkDeleteCtx.totalWords} từ).`
						: undefined
				}
				footer={
					<>
						<Button
							type="button"
							variant="secondary"
							disabled={bulkDeleteSaving}
							onClick={() => setBulkDeleteOpen(false)}
						>
							Hủy
						</Button>
						{bulkDeleteCtx.deckCount > 0 || !bulkDeleteError ? (
							<Button
								type="button"
								variant="danger"
								data-testid="vocab-bulk-delete-submit"
								disabled={bulkDeleteSaving || bulkDeleteCtx.deckCount === 0}
								onClick={() => void handleBulkDeleteSubmit()}
							>
								{bulkDeleteSaving
									? "Đang xoá..."
									: bulkDeleteCtx.isClassContext
										? `Xoá ${bulkDeleteCtx.deckCount} bộ từ khỏi lớp`
										: `Xoá ${bulkDeleteCtx.deckCount} bộ từ`}
							</Button>
						) : null}
					</>
				}
			>
				<div data-testid="vocab-bulk-delete-modal" className="space-y-3">
					<p className="text-muted-foreground text-sm">
						{bulkDeleteCtx.isClassContext
							? "Các bộ từ đã chọn và tiến độ học của học sinh trên bản sao trong lớp sẽ bị xoá vĩnh viễn. Bản gốc trong Ngân hàng riêng / Thư viện (nếu có) và lịch sử ôn tập không bị ảnh hưởng."
							: "Các bộ từ đã chọn cùng toàn bộ từ vựng và tiến độ học của học sinh trên những bộ này sẽ bị xoá vĩnh viễn. Lịch sử ôn tập không bị mất."}
					</p>
					{bulkDeleteCtx.deckCount > 0 ? (
						<div
							data-testid="vocab-bulk-delete-preview"
							className="rounded-md border border-border bg-muted/40 px-3 py-2.5 text-sm"
						>
							<ul className="space-y-1 text-foreground">
								{bulkDeleteCtx.previewDecks.map((d) => (
									<li key={d.id} className="truncate">
										• {d.title}
									</li>
								))}
							</ul>
							{bulkDeleteCtx.remainingPreviewCount > 0 ? (
								<p className="mt-1.5 text-muted-foreground text-xs tabular-nums">
									và {bulkDeleteCtx.remainingPreviewCount} bộ từ khác
								</p>
							) : null}
						</div>
					) : null}
					{bulkDeleteError ? (
						<p
							role="alert"
							data-testid="vocab-bulk-delete-error"
							className="text-destructive text-xs"
						>
							{bulkDeleteError}
						</p>
					) : null}
				</div>
			</Modal>

			{editingDeckId ? (
				<VocabDeckEditorDialog
					deckId={editingDeckId}
					deckTitle={
						decks.find((deck) => deck.id === editingDeckId)?.title ?? undefined
					}
					onClose={() => setEditingDeckId(null)}
				/>
			) : null}
			{viewingDeck ? (
				<VocabDeckWordsDialog
					deckId={viewingDeck.id}
					deckTitle={viewingDeck.title}
					description={contentReadOnlyReason(viewingDeck.ownership)}
					onClose={() => setViewingDeck(null)}
				/>
			) : null}
			{suggestingDeck ? (
				<VocabSuggestDialog
					deckId={suggestingDeck.id}
					deckTitle={suggestingDeck.title}
					onClose={() => setSuggestingDeck(null)}
				/>
			) : null}
			<VocabLibraryDialog
				open={libraryOpen}
				classId={authoringClassId}
				onClose={() => setLibraryOpen(false)}
			/>
			<VocabCsvImportDialog
				open={csvImportOpen}
				mode="create-decks"
				classId={authoringClassId}
				defaultGroupId={activeFilterGroupId}
				onClose={() => setCsvImportOpen(false)}
			/>
			<VocabAssignGroupToClassModal
				open={assigningGroup !== null}
				group={
					assigningGroup
						? { id: assigningGroup.id, name: assigningGroup.name }
						: null
				}
				initialSource={assigningGroup?.initialSource ?? null}
				onClose={() => setAssigningGroup(null)}
			/>
			<div
				aria-live="polite"
				className="sr-only"
				data-testid="vocab-copy-live-status"
			>
				{copy.copyLiveStatus}
			</div>
		</Card>
	);
}
