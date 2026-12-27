// @vitest-environment jsdom

import { useQuery } from "@tanstack/react-query";
import type { KernelAssignmentPromptRow } from "@teacher-os/api/contracts";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KernelAction } from "@/lib/data-actions";
import { useData } from "@/lib/data-store";
import {
	dailyAttendanceBaseQueryKey,
	overdueAttendanceBaseQueryKey,
} from "@/lib/repos/daily-attendance";
import { remindersBaseQueryKey } from "@/lib/repos/dashboard-reminders";
import { gradingQueueQueryKey } from "@/lib/repos/grading";
import { sessionMaterialsQueryKey } from "@/lib/repos/materials";
import { classStudyPacksQueryKey } from "@/lib/repos/study-pack";
import { useTeacherUiMode } from "@/lib/use-teacher-ui-mode";
import {
	classRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	studentRow,
} from "@/test/kernel-harness";

const reauth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/reauth", () => ({ reauth }));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const ACTION: KernelAction = {
	type: "update-class-notes",
	classId: "cl-1",
	notes: "ghi chú mới",
};

/** Minimal workspace: lists students and runs one write on demand. */
function Workspace() {
	const { data, dispatch, refresh } = useData();
	return (
		<div>
			<ul aria-label="students">
				{data.students.map((s) => (
					<li key={s.id}>{s.name}</li>
				))}
			</ul>
			<button
				type="button"
				onClick={async () => {
					const result = await dispatch(ACTION);
					document.body.dataset.result = result.kind;
				}}
			>
				write
			</button>
			<button
				type="button"
				onClick={async () => {
					document.body.dataset.refreshed = String(await refresh());
				}}
			>
				refresh
			</button>
		</div>
	);
}

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
	delete document.body.dataset.result;
	delete document.body.dataset.refreshed;
});

const oneStudent = () =>
	snapshotFixture({ students: [studentRow({ name: "Học viên Một" })] });

async function resultOfWrite(): Promise<string | undefined> {
	fireEvent.click(await screen.findByRole("button", { name: "write" }));
	await waitFor(() => expect(document.body.dataset.result).toBeDefined());
	return document.body.dataset.result;
}

/** Danh sách học viên, và tên tra theo mã như ở trang hóa đơn. */
function StudentNames() {
	const { data, studentById } = useData();
	return (
		<>
			<p>list: {data.students.map((s) => s.name).join(", ")}</p>
			<p>invoice: {studentById("moved-on")?.name}</p>
		</>
	);
}

