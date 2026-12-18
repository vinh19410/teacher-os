import {
	createFileRoute,
	Link,
	useNavigate,
	useSearch,
} from "@tanstack/react-router";
import {
	type AdminFeedbackFormListItem,
	FEEDBACK_FORM_STATUSES,
	type FeedbackFormStatus,
} from "@teacher-os/api/feedback-contracts";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@teacher-os/ui/components/dropdown-menu";
import {
	Button,
	buttonVariants,
} from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import { ChipFilter } from "@teacher-os/ui/components/web-kit/chip-filter";
import { Input, Select } from "@teacher-os/ui/components/web-kit/field";
import {
	Archive,
	CheckCircle2,
	Copy,
	Filter,
	MessageSquareText,
	MoreVertical,
	Pencil,
	Plus,
	RotateCcw,
	Search,
	Send,
	Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
	ConfirmActionDialog,
	FeedbackStatusBadge,
	feedbackErrorMessage,
	formatFeedbackDateTime,
	formatViPercentage,
	useIsDesktop,
} from "@/components/feedback/feedback-ui-utils";
import { ManualTriggerModal } from "@/components/feedback/manual-trigger-modal";
import {
	useAdminFeedbackActiveForms,
	useAdminFeedbackFormCounts,
	useAdminFeedbackForms,
	useAdminFeedbackTargetOrgs,
	useDeleteAdminFeedbackFormMutation,
	useDuplicateAdminFeedbackFormMutation,
	usePatchAdminFeedbackFormStatusMutation,
} from "@/lib/repos/feedback";

export interface FeedbackListSearch {
	status?: FeedbackFormStatus;
	orgId?: string;
	q?: string;
	page?: number;
}

const STATUS_OPTIONS = [
	{ id: "all", label: "Tất cả" },
	{ id: "draft", label: "Nháp" },
	{ id: "active", label: "Đang hoạt động" },
	{ id: "archived", label: "Lưu trữ" },
] as const;

export function parseFeedbackListSearch(
	raw: Record<string, unknown>,
): FeedbackListSearch {
	const rawStatus =
		typeof raw.status === "string" ? raw.status.trim() : undefined;
	const status =
		rawStatus &&
		(FEEDBACK_FORM_STATUSES as readonly string[]).includes(rawStatus)
			? (rawStatus as FeedbackFormStatus)
			: undefined;
	const orgId =
		typeof raw.orgId === "string" && raw.orgId.trim()
			? raw.orgId.trim()
			: undefined;
	const q =
		typeof raw.q === "string" && raw.q.trim() ? raw.q.trim() : undefined;
	const rawPage =
		typeof raw.page === "number"
			? raw.page
			: typeof raw.page === "string"
				? Number.parseInt(raw.page, 10)
				: Number.NaN;
	const page = Number.isInteger(rawPage) && rawPage > 1 ? rawPage : undefined;
	return { status, orgId, q, page };
}

export const Route = createFileRoute("/_auth/feedback/")({
	validateSearch: parseFeedbackListSearch,
	component: AdminFeedbackListRoute,
});

type ConfirmIntent =
	| { kind: "activate"; form: AdminFeedbackFormListItem }
	| { kind: "archive"; form: AdminFeedbackFormListItem }
	| { kind: "delete"; form: AdminFeedbackFormListItem };

