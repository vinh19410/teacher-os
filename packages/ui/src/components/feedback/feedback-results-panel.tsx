import type {
	AdminFeedbackFormDetail,
	AdminFeedbackResponseListItem,
	AdminFeedbackSummaryQuestion,
	AdminFeedbackSummaryTextareaEntry,
	AdminFeedbackTargetOrgItem,
	FeedbackDispatchSource,
} from "@teacher-os/api/feedback-contracts";
import {
	useAdminFeedbackResponses,
	useAdminFeedbackSummary,
	useAdminFeedbackTargetClasses,
} from "@teacher-os/ui/components/feedback/feedback-api";
import {
	formatFeedbackDateTime,
	formatViDecimal,
	formatViPercentage,
	QUESTION_TYPE_LABELS,
	useIsDesktop,
} from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card, StatCard } from "@teacher-os/ui/components/web-kit/card";
import { ChipFilter } from "@teacher-os/ui/components/web-kit/chip-filter";
import { Input, Select } from "@teacher-os/ui/components/web-kit/field";
import { cn } from "@teacher-os/ui/lib/utils";
import { ChevronDown, ChevronUp, Search, Star, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

export interface FeedbackResultsFiltersState {
	orgId?: string;
	classId?: string;
	source?: "all" | FeedbackDispatchSource;
	batchId?: string;
	q?: string;
	from?: string;
	to?: string;
	page?: number;
}

export interface FeedbackResultsPanelProps {
	form: Pick<AdminFeedbackFormDetail, "id" | "questions">;
	orgs: AdminFeedbackTargetOrgItem[];
	filters: FeedbackResultsFiltersState;
	onUpdateFilters: (patch: Partial<FeedbackResultsFiltersState>) => void;
}

const SOURCE_CHIPS = [
	{ id: "all", label: "Tất cả" },
	{ id: "auto", label: "Tự động" },
	{ id: "manual", label: "Thủ công" },
] as const;

function TextareaEntryCard({
	entry,
	multiOrg,
}: {
	entry: AdminFeedbackSummaryTextareaEntry;
	multiOrg: boolean;
}) {
	const [expanded, setExpanded] = useState(false);
	const isLong = entry.text.length > 180 || entry.text.split("\n").length > 3;

	return (
		<div className="space-y-2 rounded-lg border bg-muted/25 p-3">
			<p
				className={cn(
					"whitespace-pre-wrap break-words text-foreground text-sm leading-relaxed",
					!expanded && isLong && "line-clamp-3",
				)}
			>
				{entry.text}
			</p>
			<div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground text-xs">
				<span>
					{entry.studentName}
					{entry.className ? ` · ${entry.className}` : ""}
					{multiOrg ? ` · ${entry.orgName}` : ""} ·{" "}
					{formatFeedbackDateTime(entry.submittedAt)}
				</span>
				{isLong && (
					<button
						type="button"
						aria-expanded={expanded}
						onClick={() => setExpanded((v) => !v)}
						className="font-medium text-primary hover:underline focus-visible:shadow-[var(--focus-ring)]"
					>
						{expanded ? "Thu gọn" : "Xem đầy đủ"}
					</button>
				)}
			</div>
		</div>
	);
}

function QuestionBreakdownCard({
	question,
	index,
	multiOrg,
}: {
	question: AdminFeedbackSummaryQuestion;
	index: number;
	multiOrg: boolean;
}) {
	const [showAllTextarea, setShowAllTextarea] = useState(false);
	const typeLabel = QUESTION_TYPE_LABELS[question.type];

	return (
		<Card
			data-testid={`feedback-analytics-question-${question.questionId}`}
			className="flex flex-col gap-4 p-5"
		>
			<div className="flex flex-wrap items-start justify-between gap-2 border-b pb-3">
				<div className="min-w-0 flex-1 space-y-1">
					<div className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
						<span className="rounded bg-muted px-2 py-0.5 font-mono text-foreground">
							Câu {index + 1}
						</span>
						<span>{typeLabel}</span>
						{question.isArchivedQuestion && (
							<span className="rounded-full border border-border bg-muted px-2 py-0.5 text-muted-foreground">
								(Câu hỏi cũ)
							</span>
						)}
					</div>
					<h3 className="font-medium text-base text-foreground">
						{question.label}
					</h3>
				</div>
				<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
					{question.answeredCount} lượt trả lời
				</span>
			</div>

			{question.answeredCount === 0 ? (
				<p className="text-muted-foreground text-sm">
					Chưa có phản hồi nào cho câu hỏi này theo bộ lọc hiện tại.
				</p>
			) : question.type === "rating" ? (
				<div className="grid grid-cols-1 gap-5 sm:grid-cols-[180px_minmax(0,1fr)] sm:items-center">
					<div className="space-y-1.5">
						<div className="flex items-baseline gap-1">
							<span className="font-semibold text-3xl text-foreground tabular-nums">
								{formatViDecimal(question.averageRating)}
							</span>
							<span className="text-muted-foreground text-sm">/ 5</span>
						</div>
						<div
							aria-hidden="true"
							className="flex items-center gap-1 text-warn"
						>
							{[1, 2, 3, 4, 5].map((star) => (
								<Star
									key={star}
									className={cn(
										"size-4",
										(question.averageRating ?? 0) >= star - 0.3
											? "fill-warn text-warn"
											: "text-muted-foreground",
									)}
								/>
							))}
						</div>
						<span className="sr-only">
							Điểm trung bình {formatViDecimal(question.averageRating)} trên 5
						</span>
						<p className="text-muted-foreground text-xs tabular-nums">
							{question.answeredCount} lượt đánh giá
						</p>
					</div>

					<div className="space-y-2">
						{[...question.distribution]
							.sort((a, b) => b.rating - a.rating)
							.map((row) => (
								<div
									key={row.rating}
									className="flex items-center gap-2.5 text-xs"
								>
									<span className="w-10 shrink-0 font-medium text-foreground tabular-nums">
										{row.rating} ★
									</span>
									<div
										role="progressbar"
										aria-valuenow={Math.round(row.percentage)}
										aria-valuemin={0}
										aria-valuemax={100}
										aria-label={`${row.rating} sao: ${row.count} lượt, ${formatViPercentage(row.percentage)}`}
										className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted"
									>
										<div
											className="h-full rounded-full bg-primary"
											style={{ width: `${row.percentage}%` }}
										/>
									</div>
									<span className="w-20 shrink-0 text-right text-muted-foreground tabular-nums">
										{row.count} ({formatViPercentage(row.percentage)})
									</span>
								</div>
							))}
					</div>
				</div>
			) : question.type === "single_choice" ||
				question.type === "multiple_choice" ? (
				<div className="space-y-3">
					{(() => {
						const maxCount = Math.max(
							0,
							...question.options.map((o) => o.count),
						);
						return question.options.map((opt) => {
							const isTop = maxCount > 0 && opt.count === maxCount;
							return (
								<div key={opt.id} className="space-y-1">
									<div className="flex items-baseline justify-between gap-3 text-sm">
										<span className="break-words text-foreground">
											{opt.label}
											{opt.isArchivedOption && (
												<span className="ml-1.5 text-muted-foreground text-xs">
													(Lựa chọn cũ)
												</span>
											)}
										</span>
										<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
											{opt.count} lượt · {formatViPercentage(opt.percentage)}
										</span>
									</div>
									<div
										role="progressbar"
										aria-valuenow={Math.round(opt.percentage)}
										aria-valuemin={0}
										aria-valuemax={100}
										aria-label={`${opt.label}: ${opt.count} lượt, ${formatViPercentage(opt.percentage)}`}
										className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
									>
										<div
											className={cn(
												"h-full rounded-full",
												isTop ? "bg-primary" : "bg-foreground/45",
											)}
											style={{ width: `${opt.percentage}%` }}
										/>
									</div>
								</div>
							);
						});
					})()}
					{question.type === "multiple_choice" && (
						<p className="text-muted-foreground text-xs">
							Học viên có thể chọn nhiều phương án; tỷ lệ % tính trên tổng số
							học viên đã trả lời câu này.
						</p>
					)}
				</div>
			) : question.type === "textarea" ? (
				<div className="space-y-2.5">
					{(showAllTextarea
						? question.entries
						: question.entries.slice(0, 5)
					).map((entry) => (
						<TextareaEntryCard
							key={`${entry.responseId}-${entry.submittedAt}`}
							entry={entry}
							multiOrg={multiOrg}
						/>
					))}
					{question.entries.length > 5 && !showAllTextarea && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => setShowAllTextarea(true)}
						>
							Xem tất cả {question.entries.length} ý kiến tự luận
						</Button>
					)}
				</div>
			) : null}
		</Card>
	);
}

