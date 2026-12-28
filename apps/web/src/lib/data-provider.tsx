import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { KernelSnapshot, TeacherUiMode } from "@teacher-os/api/contracts";
import { env } from "@teacher-os/env/web";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import AccountBlockedView from "@/components/account-blocked-view";
import KernelLoadError from "@/components/kernel-load-error";
import { getServerUrl } from "@/lib/auth-client";
import type { KernelAction } from "./data-actions";
import { classifyLoadError } from "./kernel-load-state";
import { emptyKernelData } from "./kernel-state";
import type {
	Assignment,
	ClassGroup,
	Invoice,
	Lesson,
	Student,
	Syllabus,
} from "./mock-data";
import { PORTAL } from "./portal";
import { reauth } from "./reauth";
import { attendanceBaseQueryKey } from "./repos/daily-attendance";
import { remindersBaseQueryKey } from "./repos/dashboard-reminders";
import { gradingQueueQueryKey } from "./repos/grading";
import {
	applyKernelWritePatch,
	createKernelCommandBus,
	isSideQueryExemptAction,
	isSnapshotShape,
	isVocabProgressAffectingAction,
	type KernelCommandBus,
	type KernelCommandResult,
	type KernelCommandRunOptions,
	type KernelSlice,
	kernelQueryKey,
	kernelQueryOptions,
	mapKernelSnapshot,
	postKernelCommand,
} from "./repos/kernel";
import { sessionMaterialsAllQueryKey } from "./repos/materials";
import { billingTimelineAllQueryKey } from "./repos/payments";
import { studentPlacementAllQueryKey } from "./repos/student-placement";
import { classStudyPacksAllQueryKey } from "./repos/study-pack";
import { splitSyllabi } from "./repos/syllabus";
import {
	vocabDeckWordsAllQueryKey,
	vocabDeckWordsQueryKey,
} from "./repos/vocab-deck-words";
import { vocabProgressBaseQueryKey } from "./repos/vocab-progress";
import {
	isRoleBlocked,
	markRoleBlocked,
	subscribeRoleBlocked,
} from "./role-block";

interface DataStore {
	/**
	 * Chế độ giao diện chốt từ snapshot đầu tiên của lần tải trang này. Snapshot
	 * được nạp lại sau mỗi lần ghi, nên đọc thẳng `viewer.uiMode` sẽ đổi khung
	 * giao diện giữa phiên và làm mất nội dung đang gõ.
	 */
	uiMode: TeacherUiMode;
	/** Server đã đổi chế độ sau khi trang này tải; tải lại mới áp dụng. */
	uiModeChanged: boolean;
	/** Kernel slice — MockData shape plus raw `enrollments` rows (#61). */
	data: KernelSlice;
	/**
	 * Có lần ghi có thể đã lưu mà `data` chưa có, vì chưa tải lại được. Nơi lưu đè
	 * cả một danh sách đọc từ `data` phải chờ tới khi tải lại xong.
	 */
	dataOutdated: boolean;
	/**
	 * Kernel writes go through the serialized command bus and resolve the
	 * truthful outcome — only `refreshed` permits close/reset/navigate.
	 */
	dispatch(
		action: KernelAction,
		options?: KernelCommandRunOptions,
	): Promise<KernelCommandResult>;
	/**
	 * Reconcile path for `committed`/`outcome-unknown` results: fetches and
	 * applies the latest snapshot behind the bus queue. Resolves false when
	 * the snapshot is unreachable.
	 */
	refresh(): Promise<boolean>;
	studentById(id: string): Student | undefined;
	lessonById(id: string): Lesson | undefined;
	invoiceById(id: string): Invoice | undefined;
	assignmentById(id: string): Assignment | undefined;
	classById(id: string): ClassGroup | undefined;
	syllabusById(id: string): Syllabus | undefined;
	classesForSyllabus(id: string): ClassGroup[];
	sessionMeetingByClassDate(
		classId: string,
		dateISO: string,
	): import("@teacher-os/api/contracts").KernelSessionMeetingRow | undefined;
}

const DataContext = createContext<DataStore | null>(null);

