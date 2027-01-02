import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	EXERCISE_IMAGE_CUSTOM_PROMPT_MAX_LENGTH,
	isAssignmentImageUrl,
	isExternalAssignmentImageUrl,
	isPublicLibraryImagePath,
	isReadingExerciseIllustrationEligible,
	isStudyPackImagePath,
	type LibraryExerciseView,
	type StudyPackSummaryView,
} from "@teacher-os/api/contracts";
import { collapseWhitespace, htmlToPlainText } from "@teacher-os/api/rich-text";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { ChipFilter } from "@teacher-os/ui/components/web-kit/chip-filter";
import {
	Field,
	Input,
	Select,
	Textarea,
} from "@teacher-os/ui/components/web-kit/field";
import { resolveAssignmentImageSrc } from "@teacher-os/ui/lib/study-pack-images";
import {
	AlertTriangle,
	ChevronDown,
	ChevronUp,
	ImageOff,
	ImageUp,
	Loader2,
	RefreshCw,
	Sparkles,
	Trash2,
} from "lucide-react";
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { libraryErrorMessage } from "@/components/library/library-error";
import { isHttpError, reauth } from "@/lib/query-client";
import {
	ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
	type AdminLibraryExerciseImageResult,
	adminLibraryPackDetailQueryOptions,
	generateAdminLibraryExerciseImage,
	patchAdminLibraryExerciseImage,
	uploadAdminLibraryExerciseImage,
} from "@/lib/repos/library";

export type ImageStatusFilter = "all" | "has" | "missing";

interface ActiveImageOp {
	exerciseId: string;
	kind: "generate" | "upload" | "save" | "clear";
}

interface ReadingEntry {
	exercise: LibraryExerciseView;
	dayIndices: number[];
	plainPassage: string;
}

const IMAGE_CHIP_LABELS: Record<ImageStatusFilter, string> = {
	all: "Tất cả",
	has: "Đã có ảnh",
	missing: "Chưa có ảnh",
};

const IMAGE_CHIP_OPTIONS = [
	IMAGE_CHIP_LABELS.all,
	IMAGE_CHIP_LABELS.has,
	IMAGE_CHIP_LABELS.missing,
];

function imageSourceBadge(url: string): { label: string; className: string } {
	const trimmed = url.trim();
	if (!trimmed) {
		return {
			label: "Chưa có ảnh",
			className: "border-border bg-muted text-muted-foreground",
		};
	}
	if (isPublicLibraryImagePath(trimmed)) {
		return {
			label: "Ảnh R2 / AI",
			className: "border-primary/30 bg-primary/10 text-primary",
		};
	}
	if (isStudyPackImagePath(trimmed)) {
		return {
			label: "Ảnh đóng gói sẵn",
			className: "border-border bg-secondary text-secondary-foreground",
		};
	}
	return {
		label: "Link ngoài",
		className: "border-border bg-muted text-foreground",
	};
}

function formatSyncSuffix(propagatedCount: number): string {
	return propagatedCount > 0
		? ` (đồng bộ ${propagatedCount} bài đã gán lớp)`
		: "";
}