function ResponseDetailPanel({
	item,
}: {
	item: AdminFeedbackResponseListItem;
}) {
	const answersByQuestionId = new Map(
		item.answers.map((a) => [a.questionId, a] as const),
	);

	return (
		<div
			id={`response-detail-${item.id}`}
			data-testid={`feedback-response-detail-${item.id}`}
			className="space-y-3 rounded-lg border bg-background p-4 text-sm"
		>
			{item.formSnapshot.questions.map((q, idx) => {
				const ans = answersByQuestionId.get(q.id);
				return (
					<div key={q.id} className="space-y-1">
						<div className="font-medium text-foreground">
							Câu {idx + 1}: {q.label}
						</div>
						{!ans ? (
							<p className="text-muted-foreground italic">Không trả lời</p>
						) : ans.type === "single_choice" && q.type === "single_choice" ? (
							<p className="text-foreground">
								{q.options.find((o) => o.id === ans.optionId)?.label ??
									ans.optionId}
							</p>
						) : ans.type === "multiple_choice" &&
							q.type === "multiple_choice" ? (
							<div className="flex flex-wrap gap-1.5">
								{ans.optionIds.map((optId) => (
									<span
										key={optId}
										className="rounded-md border bg-muted px-2 py-0.5 text-foreground text-xs"
									>
										{q.options.find((o) => o.id === optId)?.label ?? optId}
									</span>
								))}
							</div>
						) : ans.type === "rating" ? (
							<p className="font-medium text-foreground tabular-nums">
								{ans.rating}/5 sao
							</p>
						) : ans.type === "textarea" ? (
							<div className="whitespace-pre-wrap break-words rounded-md border bg-card p-3 text-foreground text-sm leading-relaxed">
								{ans.text}
							</div>
						) : null}
					</div>
				);
			})}
		</div>
	);
}