export function DataProvider({
	children,
	loadingFallback = null,
}: {
	children: ReactNode;
	loadingFallback?: ReactNode;
}) {
	const baseUrl = getServerUrl(env.VITE_SERVER_URL);
	const queryClient = useQueryClient();
	const busRef = useRef<KernelCommandBus | null>(null);
	const [dataOutdated, setDataOutdated] = useState(false);
	// Role-block exit (plan #260): the flag flips from QueryCache.onError (read
	// path) or the bus seam below (write path) and re-renders the provider into
	// the blocked view — no retry, the session can never become valid here.
	const roleBlocked = useSyncExternalStore(subscribeRoleBlocked, isRoleBlocked);

	// Load gate: children (and the store) stay unmounted until the shared
	// ['kernel'] query settles with a valid snapshot. A failed FIRST load
	// renders a blocking retry/fatal screen — never an empty org. A failed
	// mid-session refresh keeps the mounted workspace on stale data.
	const {
		data: snapshot,
		isPending,
		isError,
		error,
		refetch,
	} = useQuery({
		...kernelQueryOptions(baseUrl),
		enabled: !roleBlocked,
	});

	const data = useMemo(
		() => (snapshot ? mapKernelSnapshot(snapshot) : emptyKernelData),
		[snapshot],
	);

	// Khu chủ trung tâm chỉ có một giao diện, dựng trên các màn của giao diện gọn;
	// công tắc giao diện theo tài khoản chỉ dành cho khu giáo viên.
	const latestUiMode: TeacherUiMode =
		PORTAL === "center" || data.viewer?.uiMode === "simple"
			? "simple"
			: "classic";
	const latchedUiModeRef = useRef<TeacherUiMode | null>(null);
	if (snapshot && latchedUiModeRef.current === null) {
		latchedUiModeRef.current = latestUiMode;
	}
	const uiMode = latchedUiModeRef.current ?? "classic";

	// 401 re-auth lives in lib/reauth.ts (single-flight) — the provider and
	// the command bus share that one exit so concurrent read+write 401s
	// redirect exactly once.
	const getBus = useCallback(() => {
		const invalidateSideQueries = () =>
			Promise.all([
				queryClient.invalidateQueries({
					queryKey: attendanceBaseQueryKey,
				}),
				queryClient.invalidateQueries({
					queryKey: remindersBaseQueryKey,
				}),
				queryClient.invalidateQueries({
					queryKey: sessionMaterialsAllQueryKey,
				}),
				queryClient.invalidateQueries({
					queryKey: classStudyPacksAllQueryKey,
				}),
				queryClient.invalidateQueries({
					queryKey: gradingQueueQueryKey,
				}),
				queryClient.invalidateQueries({
					queryKey: vocabProgressBaseQueryKey,
				}),
				queryClient.invalidateQueries({
					queryKey: billingTimelineAllQueryKey,
				}),
				queryClient.invalidateQueries({
					queryKey: studentPlacementAllQueryKey,
				}),
			]);

		const invalidateAfterKernelWrite = async (action?: KernelAction) => {
			if (!isSideQueryExemptAction(action)) {
				await invalidateSideQueries();
				return;
			}
			const tasks: Promise<unknown>[] = [];
			if (isVocabProgressAffectingAction(action)) {
				tasks.push(
					queryClient.invalidateQueries({
						queryKey: vocabProgressBaseQueryKey,
					}),
				);
			}
			if (action?.type === "delete-vocab-deck") {
				queryClient.removeQueries({
					queryKey: vocabDeckWordsQueryKey(action.deckId),
				});
			} else if (action?.type === "delete-vocab-decks-bulk") {
				tasks.push(
					queryClient.invalidateQueries({
						queryKey: vocabDeckWordsAllQueryKey,
						refetchType: "none",
					}),
				);
			}
			if (tasks.length > 0) {
				await Promise.all(tasks);
			}
		};

		busRef.current ??= createKernelCommandBus({
			postCommand: (kernelAction) => postKernelCommand(baseUrl, kernelAction),
			applyPatch: async (action, patch) => {
				const current =
					queryClient.getQueryData<KernelSnapshot>(kernelQueryKey);
				if (!current || !isSnapshotShape(current)) return false;
				const next = applyKernelWritePatch(current, patch);
				if (!next) return false;
				queryClient.setQueryData<KernelSnapshot>(kernelQueryKey, next);
				await invalidateAfterKernelWrite(action);
				return true;
			},
			// Post-write refresh runs through the shared ['kernel'] query:
			// resolve = refreshed, throw = committed. throwOnError makes
			// refetchQueries reject instead of swallowing the failure, and
			// type "all" keeps it truthful even with no active observer.
			refetch: async (action) => {
				await queryClient.refetchQueries(
					{ queryKey: kernelQueryKey, exact: true, type: "all" },
					{ throwOnError: true },
				);
				// Invalidate cached daily & overdue attendance, reminders, materials,
				// study packs, grading queue, vocab progress, billing timeline & placement (#960, #1235).
				await invalidateAfterKernelWrite(action);
			},
			onSnapshotOutdated: setDataOutdated,
			// A dead session mid-write/mid-refresh bounces to login (phase-4);
			// the discriminated result still tells the caller what landed.
			onAuthLost: reauth,
			// A student-role rejection mid-write/mid-refresh shares the same
			// single-flight flag the read path (QueryCache.onError) marks.
			onRoleBlocked: markRoleBlocked,
		});
		return busRef.current;
	}, [baseUrl, queryClient]);

	const dispatch = useCallback(
		(
			action: KernelAction,
			options?: KernelCommandRunOptions,
		): Promise<KernelCommandResult> => {
			const result = getBus().run(action, options);
			// Outcome surfacing is caller-owned (modal notice / direct-action
			// toast); the provider only logs non-happy paths for diagnosis.
			void result.then((r) => {
				if (
					r.kind !== "refreshed" &&
					!(options?.skipRefresh && r.kind === "committed")
				) {
					console.warn(`[kernel] ${action.type} → ${r.kind}`);
				}
			});
			return result;
		},
		[getBus],
	);

	const refresh = useCallback(
		(): Promise<boolean> => getBus().refresh(),
		[getBus],
	);

	const store = useMemo<DataStore>(() => {
		return {
			uiMode,
			uiModeChanged: latestUiMode !== uiMode,
			data,
			dataOutdated,
			dispatch,
			refresh,
			studentById: (id) =>
				data.students.find((s) => s.id === id) ??
				data.historyStudents?.find((s) => s.id === id),
			lessonById: (id) => data.lessons.find((l) => l.id === id),
			invoiceById: (id) => data.invoices.find((i) => i.id === id),
			assignmentById: (id) => data.assignments.find((a) => a.id === id),
			classById: (id) => data.classes.find((c) => c.id === id),
			syllabusById: (id) => data.syllabi.find((s) => s.id === id),
			// "Đang dùng" = classes holding a copy imported from this template
			// (provenance join via sourceTemplateId, issue #79) — classified
			// by splitSyllabi (design D7, issue #394).
			classesForSyllabus: (id) =>
				splitSyllabi(data.syllabi)
					.templateUsage.get(id)
					?.map((classId) => data.classes.find((c) => c.id === classId))
					.filter((c) => c !== undefined) ?? [],
			sessionMeetingByClassDate: (classId, dateISO) =>
				(data.sessionMeetings ?? []).find(
					(m) => m.classId === classId && m.date === dateISO,
				),
		};
	}, [data, dataOutdated, dispatch, refresh, uiMode, latestUiMode]);

	// Blocking error UI is initial-load-only: once a snapshot exists, a
	// failed refresh must never unmount the running workspace — the write
	// outcome surfaces through the modal/direct-action that triggered it.
	if (roleBlocked) {
		return <AccountBlockedView />;
	}
	if (isError && !snapshot) {
		console.error("[kernel] initial load failed", error);
		const failure = classifyLoadError(error);
		if (failure.kind === "reauth") {
			// The 401 already fired reauth() via QueryCache.onError.
			return null;
		}
		return <KernelLoadError failure={failure} onRetry={() => void refetch()} />;
	}
	if (isPending || !snapshot) {
		return <>{loadingFallback}</>;
	}

	return <DataContext.Provider value={store}>{children}</DataContext.Provider>;
}

export function useData(): DataStore {
	const ctx = useContext(DataContext);
	if (!ctx) {
		throw new Error("useData must be used within DataProvider");
	}
	return ctx;
}
