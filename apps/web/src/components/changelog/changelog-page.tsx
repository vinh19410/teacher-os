import changelogRaw from "virtual:changelog-raw";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChipFilter } from "@/components/ui/chip-filter";
import { inputCls, Select } from "@/components/ui/field";
import { PageHead } from "@/components/ui/page-head";
import {
	CHANGELOG_CATEGORY_FILTERS,
	type ChangelogCategory,
	type ChangelogCategoryFilter,
	countChangelogByCategory,
	extractChangelogMonths,
	filterChangelogEntries,
	formatChangelogDate,
	formatChangelogMonth,
	parseChangelog,
} from "@/lib/changelog-parser";
import {
	buildChangelogSearchParams,
	type ChangelogSearch,
	MAX_QUERY_LENGTH,
} from "@/lib/changelog-search";
import { cn } from "@/lib/cn";
import { ChangelogRichText } from "./changelog-rich-text";

const DAYS_PER_BATCH = 10;

const CATEGORY_DOT_CLASS: Record<ChangelogCategory, string> = {
	added: "bg-success",
	changed: "bg-primary",
	fixed: "bg-warn",
	removed: "bg-muted-foreground",
	other: "bg-muted-foreground",
};

const CATEGORY_OPTIONS = CHANGELOG_CATEGORY_FILTERS.map((f) => f.label);