function computeResponseAvgRating(
	item: AdminFeedbackResponseListItem,
): number | null {
	const ratings = item.answers
		.filter(
			(a): a is Extract<typeof a, { type: "rating" }> => a.type === "rating",
		)
		.map((a) => a.rating);
	if (ratings.length === 0) return null;
	const sum = ratings.reduce((acc, r) => acc + r, 0);
	return Math.round((sum / ratings.length) * 10) / 10;
}

export function FeedbackResultsPanel({
	form,
	orgs,
	filters,
	onUpdateFilters,
}: FeedbackResultsPanelProps) {
	const isDesktop = useIsDesktop();
	const multiOrg = orgs.length > 1;
	const pageSize = 20;
	const currentPage = filters.page ?? 1;

	const [searchInput, setSearchInput] = useState(filters.q ?? "");
	const lastEmittedQ = useRef(filters.q ?? "");
	const [expandedResponseIds, setExpandedResponseIds] = useState<Set<string>>(
		() => new Set(),
	);

	useEffect(() => {
		const next = filters.q ?? "";
		if (next !== lastEmittedQ.current) {
			lastEmittedQ.current = next;
			setSearchInput(next);
		}
	}, [filters.q]);

	const onUpdateRef = useRef(onUpdateFilters);
	onUpdateRef.current = onUpdateFilters;

	useEffect(() => {
		const trimmed = searchInput.trim();
		if (trimmed === lastEmittedQ.current) return;
		const timer = setTimeout(() => {
			lastEmittedQ.current = trimmed;
			onUpdateRef.current({ q: trimmed || undefined, page: undefined });
		}, 300);
		return () => clearTimeout(timer);
	}, [searchInput]);

	const classesQuery = useAdminFeedbackTargetClasses(
		{
			orgId: filters.orgId,
			status: "all",
			page: 1,
			pageSize: 100,
		},
		true,
	);

	const summaryQuery = useAdminFeedbackSummary(form.id, filters);
	const responsesQuery = useAdminFeedbackResponses(form.id, {
		...filters,
		page: currentPage,
		pageSize,
	});

	const summary = summaryQuery.data;
	const responses = responsesQuery.data?.items ?? [];
	const totalResponses = responsesQuery.data?.total ?? 0;
	const totalPages = Math.max(1, Math.ceil(totalResponses / pageSize));
	const isUpdating =
		(summaryQuery.isFetching && summaryQuery.isPlaceholderData) ||
		(responsesQuery.isFetching && responsesQuery.isPlaceholderData);

	const hasRatingQuestion = useMemo(() => {
		if (summary?.questions.some((q) => q.type === "rating")) return true;
		return form.questions.some((q) => q.type === "rating");
	}, [summary?.questions, form.questions]);

	const hasActiveFilters = Boolean(
		filters.orgId ||
			filters.classId ||
			(filters.source && filters.source !== "all") ||
			filters.batchId ||
			filters.q ||
			filters.from ||
			filters.to,
	);

	const toggleResponseDetail = (id: string) => {
		setExpandedResponseIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const selectedSourceLabel =
		SOURCE_CHIPS.find((c) => c.id === (filters.source ?? "all"))?.label ??
		"Tất cả";

	return (
		<section
			aria-label="Kết quả và phân tích phản hồi"
			data-testid="feedback-results-panel"
			className="flex flex-col gap-6"
		>
			<div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
				<div data-testid="feedback-kpi-sent">
					<StatCard
						num={String(summary?.totalDispatches ?? 0)}
						label="Tổng đã gửi"
						sub={`Đã thu hồi: ${summary?.cancelledCount ?? 0}`}
					/>
				</div>
				<div data-testid="feedback-kpi-responded">
					<StatCard
						num={String(summary?.submittedCount ?? 0)}
						label="Đã phản hồi"
						sub={
							(summary?.dismissedCount ?? 0) > 0
								? `${summary?.dismissedCount} đã bỏ qua`
								: "Chưa có lượt bỏ qua"
						}
					/>
				</div>
				<div data-testid="feedback-kpi-rate">
					<StatCard
						num={formatViPercentage(summary?.responseRate ?? 0)}
						label="Tỷ lệ hoàn thành"
						sub={`${summary?.submittedCount ?? 0}/${summary?.totalDispatches ?? 0} lượt`}
					/>
				</div>
				<div data-testid="feedback-kpi-pending">
					<StatCard
						num={String(summary?.pendingCount ?? 0)}
						label="Chờ phản hồi"
						sub="Hiện ở lần đăng nhập kế tiếp"
					/>
				</div>
			</div>

			<div className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm">
				<div className="flex flex-wrap items-center gap-3">
					{multiOrg && (
						<Select
							aria-label="Lọc kết quả theo tổ chức"
							data-testid="feedback-results-org-filter"
							value={filters.orgId ?? ""}
							onChange={(event) =>
								onUpdateFilters({
									orgId: event.target.value || undefined,
									classId: undefined,
									page: undefined,
								})
							}
							className="w-auto min-w-44"
						>
							<option value="">Tất cả tổ chức</option>
							{orgs.map((org) => (
								<option key={org.id} value={org.id}>
									{org.name}
								</option>
							))}
						</Select>
					)}

					<Select
						aria-label="Lọc kết quả theo lớp học"
						data-testid="feedback-results-class-filter"
						value={filters.classId ?? ""}
						onChange={(event) =>
							onUpdateFilters({
								classId: event.target.value || undefined,
								page: undefined,
							})
						}
						className="w-auto min-w-48"
					>
						<option value="">Tất cả lớp học</option>
						{(classesQuery.data?.items ?? []).map((cls) => (
							<option key={cls.id} value={cls.id}>
								{multiOrg ? `${cls.name} · ${cls.orgName}` : cls.name}
							</option>
						))}
					</Select>

					<div data-testid="feedback-results-trigger-filter">
						<ChipFilter
							options={SOURCE_CHIPS.map((c) => c.label)}
							value={selectedSourceLabel}
							onChange={(label) => {
								const found = SOURCE_CHIPS.find((c) => c.label === label);
								if (found) {
									onUpdateFilters({
										source: found.id === "all" ? undefined : found.id,
										page: undefined,
									});
								}
							}}
							ariaLabel="Lọc theo cách gửi"
						/>
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-3">
					<div className="relative min-w-52 flex-1">
						<Search
							aria-hidden="true"
							className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
						/>
						<Input
							type="search"
							aria-label="Tìm học viên theo tên hoặc email"
							data-testid="feedback-results-search"
							value={searchInput}
							placeholder="Tìm học viên theo tên hoặc email…"
							onChange={(event) => setSearchInput(event.target.value)}
							className="pl-8"
						/>
					</div>

					<div className="flex flex-wrap items-center gap-2">
						<div className="flex items-center gap-1.5 text-muted-foreground text-xs">
							<label htmlFor="feedback-results-from">Từ</label>
							<Input
								id="feedback-results-from"
								type="date"
								aria-label="Từ ngày"
								value={filters.from ?? ""}
								onChange={(event) =>
									onUpdateFilters({
										from: event.target.value || undefined,
										page: undefined,
									})
								}
								className="w-auto"
							/>
						</div>
						<div className="flex items-center gap-1.5 text-muted-foreground text-xs">
							<label htmlFor="feedback-results-to">Đến</label>
							<Input
								id="feedback-results-to"
								type="date"
								aria-label="Đến ngày"
								value={filters.to ?? ""}
								onChange={(event) =>
									onUpdateFilters({
										to: event.target.value || undefined,
										page: undefined,
									})
								}
								className="w-auto"
							/>
						</div>
					</div>

					{filters.batchId && (
						<span className="inline-flex items-center gap-1 rounded-full border bg-muted px-2.5 py-1 text-foreground text-xs">
							Đợt gửi: {filters.batchId.slice(0, 8)}
							<button
								type="button"
								aria-label="Bỏ lọc đợt gửi"
								onClick={() =>
									onUpdateFilters({ batchId: undefined, page: undefined })
								}
								className="rounded-full p-0.5 hover:bg-accent"
							>
								<X aria-hidden="true" className="size-3" />
							</button>
						</span>
					)}

					{hasActiveFilters && (
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => {
								lastEmittedQ.current = "";
								setSearchInput("");
								onUpdateFilters({
									orgId: undefined,
									classId: undefined,
									source: undefined,
									batchId: undefined,
									q: undefined,
									from: undefined,
									to: undefined,
									page: undefined,
								});
							}}
						>
							Xóa bộ lọc
						</Button>
					)}
				</div>
			</div>

			<p className="sr-only" aria-live="polite">
				{summaryQuery.isLoading
					? "Đang tải thống kê phản hồi."
					: `Có ${totalResponses} phản hồi chi tiết khớp bộ lọc.`}
			</p>

			<div
				className={cn(
					"flex flex-col gap-6 transition-opacity duration-150",
					isUpdating && "opacity-70",
				)}
			>
				<div className="space-y-4">
					<h2 className="font-semibold text-base text-foreground">
						Phân tích theo câu hỏi
					</h2>
					{summaryQuery.isLoading ? (
						<Card className="p-6 text-muted-foreground text-sm">
							Đang tổng hợp thống kê…
						</Card>
					) : !summary || summary.questions.length === 0 ? (
						<Card className="p-6 text-muted-foreground text-sm">
							Chưa có câu hỏi hoặc dữ liệu phản hồi nào.
						</Card>
					) : (
						<div className="flex flex-col gap-4">
							{summary.questions.map((q, idx) => (
								<QuestionBreakdownCard
									key={q.questionId}
									question={q}
									index={idx}
									multiOrg={multiOrg}
								/>
							))}
						</div>
					)}
				</div>

				<div className="space-y-4">
					<h2 className="font-semibold text-base text-foreground">
						Phản hồi chi tiết ({totalResponses})
					</h2>

					{responsesQuery.isLoading ? (
						<Card className="p-6 text-muted-foreground text-sm">
							Đang tải danh sách phản hồi…
						</Card>
					) : responses.length === 0 ? (
						<Card className="p-8 text-center text-muted-foreground text-sm">
							Chưa có phản hồi nào khớp bộ lọc hiện tại.
						</Card>
					) : isDesktop ? (
						<div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
							<table className="w-full border-collapse text-sm">
								<thead>
									<tr className="border-b bg-muted/40 text-left text-muted-foreground text-xs">
										<th scope="col" className="px-4 py-3 font-medium">
											Học viên
										</th>
										<th scope="col" className="px-4 py-3 font-medium">
											Lớp học
										</th>
										<th scope="col" className="px-4 py-3 font-medium">
											Nguồn
										</th>
										{hasRatingQuestion && (
											<th scope="col" className="px-4 py-3 font-medium">
												Điểm TB
											</th>
										)}
										<th scope="col" className="px-4 py-3 font-medium">
											Thời điểm nộp
										</th>
										<th
											scope="col"
											className="px-4 py-3 text-right font-medium"
										>
											Chi tiết
										</th>
									</tr>
								</thead>
								<tbody className="divide-y">
									{responses.map((item) => {
										const expanded = expandedResponseIds.has(item.id);
										const avgRating = computeResponseAvgRating(item);
										return (
											<ResponseTableRow
												key={item.id}
												item={item}
												expanded={expanded}
												avgRating={avgRating}
												hasRatingQuestion={hasRatingQuestion}
												multiOrg={multiOrg}
												onToggle={() => toggleResponseDetail(item.id)}
											/>
										);
									})}
								</tbody>
							</table>
						</div>
					) : (
						<div className="flex flex-col gap-3">
							{responses.map((item) => {
								const expanded = expandedResponseIds.has(item.id);
								const avgRating = computeResponseAvgRating(item);
								return (
									<Card
										key={item.id}
										data-testid={`feedback-response-row-${item.id}`}
										className="flex flex-col gap-3 p-4"
									>
										<div className="flex items-start justify-between gap-2">
											<div className="min-w-0">
												<div className="font-medium text-foreground text-sm">
													{item.studentName}
												</div>
												<div className="font-mono text-muted-foreground text-xs">
													{item.studentEmail}
													{multiOrg ? ` · ${item.orgName}` : ""}
												</div>
											</div>
											<span className="shrink-0 rounded-full border bg-muted px-2 py-0.5 text-foreground text-xs">
												{item.source === "auto" ? "Tự động" : "Thủ công"}
											</span>
										</div>
										<div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground text-xs">
											<span>{item.className ?? "Gửi trực tiếp (Cá nhân)"}</span>
											<span className="tabular-nums">
												{avgRating !== null
													? `${formatViDecimal(avgRating)} ★ · `
													: ""}
												{formatFeedbackDateTime(item.submittedAt)}
											</span>
										</div>
										<Button
											type="button"
											variant="outline"
											size="sm"
											aria-expanded={expanded}
											aria-controls={`response-detail-${item.id}`}
											data-testid={`feedback-response-toggle-${item.id}`}
											onClick={() => toggleResponseDetail(item.id)}
											className="min-h-11 w-full"
										>
											{expanded ? "Thu gọn" : "Xem chi tiết"}
										</Button>
										{expanded && <ResponseDetailPanel item={item} />}
									</Card>
								);
							})}
						</div>
					)}

					{totalPages > 1 && (
						<div className="flex items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-sm">
							<span className="text-muted-foreground tabular-nums">
								Trang {currentPage} / {totalPages} ({totalResponses} phản hồi)
							</span>
							<div className="flex items-center gap-2">
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={currentPage <= 1}
									onClick={() =>
										onUpdateFilters({ page: Math.max(1, currentPage - 1) })
									}
								>
									Trang trước
								</Button>
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={currentPage >= totalPages}
									onClick={() =>
										onUpdateFilters({
											page: Math.min(totalPages, currentPage + 1),
										})
									}
								>
									Trang sau
								</Button>
							</div>
						</div>
					)}
				</div>
			</div>
		</section>
	);
}

