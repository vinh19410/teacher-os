import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	useNavigate,
	useSearch,
} from "@tanstack/react-router";
import {
	STUDY_PACK_LEVELS,
	type StudyPackSummaryView,
} from "@teacher-os/api/contracts";
import { canManageContentBank, isClassScopedRole } from "@teacher-os/auth/role";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { Eye, Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { ShareToBankButton } from "@/components/content/share-to-bank-button";
import { BANK_SEARCH } from "@/components/homework-hub/homework-hub-search";
import { CopyStudyPackButton } from "@/components/study-packs/copy-study-pack-button";
import { StudyPackEditorModal } from "@/components/study-packs/study-pack-editor-modal";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChipFilter } from "@/components/ui/chip-filter";
import { Modal } from "@/components/ui/modal";
import { PageHead } from "@/components/ui/page-head";
import {
	contentReadOnlyReason,
	isLockedOwnContent,
	isPrivateContent,
	studyPackSourceLabel,
	useCanEditContent,
} from "@/lib/content-ownership";
import { useData } from "@/lib/data-store";
import {
	deleteStudyPack,
	studyPackDetailQueryKey,
	studyPackItemDetailAllQueryKey,
	studyPacksQueryKey,
	studyPacksQueryOptions,
} from "@/lib/repos/study-pack";
import { isWriteLockedError, WRITE_LOCKED_MESSAGE } from "@/lib/write-lock";

type PackScope = "all" | "mine" | "org" | "system";

function isPackScope(value: unknown): value is PackScope {
	return (
		value === "all" || value === "mine" || value === "org" || value === "system"
	);
}

export const Route = createFileRoute("/_auth/assignments/packs/")({
	validateSearch: (
		input: { scope?: string; level?: string } = {},
	): { scope?: PackScope; level?: string } => ({
		scope: isPackScope(input.scope) ? input.scope : undefined,
		level:
			typeof input.level === "string" && input.level.trim().length > 0
				? input.level.trim()
				: undefined,
	}),
	component: StudyPacksRoute,
});

const ALL_FILTER_LABEL = "Tất cả";
const SCOPE_LABELS: Record<PackScope, string> = {
	all: "Tất cả",
	mine: "Của tôi",
	org: "Trung tâm",
	system: "Hệ thống",
};

/** Bản riêng của người đang xem; bản đã vào kho chung thuộc về trung tâm. */
function isOwnPack(pack: StudyPackSummaryView): boolean {
	return Boolean(pack.ownership?.isMine) && isPrivateContent(pack);
}

function matchesScope(
	pack: StudyPackSummaryView,
	scope: PackScope,
	isClassScoped: boolean,
): boolean {
	if (scope === "all") return true;
	if (scope === "mine") return isOwnPack(pack);
	if (scope === "system") return pack.scope === "system";
	// Mục "Của tôi" có riêng thì "Trung tâm" không liệt kê lại các bản đó.
	return pack.scope === "org" && !(isClassScoped && isOwnPack(pack));
}