describe("DataProvider first load", () => {
	it("still names a student who moved on, without listing them", async () => {
		startKernelServer({
			...oneStudent(),
			historyStudents: [{ id: "moved-on", name: "Học viên Cũ" }],
		});
		renderWithKernel(<StudentNames />);
		expect(await screen.findByText("list: Học viên Một")).toBeTruthy();
		expect(screen.getByText("invoice: Học viên Cũ")).toBeTruthy();
	});

	it("renders the workspace only once the kernel snapshot has loaded", async () => {
		const server = startKernelServer(oneStudent());
		renderWithKernel(<Workspace />);
		expect(screen.queryByRole("list", { name: "students" })).toBeNull();
		expect(await screen.findByText("Học viên Một")).toBeTruthy();
		expect(server.credentials[0]).toBe("include");
	});

	it("renders custom loadingFallback while initial kernel snapshot is pending (#960)", async () => {
		let release!: () => void;
		const blocker = new Promise<void>((resolve) => {
			release = resolve;
		});
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async () => {
				await blocker;
				return new Response(JSON.stringify(oneStudent()), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			});

		try {
			const { QueryClientProvider } = await import("@tanstack/react-query");
			const { render } = await import("@testing-library/react");
			const { DataProvider } = await import("./data-provider");
			const { createKernelQueryClient } = await import("./query-client");
			render(
				<QueryClientProvider client={createKernelQueryClient()}>
					<DataProvider
						loadingFallback={<div data-testid="custom-fallback">Loading…</div>}
					>
						<Workspace />
					</DataProvider>
				</QueryClientProvider>,
			);
			expect(screen.getByTestId("custom-fallback")).toBeTruthy();
			expect(screen.queryByRole("list", { name: "students" })).toBeNull();

			release();
			expect(await screen.findByText("Học viên Một")).toBeTruthy();
			expect(screen.queryByTestId("custom-fallback")).toBeNull();
		} finally {
			fetchSpy.mockRestore();
		}
	});

	it("shows an empty org as empty — no demo data", async () => {
		startKernelServer(snapshotFixture());
		renderWithKernel(<Workspace />);
		const list = await screen.findByRole("list", { name: "students" });
		expect(list.children).toHaveLength(0);
	});

	it("blocks with a retryable error instead of an empty workspace when the load fails", async () => {
		const server = startKernelServer(oneStudent());
		server.snapshotReply = () => ({ status: 503, body: {} });
		vi.spyOn(console, "error").mockImplementation(() => {});
		renderWithKernel(<Workspace />);

		const alert = await screen.findByRole("alert");
		expect(alert.textContent).toContain("Không tải được dữ liệu");
		expect(screen.queryByRole("list", { name: "students" })).toBeNull();

		server.snapshotReply = undefined;
		fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
		expect(await screen.findByText("Học viên Một")).toBeTruthy();
	});

	it("offers no retry for a failure a retry cannot fix", async () => {
		const server = startKernelServer(oneStudent());
		server.snapshotReply = () => ({ status: 404, body: {} });
		vi.spyOn(console, "error").mockImplementation(() => {});
		renderWithKernel(<Workspace />);

		const alert = await screen.findByRole("alert");
		expect(alert.textContent).toContain("Đăng nhập lại sẽ không khắc phục");
		expect(screen.queryByRole("button", { name: "Thử lại" })).toBeNull();
	});

	it("re-authenticates on a dead session instead of showing an error", async () => {
		const server = startKernelServer(oneStudent());
		server.snapshotReply = () => ({ status: 401, body: {} });
		vi.spyOn(console, "error").mockImplementation(() => {});
		const view = renderWithKernel(<Workspace />);
		await waitFor(() => expect(reauth).toHaveBeenCalled());
		expect(screen.queryByRole("alert")).toBeNull();
		expect(view.container.textContent).toBe("");
	});
});

