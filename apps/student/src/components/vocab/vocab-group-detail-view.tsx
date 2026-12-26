import { Link } from "@tanstack/react-router";
import type { VocabOverview } from "@teacher-os/api/contracts";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { buttonVariants } from "@teacher-os/ui/components/button";
import { Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { VocabDeckCard } from "@/components/vocab/vocab-deck-card";
import {
	buildVocabGroupDetailSearch,
	filterVocabDecks,
	resolveStudentVocabGroupDetail,
	VOCAB_DECK_FILTERS,
	VOCAB_DECK_SORT_MODES,
	type VocabDeckFilter,
	type VocabDeckSortMode,
	type VocabGroupDetailSearchState,
} from "@/components/vocab/vocab-overview-helpers";
import { cn } from "@/lib/cn";

const DECK_FILTER_LABELS: Record<VocabDeckFilter, string> = {
	all: "Tất cả",
	due: "Đến hạn",
	learning: "Đang học",
	done: "Đã thuộc hết",
};

const DECK_SORT_LABELS: Record<VocabDeckSortMode, string> = {
	lesson: "Theo thứ tự bài",
	due: "Ưu tiên cần ôn",
};

export interface VocabGroupDetailContentProps {
	groupId: string;
	data: VocabOverview;
	searchState?: VocabGroupDetailSearchState;
	onSearchChange?: (
		updater: (prev: VocabGroupDetailSearchState) => VocabGroupDetailSearchState,
	) => void;
}

export function VocabGroupDetailContent({
	groupId,
	data,
	searchState,
	onSearchChange,
}: VocabGroupDetailContentProps) {
	const [localSearch, setLocalSearch] = useState<VocabGroupDetailSearchState>(
		{},
	);
	const activeSearch = searchState ?? localSearch;
	const deckFilter: VocabDeckFilter = activeSearch.f ?? "all";
	const deckSort: VocabDeckSortMode = activeSearch.sort ?? "lesson";
	const urlQuery = activeSearch.q ?? "";

	const [draft, setDraft] = useState(urlQuery);
	const lastEmittedRef = useRef(urlQuery);
	const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const searchInputRef = useRef<HTMLInputElement>(null);

	const updateSearch = useCallback(
		(
			updater: (
				prev: VocabGroupDetailSearchState,
			) => VocabGroupDetailSearchState,
		) => {
			if (onSearchChange) {
				onSearchChange(updater);
			} else {
				setLocalSearch((prev) => buildVocabGroupDetailSearch(updater(prev)));
			}
		},
		[onSearchChange],
	);
	const updateSearchRef = useRef(updateSearch);
	updateSearchRef.current = updateSearch;

	useEffect(() => {
		if (urlQuery === lastEmittedRef.current) return;
		lastEmittedRef.current = urlQuery;
		setDraft(urlQuery);
	}, [urlQuery]);

	useEffect(() => {
		const trimmed = draft.trim();
		if (trimmed === lastEmittedRef.current) return;
		debounceTimerRef.current = setTimeout(() => {
			debounceTimerRef.current = null;
			lastEmittedRef.current = trimmed;
			updateSearchRef.current((prev) => ({
				...prev,
				q: trimmed || undefined,
			}));
		}, 300);
		return () => {
			if (debounceTimerRef.current !== null) {
				clearTimeout(debounceTimerRef.current);
				debounceTimerRef.current = null;
			}
		};
	}, [draft]);

	const cancelPendingSearchDebounce = useCallback(() => {
		if (debounceTimerRef.current !== null) {
			clearTimeout(debounceTimerRef.current);
			debounceTimerRef.current = null;
		}
	}, []);

	const handleDeckFilterChange = useCallback(
		(nextFilter: VocabDeckFilter) => {
			updateSearch((prev) => ({
				...prev,
				f: nextFilter === "all" ? undefined : nextFilter,
			}));
		},
		[updateSearch],
	);

	const handleDeckSortChange = useCallback(
		(nextSort: VocabDeckSortMode) => {
			updateSearch((prev) => ({
				...prev,
				sort: nextSort === "lesson" ? undefined : nextSort,
			}));
		},
		[updateSearch],
	);

	const handleClearQuery = useCallback(() => {
		cancelPendingSearchDebounce();
		lastEmittedRef.current = "";
		setDraft("");
		updateSearch((prev) => ({ ...prev, q: undefined }));
		searchInputRef.current?.focus();
	}, [cancelPendingSearchDebounce, updateSearch]);

	const handleResetFilters = useCallback(() => {
		cancelPendingSearchDebounce();
		lastEmittedRef.current = "";
		setDraft("");
		updateSearch(() => ({}));
		searchInputRef.current?.focus();
	}, [cancelPendingSearchDebounce, updateSearch]);

	const group = useMemo(
		() => resolveStudentVocabGroupDetail(data.decks, groupId, deckSort),
		[data.decks, deckSort, groupId],
	);

	const filteredDecks = useMemo(() => {
		if (!group) return [];
		return filterVocabDecks(group.decks, {
			filter: deckFilter,
			level: null,
			query: draft,
			sort: deckSort,
		});
	}, [deckFilter, deckSort, draft, group]);

	const filterEmptyMessage = useMemo(() => {
		const trimmed = draft.trim();
		if (trimmed) {
			return `Không có bộ từ nào khớp “${trimmed}”.`;
		}
		if (deckFilter === "due") {
			return "Không có bộ từ nào đến hạn ôn trong nhóm này.";
		}
		if (deckFilter === "done") {
			return "Chưa có bộ từ nào thuộc hết trong nhóm này.";
		}
		return "Không có bộ từ nào khớp bộ lọc.";
	}, [deckFilter, draft]);

	if (!group) {
		return (
			<div
				data-testid="vocab-group-not-found"
				className="mx-auto max-w-lg space-y-4 rounded-xl border bg-card p-6 text-center shadow-sm"
			>
				<h1 className="font-semibold text-foreground text-lg">
					Không tìm thấy nhóm từ vựng
				</h1>
				<p className="text-muted-foreground text-sm">
					Nhóm này không tồn tại, chưa có bộ từ nào hoặc bạn chưa được giao bộ
					từ trong nhóm này.
				</p>
				<Link
					to="/practice/vocabulary"
					data-testid="vocab-group-back-link"
					className={backButtonVariants()}
				>
					<BackButtonIcon />
					Quay lại danh sách bộ từ
				</Link>
			</div>
		);
	}

	return (
		<div
			data-testid="vocab-group-detail-page"
			className="mx-auto max-w-5xl space-y-8"
		>
			<div>
				<Link
					to="/practice/vocabulary"
					data-testid="vocab-group-back-link"
					className={backButtonVariants({ className: "mb-3" })}
				>
					<BackButtonIcon />
					Từ vựng
				</Link>

				<div className="flex flex-wrap items-end justify-between gap-4">
					<div className="min-w-0 space-y-1.5">
						<p className="font-mono text-[11px] text-primary uppercase tracking-[0.2em]">
							Nhóm từ vựng
						</p>
						<h1
							data-testid="vocab-group-title"
							className="break-words font-bold text-2xl text-foreground tracking-tight md:text-3xl"
						>
							{group.name}
						</h1>
						<div className="flex flex-wrap items-center gap-2 text-sm tabular-nums">
							<span className="text-muted-foreground">
								{group.decks.length} bộ từ
							</span>
							<span aria-hidden="true" className="text-muted-foreground">
								·
							</span>
							<span
								data-testid="vocab-group-progress-summary"
								className="text-foreground"
							>
								Đã thuộc <strong>{group.learnedWords}</strong>/
								{group.totalWords} từ ({group.progressPercent}%)
							</span>
							{group.dueCount > 0 ? (
								<span
									data-testid="vocab-group-due-badge"
									className="inline-flex items-center rounded-full bg-foreground px-2.5 py-0.5 font-semibold text-background text-xs"
								>
									{group.dueCount} đến hạn
								</span>
							) : null}
						</div>
					</div>

					{group.totalWords > 0 && group.topDueDeck ? (
						<Link
							to="/practice/vocabulary/$deckId/session"
							params={{ deckId: group.topDueDeck.deckId }}
							search={{ mode: "review", group: group.groupId }}
							data-testid="vocab-group-quick-review"
							className={cn(
								buttonVariants({ variant: "default" }),
								"min-h-11 shrink-0",
							)}
						>
							Ôn ngay ({group.dueCount})
						</Link>
					) : group.totalWords > 0 && group.topNewDeck ? (
						<Link
							to="/practice/vocabulary/$deckId/session"
							params={{ deckId: group.topNewDeck.deckId }}
							search={{ mode: "learn", group: group.groupId }}
							data-testid="vocab-group-quick-learn"
							className={cn(
								buttonVariants({ variant: "default" }),
								"min-h-11 shrink-0",
							)}
						>
							Học từ mới ({group.newCount})
						</Link>
					) : null}
				</div>

				<div
					aria-hidden="true"
					className="mt-4 h-2 w-full overflow-hidden rounded-full bg-muted"
				>
					<div
						style={{ width: `${group.progressPercent}%` }}
						className="h-full rounded-full bg-primary transition-[width] duration-300"
					/>
				</div>
			</div>

			<section
				aria-labelledby="vocab-group-decks-heading"
				className="space-y-4"
			>
				<h2 id="vocab-group-decks-heading" className="sr-only">
					Bộ từ trong nhóm
				</h2>

				<div className="flex flex-wrap items-end justify-between gap-3">
					<div className="grid min-w-0 flex-1 basis-60 gap-1.5 sm:max-w-sm">
						<label
							htmlFor="vocab-group-deck-search"
							className="font-medium text-foreground text-sm"
						>
							Tìm bộ từ
						</label>
						<div className="relative flex items-center">
							<Search
								aria-hidden="true"
								className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
							/>
							<input
								ref={searchInputRef}
								id="vocab-group-deck-search"
								data-testid="vocab-group-deck-search"
								type="search"
								autoComplete="off"
								maxLength={200}
								placeholder="Tìm trong nhóm..."
								value={draft}
								onChange={(e) => setDraft(e.target.value)}
								className="min-h-11 w-full rounded-lg border border-input bg-background py-2 pr-9 pl-9 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm [&::-webkit-search-cancel-button]:appearance-none"
							/>
							{draft ? (
								<button
									type="button"
									aria-label="Xóa tìm kiếm bộ từ"
									onClick={handleClearQuery}
									className="absolute right-2 inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
								>
									<X aria-hidden="true" className="size-4" />
								</button>
							) : null}
						</div>
					</div>

					<div className="flex flex-wrap items-center gap-2">
						<fieldset className="inline-flex min-w-0 max-w-full flex-wrap gap-0.5 rounded-lg border-0 bg-muted p-1">
							<legend className="sr-only">Lọc bộ từ</legend>
							{VOCAB_DECK_FILTERS.map((filterKey) => {
								const pressed = deckFilter === filterKey;
								return (
									<button
										key={filterKey}
										type="button"
										data-testid={`vocab-group-deck-filter-${filterKey}`}
										aria-pressed={pressed}
										onClick={() => handleDeckFilterChange(filterKey)}
										className={cn(
											"min-h-9 rounded-md px-3 text-sm transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
											pressed
												? "bg-background font-semibold text-foreground shadow-xs"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										{DECK_FILTER_LABELS[filterKey]}
									</button>
								);
							})}
						</fieldset>

						<fieldset className="inline-flex min-w-0 max-w-full flex-wrap gap-0.5 rounded-lg border-0 bg-muted p-1">
							<legend className="sr-only">Sắp xếp bộ từ</legend>
							{VOCAB_DECK_SORT_MODES.map((sortKey) => {
								const pressed = deckSort === sortKey;
								return (
									<button
										key={sortKey}
										type="button"
										data-testid={`vocab-group-deck-sort-${sortKey}`}
										aria-pressed={pressed}
										onClick={() => handleDeckSortChange(sortKey)}
										className={cn(
											"min-h-9 rounded-md px-2.5 text-sm transition-colors duration-150 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
											pressed
												? "bg-background font-semibold text-foreground shadow-xs"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										{DECK_SORT_LABELS[sortKey]}
									</button>
								);
							})}
						</fieldset>
					</div>
				</div>

				<p aria-live="polite" className="sr-only">
					Có {filteredDecks.length} bộ từ phù hợp
				</p>

				{filteredDecks.length === 0 ? (
					<div
						data-testid="vocab-group-decks-filter-empty"
						className="flex flex-col items-center gap-3 rounded-xl border border-input border-dashed p-6 text-center text-muted-foreground text-sm"
					>
						<span>{filterEmptyMessage}</span>
						<button
							type="button"
							data-testid="vocab-group-reset-filters"
							onClick={handleResetFilters}
							className={buttonVariants({ variant: "outline", size: "sm" })}
						>
							Xem tất cả bộ từ
						</button>
					</div>
				) : (
					<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
						{filteredDecks.map((deck) => (
							<VocabDeckCard
								key={deck.deckId}
								deck={deck}
								activeLevel={null}
								headingAs="h3"
								backGroupId={group.groupId}
							/>
						))}
					</div>
				)}
			</section>
		</div>
	);
}
