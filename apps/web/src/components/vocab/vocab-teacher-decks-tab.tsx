import type {
	KernelVocabDeckRow,
	KernelVocabGroupRow,
} from "@teacher-os/api/contracts";
import { ChevronDown, ChevronRight, Folder, FolderOpen } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { isVocabDeckOversized } from "./vocab-clone-batches";
import {
	buildTargetVocabDeckProvenance,
	groupTeacherVocabDecks,
	isVocabDeckAlreadyInTarget,
	sortTeacherVocabDecks,
	VI_NUMERIC_COLLATOR,
	vocabDeckSourceLabel,
} from "./vocab-deck-folders";

function GroupCheckbox({
	checked,
	indeterminate,
	disabled,
	ariaLabel,
	testId,
	onChange,
}: {
	checked: boolean;
	indeterminate: boolean;
	disabled: boolean;
	ariaLabel: string;
	testId: string;
	onChange: () => void;
}) {
	const ref = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (ref.current) {
			ref.current.indeterminate = indeterminate;
		}
	}, [indeterminate]);

	return (
		<input
			ref={ref}
			type="checkbox"
			data-testid={testId}
			aria-label={ariaLabel}
			checked={checked}
			disabled={disabled}
			onChange={onChange}
			className="size-4 flex-none cursor-pointer rounded accent-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
		/>
	);
}

const SEARCH_DEBOUNCE_MS = 300;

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

export interface VocabTeacherDecksTabProps {
	targetClassId: string | null;
	vocabDecks: ReadonlyArray<KernelVocabDeckRow>;
	vocabGroups: ReadonlyArray<KernelVocabGroupRow>;
	classes: ReadonlyArray<{ id: string; name: string }>;
	selectedDecks: ReadonlyMap<string, number>;
	disabled?: boolean;
	onToggleDeck: (deck: { id: string; wordCount: number }) => void;
	onToggleFilteredSelection: (
		decks: ReadonlyArray<{ id: string; wordCount: number }>,
	) => void;
}

/**
 * Tab "Bộ từ đã tạo" trong dialog thêm bộ từ vựng:
 * liệt kê các bộ từ thuộc nguồn khác với đích (`classId !== targetClassId`),
 * hỗ trợ lọc kết hợp theo nguồn ("Riêng" / "Lớp ..."), nhóm bộ từ, và tìm kiếm
 * debounce 300ms; nhận diện bộ đã sao chép qua `sourceDeckId`, và cho phép chọn
 * cộng dồn theo nhóm lọc để tự động chia lượt gửi khi sao chép số lượng lớn.
 */
