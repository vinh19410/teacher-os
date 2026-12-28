import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	useNavigate,
	useSearch,
} from "@tanstack/react-router";
import {
	type LibraryExerciseView,
	STUDY_PACK_LEVELS,
	type StudyPackItemInput,
	type StudyPackSummaryView,
} from "@teacher-os/api/contracts";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import {
	Button,
	buttonVariants,
} from "@teacher-os/ui/components/web-kit/button";
import {
	Field,
	Input,
	Select,
	Textarea,
} from "@teacher-os/ui/components/web-kit/field";
import {
	EyeOff,
	Globe,
	Image,
	Loader2,
	Pencil,
	Plus,
	Trash2,
} from "lucide-react";
import {
	type FormEvent,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { toast } from "sonner";
import { libraryErrorMessage } from "@/components/library/library-error";
import { LibraryExerciseEditorDialog } from "@/components/library/library-exercise-editor-dialog";
import { messageLabel } from "@/components/library/part-issues";
import {
	type ImageStatusFilter,
	SelfStudyIllustrationsPanel,
} from "@/components/library/self-study-illustrations-panel";
import { isNetworkError, NETWORK_ERROR_MESSAGE } from "@/lib/network-error";
import { isHttpError } from "@/lib/query-client";
import {
	ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
	ADMIN_LIBRARY_PACKS_QUERY_KEY,
	adminLibraryExerciseDetailQueryKey,
	adminLibraryExercisesQueryOptions,
	adminLibraryPacksQueryOptions,
	createAdminLibraryExercise,
	createAdminLibraryPack,
	deleteAdminLibraryExercise,
	deleteAdminLibraryPack,
	libraryIssuesOf,
	patchAdminLibraryExerciseStatus,
} from "@/lib/repos/library";

export interface AdminPacksSearch {
	pack?: string;
	image?: ImageStatusFilter;
	q?: string;
}

function parsePacksSearch(raw: Record<string, unknown>): AdminPacksSearch {
	const pack =
		typeof raw.pack === "string" && raw.pack.trim().length > 0
			? raw.pack.trim()
			: undefined;
	const image: ImageStatusFilter | undefined =
		raw.image === "has" || raw.image === "missing" ? raw.image : undefined;
	const q =
		typeof raw.q === "string" && raw.q.trim().length > 0
			? raw.q.trim()
			: undefined;
	return {
		...(pack ? { pack } : {}),
		...(image ? { image } : {}),
		...(q ? { q } : {}),
	};
}

export const Route = createFileRoute("/_auth/library/packs/")({
	validateSearch: parsePacksSearch,
	component: AdminLibraryPacksRoute,
});

const SAMPLE_GRAMMAR_EXERCISE_JSON = JSON.stringify(
	{
		skill: "grammar",
		part: "g1",
		type: "mcq",
		title: "Grammar: Present Perfect vs Past Simple",
		band: "7.0",
		intro: "<p>Chọn đáp án đúng cho mỗi câu dưới đây.</p>",
		passage: "",
		questions: [
			{
				stem: "She ____ in London since 2018.",
				opts: ["lives", "has lived", "lived", "is living"],
				answer: "B",
				alts: "",
				pin: null,
			},
		],
		optionBank: [],
		note: "<p>Since + mốc thời gian dùng thì hiện tại hoàn thành.</p>",
		status: "ready",
	},
	null,
	2,
);

export function AdminLibraryPacksRoute() {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const searchParams = useSearch({ from: "/_auth/library/packs/" });
	const [editingExercise, setEditingExercise] =
		useState<LibraryExerciseView | null>(null);
	const [togglingExerciseId, setTogglingExerciseId] = useState<string | null>(
		null,
	);
	const [statusFailure, setStatusFailure] = useState<{
		exercise: LibraryExerciseView;
		reasons: string[];
	} | null>(null);
	const selectedPackId = searchParams.pack ?? "";
	const imageFilter: ImageStatusFilter = searchParams.image ?? "all";
	const searchQuery = searchParams.q ?? "";

	const updateSearch = useCallback(
		(next: Partial<{ pack: string; image: ImageStatusFilter; q: string }>) => {
			const mergedPack = "pack" in next ? next.pack : selectedPackId;
			const mergedImage = "image" in next ? next.image : imageFilter;
			const mergedQ = "q" in next ? next.q : searchQuery;
			const nextSearch: AdminPacksSearch = {};
			if (mergedPack && mergedPack.trim().length > 0) {
				nextSearch.pack = mergedPack.trim();
			}
			if (mergedImage && mergedImage !== "all") {
				nextSearch.image = mergedImage;
			}
			if (mergedQ && mergedQ.trim().length > 0) {
				nextSearch.q = mergedQ.trim();
			}
			void navigate({
				to: "/library/packs",
				search: nextSearch,
				replace: true,
			});
		},
		[navigate, selectedPackId, imageFilter, searchQuery],
	);

	const packsQuery = useQuery(adminLibraryPacksQueryOptions());
	const exercisesQuery = useQuery(adminLibraryExercisesQueryOptions());

	const packs = useMemo(
		() => packsQuery.data?.packs ?? [],
		[packsQuery.data?.packs],
	);
	const exercises = useMemo(
		() => exercisesQuery.data?.exercises ?? [],
		[exercisesQuery.data?.exercises],
	);

	// System study pack creation state
	const [packTitle, setPackTitle] = useState("");
	const [packDescription, setPackDescription] = useState("");
	const [packLevel, setPackLevel] = useState("");
	const [packStatus, setPackStatus] = useState<"draft" | "ready">("ready");
	const [packItemsJson, setPackItemsJson] = useState("[]");

	// Quick item adder for system pack
	const [quickDayIndex, setQuickDayIndex] = useState(1);
	const [quickExerciseId, setQuickExerciseId] = useState("");

	// Library exercise JSON creation state
	const [exerciseJson, setExerciseJson] = useState(
		SAMPLE_GRAMMAR_EXERCISE_JSON,
	);

	useEffect(() => {
		if (exercises.length === 0) {
			if (quickExerciseId !== "") setQuickExerciseId("");
			return;
		}
		if (!exercises.some((ex) => ex.id === quickExerciseId)) {
			setQuickExerciseId(exercises[0].id);
		}
	}, [exercises, quickExerciseId]);

	const createPackMutation = useMutation({
		mutationFn: createAdminLibraryPack,
		onSuccess: async () => {
			toast.success("Đã tạo Self Study Plan hệ thống.");
			setPackTitle("");
			setPackDescription("");
			setPackLevel("");
			setPackItemsJson("[]");
			await queryClient.invalidateQueries({
				queryKey: ADMIN_LIBRARY_PACKS_QUERY_KEY,
			});
		},
		onError: (err) => {
			if (isHttpError(err) && err.status === 401) return;
			toast.error(
				isNetworkError(err)
					? NETWORK_ERROR_MESSAGE
					: "Không thể tạo Self Study Plan hệ thống. Kiểm tra lại dữ liệu.",
			);
		},
	});

	const deletePackMutation = useMutation({
		mutationFn: deleteAdminLibraryPack,
		onSuccess: (_res, packId) => {
			toast.success("Đã xoá Self Study Plan hệ thống.");
			if (selectedPackId === packId) {
				updateSearch({ pack: "" });
			}
			queryClient.setQueryData<{ packs: StudyPackSummaryView[] }>(
				ADMIN_LIBRARY_PACKS_QUERY_KEY,
				(prev) =>
					prev ? { packs: prev.packs.filter((p) => p.id !== packId) } : prev,
			);
			void queryClient.invalidateQueries({
				queryKey: ADMIN_LIBRARY_PACKS_QUERY_KEY,
				refetchType: "none",
			});
		},
		onError: (err) => {
			if (isHttpError(err) && err.status === 401) return;
			if (isHttpError(err) && err.status === 409 && !err.code) {
				toast.error("Không thể xoá bộ đề đang được gán cho lớp học.");
				return;
			}
			toast.error(
				isNetworkError(err)
					? NETWORK_ERROR_MESSAGE
					: "Không thể xoá Self Study Plan hệ thống.",
			);
		},
	});

	const createExerciseMutation = useMutation({
		mutationFn: createAdminLibraryExercise,
		onSuccess: async () => {
			toast.success("Đã tạo bài tập thư viện.");
			await queryClient.invalidateQueries({
				queryKey: ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
			});
		},
		onError: (err) => {
			if (isHttpError(err) && err.status === 401) return;
			toast.error(
				isNetworkError(err)
					? NETWORK_ERROR_MESSAGE
					: "Không thể tạo bài tập thư viện. Kiểm tra lại JSON.",
			);
		},
	});

	const deleteExerciseMutation = useMutation({
		mutationFn: deleteAdminLibraryExercise,
		onSuccess: (_res, exerciseId) => {
			toast.success("Đã xoá bài tập thư viện.");
			setStatusFailure((current) =>
				current?.exercise.id === exerciseId ? null : current,
			);
			queryClient.setQueryData<{ exercises: LibraryExerciseView[] }>(
				ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
				(prev) =>
					prev
						? {
								exercises: prev.exercises.filter((ex) => ex.id !== exerciseId),
							}
						: prev,
			);
			void queryClient.invalidateQueries({
				queryKey: ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
				refetchType: "none",
			});
		},
		onError: (err) => {
			if (isHttpError(err) && err.status === 401) return;
			if (isHttpError(err) && err.status === 409 && !err.code) {
				toast.error("Không thể xoá bài tập đang nằm trong bộ đề.");
				return;
			}
			toast.error(
				isNetworkError(err)
					? NETWORK_ERROR_MESSAGE
					: "Không thể xoá bài tập thư viện.",
			);
		},
	});

	const toggleExerciseStatusMutation = useMutation({
		mutationFn: ({
			exercise,
			status,
		}: {
			exercise: LibraryExerciseView;
			status: "draft" | "ready";
		}) => patchAdminLibraryExerciseStatus(exercise.id, status),
		onMutate: ({ exercise }) => {
			setTogglingExerciseId(exercise.id);
			setStatusFailure(null);
		},
		onSuccess: (res, { status }) => {
			queryClient.setQueryData<{ exercises: LibraryExerciseView[] }>(
				ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
				(prev) =>
					prev
						? {
								exercises: prev.exercises.map((item) =>
									item.id === res.exercise.id ? res.exercise : item,
								),
							}
						: prev,
			);
			queryClient.setQueryData<{ exercise: LibraryExerciseView }>(
				adminLibraryExerciseDetailQueryKey(res.exercise.id),
				{ exercise: res.exercise },
			);
			void queryClient.invalidateQueries({
				queryKey: ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
				refetchType: "none",
			});
			setEditingExercise((current) =>
				current?.id === res.exercise.id ? res.exercise : current,
			);
			toast.success(
				status === "ready"
					? "Đã chuyển bài tập sang Sẵn sàng."
					: "Đã hạ bài tập về bản nháp.",
			);
		},
		onError: (err, { exercise }) => {
			const issues = libraryIssuesOf(err);
			if (issues && issues.length > 0) {
				const reasons = issues.map((issue) => {
					const translated = messageLabel(issue.message) ?? issue.message;
					return issue.path ? `${issue.path}: ${translated}` : translated;
				});
				setStatusFailure({ exercise, reasons });
			}
			toast.error(libraryErrorMessage(err));
		},
		onSettled: () => {
			setTogglingExerciseId(null);
		},
	});

	function handleAppendExerciseToPackJson() {
		if (!quickExerciseId) {
			toast.error("Chưa chọn bài tập thư viện.");
			return;
		}
		try {
			const parsed: unknown = JSON.parse(packItemsJson);
			const current = Array.isArray(parsed) ? parsed : [];
			const next: StudyPackItemInput[] = [
				...current,
				{
					dayIndex: quickDayIndex,
					sourceKind: "library_exercise",
					sourceId: quickExerciseId,
					note: "",
				},
			];
			setPackItemsJson(JSON.stringify(next, null, 2));
			setQuickDayIndex((d) => d + 1);
		} catch {
			toast.error("JSON danh sách bài chưa hợp lệ.");
		}
	}

	function handleCreatePack(event: FormEvent) {
		event.preventDefault();
		if (!packTitle.trim()) {
			toast.error("Nhập tiêu đề Self Study Plan hệ thống.");
			return;
		}
		let parsedItems: unknown;
		try {
			parsedItems = JSON.parse(packItemsJson);
		} catch {
			toast.error("JSON danh sách bài tập không hợp lệ.");
			return;
		}
		createPackMutation.mutate({
			title: packTitle.trim(),
			description: packDescription.trim(),
			...(packLevel ? { level: packLevel } : {}),
			status: packStatus,
			items: parsedItems,
		});
	}

	function handleCreateExercise(event: FormEvent) {
		event.preventDefault();
		let parsed: unknown;
		try {
			parsed = JSON.parse(exerciseJson);
		} catch {
			toast.error("JSON bài tập không hợp lệ.");
			return;
		}
		createExerciseMutation.mutate(parsed);
	}

	return (
		<section
			aria-label="Self Study Plan hệ thống"
			className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-6"
		>
			<div>
				<Link
					to="/library/tests"
					className={backButtonVariants({ className: "mb-4" })}
				>
					<BackButtonIcon />
					Thư viện đề
				</Link>
				<h1 className="font-semibold text-xl">
					Self Study Plan &amp; Bài tập thư viện hệ thống
				</h1>
				<p className="text-muted-foreground text-sm">
					Quản lý ảnh minh hoạ Reading, bài tập lẻ (Reading, Listening, Grammar,
					Vocabulary) và Self Study Plan mẫu dùng chung cho toàn hệ thống.
				</p>
			</div>

			<SelfStudyIllustrationsPanel
				packs={packs}
				exercises={exercises}
				exercisesLoading={exercisesQuery.isPending}
				exercisesError={exercisesQuery.isError}
				onRetryExercises={() => void exercisesQuery.refetch()}
				selectedPackId={selectedPackId}
				imageFilter={imageFilter}
				searchQuery={searchQuery}
				onPackChange={(pack) => updateSearch({ pack })}
				onImageFilterChange={(image) => updateSearch({ image })}
				onSearchQueryChange={(q) => updateSearch({ q })}
			/>

			<div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
				{/* Left: System Study Packs */}
				<div className="min-w-0 space-y-4 rounded-xl border bg-card p-5 shadow-sm">
					<h2 className="font-semibold text-base">
						Self Study Plan hệ thống ({packs.length})
					</h2>

					{packsQuery.isPending ? (
						<p className="text-muted-foreground text-sm">Đang tải…</p>
					) : packsQuery.isError ? (
						<div
							role="alert"
							className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-destructive text-sm"
						>
							<p>Không tải được danh sách Self Study Plan hệ thống.</p>
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => void packsQuery.refetch()}
							>
								Thử lại
							</Button>
						</div>
					) : packs.length === 0 ? (
						<p className="text-muted-foreground text-sm">
							Chưa có Self Study Plan hệ thống nào.
						</p>
					) : (
						<ul className="space-y-2">
							{packs.map((pack) => (
								<li
									key={pack.id}
									className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm"
								>
									<div className="min-w-0">
										<p className="font-medium text-foreground">{pack.title}</p>
										<p className="text-muted-foreground text-xs">
											{pack.level ? `${pack.level} · ` : ""}
											{pack.status === "ready" ? "Sẵn sàng" : "Nháp"} ·{" "}
											{pack.dayCount} ngày · {pack.itemCount} bài
										</p>
									</div>
									<div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
										<Link
											to="/library/packs/$packId"
											params={{ packId: pack.id }}
											className={buttonVariants({
												variant: "outline",
												size: "sm",
											})}
										>
											<Pencil className="size-3.5" />
											Chỉnh sửa
										</Link>
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={() => {
												updateSearch({ pack: pack.id });
												document
													.getElementById("self-study-illustrations-workspace")
													?.scrollIntoView?.({
														behavior: "smooth",
														block: "start",
													});
											}}
										>
											<Image className="size-3.5" />
											Ảnh bài đọc
										</Button>
										<Button
											type="button"
											variant="danger"
											size="sm"
											disabled={deletePackMutation.isPending}
											onClick={() => deletePackMutation.mutate(pack.id)}
										>
											<Trash2 className="size-3.5" />
											Xoá
										</Button>
									</div>
								</li>
							))}
						</ul>
					)}

					<form onSubmit={handleCreatePack} className="space-y-3 border-t pt-4">
						<h3 className="font-medium text-sm">
							Tạo Self Study Plan hệ thống mới
						</h3>
						<Field
							label="Tiêu đề Self Study Plan"
							required
							htmlFor="admin-pack-title"
						>
							<Input
								id="admin-pack-title"
								value={packTitle}
								onChange={(e) => setPackTitle(e.target.value)}
								placeholder="Ví dụ: Lộ trình 7 ngày Grammar nền tảng"
							/>
						</Field>
						<Field label="Mô tả" htmlFor="admin-pack-desc">
							<Input
								id="admin-pack-desc"
								value={packDescription}
								onChange={(e) => setPackDescription(e.target.value)}
								placeholder="Mô tả ngắn gọn"
							/>
						</Field>
						<Field label="Trình độ (tuỳ chọn)" htmlFor="admin-pack-level">
							<Select
								id="admin-pack-level"
								value={packLevel}
								onChange={(e) => setPackLevel(e.target.value)}
							>
								<option value="">Không gắn trình độ</option>
								{STUDY_PACK_LEVELS.map((lvl) => (
									<option key={lvl} value={lvl}>
										{lvl}
									</option>
								))}
							</Select>
						</Field>
						<Field label="Trạng thái" htmlFor="admin-pack-status">
							<Select
								id="admin-pack-status"
								value={packStatus}
								onChange={(e) =>
									setPackStatus(e.target.value as "draft" | "ready")
								}
							>
								<option value="ready">Sẵn sàng</option>
								<option value="draft">Nháp</option>
							</Select>
						</Field>

						{exercises.length > 0 && (
							<div className="space-y-2 rounded-md border bg-muted/40 p-3">
								<p className="font-medium text-xs">
									Thêm nhanh bài tập thư viện vào JSON
								</p>
								<div className="grid grid-cols-[80px_minmax(0,1fr)] gap-2">
									<Input
										type="number"
										min={1}
										aria-label="Ngày thứ"
										value={String(quickDayIndex)}
										onChange={(e) =>
											setQuickDayIndex(Number(e.target.value) || 1)
										}
									/>
									<Select
										aria-label="Chọn bài tập thư viện"
										className="w-full min-w-0"
										value={quickExerciseId}
										onChange={(e) => setQuickExerciseId(e.target.value)}
									>
										{exercises.map((ex) => (
											<option key={ex.id} value={ex.id}>
												[{ex.skill}] {ex.title}
											</option>
										))}
									</Select>
								</div>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={handleAppendExerciseToPackJson}
								>
									<Plus className="size-3.5" />
									Chèn vào danh sách ngày
								</Button>
							</div>
						)}

						<Field label="Danh sách items (JSON)" htmlFor="admin-pack-items">
							<Textarea
								id="admin-pack-items"
								rows={5}
								className="font-mono text-xs"
								value={packItemsJson}
								onChange={(e) => setPackItemsJson(e.target.value)}
							/>
						</Field>

						<Button type="submit" disabled={createPackMutation.isPending}>
							{createPackMutation.isPending
								? "Đang tạo…"
								: "Lưu Self Study Plan hệ thống"}
						</Button>
					</form>
				</div>

				{/* Right: System Library Exercises */}
				<div className="min-w-0 space-y-4 rounded-xl border bg-card p-5 shadow-sm">
					<h2 className="font-semibold text-base">
						Bài tập thư viện lẻ ({exercises.length})
					</h2>

					{statusFailure && (
						<div
							role="alert"
							className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
						>
							<p className="font-medium text-destructive">
								Chưa thể chuyển “{statusFailure.exercise.title}” sang Sẵn sàng:
							</p>
							<ul className="list-disc space-y-0.5 pl-5 text-destructive text-xs">
								{statusFailure.reasons.map((reason) => (
									<li key={reason}>{reason}</li>
								))}
							</ul>
							<div className="flex flex-wrap gap-2 pt-1">
								<Button
									type="button"
									size="sm"
									variant="outline"
									onClick={() => {
										setEditingExercise(statusFailure.exercise);
										setStatusFailure(null);
									}}
								>
									Mở chỉnh sửa
								</Button>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									onClick={() => setStatusFailure(null)}
								>
									Đóng
								</Button>
							</div>
						</div>
					)}

					{exercisesQuery.isPending ? (
						<p className="text-muted-foreground text-sm">Đang tải…</p>
					) : exercisesQuery.isError ? (
						<div
							role="alert"
							className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-destructive text-sm"
						>
							<p>Không tải được danh sách bài tập thư viện.</p>
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => void exercisesQuery.refetch()}
							>
								Thử lại
							</Button>
						</div>
					) : exercises.length === 0 ? (
						<p className="text-muted-foreground text-sm">
							Chưa có bài tập thư viện nào.
						</p>
					) : (
						<ul className="max-h-60 space-y-2 overflow-y-auto">
							{exercises.map((ex) => {
								const isToggling = togglingExerciseId === ex.id;
								return (
									<li
										key={ex.id}
										className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm"
									>
										<div className="min-w-0 flex-1">
											<div className="flex flex-wrap items-center gap-2">
												<p className="font-medium text-foreground">
													{ex.title}
												</p>
												<span
													className={
														ex.status === "ready"
															? "inline-flex whitespace-nowrap rounded-full bg-emerald-100 px-2 py-0.5 font-medium text-emerald-700 text-xs dark:bg-emerald-950 dark:text-emerald-300"
															: "inline-flex whitespace-nowrap rounded-full bg-muted px-2 py-0.5 font-medium text-muted-foreground text-xs"
													}
												>
													{ex.status === "ready" ? "Sẵn sàng" : "Nháp"}
												</span>
											</div>
											<p className="break-all font-mono text-muted-foreground text-xs">
												{ex.skill} · {ex.part}/{ex.type} · {ex.status} · ID:{" "}
												{ex.id}
											</p>
										</div>
										<div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
											<Button
												type="button"
												variant="outline"
												size="sm"
												disabled={
													isToggling || deleteExerciseMutation.isPending
												}
												className={
													ex.status === "draft"
														? "border-emerald-300 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 dark:border-emerald-800 dark:text-emerald-300 dark:hover:bg-emerald-950"
														: undefined
												}
												onClick={() =>
													toggleExerciseStatusMutation.mutate({
														exercise: ex,
														status: ex.status === "draft" ? "ready" : "draft",
													})
												}
											>
												{isToggling ? (
													<Loader2 className="size-3.5 animate-spin" />
												) : ex.status === "draft" ? (
													<Globe className="size-3.5" />
												) : (
													<EyeOff className="size-3.5" />
												)}
												{ex.status === "draft" ? "Đặt Sẵn sàng" : "Hạ về nháp"}
											</Button>
											<Button
												type="button"
												variant="outline"
												size="sm"
												onClick={() => setEditingExercise(ex)}
											>
												<Pencil className="size-3.5" />
												Chỉnh sửa
											</Button>
											<Button
												type="button"
												variant="danger"
												size="sm"
												disabled={
													isToggling || deleteExerciseMutation.isPending
												}
												onClick={() => deleteExerciseMutation.mutate(ex.id)}
											>
												<Trash2 className="size-3.5" />
												Xoá
											</Button>
										</div>
									</li>
								);
							})}
						</ul>
					)}

					<form
						onSubmit={handleCreateExercise}
						className="space-y-3 border-t pt-4"
					>
						<h3 className="font-medium text-sm">
							Nhập JSON bài tập thư viện (`library_exercise`)
						</h3>
						<Field label="Payload JSON" htmlFor="admin-exercise-json">
							<Textarea
								id="admin-exercise-json"
								rows={10}
								className="font-mono text-xs"
								value={exerciseJson}
								onChange={(e) => setExerciseJson(e.target.value)}
							/>
						</Field>
						<Button type="submit" disabled={createExerciseMutation.isPending}>
							{createExerciseMutation.isPending
								? "Đang lưu…"
								: "Tạo bài tập thư viện"}
						</Button>
					</form>
				</div>
			</div>

			<LibraryExerciseEditorDialog
				open={editingExercise !== null}
				mode="edit"
				exerciseId={editingExercise?.id}
				initialExercise={editingExercise}
				onClose={() => setEditingExercise(null)}
				onSaved={() => setEditingExercise(null)}
			/>
		</section>
	);
}