export function ChangelogPage({
	rawContent = changelogRaw,
}: {
	rawContent?: string;
}) {
	const navigate = useNavigate();
	const searchParams = useSearch({ from: "/_auth/changelog" });
	const searchInputRef = useRef<HTMLInputElement>(null);

	const activeType: ChangelogCategoryFilter = searchParams.type ?? "all";
	const activeMonth = searchParams.month ?? "";
	const urlQuery = searchParams.q ?? "";

	const [query, setQuery] = useState(() => urlQuery);
	const lastEmittedQuery = useRef(query);
	const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
	const [visibleDays, setVisibleDays] = useState(DAYS_PER_BATCH);

	const allEntries = useMemo(() => parseChangelog(rawContent), [rawContent]);
	const availableMonths = useMemo(
		() => extractChangelogMonths(allEntries),
		[allEntries],
	);
	const monthSelectOptions = useMemo(() => {
		if (!activeMonth || availableMonths.includes(activeMonth)) {
			return availableMonths;
		}
		return [activeMonth, ...availableMonths];
	}, [activeMonth, availableMonths]);

	const totalItemsAll = useMemo(
		() => allEntries.reduce((sum, entry) => sum + entry.itemCount, 0),
		[allEntries],
	);
	const latestDate = allEntries[0]?.date;

	function commitSearch(next: ChangelogSearch) {
		const normalized = buildChangelogSearchParams(next);
		lastEmittedQuery.current = normalized.q ?? "";
		void navigate({
			to: "/changelog",
			search: normalized,
			replace: true,
			resetScroll: false,
		});
	}

	// Sync URL changes (back/forward or shared link) into controlled input.
	useEffect(() => {
		if (urlQuery !== lastEmittedQuery.current) {
			lastEmittedQuery.current = urlQuery;
			setQuery(urlQuery);
		}
	}, [urlQuery]);

	// Debounce query input -> URL (300ms).
	useEffect(() => {
		const trimmed = query.trim();
		const timer = setTimeout(() => {
			if (trimmed === lastEmittedQuery.current) return;
			lastEmittedQuery.current = trimmed;
			void navigate({
				to: "/changelog",
				search: buildChangelogSearchParams({
					q: trimmed || undefined,
					type: activeType === "all" ? undefined : activeType,
					month: activeMonth || undefined,
				}),
				replace: true,
				resetScroll: false,
			});
		}, 300);
		return () => clearTimeout(timer);
	}, [query, activeType, activeMonth, navigate]);

	// Reset incremental batching whenever active URL filters change.
	const filterKey = `${urlQuery}\0${activeType}\0${activeMonth}`;
	const [prevFilterKey, setPrevFilterKey] = useState(filterKey);
	if (prevFilterKey !== filterKey) {
		setPrevFilterKey(filterKey);
		setVisibleDays(DAYS_PER_BATCH);
	}

	// Global `/` shortcut focuses search box when not typing in another field.
	useEffect(() => {
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.key !== "/" || ev.metaKey || ev.ctrlKey || ev.altKey) return;
			const target = ev.target;
			if (target instanceof HTMLElement && target.isContentEditable) return;
			if (
				target instanceof Element &&
				target.closest(
					'input, select, textarea, [contenteditable="true"], [role="dialog"]',
				)
			) {
				return;
			}
			if (document.querySelector('[role="dialog"]')) return;
			if (searchInputRef.current) {
				ev.preventDefault();
				searchInputRef.current.focus();
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, []);

	const filteredEntries = useMemo(
		() =>
			filterChangelogEntries(allEntries, {
				q: urlQuery,
				type: activeType,
				month: activeMonth || undefined,
			}),
		[allEntries, urlQuery, activeType, activeMonth],
	);

	const categoryCounts = useMemo(() => {
		const rawCounts = countChangelogByCategory(allEntries, {
			q: urlQuery,
			month: activeMonth || undefined,
		});
		const mapped: Record<string, number> = {};
		for (const f of CHANGELOG_CATEGORY_FILTERS) {
			mapped[f.label] = rawCounts[f.id];
		}
		return mapped;
	}, [allEntries, urlQuery, activeMonth]);

	const selectedCategoryLabel =
		CHANGELOG_CATEGORY_FILTERS.find((f) => f.id === activeType)?.label ??
		"Tất cả";

	const activeFilterCount =
		(urlQuery.trim() ? 1 : 0) +
		(activeType !== "all" ? 1 : 0) +
		(activeMonth ? 1 : 0);
	const hasActiveFilter = activeFilterCount > 0 || query.trim().length > 0;

	const visibleEntries = filteredEntries.slice(0, visibleDays);
	const shownItemCount = visibleEntries.reduce(
		(sum, entry) => sum + entry.itemCount,
		0,
	);
	const filteredItemCount = filteredEntries.reduce(
		(sum, entry) => sum + entry.itemCount,
		0,
	);
	const remainingDays = Math.max(
		0,
		filteredEntries.length - visibleEntries.length,
	);

	function handleClearFilters() {
		lastEmittedQuery.current = "";
		setQuery("");
		void navigate({
			to: "/changelog",
			search: {},
			replace: true,
			resetScroll: false,
		});
	}

	return (
		<div className="min-w-0">
			<PageHead
				title="Nhật ký cập nhật"
				kicker={
					latestDate
						? `${allEntries.length} ngày cập nhật · ${totalItemsAll} thay đổi · mới nhất ${formatChangelogDate(latestDate)}`
						: `${totalItemsAll} thay đổi`
				}
				lead="Tổng hợp các tính năng mới, cải tiến và bản sửa lỗi của hệ thống, sắp xếp từ mới nhất đến cũ nhất."
			/>

			<Card className="mb-6 flex flex-col gap-4 p-4 sm:p-5">
				<div className="flex flex-wrap items-center gap-2">
					<div className="min-w-0 flex-1 basis-56">
						<input
							ref={searchInputRef}
							type="text"
							maxLength={MAX_QUERY_LENGTH}
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							placeholder="Tìm theo tính năng, sửa lỗi, mã #1154… (nhấn /)"
							aria-label="Tìm trong nhật ký cập nhật"
							className={inputCls}
						/>
					</div>

					<Button
						variant="outline"
						size="sm"
						className="lg:hidden"
						aria-expanded={mobileFiltersOpen}
						aria-controls="changelog-filter-controls"
						onClick={() => setMobileFiltersOpen((open) => !open)}
					>
						<SlidersHorizontal aria-hidden="true" className="size-4" />
						<span>Bộ lọc</span>
						{activeFilterCount > 0 && (
							<span
								aria-hidden="true"
								className="rounded-full bg-primary px-1.5 py-0.5 font-mono text-[11px] text-primary-foreground tabular-nums leading-none"
							>
								{activeFilterCount}
							</span>
						)}
					</Button>

					{hasActiveFilter && (
						<Button variant="outline" size="sm" onClick={handleClearFilters}>
							<X aria-hidden="true" className="size-4" />
							<span>Xóa bộ lọc</span>
						</Button>
					)}
				</div>

				<div
					id="changelog-filter-controls"
					className={cn(
						"flex flex-col gap-4 border-border border-t pt-4 lg:flex-row lg:items-end lg:justify-between lg:border-t-0 lg:pt-0",
						!mobileFiltersOpen && "hidden lg:flex",
					)}
				>
					<div className="flex min-w-0 flex-col gap-1.5">
						<span className="font-medium text-muted-foreground text-xs">
							Loại thay đổi
						</span>
						<ChipFilter
							options={CATEGORY_OPTIONS}
							value={selectedCategoryLabel}
							onChange={(label) => {
								const nextType =
									CHANGELOG_CATEGORY_FILTERS.find((f) => f.label === label)
										?.id ?? "all";
								commitSearch({
									q: query.trim() || undefined,
									type: nextType === "all" ? undefined : nextType,
									month: activeMonth || undefined,
								});
							}}
							ariaLabel="Loại thay đổi"
							counts={categoryCounts}
						/>
					</div>

					<div className="flex w-full shrink-0 flex-col gap-1.5 lg:w-52">
						<label
							htmlFor="changelog-month-select"
							className="font-medium text-muted-foreground text-xs"
						>
							Tháng
						</label>
						<Select
							id="changelog-month-select"
							aria-label="Lọc theo tháng"
							value={activeMonth}
							onChange={(e) => {
								const nextMonth = e.target.value;
								commitSearch({
									q: query.trim() || undefined,
									type: activeType === "all" ? undefined : activeType,
									month: nextMonth || undefined,
								});
							}}
						>
							<option value="">Tất cả các tháng</option>
							{monthSelectOptions.map((month) => (
								<option key={month} value={month}>
									{formatChangelogMonth(month)}
								</option>
							))}
						</Select>
					</div>
				</div>
			</Card>

			<p
				aria-live="polite"
				className="mb-4 text-muted-foreground text-xs tabular-nums"
			>
				{filteredEntries.length === 0
					? "0 kết quả phù hợp với bộ lọc."
					: `Hiển thị ${shownItemCount} / ${filteredItemCount} thay đổi trong ${filteredEntries.length} ngày`}
			</p>

			{filteredEntries.length === 0 ? (
				<Card className="p-8 text-center">
					<p className="text-muted-foreground text-sm">
						Không có thay đổi nào phù hợp với bộ lọc.
					</p>
					{hasActiveFilter && (
						<Button
							variant="secondary"
							size="sm"
							className="mt-4"
							onClick={handleClearFilters}
						>
							Xóa bộ lọc
						</Button>
					)}
				</Card>
			) : (
				<div className="space-y-4">
					{visibleEntries.map((entry) => (
						<article
							key={entry.date}
							className="min-w-0 rounded-xl border bg-card p-4 text-card-foreground shadow-sm sm:p-6"
						>
							<header className="mb-4 flex flex-wrap items-center justify-between gap-2 border-border border-b pb-3">
								<div className="flex flex-wrap items-center gap-2">
									<h2 className="font-semibold text-lg tabular-nums tracking-tight">
										<time dateTime={entry.date}>
											{formatChangelogDate(entry.date)}
										</time>
									</h2>
									{entry.date === latestDate && (
										<Badge variant="secondary">Mới nhất</Badge>
									)}
								</div>
								<span className="text-muted-foreground text-xs tabular-nums">
									{entry.itemCount} thay đổi
								</span>
							</header>

							<div className="space-y-5">
								{entry.sections.map((section) => (
									<section
										key={`${entry.date}-${section.category}`}
										className="min-w-0 space-y-2.5"
									>
										<Badge
											variant={
												section.category === "removed" ? "muted" : "outline"
											}
											className="text-foreground"
										>
											<span
												aria-hidden="true"
												className={cn(
													"size-1.5 rounded-full",
													CATEGORY_DOT_CLASS[section.category],
												)}
											/>
											{section.label}
										</Badge>

										<ul className="space-y-2.5 pl-4 text-foreground/90 text-sm leading-relaxed">
											{section.items.map((item) => (
												<li
													key={item.id}
													className="min-w-0 list-disc break-words"
												>
													<ChangelogRichText text={item.text} />
													{item.subItems.length > 0 && (
														<ul className="mt-2 space-y-1.5 border-border border-l-2 pl-4 text-muted-foreground text-sm">
															{item.subItems.map((sub, subIdx) => (
																<li
																	key={`${item.id}-sub-${subIdx}`}
																	className="min-w-0 break-words"
																>
																	<ChangelogRichText text={sub} />
																</li>
															))}
														</ul>
													)}
												</li>
											))}
										</ul>
									</section>
								))}
							</div>
						</article>
					))}

					{remainingDays > 0 && (
						<div className="flex justify-center pt-2">
							<Button
								variant="secondary"
								onClick={() => setVisibleDays((v) => v + DAYS_PER_BATCH)}
							>
								{`Xem thêm (${remainingDays} ngày còn lại)`}
							</Button>
						</div>
					)}
				</div>
			)}
		</div>
	);
}
