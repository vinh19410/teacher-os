import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
	extractTemplateVariables,
	MESSAGE_TEMPLATE_CATEGORIES,
	MESSAGE_TEMPLATE_CATEGORY_LABELS,
	MESSAGE_TEMPLATE_SEARCH_MAX,
	MESSAGE_TEMPLATE_VARIABLE_MAP,
	type MessageTemplateCategory,
	type MessageTemplateCreateInput,
	type MessageTemplateDto,
	type MessageTemplateResetMode,
} from "@teacher-os/api/message-template-contracts";
import {
	CopyPlus,
	MessageSquareText,
	Pencil,
	Plus,
	RotateCcw,
	Send,
	Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { normalizeVi } from "@/components/command-search/search-index";
import { TemplateComposerModal } from "@/components/templates/template-composer-modal";
import { TemplateEditorModal } from "@/components/templates/template-editor-modal";
import { TemplateResetModal } from "@/components/templates/template-reset-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChipFilter } from "@/components/ui/chip-filter";
import { inputCls } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { PageHead } from "@/components/ui/page-head";
import { useIsClassScoped } from "@/lib/class-scope";
import {
	createMessageTemplate,
	deleteMessageTemplate,
	duplicateMessageTemplate,
	messageTemplateErrorMessage,
	messageTemplatesQueryKey,
	messageTemplatesQueryOptions,
	resetDefaultMessageTemplates,
	updateMessageTemplate,
} from "@/lib/repos/message-templates";
import { useTemplatePermissions } from "@/lib/use-template-permissions";

export type TemplateCategoryFilter = "all" | MessageTemplateCategory;

export function TemplatesWorkspace() {
	const search = useSearch({ from: "/_auth/templates/" });
	const navigate = useNavigate({ from: "/templates/" });
	const queryClient = useQueryClient();
	const { canAccessFinance, canWrite } = useTemplatePermissions();
	const isClassScoped = useIsClassScoped();

	const templatesQuery = useQuery(messageTemplatesQueryOptions());
	const allItems = useMemo(
		() =>
			(templatesQuery.data?.items ?? []).filter(
				(item) => canAccessFinance || item.category !== "tuition",
			),
		[templatesQuery.data?.items, canAccessFinance],
	);

	const activeCategory: TemplateCategoryFilter =
		search.category && (canAccessFinance || search.category !== "tuition")
			? search.category
			: "all";

	// Search input debounce 300ms synced to ?q=
	const [searchInput, setSearchInput] = useState(search.q ?? "");
	const latestSearchRef = useRef(search);
	latestSearchRef.current = search;

	useEffect(() => {
		setSearchInput(search.q ?? "");
	}, [search.q]);

	useEffect(() => {
		const trimmed = searchInput.trim();
		const currentUrlQ = (latestSearchRef.current.q ?? "").trim();
		if (trimmed === currentUrlQ) return;
		const timer = setTimeout(() => {
			void navigate({
				search: (prev) => ({
					...prev,
					q:
						trimmed.length > 0
							? searchInput.slice(0, MESSAGE_TEMPLATE_SEARCH_MAX)
							: undefined,
				}),
				replace: true,
				resetScroll: false,
			});
		}, 300);
		return () => clearTimeout(timer);
	}, [searchInput, navigate]);

	const visibleCategories = useMemo(
		() =>
			MESSAGE_TEMPLATE_CATEGORIES.filter(
				(cat) => canAccessFinance || cat !== "tuition",
			),
		[canAccessFinance],
	);

	const filterOptions = useMemo(
		() => [
			"Tất cả",
			...visibleCategories.map((cat) => MESSAGE_TEMPLATE_CATEGORY_LABELS[cat]),
		],
		[visibleCategories],
	);

	const countsByLabel = useMemo(() => {
		const byCategory: Record<MessageTemplateCategory, number> = {
			tuition: 0,
			feedback: 0,
			daily_lesson: 0,
		};
		for (const item of allItems) {
			byCategory[item.category] += 1;
		}
		const counts: Record<string, number> = {
			"Tất cả": allItems.length,
		};
		for (const cat of visibleCategories) {
			counts[MESSAGE_TEMPLATE_CATEGORY_LABELS[cat]] = byCategory[cat];
		}
		return counts;
	}, [allItems, visibleCategories]);

	const filteredItems = useMemo(() => {
		const qNorm = normalizeVi(search.q ?? "").trim();
		return allItems.filter((item) => {
			if (activeCategory !== "all" && item.category !== activeCategory) {
				return false;
			}
			if (!qNorm) return true;
			return normalizeVi(
				`${item.title} ${item.description} ${item.body}`,
			).includes(qNorm);
		});
	}, [allItems, activeCategory, search.q]);

	// Modal state
	const [editorState, setEditorState] = useState<{
		open: boolean;
		mode: "create" | "edit";
		template: MessageTemplateDto | null;
	}>({ open: false, mode: "create", template: null });
	const [editorServerError, setEditorServerError] = useState<string | null>(
		null,
	);
	const [resetOpen, setResetOpen] = useState(false);
	const [deleteTarget, setDeleteTarget] = useState<MessageTemplateDto | null>(
		null,
	);
	const [composerTarget, setComposerTarget] =
		useState<MessageTemplateDto | null>(null);

	const createMutation = useMutation({
		mutationFn: (input: MessageTemplateCreateInput) =>
			createMessageTemplate(input),
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: messageTemplatesQueryKey,
			});
			setEditorState({ open: false, mode: "create", template: null });
			setEditorServerError(null);
			toast.success("Đã tạo mẫu tin nhắn.");
		},
		onError: (err) => {
			setEditorServerError(
				messageTemplateErrorMessage(err, "Không tạo được mẫu tin nhắn."),
			);
		},
	});

	const updateMutation = useMutation({
		mutationFn: ({
			id,
			input,
		}: {
			id: string;
			input: MessageTemplateCreateInput;
		}) => updateMessageTemplate(id, input),
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: messageTemplatesQueryKey,
			});
			setEditorState({ open: false, mode: "edit", template: null });
			setEditorServerError(null);
			toast.success("Đã cập nhật mẫu tin nhắn.");
		},
		onError: (err) => {
			setEditorServerError(
				messageTemplateErrorMessage(err, "Không cập nhật được mẫu tin nhắn."),
			);
		},
	});

	const duplicateMutation = useMutation({
		mutationFn: (id: string) => duplicateMessageTemplate(id),
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: messageTemplatesQueryKey,
			});
			toast.success("Đã nhân bản mẫu tin nhắn.");
		},
		onError: (err) => {
			toast.error(
				messageTemplateErrorMessage(err, "Không nhân bản được mẫu tin nhắn."),
			);
		},
	});

	const deleteMutation = useMutation({
		mutationFn: (id: string) => deleteMessageTemplate(id),
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: messageTemplatesQueryKey,
			});
			setDeleteTarget(null);
			toast.success("Đã xóa mẫu tin nhắn.");
		},
		onError: (err) => {
			toast.error(
				messageTemplateErrorMessage(err, "Không xóa được mẫu tin nhắn."),
			);
		},
	});

	const resetMutation = useMutation({
		mutationFn: (input: {
			mode: MessageTemplateResetMode;
			category?: MessageTemplateCategory;
		}) => resetDefaultMessageTemplates(input),
		onSuccess: (res) => {
			queryClient.setQueryData(messageTemplatesQueryKey, {
				items: res.items,
				counts: res.counts,
			});
			setResetOpen(false);
			toast.success(
				res.restoredCount > 0
					? `Đã khôi phục ${res.restoredCount} mẫu mặc định.`
					: "Bộ mẫu mặc định đã đầy đủ.",
			);
		},
		onError: (err) => {
			toast.error(
				messageTemplateErrorMessage(err, "Không khôi phục được mẫu mặc định."),
			);
		},
	});

	const activeChipLabel =
		activeCategory === "all"
			? "Tất cả"
			: MESSAGE_TEMPLATE_CATEGORY_LABELS[activeCategory];

	const handleCategoryChange = (label: string) => {
		const matched = visibleCategories.find(
			(cat) => MESSAGE_TEMPLATE_CATEGORY_LABELS[cat] === label,
		);
		void navigate({
			search: (prev) => ({
				...prev,
				category: matched,
			}),
			replace: true,
			resetScroll: false,
		});
	};

	const editorBusy = createMutation.isPending || updateMutation.isPending;

	return (
		<div className="space-y-6">
			<PageHead
				title="Mẫu tin nhắn"
				lead={`Ngân hàng mẫu dùng chung cho ${isClassScoped ? "" : "Gửi học phí, "}Xin feedback và Gửi bài học daily — tự điền biến từ dữ liệu lớp và sao chép nhanh qua Zalo.`}
				action={
					canWrite ? (
						<>
							<Button
								type="button"
								variant="outline"
								size="sm"
								data-testid="templates-reset-defaults-btn"
								onClick={() => setResetOpen(true)}
							>
								<RotateCcw aria-hidden="true" className="size-4" />
								Khôi phục mẫu mặc định
							</Button>
							<Button
								type="button"
								variant="primary"
								size="sm"
								data-testid="templates-create-btn"
								onClick={() => {
									setEditorServerError(null);
									setEditorState({
										open: true,
										mode: "create",
										template: null,
									});
								}}
							>
								<Plus aria-hidden="true" className="size-4" />
								Tạo mẫu mới
							</Button>
						</>
					) : undefined
				}
			/>

			<Card className="flex flex-col gap-4">
				<div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
					<ChipFilter
						ariaLabel="Lọc theo nhóm mẫu tin nhắn"
						options={filterOptions}
						value={activeChipLabel}
						counts={countsByLabel}
						onChange={handleCategoryChange}
					/>
					<div className="w-full md:w-72">
						<input
							type="search"
							value={searchInput}
							maxLength={MESSAGE_TEMPLATE_SEARCH_MAX}
							aria-label="Tìm mẫu tin nhắn"
							data-testid="templates-search-input"
							placeholder="Tìm tiêu đề, mô tả hoặc nội dung…"
							onChange={(e) => setSearchInput(e.target.value)}
							className={inputCls}
						/>
					</div>
				</div>
			</Card>

			{templatesQuery.isPending ? (
				<div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
					{[1, 2, 3].map((idx) => (
						<Card key={idx} className="h-44 animate-pulse bg-muted/40">
							<span className="sr-only">Đang tải mẫu tin nhắn…</span>
						</Card>
					))}
				</div>
			) : templatesQuery.isError ? (
				<Card role="alert" className="flex flex-col items-start gap-3">
					<p className="font-medium text-destructive text-sm">
						{messageTemplateErrorMessage(
							templatesQuery.error,
							"Không tải được danh sách mẫu tin nhắn.",
						)}
					</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => void templatesQuery.refetch()}
					>
						Thử lại
					</Button>
				</Card>
			) : filteredItems.length === 0 ? (
				<Card className="flex flex-col items-center gap-3 py-10 text-center">
					<MessageSquareText
						aria-hidden="true"
						className="size-9 text-muted-foreground"
					/>
					<div className="space-y-1">
						<p className="font-medium text-sm">
							{allItems.length === 0
								? "Chưa có mẫu tin nhắn nào"
								: "Không có mẫu nào khớp bộ lọc"}
						</p>
						<p className="text-muted-foreground text-xs">
							{allItems.length === 0
								? "Tạo mẫu mới hoặc khôi phục bộ mẫu mặc định của trung tâm."
								: "Thử xóa từ khóa tìm kiếm hoặc chuyển sang nhóm khác."}
						</p>
					</div>
					<div className="flex flex-wrap justify-center gap-2">
						{(search.q || activeCategory !== "all") && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => {
									setSearchInput("");
									void navigate({
										search: {},
										replace: true,
										resetScroll: false,
									});
								}}
							>
								Xóa bộ lọc
							</Button>
						)}
						{canWrite && allItems.length === 0 && (
							<Button
								type="button"
								variant="primary"
								size="sm"
								onClick={() => setResetOpen(true)}
							>
								Khôi phục mẫu mặc định
							</Button>
						)}
					</div>
				</Card>
			) : (
				<div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
					{filteredItems.map((tpl) => {
						const usedVars = extractTemplateVariables(tpl.body);
						return (
							<Card
								key={tpl.id}
								data-testid={`template-card-${tpl.id}`}
								className="flex min-w-0 flex-col justify-between gap-4"
							>
								<div className="min-w-0 space-y-2.5">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<Badge variant="secondary">
											{MESSAGE_TEMPLATE_CATEGORY_LABELS[tpl.category]}
										</Badge>
										{tpl.isDefault && (
											<span className="text-muted-foreground text-xs">
												Mặc định
											</span>
										)}
									</div>
									<div>
										<h2 className="font-semibold text-base text-foreground leading-snug">
											{tpl.title}
										</h2>
										{tpl.description && (
											<p className="mt-1 text-muted-foreground text-xs leading-relaxed">
												{tpl.description}
											</p>
										)}
									</div>
									<pre className="line-clamp-5 whitespace-pre-wrap rounded-lg border border-border bg-muted/40 p-3 font-sans text-foreground/90 text-xs leading-relaxed [overflow-wrap:anywhere]">
										{tpl.body}
									</pre>
									{usedVars.length > 0 && (
										<div className="flex flex-wrap gap-1">
											{usedVars.slice(0, 5).map((key) => (
												<span
													key={key}
													className="rounded border border-border bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground"
												>
													{MESSAGE_TEMPLATE_VARIABLE_MAP[key]?.label ??
														`{{${key}}}`}
												</span>
											))}
											{usedVars.length > 5 && (
												<span className="px-1 py-0.5 text-[11px] text-muted-foreground">
													+{usedVars.length - 5} biến
												</span>
											)}
										</div>
									)}
								</div>

								<div className="flex flex-wrap items-center justify-between gap-2 border-border border-t pt-3">
									<Button
										type="button"
										variant="primary"
										size="sm"
										data-testid={`template-use-btn-${tpl.id}`}
										onClick={() => setComposerTarget(tpl)}
									>
										<Send aria-hidden="true" className="size-3.5" />
										Dùng &amp; sao chép
									</Button>
									{canWrite && (
										<div className="flex items-center gap-1">
											<Button
												type="button"
												variant="ghost"
												size="sm"
												aria-label={`Sửa ${tpl.title}`}
												data-testid={`template-edit-btn-${tpl.id}`}
												onClick={() => {
													setEditorServerError(null);
													setEditorState({
														open: true,
														mode: "edit",
														template: tpl,
													});
												}}
											>
												<Pencil aria-hidden="true" className="size-3.5" />
											</Button>
											<Button
												type="button"
												variant="ghost"
												size="sm"
												aria-label={`Nhân bản ${tpl.title}`}
												data-testid={`template-duplicate-btn-${tpl.id}`}
												disabled={duplicateMutation.isPending}
												onClick={() => duplicateMutation.mutate(tpl.id)}
											>
												<CopyPlus aria-hidden="true" className="size-3.5" />
											</Button>
											<Button
												type="button"
												variant="ghost"
												size="sm"
												aria-label={`Xóa ${tpl.title}`}
												data-testid={`template-delete-btn-${tpl.id}`}
												onClick={() => setDeleteTarget(tpl)}
											>
												<Trash2
													aria-hidden="true"
													className="size-3.5 text-destructive"
												/>
											</Button>
										</div>
									)}
								</div>
							</Card>
						);
					})}
				</div>
			)}

			<TemplateEditorModal
				open={editorState.open}
				mode={editorState.mode}
				initialTemplate={editorState.template}
				defaultCategory={activeCategory !== "all" ? activeCategory : "feedback"}
				canAccessFinance={canAccessFinance}
				pending={editorBusy}
				serverError={editorServerError}
				onClearServerError={() => setEditorServerError(null)}
				onClose={() => {
					if (!editorBusy) {
						setEditorState({ open: false, mode: "create", template: null });
					}
				}}
				onSubmit={(input) => {
					if (editorState.mode === "edit" && editorState.template) {
						updateMutation.mutate({ id: editorState.template.id, input });
					} else {
						createMutation.mutate(input);
					}
				}}
			/>

			<TemplateResetModal
				open={resetOpen}
				canAccessFinance={canAccessFinance}
				defaultScope={activeCategory}
				pending={resetMutation.isPending}
				onClose={() => {
					if (!resetMutation.isPending) setResetOpen(false);
				}}
				onConfirm={(input) => resetMutation.mutate(input)}
			/>

			<Modal
				open={deleteTarget !== null}
				onClose={() => {
					if (!deleteMutation.isPending) setDeleteTarget(null);
				}}
				title="Xóa mẫu tin nhắn"
				description="Hành động này không thể hoàn tác. Nếu là mẫu mặc định, bạn vẫn có thể khôi phục lại sau."
			>
				<p className="text-sm">
					Bạn chắc chắn muốn xóa mẫu{" "}
					<span className="font-semibold">{deleteTarget?.title}</span>?
				</p>
				<div className="flex justify-end gap-2 pt-2">
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={deleteMutation.isPending}
						onClick={() => setDeleteTarget(null)}
					>
						Hủy
					</Button>
					<Button
						type="button"
						variant="danger"
						size="sm"
						disabled={deleteMutation.isPending}
						data-testid="template-delete-confirm-btn"
						onClick={() => {
							if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
						}}
					>
						{deleteMutation.isPending ? "Đang xóa…" : "Xóa mẫu"}
					</Button>
				</div>
			</Modal>

			{composerTarget !== null && (
				<TemplateComposerModal
					open
					onClose={() => setComposerTarget(null)}
					initialTemplateId={composerTarget.id}
					initialCategory={composerTarget.category}
				/>
			)}
		</div>
	);
}