export function AdminFeedbackListRoute() {
	const navigate = useNavigate();
	const search = useSearch({ from: "/_auth/feedback/" });
	const isDesktop = useIsDesktop();
	const pageSize = 20;
	const currentPage = search.page ?? 1;

	const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
	const [queryInput, setQueryInput] = useState(search.q ?? "");
	const lastEmittedQ = useRef(search.q ?? "");

	const [manualModalForm, setManualModalForm] =
		useState<AdminFeedbackFormListItem | null>(null);
	const [manualModalOpen, setManualModalOpen] = useState(false);
	const [confirmIntent, setConfirmIntent] = useState<ConfirmIntent | null>(
		null,
	);
	const [dialogError, setDialogError] = useState<string | null>(null);

	const orgsQuery = useAdminFeedbackTargetOrgs();
	const orgs = orgsQuery.data?.items ?? [];
	const multiOrg = orgs.length > 1;

	const listQuery = useAdminFeedbackForms({
		status: search.status ?? "all",
		orgId: search.orgId,
		q: search.q,
		page: currentPage,
		pageSize,
	});
	const countsQuery = useAdminFeedbackFormCounts({
		orgId: search.orgId,
		q: search.q,
	});
	const activeFormsQuery = useAdminFeedbackActiveForms();

	const patchStatusMutation = usePatchAdminFeedbackFormStatusMutation();
	const duplicateMutation = useDuplicateAdminFeedbackFormMutation();
	const deleteMutation = useDeleteAdminFeedbackFormMutation();

	const updateSearch = (patch: Partial<FeedbackListSearch>) => {
		const next: FeedbackListSearch = {
			...search,
			...patch,
		};
		void navigate({
			to: "/feedback",
			search: {
				...(next.status ? { status: next.status } : {}),
				...(next.orgId ? { orgId: next.orgId } : {}),
				...(next.q ? { q: next.q } : {}),
				...(next.page && next.page > 1 ? { page: next.page } : {}),
			},
			replace: true,
		});
	};

	const updateSearchRef = useRef(updateSearch);
	updateSearchRef.current = updateSearch;

	useEffect(() => {
		const nextQ = search.q ?? "";
		if (nextQ !== lastEmittedQ.current) {
			lastEmittedQ.current = nextQ;
			setQueryInput(nextQ);
		}
	}, [search.q]);

	useEffect(() => {
		const trimmed = queryInput.trim();
		if (trimmed === lastEmittedQ.current) return;
		const timer = setTimeout(() => {
			lastEmittedQ.current = trimmed;
			updateSearchRef.current({ q: trimmed || undefined, page: undefined });
		}, 300);
		return () => clearTimeout(timer);
	}, [queryInput]);

	const items = listQuery.data?.items ?? [];
	const total = listQuery.data?.total ?? 0;
	const totalPages = Math.max(1, Math.ceil(total / pageSize));
	const activeFormsCount = activeFormsQuery.data?.items.length ?? 0;

	const activeFilterCount =
		(search.status ? 1 : 0) + (search.orgId ? 1 : 0) + (search.q ? 1 : 0);
	const hasFilters = activeFilterCount > 0;

	const statusCountsRecord = useMemo<Record<string, number> | undefined>(() => {
		if (!countsQuery.data) return undefined;
		return {
			"Tất cả": countsQuery.data.all,
			Nháp: countsQuery.data.draft,
			"Đang hoạt động": countsQuery.data.active,
			"Lưu trữ": countsQuery.data.archived,
		};
	}, [countsQuery.data]);

	const selectedStatusLabel =
		STATUS_OPTIONS.find((opt) => opt.id === (search.status ?? "all"))?.label ??
		"Tất cả";

	const handleClearFilters = () => {
		lastEmittedQ.current = "";
		setQueryInput("");
		void navigate({
			to: "/feedback",
			search: {},
			replace: true,
		});
	};

	const handleDuplicate = async (form: AdminFeedbackFormListItem) => {
		try {
			const res = await duplicateMutation.mutateAsync(form.id);
			toast.success(`Đã nhân bản thành “${res.form.title}”.`);
		} catch (err) {
			toast.error(feedbackErrorMessage(err, "Không thể nhân bản form."));
		}
	};

	const handleConfirmAction = async () => {
		if (!confirmIntent) return;
		setDialogError(null);
		try {
			if (confirmIntent.kind === "activate") {
				await patchStatusMutation.mutateAsync({
					formId: confirmIntent.form.id,
					status: "active",
				});
				toast.success("Đã kích hoạt form khảo sát.");
			} else if (confirmIntent.kind === "archive") {
				await patchStatusMutation.mutateAsync({
					formId: confirmIntent.form.id,
					status: "archived",
				});
				toast.success(
					"Đã lưu trữ form và ngừng các quy tắc / lượt chờ liên quan.",
				);
			} else {
				await deleteMutation.mutateAsync(confirmIntent.form.id);
				toast.success("Đã xóa bản nháp.");
			}
			setConfirmIntent(null);
		} catch (err) {
			setDialogError(
				feedbackErrorMessage(err, "Không thể thực hiện thao tác."),
			);
		}
	};

	const dialogBusy = patchStatusMutation.isPending || deleteMutation.isPending;

	const renderDropdownActions = (form: AdminFeedbackFormListItem) => (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label={`Thao tác khác cho ${form.title}`}
				data-testid={`feedback-form-more-${form.id}`}
				className={buttonVariants({
					variant: "ghost",
					size: "sm",
					className: "min-h-11 min-w-11 px-2 lg:min-h-8 lg:min-w-8",
				})}
			>
				<MoreVertical aria-hidden="true" className="size-4" />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-auto min-w-44">
				<DropdownMenuItem
					onClick={() =>
						void navigate({
							to: "/feedback/$formId",
							params: { formId: form.id },
							search: { tab: "builder" },
						})
					}
				>
					<Pencil aria-hidden="true" className="size-3.5" />
					{form.status === "archived" ? "Xem nội dung" : "Sửa nội dung"}
				</DropdownMenuItem>
				<DropdownMenuItem
					onClick={() =>
						void navigate({
							to: "/feedback/$formId",
							params: { formId: form.id },
							search: { tab: "rules" },
						})
					}
				>
					<MessageSquareText aria-hidden="true" className="size-3.5" />
					Quy tắc tự động
				</DropdownMenuItem>
				<DropdownMenuItem onClick={() => void handleDuplicate(form)}>
					<Copy aria-hidden="true" className="size-3.5" />
					Nhân bản
				</DropdownMenuItem>
				{form.status === "active" && (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							onClick={() => {
								setDialogError(null);
								setConfirmIntent({ kind: "archive", form });
							}}
						>
							<Archive aria-hidden="true" className="size-3.5" />
							Lưu trữ
						</DropdownMenuItem>
					</>
				)}
				{form.status === "draft" && (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							variant="destructive"
							onClick={() => {
								setDialogError(null);
								setConfirmIntent({ kind: "delete", form });
							}}
						>
							<Trash2 aria-hidden="true" className="size-3.5" />
							Xóa nháp
						</DropdownMenuItem>
					</>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);

	return (
		<section
			aria-label="Khảo sát học viên"
			data-testid="admin-feedback-list-page"
			className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6"
		>
			<div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
				<div className="min-w-0 flex-1">
					<h1 className="font-semibold text-2xl text-foreground tracking-tight md:text-3xl">
						Khảo sát học viên
					</h1>
					<p className="mt-1 text-muted-foreground text-sm">
						Soạn biểu mẫu khảo sát, thiết lập tự động theo buổi học và gửi popup
						đến học viên.
					</p>
				</div>

				<div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center lg:shrink-0">
					<div className="flex flex-col items-stretch sm:items-end">
						<Button
							type="button"
							variant="outline"
							disabled={activeFormsCount === 0}
							aria-describedby={
								activeFormsCount === 0 ? "no-active-form-hint" : undefined
							}
							data-testid="admin-feedback-open-trigger-btn"
							onClick={() => {
								setManualModalForm(null);
								setManualModalOpen(true);
							}}
							className="min-h-11 sm:min-h-9"
						>
							<Send aria-hidden="true" className="size-4" />
							Gửi khảo sát ngay
						</Button>
						{activeFormsCount === 0 && !activeFormsQuery.isLoading && (
							<span
								id="no-active-form-hint"
								className="mt-1 text-muted-foreground text-xs"
							>
								Cần ít nhất 1 form đang hoạt động để gửi khảo sát.
							</span>
						)}
					</div>
					<Link
						to="/feedback/new"
						data-testid="admin-feedback-create-btn"
						className={buttonVariants({
							variant: "default",
							className: "min-h-11 gap-2 sm:min-h-9",
						})}
					>
						<Plus aria-hidden="true" className="size-4" />
						Tạo form khảo sát
					</Link>
				</div>
			</div>

			<div className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm">
				<div className="flex flex-wrap items-center gap-2">
					<div className="relative min-w-52 flex-1">
						<Search
							aria-hidden="true"
							className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
						/>
						<Input
							type="search"
							aria-label="Tìm biểu mẫu khảo sát"
							data-testid="admin-feedback-search"
							maxLength={120}
							value={queryInput}
							placeholder="Tìm theo tiêu đề hoặc mô tả form…"
							onChange={(event) => setQueryInput(event.target.value)}
							className="pl-8"
						/>
					</div>

					{!isDesktop && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							aria-expanded={mobileFiltersOpen}
							onClick={() => setMobileFiltersOpen((v) => !v)}
							className="min-h-11 gap-1.5"
						>
							<Filter aria-hidden="true" className="size-4" />
							Bộ lọc
							{activeFilterCount > 0 && (
								<span
									aria-hidden="true"
									className="rounded-full bg-primary px-1.5 py-0.5 font-mono text-[10px] text-primary-foreground"
								>
									{activeFilterCount}
								</span>
							)}
						</Button>
					)}
				</div>

				{(isDesktop || mobileFiltersOpen) && (
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div className="flex flex-wrap items-center gap-3">
							<div data-testid="admin-feedback-status-filter">
								<ChipFilter
									options={STATUS_OPTIONS.map((opt) => opt.label)}
									value={selectedStatusLabel}
									onChange={(label) => {
										const opt = STATUS_OPTIONS.find((o) => o.label === label);
										if (opt) {
											updateSearch({
												status: opt.id === "all" ? undefined : opt.id,
												page: undefined,
											});
										}
									}}
									ariaLabel="Lọc theo trạng thái form"
									counts={statusCountsRecord}
								/>
							</div>

							{multiOrg && (
								<Select
									aria-label="Lọc theo tổ chức"
									value={search.orgId ?? ""}
									onChange={(event) =>
										updateSearch({
											orgId: event.target.value || undefined,
											page: undefined,
										})
									}
									className="w-auto min-w-44"
								>
									<option value="">Tất cả tổ chức</option>
									<option value="__global__">Toàn hệ thống</option>
									{orgs.map((org) => (
										<option key={org.id} value={org.id}>
											{org.name}
										</option>
									))}
								</Select>
							)}
						</div>

						{hasFilters && (
							<Button
								type="button"
								variant="ghost"
								size="sm"
								data-testid="admin-feedback-clear-filters"
								onClick={handleClearFilters}
							>
								Xóa bộ lọc
							</Button>
						)}
					</div>
				)}
			</div>

			<p
				className="sr-only"
				aria-live="polite"
				data-testid="admin-feedback-list-live"
			>
				{listQuery.isLoading
					? "Đang tải danh sách khảo sát học viên."
					: items.length === 0
						? "Không tìm thấy biểu mẫu phù hợp."
						: `Hiển thị ${items.length} trên tổng số ${total} biểu mẫu khảo sát.`}
			</p>

			{listQuery.isLoading ? (
				<div className="space-y-3" aria-hidden="true">
					{[1, 2, 3, 4].map((row) => (
						<div key={row} className="h-16 animate-pulse rounded-xl bg-muted" />
					))}
				</div>
			) : listQuery.isError ? (
				<Card className="flex flex-wrap items-center justify-between gap-3 border-destructive/40 bg-destructive-soft p-5 text-foreground text-sm">
					<span>
						{feedbackErrorMessage(
							listQuery.error,
							"Không tải được danh sách biểu mẫu khảo sát.",
						)}
					</span>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => void listQuery.refetch()}
					>
						Thử lại
					</Button>
				</Card>
			) : items.length === 0 ? (
				hasFilters ? (
					<Card className="flex flex-col items-center gap-3 p-8 text-center">
						<p className="font-semibold text-base text-foreground">
							Không tìm thấy biểu mẫu phù hợp
						</p>
						<p className="text-muted-foreground text-sm">
							Thử đổi từ khóa hoặc chọn lại trạng thái hiển thị.
						</p>
						<Button
							type="button"
							variant="outline"
							onClick={handleClearFilters}
						>
							Xóa bộ lọc
						</Button>
					</Card>
				) : (
					<Card className="flex flex-col items-center gap-3 p-8 text-center">
						<span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
							<MessageSquareText aria-hidden="true" className="size-5" />
						</span>
						<div className="max-w-md space-y-1">
							<p className="font-semibold text-base text-foreground">
								Chưa có form khảo sát học viên nào
							</p>
							<p className="text-muted-foreground text-sm">
								Tạo biểu mẫu khảo sát đầu tiên để thu thập đánh giá từ học viên
								sau các buổi học hoặc cuối khóa.
							</p>
						</div>
						<Link
							to="/feedback/new"
							className={buttonVariants({
								variant: "default",
								className: "gap-2",
							})}
						>
							<Plus aria-hidden="true" className="size-4" />
							Tạo form khảo sát
						</Link>
					</Card>
				)
			) : isDesktop ? (
				<div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
					<table className="w-full border-collapse text-sm">
						<thead>
							<tr className="border-b bg-muted/40 text-left text-muted-foreground text-xs">
								<th scope="col" className="px-4 py-3 font-medium">
									Tiêu đề &amp; cấu hình
								</th>
								<th scope="col" className="px-4 py-3 font-medium">
									Trạng thái
								</th>
								<th scope="col" className="px-4 py-3 font-medium">
									Câu hỏi
								</th>
								<th scope="col" className="px-4 py-3 font-medium">
									Quy tắc tự động
								</th>
								<th scope="col" className="px-4 py-3 font-medium">
									Phản hồi
								</th>
								<th scope="col" className="px-4 py-3 text-right font-medium">
									Thao tác
								</th>
							</tr>
						</thead>
						<tbody className="divide-y">
							{items.map((form) => (
								<tr
									key={form.id}
									data-testid={`feedback-form-row-${form.id}`}
									data-status={form.status}
									className="hover:bg-muted/20"
								>
									<td className="px-4 py-3">
										<Link
											to="/feedback/$formId"
											params={{ formId: form.id }}
											search={{ tab: "builder" }}
											className="font-medium text-foreground hover:underline focus-visible:shadow-[var(--focus-ring)]"
										>
											{form.title}
										</Link>
										{form.description && (
											<p className="mt-0.5 line-clamp-1 text-muted-foreground text-xs">
												{form.description}
											</p>
										)}
										<p className="mt-0.5 text-muted-foreground text-xs">
											{form.allowSkip ? "Cho phép bỏ qua" : "Không cho bỏ qua"}
											{multiOrg ? ` · ${form.orgName ?? "Toàn hệ thống"}` : ""}
											{" · "}
											{formatFeedbackDateTime(form.updatedAt)}
										</p>
									</td>
									<td className="whitespace-nowrap px-4 py-3">
										<FeedbackStatusBadge
											status={form.status}
											testId={`feedback-form-status-${form.id}`}
										/>
									</td>
									<td className="whitespace-nowrap px-4 py-3 text-foreground tabular-nums">
										{form.questionCount} câu
									</td>
									<td className="px-4 py-3 text-xs">
										{form.activeRuleCount > 0 ? (
											<span className="font-medium text-foreground tabular-nums">
												{form.activeRuleCount} quy tắc đang bật
											</span>
										) : (
											<span className="text-muted-foreground">
												Chỉ gửi thủ công
											</span>
										)}
									</td>
									<td className="whitespace-nowrap px-4 py-3">
										<Link
											to="/feedback/$formId"
											params={{ formId: form.id }}
											search={{ tab: "results" }}
											className="text-xs hover:underline focus-visible:shadow-[var(--focus-ring)]"
										>
											{form.totalDispatches > 0 ? (
												<span>
													<strong className="font-medium text-foreground tabular-nums">
														{form.submittedCount}/{form.totalDispatches}
													</strong>{" "}
													<span className="text-muted-foreground tabular-nums">
														({formatViPercentage(form.responseRate)})
													</span>
												</span>
											) : (
												<span className="text-muted-foreground">
													0 phản hồi
												</span>
											)}
										</Link>
									</td>
									<td className="whitespace-nowrap px-4 py-3 text-right">
										<div className="inline-flex items-center justify-end gap-1.5">
											{form.status === "draft" && (
												<>
													<Link
														to="/feedback/$formId"
														params={{ formId: form.id }}
														search={{ tab: "builder" }}
														data-testid={`feedback-form-edit-${form.id}`}
														className={buttonVariants({
															variant: "outline",
															size: "sm",
														})}
													>
														Sửa
													</Link>
													<Button
														type="button"
														variant="outline"
														size="sm"
														onClick={() => {
															setDialogError(null);
															setConfirmIntent({ kind: "activate", form });
														}}
													>
														<CheckCircle2
															aria-hidden="true"
															className="size-3.5"
														/>
														Kích hoạt
													</Button>
												</>
											)}
											{form.status === "active" && (
												<>
													<Button
														type="button"
														variant="outline"
														size="sm"
														data-testid={`feedback-form-trigger-${form.id}`}
														onClick={() => {
															setManualModalForm(form);
															setManualModalOpen(true);
														}}
													>
														Trigger ngay
													</Button>
													<Link
														to="/feedback/$formId"
														params={{ formId: form.id }}
														search={{ tab: "results" }}
														data-testid={`feedback-form-results-${form.id}`}
														className={buttonVariants({
															variant: "outline",
															size: "sm",
														})}
													>
														Xem phản hồi
													</Link>
												</>
											)}
											{form.status === "archived" && (
												<>
													<Link
														to="/feedback/$formId"
														params={{ formId: form.id }}
														search={{ tab: "results" }}
														data-testid={`feedback-form-results-${form.id}`}
														className={buttonVariants({
															variant: "outline",
															size: "sm",
														})}
													>
														Xem phản hồi
													</Link>
													<Button
														type="button"
														variant="outline"
														size="sm"
														onClick={() => {
															setDialogError(null);
															setConfirmIntent({ kind: "activate", form });
														}}
													>
														<RotateCcw
															aria-hidden="true"
															className="size-3.5"
														/>
														Kích hoạt lại
													</Button>
												</>
											)}
											{renderDropdownActions(form)}
										</div>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : (
				<div className="flex flex-col gap-3">
					{items.map((form) => (
						<Card
							key={form.id}
							data-testid={`feedback-form-row-${form.id}`}
							data-status={form.status}
							className="flex flex-col gap-3 p-4"
						>
							<div className="flex items-center justify-between gap-2">
								<div className="flex items-center gap-2">
									<FeedbackStatusBadge
										status={form.status}
										testId={`feedback-form-status-${form.id}`}
									/>
									<span className="text-muted-foreground text-xs tabular-nums">
										{form.questionCount} câu
									</span>
								</div>
								{renderDropdownActions(form)}
							</div>

							<div>
								<Link
									to="/feedback/$formId"
									params={{ formId: form.id }}
									search={{ tab: "builder" }}
									className="font-semibold text-base text-foreground hover:underline"
								>
									{form.title}
								</Link>
								{form.description && (
									<p className="mt-0.5 line-clamp-2 text-muted-foreground text-xs">
										{form.description}
									</p>
								)}
							</div>

							<div className="space-y-0.5 text-muted-foreground text-xs">
								{multiOrg && (
									<div>Tổ chức: {form.orgName ?? "Toàn hệ thống"}</div>
								)}
								<div>
									Tự động:{" "}
									{form.activeRuleCount > 0
										? `${form.activeRuleCount} quy tắc đang bật`
										: "Chỉ gửi thủ công"}
								</div>
								<div>
									Phản hồi:{" "}
									{form.totalDispatches > 0
										? `${form.submittedCount}/${form.totalDispatches} (${formatViPercentage(form.responseRate)})`
										: "0 phản hồi"}
								</div>
							</div>

							<div className="flex flex-wrap gap-2">
								{form.status === "draft" && (
									<>
										<Link
											to="/feedback/$formId"
											params={{ formId: form.id }}
											search={{ tab: "builder" }}
											data-testid={`feedback-form-edit-${form.id}`}
											className={buttonVariants({
												variant: "outline",
												size: "sm",
												className: "min-h-11 flex-1",
											})}
										>
											Sửa
										</Link>
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={() => {
												setDialogError(null);
												setConfirmIntent({ kind: "activate", form });
											}}
											className="min-h-11 flex-1"
										>
											Kích hoạt
										</Button>
									</>
								)}
								{form.status === "active" && (
									<>
										<Button
											type="button"
											variant="outline"
											size="sm"
											data-testid={`feedback-form-trigger-${form.id}`}
											onClick={() => {
												setManualModalForm(form);
												setManualModalOpen(true);
											}}
											className="min-h-11 flex-1"
										>
											Trigger ngay
										</Button>
										<Link
											to="/feedback/$formId"
											params={{ formId: form.id }}
											search={{ tab: "results" }}
											data-testid={`feedback-form-results-${form.id}`}
											className={buttonVariants({
												variant: "outline",
												size: "sm",
												className: "min-h-11 flex-1",
											})}
										>
											Xem phản hồi
										</Link>
									</>
								)}
								{form.status === "archived" && (
									<>
										<Link
											to="/feedback/$formId"
											params={{ formId: form.id }}
											search={{ tab: "results" }}
											data-testid={`feedback-form-results-${form.id}`}
											className={buttonVariants({
												variant: "outline",
												size: "sm",
												className: "min-h-11 flex-1",
											})}
										>
											Xem phản hồi
										</Link>
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={() => {
												setDialogError(null);
												setConfirmIntent({ kind: "activate", form });
											}}
											className="min-h-11 flex-1"
										>
											Kích hoạt lại
										</Button>
									</>
								)}
							</div>
						</Card>
					))}
				</div>
			)}

			{totalPages > 1 && (
				<div className="flex items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-sm">
					<span className="text-muted-foreground tabular-nums">
						Trang {currentPage} / {totalPages} ({total} biểu mẫu)
					</span>
					<div className="flex items-center gap-2">
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={currentPage <= 1}
							onClick={() =>
								updateSearch({
									page: currentPage - 1 > 1 ? currentPage - 1 : undefined,
								})
							}
						>
							Trang trước
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={currentPage >= totalPages}
							onClick={() => updateSearch({ page: currentPage + 1 })}
						>
							Trang sau
						</Button>
					</div>
				</div>
			)}

			<ManualTriggerModal
				open={manualModalOpen}
				preselectedForm={manualModalForm}
				allowFormSwitch={manualModalForm !== null}
				orgs={orgs}
				onClose={() => {
					setManualModalOpen(false);
					setManualModalForm(null);
				}}
			/>

			<ConfirmActionDialog
				open={confirmIntent?.kind === "activate"}
				title={
					confirmIntent?.kind === "activate" &&
					confirmIntent.form.questionCount < 1
						? "Chưa thể kích hoạt biểu mẫu"
						: confirmIntent?.kind === "activate" &&
								confirmIntent.form.status === "archived"
							? "Kích hoạt lại biểu mẫu?"
							: "Kích hoạt biểu mẫu khảo sát?"
				}
				description={
					confirmIntent?.kind === "activate" &&
					confirmIntent.form.questionCount < 1
						? `Biểu mẫu “${confirmIntent.form.title}” hiện có 0 câu hỏi. Bạn cần thêm ít nhất 1 câu hỏi hợp lệ trước khi kích hoạt.`
						: `Biểu mẫu “${confirmIntent?.form.title ?? ""}” sẽ chuyển sang trạng thái Đang hoạt động và có thể dùng cho quy tắc tự động lẫn gửi thủ công.`
				}
				confirmLabel={
					confirmIntent?.kind === "activate" &&
					confirmIntent.form.questionCount < 1
						? "Đi tới trình soạn thảo"
						: "Xác nhận kích hoạt"
				}
				cancelLabel={
					confirmIntent?.kind === "activate" &&
					confirmIntent.form.questionCount < 1
						? "Đóng"
						: "Hủy"
				}
				busy={dialogBusy}
				error={dialogError}
				onCancel={() => {
					setConfirmIntent(null);
					setDialogError(null);
				}}
				onConfirm={() => {
					if (
						confirmIntent?.kind === "activate" &&
						confirmIntent.form.questionCount < 1
					) {
						const id = confirmIntent.form.id;
						setConfirmIntent(null);
						void navigate({
							to: "/feedback/$formId",
							params: { formId: id },
							search: { tab: "builder" },
						});
						return;
					}
					void handleConfirmAction();
				}}
			/>

			<ConfirmActionDialog
				open={confirmIntent?.kind === "archive"}
				title="Lưu trữ biểu mẫu khảo sát?"
				description={`Biểu mẫu “${confirmIntent?.form.title ?? ""}” sẽ ngừng tự động kích hoạt và không thể chọn để gửi thủ công. Toàn bộ phản hồi và lịch sử đã thu thập vẫn được giữ nguyên.`}
				warning={
					confirmIntent?.kind === "archive"
						? `Ảnh hưởng tức thì: ${confirmIntent.form.activeRuleCount} quy tắc tự động đang bật sẽ bị tắt và ${confirmIntent.form.pendingDispatchCount} lượt chờ nộp sẽ bị hủy.`
						: undefined
				}
				confirmLabel="Xác nhận lưu trữ"
				cancelLabel="Giữ nguyên"
				busy={dialogBusy}
				error={dialogError}
				onCancel={() => {
					setConfirmIntent(null);
					setDialogError(null);
				}}
				onConfirm={() => void handleConfirmAction()}
			/>

			<ConfirmActionDialog
				open={confirmIntent?.kind === "delete"}
				title="Xóa bản nháp khảo sát?"
				description={`Bản nháp “${confirmIntent?.form.title ?? ""}” sẽ bị xóa vĩnh viễn và không thể hoàn tác.`}
				confirmLabel="Xóa bản nháp"
				confirmVariant="destructive"
				busy={dialogBusy}
				error={dialogError}
				onCancel={() => {
					setConfirmIntent(null);
					setDialogError(null);
				}}
				onConfirm={() => void handleConfirmAction()}
			/>
		</section>
	);
}