export function VocabTeacherDecksTab({
	targetClassId,
	vocabDecks,
	vocabGroups,
	classes,
	selectedDecks,
	disabled = false,
	onToggleDeck,
	onToggleFilteredSelection,
}: VocabTeacherDecksTabProps) {
	const isHubMode = targetClassId === null;
	const candidateDecks = useMemo(
		() => vocabDecks.filter((deck) => (deck.classId ?? null) !== targetClassId),
		[vocabDecks, targetClassId],
	);
	const defaultSourceFilter = useMemo(
		() =>
			!isHubMode && candidateDecks.some((deck) => deck.classId === null)
				? "independent"
				: "all",
		[candidateDecks, isHubMode],
	);

	const [searchInput, setSearchInput] = useState("");
	const [debouncedQuery, setDebouncedQuery] = useState("");
	const [sourceFilter, setSourceFilter] = useState(defaultSourceFilter);
	const [groupFilter, setGroupFilter] = useState("all");
	const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
		() => new Set(),
	);
	const prevTargetClassIdRef = useRef(targetClassId);

	useEffect(() => {
		if (prevTargetClassIdRef.current === targetClassId) return;
		prevTargetClassIdRef.current = targetClassId;
		setSourceFilter(defaultSourceFilter);
		setCollapsedGroups(new Set());
	}, [targetClassId, defaultSourceFilter]);

	useEffect(() => {
		if (searchInput.trim().length === 0) {
			setDebouncedQuery("");
			return;
		}
		const timer = window.setTimeout(() => {
			setDebouncedQuery(searchInput);
		}, SEARCH_DEBOUNCE_MS);
		return () => window.clearTimeout(timer);
	}, [searchInput]);

	const classNameById = useMemo(() => {
		const map = new Map<string, string>();
		for (const cls of classes) {
			map.set(cls.id, cls.name);
		}
		return map;
	}, [classes]);

	const groupNameById = useMemo(() => {
		const map = new Map<string, string>();
		for (const group of vocabGroups) {
			map.set(group.id, group.name);
		}
		return map;
	}, [vocabGroups]);

	const targetProvenance = useMemo(
		() =>
			buildTargetVocabDeckProvenance(
				vocabDecks.filter((deck) => (deck.classId ?? null) === targetClassId),
			),
		[vocabDecks, targetClassId],
	);

	const alreadyInDestinationSet = useMemo(() => {
		const ids = new Set<string>();
		for (const deck of candidateDecks) {
			if (isVocabDeckAlreadyInTarget(deck, targetClassId, targetProvenance)) {
				ids.add(deck.id);
			}
		}
		return ids;
	}, [candidateDecks, targetClassId, targetProvenance]);

	const sourceOptions = useMemo(() => {
		let hasIndependent = false;
		const distinctClasses = new Map<string, string>();
		for (const deck of candidateDecks) {
			if (deck.classId == null) {
				hasIndependent = true;
			} else if (!distinctClasses.has(deck.classId)) {
				distinctClasses.set(
					deck.classId,
					classNameById.get(deck.classId) ?? deck.classId,
				);
			}
		}
		const sortedClasses = [...distinctClasses.entries()]
			.map(([id, name]) => ({ id, name }))
			.sort(
				(a, b) =>
					VI_NUMERIC_COLLATOR.compare(a.name, b.name) ||
					(a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
			);

		const options: Array<{ value: string; label: string }> = [
			{ value: "all", label: "Tất cả nguồn" },
		];
		if (hasIndependent) {
			options.push({ value: "independent", label: "Ngân hàng riêng" });
		}
		for (const cls of sortedClasses) {
			options.push({ value: `class:${cls.id}`, label: `Lớp ${cls.name}` });
		}
		return options;
	}, [candidateDecks, classNameById]);

	const fallbackSourceFilter = sourceOptions.some(
		(option) => option.value === defaultSourceFilter,
	)
		? defaultSourceFilter
		: "all";

	const effectiveSourceFilter = sourceOptions.some(
		(option) => option.value === sourceFilter,
	)
		? sourceFilter
		: fallbackSourceFilter;

	const groupOptions = useMemo(() => {
		let hasUngrouped = false;
		const distinctGroups = new Map<string, string>();
		for (const deck of candidateDecks) {
			const groupId = deck.groupId ?? null;
			const resolvedName = groupId ? groupNameById.get(groupId) : undefined;
			if (!groupId || !resolvedName) {
				hasUngrouped = true;
			} else if (!distinctGroups.has(groupId)) {
				distinctGroups.set(groupId, resolvedName);
			}
		}
		const sortedGroups = [...distinctGroups.entries()]
			.map(([id, name]) => ({ id, name }))
			.sort((a, b) => a.name.localeCompare(b.name, "vi"));

		const options: Array<{ value: string; label: string }> = [
			{ value: "all", label: "Tất cả nhóm" },
		];
		for (const group of sortedGroups) {
			options.push({ value: `group:${group.id}`, label: group.name });
		}
		if (hasUngrouped) {
			options.push({ value: "ungrouped", label: "Chưa phân nhóm" });
		}
		return options;
	}, [candidateDecks, groupNameById]);

	const effectiveGroupFilter = groupOptions.some(
		(option) => option.value === groupFilter,
	)
		? groupFilter
		: "all";

	const filteredDecks = useMemo(() => {
		const q = debouncedQuery.trim().toLowerCase();
		const matched = candidateDecks.filter((deck) => {
			if (effectiveSourceFilter === "independent") {
				if (deck.classId !== null) return false;
			} else if (effectiveSourceFilter.startsWith("class:")) {
				const filterClassId = effectiveSourceFilter.slice("class:".length);
				if (deck.classId !== filterClassId) return false;
			}

			const resolvedGroupName = deck.groupId
				? (groupNameById.get(deck.groupId) ?? null)
				: null;
			if (effectiveGroupFilter === "ungrouped") {
				if (resolvedGroupName !== null) return false;
			} else if (effectiveGroupFilter.startsWith("group:")) {
				const filterGroupId = effectiveGroupFilter.slice("group:".length);
				if (deck.groupId !== filterGroupId || resolvedGroupName === null) {
					return false;
				}
			}

			if (!q) return true;
			const sourceLabel = vocabDeckSourceLabel(deck, classNameById);
			return (
				deck.title.toLowerCase().includes(q) ||
				(deck.topic?.toLowerCase().includes(q) ?? false) ||
				sourceLabel.toLowerCase().includes(q) ||
				(resolvedGroupName?.toLowerCase().includes(q) ?? false)
			);
		});
		return sortTeacherVocabDecks(matched, classNameById);
	}, [
		candidateDecks,
		classNameById,
		debouncedQuery,
		effectiveGroupFilter,
		effectiveSourceFilter,
		groupNameById,
	]);

	const selectableFilteredDecks = useMemo(
		() =>
			filteredDecks.filter(
				(deck) =>
					!alreadyInDestinationSet.has(deck.id) &&
					!isVocabDeckOversized(deck.wordCount),
			),
		[filteredDecks, alreadyInDestinationSet],
	);

	const folderSections = useMemo(
		() => groupTeacherVocabDecks(filteredDecks, vocabGroups, classNameById),
		[filteredDecks, vocabGroups, classNameById],
	);
	const hasNamedGroups = folderSections.some(
		(section) => section.groupId !== null,
	);

	const allFilteredSelected =
		selectableFilteredDecks.length > 0 &&
		selectableFilteredDecks.every((deck) => selectedDecks.has(deck.id));

	const hasActiveFilters =
		searchInput.trim().length > 0 ||
		effectiveSourceFilter !== fallbackSourceFilter ||
		effectiveGroupFilter !== "all";

	const handleClearFilters = () => {
		setSearchInput("");
		setDebouncedQuery("");
		setSourceFilter(fallbackSourceFilter);
		setGroupFilter("all");
	};

	const renderDeckRow = (deck: KernelVocabDeckRow) => {
		const oversized = isVocabDeckOversized(deck.wordCount);
		const alreadyInDestination = alreadyInDestinationSet.has(deck.id);
		const rowDisabled = disabled || oversized || alreadyInDestination;
		const checked = selectedDecks.has(deck.id);
		const sourceLabel = vocabDeckSourceLabel(deck, classNameById);
		const resolvedGroupName = deck.groupId
			? (groupNameById.get(deck.groupId) ?? null)
			: null;
		const lessonMeta = formatDeckLessonMeta(deck.lessonNumber, deck.topic);

		return (
			<label
				key={deck.id}
				data-testid={`vocab-teacher-deck-${deck.id}`}
				className={`flex items-center justify-between gap-3 px-4 py-3 transition-colors duration-150 ${
					rowDisabled
						? "cursor-not-allowed bg-muted/30"
						: checked
							? "cursor-pointer bg-muted"
							: "cursor-pointer hover:bg-muted/50"
				}`}
			>
				<div className="flex min-w-0 flex-1 items-start gap-3">
					<input
						type="checkbox"
						data-testid={`vocab-teacher-deck-checkbox-${deck.id}`}
						checked={checked}
						disabled={rowDisabled}
						onChange={() => {
							if (rowDisabled) return;
							onToggleDeck(deck);
						}}
						className="mt-0.5 size-4 flex-none accent-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
					/>
					<div className="min-w-0 flex-1">
						<p className="truncate font-medium text-foreground text-sm">
							{deck.title}
						</p>
						<div className="mt-1 flex flex-wrap items-center gap-1.5">
							<span
								data-testid={`vocab-teacher-source-badge-${deck.id}`}
								className={`rounded-md px-1.5 py-0.5 text-muted-foreground text-xs ${
									checked ? "border border-border bg-background" : "bg-muted"
								}`}
							>
								{sourceLabel}
							</span>
							{resolvedGroupName ? (
								<span
									data-testid={`vocab-teacher-group-badge-${deck.id}`}
									className="rounded-md border border-border bg-secondary px-1.5 py-0.5 text-foreground text-xs"
								>
									{resolvedGroupName}
								</span>
							) : null}
							{lessonMeta ? (
								<span
									data-testid={`vocab-teacher-lesson-meta-${deck.id}`}
									className={`rounded-md px-1.5 py-0.5 text-muted-foreground text-xs ${
										checked ? "border border-border bg-background" : "bg-muted"
									}`}
								>
									{lessonMeta}
								</span>
							) : null}
							{alreadyInDestination ? (
								<span
									data-testid={`vocab-teacher-existing-chip-${deck.id}`}
									className="rounded-md border border-border bg-secondary px-1.5 py-0.5 font-medium text-foreground text-xs"
								>
									{isHubMode ? "Đã có trong hub" : "Đã có trong lớp"}
								</span>
							) : null}
							{oversized ? (
								<span
									data-testid={`vocab-teacher-oversized-badge-${deck.id}`}
									className="inline-flex items-center gap-1 rounded-md border border-border bg-muted px-1.5 py-0.5 text-muted-foreground text-xs"
								>
									<span
										aria-hidden="true"
										className="size-1.5 rounded-full bg-warn"
									/>
									Vượt 499 từ/bộ
								</span>
							) : null}
						</div>
					</div>
				</div>
				<span className="flex-none font-mono text-muted-foreground text-xs tabular-nums">
					{deck.wordCount} từ
				</span>
			</label>
		);
	};

	if (candidateDecks.length === 0) {
		return (
			<div
				data-testid="vocab-teacher-decks-tab"
				className="rounded-md border border-border px-4 py-8 text-center"
			>
				<p className="text-muted-foreground text-sm">
					{isHubMode
						? "Chưa có bộ từ đã tạo nào từ các lớp học khác để thêm vào hub."
						: "Chưa có bộ từ đã tạo nào từ lớp khác hoặc kho riêng để sao chép."}
				</p>
				<p className="mt-1 text-muted-foreground text-xs">
					Hãy tạo bộ từ mới hoặc chuyển sang tab Thư viện hệ thống để chọn bài
					có sẵn.
				</p>
			</div>
		);
	}

	return (
		<div className="space-y-3" data-testid="vocab-teacher-decks-tab">
			<div className="flex flex-col gap-2">
				<Input
					data-testid="vocab-teacher-deck-search"
					value={searchInput}
					onChange={(e) => setSearchInput(e.target.value)}
					placeholder="Tìm bộ từ theo tên, chủ đề, nhóm, lớp..."
					aria-label="Tìm bộ từ đã tạo"
					disabled={disabled}
					className="min-w-0"
				/>
				<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
					<Select
						data-testid="vocab-teacher-source-filter"
						aria-label="Lọc theo nguồn bộ từ"
						value={effectiveSourceFilter}
						onChange={(e) => setSourceFilter(e.target.value)}
						disabled={disabled}
						className="min-w-0"
					>
						{sourceOptions.map((option) => (
							<option key={option.value} value={option.value}>
								{option.label}
							</option>
						))}
					</Select>
					<Select
						data-testid="vocab-teacher-group-filter"
						aria-label="Lọc theo nhóm bộ từ"
						value={effectiveGroupFilter}
						onChange={(e) => setGroupFilter(e.target.value)}
						disabled={disabled}
						className="min-w-0"
					>
						{groupOptions.map((option) => (
							<option key={option.value} value={option.value}>
								{option.label}
							</option>
						))}
					</Select>
				</div>
			</div>

			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="font-mono text-muted-foreground text-xs tabular-nums">
					{filteredDecks.length} bộ từ
				</span>
				<div className="flex flex-wrap items-center gap-2">
					{hasActiveFilters && filteredDecks.length > 0 ? (
						<Button
							size="sm"
							variant="ghost"
							type="button"
							data-testid="vocab-teacher-clear-filters"
							disabled={disabled}
							onClick={handleClearFilters}
						>
							Xóa bộ lọc
						</Button>
					) : null}
					{filteredDecks.length > 0 ? (
						<Button
							size="sm"
							variant="secondary"
							type="button"
							data-testid="vocab-teacher-select-all"
							disabled={disabled || selectableFilteredDecks.length === 0}
							onClick={() => onToggleFilteredSelection(selectableFilteredDecks)}
						>
							{allFilteredSelected ? "Bỏ chọn nhóm lọc" : "Chọn tất cả"}
						</Button>
					) : null}
				</div>
			</div>

			{filteredDecks.length === 0 ? (
				<div className="space-y-2 rounded-md border border-border px-4 py-8 text-center">
					<p className="text-muted-foreground text-sm">
						Không tìm thấy bộ từ phù hợp.
					</p>
					<Button
						size="sm"
						variant="secondary"
						type="button"
						data-testid="vocab-teacher-clear-filters"
						disabled={disabled}
						onClick={handleClearFilters}
					>
						Xóa bộ lọc
					</Button>
				</div>
			) : hasNamedGroups ? (
				<div className="max-h-[340px] space-y-2 overflow-y-auto pr-0.5">
					{folderSections.map((section) => {
						const isExpanded = !collapsedGroups.has(section.key);
						const selectableInGroup = section.decks.filter(
							(deck) =>
								!alreadyInDestinationSet.has(deck.id) &&
								!isVocabDeckOversized(deck.wordCount),
						);
						const selectedInGroupCount = selectableInGroup.filter((deck) =>
							selectedDecks.has(deck.id),
						).length;
						const allGroupSelected =
							selectableInGroup.length > 0 &&
							selectedInGroupCount === selectableInGroup.length;
						const indeterminate =
							selectedInGroupCount > 0 &&
							selectedInGroupCount < selectableInGroup.length;
						const allAlreadyInDestination =
							section.decks.length > 0 &&
							section.decks.every((deck) =>
								alreadyInDestinationSet.has(deck.id),
							);

						return (
							<section
								key={section.key}
								data-testid={`vocab-teacher-group-section-${section.key}`}
								className="overflow-hidden rounded-md border border-border bg-card"
							>
								<div className="flex flex-wrap items-center justify-between gap-2 bg-muted/40 px-3 py-2">
									<div className="flex min-w-[160px] flex-1 items-center gap-2">
										<GroupCheckbox
											checked={allGroupSelected}
											indeterminate={indeterminate}
											disabled={disabled || selectableInGroup.length === 0}
											ariaLabel={`Chọn cả nhóm ${section.name}`}
											testId={`vocab-teacher-group-checkbox-${section.key}`}
											onChange={() => {
												if (disabled || selectableInGroup.length === 0) return;
												onToggleFilteredSelection(selectableInGroup);
											}}
										/>
										<button
											type="button"
											aria-expanded={isExpanded}
											data-testid={`vocab-teacher-group-toggle-${section.key}`}
											onClick={() => {
												setCollapsedGroups((prev) => {
													const next = new Set(prev);
													if (next.has(section.key)) {
														next.delete(section.key);
													} else {
														next.add(section.key);
													}
													return next;
												});
											}}
											className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm px-1 py-0.5 text-left hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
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
													className="size-4 shrink-0 text-foreground"
												/>
											)}
											<span className="min-w-0 truncate font-medium text-foreground text-sm">
												{section.name}
											</span>
											<span className="shrink-0 font-mono text-muted-foreground text-xs tabular-nums">
												({section.decks.length} bộ)
											</span>
										</button>
									</div>
									{allAlreadyInDestination ? (
										<span className="ml-6 shrink-0 rounded-md border border-border bg-secondary px-1.5 py-0.5 font-medium text-foreground text-xs sm:ml-0">
											{isHubMode ? "Đã đủ trong hub" : "Đã đủ trong lớp"}
										</span>
									) : null}
								</div>
								{isExpanded ? (
									<div className="divide-y divide-border border-border border-t">
										{section.decks.map((deck) => renderDeckRow(deck))}
									</div>
								) : null}
							</section>
						);
					})}
				</div>
			) : (
				<div className="max-h-[340px] divide-y divide-border overflow-y-auto rounded-md border border-border">
					{filteredDecks.map((deck) => renderDeckRow(deck))}
				</div>
			)}
		</div>
	);
}