describe("DataProvider writes", () => {
	it("sends the write with the session cookie and resolves refreshed with the new snapshot", async () => {
		const server = startKernelServer(oneStudent(), (_req, srv) => {
			srv.snapshot.students.push(
				studentRow({ id: "st-2", name: "Học viên Hai" }),
			);
			return undefined;
		});
		renderWithKernel(<Workspace />);
		expect(await resultOfWrite()).toBe("refreshed");
		expect(server.writes).toEqual([
			{
				method: "POST",
				path: "/api/classes/cl-1/notes",
				body: { notes: "ghi chú mới" },
			},
		]);
		expect(server.credentials.every((c) => c === "include")).toBe(true);
		expect(await screen.findByText("Học viên Hai")).toBeTruthy();
	});

	it("reports committed — and keeps the workspace mounted — when the write lands but the refresh fails", async () => {
		startKernelServer(oneStudent(), (_req, srv) => {
			srv.snapshotReply = () => ({ status: 503, body: {} });
			return undefined;
		});
		vi.spyOn(console, "warn").mockImplementation(() => {});
		renderWithKernel(<Workspace />);
		expect(await resultOfWrite()).toBe("committed");
		expect(screen.getByText("Học viên Một")).toBeTruthy();
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("reports a rejected write as a definite failure", async () => {
		startKernelServer(oneStudent(), () => ({ status: 422, body: {} }));
		vi.spyOn(console, "warn").mockImplementation(() => {});
		renderWithKernel(<Workspace />);
		expect(await resultOfWrite()).toBe("definite-failure");
	});

	it("reports a lost response as outcome-unknown", async () => {
		startKernelServer(oneStudent(), () => {
			throw new TypeError("Failed to fetch");
		});
		vi.spyOn(console, "warn").mockImplementation(() => {});
		renderWithKernel(<Workspace />);
		expect(await resultOfWrite()).toBe("outcome-unknown");
	});

	it("re-authenticates when a write hits a dead session", async () => {
		startKernelServer(oneStudent(), () => ({ status: 401, body: {} }));
		vi.spyOn(console, "warn").mockImplementation(() => {});
		renderWithKernel(<Workspace />);
		await resultOfWrite();
		expect(reauth).toHaveBeenCalled();
	});

	it("leaves outcome messaging to the caller — the provider itself never toasts", async () => {
		startKernelServer(oneStudent(), () => ({ status: 422, body: {} }));
		vi.spyOn(console, "warn").mockImplementation(() => {});
		renderWithKernel(<Workspace />);
		await resultOfWrite();
		expect(toast.error).not.toHaveBeenCalled();
		expect(toast.success).not.toHaveBeenCalled();
	});

	describe("a stale class-teacher context", () => {
		const refused = {
			status: 403,
			body: { error: "forbidden", code: "CLASS_SCOPE_FORBIDDEN" },
		};

		it("loads by itself when only the first request is refused", async () => {
			const server = startKernelServer(oneStudent());
			server.snapshotReply = () => {
				server.snapshotReply = undefined;
				return refused;
			};
			renderWithKernel(<Workspace />);
			expect(await screen.findByText("Học viên Một")).toBeTruthy();
			expect(server.snapshotLoads).toBe(2);
			expect(screen.queryByRole("alert")).toBeNull();
		});

		it("explains a second refusal and lets the person try again", async () => {
			vi.spyOn(console, "error").mockImplementation(() => {});
			const server = startKernelServer(oneStudent());
			server.snapshotReply = () => refused;
			renderWithKernel(<Workspace />);
			const alert = await screen.findByRole("alert");
			expect(alert.textContent).toContain(
				"Bạn không còn là giáo viên của trung tâm này",
			);
			expect(server.snapshotLoads).toBe(2);
			server.snapshotReply = undefined;
			fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
			expect(await screen.findByText("Học viên Một")).toBeTruthy();
		});

		it("does not retry other refusals", async () => {
			vi.spyOn(console, "error").mockImplementation(() => {});
			const server = startKernelServer(oneStudent());
			server.snapshotReply = () => ({ status: 403, body: {} });
			renderWithKernel(<Workspace />);
			await screen.findByRole("alert");
			expect(server.snapshotLoads).toBe(1);
			expect(screen.queryByRole("button", { name: "Thử lại" })).toBeNull();
		});
	});

	it("refresh() pulls the latest snapshot on demand", async () => {
		const server = startKernelServer(oneStudent());
		renderWithKernel(<Workspace />);
		await screen.findByText("Học viên Một");
		server.snapshot.students[0].name = "Tên mới";
		fireEvent.click(screen.getByRole("button", { name: "refresh" }));
		await waitFor(() => expect(document.body.dataset.refreshed).toBe("true"));
		expect(await screen.findByText("Tên mới")).toBeTruthy();
	});

	it("invalidates daily and overdue attendance queries when update-class-status succeeds", async () => {
		let attendanceLoads = 0;
		let overdueLoads = 0;
		const server = startKernelServer(
			snapshotFixture({
				classes: [classRow({ id: "cl-1", status: "active" })],
			}),
			(_req, srv) => {
				srv.snapshot.classes[0] = {
					...srv.snapshot.classes[0],
					status: "paused",
				};
				return undefined;
			},
		);

		function StatusAndAttendanceProbe() {
			const { dispatch } = useData();
			const attendanceQuery = useQuery({
				queryKey: [...dailyAttendanceBaseQueryKey, "2026-11-14"],
				queryFn: async () => {
					attendanceLoads += 1;
					return { count: attendanceLoads };
				},
			});
			const overdueQuery = useQuery({
				queryKey: [...overdueAttendanceBaseQueryKey, "2026-11-26"],
				queryFn: async () => {
					overdueLoads += 1;
					return { count: overdueLoads };
				},
			});
			return (
				<div>
					<span data-testid="attendance-loads">
						{attendanceQuery.data?.count ?? 0}
					</span>
					<span data-testid="overdue-loads">
						{overdueQuery.data?.count ?? 0}
					</span>
					<button
						type="button"
						onClick={async () => {
							await dispatch({
								type: "update-class-status",
								classId: "cl-1",
								status: "paused",
							});
						}}
					>
						pause
					</button>
				</div>
			);
		}

		renderWithKernel(<StatusAndAttendanceProbe />);
		await waitFor(() =>
			expect(screen.getByTestId("attendance-loads").textContent).toBe("1"),
		);
		await waitFor(() =>
			expect(screen.getByTestId("overdue-loads").textContent).toBe("1"),
		);

		fireEvent.click(screen.getByRole("button", { name: "pause" }));
		await waitFor(() =>
			expect(screen.getByTestId("attendance-loads").textContent).toBe("2"),
		);
		await waitFor(() =>
			expect(screen.getByTestId("overdue-loads").textContent).toBe("2"),
		);
		expect(server.writes).toEqual([
			{
				method: "POST",
				path: "/api/classes/cl-1/status",
				body: { status: "paused" },
			},
		]);
	});

	it("invalidates cached session materials queries when a kernel write succeeds", async () => {
		let sessionMatLoads = 0;
		startKernelServer(
			snapshotFixture({
				classes: [classRow({ id: "cl-1", status: "active" })],
			}),
			(_req, srv) => {
				srv.snapshot.classes[0] = {
					...srv.snapshot.classes[0],
					notes: "updated",
				};
				return undefined;
			},
		);

		function SessionMaterialsProbe() {
			const { dispatch } = useData();
			const q = useQuery({
				queryKey: sessionMaterialsQueryKey("cl-1", "2026-12-13"),
				queryFn: async () => {
					sessionMatLoads += 1;
					return { items: [], loads: sessionMatLoads };
				},
			});
			return (
				<div>
					<span data-testid="session-mat-loads">{q.data?.loads ?? 0}</span>
					<button
						type="button"
						onClick={async () => {
							await dispatch(ACTION);
						}}
					>
						write-session-mat
					</button>
				</div>
			);
		}

		renderWithKernel(<SessionMaterialsProbe />);
		await waitFor(() =>
			expect(screen.getByTestId("session-mat-loads").textContent).toBe("1"),
		);

		fireEvent.click(screen.getByRole("button", { name: "write-session-mat" }));
		await waitFor(() =>
			expect(screen.getByTestId("session-mat-loads").textContent).toBe("2"),
		);
	});

	it("patches cached snapshot in-place when server returns KernelWritePatch and skips side-query invalidation for exempt actions", async () => {
		const initialPrompt: KernelAssignmentPromptRow = {
			id: "prm-1",
			task: "task2",
			genre: "",
			skill: "reading",
			part: "p1",
			type: "tfng",
			title: "Original Prompt",
			band: "7.0",
			level: "",
			source: "Cam 18",
			prompt: "",
			intro: "",
			passage: "<p>Passage</p>",
			transcript: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			audioUrl: "",
			hasAudio: false,
			imageUrl: "",
			questions: [{ stem: "Q1", opts: null, answer: "TRUE", alts: "" }],
			optionBank: [],
			wordBank: [],
			note: "",
			status: "ready",
			writing: null,
			createdAt: "2026-12-17T00:00:00.000Z",
		};
		let attendanceLoads = 0;
		let overdueLoads = 0;
		let remindersLoads = 0;
		let materialsLoads = 0;
		let studyPackLoads = 0;
		let gradingQueueLoads = 0;
		let returnMissingRowPatch = false;
		let returnEmptyDeploySkew = false;

		const server = startKernelServer(
			snapshotFixture({
				classes: [classRow({ id: "cl-1", status: "active" })],
				assignmentPrompts: [initialPrompt],
				vocabDecks: [
					{
						id: "deck-1",
						classId: null,
						groupId: null,
						title: "Initial Deck",
						lessonNumber: null,
						topic: null,
						lang: "en",
						wordCount: 5,
						createdAt: "2026-12-17T00:00:00.000Z",
						sourceLibraryDeckId: null,
					},
				],
			}),
			(req, srv) => {
				if (returnEmptyDeploySkew) {
					srv.snapshot.assignmentPrompts[0] = {
						...srv.snapshot.assignmentPrompts[0],
						status: "ready",
					};
					return { status: 200, body: { id: "prm-1" } };
				}
				if (returnMissingRowPatch) {
					srv.snapshot.assignmentPrompts.push({
						...initialPrompt,
						id: "prm-new",
						title: "Fetched Prompt",
					});
					return {
						status: 200,
						body: {
							id: "prm-new",
							patch: { kind: "prompt-status", id: "prm-new", status: "draft" },
						},
					};
				}
				if (req.path === "/api/assignments/prompts/prm-1") {
					return {
						status: 200,
						body: {
							id: "prm-1",
							patch: { kind: "prompt-status", id: "prm-1", status: "draft" },
						},
					};
				}
				if (req.path === "/api/kernel/vocab/decks/rename") {
					return {
						status: 200,
						body: {
							id: "deck-1",
							patch: {
								kind: "vocab-deck-meta",
								id: "deck-1",
								title: "Patched Deck",
								groupId: null,
								lessonNumber: 3,
								topic: "Environment",
								lang: "en",
							},
						},
					};
				}
				return undefined;
			},
		);

		function PatchAndSideQueryProbe() {
			const { data, dispatch, refresh } = useData();
			useQuery({
				queryKey: [...dailyAttendanceBaseQueryKey, "2026-12-17"],
				queryFn: async () => {
					attendanceLoads += 1;
					return attendanceLoads;
				},
			});
			useQuery({
				queryKey: [...overdueAttendanceBaseQueryKey, "2026-12-17"],
				queryFn: async () => {
					overdueLoads += 1;
					return overdueLoads;
				},
			});
			useQuery({
				queryKey: [...remindersBaseQueryKey, 1, "teacher"],
				queryFn: async () => {
					remindersLoads += 1;
					return remindersLoads;
				},
			});
			useQuery({
				queryKey: sessionMaterialsQueryKey("cl-1", "2026-12-17"),
				queryFn: async () => {
					materialsLoads += 1;
					return materialsLoads;
				},
			});
			useQuery({
				queryKey: classStudyPacksQueryKey("cl-1"),
				queryFn: async () => {
					studyPackLoads += 1;
					return studyPackLoads;
				},
			});
			useQuery({
				queryKey: gradingQueueQueryKey,
				queryFn: async () => {
					gradingQueueLoads += 1;
					return gradingQueueLoads;
				},
			});
			return (
				<div>
					<span data-testid="prompt-status">
						{data.assignmentPrompts.find((p) => p.id === "prm-1")?.status ?? ""}
					</span>
					<span data-testid="prompt-count">
						{data.assignmentPrompts.length}
					</span>
					<span data-testid="deck-title">
						{data.vocabDecks.find((d) => d.id === "deck-1")?.title ?? ""}
					</span>
					<button
						type="button"
						onClick={async () => {
							await dispatch({
								type: "update-assignment-prompt",
								promptId: "prm-1",
								payload: { status: "draft" },
							});
						}}
					>
						patch-prompt
					</button>
					<button
						type="button"
						onClick={async () => {
							await dispatch({
								type: "rename-vocab-deck",
								payload: { deckId: "deck-1", title: "Patched Deck" },
							});
						}}
					>
						patch-deck
					</button>
					<button
						type="button"
						onClick={async () => {
							await dispatch({
								type: "update-assignment-prompt",
								promptId: "prm-new",
								payload: { status: "draft" },
							});
						}}
					>
						patch-missing
					</button>
					<button
						type="button"
						onClick={async () => {
							await dispatch({
								type: "update-assignment-prompt",
								promptId: "prm-1",
								payload: { status: "ready" },
							});
						}}
					>
						skew-no-patch
					</button>
					<button
						type="button"
						onClick={async () => {
							await dispatch(ACTION);
						}}
					>
						update-notes
					</button>
					<button
						type="button"
						onClick={async () => {
							await refresh();
						}}
					>
						manual-refresh
					</button>
				</div>
			);
		}

		renderWithKernel(<PatchAndSideQueryProbe />);
		await waitFor(() =>
			expect(screen.getByTestId("prompt-status").textContent).toBe("ready"),
		);
		await waitFor(() => {
			expect(attendanceLoads).toBe(1);
			expect(overdueLoads).toBe(1);
			expect(remindersLoads).toBe(1);
			expect(materialsLoads).toBe(1);
			expect(studyPackLoads).toBe(1);
			expect(gradingQueueLoads).toBe(1);
		});
		expect(server.snapshotLoads).toBe(1);

		// 1. Exempt prompt-status patch updates UI in-place without GET /api/kernel or side-query invalidation
		fireEvent.click(screen.getByRole("button", { name: "patch-prompt" }));
		await waitFor(() =>
			expect(screen.getByTestId("prompt-status").textContent).toBe("draft"),
		);
		expect(server.snapshotLoads).toBe(1);

		// 2. Exempt vocab-deck-meta patch updates UI in-place without GET /api/kernel or side-query invalidation
		fireEvent.click(screen.getByRole("button", { name: "patch-deck" }));
		await waitFor(() =>
			expect(screen.getByTestId("deck-title").textContent).toBe("Patched Deck"),
		);
		expect(server.snapshotLoads).toBe(1);
		expect(attendanceLoads).toBe(1);
		expect(overdueLoads).toBe(1);
		expect(remindersLoads).toBe(1);
		expect(materialsLoads).toBe(1);
		expect(studyPackLoads).toBe(1);
		expect(gradingQueueLoads).toBe(1);

		// 3. Patch targeting missing row falls back to GET /api/kernel (still exempt from side-query invalidation)
		returnMissingRowPatch = true;
		fireEvent.click(screen.getByRole("button", { name: "patch-missing" }));
		await waitFor(() =>
			expect(screen.getByTestId("prompt-count").textContent).toBe("2"),
		);
		expect(server.snapshotLoads).toBe(2);
		expect(attendanceLoads).toBe(1);
		expect(remindersLoads).toBe(1);
		returnMissingRowPatch = false;

		// 4. Deploy skew (server omits patch) falls back to GET /api/kernel
		returnEmptyDeploySkew = true;
		fireEvent.click(screen.getByRole("button", { name: "skew-no-patch" }));
		await waitFor(() =>
			expect(screen.getByTestId("prompt-status").textContent).toBe("ready"),
		);
		expect(server.snapshotLoads).toBe(3);
		returnEmptyDeploySkew = false;

		// 5. Non-exempt action (update-class-notes) invalidates all side queries
		fireEvent.click(screen.getByRole("button", { name: "update-notes" }));
		await waitFor(() => {
			expect(server.snapshotLoads).toBe(4);
			expect(attendanceLoads).toBe(2);
			expect(overdueLoads).toBe(2);
			expect(remindersLoads).toBe(2);
			expect(materialsLoads).toBe(2);
			expect(studyPackLoads).toBe(2);
			expect(gradingQueueLoads).toBe(2);
		});

		// 6. Manual refresh() invalidates all side queries
		fireEvent.click(screen.getByRole("button", { name: "manual-refresh" }));
		await waitFor(() => {
			expect(server.snapshotLoads).toBe(5);
			expect(attendanceLoads).toBe(3);
			expect(overdueLoads).toBe(3);
			expect(remindersLoads).toBe(3);
			expect(materialsLoads).toBe(3);
			expect(studyPackLoads).toBe(3);
			expect(gradingQueueLoads).toBe(3);
		});
	});
});

describe("DataProvider teacher UI mode", () => {
	const withMode = (uiMode?: "classic" | "simple") =>
		snapshotFixture({
			viewer: {
				role: "teacher",
				canAccessFinance: true,
				...(uiMode ? { uiMode } : {}),
			},
		});

	function ModeProbe() {
		const { refresh, uiModeChanged } = useData();
		const mode = useTeacherUiMode();
		return (
			<div>
				<p data-testid="mode">{mode}</p>
				<p data-testid="changed">{String(uiModeChanged)}</p>
				{/* `key` remounts the field if the mode ever flips mid-session. */}
				<textarea key={mode} aria-label="notes" />
				<button type="button" onClick={() => void refresh()}>
					refresh
				</button>
			</div>
		);
	}

	it("falls back to classic when an older server omits the field", async () => {
		startKernelServer(snapshotFixture());
		renderWithKernel(<ModeProbe />);
		expect((await screen.findByTestId("mode")).textContent).toBe("classic");
		expect(screen.getByTestId("changed").textContent).toBe("false");
	});

	it("keeps the mode of this page load, so text being typed survives a toggle", async () => {
		const server = startKernelServer(withMode("classic"));
		const first = renderWithKernel(<ModeProbe />);
		const notes = (await screen.findByLabelText(
			"notes",
		)) as HTMLTextAreaElement;
		fireEvent.change(notes, { target: { value: "đang gõ dở" } });

		server.snapshot = withMode("simple");
		fireEvent.click(screen.getByRole("button", { name: "refresh" }));
		await waitFor(() =>
			expect(screen.getByTestId("changed").textContent).toBe("true"),
		);
		expect(screen.getByTestId("mode").textContent).toBe("classic");
		expect((screen.getByLabelText("notes") as HTMLTextAreaElement).value).toBe(
			"đang gõ dở",
		);

		// The next page load picks the new mode up.
		first.unmount();
		renderWithKernel(<ModeProbe />);
		expect((await screen.findByTestId("mode")).textContent).toBe("simple");
		expect(screen.getByTestId("changed").textContent).toBe("false");
	});
});