function StudyPacksRoute() {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const searchParams = useSearch({ from: "/_auth/assignments/packs/" });
	const { data } = useData();
	const canManagePacks = canManageContentBank(data.viewer?.role);
	const isClassScoped = isClassScopedRole(data.viewer?.role);
	const canEditContent = useCanEditContent();
	const canEditPack = (pack: StudyPackSummaryView) =>
		canManagePacks || (isClassScoped && canEditContent(pack));

	const packsQuery = useQuery(studyPacksQueryOptions());
	const packs = packsQuery.data?.packs ?? [];
	const loading = packsQuery.isPending;
	const error = packsQuery.isError
		? "Không tải được danh sách Self Study Plan. Vui lòng thử lại."
		: null;
	// Chỉ giáo viên đứng lớp có bản của riêng mình; vai trò khác không có mục này.
	const scope: PackScope =
		searchParams.scope && (searchParams.scope !== "mine" || isClassScoped)
			? searchParams.scope
			: "all";
	const levelFilter = searchParams.level ?? "all";

	const setFilters = useCallback(
		(nextScope: PackScope, nextLevel: string) => {
			void navigate({
				to: "/assignments/packs",
				search: {
					...(nextScope !== "all" ? { scope: nextScope } : {}),
					...(nextLevel !== "all" ? { level: nextLevel } : {}),
				},
				replace: true,
			});
		},
		[navigate],
	);

	// Shared Create / Edit modal state for study packs
	const [editorOpen, setEditorOpen] = useState(false);
	const [editingPack, setEditingPack] = useState<StudyPackSummaryView | null>(
		null,
	);
	const [deletingPack, setDeletingPack] = useState<StudyPackSummaryView | null>(
		null,
	);
	const [deleteError, setDeleteError] = useState<string | null>(null);
	const [deleting, setDeleting] = useState(false);
	const [busyId, setBusyId] = useState<string | null>(null);

	const scopeFilteredPacks = useMemo(() => {
		if (scope === "all") return packs;
		return packs.filter((p) => matchesScope(p, scope, isClassScoped));
	}, [packs, scope, isClassScoped]);

	const scopeOptions: PackScope[] = isClassScoped
		? ["all", "mine", "org", "system"]
		: ["all", "org", "system"];
	const scopeCounts = useMemo(
		() =>
			Object.fromEntries(
				Object.entries(SCOPE_LABELS).map(([value, label]) => [
					label,
					packs.filter((p) =>
						matchesScope(p, value as PackScope, isClassScoped),
					).length,
				]),
			),
		[packs, isClassScoped],
	);

	const { levelOptions, levelCounts } = useMemo(() => {
		const countsByLevel = new Map<string, number>();
		for (const p of scopeFilteredPacks) {
			const lvl = p.level?.trim();
			if (!lvl) continue;
			countsByLevel.set(lvl, (countsByLevel.get(lvl) ?? 0) + 1);
		}
		if (levelFilter !== "all" && !countsByLevel.has(levelFilter)) {
			countsByLevel.set(levelFilter, 0);
		}
		const orderedLevels = [
			...STUDY_PACK_LEVELS.filter((lvl) => countsByLevel.has(lvl)),
			...[...countsByLevel.keys()].filter(
				(lvl) => !(STUDY_PACK_LEVELS as readonly string[]).includes(lvl),
			),
		];
		const counts: Record<string, number> = {
			[ALL_FILTER_LABEL]: scopeFilteredPacks.length,
		};
		for (const lvl of orderedLevels) {
			counts[lvl] = countsByLevel.get(lvl) ?? 0;
		}
		return {
			levelOptions: [ALL_FILTER_LABEL, ...orderedLevels],
			levelCounts: counts,
		};
	}, [scopeFilteredPacks, levelFilter]);

	const filteredPacks = useMemo(
		() =>
			levelFilter === "all"
				? scopeFilteredPacks
				: scopeFilteredPacks.filter((p) => p.level === levelFilter),
		[scopeFilteredPacks, levelFilter],
	);

	function openCreateModal() {
		setEditingPack(null);
		setEditorOpen(true);
	}

	function openEditModal(pack: StudyPackSummaryView) {
		setEditingPack(pack);
		setEditorOpen(true);
	}

	async function handleConfirmDelete() {
		if (!deletingPack) return;
		const target = deletingPack;
		setDeleteError(null);
		setDeleting(true);
		setBusyId(target.id);
		try {
			await deleteStudyPack(target.id);
			toast.success("Đã xoá Self Study Plan.");
			queryClient.removeQueries({
				queryKey: studyPackDetailQueryKey(target.id),
			});
			queryClient.removeQueries({
				queryKey: studyPackItemDetailAllQueryKey(target.id),
			});
			queryClient.setQueryData<{ packs: StudyPackSummaryView[] }>(
				studyPacksQueryKey,
				(prev) =>
					prev ? { packs: prev.packs.filter((p) => p.id !== target.id) } : prev,
			);
			void queryClient.invalidateQueries({
				queryKey: studyPacksQueryKey,
				refetchType: "none",
			});
			setDeletingPack(null);
		} catch (err) {
			const status =
				err && typeof err === "object" && "status" in err ? err.status : null;
			const message =
				status === 409
					? "Không thể xoá Self Study Plan đã gán cho lớp học."
					: isWriteLockedError(err)
						? WRITE_LOCKED_MESSAGE
						: "Không thể xoá Self Study Plan. Vui lòng thử lại.";
			setDeleteError(message);
			// Lúc bị khóa ghi thì lời báo chung đã hiện.
			if (!isWriteLockedError(err)) toast.error(message);
		} finally {
			setDeleting(false);
			setBusyId(null);
		}
	}

	return (
		<div>
			<Link
				to="/assignments"
				search={BANK_SEARCH}
				className={backButtonVariants({ className: "mb-4" })}
			>
				<BackButtonIcon />
				Bài tập
			</Link>

			<PageHead
				kicker="Ngân hàng đề"
				title="Self Study Plan"
				lead="Sắp xếp các bài Reading, Listening, Grammar, Vocabulary theo từng ngày để gán lịch Self Study Plan cho lớp."
				action={
					canManagePacks ? (
						<Button onClick={openCreateModal}>
							<Plus className="size-4" />
							Tạo Self Study Plan
						</Button>
					) : undefined
				}
			/>

			<div className="mb-6 flex flex-col gap-3">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<ChipFilter
						ariaLabel="Nguồn Self Study Plan"
						options={scopeOptions.map((value) => SCOPE_LABELS[value])}
						value={SCOPE_LABELS[scope]}
						onChange={(selected) =>
							setFilters(
								scopeOptions.find(
									(value) => SCOPE_LABELS[value] === selected,
								) ?? "all",
								levelFilter,
							)
						}
						counts={scopeCounts}
					/>

					<p
						aria-live="polite"
						role="status"
						className="text-muted-foreground text-sm tabular-nums"
					>
						{loading
							? "Đang tải Self Study Plan…"
							: `${filteredPacks.length} Self Study Plan`}
					</p>
				</div>

				{levelOptions.length > 1 && (
					<div>
						<ChipFilter
							ariaLabel="Trình độ Self Study Plan"
							options={levelOptions}
							value={levelFilter === "all" ? ALL_FILTER_LABEL : levelFilter}
							onChange={(selected) =>
								setFilters(
									scope,
									selected === ALL_FILTER_LABEL ? "all" : selected,
								)
							}
							counts={levelCounts}
						/>
					</div>
				)}
			</div>

			{error && (
				<Card className="mb-6 border-destructive/40 bg-destructive/5 p-4">
					<p className="text-destructive text-sm">{error}</p>
					<Button
						variant="outline"
						size="sm"
						className="mt-2"
						onClick={() => void packsQuery.refetch()}
					>
						Thử lại
					</Button>
				</Card>
			)}

			{!loading && !error && filteredPacks.length === 0 && (
				<Card variant="white" className="p-8 text-center">
					<h2 className="font-semibold text-foreground text-lg">
						{packs.length === 0
							? "Chưa có Self Study Plan nào"
							: "Không tìm thấy Self Study Plan phù hợp với bộ lọc"}
					</h2>
					<p className="mx-auto mt-2 max-w-md text-muted-foreground text-sm">
						{packs.length === 0
							? canManagePacks
								? "Tạo Self Study Plan mới từ ngân hàng đề tự chấm để gán cho các lớp học."
								: "Self Study Plan trong kho chung của trung tâm sẽ hiện ở đây để bạn gán hoặc nhân bản."
							: scope === "mine"
								? "Mở một Self Study Plan có sẵn rồi bấm Nhân bản để có bản của riêng bạn."
								: "Thử chọn lại Tất cả để xem toàn bộ Self Study Plan."}
					</p>
					{packs.length > 0 ? (
						<div className="mt-5 flex justify-center">
							<Button
								variant="outline"
								onClick={() => setFilters("all", "all")}
							>
								Xóa bộ lọc
							</Button>
						</div>
					) : (
						canManagePacks && (
							<div className="mt-5 flex justify-center">
								<Button onClick={openCreateModal}>
									Tạo Self Study Plan đầu tiên
								</Button>
							</div>
						)
					)}
				</Card>
			)}

			{!loading && filteredPacks.length > 0 && (
				<div className="grid gap-4 md:grid-cols-2">
					{filteredPacks.map((pack) => (
						<Card
							key={pack.id}
							variant="white"
							className="flex flex-col justify-between gap-4 p-5"
						>
							<div className="space-y-2">
								<div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
									<h2 className="min-w-0 break-words font-semibold text-base text-foreground">
										<Link
											to="/assignments/packs/$packId"
											params={{ packId: pack.id }}
											className="rounded-sm hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
										>
											{pack.title}
										</Link>
									</h2>
									<div className="flex flex-wrap items-center justify-end gap-1.5">
										<Badge
											variant={
												pack.scope === "system" ? "secondary" : "outline"
											}
										>
											{studyPackSourceLabel(pack)}
										</Badge>
										{pack.level && (
											<Badge variant="secondary">{pack.level}</Badge>
										)}
										<Badge
											variant={
												pack.status === "ready" ? "success" : "secondary"
											}
											dot
										>
											{pack.status === "ready" ? "Sẵn sàng" : "Nháp"}
										</Badge>
									</div>
								</div>
								{pack.description && (
									<p className="text-muted-foreground text-sm">
										{pack.description}
									</p>
								)}
								<p className="text-muted-foreground text-xs tabular-nums">
									{pack.dayCount} ngày · {pack.itemCount} bài tập
								</p>
								{isLockedOwnContent(pack) && (
									<p className="text-muted-foreground text-sm">
										{contentReadOnlyReason(pack.ownership)}
									</p>
								)}
							</div>

							<div className="flex flex-wrap items-center gap-2 border-border border-t pt-3">
								<Link
									to="/assignments/packs/$packId"
									params={{ packId: pack.id }}
									className={buttonVariants({ variant: "outline", size: "sm" })}
								>
									<Eye className="size-3.5" />
									Xem chi tiết
								</Link>
								<CopyStudyPackButton pack={pack} compact />
								<ShareToBankButton
									kind="study_pack"
									item={pack}
									compact
									onShared={() =>
										queryClient.invalidateQueries({
											queryKey: studyPacksQueryKey,
										})
									}
								/>
								{canEditPack(pack) && (
									<>
										<Button
											variant="outline"
											size="sm"
											disabled={busyId === pack.id}
											onClick={() => openEditModal(pack)}
										>
											<Pencil className="size-3.5" />
											Chỉnh sửa
										</Button>
										<Button
											variant="danger"
											size="sm"
											disabled={busyId === pack.id}
											onClick={() => {
												setDeleteError(null);
												setDeletingPack(pack);
											}}
										>
											<Trash2 className="size-3.5" />
											Xoá
										</Button>
									</>
								)}
							</div>
						</Card>
					))}
				</div>
			)}

			<StudyPackEditorModal
				open={editorOpen}
				onClose={() => setEditorOpen(false)}
				editingPack={editingPack}
				onSaved={async (saved) => {
					queryClient.setQueryData(studyPackDetailQueryKey(saved.id), {
						pack: saved,
					});
					void queryClient.invalidateQueries({
						queryKey: studyPackItemDetailAllQueryKey(saved.id),
					});
					await queryClient.invalidateQueries({
						queryKey: studyPacksQueryKey,
					});
				}}
			/>

			<Modal
				open={Boolean(deletingPack)}
				onClose={() => {
					if (!deleting) setDeletingPack(null);
				}}
				title="Xoá Self Study Plan"
				description={
					deletingPack
						? `Bạn có chắc muốn xoá Self Study Plan "${deletingPack.title}"? Hành động này không thể hoàn tác.`
						: undefined
				}
			>
				<div className="space-y-4">
					{deleteError && (
						<p role="alert" className="text-destructive text-sm">
							{deleteError}
						</p>
					)}
					<div className="flex justify-end gap-2">
						<Button
							variant="outline"
							disabled={deleting}
							onClick={() => setDeletingPack(null)}
						>
							Huỷ
						</Button>
						<Button
							variant="danger"
							disabled={deleting}
							onClick={() => void handleConfirmDelete()}
						>
							{deleting ? "Đang xoá…" : "Xác nhận xoá"}
						</Button>
					</div>
				</div>
			</Modal>
		</div>
	);
}
