import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	useBlocker,
	useNavigate,
	useParams,
} from "@tanstack/react-router";
import {
	MAX_PACK_DAYS,
	MAX_PACK_ITEMS_PER_DAY,
	MAX_PACK_TOTAL_ITEMS,
	STUDY_PACK_LEVELS,
	type StudyPackDetailView,
	type StudyPackItemInput,
	type StudyPackItemView,
	studyPackUpdateSchema,
} from "@teacher-os/api/contracts";
import {
	BackButton,
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import {
	Button,
	buttonVariants,
} from "@teacher-os/ui/components/web-kit/button";
import { ChipFilter } from "@teacher-os/ui/components/web-kit/chip-filter";
import {
	Field,
	Input,
	Select,
	Textarea,
} from "@teacher-os/ui/components/web-kit/field";
import {
	AlertTriangle,
	ArrowDown,
	ArrowUp,
	BookOpen,
	ExternalLink,
	Info,
	Loader2,
	Plus,
	Save,
	Search,
	Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { libraryErrorMessage } from "@/components/library/library-error";
import { LibraryExerciseEditor } from "@/components/library/library-exercise-editor";
import { LibraryExerciseEditorDialog } from "@/components/library/library-exercise-editor-dialog";
import { isHttpError } from "@/lib/query-client";
import {
	ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
	ADMIN_LIBRARY_PACKS_QUERY_KEY,
	adminLibraryExerciseDetailQueryOptions,
	adminLibraryExercisesQueryOptions,
	adminLibraryPackDetailQueryKey,
	adminLibraryPackDetailQueryOptions,
	deleteAdminLibraryPack,
	updateAdminLibraryPack,
} from "@/lib/repos/library";

export const Route = createFileRoute("/_auth/library/packs/$packId")({
	component: AdminLibraryPackDetailRoute,
});

interface PackDraftItem {
	clientKey: string;
	dayIndex: number;
	position: number;
	sourceKind: StudyPackItemView["sourceKind"];
	sourceId: string;
	title: string;
	skill: string;
	part: string;
	type: string;
	level: string;
	status: string;
	note: string;
}

interface PackDraftState {
	title: string;
	description: string;
	level: string;
	status: "draft" | "ready";
	items: PackDraftItem[];
}

type SkillChipValue =
	| "Tất cả"
	| "Reading"
	| "Listening"
	| "Grammar"
	| "Vocabulary";

const SKILL_CHIP_OPTIONS: SkillChipValue[] = [
	"Tất cả",
	"Reading",
	"Listening",
	"Grammar",
	"Vocabulary",
];

const SKILL_CHIP_TO_KEY: Record<SkillChipValue, string | null> = {
	"Tất cả": null,
	Reading: "reading",
	Listening: "listening",
	Grammar: "grammar",
	Vocabulary: "vocabulary",
};

function draftItemsFromDetail(
	items: readonly StudyPackItemView[],
): PackDraftItem[] {
	return [...items]
		.sort((a, b) =>
			a.dayIndex !== b.dayIndex
				? a.dayIndex - b.dayIndex
				: a.position - b.position,
		)
		.map((item) => ({
			clientKey:
				item.id || `${item.dayIndex}:${item.sourceKind}:${item.sourceId}`,
			dayIndex: item.dayIndex,
			position: item.position,
			sourceKind: item.sourceKind,
			sourceId: item.sourceId,
			title: item.title,
			skill: item.skill,
			part: item.part,
			type: item.type,
			level: item.level,
			status: item.status,
			note: item.note,
		}));
}

function packDraftFromDetail(pack: StudyPackDetailView): PackDraftState {
	return {
		title: pack.title,
		description: pack.description,
		level: pack.level,
		status: pack.status,
		items: draftItemsFromDetail(pack.items),
	};
}

function normalizeItemsOrder(items: readonly PackDraftItem[]): PackDraftItem[] {
	const sorted = [...items].sort((a, b) => {
		if (a.dayIndex !== b.dayIndex) return a.dayIndex - b.dayIndex;
		return a.position - b.position;
	});
	const nextPosByDay = new Map<number, number>();
	return sorted.map((item) => {
		const pos = nextPosByDay.get(item.dayIndex) ?? 0;
		nextPosByDay.set(item.dayIndex, pos + 1);
		return { ...item, position: pos };
	});
}

function snapshotPack(draft: PackDraftState): string {
	return JSON.stringify({
		title: draft.title.trim(),
		description: draft.description.trim(),
		level: draft.level.trim(),
		status: draft.status,
		items: draft.items.map((item) => ({
			dayIndex: item.dayIndex,
			position: item.position,
			sourceKind: item.sourceKind,
			sourceId: item.sourceId,
			note: item.note.trim(),
		})),
	});
}

function skillBadgeLabel(skill: string): string {
	if (skill === "reading") return "Reading";
	if (skill === "listening") return "Listening";
	if (skill === "grammar") return "Grammar";
	if (skill === "vocabulary") return "Vocabulary";
	return skill;
}

function PackDayInput({
	dayIndex,
	label,
	onCommit,
}: {
	dayIndex: number;
	label: string;
	onCommit: (nextDay: number) => void;
}) {
	const [raw, setRaw] = useState(String(dayIndex));
	useEffect(() => {
		setRaw(String(dayIndex));
	}, [dayIndex]);

	function commit() {
		const parsed = Number.parseInt(raw.trim(), 10);
		if (Number.isNaN(parsed) || parsed === dayIndex) {
			setRaw(String(dayIndex));
			return;
		}
		onCommit(parsed);
		setRaw(String(dayIndex));
	}

	return (
		<Input
			type="number"
			min={1}
			max={MAX_PACK_DAYS}
			aria-label={label}
			value={raw}
			onChange={(e) => setRaw(e.target.value)}
			onBlur={commit}
			onKeyDown={(e) => {
				if (e.key === "Enter") {
					e.preventDefault();
					commit();
				}
			}}
		/>
	);
}

export function AdminLibraryPackDetailRoute() {
	const { packId } = useParams({ from: "/_auth/library/packs/$packId" });
	const navigate = useNavigate();
	const queryClient = useQueryClient();

	const packDetailQuery = useQuery(adminLibraryPackDetailQueryOptions(packId));
	const exercisesQuery = useQuery(adminLibraryExercisesQueryOptions());

	const [draft, setDraft] = useState<PackDraftState | null>(null);
	const [baselineSnapshot, setBaselineSnapshot] = useState<string>("");
	const [selectedKey, setSelectedKey] = useState<string | null>(null);
	const [mobileView, setMobileView] = useState<"list" | "detail">("list");

	const [searchQuery, setSearchQuery] = useState("");
	const [skillChip, setSkillChip] = useState<SkillChipValue>("Tất cả");

	// Trạng thái khối "+ Thêm buổi học"
	const [addDayIndex, setAddDayIndex] = useState(1);
	const [addExerciseId, setAddExerciseId] = useState("");
	const [addNote, setAddNote] = useState("");
	const [createDialogOpen, setCreateDialogOpen] = useState(false);

	// Trạng thái lưu / xoá / lỗi
	const [packSaveError, setPackSaveError] = useState<string | null>(null);
	const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
	const [deleteError, setDeleteError] = useState<string | null>(null);
	const [exerciseDirty, setExerciseDirty] = useState(false);

	const allowLeaveRef = useRef(false);
	const clientKeySeqRef = useRef(1);

	const packDirty = useMemo(
		() => (draft ? snapshotPack(draft) !== baselineSnapshot : false),
		[draft, baselineSnapshot],
	);
	const packDirtyRef = useRef(packDirty);
	packDirtyRef.current = packDirty;

	const serverPack = packDetailQuery.data?.pack ?? null;

	// Sync pack detail từ server (giữ nguyên draft nếu người dùng đang sửa dở cùng packId).
	const loadedPackIdRef = useRef<string | null>(null);
	const selectedKeyRef = useRef(selectedKey);
	selectedKeyRef.current = selectedKey;
	useEffect(() => {
		if (!serverPack) return;
		const isDifferentPack = loadedPackIdRef.current !== serverPack.id;
		if (!isDifferentPack && packDirtyRef.current) {
			return;
		}
		const initialDraft = packDraftFromDetail(serverPack);
		setDraft(initialDraft);
		setBaselineSnapshot(snapshotPack(initialDraft));
		setPackSaveError(null);
		loadedPackIdRef.current = serverPack.id;
		const maxDay = initialDraft.items.reduce(
			(max, item) => Math.max(max, item.dayIndex),
			0,
		);
		setAddDayIndex(maxDay + 1);
		const currentKey = selectedKeyRef.current;
		if (isDifferentPack || !currentKey) {
			setSelectedKey(initialDraft.items[0]?.clientKey ?? null);
			setMobileView("list");
			setExerciseDirty(false);
		} else if (
			!initialDraft.items.some((item) => item.clientKey === currentKey)
		) {
			setSelectedKey(initialDraft.items[0]?.clientKey ?? null);
			setExerciseDirty(false);
		}
	}, [serverPack]);

	const readyExercises = useMemo(
		() =>
			(exercisesQuery.data?.exercises ?? []).filter(
				(ex) => ex.status === "ready",
			),
		[exercisesQuery.data?.exercises],
	);

	useEffect(() => {
		if (readyExercises.length === 0) {
			if (addExerciseId !== "") setAddExerciseId("");
			return;
		}
		if (!readyExercises.some((ex) => ex.id === addExerciseId)) {
			setAddExerciseId(readyExercises[0]?.id ?? "");
		}
	}, [readyExercises, addExerciseId]);

	const hasUnsavedChanges = packDirty || exerciseDirty;
	useBlocker({
		shouldBlockFn: async () => {
			if (allowLeaveRef.current || !hasUnsavedChanges) return false;
			return !window.confirm(
				"Bạn còn thay đổi chưa lưu. Rời trang bây giờ sẽ mất các thay đổi này — tiếp tục?",
			);
		},
	});

	// Filter + counts cho left column
	const searchMatchedItems = useMemo(() => {
		if (!draft) return [];
		const q = searchQuery.trim().toLowerCase();
		if (!q) return draft.items;
		return draft.items.filter(
			(item) =>
				item.title.toLowerCase().includes(q) ||
				item.note.toLowerCase().includes(q) ||
				item.sourceId.toLowerCase().includes(q) ||
				`ngày ${item.dayIndex}`.includes(q),
		);
	}, [draft, searchQuery]);

	const skillCounts = useMemo(() => {
		const counts: Record<string, number> = {
			"Tất cả": searchMatchedItems.length,
			Reading: 0,
			Listening: 0,
			Grammar: 0,
			Vocabulary: 0,
		};
		for (const item of searchMatchedItems) {
			const label = skillBadgeLabel(item.skill);
			if (label in counts) {
				counts[label] = (counts[label] ?? 0) + 1;
			}
		}
		return counts;
	}, [searchMatchedItems]);

	const visibleItems = useMemo(() => {
		const targetSkill = SKILL_CHIP_TO_KEY[skillChip];
		if (!targetSkill) return searchMatchedItems;
		return searchMatchedItems.filter((item) => item.skill === targetSkill);
	}, [searchMatchedItems, skillChip]);

	const selectedItem = useMemo(
		() => draft?.items.find((item) => item.clientKey === selectedKey) ?? null,
		[draft, selectedKey],
	);

	const selectedExerciseDetailQuery = useQuery({
		...adminLibraryExerciseDetailQueryOptions(
			selectedItem?.sourceKind === "library_exercise"
				? selectedItem.sourceId
				: "",
		),
		enabled: selectedItem?.sourceKind === "library_exercise",
	});
	const selectedExerciseDetail =
		selectedExerciseDetailQuery.data?.exercise ?? null;

	const savePackMutation = useMutation({
		mutationFn: async (currentDraft: PackDraftState) => {
			const payload = {
				title: currentDraft.title.trim(),
				description: currentDraft.description.trim(),
				level: currentDraft.level.trim(),
				status: currentDraft.status,
				items: currentDraft.items.map(
					(item): StudyPackItemInput => ({
						dayIndex: item.dayIndex,
						sourceKind: item.sourceKind,
						sourceId: item.sourceId,
						note: item.note.trim(),
					}),
				),
			};
			const parsed = studyPackUpdateSchema.safeParse(payload);
			if (!parsed.success) {
				const issue = parsed.error.issues[0];
				throw new Error(
					issue
						? `Dữ liệu bộ đề chưa hợp lệ (${issue.path.join(".")}): ${issue.message}`
						: "Vui lòng kiểm tra lại thông tin bộ đề.",
				);
			}
			return updateAdminLibraryPack(packId, parsed.data);
		},
		onSuccess: (res) => {
			setPackSaveError(null);
			const nextDraft = packDraftFromDetail(res.pack);
			setDraft(nextDraft);
			setBaselineSnapshot(snapshotPack(nextDraft));
			if (
				selectedKey &&
				!nextDraft.items.some((item) => item.clientKey === selectedKey)
			) {
				setSelectedKey(nextDraft.items[0]?.clientKey ?? null);
			}
			queryClient.setQueryData<{ pack: StudyPackDetailView }>(
				adminLibraryPackDetailQueryKey(packId),
				{ pack: res.pack },
			);
			void queryClient.invalidateQueries({
				queryKey: ADMIN_LIBRARY_PACKS_QUERY_KEY,
			});
			toast.success("Đã lưu thay đổi bộ đề Self Study Plan.");
		},
		onError: (err) => {
			const msg =
				isHttpError(err) || !(err instanceof Error)
					? libraryErrorMessage(err)
					: err.message;
			setPackSaveError(msg);
			toast.error(msg);
		},
	});

	const deletePackMutation = useMutation({
		mutationFn: () => deleteAdminLibraryPack(packId),
		onSuccess: () => {
			allowLeaveRef.current = true;
			void queryClient.invalidateQueries({
				queryKey: ADMIN_LIBRARY_PACKS_QUERY_KEY,
			});
			toast.success("Đã xoá Self Study Plan hệ thống.");
			void navigate({ to: "/library/packs" });
		},
		onError: (err) => {
			if (isHttpError(err) && err.status === 409 && !err.code) {
				setDeleteError("Không thể xoá bộ đề đang được gán cho lớp học.");
				return;
			}
			setDeleteError(libraryErrorMessage(err));
		},
	});

	function handleSelectItem(itemKey: string) {
		if (itemKey === selectedKey) {
			setMobileView("detail");
			return;
		}
		if (
			exerciseDirty &&
			!window.confirm(
				"Bài tập đang mở có thay đổi chưa lưu. Bạn chắc chắn muốn chuyển sang bài khác?",
			)
		) {
			return;
		}
		setExerciseDirty(false);
		setSelectedKey(itemKey);
		setMobileView("detail");
	}

	function validateAddOrMoveDay(
		items: readonly PackDraftItem[],
		candidateDay: number,
		sourceKind: string,
		sourceId: string,
		ignoreClientKey?: string,
	): string | null {
		if (
			!Number.isInteger(candidateDay) ||
			candidateDay < 1 ||
			candidateDay > MAX_PACK_DAYS
		) {
			return `Ngày học phải từ 1 đến ${MAX_PACK_DAYS}.`;
		}
		const sameDay = items.filter(
			(item) =>
				item.dayIndex === candidateDay && item.clientKey !== ignoreClientKey,
		);
		if (sameDay.length >= MAX_PACK_ITEMS_PER_DAY) {
			return `Mỗi ngày tối đa ${MAX_PACK_ITEMS_PER_DAY} bài tập.`;
		}
		if (
			sameDay.some(
				(item) => item.sourceKind === sourceKind && item.sourceId === sourceId,
			)
		) {
			return "Bài tập này đã có trong ngày đã chọn.";
		}
		return null;
	}

	function handleAddExistingExercise() {
		if (!draft) return;
		if (draft.items.length >= MAX_PACK_TOTAL_ITEMS) {
			toast.error(`Bộ đề tối đa ${MAX_PACK_TOTAL_ITEMS} bài.`);
			return;
		}
		const targetEx = readyExercises.find((ex) => ex.id === addExerciseId);
		if (!targetEx) {
			toast.error("Hãy chọn một bài tập ở trạng thái Sẵn sàng.");
			return;
		}
		const err = validateAddOrMoveDay(
			draft.items,
			addDayIndex,
			"library_exercise",
			targetEx.id,
		);
		if (err) {
			toast.error(err);
			return;
		}
		const nextKey = `added-${clientKeySeqRef.current++}-${targetEx.id}`;
		const sameDayMaxPos = draft.items
			.filter((i) => i.dayIndex === addDayIndex)
			.reduce((m, i) => Math.max(m, i.position), -1);
		const nextItem: PackDraftItem = {
			clientKey: nextKey,
			dayIndex: addDayIndex,
			position: sameDayMaxPos + 1,
			sourceKind: "library_exercise",
			sourceId: targetEx.id,
			title: targetEx.title,
			skill: targetEx.skill,
			part: targetEx.part,
			type: targetEx.type,
			level: targetEx.level,
			status: targetEx.status,
			note: addNote.trim(),
		};
		const nextItems = normalizeItemsOrder([...draft.items, nextItem]);
		setDraft({ ...draft, items: nextItems });
		setAddNote("");
		setAddDayIndex((d) => Math.min(MAX_PACK_DAYS, d + 1));
		if (!exerciseDirty) {
			setSelectedKey(nextKey);
		}
		toast.success(
			`Đã thêm "${targetEx.title}" vào Ngày ${addDayIndex}. Bấm "Lưu bộ đề" để ghi nhận.`,
		);
	}

	function handleItemDayChange(clientKey: string, nextDayRaw: number) {
		if (!draft) return;
		const target = draft.items.find((i) => i.clientKey === clientKey);
		if (!target || nextDayRaw === target.dayIndex) return;
		const err = validateAddOrMoveDay(
			draft.items,
			nextDayRaw,
			target.sourceKind,
			target.sourceId,
			clientKey,
		);
		if (err) {
			toast.error(err);
			return;
		}
		const maxPosInTarget = draft.items
			.filter((i) => i.dayIndex === nextDayRaw)
			.reduce((m, i) => Math.max(m, i.position), -1);
		const nextItems = normalizeItemsOrder(
			draft.items.map((item) =>
				item.clientKey === clientKey
					? { ...item, dayIndex: nextDayRaw, position: maxPosInTarget + 1 }
					: item,
			),
		);
		setDraft({ ...draft, items: nextItems });
	}

	function handleMoveItemWithinDay(clientKey: string, delta: -1 | 1) {
		if (!draft) return;
		const target = draft.items.find((i) => i.clientKey === clientKey);
		if (!target) return;
		const sameDay = draft.items
			.filter((i) => i.dayIndex === target.dayIndex)
			.sort((a, b) => a.position - b.position);
		const idx = sameDay.findIndex((i) => i.clientKey === clientKey);
		const swapIdx = idx + delta;
		if (idx < 0 || swapIdx < 0 || swapIdx >= sameDay.length) return;
		const a = sameDay[idx];
		const b = sameDay[swapIdx];
		if (!a || !b) return;
		const swapped = draft.items.map((item) => {
			if (item.clientKey === a.clientKey)
				return { ...item, position: b.position };
			if (item.clientKey === b.clientKey)
				return { ...item, position: a.position };
			return item;
		});
		setDraft({ ...draft, items: normalizeItemsOrder(swapped) });
	}

	function handleRemoveItem(clientKey: string) {
		if (!draft) return;
		const nextItems = normalizeItemsOrder(
			draft.items.filter((i) => i.clientKey !== clientKey),
		);
		setDraft({ ...draft, items: nextItems });
		if (selectedKey === clientKey) {
			setExerciseDirty(false);
			setSelectedKey(nextItems[0]?.clientKey ?? null);
			setMobileView("list");
		}
	}

	function handleItemNoteChange(clientKey: string, note: string) {
		if (!draft) return;
		setDraft({
			...draft,
			items: draft.items.map((item) =>
				item.clientKey === clientKey ? { ...item, note } : item,
			),
		});
	}

	const levelOptions = useMemo(() => {
		const lvl = draft?.level.trim() ?? "";
		if (!lvl || (STUDY_PACK_LEVELS as readonly string[]).includes(lvl)) {
			return STUDY_PACK_LEVELS;
		}
		return [lvl, ...STUDY_PACK_LEVELS];
	}, [draft?.level]);

	const deletePending = deletePackMutation.isPending;
	useEffect(() => {
		if (!deleteDialogOpen) return;
		const onKeyDown = (event: globalThis.KeyboardEvent) => {
			if (event.key === "Escape" && !deletePending) {
				setDeleteDialogOpen(false);
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [deleteDialogOpen, deletePending]);

	const totalDaysDraft = useMemo(
		() => new Set(draft?.items.map((i) => i.dayIndex) ?? []).size,
		[draft?.items],
	);

	if (packDetailQuery.isPending && !draft) {
		return (
			<section className="mx-auto flex w-full max-w-7xl items-center gap-2 p-6 text-muted-foreground text-sm">
				<Loader2 aria-hidden="true" className="size-4 animate-spin" />
				<span>Đang tải chi tiết bộ đề Self Study Plan…</span>
			</section>
		);
	}

	if (packDetailQuery.isError && !draft) {
		return (
			<section className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-6">
				<Link to="/library/packs" className={backButtonVariants()}>
					<BackButtonIcon />
					Self Study Plan hệ thống
				</Link>
				<div
					role="alert"
					className="space-y-3 rounded-xl border border-destructive/40 bg-destructive/5 p-5 text-destructive text-sm"
				>
					<p>{libraryErrorMessage(packDetailQuery.error)}</p>
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={() => void packDetailQuery.refetch()}
					>
						Thử lại
					</Button>
				</div>
			</section>
		);
	}

	if (!draft) return null;

	return (
		<section
			aria-label="Chi tiết & chỉnh sửa Self Study Plan"
			className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-6"
		>
			{/* Header */}
			<div className="space-y-3 border-b pb-5">
				<Link
					to="/library/packs"
					className={backButtonVariants({ size: "compact" })}
				>
					<BackButtonIcon />
					Self Study Plan hệ thống
				</Link>
				<div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
					<div className="min-w-0">
						<div className="flex flex-wrap items-center gap-2">
							<h1 className="truncate font-semibold text-xl">
								{draft.title.trim() || "(Chưa đặt tiêu đề)"}
							</h1>
							<span className="inline-flex items-center rounded-full border bg-muted px-2.5 py-0.5 font-medium text-xs">
								{draft.status === "ready" ? "Sẵn sàng" : "Bản nháp"}
							</span>
							{draft.level && (
								<span className="inline-flex items-center rounded-full border bg-secondary px-2.5 py-0.5 text-secondary-foreground text-xs">
									{draft.level}
								</span>
							)}
							<span className="text-muted-foreground text-xs tabular-nums">
								{totalDaysDraft} ngày · {draft.items.length} bài
							</span>
							{packDirty && (
								<span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-medium text-amber-800 text-xs dark:text-amber-300">
									Lịch bộ đề chưa lưu
								</span>
							)}
						</div>
					</div>

					<div className="flex shrink-0 flex-wrap items-center gap-2">
						<Button
							type="button"
							variant="danger"
							disabled={deletePackMutation.isPending}
							onClick={() => {
								setDeleteError(null);
								setDeleteDialogOpen(true);
							}}
						>
							<Trash2 aria-hidden="true" className="mr-1.5 size-4" />
							Xoá bộ đề
						</Button>
						<Button
							type="button"
							disabled={savePackMutation.isPending}
							onClick={() => savePackMutation.mutate(draft)}
						>
							{savePackMutation.isPending ? (
								<Loader2
									aria-hidden="true"
									className="mr-1.5 size-4 animate-spin"
								/>
							) : (
								<Save aria-hidden="true" className="mr-1.5 size-4" />
							)}
							Lưu bộ đề
						</Button>
					</div>
				</div>
			</div>

			{/* Metadata */}
			<div className="space-y-4 rounded-xl border bg-card p-5 shadow-sm">
				<div className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3.5 py-2.5 text-muted-foreground text-xs">
					<Info
						aria-hidden="true"
						className="mt-0.5 size-4 shrink-0 text-primary"
					/>
					<span>
						Thay đổi lịch buổi áp dụng cho các lớp gán mới; lớp đang chạy giữ
						nguyên lịch đã giao. Khi sửa nội dung bài tập ở cột phải, bài tập
						đang ở trạng thái Sẵn sàng tự động đồng bộ sang các lớp chưa có bài
						làm.
					</span>
				</div>

				<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
					<div className="sm:col-span-2">
						<Field label="Tên bộ đề" required htmlFor="pack-meta-title">
							<Input
								id="pack-meta-title"
								value={draft.title}
								maxLength={200}
								onChange={(e) => setDraft({ ...draft, title: e.target.value })}
							/>
						</Field>
					</div>

					<Field label="Trình độ" htmlFor="pack-meta-level">
						<Select
							id="pack-meta-level"
							value={draft.level}
							onChange={(e) => setDraft({ ...draft, level: e.target.value })}
						>
							<option value="">Không gắn trình độ</option>
							{levelOptions.map((lvl) => (
								<option key={lvl} value={lvl}>
									{lvl}
								</option>
							))}
						</Select>
					</Field>

					<Field label="Trạng thái bộ đề" htmlFor="pack-meta-status">
						<Select
							id="pack-meta-status"
							value={draft.status}
							onChange={(e) =>
								setDraft({
									...draft,
									status: e.target.value === "draft" ? "draft" : "ready",
								})
							}
						>
							<option value="ready">Sẵn sàng (Ready)</option>
							<option value="draft">Bản nháp (Draft)</option>
						</Select>
					</Field>

					<div className="sm:col-span-2 lg:col-span-4">
						<Field label="Mô tả bộ đề" htmlFor="pack-meta-description">
							<Textarea
								id="pack-meta-description"
								rows={2}
								maxLength={2000}
								value={draft.description}
								onChange={(e) =>
									setDraft({ ...draft, description: e.target.value })
								}
							/>
						</Field>
					</div>
				</div>

				{packSaveError && (
					<p
						role="alert"
						className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive text-sm"
					>
						{packSaveError}
					</p>
				)}
			</div>

			{/* 2-Column Workspace */}
			<div className="grid grid-cols-1 gap-6 lg:grid-cols-[400px_minmax(0,1fr)] lg:items-start">
				{/* Left: Master schedule list */}
				<div
					className={`min-w-0 space-y-4 rounded-xl border bg-card p-4 shadow-sm ${
						mobileView === "detail" ? "hidden lg:block" : "block"
					}`}
				>
					<div className="space-y-3">
						<div className="flex items-center justify-between gap-2">
							<h2 className="font-semibold text-base">
								Lịch buổi học ({draft.items.length})
							</h2>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => setCreateDialogOpen(true)}
							>
								<Plus aria-hidden="true" className="mr-1 size-3.5" />
								Tạo bài tập mới
							</Button>
						</div>

						<div className="relative">
							<Search
								aria-hidden="true"
								className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground"
							/>
							<Input
								aria-label="Tìm buổi học trong bộ đề"
								placeholder="Tìm theo tên bài, ngày, ghi chú..."
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
								className="pl-9"
							/>
						</div>

						<ChipFilter
							ariaLabel="Lọc theo kỹ năng"
							options={SKILL_CHIP_OPTIONS}
							value={skillChip}
							counts={skillCounts}
							onChange={(val) => setSkillChip(val as SkillChipValue)}
						/>
					</div>

					{/* Add session box */}
					<div className="space-y-2.5 rounded-lg border bg-muted/30 p-3">
						<p className="font-medium text-xs">
							+ Thêm buổi học từ kho bài tập
						</p>
						{readyExercises.length === 0 ? (
							<p className="text-muted-foreground text-xs">
								Chưa có bài tập ở trạng thái Sẵn sàng. Hãy bấm «Tạo bài tập
								mới».
							</p>
						) : (
							<>
								<div className="grid grid-cols-[78px_minmax(0,1fr)] gap-2">
									<Field label="Ngày" htmlFor="pack-add-day">
										<Input
											id="pack-add-day"
											type="number"
											min={1}
											max={MAX_PACK_DAYS}
											value={String(addDayIndex)}
											onChange={(e) =>
												setAddDayIndex(Number(e.target.value) || 1)
											}
										/>
									</Field>
									<Field label="Bài tập (Ready)" htmlFor="pack-add-exercise">
										<Select
											id="pack-add-exercise"
											value={addExerciseId}
											onChange={(e) => setAddExerciseId(e.target.value)}
										>
											{readyExercises.map((ex) => (
												<option key={ex.id} value={ex.id}>
													[{skillBadgeLabel(ex.skill)}] {ex.title}
												</option>
											))}
										</Select>
									</Field>
								</div>
								<Input
									aria-label="Ghi chú cho buổi học mới"
									placeholder="Ghi chú ngày học (tuỳ chọn)..."
									maxLength={2000}
									value={addNote}
									onChange={(e) => setAddNote(e.target.value)}
								/>
								<Button
									type="button"
									size="sm"
									variant="secondary"
									onClick={handleAddExistingExercise}
									className="w-full"
								>
									<Plus aria-hidden="true" className="mr-1.5 size-4" />
									Thêm vào lịch buổi học
								</Button>
							</>
						)}
					</div>

					{/* Ordered schedule list */}
					{visibleItems.length === 0 ? (
						<p className="py-6 text-center text-muted-foreground text-sm">
							Không có buổi học nào khớp bộ lọc.
						</p>
					) : (
						<ul className="max-h-[65vh] space-y-2.5 overflow-y-auto pr-1">
							{visibleItems.map((item) => {
								const sameDayItems = draft.items.filter(
									(i) => i.dayIndex === item.dayIndex,
								);
								const posInDay = sameDayItems.findIndex(
									(i) => i.clientKey === item.clientKey,
								);
								const selected = item.clientKey === selectedKey;

								return (
									<li
										key={item.clientKey}
										data-testid={`pack-item-${item.sourceId}`}
										className={`space-y-2 rounded-lg border p-3 transition-colors ${
											selected
												? "border-primary bg-primary/5"
												: "border-border bg-background"
										}`}
									>
										<div className="flex items-start justify-between gap-2">
											<button
												type="button"
												onClick={() => handleSelectItem(item.clientKey)}
												className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
											>
												<div className="flex flex-wrap items-center gap-1.5">
													<span className="rounded bg-muted px-1.5 py-0.5 font-mono font-semibold text-xs">
														Ngày {item.dayIndex}
													</span>
													<span className="rounded border px-1.5 py-0.5 text-muted-foreground text-xs">
														{skillBadgeLabel(item.skill)} · {item.type}
													</span>
												</div>
												<p className="mt-1 truncate font-medium text-foreground text-sm">
													{item.title}
												</p>
											</button>

											<div className="flex shrink-0 items-center gap-0.5">
												<Button
													type="button"
													size="sm"
													variant="ghost"
													aria-label={`Đưa "${item.title}" lên trong ngày ${item.dayIndex}`}
													disabled={posInDay <= 0}
													onClick={() =>
														handleMoveItemWithinDay(item.clientKey, -1)
													}
												>
													<ArrowUp aria-hidden="true" className="size-3.5" />
												</Button>
												<Button
													type="button"
													size="sm"
													variant="ghost"
													aria-label={`Đưa "${item.title}" xuống trong ngày ${item.dayIndex}`}
													disabled={
														posInDay < 0 || posInDay >= sameDayItems.length - 1
													}
													onClick={() =>
														handleMoveItemWithinDay(item.clientKey, 1)
													}
												>
													<ArrowDown aria-hidden="true" className="size-3.5" />
												</Button>
												<Button
													type="button"
													size="sm"
													variant="ghost"
													aria-label={`Xoá "${item.title}" khỏi bộ đề`}
													onClick={() => handleRemoveItem(item.clientKey)}
													className="text-destructive hover:text-destructive"
												>
													<Trash2 aria-hidden="true" className="size-3.5" />
												</Button>
											</div>
										</div>

										<div className="grid grid-cols-[72px_minmax(0,1fr)] gap-2">
											<PackDayInput
												dayIndex={item.dayIndex}
												label={`Ngày của "${item.title}"`}
												onCommit={(next) =>
													handleItemDayChange(item.clientKey, next)
												}
											/>
											<Input
												aria-label={`Ghi chú cho "${item.title}"`}
												placeholder="Ghi chú buổi..."
												maxLength={2000}
												value={item.note}
												onChange={(e) =>
													handleItemNoteChange(item.clientKey, e.target.value)
												}
											/>
										</div>
									</li>
								);
							})}
						</ul>
					)}
				</div>

				{/* Right: Detail Editor */}
				<div
					className={`min-w-0 space-y-4 rounded-xl border bg-card p-5 shadow-sm ${
						mobileView === "list" ? "hidden lg:block" : "block"
					}`}
				>
					<div className="lg:hidden">
						<BackButton size="compact" onClick={() => setMobileView("list")}>
							Quay lại danh sách buổi
						</BackButton>
					</div>

					{!selectedItem ? (
						<div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-muted-foreground text-sm">
							<BookOpen aria-hidden="true" className="size-8 opacity-40" />
							<p>
								Chọn một buổi học ở cột bên trái hoặc bấm «Tạo bài tập mới» để
								biên tập nội dung.
							</p>
						</div>
					) : selectedItem.sourceKind === "library_test_part" ? (
						<div className="space-y-4 rounded-lg border bg-muted/30 p-5">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<div>
									<span className="inline-flex items-center rounded-full border bg-secondary px-2.5 py-0.5 text-secondary-foreground text-xs">
										Part của Bộ đề đầy đủ (chỉ xem tại đây)
									</span>
									<h3 className="mt-2 font-semibold text-base">
										{selectedItem.title}
									</h3>
									<p className="font-mono text-muted-foreground text-xs">
										{selectedItem.skill} · {selectedItem.part} ·{" "}
										{selectedItem.type} · ID: {selectedItem.sourceId}
									</p>
								</div>
								<Link
									to="/library/tests"
									className={buttonVariants({ variant: "outline", size: "sm" })}
								>
									<ExternalLink aria-hidden="true" className="mr-1.5 size-4" />
									Sửa tại Kho đề thi
								</Link>
							</div>
							<p className="text-muted-foreground text-sm">
								Mục này tham chiếu trực tiếp một part trong Kho đề thi
								(`library_test_part`), không sửa inline tại workspace Self Study
								Plan để tránh sai lệch đề gốc. Bạn vẫn có thể đổi ngày, thứ tự
								hoặc ghi chú buổi học ở cột trái.
							</p>
						</div>
					) : !selectedExerciseDetail &&
						selectedExerciseDetailQuery.isPending ? (
						<div className="flex items-center justify-center gap-2 py-12 text-muted-foreground text-sm">
							<Loader2 aria-hidden="true" className="size-4 animate-spin" />
							<span>Đang tải nội dung bài tập…</span>
						</div>
					) : !selectedExerciseDetail && selectedExerciseDetailQuery.isError ? (
						<div role="alert" className="space-y-2 text-destructive text-sm">
							<p>{libraryErrorMessage(selectedExerciseDetailQuery.error)}</p>
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => void selectedExerciseDetailQuery.refetch()}
							>
								Thử lại
							</Button>
						</div>
					) : selectedExerciseDetail ? (
						<div className="space-y-4">
							<div className="border-b pb-3">
								<p className="font-mono text-muted-foreground text-xs">
									Đang sửa bài tập: {selectedItem.sourceId} · Ngày{" "}
									{selectedItem.dayIndex}
								</p>
								<h2 className="font-semibold text-base">
									{selectedExerciseDetail.title}
								</h2>
							</div>

							<LibraryExerciseEditor
								key={selectedItem.clientKey}
								mode="edit"
								exerciseId={selectedItem.sourceId}
								initialExercise={selectedExerciseDetail}
								skillLocked
								onDirtyChange={setExerciseDirty}
								onSaved={({ exercise }) => {
									setDraft((prev) =>
										prev
											? {
													...prev,
													items: prev.items.map((item) =>
														item.sourceKind === "library_exercise" &&
														item.sourceId === exercise.id
															? {
																	...item,
																	title: exercise.title,
																	part: exercise.part,
																	type: exercise.type,
																	level: exercise.level,
																	status: exercise.status,
																}
															: item,
													),
												}
											: prev,
									);
									void queryClient.invalidateQueries({
										queryKey: adminLibraryPackDetailQueryKey(packId),
										refetchType: "none",
									});
								}}
							/>
						</div>
					) : null}
				</div>
			</div>

			{/* Create new exercise & auto-attach dialog */}
			<LibraryExerciseEditorDialog
				open={createDialogOpen}
				mode="create"
				defaultSkill="reading"
				onClose={() => setCreateDialogOpen(false)}
				onSaved={({ exercise }) => {
					setCreateDialogOpen(false);
					void queryClient.invalidateQueries({
						queryKey: ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
					});
					if (exercise.status !== "ready") {
						toast.info(
							"Đã tạo bài tập ở trạng thái Bản nháp. Hãy chuyển sang Sẵn sàng trước khi gắn vào lịch.",
						);
						return;
					}
					if (!draft) return;
					if (draft.items.length >= MAX_PACK_TOTAL_ITEMS) {
						toast.error(`Bộ đề tối đa ${MAX_PACK_TOTAL_ITEMS} bài.`);
						return;
					}
					const err = validateAddOrMoveDay(
						draft.items,
						addDayIndex,
						"library_exercise",
						exercise.id,
					);
					if (err) {
						toast.error(err);
						return;
					}
					const nextKey = `new-${clientKeySeqRef.current++}-${exercise.id}`;
					const maxPos = draft.items
						.filter((i) => i.dayIndex === addDayIndex)
						.reduce((m, i) => Math.max(m, i.position), -1);
					const nextItems = normalizeItemsOrder([
						...draft.items,
						{
							clientKey: nextKey,
							dayIndex: addDayIndex,
							position: maxPos + 1,
							sourceKind: "library_exercise",
							sourceId: exercise.id,
							title: exercise.title,
							skill: exercise.skill,
							part: exercise.part,
							type: exercise.type,
							level: exercise.level,
							status: exercise.status,
							note: "",
						},
					]);
					setDraft({ ...draft, items: nextItems });
					setAddDayIndex((d) => Math.min(MAX_PACK_DAYS, d + 1));
					if (!exerciseDirty) {
						setSelectedKey(nextKey);
						setMobileView("detail");
					}
					toast.success(
						`Đã gắn bài tập "${exercise.title}" vào Ngày ${addDayIndex}. Bấm "Lưu bộ đề" để lưu lịch mới.`,
					);
				}}
			/>

			{/* Delete pack confirm dialog */}
			{deleteDialogOpen && (
				<div className="fixed inset-0 z-50 flex items-center justify-center p-4">
					<button
						type="button"
						aria-label="Đóng hộp thoại xác nhận xoá"
						tabIndex={-1}
						className="absolute inset-0 cursor-default bg-black/50"
						onClick={() => setDeleteDialogOpen(false)}
					/>
					<div
						role="dialog"
						aria-modal="true"
						aria-labelledby="delete-pack-title"
						className="relative flex w-full max-w-md flex-col gap-4 rounded-xl border bg-card p-5 shadow-lg"
					>
						<div className="flex items-start gap-3">
							<AlertTriangle
								aria-hidden="true"
								className="mt-0.5 size-5 shrink-0 text-destructive"
							/>
							<div className="space-y-1">
								<h2 id="delete-pack-title" className="font-semibold text-base">
									Xoá Self Study Plan «{draft.title}»?
								</h2>
								<p className="text-muted-foreground text-sm">
									Hành động này xoá vĩnh viễn bộ đề hệ thống nếu chưa được gán
									cho lớp nào.
								</p>
							</div>
						</div>

						{deleteError && (
							<p role="alert" className="text-destructive text-sm">
								{deleteError}
							</p>
						)}

						<div className="flex justify-end gap-2">
							<Button
								type="button"
								variant="ghost"
								disabled={deletePackMutation.isPending}
								onClick={() => setDeleteDialogOpen(false)}
							>
								Huỷ
							</Button>
							<Button
								type="button"
								variant="danger"
								disabled={deletePackMutation.isPending}
								onClick={() => deletePackMutation.mutate()}
							>
								{deletePackMutation.isPending ? "Đang xoá…" : "Xác nhận xoá"}
							</Button>
						</div>
					</div>
				</div>
			)}
		</section>
	);
}
