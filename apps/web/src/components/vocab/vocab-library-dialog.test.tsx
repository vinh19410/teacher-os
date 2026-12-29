// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

import {
	classRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
} from "@/test/kernel-harness";
import { VocabDeckList } from "./vocab-deck-list";
import { VocabWordRow } from "./vocab-word-row";

describe("VocabLibraryDialog & VocabDeckList library integration (#361)", () => {
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("filters courses, shows existing-in-class chip, clones selected decks via command bus, and renders 'Thư viện' badge", async () => {
		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabDecks: [
				{
					id: "deck-existing",
					classId: "cl-1",
					title: "Lesson 1: Education",
					lang: "en",
					wordCount: 10,
					createdAt: "2026-10-18T00:00:00.000Z",
					sourceLibraryDeckId: "libdeck-101",
				},
			],
		});

		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (
				req.method === "GET" &&
				req.path === "/api/kernel/vocab-library/courses"
			) {
				return {
					status: 200,
					body: {
						courses: [
							{
								id: "libcourse-6",
								name: "IELTS CƠ BẢN",
								description: "Hơn 1200 từ IELTS",
								target: "Ôn IELTS 6.5",
								deckCount: 3,
								sortOrder: 1,
							},
							{
								id: "libcourse-7",
								name: "TIẾNG ANH CNTT",
								description: "Từ vựng công nghệ",
								target: "Đi làm",
								deckCount: 25,
								sortOrder: 2,
							},
						],
					},
				};
			}

			if (
				req.method === "GET" &&
				req.path === "/api/kernel/vocab-library/courses/libcourse-6/decks"
			) {
				return {
					status: 200,
					body: {
						decks: [
							{
								id: "libdeck-101",
								courseId: "libcourse-6",
								title: "Lesson 1: Education",
								imageUrl: null,
								wordCount: 10,
								sortOrder: 1,
							},
							{
								id: "libdeck-102",
								courseId: "libcourse-6",
								title: "Lesson 2: Environment",
								imageUrl: null,
								wordCount: 12,
								sortOrder: 2,
							},
							{
								id: "libdeck-103",
								courseId: "libcourse-6",
								title: "Lesson 3: Health",
								imageUrl: null,
								wordCount: 8,
								sortOrder: 3,
							},
						],
					},
				};
			}

			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab-library/clone"
			) {
				srv.snapshot.vocabDecks.push(
					{
						id: "deck-cloned-102",
						classId: "cl-1",
						title: "Lesson 2: Environment",
						lang: "en",
						wordCount: 12,
						createdAt: "2026-10-18T01:00:00.000Z",
						sourceLibraryDeckId: "libdeck-102",
					},
					{
						id: "deck-cloned-103",
						classId: "cl-1",
						title: "Lesson 3: Health",
						lang: "en",
						wordCount: 8,
						createdAt: "2026-10-18T01:00:00.000Z",
						sourceLibraryDeckId: "libdeck-103",
					},
				);
				return {
					status: 201,
					body: {
						id: "deck-cloned-102",
						updated: 2,
						duplicates: [],
					},
				};
			}

			return undefined;
		});

		renderWithKernel(<VocabDeckList classId="cl-1" />);

		// Existing cloned deck already displays the "Thư viện" badge
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-deck-library-badge-deck-existing"),
			).toBeTruthy();
		});

		// Open library dialog
		fireEvent.click(screen.getByTestId("vocab-add-from-library"));

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-library-course-libcourse-6"),
			).toBeTruthy();
		});
		expect(screen.getByTestId("vocab-library-course-libcourse-7")).toBeTruthy();

		// Filter course list
		fireEvent.change(screen.getByTestId("vocab-library-course-search"), {
			target: { value: "IELTS" },
		});
		expect(screen.getByTestId("vocab-library-course-libcourse-6")).toBeTruthy();
		expect(screen.queryByTestId("vocab-library-course-libcourse-7")).toBeNull();

		// Select IELTS course -> Step 2 (decks)
		fireEvent.click(
			screen.getByTestId("vocab-library-select-course-libcourse-6"),
		);

		await waitFor(() => {
			expect(screen.getByTestId("vocab-library-deck-libdeck-101")).toBeTruthy();
		});

		// Deck 101 already exists in class -> shows "Đã có trong lớp" chip
		expect(
			screen.getByTestId("vocab-library-existing-chip-libdeck-101").textContent,
		).toContain("Đã có trong lớp");
		expect(
			screen.queryByTestId("vocab-library-existing-chip-libdeck-102"),
		).toBeNull();

		// Select libdeck-102 (12 words) and libdeck-103 (8 words) -> 2 bộ · 20 từ
		fireEvent.click(
			screen.getByTestId("vocab-library-deck-checkbox-libdeck-102"),
		);
		fireEvent.click(
			screen.getByTestId("vocab-library-deck-checkbox-libdeck-103"),
		);

		expect(
			screen.getByTestId("vocab-library-selection-summary").textContent,
		).toContain("Đã chọn 2 bộ · 20 từ");

		const confirmBtn = screen.getByTestId(
			"vocab-library-confirm-btn",
		) as HTMLButtonElement;
		expect(confirmBtn.disabled).toBe(false);
		fireEvent.click(confirmBtn);

		// Dialog closes after refreshed and new decks appear with "Thư viện" badge
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-deck-library-badge-deck-cloned-102"),
			).toBeTruthy();
		});
		expect(
			screen.getByTestId("vocab-deck-library-badge-deck-cloned-103"),
		).toBeTruthy();

		const cloneWrite = server.writes.find(
			(w) =>
				w.method === "POST" && w.path === "/api/kernel/vocab-library/clone",
		);
		expect(cloneWrite?.body).toEqual({
			classId: "cl-1",
			deckIds: ["libdeck-102", "libdeck-103"],
			groupByCourse: true,
			skipDuplicates: true,
		});
	});

	it("auto-batches >500 library statements sequentially without cap warning, reuses course group, and disables oversized single deck (>= 500 words)", async () => {
		const cloneBodies: Array<Record<string, unknown>> = [];
		startKernelServer(
			snapshotFixture({
				classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			}),
			(req, srv) => {
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses"
				) {
					return {
						status: 200,
						body: {
							courses: [
								{
									id: "libcourse-6",
									name: "IELTS CƠ BẢN",
									description: null,
									target: null,
									deckCount: 3,
									sortOrder: 1,
								},
							],
						},
					};
				}
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses/libcourse-6/decks"
				) {
					return {
						status: 200,
						body: {
							decks: [
								{
									id: "libdeck-big-1",
									courseId: "libcourse-6",
									title: "Big Lesson 1",
									imageUrl: null,
									wordCount: 300,
									sortOrder: 1,
								},
								{
									id: "libdeck-big-2",
									courseId: "libcourse-6",
									title: "Big Lesson 2",
									imageUrl: null,
									wordCount: 200,
									sortOrder: 2,
								},
								{
									id: "libdeck-oversized",
									courseId: "libcourse-6",
									title: "Oversized Lesson 500",
									imageUrl: null,
									wordCount: 500,
									sortOrder: 3,
								},
							],
						},
					};
				}
				if (
					req.method === "POST" &&
					req.path === "/api/kernel/vocab-library/clone"
				) {
					const body = req.body as {
						classId: string | null;
						deckIds: string[];
						groupByCourse?: boolean;
						skipDuplicates?: boolean;
					};
					cloneBodies.push(body);
					const groupId = "grp-course-6";
					if (!srv.snapshot.vocabGroups) {
						srv.snapshot.vocabGroups = [];
					}
					if (
						body.groupByCourse &&
						!srv.snapshot.vocabGroups.some((g) => g.id === groupId)
					) {
						srv.snapshot.vocabGroups.push({
							id: groupId,
							name: "IELTS CƠ BẢN",
							createdAt: "2026-10-19T00:00:00.000Z",
							updatedAt: "2026-10-19T00:00:00.000Z",
						});
					}
					for (const deckId of body.deckIds) {
						srv.snapshot.vocabDecks.push({
							id: `cloned-${deckId}`,
							classId: body.classId,
							groupId: body.groupByCourse ? groupId : null,
							title: deckId,
							lang: "en",
							wordCount: deckId === "libdeck-big-1" ? 300 : 200,
							createdAt: "2026-10-19T00:00:00.000Z",
							sourceLibraryDeckId: deckId,
						});
					}
					return {
						status: 201,
						body: {
							id: `cloned-${body.deckIds[0]}`,
							updated: body.deckIds.length,
							skipped: 0,
							duplicates: [],
						},
					};
				}
				return undefined;
			},
		);

		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-library-select-course-libcourse-6"),
			).toBeTruthy();
		});
		fireEvent.click(
			screen.getByTestId("vocab-library-select-course-libcourse-6"),
		);

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-library-deck-checkbox-libdeck-big-1"),
			).toBeTruthy();
		});

		// 500-word deck has disabled checkbox and oversized badge
		const oversizedCheckbox = screen.getByTestId(
			"vocab-library-deck-checkbox-libdeck-oversized",
		) as HTMLInputElement;
		expect(oversizedCheckbox.disabled).toBe(true);
		expect(
			screen.getByTestId("vocab-library-oversized-badge-libdeck-oversized")
				.textContent,
		).toContain("Vượt 499 từ/bộ");

		// Select-all selects the 2 batchable decks (300 + 200) and excludes oversized
		fireEvent.click(screen.getByTestId("vocab-library-select-all"));
		expect(oversizedCheckbox.checked).toBe(false);
		expect(screen.queryByTestId("vocab-library-cap-warning")).toBeNull();
		expect(
			screen.getByTestId("vocab-library-selection-summary").textContent,
		).toContain("Đã chọn 2 bộ · 500 từ (2 lượt gửi)");

		const confirmBtn = screen.getByTestId(
			"vocab-library-confirm-btn",
		) as HTMLButtonElement;
		expect(confirmBtn.disabled).toBe(false);
		fireEvent.click(confirmBtn);

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-deck-row-cloned-libdeck-big-2"),
			).toBeTruthy();
		});
		expect(cloneBodies).toEqual([
			{
				classId: "cl-1",
				deckIds: ["libdeck-big-1"],
				groupByCourse: true,
				skipDuplicates: true,
			},
			{
				classId: "cl-1",
				deckIds: ["libdeck-big-2"],
				groupByCourse: true,
				skipDuplicates: true,
			},
		]);
	});

	it("shows 'Đã có audio' in VocabWordRow when audioUrl is present and audioKey is null", () => {
		render(
			<VocabWordRow
				row={{
					id: "w-1",
					deckId: "d-1",
					word: "teacher",
					ipa: "/ˈtiːtʃər/",
					translation: "Giáo viên",
					audioKey: null,
					audioUrl:
						"https://mochien3.1-api.mochidemy.com/public/audios/question/teacher.mp3",
					sortOrder: 0,
				}}
				saving={false}
				onSave={async () => undefined}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
			/>,
		);

		expect(screen.getByText("Đã có audio")).toBeTruthy();
	});

	it("defaults to system library tab, switches to teacher decks tab, filters by source/search with debounce, clears filters, and clones into class", async () => {
		const initialSnapshot = snapshotFixture({
			classes: [
				classRow({ id: "cl-1", name: "IELTS 6.5" }),
				classRow({ id: "cl-2", name: "IELTS 7.5" }),
			],
			vocabDecks: [
				{
					id: "deck-in-cl1",
					classId: "cl-1",
					title: "Already In Target Class",
					lang: "en",
					wordCount: 9,
					createdAt: "2026-10-18T00:00:00.000Z",
					sourceLibraryDeckId: null,
					sourceDeckId: "deck-indep-dup",
				},
				{
					id: "deck-indep-dup",
					classId: null,
					title: "Academic Collocations",
					lessonNumber: 1,
					topic: "Writing Task 2",
					lang: "en",
					wordCount: 15,
					createdAt: "2026-10-18T01:00:00.000Z",
					sourceLibraryDeckId: null,
					sourceDeckId: null,
				},
				{
					id: "deck-indep-fresh",
					classId: null,
					title: "Speaking Idioms",
					lessonNumber: 3,
					topic: null,
					lang: "en",
					wordCount: 12,
					createdAt: "2026-10-18T02:00:00.000Z",
					sourceLibraryDeckId: null,
					sourceDeckId: null,
				},
				{
					id: "deck-cl2-env",
					classId: "cl-2",
					title: "Environment Mastery",
					lessonNumber: null,
					topic: "Climate Change",
					lang: "en",
					wordCount: 18,
					createdAt: "2026-10-18T03:00:00.000Z",
					sourceLibraryDeckId: null,
					sourceDeckId: null,
				},
			],
		});

		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (
				req.method === "GET" &&
				req.path === "/api/kernel/vocab-library/courses"
			) {
				return { status: 200, body: { courses: [] } };
			}
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/clone"
			) {
				const body = req.body as { classId: string | null; deckIds: string[] };
				body.deckIds.forEach((sourceId, idx) => {
					const src = srv.snapshot.vocabDecks.find((d) => d.id === sourceId);
					srv.snapshot.vocabDecks.push({
						id: `deck-cloned-${idx + 1}`,
						classId: body.classId,
						title: src?.title ?? sourceId,
						lessonNumber: src?.lessonNumber ?? null,
						topic: src?.topic ?? null,
						lang: src?.lang ?? "en",
						wordCount: src?.wordCount ?? 0,
						createdAt: "2026-10-19T00:00:00.000Z",
						sourceLibraryDeckId: null,
						sourceDeckId: sourceId,
					});
				});
				return {
					status: 201,
					body: {
						id: "deck-cloned-1",
						updated: body.deckIds.length,
						duplicates: [],
					},
				};
			}
			return undefined;
		});

		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("vocab-add-from-library"));

		// Default active tab is "Thư viện hệ thống"
		const libraryTab = screen.getByRole("tab", { name: "Thư viện hệ thống" });
		const teacherTab = screen.getByRole("tab", { name: "Bộ từ đã tạo" });
		expect(libraryTab.getAttribute("aria-selected")).toBe("true");
		expect(teacherTab.getAttribute("aria-selected")).toBe("false");
		expect(screen.getByTestId("vocab-library-courses-step")).toBeTruthy();

		// Switch to "Bộ từ đã tạo"
		fireEvent.click(teacherTab);
		expect(teacherTab.getAttribute("aria-selected")).toBe("true");
		expect(screen.getByTestId("vocab-teacher-decks-tab")).toBeTruthy();

		// Excludes current class deck; defaults source filter to "independent" ("Ngân hàng riêng")
		expect(
			(screen.getByTestId("vocab-teacher-source-filter") as HTMLSelectElement)
				.value,
		).toBe("independent");
		expect(screen.queryByTestId("vocab-teacher-deck-deck-in-cl1")).toBeNull();
		expect(
			screen.getByTestId("vocab-teacher-deck-deck-indep-dup"),
		).toBeTruthy();
		expect(
			screen.getByTestId("vocab-teacher-deck-deck-indep-fresh"),
		).toBeTruthy();
		expect(screen.queryByTestId("vocab-teacher-deck-deck-cl2-env")).toBeNull();

		// Source badges, lesson/topic metadata, duplicate chip, and disabled checkbox for existing deck
		expect(
			screen.getByTestId("vocab-teacher-source-badge-deck-indep-dup")
				.textContent,
		).toBe("Riêng");
		expect(
			screen.getByTestId("vocab-teacher-lesson-meta-deck-indep-dup")
				.textContent,
		).toBe("Buổi 01 · Writing Task 2");
		expect(
			screen.getByTestId("vocab-teacher-existing-chip-deck-indep-dup")
				.textContent,
		).toBe("Đã có trong lớp");
		expect(
			(
				screen.getByTestId(
					"vocab-teacher-deck-checkbox-deck-indep-dup",
				) as HTMLInputElement
			).disabled,
		).toBe(true);

		expect(
			screen.getByTestId("vocab-teacher-lesson-meta-deck-indep-fresh")
				.textContent,
		).toBe("Buổi 03");
		expect(
			screen.queryByTestId("vocab-teacher-existing-chip-deck-indep-fresh"),
		).toBeNull();

		// Filter by source dropdown: "all" reveals class deck too
		fireEvent.change(screen.getByTestId("vocab-teacher-source-filter"), {
			target: { value: "all" },
		});
		expect(
			screen.getByTestId("vocab-teacher-source-badge-deck-cl2-env").textContent,
		).toBe("Lớp IELTS 7.5");
		expect(
			screen.getByTestId("vocab-teacher-lesson-meta-deck-cl2-env").textContent,
		).toBe("Climate Change");

		// Filter by specific class
		fireEvent.change(screen.getByTestId("vocab-teacher-source-filter"), {
			target: { value: "class:cl-2" },
		});
		expect(screen.getByTestId("vocab-teacher-deck-deck-cl2-env")).toBeTruthy();
		expect(
			screen.queryByTestId("vocab-teacher-deck-deck-indep-dup"),
		).toBeNull();

		// Clear filters resets to defaultSourceFilter ("independent")
		fireEvent.click(screen.getByTestId("vocab-teacher-clear-filters"));
		expect(
			(screen.getByTestId("vocab-teacher-source-filter") as HTMLSelectElement)
				.value,
		).toBe("independent");
		expect(
			screen.getByTestId("vocab-teacher-deck-deck-indep-dup"),
		).toBeTruthy();
		expect(screen.queryByTestId("vocab-teacher-deck-deck-cl2-env")).toBeNull();

		// Switch to "all" for topic & class search across all candidates
		fireEvent.change(screen.getByTestId("vocab-teacher-source-filter"), {
			target: { value: "all" },
		});

		// Search by topic (debounced 300ms)
		fireEvent.change(screen.getByTestId("vocab-teacher-deck-search"), {
			target: { value: "climate" },
		});
		await waitFor(
			() => {
				expect(
					screen.queryByTestId("vocab-teacher-deck-deck-indep-dup"),
				).toBeNull();
			},
			{ timeout: 1000 },
		);
		expect(screen.getByTestId("vocab-teacher-deck-deck-cl2-env")).toBeTruthy();

		// Search by class name
		fireEvent.change(screen.getByTestId("vocab-teacher-deck-search"), {
			target: { value: "IELTS 7.5" },
		});
		await waitFor(
			() => {
				expect(
					screen.getByTestId("vocab-teacher-deck-deck-cl2-env"),
				).toBeTruthy();
			},
			{ timeout: 1000 },
		);

		// Search with zero matches shows empty state and clear button
		fireEvent.change(screen.getByTestId("vocab-teacher-deck-search"), {
			target: { value: "khong-ton-tai" },
		});
		await waitFor(
			() => {
				expect(screen.getByText("Không tìm thấy bộ từ phù hợp.")).toBeTruthy();
			},
			{ timeout: 1000 },
		);
		fireEvent.click(screen.getByTestId("vocab-teacher-clear-filters"));
		expect(
			screen.getByTestId("vocab-teacher-deck-deck-indep-fresh"),
		).toBeTruthy();

		// Switch to "all" so we can select one independent deck + one class deck
		fireEvent.change(screen.getByTestId("vocab-teacher-source-filter"), {
			target: { value: "all" },
		});

		// Select two teacher decks -> verify selection summary and confirm button
		fireEvent.click(
			screen.getByTestId("vocab-teacher-deck-checkbox-deck-indep-fresh"),
		);
		fireEvent.click(
			screen.getByTestId("vocab-teacher-deck-checkbox-deck-cl2-env"),
		);
		expect(
			screen.getByTestId("vocab-library-selection-summary").textContent,
		).toContain("Đã chọn 2 bộ · 30 từ");

		const confirmBtn = screen.getByTestId(
			"vocab-library-confirm-btn",
		) as HTMLButtonElement;
		expect(confirmBtn.textContent).toBe("Thêm vào lớp");
		expect(confirmBtn.disabled).toBe(false);
		fireEvent.click(confirmBtn);

		// Refreshes snapshot and renders cloned decks in VocabDeckList
		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-row-deck-cloned-1")).toBeTruthy();
		});
		expect(screen.getByTestId("vocab-deck-row-deck-cloned-2")).toBeTruthy();

		const cloneWrite = server.writes.find(
			(w) => w.method === "POST" && w.path === "/api/kernel/vocab/decks/clone",
		);
		expect(cloneWrite?.body).toEqual({
			classId: "cl-1",
			deckIds: ["deck-indep-fresh", "deck-cl2-env"],
			skipDuplicates: true,
		});
	});

	it("allows selecting >500 words across batches on teacher tab without cap warning, and clears selections when switching back to library tab", async () => {
		startKernelServer(
			snapshotFixture({
				classes: [
					classRow({ id: "cl-1", name: "IELTS 6.5" }),
					classRow({ id: "cl-2", name: "IELTS 7.0" }),
				],
				vocabDecks: [
					{
						id: "deck-big-1",
						classId: "cl-2",
						title: "Large Pack 1",
						lang: "en",
						wordCount: 300,
						createdAt: "2026-10-18T01:00:00.000Z",
						sourceLibraryDeckId: null,
					},
					{
						id: "deck-big-2",
						classId: "cl-2",
						title: "Large Pack 2",
						lang: "en",
						wordCount: 250,
						createdAt: "2026-10-18T02:00:00.000Z",
						sourceLibraryDeckId: null,
					},
				],
			}),
			(req) => {
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses"
				) {
					return { status: 200, body: { courses: [] } };
				}
				return undefined;
			},
		);

		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		fireEvent.click(screen.getByRole("tab", { name: "Bộ từ đã tạo" }));

		// Select all picks both decks (550 words across 2 batches) with no blocking cap warning
		fireEvent.click(screen.getByTestId("vocab-teacher-select-all"));
		expect(
			screen.getByTestId("vocab-library-selection-summary").textContent,
		).toContain("Đã chọn 2 bộ · 550 từ (2 lượt gửi)");
		expect(screen.queryByTestId("vocab-library-batch-hint")).toBeNull();
		expect(screen.queryByTestId("vocab-library-cap-warning")).toBeNull();
		expect(
			(screen.getByTestId("vocab-library-confirm-btn") as HTMLButtonElement)
				.disabled,
		).toBe(false);

		// Switching back to "Thư viện hệ thống" clears selections and notices
		fireEvent.click(screen.getByRole("tab", { name: "Thư viện hệ thống" }));
		expect(
			screen.getByTestId("vocab-library-selection-summary").textContent,
		).toContain("Đã chọn 0 bộ · 0 từ");
		expect(screen.queryByTestId("vocab-library-cap-warning")).toBeNull();
		expect(screen.queryByTestId("vocab-library-batch-hint")).toBeNull();
	});

	it("works in Hub mode (classId=null): excludes independent decks, shows 'Đã có trong hub', and dispatches classId=null", async () => {
		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-2", name: "IELTS 7.0" })],
			vocabDecks: [
				{
					id: "deck-hub-existing",
					classId: null,
					title: "Hub Own Deck",
					lang: "en",
					wordCount: 10,
					createdAt: "2026-10-18T00:00:00.000Z",
					sourceLibraryDeckId: null,
					sourceDeckId: "deck-cl2-cloned-before",
				},
				{
					id: "deck-cl2-cloned-before",
					classId: "cl-2",
					title: "Class Deck Already In Hub",
					lang: "en",
					wordCount: 14,
					createdAt: "2026-10-18T01:00:00.000Z",
					sourceLibraryDeckId: null,
					sourceDeckId: null,
				},
				{
					id: "deck-cl2-new",
					classId: "cl-2",
					title: "Class Deck To Hub",
					lang: "en",
					wordCount: 22,
					createdAt: "2026-10-18T02:00:00.000Z",
					sourceLibraryDeckId: null,
					sourceDeckId: null,
				},
			],
		});

		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (
				req.method === "GET" &&
				req.path === "/api/kernel/vocab-library/courses"
			) {
				return { status: 200, body: { courses: [] } };
			}
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/clone"
			) {
				const body = req.body as { classId: string | null; deckIds: string[] };
				srv.snapshot.vocabDecks.push({
					id: "deck-hub-cloned-1",
					classId: body.classId,
					title: "Class Deck To Hub",
					lang: "en",
					wordCount: 22,
					createdAt: "2026-10-19T00:00:00.000Z",
					sourceLibraryDeckId: null,
					sourceDeckId: "deck-cl2-new",
				});
				return {
					status: 201,
					body: { id: "deck-hub-cloned-1", updated: 1, duplicates: [] },
				};
			}
			return undefined;
		});

		renderWithKernel(<VocabDeckList classId={null} />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		fireEvent.click(screen.getByRole("tab", { name: "Bộ từ đã tạo" }));

		// Excludes independent Hub decks (classId === null), shows class decks
		expect(
			screen.queryByTestId("vocab-teacher-deck-deck-hub-existing"),
		).toBeNull();
		expect(
			screen.getByTestId("vocab-teacher-deck-deck-cl2-cloned-before"),
		).toBeTruthy();
		expect(screen.getByTestId("vocab-teacher-deck-deck-cl2-new")).toBeTruthy();

		// Duplicate chip uses Hub wording
		expect(
			screen.getByTestId("vocab-teacher-existing-chip-deck-cl2-cloned-before")
				.textContent,
		).toBe("Đã có trong hub");

		// Select class deck and confirm -> button says "Thêm bộ từ" and sends classId: null
		fireEvent.click(
			screen.getByTestId("vocab-teacher-deck-checkbox-deck-cl2-new"),
		);
		const confirmBtn = screen.getByTestId(
			"vocab-library-confirm-btn",
		) as HTMLButtonElement;
		expect(confirmBtn.textContent).toBe("Thêm bộ từ");
		fireEvent.click(confirmBtn);

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-deck-row-deck-hub-cloned-1"),
			).toBeTruthy();
		});

		const cloneWrite = server.writes.find(
			(w) => w.method === "POST" && w.path === "/api/kernel/vocab/decks/clone",
		);
		expect(cloneWrite?.body).toEqual({
			classId: null,
			deckIds: ["deck-cl2-new"],
			skipDuplicates: true,
		});
	});

	it("renders empty candidate state when no teacher decks exist from other sources", async () => {
		startKernelServer(
			snapshotFixture({
				classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
				vocabDecks: [
					{
						id: "deck-only-in-cl1",
						classId: "cl-1",
						title: "Only In Current Class",
						lang: "en",
						wordCount: 5,
						createdAt: "2026-10-18T00:00:00.000Z",
						sourceLibraryDeckId: null,
					},
				],
			}),
			(req) => {
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses"
				) {
					return { status: 200, body: { courses: [] } };
				}
				return undefined;
			},
		);

		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		fireEvent.click(screen.getByRole("tab", { name: "Bộ từ đã tạo" }));

		expect(
			screen.getByText(/Chưa có bộ từ đã tạo nào từ lớp khác/),
		).toBeTruthy();
		expect(screen.queryByTestId("vocab-teacher-deck-search")).toBeNull();
	});

	it("filters teacher decks by group, combines group + source + search (including group name), renders group badges, and clears all filters", async () => {
		startKernelServer(
			snapshotFixture({
				classes: [
					classRow({ id: "cl-1", name: "IELTS 6.5" }),
					classRow({ id: "cl-2", name: "IELTS 7.5" }),
				],
				vocabGroups: [
					{
						id: "grp-toeic",
						name: "TOEIC 700+",
						createdAt: "2026-10-18T00:00:00.000Z",
						updatedAt: "2026-10-18T00:00:00.000Z",
					},
					{
						id: "grp-ielts",
						name: "IELTS Foundation",
						createdAt: "2026-10-18T00:00:00.000Z",
						updatedAt: "2026-10-18T00:00:00.000Z",
					},
				],
				vocabDecks: [
					{
						id: "deck-ielts-indep",
						classId: null,
						groupId: "grp-ielts",
						title: "Unit 1: Education",
						lang: "en",
						wordCount: 20,
						createdAt: "2026-10-18T01:00:00.000Z",
						sourceLibraryDeckId: null,
					},
					{
						id: "deck-ielts-cl2",
						classId: "cl-2",
						groupId: "grp-ielts",
						title: "Unit 2: Health",
						lang: "en",
						wordCount: 25,
						createdAt: "2026-10-18T02:00:00.000Z",
						sourceLibraryDeckId: null,
					},
					{
						id: "deck-toeic-cl2",
						classId: "cl-2",
						groupId: "grp-toeic",
						title: "Office Essentials",
						lang: "en",
						wordCount: 18,
						createdAt: "2026-10-18T03:00:00.000Z",
						sourceLibraryDeckId: null,
					},
					{
						id: "deck-ungrouped",
						classId: null,
						groupId: null,
						title: "Misc Vocabulary",
						lang: "en",
						wordCount: 10,
						createdAt: "2026-10-18T04:00:00.000Z",
						sourceLibraryDeckId: null,
					},
				],
			}),
			(req) => {
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses"
				) {
					return { status: 200, body: { courses: [] } };
				}
				return undefined;
			},
		);

		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		fireEvent.click(screen.getByRole("tab", { name: "Bộ từ đã tạo" }));

		// Switch source filter from default "independent" to "all" so all groups & ungrouped decks show
		fireEvent.change(screen.getByTestId("vocab-teacher-source-filter"), {
			target: { value: "all" },
		});

		// Group filter lists "Tất cả nhóm", sorted groups A-Z, and "Chưa phân nhóm"
		const groupFilter = screen.getByTestId(
			"vocab-teacher-group-filter",
		) as HTMLSelectElement;
		const optionLabels = Array.from(groupFilter.options).map((o) => o.text);
		expect(optionLabels).toEqual([
			"Tất cả nhóm",
			"IELTS Foundation",
			"TOEIC 700+",
			"Chưa phân nhóm",
		]);

		// Group badges rendered only for grouped decks
		expect(
			screen.getByTestId("vocab-teacher-group-badge-deck-ielts-indep")
				.textContent,
		).toBe("IELTS Foundation");
		expect(
			screen.getByTestId("vocab-teacher-group-badge-deck-toeic-cl2")
				.textContent,
		).toBe("TOEIC 700+");
		expect(
			screen.queryByTestId("vocab-teacher-group-badge-deck-ungrouped"),
		).toBeNull();

		// Filter by group "IELTS Foundation" -> shows 2 decks
		fireEvent.change(groupFilter, { target: { value: "group:grp-ielts" } });
		expect(
			screen.getByTestId("vocab-teacher-deck-deck-ielts-indep"),
		).toBeTruthy();
		expect(
			screen.getByTestId("vocab-teacher-deck-deck-ielts-cl2"),
		).toBeTruthy();
		expect(
			screen.queryByTestId("vocab-teacher-deck-deck-toeic-cl2"),
		).toBeNull();
		expect(
			screen.queryByTestId("vocab-teacher-deck-deck-ungrouped"),
		).toBeNull();

		// Combine with Source filter "Lớp IELTS 7.5" -> only deck-ielts-cl2 remains
		fireEvent.change(screen.getByTestId("vocab-teacher-source-filter"), {
			target: { value: "class:cl-2" },
		});
		expect(
			screen.getByTestId("vocab-teacher-deck-deck-ielts-cl2"),
		).toBeTruthy();
		expect(
			screen.queryByTestId("vocab-teacher-deck-deck-ielts-indep"),
		).toBeNull();

		// Clear filters resets source back to default ("independent"), group to "all", search to ""
		fireEvent.click(screen.getByTestId("vocab-teacher-clear-filters"));
		expect(groupFilter.value).toBe("all");
		expect(
			(screen.getByTestId("vocab-teacher-source-filter") as HTMLSelectElement)
				.value,
		).toBe("independent");
		fireEvent.change(screen.getByTestId("vocab-teacher-source-filter"), {
			target: { value: "all" },
		});
		expect(
			screen.getByTestId("vocab-teacher-deck-deck-ungrouped"),
		).toBeTruthy();

		// Filter by "Chưa phân nhóm"
		fireEvent.change(groupFilter, { target: { value: "ungrouped" } });
		expect(
			screen.getByTestId("vocab-teacher-deck-deck-ungrouped"),
		).toBeTruthy();
		expect(
			screen.queryByTestId("vocab-teacher-deck-deck-ielts-indep"),
		).toBeNull();

		// Clear filters then switch to "all" and search by group name (debounced)
		fireEvent.click(screen.getByTestId("vocab-teacher-clear-filters"));
		fireEvent.change(screen.getByTestId("vocab-teacher-source-filter"), {
			target: { value: "all" },
		});
		fireEvent.change(screen.getByTestId("vocab-teacher-deck-search"), {
			target: { value: "toeic 700+" },
		});
		await waitFor(
			() => {
				expect(
					screen.queryByTestId("vocab-teacher-deck-deck-ielts-indep"),
				).toBeNull();
			},
			{ timeout: 1000 },
		);
		expect(
			screen.getByTestId("vocab-teacher-deck-deck-toeic-cl2"),
		).toBeTruthy();
	});

	it("toggles filtered selection additively across groups without wiping selections from other groups", async () => {
		startKernelServer(
			snapshotFixture({
				classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
				vocabGroups: [
					{
						id: "grp-a",
						name: "Nhóm A",
						createdAt: "2026-10-18T00:00:00.000Z",
						updatedAt: "2026-10-18T00:00:00.000Z",
					},
					{
						id: "grp-b",
						name: "Nhóm B",
						createdAt: "2026-10-18T00:00:00.000Z",
						updatedAt: "2026-10-18T00:00:00.000Z",
					},
				],
				vocabDecks: [
					{
						id: "deck-a1",
						classId: null,
						groupId: "grp-a",
						title: "Group A Deck 1",
						lang: "en",
						wordCount: 15,
						createdAt: "2026-10-18T01:00:00.000Z",
						sourceLibraryDeckId: null,
					},
					{
						id: "deck-a2",
						classId: null,
						groupId: "grp-a",
						title: "Group A Deck 2",
						lang: "en",
						wordCount: 20,
						createdAt: "2026-10-18T02:00:00.000Z",
						sourceLibraryDeckId: null,
					},
					{
						id: "deck-b1",
						classId: null,
						groupId: "grp-b",
						title: "Group B Deck 1",
						lang: "en",
						wordCount: 30,
						createdAt: "2026-10-18T03:00:00.000Z",
						sourceLibraryDeckId: null,
					},
				],
			}),
			(req) => {
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses"
				) {
					return { status: 200, body: { courses: [] } };
				}
				return undefined;
			},
		);

		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		fireEvent.click(screen.getByRole("tab", { name: "Bộ từ đã tạo" }));

		const groupFilter = screen.getByTestId("vocab-teacher-group-filter");
		const selectAllBtn = () => screen.getByTestId("vocab-teacher-select-all");

		// Filter Group A -> click "Chọn tất cả" -> selects 2 decks (35 words)
		fireEvent.change(groupFilter, { target: { value: "group:grp-a" } });
		expect(selectAllBtn().textContent).toBe("Chọn tất cả");
		fireEvent.click(selectAllBtn());
		expect(selectAllBtn().textContent).toBe("Bỏ chọn nhóm lọc");
		expect(
			screen.getByTestId("vocab-library-selection-summary").textContent,
		).toContain("Đã chọn 2 bộ · 35 từ");

		// Switch to Group B -> button reads "Chọn tất cả" -> click adds Group B while keeping Group A
		fireEvent.change(groupFilter, { target: { value: "group:grp-b" } });
		expect(selectAllBtn().textContent).toBe("Chọn tất cả");
		fireEvent.click(selectAllBtn());
		expect(selectAllBtn().textContent).toBe("Bỏ chọn nhóm lọc");
		expect(
			screen.getByTestId("vocab-library-selection-summary").textContent,
		).toContain("Đã chọn 3 bộ · 65 từ");

		// Click "Bỏ chọn nhóm lọc" on Group B -> removes only Group B, Group A remains selected
		fireEvent.click(selectAllBtn());
		expect(selectAllBtn().textContent).toBe("Chọn tất cả");
		expect(
			screen.getByTestId("vocab-library-selection-summary").textContent,
		).toContain("Đã chọn 2 bộ · 35 từ");

		// Switch back to Group A -> both checkboxes still checked
		fireEvent.change(groupFilter, { target: { value: "group:grp-a" } });
		expect(selectAllBtn().textContent).toBe("Bỏ chọn nhóm lọc");
		expect(
			(
				screen.getByTestId(
					"vocab-teacher-deck-checkbox-deck-a1",
				) as HTMLInputElement
			).checked,
		).toBe(true);
		expect(
			(
				screen.getByTestId(
					"vocab-teacher-deck-checkbox-deck-a2",
				) as HTMLInputElement
			).checked,
		).toBe(true);
	});

	it("auto-batches large teacher deck clone (>500 words) into sequential requests, refreshes snapshot once, and closes modal", async () => {
		const toastSuccessSpy = vi.spyOn(toast, "success");
		const bulkDecks = Array.from({ length: 20 }, (_, idx) => ({
			id: `deck-bulk-${idx + 1}`,
			classId: null,
			groupId: "grp-bulk",
			title: `Bulk Deck ${idx + 1}`,
			lang: "en",
			wordCount: 30,
			createdAt: `2026-10-18T00:${String(idx).padStart(2, "0")}:00.000Z`,
			sourceLibraryDeckId: null,
		}));

		let cloneSeq = 0;
		const server = startKernelServer(
			snapshotFixture({
				classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
				vocabGroups: [
					{
						id: "grp-bulk",
						name: "Bộ 20 bài",
						createdAt: "2026-10-18T00:00:00.000Z",
						updatedAt: "2026-10-18T00:00:00.000Z",
					},
				],
				vocabDecks: [...bulkDecks],
			}),
			(req, srv) => {
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses"
				) {
					return { status: 200, body: { courses: [] } };
				}
				if (
					req.method === "POST" &&
					req.path === "/api/kernel/vocab/decks/clone"
				) {
					const body = req.body as {
						classId: string | null;
						deckIds: string[];
					};
					for (const sourceId of body.deckIds) {
						cloneSeq += 1;
						const src = srv.snapshot.vocabDecks.find((d) => d.id === sourceId);
						srv.snapshot.vocabDecks.push({
							id: `cloned-${cloneSeq}`,
							classId: body.classId,
							groupId: src?.groupId ?? null,
							title: src?.title ?? sourceId,
							lang: "en",
							wordCount: src?.wordCount ?? 30,
							createdAt: "2026-10-19T00:00:00.000Z",
							sourceLibraryDeckId: null,
							sourceDeckId: sourceId,
						});
					}
					return {
						status: 201,
						body: {
							id: `cloned-${cloneSeq}`,
							updated: body.deckIds.length,
							duplicates: [],
						},
					};
				}
				return undefined;
			},
		);

		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy();
		});
		const loadsBeforeClone = server.snapshotLoads;

		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		fireEvent.click(screen.getByRole("tab", { name: "Bộ từ đã tạo" }));
		fireEvent.click(screen.getByTestId("vocab-teacher-select-all"));

		// 20 decks x 30 words = 600 words -> 2 batches (16 decks + 4 decks), no cap warning
		expect(screen.queryByTestId("vocab-library-cap-warning")).toBeNull();
		expect(
			screen.getByTestId("vocab-library-selection-summary").textContent,
		).toContain("Đã chọn 20 bộ · 600 từ (2 lượt gửi)");

		const confirmBtn = screen.getByTestId(
			"vocab-library-confirm-btn",
		) as HTMLButtonElement;
		expect(confirmBtn.disabled).toBe(false);
		fireEvent.click(confirmBtn);

		// Modal closes and all 20 cloned decks appear in VocabDeckList
		await waitFor(() => {
			expect(screen.queryByTestId("vocab-teacher-decks-tab")).toBeNull();
		});
		expect(screen.getByTestId("vocab-deck-row-cloned-1")).toBeTruthy();
		expect(screen.getByTestId("vocab-deck-row-cloned-20")).toBeTruthy();

		// Exactly 2 sequential POST clone requests, each within <= 50 decks & <= 500 statements
		const cloneWrites = server.writes.filter(
			(w) => w.method === "POST" && w.path === "/api/kernel/vocab/decks/clone",
		);
		expect(cloneWrites).toHaveLength(2);
		const firstBody = cloneWrites[0]?.body as {
			classId: string | null;
			deckIds: string[];
		};
		const secondBody = cloneWrites[1]?.body as {
			classId: string | null;
			deckIds: string[];
		};
		expect(firstBody.classId).toBe("cl-1");
		expect(secondBody.classId).toBe("cl-1");
		expect(firstBody.deckIds).toHaveLength(16);
		expect(secondBody.deckIds).toHaveLength(4);
		expect(firstBody.deckIds.length * 31).toBeLessThanOrEqual(500);
		expect(secondBody.deckIds.length * 31).toBeLessThanOrEqual(500);
		expect([...firstBody.deckIds, ...secondBody.deckIds]).toEqual(
			bulkDecks.map((d) => d.id),
		);

		// Snapshot refreshed ONCE at the end
		expect(server.snapshotLoads - loadsBeforeClone).toBe(1);
		expect(toastSuccessSpy).toHaveBeenCalledWith("Đã thêm 20 bộ từ vào lớp.");
	});

	it("handles partial multi-batch failure cleanly: refreshes committed batch, keeps only remaining decks selected, and retries remaining", async () => {
		const bulkDecks = Array.from({ length: 20 }, (_, idx) => ({
			id: `deck-retry-${idx + 1}`,
			classId: null,
			groupId: "grp-retry",
			title: `Retry Deck ${idx + 1}`,
			lang: "en",
			wordCount: 30,
			createdAt: `2026-10-18T00:${String(idx).padStart(2, "0")}:00.000Z`,
			sourceLibraryDeckId: null,
		}));

		let postAttempt = 0;
		let cloneSeq = 0;
		const server = startKernelServer(
			snapshotFixture({
				classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
				vocabGroups: [
					{
						id: "grp-retry",
						name: "Nhóm retry",
						createdAt: "2026-10-18T00:00:00.000Z",
						updatedAt: "2026-10-18T00:00:00.000Z",
					},
				],
				vocabDecks: [...bulkDecks],
			}),
			(req, srv) => {
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses"
				) {
					return { status: 200, body: { courses: [] } };
				}
				if (
					req.method === "POST" &&
					req.path === "/api/kernel/vocab/decks/clone"
				) {
					postAttempt += 1;
					// Fail the 2nd batch once with 422, succeed on subsequent retry
					if (postAttempt === 2) {
						return {
							status: 422,
							body: { error: "BATCH_LIMIT", reason: "Lỗi tạm thời lượt 2" },
						};
					}
					const body = req.body as {
						classId: string | null;
						deckIds: string[];
					};
					for (const sourceId of body.deckIds) {
						cloneSeq += 1;
						const src = srv.snapshot.vocabDecks.find((d) => d.id === sourceId);
						srv.snapshot.vocabDecks.push({
							id: `retry-cloned-${cloneSeq}`,
							classId: body.classId,
							groupId: src?.groupId ?? null,
							title: src?.title ?? sourceId,
							lang: "en",
							wordCount: src?.wordCount ?? 30,
							createdAt: "2026-10-19T00:00:00.000Z",
							sourceLibraryDeckId: null,
							sourceDeckId: sourceId,
						});
					}
					return {
						status: 201,
						body: {
							id: `retry-cloned-${cloneSeq}`,
							updated: body.deckIds.length,
							duplicates: [],
						},
					};
				}
				return undefined;
			},
		);

		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy();
		});
		const loadsBeforeClone = server.snapshotLoads;

		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		fireEvent.click(screen.getByRole("tab", { name: "Bộ từ đã tạo" }));
		fireEvent.click(screen.getByTestId("vocab-teacher-select-all"));
		fireEvent.click(screen.getByTestId("vocab-library-confirm-btn"));

		// Modal stays open with partial-progress notice and ONLY the remaining 4 decks selected
		await waitFor(() => {
			expect(screen.getByTestId("vocab-library-status-notice")).toBeTruthy();
		});
		expect(
			screen.getByTestId("vocab-library-status-notice").textContent,
		).toContain("Đã thêm 16/20 bộ — còn 4 bộ chưa thêm được");
		expect(
			screen.getByTestId("vocab-library-selection-summary").textContent,
		).toContain("Đã chọn 4 bộ · 120 từ");

		// Snapshot refreshed once to reconcile committed batch 1
		expect(server.snapshotLoads - loadsBeforeClone).toBe(1);
		// Batch 1 decks are unchecked & marked "Đã có trong lớp"; batch 2 decks remain checked
		expect(
			(
				screen.getByTestId(
					"vocab-teacher-deck-checkbox-deck-retry-1",
				) as HTMLInputElement
			).checked,
		).toBe(false);
		expect(
			screen.getByTestId("vocab-teacher-existing-chip-deck-retry-1"),
		).toBeTruthy();
		expect(
			(
				screen.getByTestId(
					"vocab-teacher-deck-checkbox-deck-retry-17",
				) as HTMLInputElement
			).checked,
		).toBe(true);

		// Click confirm again -> retries ONLY the remaining 4 decks and closes modal
		fireEvent.click(screen.getByTestId("vocab-library-confirm-btn"));
		await waitFor(() => {
			expect(screen.queryByTestId("vocab-teacher-decks-tab")).toBeNull();
		});

		const cloneWrites = server.writes.filter(
			(w) => w.method === "POST" && w.path === "/api/kernel/vocab/decks/clone",
		);
		expect(cloneWrites).toHaveLength(3);
		const retryBody = cloneWrites[2]?.body as { deckIds: string[] } | undefined;
		expect(retryBody?.deckIds).toEqual([
			"deck-retry-17",
			"deck-retry-18",
			"deck-retry-19",
			"deck-retry-20",
		]);
		expect(screen.getByTestId("vocab-deck-row-retry-cloned-20")).toBeTruthy();
	});

	it("disables oversized single deck (>= 500 words) with warning badge and excludes it from select-all", async () => {
		startKernelServer(
			snapshotFixture({
				classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
				vocabDecks: [
					{
						id: "deck-normal",
						classId: null,
						title: "Normal Deck",
						lang: "en",
						wordCount: 40,
						createdAt: "2026-10-18T01:00:00.000Z",
						sourceLibraryDeckId: null,
					},
					{
						id: "deck-oversized",
						classId: null,
						title: "Oversized Deck",
						lang: "en",
						wordCount: 500,
						createdAt: "2026-10-18T02:00:00.000Z",
						sourceLibraryDeckId: null,
					},
				],
			}),
			(req) => {
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses"
				) {
					return { status: 200, body: { courses: [] } };
				}
				return undefined;
			},
		);

		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		fireEvent.click(screen.getByRole("tab", { name: "Bộ từ đã tạo" }));

		const oversizedCheckbox = screen.getByTestId(
			"vocab-teacher-deck-checkbox-deck-oversized",
		) as HTMLInputElement;
		expect(oversizedCheckbox.disabled).toBe(true);
		expect(
			screen.getByTestId("vocab-teacher-oversized-badge-deck-oversized")
				.textContent,
		).toContain("Vượt 499 từ/bộ");

		// Select all selects only the normal deck and ignores the oversized deck
		fireEvent.click(screen.getByTestId("vocab-teacher-select-all"));
		expect(
			screen.getByTestId("vocab-library-selection-summary").textContent,
		).toContain("Đã chọn 1 bộ · 40 từ");
		expect(
			(
				screen.getByTestId(
					"vocab-teacher-deck-checkbox-deck-normal",
				) as HTMLInputElement
			).checked,
		).toBe(true);
		expect(oversizedCheckbox.checked).toBe(false);

		// When search matches only the oversized deck, select-all is disabled
		fireEvent.change(screen.getByTestId("vocab-teacher-deck-search"), {
			target: { value: "Oversized" },
		});
		await waitFor(
			() => {
				expect(
					screen.queryByTestId("vocab-teacher-deck-deck-normal"),
				).toBeNull();
			},
			{ timeout: 1000 },
		);
		expect(
			(screen.getByTestId("vocab-teacher-select-all") as HTMLButtonElement)
				.disabled,
		).toBe(true);
	});

	it("renders collapsible teacher group sections with tri-state group checkboxes, canonical dedup chips/lock, and full-group status badge", async () => {
		startKernelServer(
			snapshotFixture({
				classes: [
					classRow({ id: "cl-1", name: "IELTS 6.5" }),
					classRow({ id: "cl-2", name: "IELTS 7.5" }),
				],
				vocabGroups: [
					{
						id: "grp-a",
						name: "Nhóm A",
						createdAt: "2026-10-18T00:00:00.000Z",
						updatedAt: "2026-10-18T00:00:00.000Z",
					},
					{
						id: "grp-full",
						name: "Nhóm Đã Đủ",
						createdAt: "2026-10-19T00:00:00.000Z",
						updatedAt: "2026-10-19T00:00:00.000Z",
					},
				],
				vocabDecks: [
					// Target class already has sibling via shared bank deck & library origin
					{
						id: "d-cl1-sib",
						classId: "cl-1",
						groupId: "grp-a",
						title: "Target Sibling",
						lang: "en",
						wordCount: 10,
						sourceDeckId: "d-bank-root",
						sourceLibraryDeckId: null,
						createdAt: "2026-10-18T00:00:00.000Z",
					},
					{
						id: "d-cl1-lib",
						classId: "cl-1",
						groupId: "grp-full",
						title: "Target From Lib",
						lang: "en",
						wordCount: 10,
						sourceLibraryDeckId: "lib-shared-1",
						createdAt: "2026-10-18T00:01:00.000Z",
					},
					// Teacher candidates in Ngân hàng riêng
					{
						id: "d-grp-a-fresh",
						classId: null,
						groupId: "grp-a",
						title: "A Fresh",
						lang: "en",
						wordCount: 12,
						sourceLibraryDeckId: null,
						createdAt: "2026-10-18T01:00:00.000Z",
					},
					{
						id: "d-grp-a-sib",
						classId: null,
						groupId: "grp-a",
						title: "A Sibling Dup",
						lang: "en",
						wordCount: 8,
						sourceDeckId: "d-bank-root",
						sourceLibraryDeckId: null,
						createdAt: "2026-10-18T02:00:00.000Z",
					},
					{
						id: "d-full-dup",
						classId: null,
						groupId: "grp-full",
						title: "Full Dup Lib",
						lang: "en",
						wordCount: 15,
						sourceLibraryDeckId: "lib-shared-1",
						createdAt: "2026-10-19T01:00:00.000Z",
					},
					{
						id: "d-ungrouped",
						classId: null,
						groupId: null,
						title: "Loose Fresh",
						lang: "en",
						wordCount: 9,
						sourceLibraryDeckId: null,
						createdAt: "2026-10-20T01:00:00.000Z",
					},
				],
			}),
			(req) => {
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses"
				) {
					return { status: 200, body: { courses: [] } };
				}
				return undefined;
			},
		);

		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() =>
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy(),
		);
		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		fireEvent.click(screen.getByRole("tab", { name: "Bộ từ đã tạo" }));

		// Named group sections rendered alongside ungrouped section
		expect(
			screen.getByTestId("vocab-teacher-group-section-grp-a"),
		).toBeTruthy();
		expect(
			screen.getByTestId("vocab-teacher-group-section-grp-full"),
		).toBeTruthy();
		expect(
			screen.getByTestId("vocab-teacher-group-section-ungrouped"),
		).toBeTruthy();

		// Group checkbox is NOT nested inside toggle button
		const groupToggleA = screen.getByTestId("vocab-teacher-group-toggle-grp-a");
		const groupCheckboxA = screen.getByTestId(
			"vocab-teacher-group-checkbox-grp-a",
		) as HTMLInputElement;
		expect(groupToggleA.contains(groupCheckboxA)).toBe(false);

		// Sibling & library-cross-path duplicates are locked with "Đã có trong lớp"
		expect(
			(
				screen.getByTestId(
					"vocab-teacher-deck-checkbox-d-grp-a-sib",
				) as HTMLInputElement
			).disabled,
		).toBe(true);
		expect(
			screen.getByTestId("vocab-teacher-existing-chip-d-grp-a-sib").textContent,
		).toBe("Đã có trong lớp");

		// grp-full has all decks already at destination -> disabled checkbox + "Đã đủ trong lớp" badge
		const fullGroupCheckbox = screen.getByTestId(
			"vocab-teacher-group-checkbox-grp-full",
		) as HTMLInputElement;
		expect(fullGroupCheckbox.disabled).toBe(true);
		expect(
			screen.getByTestId("vocab-teacher-group-section-grp-full").textContent,
		).toContain("Đã đủ trong lớp");

		// Select ungrouped deck first, then toggle group A -> additive (keeps ungrouped deck)
		fireEvent.click(
			screen.getByTestId("vocab-teacher-deck-checkbox-d-ungrouped"),
		);
		fireEvent.click(groupCheckboxA);
		expect(
			screen.getByTestId("vocab-library-selection-summary").textContent,
		).toContain("Đã chọn 2 bộ · 21 từ");
		expect(
			(
				screen.getByTestId(
					"vocab-teacher-deck-checkbox-d-grp-a-fresh",
				) as HTMLInputElement
			).checked,
		).toBe(true);
		expect(
			(
				screen.getByTestId(
					"vocab-teacher-deck-checkbox-d-grp-a-sib",
				) as HTMLInputElement
			).checked,
		).toBe(false);

		// Collapse & expand group A hides and reveals rows
		fireEvent.click(groupToggleA);
		expect(screen.queryByTestId("vocab-teacher-deck-d-grp-a-fresh")).toBeNull();
		fireEvent.click(groupToggleA);
		expect(screen.getByTestId("vocab-teacher-deck-d-grp-a-fresh")).toBeTruthy();
	});

	it("never asks to group by course for a class teacher, whose groups would be shared by the center", async () => {
		const server = startKernelServer(
			snapshotFixture({
				viewer: {
					role: "class_teacher",
					canAccessFinance: false,
					uiMode: "simple",
				},
				classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			}),
			(req) => {
				if (req.path === "/api/kernel/vocab-library/courses") {
					return {
						status: 200,
						body: {
							courses: [
								{
									id: "course-a",
									name: "Course A",
									description: null,
									target: null,
									deckCount: 1,
									sortOrder: 1,
								},
							],
						},
					};
				}
				if (req.path === "/api/kernel/vocab-library/courses/course-a/decks") {
					return {
						status: 200,
						body: {
							decks: [
								{
									id: "lib-a-1",
									courseId: "course-a",
									title: "Lesson 1",
									imageUrl: null,
									wordCount: 10,
									sortOrder: 1,
								},
							],
						},
					};
				}
				return undefined;
			},
		);
		renderWithKernel(<VocabDeckList classId="cl-1" />);
		fireEvent.click(await screen.findByTestId("vocab-add-from-library"));
		fireEvent.click(
			await screen.findByTestId("vocab-library-assign-course-course-a"),
		);
		await screen.findByTestId("vocab-library-deck-checkbox-lib-a-1");
		expect(screen.queryByTestId("vocab-library-group-by-course")).toBeNull();
		fireEvent.click(screen.getByTestId("vocab-library-confirm-btn"));

		await waitFor(() =>
			expect(
				server.writes.filter(
					(req) => req.path === "/api/kernel/vocab-library/clone",
				),
			).toMatchObject([
				{
					body: {
						classId: "cl-1",
						deckIds: ["lib-a-1"],
						groupByCourse: false,
					},
				},
			]),
		);
	});

	it("supports Step 1 'Chọn cả khóa', groupByCourse toggle reset, race-condition sequence guard, disabled existing library decks, and outcome-unknown refresh + selection pruning", async () => {
		const deferredSlowCourse: {
			resolve?: (res: { status: number; body: unknown }) => void;
		} = {};
		const cloneBodies: Array<Record<string, unknown>> = [];
		let cloneMode: "normal" | "fail-unknown" = "normal";

		const server = startKernelServer(
			snapshotFixture({
				classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
				vocabDecks: [
					{
						id: "existing-lib-1",
						classId: "cl-1",
						title: "Existing Library Deck",
						lang: "en",
						wordCount: 10,
						sourceLibraryDeckId: "lib-a-1",
						createdAt: "2026-10-18T00:00:00.000Z",
					},
				],
			}),
			async (req) => {
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses"
				) {
					return {
						status: 200,
						body: {
							courses: [
								{
									id: "course-a",
									name: "Course A Slow",
									description: null,
									target: null,
									deckCount: 2,
									sortOrder: 1,
								},
								{
									id: "course-b",
									name: "Course B Fast",
									description: null,
									target: null,
									deckCount: 2,
									sortOrder: 2,
								},
								{
									id: "course-empty",
									name: "Course Empty",
									description: null,
									target: null,
									deckCount: 0,
									sortOrder: 3,
								},
							],
						},
					};
				}
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses/course-a/decks"
				) {
					return await new Promise((resolve) => {
						deferredSlowCourse.resolve = resolve;
					});
				}
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses/course-b/decks"
				) {
					return {
						status: 200,
						body: {
							decks: [
								{
									id: "lib-a-1",
									courseId: "course-b",
									title: "Already In Class",
									imageUrl: null,
									wordCount: 10,
									sortOrder: 1,
								},
								{
									id: "lib-b-2",
									courseId: "course-b",
									title: "Fresh Course B",
									imageUrl: null,
									wordCount: 20,
									sortOrder: 2,
								},
							],
						},
					};
				}
				if (
					req.method === "POST" &&
					req.path === "/api/kernel/vocab-library/clone"
				) {
					if (cloneMode === "fail-unknown") {
						return { status: 500, body: { error: "lost ack" } };
					}
					const body = req.body as Record<string, unknown>;
					cloneBodies.push(body);
					return {
						status: 201,
						body: {
							id: "cloned-b-2",
							updated: 1,
							skipped: 0,
							duplicates: [],
						},
					};
				}
				return undefined;
			},
		);

		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() =>
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy(),
		);
		fireEvent.click(screen.getByTestId("vocab-add-from-library"));

		// Empty course "Chọn cả khóa" is disabled
		const emptyAssignBtn = (await screen.findByTestId(
			"vocab-library-assign-course-course-empty",
		)) as HTMLButtonElement;
		expect(emptyAssignBtn.disabled).toBe(true);

		// Sequence guard: click slow course A, switch back before resolve, click fast course B
		fireEvent.click(screen.getByTestId("vocab-library-select-course-course-a"));
		fireEvent.click(screen.getByTestId("vocab-library-back-btn"));
		fireEvent.click(screen.getByTestId("vocab-library-assign-course-course-b"));

		// Course B loads Step 2 and auto-selects only non-existing lib-b-2 (lib-a-1 checkbox is disabled)
		await waitFor(() =>
			expect(
				screen.getByTestId("vocab-library-deck-checkbox-lib-b-2"),
			).toBeTruthy(),
		);
		// Resolve slow Course A AFTER Course B already loaded -> must be ignored!
		deferredSlowCourse.resolve?.({
			status: 200,
			body: {
				decks: [
					{
						id: "lib-stale-a",
						courseId: "course-a",
						title: "Stale Course A Deck",
						imageUrl: null,
						wordCount: 5,
						sortOrder: 1,
					},
				],
			},
		});
		await new Promise((r) => setTimeout(r, 20));
		expect(screen.queryByTestId("vocab-library-deck-lib-stale-a")).toBeNull();

		const existingLibCheckbox = screen.getByTestId(
			"vocab-library-deck-checkbox-lib-a-1",
		) as HTMLInputElement;
		const freshLibCheckbox = screen.getByTestId(
			"vocab-library-deck-checkbox-lib-b-2",
		) as HTMLInputElement;
		expect(existingLibCheckbox.disabled).toBe(true);
		expect(existingLibCheckbox.checked).toBe(false);
		expect(freshLibCheckbox.checked).toBe(true);

		// groupByCourse defaults checked; uncheck sends groupByCourse: false
		const groupToggle = screen.getByTestId(
			"vocab-library-group-by-course",
		) as HTMLInputElement;
		expect(groupToggle.checked).toBe(true);
		fireEvent.click(groupToggle);
		expect(groupToggle.checked).toBe(false);

		// First test outcome-unknown calls refresh()
		cloneMode = "fail-unknown";
		const getsBeforeUnknown = server.snapshotLoads;
		fireEvent.click(screen.getByTestId("vocab-library-confirm-btn"));
		await waitFor(() =>
			expect(server.snapshotLoads).toBeGreaterThan(getsBeforeUnknown),
		);

		// Retry normally with groupByCourse: false
		cloneMode = "normal";
		fireEvent.click(screen.getByTestId("vocab-library-confirm-btn"));
		await waitFor(() => expect(cloneBodies).toHaveLength(1));
		expect(cloneBodies[0]).toEqual({
			classId: "cl-1",
			deckIds: ["lib-b-2"],
			groupByCourse: false,
			skipDuplicates: true,
		});

		// Reopening modal & selecting course resets groupByCourse back to checked (true)
		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		await waitFor(() =>
			expect(
				screen.getByTestId("vocab-library-select-course-course-b"),
			).toBeTruthy(),
		);
		fireEvent.click(screen.getByTestId("vocab-library-select-course-course-b"));
		await waitFor(() =>
			expect(
				(
					screen.getByTestId(
						"vocab-library-group-by-course",
					) as HTMLInputElement
				).checked,
			).toBe(true),
		);
	});

	it("reuses React Query cache across reopen and course reselect while preserving autoSelectAvailable", async () => {
		let coursesCalls = 0;
		let decksCalls = 0;
		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
		});
		startKernelServer(initialSnapshot, (req) => {
			if (
				req.method === "GET" &&
				req.path === "/api/kernel/vocab-library/courses"
			) {
				coursesCalls += 1;
				return {
					status: 200,
					body: {
						courses: [
							{
								id: "course-cached",
								name: "IELTS Focus",
								description: "Vocab",
								target: "6.5",
								deckCount: 2,
								sortOrder: 1,
							},
						],
					},
				};
			}
			if (
				req.method === "GET" &&
				req.path === "/api/kernel/vocab-library/courses/course-cached/decks"
			) {
				decksCalls += 1;
				return {
					status: 200,
					body: {
						decks: [
							{
								id: "deck-c1",
								courseId: "course-cached",
								title: "Unit 1",
								imageUrl: null,
								wordCount: 5,
								sortOrder: 1,
							},
						],
					},
				};
			}
			return undefined;
		});

		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() =>
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy(),
		);

		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		await screen.findByTestId("vocab-library-course-course-cached");
		expect(coursesCalls).toBe(1);

		// First: click "Chọn cả khóa" then immediately click Back -> manual "Chọn" must NOT auto-select
		fireEvent.click(
			screen.getByTestId("vocab-library-assign-course-course-cached"),
		);
		await screen.findByTestId("vocab-library-deck-checkbox-deck-c1");
		expect(decksCalls).toBe(1);
		expect(
			(
				screen.getByTestId(
					"vocab-library-deck-checkbox-deck-c1",
				) as HTMLInputElement
			).checked,
		).toBe(true);

		fireEvent.click(screen.getByTestId("vocab-library-back-btn"));
		fireEvent.click(
			screen.getByTestId("vocab-library-select-course-course-cached"),
		);
		await screen.findByTestId("vocab-library-deck-checkbox-deck-c1");
		expect(
			(
				screen.getByTestId(
					"vocab-library-deck-checkbox-deck-c1",
				) as HTMLInputElement
			).checked,
		).toBe(false);

		// Close modal & reopen + "Chọn cả khóa" -> cache hit (0 new network calls) AND auto-select works
		fireEvent.click(screen.getByRole("button", { name: "Hủy" }));
		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		await screen.findByTestId("vocab-library-course-course-cached");
		fireEvent.click(
			screen.getByTestId("vocab-library-assign-course-course-cached"),
		);
		await screen.findByTestId("vocab-library-deck-checkbox-deck-c1");
		expect(
			(
				screen.getByTestId(
					"vocab-library-deck-checkbox-deck-c1",
				) as HTMLInputElement
			).checked,
		).toBe(true);
		expect(coursesCalls).toBe(1);
		expect(decksCalls).toBe(1);
	});

	it("orders 'Bộ từ đã tạo' tab by class name then lesson order in both flat and grouped views (#1178)", async () => {
		const teacherRowIdsIn = (container: Element) =>
			Array.from(
				container.querySelectorAll('[data-testid^="vocab-teacher-deck-"]'),
			)
				.map((el) => el.getAttribute("data-testid") ?? "")
				.filter(
					(id) =>
						id !== "vocab-teacher-decks-tab" &&
						id !== "vocab-teacher-deck-search" &&
						!id.startsWith("vocab-teacher-deck-checkbox-"),
				)
				.map((id) => id.replace("vocab-teacher-deck-", ""));

		const baseClasses = [
			classRow({ id: "cl-target", name: "Target Class" }),
			classRow({ id: "cl-a", name: "IELTS 10" }),
			classRow({ id: "cl-z", name: "IELTS 2" }),
		];
		const sharedDecks = [
			{
				id: "c10-10",
				classId: "cl-a",
				groupId: "grp-1",
				title: "Buổi 10",
				lessonNumber: 10,
				lang: "en",
				wordCount: 5,
				createdAt: "2026-10-01T00:00:00.000Z",
				sourceLibraryDeckId: null,
			},
			{
				id: "c10-none",
				classId: "cl-a",
				groupId: "grp-1",
				title: "Misc",
				lessonNumber: null,
				lang: "en",
				wordCount: 5,
				createdAt: "2026-10-01T01:00:00.000Z",
				sourceLibraryDeckId: null,
			},
			{
				id: "c10-2",
				classId: "cl-a",
				groupId: "grp-1",
				title: "Buổi 2",
				lessonNumber: 2,
				lang: "en",
				wordCount: 5,
				createdAt: "2026-10-01T02:00:00.000Z",
				sourceLibraryDeckId: null,
			},
			{
				id: "c2-10",
				classId: "cl-z",
				groupId: "grp-1",
				title: "Buổi 10",
				lessonNumber: null,
				lang: "en",
				wordCount: 5,
				createdAt: "2026-10-01T03:00:00.000Z",
				sourceLibraryDeckId: null,
			},
			{
				id: "c2-2",
				classId: "cl-z",
				groupId: "grp-1",
				title: "Buổi 2",
				lessonNumber: null,
				lang: "en",
				wordCount: 5,
				createdAt: "2026-10-01T04:00:00.000Z",
				sourceLibraryDeckId: null,
			},
			{
				id: "ind-10",
				classId: null,
				groupId: "grp-1",
				title: "Buổi 10",
				lessonNumber: 10,
				lang: "en",
				wordCount: 5,
				createdAt: "2026-10-01T05:00:00.000Z",
				sourceLibraryDeckId: null,
			},
			{
				id: "ind-2",
				classId: null,
				groupId: "grp-1",
				title: "Buổi 2",
				lessonNumber: 2,
				lang: "en",
				wordCount: 5,
				createdAt: "2026-10-01T06:00:00.000Z",
				sourceLibraryDeckId: null,
			},
		];

		// 1) Grouped view (named group)
		startKernelServer(
			snapshotFixture({
				classes: baseClasses,
				vocabGroups: [
					{
						id: "grp-1",
						name: "Core Vocab",
						createdAt: "2026-10-01T00:00:00.000Z",
						updatedAt: "2026-10-01T00:00:00.000Z",
					},
				],
				vocabDecks: sharedDecks,
			}),
			(req) => {
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses"
				) {
					return { status: 200, body: { courses: [] } };
				}
				return undefined;
			},
		);
		const groupedView = renderWithKernel(<VocabDeckList classId="cl-target" />);
		await waitFor(() =>
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy(),
		);
		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		fireEvent.click(screen.getByRole("tab", { name: "Bộ từ đã tạo" }));
		fireEvent.change(screen.getByTestId("vocab-teacher-source-filter"), {
			target: { value: "all" },
		});
		const sourceSelect = screen.getByTestId(
			"vocab-teacher-source-filter",
		) as HTMLSelectElement;
		expect(Array.from(sourceSelect.options).map((o) => o.text)).toEqual([
			"Tất cả nguồn",
			"Ngân hàng riêng",
			"Lớp IELTS 2",
			"Lớp IELTS 10",
		]);
		expect(
			teacherRowIdsIn(screen.getByTestId("vocab-teacher-decks-tab")),
		).toEqual([
			"ind-2",
			"ind-10",
			"c2-2",
			"c2-10",
			"c10-2",
			"c10-10",
			"c10-none",
		]);
		groupedView.unmount();

		// 2) Flat view (!hasNamedGroups)
		startKernelServer(
			snapshotFixture({
				classes: baseClasses,
				vocabGroups: [],
				vocabDecks: sharedDecks.map((d) => ({ ...d, groupId: null })),
			}),
			(req) => {
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab-library/courses"
				) {
					return { status: 200, body: { courses: [] } };
				}
				return undefined;
			},
		);
		renderWithKernel(<VocabDeckList classId="cl-target" />);
		await waitFor(() =>
			expect(screen.getByTestId("vocab-add-from-library")).toBeTruthy(),
		);
		fireEvent.click(screen.getByTestId("vocab-add-from-library"));
		fireEvent.click(screen.getByRole("tab", { name: "Bộ từ đã tạo" }));
		fireEvent.change(screen.getByTestId("vocab-teacher-source-filter"), {
			target: { value: "all" },
		});
		expect(
			teacherRowIdsIn(screen.getByTestId("vocab-teacher-decks-tab")),
		).toEqual([
			"ind-2",
			"ind-10",
			"c2-2",
			"c2-10",
			"c10-2",
			"c10-10",
			"c10-none",
		]);
	});
});
