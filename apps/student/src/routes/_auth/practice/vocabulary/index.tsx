import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import type {
	VocabOverview,
	VocabSuggestionItem,
} from "@teacher-os/api/contracts";
import { vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { buttonVariants } from "@teacher-os/ui/components/button";
import {
	ChevronDown,
	ChevronRight,
	Folder,
	FolderOpen,
	Search,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { StudentShell } from "@/components/layout/student-shell";
import Loader from "@/components/loader";
import {
	deriveVocabLibrarySummary,
	VocabCoursesCta,
	type VocabLibrarySummary,
} from "@/components/vocab/vocab-courses-cta";
import { VocabDeckCard } from "@/components/vocab/vocab-deck-card";
import { VocabMemoryCard } from "@/components/vocab/vocab-memory-card";
import {
	buildVocabOverviewSearch,
	filterVocabDecks,
	getStudentDeckFolderMeta,
	groupStudentVocabDecks,
	parseVocabOverviewSearch,
	resolveVocabHeroState,
	VOCAB_DECK_FILTERS,
	VOCAB_DECK_SORT_MODES,
	VOCAB_MEMORY_LEVELS,
	type VocabDeckFilter,
	type VocabDeckSortMode,
	type VocabMemoryLevel,
	type VocabOverviewSearchState,
} from "@/components/vocab/vocab-overview-helpers";
import { VocabSuggestionList } from "@/components/vocab/vocab-suggestion-list";
import { VocabTodayHero } from "@/components/vocab/vocab-today-hero";
import { cn } from "@/lib/cn";
import { studentQueryClient } from "@/lib/query-client";
import { studentMeQueryOptions, useStudentMe } from "@/lib/repos/student";

export const FOLDER_OVERVIEW_PREVIEW_LIMIT = 8;

import {
	acceptVocabSuggestion,
	dismissVocabSuggestion,
	useVocabLibraryCourses,
	useVocabOverview,
	vocabLibraryCoursesQueryOptions,
	vocabOverviewQueryOptions,
} from "@/lib/repos/vocab";

export const Route = createFileRoute("/_auth/practice/vocabulary/")({
	validateSearch: (search: Record<string, unknown>): VocabOverviewSearchState =>
		parseVocabOverviewSearch(search),
	loader: () => {
		void studentQueryClient.prefetchQuery(studentMeQueryOptions());
		void studentQueryClient.prefetchQuery(vocabOverviewQueryOptions());
		void studentQueryClient.prefetchQuery(vocabLibraryCoursesQueryOptions());
	},
	component: VocabOverviewPage,
});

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

export interface VocabOverviewContentProps {
	data: VocabOverview;
	librarySummary: VocabLibrarySummary | null;
	busySuggestionId: string | null;
	suggestionError: string | null;
	onAcceptSuggestion: (suggestion: VocabSuggestionItem) => void;
	onDismissSuggestion: (suggestion: VocabSuggestionItem) => void;
	onExpired: () => void;
	searchState?: VocabOverviewSearchState;
	onSearchChange?: (
		updater: (prev: VocabOverviewSearchState) => VocabOverviewSearchState,
	) => void;
	todayISO?: string;
}

function VocabOverviewPage() {
	const meQuery = useStudentMe();
	const overviewQuery = useVocabOverview();
	const libraryCoursesQuery = useVocabLibraryCourses();
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const searchState = Route.useSearch();

	const [busySuggestionId, setBusySuggestionId] = useState<string | null>(null);
	const busySuggestionRef = useRef(false);
	const [suggestionError, setSuggestionError] = useState<string | null>(null);

	const [nowMs, setNowMs] = useState(() => Date.now());
	const todayISO = vietnamTodayISO(new Date(nowMs));
	const prevTodayIsoRef = useRef(todayISO);

	useEffect(() => {
		const tick = () => setNowMs(Date.now());
		const timerId = window.setInterval(tick, 60_000);
		const handleVisibilityChange = () => {
			if (!document.hidden) {
				tick();
			}
		};
		document.addEventListener("visibilitychange", handleVisibilityChange);
		return () => {
			window.clearInterval(timerId);
			document.removeEventListener("visibilitychange", handleVisibilityChange);
		};
	}, []);

	useEffect(() => {
		if (prevTodayIsoRef.current !== todayISO) {
			prevTodayIsoRef.current = todayISO;
			void queryClient.invalidateQueries({
				queryKey: ["student", "vocab-overview"],
			});
		}
	}, [queryClient, todayISO]);

	const handleSearchChange = useCallback(
		(updater: (prev: VocabOverviewSearchState) => VocabOverviewSearchState) => {
			void navigate({
				to: "/practice/vocabulary",
				search: (prev) =>
					buildVocabOverviewSearch(
						updater(parseVocabOverviewSearch(prev as Record<string, unknown>)),
					),
				replace: true,
				resetScroll: false,
			});
		},
		[navigate],
	);

	const handleAcceptSuggestion = async (suggestion: VocabSuggestionItem) => {
		if (busySuggestionRef.current) return;
		busySuggestionRef.current = true;
		setBusySuggestionId(suggestion.id);
		setSuggestionError(null);
		try {
			await acceptVocabSuggestion(suggestion.id);
			await queryClient.invalidateQueries({
				queryKey: ["student", "vocab-overview"],
			});
			await navigate({
				to: "/practice/vocabulary/$deckId",
				params: { deckId: suggestion.deckId },
			});
		} catch {
			setSuggestionError("Không thể mở bộ từ gợi ý. Vui lòng thử lại.");
		} finally {
			busySuggestionRef.current = false;
			setBusySuggestionId(null);
		}
	};

	const handleDismissSuggestion = async (suggestion: VocabSuggestionItem) => {
		if (busySuggestionRef.current) return;
		busySuggestionRef.current = true;
		setBusySuggestionId(suggestion.id);
		setSuggestionError(null);
		try {
			await dismissVocabSuggestion(suggestion.id);
			await queryClient.invalidateQueries({
				queryKey: ["student", "vocab-overview"],
			});
			toast.success(`Đã ẩn gợi ý “${suggestion.title}”.`);
		} catch {
			setSuggestionError("Không thể ẩn gợi ý. Vui lòng thử lại.");
		} finally {
			busySuggestionRef.current = false;
			setBusySuggestionId(null);
		}
	};

	if (
		meQuery.isLoading ||
		overviewQuery.isLoading ||
		libraryCoursesQuery.isLoading
	) {
		return <Loader />;
	}

	const me = meQuery.data;
	const data = overviewQuery.data;

	if (!data) {
		return (
			<StudentShell userName={me?.student.name} userEmail={me?.user.email}>
				<div className="rounded-xl border bg-card p-6 text-center shadow-sm">
					<p className="text-muted-foreground text-sm">
						Không tải được dữ liệu từ vựng. Vui lòng thử lại.
					</p>
				</div>
			</StudentShell>
		);
	}

	const librarySummary = libraryCoursesQuery.isSuccess
		? deriveVocabLibrarySummary(libraryCoursesQuery.data.courses)
		: null;

	return (
		<StudentShell userName={me?.student.name} userEmail={me?.user.email}>
			<VocabOverviewContent
				data={data}
				librarySummary={librarySummary}
				busySuggestionId={busySuggestionId}
				suggestionError={suggestionError}
				onAcceptSuggestion={(s) => void handleAcceptSuggestion(s)}
				onDismissSuggestion={(s) => void handleDismissSuggestion(s)}
				onExpired={() => void overviewQuery.refetch()}
				searchState={searchState}
				onSearchChange={handleSearchChange}
				todayISO={todayISO}
			/>
		</StudentShell>
	);
}

export function VocabOverviewContent({
	data,
	librarySummary,
	busySuggestionId,
	suggestionError,
	onAcceptSuggestion,
	onDismissSuggestion,
	onExpired,
	searchState,
	onSearchChange,
	todayISO,
}: VocabOverviewContentProps) {
	const [localSearch, setLocalSearch] = useState<VocabOverviewSearchState>({});
	const activeSearch = searchState ?? localSearch;
	const deckFilter: VocabDeckFilter = activeSearch.f ?? "all";
	const deckSort: VocabDeckSortMode = activeSearch.sort ?? "lesson";
	const activeLevel: VocabMemoryLevel | null = activeSearch.lv ?? null;
	const urlQuery = activeSearch.q ?? "";

	const [draft, setDraft] = useState(urlQuery);
	const lastEmittedRef = useRef(urlQuery);
	const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const searchInputRef = useRef<HTMLInputElement>(null);
	const memorySectionRef = useRef<HTMLElement>(null);

	const updateSearch = useCallback(
		(updater: (prev: VocabOverviewSearchState) => VocabOverviewSearchState) => {
			if (onSearchChange) {
				onSearchChange(updater);
			} else {
				setLocalSearch((prev) => buildVocabOverviewSearch(updater(prev)));
			}
		},
		[onSearchChange],
	);
	const updateSearchRef = useRef(updateSearch);
	updateSearchRef.current = updateSearch;

	// Đồng bộ khi URL thay đổi từ bên ngoài (Back/Forward hoặc reload) mà không ghi đè lúc người dùng đang gõ.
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

	const handleToggleLevel = useCallback(
		(level: VocabMemoryLevel) => {
			updateSearch((prev) => ({
				...prev,
				lv: prev.lv === level ? undefined : level,
			}));
		},
		[updateSearch],
	);

	const handleClearLevel = useCallback(() => {
		const prevLevel = activeLevel;
		updateSearch((prev) => ({ ...prev, lv: undefined }));
		if (prevLevel !== null) {
			const targetBtn = memorySectionRef.current?.querySelector<HTMLElement>(
				`[data-vocab-level="${prevLevel}"]`,
			);
			targetBtn?.focus();
		}
	}, [activeLevel, updateSearch]);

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

	const resolvedTodayISO = todayISO ?? vietnamTodayISO();
	const heroState = useMemo(
		() => resolveVocabHeroState(data, librarySummary, deckSort),
		[data, deckSort, librarySummary],
	);

	const allFoldersInfo = useMemo(
		() => groupStudentVocabDecks(data.decks, { sort: deckSort }),
		[data.decks, deckSort],
	);

	const activeFolderKey = useMemo(() => {
		const candidate = activeSearch.g ?? null;
		if (!candidate || !allFoldersInfo.hasNamedFolders) return null;
		return allFoldersInfo.folders.some((f) => f.key === candidate)
			? candidate
			: null;
	}, [activeSearch.g, allFoldersInfo]);

	const activeFolderMeta = useMemo(
		() =>
			activeFolderKey
				? (allFoldersInfo.folders.find((f) => f.key === activeFolderKey) ??
					null)
				: null,
		[activeFolderKey, allFoldersInfo.folders],
	);

	const decksMatchingOtherFilters = useMemo(
		() =>
			filterVocabDecks(data.decks, {
				filter: deckFilter,
				level: activeLevel,
				query: draft,
				sort: deckSort,
			}),
		[activeLevel, data.decks, deckFilter, deckSort, draft],
	);

	const folderCounts = useMemo(() => {
		const counts = new Map<string, number>();
		for (const deck of decksMatchingOtherFilters) {
			const { key } = getStudentDeckFolderMeta(deck);
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}
		return counts;
	}, [decksMatchingOtherFilters]);

	const filteredDecks = useMemo(() => {
		if (!activeFolderKey) return decksMatchingOtherFilters;
		return decksMatchingOtherFilters.filter(
			(deck) => getStudentDeckFolderMeta(deck).key === activeFolderKey,
		);
	}, [activeFolderKey, decksMatchingOtherFilters]);

	const hasActiveFilter =
		deckFilter !== "all" ||
		activeLevel !== null ||
		draft.trim().length > 0 ||
		activeFolderKey !== null;

	const visibleFoldersInfo = useMemo(
		() =>
			groupStudentVocabDecks(filteredDecks, {
				hasActiveFilter,
				sort: deckSort,
			}),
		[deckSort, filteredDecks, hasActiveFilter],
	);

	const [folderOpenOverrides, setFolderOpenOverrides] = useState<
		Record<string, boolean>
	>({});
	const [expandedFolderKeys, setExpandedFolderKeys] = useState<
		Record<string, boolean>
	>({});
	const trimmedDraft = draft.trim();

	// Reset manual expand/collapse overrides whenever active filter criteria change.
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset folder toggle overrides when filter dimensions change
	useEffect(() => {
		setFolderOpenOverrides({});
		setExpandedFolderKeys({});
	}, [activeFolderKey, deckFilter, activeLevel, trimmedDraft]);

	const handleFolderFilterChange = useCallback(
		(nextFolderKey: string | null) => {
			updateSearch((prev) => ({
				...prev,
				g: nextFolderKey ?? undefined,
			}));
		},
		[updateSearch],
	);

	const handleToggleFolder = useCallback(
		(folderKey: string, defaultExpanded: boolean) => {
			setFolderOpenOverrides((prev) => {
				const current = prev[folderKey] ?? defaultExpanded;
				return {
					...prev,
					[folderKey]: !current,
				};
			});
		},
		[],
	);

	const allVisibleFoldersCollapsed =
		visibleFoldersInfo.folders.length >= 2 &&
		visibleFoldersInfo.folders.every(
			(f) => !(folderOpenOverrides[f.key] ?? f.defaultExpanded),
		);

	const handleToggleAllFolders = useCallback(() => {
		const nextOpen = allVisibleFoldersCollapsed;
		const nextOverrides: Record<string, boolean> = {};
		for (const folder of visibleFoldersInfo.folders) {
			nextOverrides[folder.key] = nextOpen;
		}
		setFolderOpenOverrides(nextOverrides);
	}, [allVisibleFoldersCollapsed, visibleFoldersInfo.folders]);

	const activeLevelMeta =
		activeLevel !== null ? VOCAB_MEMORY_LEVELS[activeLevel - 1] : undefined;

	const filterEmptyMessage = useMemo(() => {
		const trimmed = draft.trim();
		if (trimmed && activeFolderMeta) {
			return `Không có bộ từ nào khớp “${trimmed}” trong thư mục “${activeFolderMeta.name}”.`;
		}
		if (trimmed) {
			return `Không có bộ từ nào khớp “${trimmed}”.`;
		}
		if (deckFilter === "due") {
			return activeFolderMeta
				? `Không có bộ từ nào đến hạn ôn trong thư mục “${activeFolderMeta.name}”.`
				: "Không có bộ từ nào đến hạn ôn. Bạn đang theo kịp lịch ôn!";
		}
		if (deckFilter === "done") {
			return activeFolderMeta
				? `Chưa có bộ từ nào thuộc hết trong thư mục “${activeFolderMeta.name}”.`
				: "Chưa có bộ từ nào thuộc hết. Cứ ôn đều, bộ đầu tiên sẽ sớm về đích.";
		}
		if (activeFolderMeta) {
			return `Không có bộ từ nào phù hợp trong thư mục “${activeFolderMeta.name}”.`;
		}
		return "Không có bộ từ nào khớp bộ lọc.";
	}, [activeFolderMeta, deckFilter, draft]);

	return (
		<div
			data-testid="vocab-overview-page"
			className="mx-auto max-w-5xl space-y-10"
		>
			<header className="space-y-1">
				<h1 className="font-bold text-2xl text-foreground tracking-tight md:text-3xl">
					Từ vựng
				</h1>
				<p className="text-muted-foreground text-sm sm:text-base">
					Ôn đúng lúc bạn sắp quên — mỗi ngày vài phút là đủ.
				</p>
			</header>

			<section aria-label="Việc hôm nay">
				<VocabTodayHero
					heroState={heroState}
					streak={data.streak}
					streakDays={data.streakDays}
					todayISO={resolvedTodayISO}
					onExpired={onExpired}
				/>
			</section>

			<section
				ref={memorySectionRef}
				aria-labelledby="vocab-memory-heading"
				className="space-y-4"
			>
				<div>
					<h2
						id="vocab-memory-heading"
						className="font-semibold text-foreground text-xl tracking-tight"
					>
						Trí nhớ của bạn
					</h2>
					<p className="text-muted-foreground text-sm">
						Mỗi lần ôn đúng, từ lên một cấp. Bấm vào một cấp để xem bộ từ có từ
						ở cấp đó.
					</p>
				</div>
				<VocabMemoryCard
					learnedCount={data.learnedCount}
					matureCount={data.matureCount}
					retention={data.retention}
					levelDistribution={data.levelDistribution}
					activeLevel={activeLevel}
					onToggleLevel={handleToggleLevel}
				/>
			</section>

			<VocabSuggestionList
				suggestions={data.suggestions}
				busyId={busySuggestionId}
				errorMsg={suggestionError}
				onAccept={onAcceptSuggestion}
				onDismiss={onDismissSuggestion}
			/>

			<section aria-labelledby="vocab-decks-heading" className="space-y-4">
				<h2
					id="vocab-decks-heading"
					className="font-semibold text-foreground text-xl tracking-tight"
				>
					Bộ từ đang học
				</h2>

				{data.decks.length === 0 ? (
					<div
						data-testid="vocab-decks-empty"
						className="rounded-xl border border-input border-dashed p-6 text-center text-muted-foreground text-sm"
					>
						Bạn chưa có bộ từ nào.{" "}
						{librarySummary
							? "Mở mục Khóa học từ vựng bên dưới để bắt đầu học ngay, hoặc đợi giáo viên giao bộ từ cho lớp của bạn."
							: "Đợi giáo viên giao bộ từ cho lớp của bạn."}
					</div>
				) : (
					<>
						<div className="flex flex-wrap items-end justify-between gap-3">
							<div className="grid min-w-0 flex-1 basis-60 gap-1.5 sm:max-w-sm">
								<label
									htmlFor="vocab-deck-search"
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
										id="vocab-deck-search"
										data-testid="vocab-deck-search"
										type="search"
										autoComplete="off"
										maxLength={200}
										placeholder="Ví dụ: environment"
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
												data-testid={`vocab-deck-filter-${filterKey}`}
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
												data-testid={`vocab-deck-sort-${sortKey}`}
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

						{activeLevelMeta ? (
							<div className="flex flex-wrap items-center gap-2 text-sm">
								<span className="text-foreground">
									Đang xem bộ từ có từ ở cấp{" "}
									<strong>{activeLevelMeta.name}</strong>
								</span>
								<button
									type="button"
									data-testid="vocab-clear-level-filter"
									onClick={handleClearLevel}
									className={cn(
										buttonVariants({ variant: "ghost", size: "sm" }),
										"min-h-8 gap-1",
									)}
								>
									<X aria-hidden="true" className="size-3.5" />
									Bỏ lọc
								</button>
							</div>
						) : null}

						{allFoldersInfo.hasNamedFolders &&
						allFoldersInfo.folders.length >= 2 ? (
							<div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
								<fieldset
									data-testid="vocab-folder-filter"
									className="flex min-w-0 flex-wrap items-center gap-1.5 border-0 p-0 sm:flex-1"
								>
									<legend className="sr-only">Lọc theo thư mục</legend>
									<button
										type="button"
										data-testid="vocab-folder-chip-all"
										aria-pressed={activeFolderKey === null}
										onClick={() => handleFolderFilterChange(null)}
										className={cn(
											"inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
											activeFolderKey === null
												? "border-primary bg-primary font-semibold text-primary-foreground"
												: "border-border bg-card text-muted-foreground hover:border-foreground/40 hover:text-foreground",
										)}
									>
										<span>Tất cả</span>
										<span
											aria-hidden="true"
											className={cn(
												"rounded-full px-1.5 py-0.5 font-mono text-xs tabular-nums",
												activeFolderKey === null
													? "bg-primary-foreground/20 text-primary-foreground"
													: "bg-muted text-muted-foreground",
											)}
										>
											{decksMatchingOtherFilters.length}
										</span>
									</button>
									{allFoldersInfo.folders.map((folder) => {
										const pressed = activeFolderKey === folder.key;
										const count = folderCounts.get(folder.key) ?? 0;
										return (
											<button
												key={folder.key}
												type="button"
												data-testid={`vocab-folder-chip-${folder.key}`}
												aria-pressed={pressed}
												onClick={() =>
													handleFolderFilterChange(pressed ? null : folder.key)
												}
												className={cn(
													"inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
													pressed
														? "border-primary bg-primary font-semibold text-primary-foreground"
														: "border-border bg-card text-muted-foreground hover:border-foreground/40 hover:text-foreground",
												)}
											>
												<Folder
													aria-hidden="true"
													className="size-3.5 shrink-0"
												/>
												<span className="truncate">{folder.name}</span>
												<span
													aria-hidden="true"
													className={cn(
														"rounded-full px-1.5 py-0.5 font-mono text-xs tabular-nums",
														pressed
															? "bg-primary-foreground/20 text-primary-foreground"
															: "bg-muted text-muted-foreground",
													)}
												>
													{count}
												</span>
											</button>
										);
									})}
								</fieldset>
								{visibleFoldersInfo.folders.length >= 2 ? (
									<button
										type="button"
										data-testid="vocab-student-folders-toggle-all"
										onClick={handleToggleAllFolders}
										className={cn(
											buttonVariants({ variant: "ghost", size: "sm" }),
											"min-h-9 shrink-0 self-end sm:self-auto",
										)}
									>
										{allVisibleFoldersCollapsed
											? "Mở rộng tất cả"
											: "Thu gọn tất cả"}
									</button>
								) : null}
							</div>
						) : null}

						<p aria-live="polite" className="sr-only">
							Có {filteredDecks.length} bộ từ phù hợp
						</p>

						{filteredDecks.length === 0 ? (
							<div
								data-testid="vocab-decks-filter-empty"
								className="flex flex-col items-center gap-3 rounded-xl border border-input border-dashed p-6 text-center text-muted-foreground text-sm"
							>
								<span>{filterEmptyMessage}</span>
								<button
									type="button"
									data-testid="vocab-reset-filters"
									onClick={handleResetFilters}
									className={buttonVariants({ variant: "outline", size: "sm" })}
								>
									Xem tất cả bộ từ
								</button>
							</div>
						) : allFoldersInfo.hasNamedFolders ? (
							<div className="space-y-4">
								{visibleFoldersInfo.folders.map((folder) => {
									const isExpanded =
										folderOpenOverrides[folder.key] ?? folder.defaultExpanded;
									const bodyId = `vocab-student-folder-body-${folder.key}`;
									const headingId = `vocab-student-folder-heading-${folder.key}`;
									return (
										<section
											key={folder.key}
											data-testid={`vocab-student-folder-${folder.key}`}
											aria-labelledby={headingId}
											className="overflow-hidden rounded-xl border border-border bg-card/50"
										>
											<div className="flex flex-col gap-2 bg-muted/40 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
												<h3 id={headingId} className="min-w-0 flex-1">
													<button
														type="button"
														data-testid={`vocab-student-folder-toggle-${folder.key}`}
														aria-expanded={isExpanded}
														aria-controls={bodyId}
														onClick={() =>
															handleToggleFolder(
																folder.key,
																folder.defaultExpanded,
															)
														}
														className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 rounded-md px-1 py-1 text-left transition-colors hover:bg-accent/50 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
													>
														<span className="flex min-w-0 flex-1 items-center gap-2">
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
															<span className="truncate font-semibold text-base text-foreground tracking-tight">
																{folder.name}
															</span>
														</span>
														<span className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
															{folder.dueCount > 0 ? (
																<span className="inline-flex items-center rounded-full bg-foreground px-2 py-0.5 font-semibold text-background">
																	{folder.dueCount} cần ôn
																</span>
															) : null}
															<span className="text-muted-foreground">
																{folder.decks.length} bộ từ
															</span>
															<span className="font-mono text-muted-foreground">
																{folder.learnedWords}/{folder.totalWords} từ
															</span>
														</span>
													</button>
												</h3>
												{folder.groupId ? (
													<Link
														to="/practice/vocabulary/groups/$groupId"
														params={{ groupId: folder.groupId }}
														data-testid={`vocab-student-folder-detail-${folder.groupId}`}
														aria-label={`Xem chi tiết thư mục ${folder.name}`}
														className={cn(
															buttonVariants({ variant: "ghost", size: "sm" }),
															"min-h-9 shrink-0 gap-1 self-end sm:self-auto",
														)}
													>
														Xem chi tiết
														<ChevronRight
															aria-hidden="true"
															className="size-3.5"
														/>
													</Link>
												) : folder.courseId ? (
													<Link
														to="/practice/vocabulary/courses/$courseId"
														params={{ courseId: folder.courseId }}
														data-testid={`vocab-student-folder-detail-${folder.courseId}`}
														aria-label={`Xem chi tiết khóa ${folder.name}`}
														className={cn(
															buttonVariants({ variant: "ghost", size: "sm" }),
															"min-h-9 shrink-0 gap-1 self-end sm:self-auto",
														)}
													>
														Xem chi tiết
														<ChevronRight
															aria-hidden="true"
															className="size-3.5"
														/>
													</Link>
												) : null}
											</div>
											{isExpanded
												? (() => {
														const shouldTruncate =
															!hasActiveFilter &&
															folder.decks.length >
																FOLDER_OVERVIEW_PREVIEW_LIMIT &&
															!expandedFolderKeys[folder.key];
														const displayedDecks = shouldTruncate
															? folder.decks.slice(
																	0,
																	FOLDER_OVERVIEW_PREVIEW_LIMIT,
																)
															: folder.decks;
														return (
															<div
																id={bodyId}
																className="border-border border-t"
															>
																<div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2">
																	{displayedDecks.map((deck) => (
																		<VocabDeckCard
																			key={deck.deckId}
																			deck={deck}
																			activeLevel={activeLevel}
																			headingAs="h4"
																		/>
																	))}
																</div>
																{shouldTruncate ? (
																	<div
																		data-testid={`vocab-student-folder-more-${folder.key}`}
																		className="flex flex-wrap items-center justify-between gap-2 border-border border-t bg-muted/20 px-4 py-2.5 text-xs"
																	>
																		<span className="text-muted-foreground tabular-nums">
																			Đang hiển thị{" "}
																			{FOLDER_OVERVIEW_PREVIEW_LIMIT}/
																			{folder.decks.length} bộ từ
																		</span>
																		{folder.groupId ? (
																			<Link
																				to="/practice/vocabulary/groups/$groupId"
																				params={{ groupId: folder.groupId }}
																				className={cn(
																					buttonVariants({
																						variant: "ghost",
																						size: "sm",
																					}),
																					"min-h-9 gap-1 font-medium text-foreground",
																				)}
																			>
																				Xem tất cả {folder.decks.length} bộ từ
																				<ChevronRight
																					aria-hidden="true"
																					className="size-3.5"
																				/>
																			</Link>
																		) : folder.courseId ? (
																			<Link
																				to="/practice/vocabulary/courses/$courseId"
																				params={{ courseId: folder.courseId }}
																				className={cn(
																					buttonVariants({
																						variant: "ghost",
																						size: "sm",
																					}),
																					"min-h-9 gap-1 font-medium text-foreground",
																				)}
																			>
																				Xem tất cả {folder.decks.length} bộ từ
																				<ChevronRight
																					aria-hidden="true"
																					className="size-3.5"
																				/>
																			</Link>
																		) : (
																			<button
																				type="button"
																				onClick={() =>
																					setExpandedFolderKeys((prev) => ({
																						...prev,
																						[folder.key]: true,
																					}))
																				}
																				className={cn(
																					buttonVariants({
																						variant: "ghost",
																						size: "sm",
																					}),
																					"min-h-9 gap-1 font-medium text-foreground",
																				)}
																			>
																				Xem tất cả {folder.decks.length} bộ từ
																				<ChevronRight
																					aria-hidden="true"
																					className="size-3.5"
																				/>
																			</button>
																		)}
																	</div>
																) : null}
															</div>
														);
													})()
												: null}
										</section>
									);
								})}
							</div>
						) : (
							<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
								{filteredDecks.map((deck) => (
									<VocabDeckCard
										key={deck.deckId}
										deck={deck}
										activeLevel={activeLevel}
										headingAs="h3"
									/>
								))}
							</div>
						)}
					</>
				)}
			</section>

			<VocabCoursesCta summary={librarySummary} />
		</div>
	);
}
