import type {
	VocabLibraryCourse,
	VocabLibraryDeck,
} from "@teacher-os/api/contracts";
import { BackButton } from "@teacher-os/ui/components/back-button";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Tabs } from "@/components/ui/tabs";
import { useData } from "@/lib/data-store";
import { getApiBaseUrl } from "@/lib/repos/api-base-url";
import {
	isVocabDeckOversized,
	MAX_VOCAB_CLONE_STATEMENTS_PER_BATCH,
	splitVocabCloneBatches,
} from "./vocab-clone-batches";
import {
	buildTargetVocabDeckProvenance,
	isVocabDeckAlreadyInTarget,
} from "./vocab-deck-folders";
import { VocabTeacherDecksTab } from "./vocab-teacher-decks-tab";

const SEARCH_DEBOUNCE_MS = 300;

type DialogTab = "library" | "teacher";

interface CloneProgress {
	doneDecks: number;
	totalDecks: number;
	currentBatch: number;
	totalBatches: number;
}

const DIALOG_TABS: Array<{ id: DialogTab; label: string }> = [
	{ id: "library", label: "Thư viện hệ thống" },
	{ id: "teacher", label: "Bộ từ đã tạo" },
];

/**
 * Dialog 2 tab "Thêm từ thư viện":
 * - Tab 1 ("Thư viện hệ thống"): duyệt khóa học có sẵn, chọn bài học và clone qua
 *   `clone-vocab-library-decks` với giới hạn 1 lượt (`decks <= 50`, `decks + words <= 500`).
 * - Tab 2 ("Bộ từ đã tạo"): duyệt bộ từ do giáo viên tạo ở nguồn khác, lọc theo
 *   nguồn/nhóm/tìm kiếm, chọn cộng dồn không giới hạn 500 từ và tự động chia lượt gửi
 *   tuần tự qua `clone-vocab-teacher-decks`.
 */