function ResponseTableRow({
	item,
	expanded,
	avgRating,
	hasRatingQuestion,
	multiOrg,
	onToggle,
}: {
	item: AdminFeedbackResponseListItem;
	expanded: boolean;
	avgRating: number | null;
	hasRatingQuestion: boolean;
	multiOrg: boolean;
	onToggle: () => void;
}) {
	return (
		<>
			<tr
				data-testid={`feedback-response-row-${item.id}`}
				className="hover:bg-muted/20"
			>
				<td className="px-4 py-3">
					<div className="font-medium text-foreground">{item.studentName}</div>
					<div className="font-mono text-muted-foreground text-xs">
						{item.studentEmail}
						{multiOrg ? ` · ${item.orgName}` : ""}
					</div>
				</td>
				<td className="px-4 py-3 text-foreground text-sm">
					{item.className ?? (
						<span className="text-muted-foreground">
							Gửi trực tiếp (Cá nhân)
						</span>
					)}
				</td>
				<td className="whitespace-nowrap px-4 py-3">
					<span className="inline-flex rounded-full border border-border bg-muted px-2.5 py-0.5 font-medium text-foreground text-xs">
						{item.source === "auto" ? "Tự động" : "Thủ công"}
					</span>
				</td>
				{hasRatingQuestion && (
					<td className="whitespace-nowrap px-4 py-3 font-medium text-foreground tabular-nums">
						{avgRating !== null ? `${formatViDecimal(avgRating)} ★` : "—"}
					</td>
				)}
				<td className="whitespace-nowrap px-4 py-3 text-muted-foreground text-xs tabular-nums">
					{formatFeedbackDateTime(item.submittedAt)}
				</td>
				<td className="whitespace-nowrap px-4 py-3 text-right">
					<Button
						type="button"
						variant="outline"
						size="sm"
						aria-expanded={expanded}
						aria-controls={`response-detail-${item.id}`}
						data-testid={`feedback-response-toggle-${item.id}`}
						onClick={onToggle}
					>
						{expanded ? (
							<>
								<ChevronUp aria-hidden="true" className="size-3.5" />
								Thu gọn
							</>
						) : (
							<>
								<ChevronDown aria-hidden="true" className="size-3.5" />
								Xem chi tiết
							</>
						)}
					</Button>
				</td>
			</tr>
			{expanded && (
				<tr className="bg-muted/20">
					<td colSpan={hasRatingQuestion ? 6 : 5} className="px-4 py-3">
						<ResponseDetailPanel item={item} />
					</td>
				</tr>
			)}
		</>
	);
}