export function SelfStudyIllustrationsPanel({
	packs,
	exercises,
	exercisesLoading,
	exercisesError,
	onRetryExercises,
	selectedPackId,
	imageFilter,
	searchQuery,
	onPackChange,
	onImageFilterChange,
	onSearchQueryChange,
}: {
	packs: StudyPackSummaryView[];
	exercises: LibraryExerciseView[];
	exercisesLoading: boolean;
	exercisesError: boolean;
	onRetryExercises: () => void;
	selectedPackId: string;
	imageFilter: ImageStatusFilter;
	searchQuery: string;
	onPackChange: (packId: string) => void;
	onImageFilterChange: (next: ImageStatusFilter) => void;
	onSearchQueryChange: (q: string) => void;
}) {
	const queryClient = useQueryClient();
	const packDetailQuery = useQuery(
		adminLibraryPackDetailQueryOptions(selectedPackId),
	);

	// Debounced search input synchronized with URL ?q=
	const [queryInput, setQueryInput] = useState(() => searchQuery);
	const lastEmittedQueryRef = useRef(searchQuery);
	const onSearchChangeRef = useRef(onSearchQueryChange);
	onSearchChangeRef.current = onSearchQueryChange;

	useEffect(() => {
		if (searchQuery !== lastEmittedQueryRef.current) {
			lastEmittedQueryRef.current = searchQuery;
			setQueryInput(searchQuery);
		}
	}, [searchQuery]);

	useEffect(() => {
		const trimmed = queryInput.trim();
		if (trimmed === lastEmittedQueryRef.current) return;
		const timer = setTimeout(() => {
			lastEmittedQueryRef.current = trimmed;
			onSearchChangeRef.current(trimmed);
		}, 300);
		return () => clearTimeout(timer);
	}, [queryInput]);

	const eligibleExercises = useMemo(
		() =>
			exercises.filter((ex) =>
				isReadingExerciseIllustrationEligible({
					skill: ex.skill,
					type: ex.type,
					questions: ex.questions,
				}),
			),
		[exercises],
	);

	const scopedEntries = useMemo<ReadingEntry[]>(() => {
		const byId = new Map(eligibleExercises.map((ex) => [ex.id, ex]));
		const toEntry = (
			exercise: LibraryExerciseView,
			dayIndices: number[],
		): ReadingEntry => ({
			exercise,
			dayIndices,
			plainPassage: collapseWhitespace(htmlToPlainText(exercise.passage)),
		});

		if (selectedPackId) {
			if (!packDetailQuery.data?.pack) return [];
			const orderedIds: string[] = [];
			const daysBySourceId = new Map<string, number[]>();
			const sortedItems = [...packDetailQuery.data.pack.items].sort(
				(a, b) => a.dayIndex - b.dayIndex || a.position - b.position,
			);
			for (const item of sortedItems) {
				if (item.sourceKind !== "library_exercise") continue;
				if (!byId.has(item.sourceId)) continue;
				const days = daysBySourceId.get(item.sourceId);
				if (days) {
					if (!days.includes(item.dayIndex)) {
						days.push(item.dayIndex);
					}
				} else {
					orderedIds.push(item.sourceId);
					daysBySourceId.set(item.sourceId, [item.dayIndex]);
				}
			}
			return orderedIds.flatMap((id) => {
				const ex = byId.get(id);
				if (!ex) return [];
				return [toEntry(ex, daysBySourceId.get(id) ?? [])];
			});
		}

		return eligibleExercises.map((ex) => toEntry(ex, []));
	}, [eligibleExercises, selectedPackId, packDetailQuery.data?.pack]);

	const searchMatchedEntries = useMemo(() => {
		const term = searchQuery.trim().toLowerCase();
		if (!term) return scopedEntries;
		return scopedEntries.filter(
			(entry) =>
				entry.exercise.title.toLowerCase().includes(term) ||
				entry.exercise.id.toLowerCase().includes(term) ||
				entry.plainPassage.toLowerCase().includes(term),
		);
	}, [scopedEntries, searchQuery]);

	const imageCounts = useMemo(() => {
		let hasCount = 0;
		let missingCount = 0;
		for (const entry of searchMatchedEntries) {
			if (entry.exercise.imageUrl.trim().length > 0) {
				hasCount += 1;
			} else {
				missingCount += 1;
			}
		}
		return {
			[IMAGE_CHIP_LABELS.all]: searchMatchedEntries.length,
			[IMAGE_CHIP_LABELS.has]: hasCount,
			[IMAGE_CHIP_LABELS.missing]: missingCount,
		};
	}, [searchMatchedEntries]);

	const filteredEntries = useMemo(() => {
		if (imageFilter === "all") return searchMatchedEntries;
		if (imageFilter === "has") {
			return searchMatchedEntries.filter(
				(entry) => entry.exercise.imageUrl.trim().length > 0,
			);
		}
		return searchMatchedEntries.filter(
			(entry) => entry.exercise.imageUrl.trim().length === 0,
		);
	}, [searchMatchedEntries, imageFilter]);

	const [selectedExerciseId, setSelectedExerciseId] = useState<string>("");
	useEffect(() => {
		if (filteredEntries.length === 0) {
			if (selectedExerciseId !== "") setSelectedExerciseId("");
			return;
		}
		if (
			!filteredEntries.some((entry) => entry.exercise.id === selectedExerciseId)
		) {
			setSelectedExerciseId(filteredEntries[0]?.exercise.id ?? "");
		}
	}, [filteredEntries, selectedExerciseId]);

	const selectedEntry = useMemo(
		() =>
			filteredEntries.find(
				(entry) => entry.exercise.id === selectedExerciseId,
			) ??
			filteredEntries[0] ??
			null,
		[filteredEntries, selectedExerciseId],
	);
	const selectedExercise = selectedEntry?.exercise ?? null;

	// Track selected ID via ref so async completions never clobber another exercise's draft
	const selectedExerciseIdRef = useRef<string | null>(
		selectedExercise?.id ?? null,
	);
	selectedExerciseIdRef.current = selectedExercise?.id ?? null;

	const [manualUrl, setManualUrl] = useState("");
	const [customPrompt, setCustomPrompt] = useState("");
	const [passageExpanded, setPassageExpanded] = useState(false);
	const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
	const [opError, setOpError] = useState<string | null>(null);
	const [activeOp, setActiveOp] = useState<ActiveImageOp | null>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);

	const prevSyncedIdRef = useRef<string>("");
	const prevSyncedUrlRef = useRef<string>("");
	useEffect(() => {
		const id = selectedExercise?.id ?? "";
		const url = selectedExercise?.imageUrl ?? "";
		if (id !== prevSyncedIdRef.current) {
			prevSyncedIdRef.current = id;
			prevSyncedUrlRef.current = url;
			setManualUrl(url);
			setCustomPrompt("");
			setPassageExpanded(false);
			setFailedImageUrl(null);
			setOpError(null);
			return;
		}
		if (url !== prevSyncedUrlRef.current) {
			prevSyncedUrlRef.current = url;
			setManualUrl(url);
			setFailedImageUrl(null);
			setOpError(null);
		}
	}, [selectedExercise?.id, selectedExercise?.imageUrl]);

	function applyImageMutationSuccess(
		res: AdminLibraryExerciseImageResult,
		successPrefix: string,
		clearCustomPromptOnMatch: boolean,
	) {
		queryClient.setQueryData<{ exercises: LibraryExerciseView[] }>(
			ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
			(prev) =>
				prev
					? {
							exercises: prev.exercises.map((ex) =>
								ex.id === res.exercise.id ? res.exercise : ex,
							),
						}
					: prev,
		);
		void queryClient.invalidateQueries({
			queryKey: ADMIN_LIBRARY_EXERCISES_QUERY_KEY,
			refetchType: "none",
		});

		if (selectedExerciseIdRef.current === res.exercise.id) {
			prevSyncedUrlRef.current = res.exercise.imageUrl;
			setManualUrl(res.exercise.imageUrl);
			setFailedImageUrl(null);
			setOpError(null);
			if (clearCustomPromptOnMatch) {
				setCustomPrompt("");
			}
		}
		toast.success(`${successPrefix}${formatSyncSuffix(res.propagatedCount)}.`);
	}

	async function handleGenerateAi() {
		if (!selectedExercise || activeOp) return;
		const targetId = selectedExercise.id;
		const hasExisting = selectedExercise.imageUrl.trim().length > 0;
		const trimmedPrompt = customPrompt.trim();
		setOpError(null);
		setActiveOp({ exerciseId: targetId, kind: "generate" });
		try {
			const res = await generateAdminLibraryExerciseImage(targetId, {
				...(trimmedPrompt ? { prompt: trimmedPrompt } : {}),
				force: hasExisting,
			});
			applyImageMutationSuccess(
				res,
				hasExisting ? "Đã tạo lại ảnh minh hoạ AI" : "Đã tạo ảnh minh hoạ AI",
				true,
			);
		} catch (error) {
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			const msg = libraryErrorMessage(error);
			if (selectedExerciseIdRef.current === targetId) {
				setOpError(msg);
			}
			toast.error(msg);
		} finally {
			setActiveOp(null);
		}
	}

	async function handleUploadFile(event: ChangeEvent<HTMLInputElement>) {
		const file = event.target.files?.[0];
		event.target.value = "";
		if (!file || !selectedExercise || activeOp) return;
		const targetId = selectedExercise.id;
		setOpError(null);
		setActiveOp({ exerciseId: targetId, kind: "upload" });
		try {
			const res = await uploadAdminLibraryExerciseImage(targetId, file);
			applyImageMutationSuccess(res, "Đã tải ảnh minh hoạ lên", false);
		} catch (error) {
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			const msg = libraryErrorMessage(error);
			if (selectedExerciseIdRef.current === targetId) {
				setOpError(msg);
			}
			toast.error(msg);
		} finally {
			setActiveOp(null);
		}
	}

	async function handleSaveManualUrl() {
		if (!selectedExercise || activeOp) return;
		const trimmed = manualUrl.trim();
		if (trimmed !== "" && !isAssignmentImageUrl(trimmed)) return;
		const targetId = selectedExercise.id;
		setOpError(null);
		setActiveOp({ exerciseId: targetId, kind: "save" });
		try {
			const res = await patchAdminLibraryExerciseImage(targetId, trimmed);
			applyImageMutationSuccess(res, "Đã cập nhật ảnh minh hoạ", false);
		} catch (error) {
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			const msg = libraryErrorMessage(error);
			if (selectedExerciseIdRef.current === targetId) {
				setOpError(msg);
			}
			toast.error(msg);
		} finally {
			setActiveOp(null);
		}
	}

	async function handleClearImage() {
		if (!selectedExercise || activeOp) return;
		const targetId = selectedExercise.id;
		setOpError(null);
		setActiveOp({ exerciseId: targetId, kind: "clear" });
		try {
			const res = await patchAdminLibraryExerciseImage(targetId, "");
			applyImageMutationSuccess(res, "Đã xoá ảnh minh hoạ", false);
		} catch (error) {
			if (isHttpError(error) && error.status === 401) {
				reauth();
				return;
			}
			const msg = libraryErrorMessage(error);
			if (selectedExerciseIdRef.current === targetId) {
				setOpError(msg);
			}
			toast.error(msg);
		} finally {
			setActiveOp(null);
		}
	}

	const rawUrl = selectedExercise?.imageUrl.trim() ?? "";
	const resolvedPreviewSrc = resolveAssignmentImageSrc(rawUrl);
	const isExternalOrR2 =
		isExternalAssignmentImageUrl(rawUrl) || isPublicLibraryImagePath(rawUrl);
	const previewBroken =
		rawUrl.length > 0 &&
		(!resolvedPreviewSrc || failedImageUrl === resolvedPreviewSrc);
	const sourceBadge = imageSourceBadge(rawUrl);

	const trimmedManualUrl = manualUrl.trim();
	const manualUrlValid =
		trimmedManualUrl === "" || isAssignmentImageUrl(trimmedManualUrl);
	const manualUrlChanged =
		selectedExercise !== null && trimmedManualUrl !== rawUrl;
	const busy = activeOp !== null;
	const busyWithOther =
		activeOp !== null &&
		selectedExercise !== null &&
		activeOp.exerciseId !== selectedExercise.id;

	return (
		<div
			id="self-study-illustrations-workspace"
			className="space-y-4 rounded-xl border bg-card p-5 shadow-sm"
		>
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<h2 className="font-semibold text-base">
						Ảnh minh hoạ bài Reading (Self Study)
					</h2>
					<p className="text-muted-foreground text-sm">
						Chỉnh sửa, tải ảnh lên hoặc tạo ảnh minh hoạ AI (16:9) cho từng bài
						Reading không phải diagram. Thay đổi tự động đồng bộ sang các lớp đã
						gán chưa tuỳ biến ảnh riêng.
					</p>
				</div>
				<p
					aria-live="polite"
					className="text-muted-foreground text-xs tabular-nums"
				>
					Hiển thị {filteredEntries.length} / {scopedEntries.length} bài Reading
					đủ điều kiện
				</p>
			</div>

			{/* Filters */}
			<div className="grid grid-cols-1 items-end gap-3 rounded-lg border bg-muted/30 p-3.5 md:grid-cols-[minmax(220px,280px)_minmax(0,1fr)]">
				<Field label="Bộ Self Study Plan" htmlFor="self-study-pack-filter">
					<Select
						id="self-study-pack-filter"
						aria-label="Lọc theo bộ Self Study Plan"
						className="w-full min-w-0"
						value={selectedPackId}
						onChange={(e) => onPackChange(e.target.value)}
					>
						<option value="">
							Tất cả bài Reading ({eligibleExercises.length})
						</option>
						{packs.map((pack) => (
							<option key={pack.id} value={pack.id}>
								{pack.title}
							</option>
						))}
					</Select>
				</Field>
				<Field label="Tìm kiếm bài đọc" htmlFor="self-study-image-search">
					<Input
						id="self-study-image-search"
						data-testid="self-study-image-search"
						type="search"
						maxLength={120}
						value={queryInput}
						onChange={(e) => setQueryInput(e.target.value)}
						placeholder="Tìm theo tiêu đề, ID bài hoặc đoạn đọc…"
					/>
				</Field>
				<div className="md:col-span-2">
					<ChipFilter
						options={IMAGE_CHIP_OPTIONS}
						value={IMAGE_CHIP_LABELS[imageFilter]}
						onChange={(label) => {
							if (label === IMAGE_CHIP_LABELS.has) {
								onImageFilterChange("has");
							} else if (label === IMAGE_CHIP_LABELS.missing) {
								onImageFilterChange("missing");
							} else {
								onImageFilterChange("all");
							}
						}}
						ariaLabel="Lọc theo trạng thái ảnh minh hoạ"
						counts={imageCounts}
					/>
				</div>
			</div>

			{selectedPackId && packDetailQuery.isError && (
				<div
					role="alert"
					className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-destructive text-sm"
				>
					<span>
						Không tải được danh sách bài trong bộ Self Study Plan đã chọn.
					</span>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => void packDetailQuery.refetch()}
					>
						<RefreshCw className="size-3.5" />
						Thử lại
					</Button>
				</div>
			)}

			{exercisesLoading || (selectedPackId && packDetailQuery.isPending) ? (
				<div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
					<div className="h-80 animate-pulse rounded-lg bg-muted" />
					<div className="h-80 animate-pulse rounded-lg bg-muted" />
				</div>
			) : exercisesError || (selectedPackId && packDetailQuery.isError) ? (
				selectedPackId && packDetailQuery.isError ? null : (
					<div
						role="alert"
						className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-destructive text-sm"
					>
						<p>Không tải được danh sách bài tập Reading.</p>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={onRetryExercises}
						>
							Thử lại
						</Button>
					</div>
				)
			) : filteredEntries.length === 0 ? (
				<div className="rounded-lg border border-dashed bg-muted/20 p-8 text-center text-muted-foreground text-sm">
					Không có bài Reading đủ điều kiện khớp bộ lọc hiện tại.
				</div>
			) : (
				<div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
					{/* Master list */}
					<div className="max-h-[640px] min-w-0 space-y-2 overflow-y-auto pr-1">
						{filteredEntries.map((entry) => {
							const ex = entry.exercise;
							const isSelected = selectedExercise?.id === ex.id;
							const thumbSrc = resolveAssignmentImageSrc(ex.imageUrl);
							const exHasImage = ex.imageUrl.trim().length > 0;
							const isRunning = activeOp?.exerciseId === ex.id;
							return (
								<button
									key={ex.id}
									type="button"
									data-testid={`self-study-exercise-item-${ex.id}`}
									aria-pressed={isSelected}
									onClick={() => setSelectedExerciseId(ex.id)}
									className={`flex w-full items-start gap-3 rounded-lg border p-2.5 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 ${
										isSelected
											? "border-primary bg-primary/5"
											: "border-border bg-background hover:bg-accent/60"
									}`}
								>
									<div className="relative aspect-[16/9] w-20 shrink-0 overflow-hidden rounded border bg-muted">
										{thumbSrc ? (
											<img
												src={thumbSrc}
												alt=""
												aria-hidden="true"
												loading="lazy"
												referrerPolicy={
													isExternalAssignmentImageUrl(ex.imageUrl) ||
													isPublicLibraryImagePath(ex.imageUrl)
														? "no-referrer"
														: undefined
												}
												className="h-full w-full object-cover"
											/>
										) : (
											<div className="flex h-full w-full items-center justify-center text-muted-foreground">
												<ImageOff className="size-4" aria-hidden="true" />
											</div>
										)}
									</div>
									<div className="min-w-0 flex-1 space-y-1">
										<p className="line-clamp-2 font-medium text-foreground text-sm leading-snug">
											{ex.title}
										</p>
										<div className="flex flex-wrap items-center gap-1.5 text-[11px]">
											{entry.dayIndices.length > 0 && (
												<span className="rounded border bg-background px-1.5 py-0.5 font-medium text-foreground tabular-nums">
													Buổi {entry.dayIndices.join(", ")}
												</span>
											)}
											<span
												className={`rounded border px-1.5 py-0.5 font-medium ${
													exHasImage
														? "border-primary/30 bg-primary/10 text-primary"
														: "border-border bg-muted text-muted-foreground"
												}`}
											>
												{exHasImage ? "Đã có ảnh" : "Chưa có ảnh"}
											</span>
											{isRunning && (
												<span className="inline-flex items-center gap-1 rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 font-medium text-primary">
													<Loader2 className="size-3 animate-spin" />
													Đang xử lý…
												</span>
											)}
										</div>
									</div>
								</button>
							);
						})}
					</div>

					{/* Detail editor */}
					{selectedExercise && (
						<div className="min-w-0 space-y-4 rounded-lg border bg-background p-4 sm:p-5">
							<header className="space-y-2 border-b pb-3">
								<div className="flex flex-wrap items-center gap-2 text-xs">
									<span className="rounded border bg-secondary px-2 py-0.5 font-medium text-secondary-foreground">
										Reading · {selectedExercise.part}/{selectedExercise.type}
									</span>
									{selectedExercise.band && (
										<span className="rounded border bg-background px-2 py-0.5 text-muted-foreground">
											Band {selectedExercise.band}
										</span>
									)}
									{selectedEntry && selectedEntry.dayIndices.length > 0 && (
										<span className="rounded border bg-background px-2 py-0.5 font-medium text-foreground tabular-nums">
											Buổi {selectedEntry.dayIndices.join(", ")}
										</span>
									)}
									<span
										className={`rounded border px-2 py-0.5 font-medium ${sourceBadge.className}`}
									>
										{sourceBadge.label}
									</span>
								</div>
								<h3 className="font-semibold text-base text-foreground">
									{selectedExercise.title}
								</h3>
								<p className="break-all font-mono text-muted-foreground text-xs">
									ID: {selectedExercise.id}
								</p>
								{selectedEntry?.plainPassage && (
									<div className="pt-1">
										<p
											className={`text-muted-foreground text-xs leading-relaxed ${
												passageExpanded ? "" : "line-clamp-3"
											}`}
										>
											{selectedEntry.plainPassage}
										</p>
										{selectedEntry.plainPassage.length > 180 && (
											<button
												type="button"
												aria-expanded={passageExpanded}
												onClick={() => setPassageExpanded((prev) => !prev)}
												className="mt-1 -ml-1.5 inline-flex min-h-7 items-center gap-1 rounded-sm px-1.5 py-1 font-medium text-primary text-xs outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
											>
												{passageExpanded ? (
													<>
														<ChevronUp
															aria-hidden="true"
															className="size-3.5"
														/>
														Thu gọn đoạn đọc
													</>
												) : (
													<>
														<ChevronDown
															aria-hidden="true"
															className="size-3.5"
														/>
														Xem đoạn đọc
													</>
												)}
											</button>
										)}
									</div>
								)}
							</header>

							{busyWithOther && (
								<div
									role="status"
									className="flex items-center gap-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-primary text-xs"
								>
									<Loader2 className="size-3.5 shrink-0 animate-spin" />
									<span>
										Đang xử lý ảnh cho bài khác — vui lòng chờ hoàn tất trước
										khi thao tác tiếp.
									</span>
								</div>
							)}

							{/* 16:9 Live preview */}
							<div className="space-y-2">
								<p className="font-medium text-foreground text-xs">
									Xem trước ảnh minh hoạ (16:9)
								</p>
								{rawUrl === "" ? (
									<div className="flex aspect-[16/9] w-full max-w-[540px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-muted/30 p-4 text-center text-muted-foreground text-xs">
										<ImageOff className="size-6" aria-hidden="true" />
										<span>
											Chưa có ảnh minh hoạ — dùng Tạo ảnh AI hoặc Tải ảnh từ
											máy.
										</span>
									</div>
								) : previewBroken ? (
									<div
										role="alert"
										className="flex aspect-[16/9] w-full max-w-[540px] flex-col items-center justify-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-center text-destructive text-xs"
									>
										<AlertTriangle className="size-5" aria-hidden="true" />
										<span>
											Ảnh không tải được hoặc đường dẫn chưa hợp lệ — hãy tạo
											ảnh AI mới, tải ảnh lên hoặc kiểm tra lại link.
										</span>
									</div>
								) : (
									<figure
										data-testid="admin-exercise-illustration-preview"
										className="w-full max-w-[540px] overflow-hidden rounded-lg border border-border bg-muted/30"
									>
										<img
											src={resolvedPreviewSrc}
											alt={selectedExercise.title}
											referrerPolicy={
												isExternalOrR2 ? "no-referrer" : undefined
											}
											onError={() => setFailedImageUrl(resolvedPreviewSrc)}
											className="aspect-[16/9] w-full object-cover dark:brightness-95"
										/>
									</figure>
								)}
							</div>

							{opError && (
								<p
									role="alert"
									className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-destructive text-xs"
								>
									{opError}
								</p>
							)}

							{/* Section A: GLM AI generation */}
							<div className="space-y-3 rounded-lg border bg-muted/20 p-3.5">
								<Field
									label="Gợi ý mô tả ảnh AI (tuỳ chọn)"
									htmlFor="exercise-image-ai-prompt"
									help={`Tối đa ${EXERCISE_IMAGE_CUSTOM_PROMPT_MAX_LENGTH} ký tự. Để trống để AI tự minh hoạ theo tiêu đề và đoạn đọc.`}
								>
									<Textarea
										id="exercise-image-ai-prompt"
										data-testid="exercise-image-ai-prompt"
										rows={2}
										maxLength={EXERCISE_IMAGE_CUSTOM_PROMPT_MAX_LENGTH}
										value={customPrompt}
										onChange={(e) => setCustomPrompt(e.target.value)}
										placeholder="Ví dụ: Warm editorial illustration of a sunlit train crossing an Italian valley…"
									/>
								</Field>
								<div className="flex flex-wrap items-center gap-2">
									<Button
										type="button"
										data-testid="exercise-image-ai-generate"
										disabled={busy}
										onClick={() => void handleGenerateAi()}
									>
										{activeOp?.kind === "generate" &&
										activeOp.exerciseId === selectedExercise.id ? (
											<>
												<Loader2 className="size-4 animate-spin" />
												Đang tạo ảnh AI…
											</>
										) : (
											<>
												<Sparkles className="size-4" />
												{rawUrl ? "Tạo lại ảnh AI" : "Tạo ảnh AI"}
											</>
										)}
									</Button>

									<input
										ref={fileInputRef}
										type="file"
										accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
										data-testid="exercise-image-file-input"
										className="sr-only"
										disabled={busy}
										onChange={(e) => void handleUploadFile(e)}
									/>
									<Button
										type="button"
										variant="outline"
										disabled={busy}
										onClick={() => fileInputRef.current?.click()}
									>
										<ImageUp className="size-4" />
										{activeOp?.kind === "upload" &&
										activeOp.exerciseId === selectedExercise.id
											? "Đang tải lên…"
											: "Tải ảnh từ máy"}
									</Button>
								</div>
							</div>

							{/* Section B: Manual URL + Clear */}
							<div className="space-y-2.5 border-t pt-3">
								<Field
									label="Link ảnh minh hoạ"
									htmlFor="exercise-image-url-input"
									error={
										!manualUrlValid
											? "Link phải bắt đầu bằng https://, /public/library-images/... hoặc /study-pack-images/..."
											: undefined
									}
								>
									<Input
										id="exercise-image-url-input"
										data-testid="exercise-image-url-input"
										value={manualUrl}
										onChange={(e) => setManualUrl(e.target.value)}
										placeholder="https://... hoặc /study-pack-images/..."
									/>
								</Field>
								<div className="flex flex-wrap items-center gap-2">
									<Button
										type="button"
										variant="outline"
										size="sm"
										data-testid="exercise-image-url-save"
										disabled={busy || !manualUrlChanged || !manualUrlValid}
										onClick={() => void handleSaveManualUrl()}
									>
										{activeOp?.kind === "save" &&
										activeOp.exerciseId === selectedExercise.id
											? "Đang lưu…"
											: "Lưu link ảnh"}
									</Button>
									{rawUrl && (
										<Button
											type="button"
											variant="danger"
											size="sm"
											data-testid="exercise-image-clear"
											disabled={busy}
											onClick={() => void handleClearImage()}
										>
											<Trash2 className="size-3.5" />
											{activeOp?.kind === "clear" &&
											activeOp.exerciseId === selectedExercise.id
												? "Đang xoá…"
												: "Xoá ảnh"}
										</Button>
									)}
								</div>
							</div>
						</div>
					)}
				</div>
			)}
		</div>
	);
}