export function VocabLibraryDialog({
	open,
	classId = null,
	onClose,
}: {
	open: boolean;
	classId?: string | null;
	onClose: () => void;
}) {
	const { data, dispatch, refresh } = useData();
	const targetClassId = classId ?? null;
	const isHubMode = targetClassId === null;
	const existingLibraryDeckIds = useMemo(() => {
		const ids = new Set<string>();
		for (const deck of data.vocabDecks) {
			if (
				(deck.classId ?? null) === targetClassId &&
				deck.sourceLibraryDeckId
			) {
				ids.add(deck.sourceLibraryDeckId);
			}
		}
		return ids;
	}, [data.vocabDecks, targetClassId]);

	const [activeTab, setActiveTab] = useState<DialogTab>("library");
	const [step, setStep] = useState<"courses" | "decks">("courses");
	const [courses, setCourses] = useState<VocabLibraryCourse[]>([]);
	const [selectedCourse, setSelectedCourse] =
		useState<VocabLibraryCourse | null>(null);
	const [decks, setDecks] = useState<VocabLibraryDeck[]>([]);
	const [coursesLoading, setCoursesLoading] = useState(false);
	const [coursesError, setCoursesError] = useState(false);
	const [decksLoading, setDecksLoading] = useState(false);
	const [decksError, setDecksError] = useState(false);
	const [groupByCourse, setGroupByCourse] = useState(true);

	const [courseQuery, setCourseQuery] = useState("");
	const [deckQueryInput, setDeckQueryInput] = useState("");
	const [debouncedDeckQuery, setDebouncedDeckQuery] = useState("");

	const [selectedDecks, setSelectedDecks] = useState<Map<string, number>>(
		() => new Map(),
	);
	const [submitting, setSubmitting] = useState(false);
	const [cloneProgress, setCloneProgress] = useState<CloneProgress | null>(
		null,
	);
	const [statusNotice, setStatusNotice] = useState<string | null>(null);

	const coursesReqSeqRef = useRef(0);
	const decksReqSeqRef = useRef(0);
	const activeTabRef = useRef<DialogTab>(activeTab);
	const stepRef = useRef<"courses" | "decks">(step);
	const existingLibraryDeckIdsRef = useRef<ReadonlySet<string>>(
		existingLibraryDeckIds,
	);
	activeTabRef.current = activeTab;
	stepRef.current = step;
	existingLibraryDeckIdsRef.current = existingLibraryDeckIds;

	const targetTeacherDecks = useMemo(
		() =>
			data.vocabDecks.filter(
				(deck) => (deck.classId ?? null) === targetClassId,
			),
		[data.vocabDecks, targetClassId],
	);
	const teacherTargetProvenance = useMemo(
		() => buildTargetVocabDeckProvenance(targetTeacherDecks),
		[targetTeacherDecks],
	);
	const existingTeacherDeckIds = useMemo(() => {
		const ids = new Set<string>();
		for (const deck of data.vocabDecks) {
			if ((deck.classId ?? null) === targetClassId) continue;
			if (
				isVocabDeckAlreadyInTarget(deck, targetClassId, teacherTargetProvenance)
			) {
				ids.add(deck.id);
			}
		}
		return ids;
	}, [data.vocabDecks, targetClassId, teacherTargetProvenance]);

	const loadCourses = useCallback(async () => {
		const seq = ++coursesReqSeqRef.current;
		setCoursesLoading(true);
		setCoursesError(false);
		try {
			const res = await fetch(
				`${getApiBaseUrl()}/api/kernel/vocab-library/courses`,
				{ credentials: "include" },
			);
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const body = (await res.json()) as { courses: VocabLibraryCourse[] };
			if (seq !== coursesReqSeqRef.current) return;
			setCourses(body.courses ?? []);
		} catch {
			if (seq !== coursesReqSeqRef.current) return;
			setCoursesError(true);
		} finally {
			if (seq === coursesReqSeqRef.current) {
				setCoursesLoading(false);
			}
		}
	}, []);

	const loadDecks = useCallback(
		async (courseId: string, opts?: { autoSelectAvailable?: boolean }) => {
			const seq = ++decksReqSeqRef.current;
			setDecksLoading(true);
			setDecksError(false);
			try {
				const res = await fetch(
					`${getApiBaseUrl()}/api/kernel/vocab-library/courses/${courseId}/decks`,
					{ credentials: "include" },
				);
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				const body = (await res.json()) as { decks: VocabLibraryDeck[] };
				if (seq !== decksReqSeqRef.current) return;
				const loaded = body.decks ?? [];
				setDecks(loaded);
				if (
					opts?.autoSelectAvailable &&
					activeTabRef.current === "library" &&
					stepRef.current === "decks"
				) {
					const existingIds = existingLibraryDeckIdsRef.current;
					const selectable = loaded.filter(
						(d) => !existingIds.has(d.id) && !isVocabDeckOversized(d.wordCount),
					);
					setSelectedDecks(new Map(selectable.map((d) => [d.id, d.wordCount])));
					if (loaded.length > 0 && selectable.length === 0) {
						setStatusNotice(
							isHubMode
								? "Tất cả bài học trong khóa này đã có trong hub hoặc vượt giới hạn."
								: "Tất cả bài học trong khóa này đã có trong lớp hoặc vượt giới hạn.",
						);
					}
				}
			} catch {
				if (seq !== decksReqSeqRef.current) return;
				setDecksError(true);
			} finally {
				if (seq === decksReqSeqRef.current) {
					setDecksLoading(false);
				}
			}
		},
		[isHubMode],
	);

	useEffect(() => {
		if (!open) return;
		decksReqSeqRef.current += 1;
		setActiveTab("library");
		setStep("courses");
		setSelectedCourse(null);
		setDecks([]);
		setDecksLoading(false);
		setDecksError(false);
		setGroupByCourse(true);
		setCourseQuery("");
		setDeckQueryInput("");
		setDebouncedDeckQuery("");
		setSelectedDecks(new Map());
		setStatusNotice(null);
		setCloneProgress(null);
		setSubmitting(false);
		void loadCourses();
	}, [open, loadCourses]);

	// Automatically prune IDs that already arrived at destination after snapshot refresh
	useEffect(() => {
		if (!open || submitting) return;
		const blockedIds =
			activeTab === "library" ? existingLibraryDeckIds : existingTeacherDeckIds;
		if (blockedIds.size === 0) return;
		setSelectedDecks((prev) => {
			let hasBlocked = false;
			for (const id of prev.keys()) {
				if (blockedIds.has(id)) {
					hasBlocked = true;
					break;
				}
			}
			if (!hasBlocked) return prev;
			const next = new Map(prev);
			for (const id of next.keys()) {
				if (blockedIds.has(id)) next.delete(id);
			}
			return next;
		});
	}, [
		open,
		submitting,
		activeTab,
		existingLibraryDeckIds,
		existingTeacherDeckIds,
	]);

	useEffect(() => {
		if (deckQueryInput.trim().length === 0) {
			setDebouncedDeckQuery("");
			return;
		}
		const timer = window.setTimeout(() => {
			setDebouncedDeckQuery(deckQueryInput);
		}, SEARCH_DEBOUNCE_MS);
		return () => window.clearTimeout(timer);
	}, [deckQueryInput]);

	const filteredCourses = useMemo(() => {
		const q = courseQuery.trim().toLowerCase();
		if (!q) return courses;
		return courses.filter(
			(c) =>
				c.name.toLowerCase().includes(q) ||
				(c.description?.toLowerCase().includes(q) ?? false) ||
				(c.target?.toLowerCase().includes(q) ?? false),
		);
	}, [courses, courseQuery]);

	const filteredDecks = useMemo(() => {
		const q = debouncedDeckQuery.trim().toLowerCase();
		if (!q) return decks;
		return decks.filter((d) => d.title.toLowerCase().includes(q));
	}, [decks, debouncedDeckQuery]);

	const selectedCount = selectedDecks.size;
	const totalWords = useMemo(() => {
		let sum = 0;
		for (const count of selectedDecks.values()) {
			sum += count;
		}
		return sum;
	}, [selectedDecks]);

	const batchPlan = useMemo(
		() =>
			splitVocabCloneBatches(
				[...selectedDecks.entries()].map(([id, wordCount]) => ({
					id,
					wordCount,
				})),
			),
		[selectedDecks],
	);

	const overCap = batchPlan.oversizedDeckIds.length > 0;

	const selectableFilteredLibraryDecks = useMemo(
		() =>
			filteredDecks.filter(
				(d) =>
					!existingLibraryDeckIds.has(d.id) &&
					!isVocabDeckOversized(d.wordCount),
			),
		[filteredDecks, existingLibraryDeckIds],
	);

	const allFilteredLibrarySelected =
		selectableFilteredLibraryDecks.length > 0 &&
		selectableFilteredLibraryDecks.every((d) => selectedDecks.has(d.id));

	const handleRequestClose = () => {
		if (submitting) return;
		onClose();
	};

	const handleTabChange = (nextTabId: string) => {
		if (submitting) return;
		if (nextTabId !== "library" && nextTabId !== "teacher") return;
		if (nextTabId === activeTab) return;
		decksReqSeqRef.current += 1;
		setActiveTab(nextTabId);
		setDecksLoading(false);
		setSelectedDecks(new Map());
		setCloneProgress(null);
		setStatusNotice(null);
	};

	const enterCourseStep = (
		course: VocabLibraryCourse,
		autoSelectAvailable: boolean,
	) => {
		if (submitting) return;
		stepRef.current = "decks";
		setSelectedCourse(course);
		setStep("decks");
		setGroupByCourse(true);
		setDeckQueryInput("");
		setDebouncedDeckQuery("");
		setSelectedDecks(new Map());
		setStatusNotice(null);
		void loadDecks(course.id, { autoSelectAvailable });
	};

	const handleSelectCourse = (course: VocabLibraryCourse) => {
		enterCourseStep(course, false);
	};

	const handleAssignWholeCourse = (course: VocabLibraryCourse) => {
		enterCourseStep(course, true);
	};

	const handleBackToCourses = () => {
		if (submitting) return;
		decksReqSeqRef.current += 1;
		setStep("courses");
		setSelectedCourse(null);
		setDecks([]);
		setDecksLoading(false);
		setDecksError(false);
		setDeckQueryInput("");
		setDebouncedDeckQuery("");
		setSelectedDecks(new Map());
		setStatusNotice(null);
	};

	const handleToggleDeck = (deck: { id: string; wordCount: number }) => {
		if (submitting) return;
		setStatusNotice(null);
		setSelectedDecks((prev) => {
			const next = new Map(prev);
			if (next.has(deck.id)) {
				next.delete(deck.id);
			} else {
				next.set(deck.id, deck.wordCount);
			}
			return next;
		});
	};

	const handleToggleFilteredSelection = (
		items: ReadonlyArray<{ id: string; wordCount: number }>,
	) => {
		if (submitting || items.length === 0) return;
		setStatusNotice(null);
		setSelectedDecks((prev) => {
			const next = new Map(prev);
			const allSelected = items.every((item) => next.has(item.id));
			if (allSelected) {
				for (const item of items) {
					next.delete(item.id);
				}
			} else {
				for (const item of items) {
					next.set(item.id, item.wordCount);
				}
			}
			return next;
		});
	};

	const notifySuccessAndClose = (
		addedCount: number,
		dupCount: number,
		dupUnitLabel: string,
	) => {
		if (dupCount > 0) {
			toast.warning(
				isHubMode
					? `Đã thêm ${addedCount} bộ từ (${dupCount} ${dupUnitLabel} đã có trong hub từ trước).`
					: `Đã thêm ${addedCount} bộ từ (${dupCount} ${dupUnitLabel} đã có trong lớp từ trước).`,
			);
		} else {
			toast.success(
				isHubMode
					? `Đã thêm ${addedCount} bộ từ.`
					: `Đã thêm ${addedCount} bộ từ vào lớp.`,
			);
		}
		onClose();
	};

	const handleConfirmClone = async () => {
		if (selectedCount === 0 || overCap || submitting) return;
		const { batches } = batchPlan;
		if (batches.length === 0) return;

		setSubmitting(true);
		setStatusNotice(null);
		const isMultiBatch = batches.length > 1;
		const totalTargetDecks = batches.reduce(
			(sum, batch) => sum + batch.deckIds.length,
			0,
		);
		let doneDecks = 0;
		let totalAdded = 0;
		let totalSkipped = 0;
		const duplicateIds = new Set<string>();
		const remaining = new Map(selectedDecks);
		let hadUnknownOutcome = false;
		let failureKind: "definite-failure" | "outcome-unknown" | null = null;
		let failureReason: string | undefined;

		try {
			for (let i = 0; i < batches.length; i++) {
				const batch = batches[i];
				if (!batch) continue;
				if (isMultiBatch) {
					setCloneProgress({
						doneDecks,
						totalDecks: totalTargetDecks,
						currentBatch: i + 1,
						totalBatches: batches.length,
					});
				}

				const res = await dispatch(
					activeTab === "teacher"
						? {
								type: "clone-vocab-teacher-decks",
								payload: {
									classId: targetClassId,
									deckIds: batch.deckIds,
									skipDuplicates: true,
								},
							}
						: {
								type: "clone-vocab-library-decks",
								payload: {
									classId: targetClassId,
									deckIds: batch.deckIds,
									groupByCourse,
									skipDuplicates: true,
								},
							},
					{ skipRefresh: true },
				);

				if (res.kind === "committed" || res.kind === "refreshed") {
					totalAdded += res.updated ?? batch.deckIds.length;
					totalSkipped += res.skipped ?? 0;
					for (const dup of res.duplicates ?? []) {
						duplicateIds.add(dup);
					}
					for (const id of batch.deckIds) {
						remaining.delete(id);
					}
					doneDecks += batch.deckIds.length;
					setSelectedDecks(new Map(remaining));
					continue;
				}

				failureKind = res.kind;
				if (res.kind === "outcome-unknown") {
					hadUnknownOutcome = true;
				} else {
					failureReason = res.reason;
				}
				break;
			}

			setCloneProgress(null);
			const refreshed =
				doneDecks > 0 || hadUnknownOutcome ? await refresh() : true;

			if (failureKind) {
				const msg =
					doneDecks > 0
						? failureKind === "outcome-unknown"
							? `Đã thêm ${totalAdded}/${totalTargetDecks} bộ, nhưng không rõ kết quả mạng ở lượt tiếp theo (${remaining.size} bộ còn lại) — hãy kiểm tra danh sách bộ từ trước khi thử lại.`
							: `Đã thêm ${totalAdded}/${totalTargetDecks} bộ — còn ${remaining.size} bộ chưa thêm được${
									failureReason ? ` (${failureReason})` : ""
								}. Hãy bấm thêm lại cho phần còn lại.`
						: failureKind === "definite-failure"
							? failureReason
								? `Không thể thêm bộ từ (${failureReason}).`
								: isHubMode
									? "Không thể thêm bộ từ."
									: "Không thể thêm bộ từ vào lớp."
							: "Không rõ kết quả mạng — hãy kiểm tra danh sách bộ từ trước khi thử lại.";
				toast.error(msg);
				setStatusNotice(msg);
				return;
			}

			if (!refreshed) {
				const msg =
					"Đã lưu nhưng chưa xác nhận danh sách — vui lòng tải lại trang.";
				toast.warning(msg);
				setStatusNotice(msg);
				return;
			}

			if (totalAdded === 0 && totalSkipped > 0) {
				toast.info(
					isHubMode
						? `Tất cả ${totalSkipped} bộ từ đã có trong hub.`
						: `Tất cả ${totalSkipped} bộ từ đã có trong lớp.`,
				);
				onClose();
				return;
			}

			notifySuccessAndClose(
				totalAdded,
				Math.max(duplicateIds.size, totalSkipped),
				activeTab === "library" ? "bài" : "bộ từ",
			);
		} finally {
			setCloneProgress(null);
			setSubmitting(false);
		}
	};

	const showConfirmButton =
		(activeTab === "library" && step === "decks") || activeTab === "teacher";

	return (
		<Modal
			open={open}
			onClose={handleRequestClose}
			title={
				activeTab === "library" && step === "decks"
					? `Thêm từ thư viện · ${selectedCourse?.name ?? ""}`
					: "Thêm từ thư viện"
			}
			footer={
				<div className="flex w-full flex-col gap-2">
					{overCap ? (
						<p
							data-testid="vocab-library-cap-warning"
							className="font-mono text-primary text-xs"
						>
							Có bộ từ vượt giới hạn {MAX_VOCAB_CLONE_STATEMENTS_PER_BATCH - 1}{" "}
							từ/bộ và không thể sao chép. Vui lòng bỏ chọn bộ từ đó.
						</p>
					) : null}
					{submitting && cloneProgress ? (
						<p
							data-testid="vocab-library-batch-progress"
							aria-live="polite"
							className="font-mono text-muted-foreground text-xs tabular-nums"
						>
							Đang thêm {cloneProgress.doneDecks}/{cloneProgress.totalDecks} bộ
							(lượt {cloneProgress.currentBatch}/{cloneProgress.totalBatches}
							)...
						</p>
					) : null}
					{statusNotice ? (
						<p
							data-testid="vocab-library-status-notice"
							className="font-mono text-primary text-xs"
						>
							{statusNotice}
						</p>
					) : null}
					<div className="flex flex-wrap items-center justify-between gap-3">
						<span
							data-testid="vocab-library-selection-summary"
							aria-live={submitting && cloneProgress ? "off" : "polite"}
							className="font-mono text-muted-foreground text-xs tabular-nums"
						>
							Đã chọn {selectedCount} bộ · {totalWords} từ
							{batchPlan.batches.length > 1
								? ` (${batchPlan.batches.length} lượt gửi)`
								: ""}
						</span>
						<div className="flex items-center gap-2">
							<Button
								variant="secondary"
								type="button"
								disabled={submitting}
								onClick={handleRequestClose}
							>
								Hủy
							</Button>
							{showConfirmButton ? (
								<Button
									type="button"
									data-testid="vocab-library-confirm-btn"
									disabled={selectedCount === 0 || overCap || submitting}
									onClick={() => void handleConfirmClone()}
								>
									{submitting
										? "Đang thêm..."
										: isHubMode
											? "Thêm bộ từ"
											: "Thêm vào lớp"}
								</Button>
							) : null}
						</div>
					</div>
				</div>
			}
		>
			<div>
				<Tabs
					tabs={DIALOG_TABS}
					active={activeTab}
					onChange={handleTabChange}
					className="mb-4 max-w-full [&>button]:px-2.5 [&>button]:text-xs sm:[&>button]:px-3 sm:[&>button]:text-sm"
				/>

				{activeTab === "teacher" ? (
					<VocabTeacherDecksTab
						targetClassId={targetClassId}
						vocabDecks={data.vocabDecks}
						vocabGroups={data.vocabGroups}
						classes={data.classes}
						selectedDecks={selectedDecks}
						disabled={submitting}
						onToggleDeck={handleToggleDeck}
						onToggleFilteredSelection={handleToggleFilteredSelection}
					/>
				) : step === "courses" ? (
					<div className="space-y-3" data-testid="vocab-library-courses-step">
						<Input
							data-testid="vocab-library-course-search"
							value={courseQuery}
							onChange={(e) => setCourseQuery(e.target.value)}
							placeholder="Tìm khóa học từ vựng..."
							aria-label="Tìm khóa học từ vựng"
						/>

						{coursesLoading ? (
							<p className="py-6 text-center font-mono text-muted-foreground text-xs">
								Đang tải danh mục khóa học...
							</p>
						) : coursesError ? (
							<div className="space-y-2 py-6 text-center">
								<p className="text-primary text-sm">
									Không tải được danh mục thư viện từ vựng.
								</p>
								<Button
									size="sm"
									variant="secondary"
									type="button"
									onClick={() => void loadCourses()}
								>
									Thử lại
								</Button>
							</div>
						) : filteredCourses.length === 0 ? (
							<p className="py-6 text-center text-muted-foreground text-sm">
								Không tìm thấy khóa học phù hợp.
							</p>
						) : (
							<div className="max-h-[380px] divide-y divide-border overflow-y-auto rounded-md border border-border">
								{filteredCourses.map((course) => (
									<div
										key={course.id}
										data-testid={`vocab-library-course-${course.id}`}
										className="flex flex-col gap-2.5 px-4 py-3 transition-colors hover:bg-muted/50 sm:flex-row sm:items-center sm:justify-between"
									>
										<div className="min-w-0 flex-1">
											<p className="truncate font-medium text-foreground text-sm">
												{course.name}
											</p>
											{course.description || course.target ? (
												<p className="mt-0.5 truncate text-muted-foreground text-xs">
													{[course.description, course.target]
														.filter(Boolean)
														.join(" · ")}
												</p>
											) : null}
										</div>
										<div className="flex flex-wrap items-center gap-2 sm:shrink-0">
											<span className="font-mono text-[11px] text-muted-foreground tabular-nums">
												{course.deckCount} bài
											</span>
											<Button
												size="sm"
												variant="secondary"
												type="button"
												data-testid={`vocab-library-select-course-${course.id}`}
												disabled={submitting || coursesLoading}
												onClick={() => handleSelectCourse(course)}
											>
												Chọn
											</Button>
											<Button
												size="sm"
												variant="default"
												type="button"
												data-testid={`vocab-library-assign-course-${course.id}`}
												disabled={
													submitting || coursesLoading || course.deckCount === 0
												}
												onClick={() => handleAssignWholeCourse(course)}
											>
												Chọn cả khóa
											</Button>
										</div>
									</div>
								))}
							</div>
						)}
					</div>
				) : (
					<div className="space-y-3" data-testid="vocab-library-decks-step">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<BackButton
								size="compact"
								data-testid="vocab-library-back-btn"
								onClick={handleBackToCourses}
							>
								Quay lại danh sách khóa
							</BackButton>
							{filteredDecks.length > 0 ? (
								<Button
									size="sm"
									variant="secondary"
									type="button"
									data-testid="vocab-library-select-all"
									disabled={
										submitting ||
										decksLoading ||
										selectableFilteredLibraryDecks.length === 0
									}
									onClick={() =>
										handleToggleFilteredSelection(
											selectableFilteredLibraryDecks,
										)
									}
								>
									{allFilteredLibrarySelected
										? "Bỏ chọn tất cả"
										: "Chọn tất cả"}
								</Button>
							) : null}
						</div>

						{selectedCourse ? (
							<label className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-foreground text-xs">
								<input
									type="checkbox"
									data-testid="vocab-library-group-by-course"
									checked={groupByCourse}
									disabled={submitting}
									onChange={(e) => setGroupByCourse(e.target.checked)}
									className="size-4 accent-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
								/>
								<span>Gom vào nhóm &ldquo;{selectedCourse.name}&rdquo;</span>
							</label>
						) : null}

						<Input
							data-testid="vocab-library-deck-search"
							value={deckQueryInput}
							onChange={(e) => setDeckQueryInput(e.target.value)}
							placeholder="Tìm bài học theo tiêu đề..."
							aria-label="Tìm bài học theo tiêu đề"
						/>

						{decksLoading ? (
							<p className="py-6 text-center font-mono text-muted-foreground text-xs">
								Đang tải danh sách bài học...
							</p>
						) : decksError ? (
							<div className="space-y-2 py-6 text-center">
								<p className="text-primary text-sm">
									Không tải được danh sách bài học của khóa này.
								</p>
								<Button
									size="sm"
									variant="secondary"
									type="button"
									onClick={() =>
										selectedCourse
											? void loadDecks(selectedCourse.id)
											: undefined
									}
								>
									Thử lại
								</Button>
							</div>
						) : filteredDecks.length === 0 ? (
							<p className="py-6 text-center text-muted-foreground text-sm">
								Không có bài học nào khớp từ khóa.
							</p>
						) : (
							<div className="max-h-[340px] divide-y divide-border overflow-y-auto rounded-md border border-border">
								{filteredDecks.map((deck) => {
									const checked = selectedDecks.has(deck.id);
									const alreadyInClass = existingLibraryDeckIds.has(deck.id);
									const oversized = isVocabDeckOversized(deck.wordCount);
									const rowDisabled = submitting || alreadyInClass || oversized;
									return (
										<label
											key={deck.id}
											data-testid={`vocab-library-deck-${deck.id}`}
											className={`flex items-center justify-between gap-3 px-4 py-3 transition-colors duration-150 ${
												rowDisabled
													? "cursor-not-allowed bg-muted/30"
													: checked
														? "cursor-pointer rounded-md bg-muted"
														: "cursor-pointer hover:bg-muted/50"
											}`}
										>
											<div className="flex min-w-0 flex-1 items-center gap-3">
												<input
													type="checkbox"
													data-testid={`vocab-library-deck-checkbox-${deck.id}`}
													checked={checked}
													disabled={rowDisabled}
													onChange={() => {
														if (rowDisabled) return;
														handleToggleDeck(deck);
													}}
													className="size-4 accent-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
												/>
												<div className="min-w-0 flex-1">
													<div className="flex flex-wrap items-center gap-2">
														<span
															className={`truncate font-medium text-sm ${
																checked ? "text-primary" : "text-foreground"
															}`}
														>
															{deck.title}
														</span>
														{alreadyInClass ? (
															<span
																data-testid={`vocab-library-existing-chip-${deck.id}`}
																className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] text-primary uppercase tracking-widest"
															>
																{isHubMode
																	? "Đã có trong hub"
																	: "Đã có trong lớp"}
															</span>
														) : null}
														{oversized ? (
															<span
																data-testid={`vocab-library-oversized-badge-${deck.id}`}
																className="inline-flex items-center gap-1 rounded-md border border-border bg-muted px-1.5 py-0.5 text-muted-foreground text-xs"
															>
																<span
																	aria-hidden="true"
																	className="size-1.5 rounded-full bg-warn"
																/>
																Vượt {MAX_VOCAB_CLONE_STATEMENTS_PER_BATCH - 1}{" "}
																từ/bộ
															</span>
														) : null}
													</div>
												</div>
											</div>
											<span className="flex-none font-mono text-[11px] text-muted-foreground">
												{deck.wordCount} từ
											</span>
										</label>
									);
								})}
							</div>
						)}
					</div>
				)}
			</div>
		</Modal>
	);
}
