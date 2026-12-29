// @vitest-environment jsdom
import {
	normalizeVocabGroupName,
	VOCAB_ERROR_CODES,
	type VocabTeacherSuggestion,
	type VocabTeacherWord,
} from "@teacher-os/api/contracts";
import { VOCAB_SAMPLE_CSV_CONTENT } from "@teacher-os/api/lib/vocab-csv";
import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

import { Route as VocabHubRouteDef } from "@/routes/_auth/vocab/index";

const VocabHubRouteBase =
	(
		VocabHubRouteDef as unknown as {
			options?: { component?: React.ComponentType };
			component?: React.ComponentType;
		}
	).options?.component ??
	(VocabHubRouteDef as unknown as { component: React.ComponentType }).component;

function VocabHubRoute() {
	const [search, setSearch] = useState<Record<string, unknown>>(
		() => routerState.search,
	);
	routerState.search = search;
	routerState.navigate = vi.fn((opts: { search?: Record<string, unknown> }) => {
		setSearch(opts.search ?? {});
	});
	return <VocabHubRouteBase />;
}

import {
	classRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	studentRow,
} from "@/test/kernel-harness";
import {
	generateAudioErrorMessage,
	VocabDeckEditorDialog,
} from "./vocab-deck-editor";
import { VocabDeckList } from "./vocab-deck-list";

describe("Teacher Vocab Hub, Suggestions & Progress (#363)", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		cleanup();
		resetRouterState();
		vi.unstubAllGlobals();
	});

	it("renders org-wide decks in hub mode ('Riêng' + 'Lớp {name}'), hides independent decks in class mode, and creates independent deck with classId=null", async () => {
		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabDecks: [
				{
					id: "deck-class-1",
					classId: "cl-1",
					title: "Academic Verbs",
					lang: "en",
					wordCount: 15,
					createdAt: "2026-10-18T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "deck-indep-1",
					classId: null,
					title: "TOEIC 600 Essential",
					lang: "en",
					wordCount: 20,
					createdAt: "2026-10-19T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
			vocabSuggestions: [
				{
					id: "sug-pending-1",
					deckId: "deck-indep-1",
					studentId: "st-1",
					note: "Ôn tuần này",
					createdAt: "2026-10-19T01:00:00.000Z",
				},
			],
		});

		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (req.method === "POST" && req.path === "/api/kernel/vocab/decks") {
				const body = req.body as { classId: string | null; title: string };
				srv.snapshot.vocabDecks.push({
					id: "deck-indep-new",
					classId: body.classId,
					title: body.title,
					lang: "en",
					wordCount: 0,
					createdAt: "2026-10-19T02:00:00.000Z",
					sourceLibraryDeckId: null,
				});
				return { status: 201, body: { id: "deck-indep-new" } };
			}
			return undefined;
		});

		// 1) Class mode only shows deck-class-1, NOT deck-indep-1
		const classRender = renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-row-deck-class-1")).toBeDefined();
		});
		expect(screen.queryByTestId("vocab-deck-row-deck-indep-1")).toBeNull();
		classRender.unmount();
		cleanup();

		// 2) Hub mode defaults to independent bank decks ("Ngân hàng riêng") so class clones do not visually duplicate bank decks
		renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-row-deck-indep-1")).toBeDefined();
		});
		expect(
			(screen.getByTestId("vocab-deck-source-filter") as HTMLSelectElement)
				.value,
		).toBe("independent");
		expect(screen.queryByTestId("vocab-deck-row-deck-class-1")).toBeNull();
		expect(
			screen.getByTestId("vocab-deck-source-badge-deck-indep-1").textContent,
		).toBe("Riêng");
		expect(
			screen.getByTestId("vocab-deck-pending-badge-deck-indep-1").textContent,
		).toBe("1 chờ");

		// Switching source filter to "all" reveals class decks too with accurate source badges
		fireEvent.change(screen.getByTestId("vocab-deck-source-filter"), {
			target: { value: "all" },
		});
		expect(
			screen.getByTestId("vocab-deck-source-badge-deck-class-1").textContent,
		).toBe("Lớp IELTS 6.5");
		expect(screen.getByTestId("vocab-deck-row-deck-indep-1")).toBeDefined();

		// Switching source filter to specific class shows only that class's decks
		fireEvent.change(screen.getByTestId("vocab-deck-source-filter"), {
			target: { value: "class:cl-1" },
		});
		expect(screen.getByTestId("vocab-deck-row-deck-class-1")).toBeDefined();
		expect(screen.queryByTestId("vocab-deck-row-deck-indep-1")).toBeNull();

		// Clearing filter returns to default "independent" view
		fireEvent.click(screen.getByTestId("vocab-deck-group-filter-clear"));
		expect(
			(screen.getByTestId("vocab-deck-source-filter") as HTMLSelectElement)
				.value,
		).toBe("independent");
		expect(screen.getByTestId("vocab-deck-row-deck-indep-1")).toBeDefined();
		expect(screen.queryByTestId("vocab-deck-row-deck-class-1")).toBeNull();

		// 3) Create independent deck from hub sends classId: null
		fireEvent.click(screen.getByRole("button", { name: "Tạo bộ từ" }));
		const input = screen.getByLabelText("Tiêu đề bộ từ");
		fireEvent.change(input, { target: { value: "IELTS Speaking Idioms" } });
		fireEvent.click(screen.getByTestId("vocab-create-deck-submit"));

		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-row-deck-indep-new")).toBeDefined();
		});

		const createCall = server.writes.find(
			(r) => r.method === "POST" && r.path === "/api/kernel/vocab/decks",
		);
		expect(createCall?.body).toEqual({
			classId: null,
			title: "IELTS Speaking Idioms",
		});
	});

	it("fetches fresh suggestions on modal open, sends suggest-vocab-deck, revokes suggestion, and renders per-student progress tab", async () => {
		const initialSnapshot = snapshotFixture({
			students: [
				studentRow({ id: "st-1", name: "Nguyễn Minh Anh" }),
				studentRow({ id: "st-2", name: "Trần Bảo Ngọc" }),
			],
			vocabDecks: [
				{
					id: "deck-indep-1",
					classId: null,
					title: "TOEIC 600 Essential",
					lang: "en",
					wordCount: 20,
					createdAt: "2026-10-19T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		let deckSuggestions: VocabTeacherSuggestion[] = [
			{
				id: "sug-existing-accepted",
				deckId: "deck-indep-1",
				studentId: "st-1",
				note: "Học kỹ nhé",
				status: "accepted",
				createdAt: "2026-10-18T10:00:00.000Z",
				respondedAt: "2026-10-18T12:00:00.000Z",
			},
		];

		const server = startKernelServer(initialSnapshot, (req) => {
			if (
				req.method === "GET" &&
				req.path === "/api/kernel/vocab/decks/deck-indep-1/suggestions"
			) {
				return {
					status: 200,
					body: { suggestions: deckSuggestions },
				};
			}
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/suggestions"
			) {
				const body = req.body as {
					deckId: string;
					studentId: string;
					note: string | null;
				};
				deckSuggestions = [
					...deckSuggestions,
					{
						id: "sug-new-st2",
						deckId: body.deckId,
						studentId: body.studentId,
						note: body.note ?? "",
						status: "pending" as const,
						createdAt: "2026-10-19T03:00:00.000Z",
						respondedAt: null,
					},
				];
				return { status: 201, body: { id: "sug-new-st2" } };
			}
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/suggestions/revoke"
			) {
				const body = req.body as { suggestionId: string };
				deckSuggestions = deckSuggestions.map((s) =>
					s.id === body.suggestionId
						? { ...s, status: "dismissed" as const }
						: s,
				);
				return { status: 200, body: { id: body.suggestionId } };
			}
			if (
				req.method === "GET" &&
				req.path.startsWith("/api/kernel/vocab/progress/overview")
			) {
				const todayISO = "2026-10-19";
				const activity30Days = Array.from({ length: 30 }, (_, i) => {
					const d = new Date(
						Date.parse(`${todayISO}T00:00:00Z`) + (i - 29) * 86_400_000,
					)
						.toISOString()
						.slice(0, 10);
					if (d === "2026-10-18")
						return { dateISO: d, sessions: 3, correct: 2 };
					if (d === "2026-10-19")
						return { dateISO: d, sessions: 5, correct: 5 };
					return { dateISO: d, sessions: 0, correct: 0 };
				});
				return {
					status: 200,
					body: {
						todayISO,
						scope: "unassigned",
						classId: null,
						students: [
							{
								studentId: "st-1",
								name: "Nguyễn Minh Anh",
								phone: "0912345678",
								email: "",
								streak: 2,
								lastActivityAt: "2026-10-19T04:00:00.000Z",
								decks: [
									{
										deckId: "deck-indep-1",
										title: "TOEIC 600 Essential",
										classId: null,
										className: "",
										source: "suggested",
										total: 20,
										byLevel: [1, 4, 2, 0, 1],
										dueToday: 3,
										stateNew: 12,
										stateReview: 8,
										lastActivityAt: "2026-10-19T03:00:00.000Z",
									},
									{
										deckId: "libdeck-1",
										title: "Bài 1: Chào hỏi",
										classId: null,
										className: "1000 Từ Cơ Bản",
										source: "library",
										total: 10,
										byLevel: [2, 1, 0, 0, 0],
										dueToday: 1,
										stateNew: 7,
										stateReview: 3,
										lastActivityAt: "2026-10-19T04:00:00.000Z",
									},
								],
								activity30Days,
							},
						],
					},
				};
			}
			return undefined;
		});

		renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-suggest-deck-deck-indep-1"),
			).toBeDefined();
		});

		// Open suggest modal -> fetches fresh status and displays "Đã chấp nhận"
		fireEvent.click(screen.getByTestId("vocab-suggest-deck-deck-indep-1"));
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-suggestion-status-sug-existing-accepted")
					.textContent,
			).toBe("Đã chấp nhận");
		});

		// Suggest to st-2 with note
		fireEvent.change(screen.getByTestId("vocab-suggest-student-select"), {
			target: { value: "st-2" },
		});
		fireEvent.change(screen.getByTestId("vocab-suggest-note-input"), {
			target: { value: "Ôn trước thứ 7 nhé" },
		});
		fireEvent.click(screen.getByTestId("vocab-suggest-submit"));

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-suggestion-status-sug-new-st2").textContent,
			).toBe("Đang chờ");
		});

		const suggestCall = server.writes.find(
			(r) => r.method === "POST" && r.path === "/api/kernel/vocab/suggestions",
		);
		expect(suggestCall?.body).toEqual({
			deckId: "deck-indep-1",
			studentId: "st-2",
			note: "Ôn trước thứ 7 nhé",
		});

		// Revoke sug-existing-accepted -> status flips to "Đã ẩn"
		fireEvent.click(
			screen.getByTestId("vocab-revoke-suggestion-sug-existing-accepted"),
		);
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-suggestion-status-sug-existing-accepted")
					.textContent,
			).toBe("Đã ẩn");
		});

		// Close modal and switch to "Tiến độ" tab -> open student detail sheet
		fireEvent.click(screen.getByRole("button", { name: "Hủy" }));
		fireEvent.click(screen.getByRole("tab", { name: "Tiến độ" }));

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-progress-student-row-st-1"),
			).toBeDefined();
		});
		fireEvent.click(screen.getByTestId("vocab-progress-student-row-st-1"));

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-progress-deck-deck-indep-1"),
			).toBeDefined();
		});
		expect(
			screen.getByTestId("vocab-progress-stat-learning").textContent,
		).toContain("11");
		expect(screen.getByTestId("vocab-progress-stat-due").textContent).toContain(
			"4",
		);
		expect(
			screen.getByTestId("vocab-progress-deck-source-deck-indep-1").textContent,
		).toBe("Gợi ý");
		expect(
			screen.getByTestId("vocab-progress-deck-source-libdeck-1").textContent,
		).toBe("Khóa 1000 Từ Cơ Bản");
		expect(
			screen.getByTestId("vocab-progress-deck-deck-indep-1-level-2")
				.textContent,
		).toContain("4");
	});

	it("imports decks from sample CSV, shows validation errors for malformed CSV, and creates deck with Lesson + Topic metadata", async () => {
		const initialSnapshot = snapshotFixture({
			vocabDecks: [],
		});

		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/import-csv"
			) {
				const body = req.body as {
					classId: string | null;
					decks: Array<{
						title: string;
						lessonNumber?: number | null;
						topic?: string | null;
						lang?: string;
						words: unknown[];
					}>;
				};
				body.decks.forEach((deck, index) => {
					srv.snapshot.vocabDecks.push({
						id: `deck-csv-${index + 1}`,
						classId: body.classId,
						title: deck.title,
						lessonNumber: deck.lessonNumber ?? null,
						topic: deck.topic ?? null,
						lang: deck.lang ?? "en",
						wordCount: deck.words.length,
						createdAt: "2026-10-20T00:00:00.000Z",
						sourceLibraryDeckId: null,
					});
				});
				const importedDeckIds = body.decks.map(
					(_, index) => `deck-csv-${index + 1}`,
				);
				const importedWords = body.decks.reduce(
					(sum, deck) => sum + deck.words.length,
					0,
				);
				return {
					status: 201,
					body: {
						id: importedDeckIds[0] ?? "deck-csv-1",
						deckIds: importedDeckIds,
						importedDecks: importedDeckIds.length,
						importedWords,
					},
				};
			}
			if (req.method === "POST" && req.path === "/api/kernel/vocab/decks") {
				const body = req.body as {
					classId: string | null;
					title: string;
					lessonNumber?: number | null;
					topic?: string | null;
				};
				srv.snapshot.vocabDecks.push({
					id: "deck-lesson-2",
					classId: body.classId,
					title: body.title,
					lessonNumber: body.lessonNumber ?? null,
					topic: body.topic ?? null,
					lang: "en",
					wordCount: 0,
					createdAt: "2026-10-20T01:00:00.000Z",
					sourceLibraryDeckId: null,
				});
				return { status: 201, body: { id: "deck-lesson-2" } };
			}
			return undefined;
		});

		renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-import-csv-btn")).toBeDefined();
		});

		// 1) Open CSV import dialog & upload invalid CSV first
		fireEvent.click(screen.getByTestId("vocab-import-csv-btn"));
		expect(screen.getByTestId("vocab-csv-download-sample")).toBeDefined();

		const badFile = new File(
			[
				"Lesson,Topic,Type,Word / Chunk,Vietnamese\n1,Intro,InvalidType,hello,xin chào\n",
			],
			"bad.csv",
			{ type: "text/csv" },
		);
		fireEvent.change(screen.getByTestId("vocab-csv-file-input"), {
			target: { files: [badFile] },
		});

		await waitFor(() => {
			expect(screen.getByTestId("vocab-csv-errors")).toBeDefined();
		});
		expect(screen.getByTestId("vocab-csv-errors").textContent).toContain(
			"Dòng 2",
		);
		expect(
			(screen.getByTestId("vocab-csv-submit-btn") as HTMLButtonElement)
				.disabled,
		).toBe(true);

		// 2) Upload sample CSV -> preview Lesson 01 with Word + Chunk rows & submit
		const sampleFile = new File([VOCAB_SAMPLE_CSV_CONTENT], "sample.csv", {
			type: "text/csv",
		});
		fireEvent.change(screen.getByTestId("vocab-csv-file-input"), {
			target: { files: [sampleFile] },
		});

		await waitFor(() => {
			expect(screen.getByTestId("vocab-csv-preview")).toBeDefined();
		});
		expect(screen.getByTestId("vocab-csv-preview").textContent).toContain(
			"Lesson 01 – Friends & Introductions",
		);
		expect(screen.getByTestId("vocab-csv-preview").textContent).toContain(
			"16 từ · 12 cụm",
		);

		fireEvent.click(screen.getByTestId("vocab-csv-submit-btn"));
		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-row-deck-csv-1")).toBeDefined();
		});
		expect(
			screen.getByTestId("vocab-deck-lesson-meta-deck-csv-1").textContent,
		).toBe("Buổi 01 · Friends & Introductions");

		const importCall = server.writes.find(
			(r) =>
				r.method === "POST" && r.path === "/api/kernel/vocab/decks/import-csv",
		);
		expect(importCall?.body).toMatchObject({
			classId: null,
			decks: [
				{
					title: "Lesson 01 – Friends & Introductions",
					lessonNumber: 1,
					topic: "Friends & Introductions",
					lang: "en",
				},
			],
		});
		const importedBody = importCall?.body as
			| { decks: Array<{ words: Array<{ entryType: string }> }> }
			| undefined;
		const importedWords = importedBody?.decks[0]?.words;
		expect(importedWords).toHaveLength(28);
		expect(importedWords?.some((w) => w.entryType === "word")).toBe(true);
		expect(importedWords?.some((w) => w.entryType === "chunk")).toBe(true);

		// 3) Create deck with Lesson + Topic only -> auto-computes canonical title
		fireEvent.click(screen.getByRole("button", { name: "Tạo bộ từ" }));
		fireEvent.change(screen.getByLabelText("Số buổi học"), {
			target: { value: "2" },
		});
		fireEvent.change(screen.getByLabelText("Chủ đề"), {
			target: { value: "Daily Routines" },
		});
		fireEvent.click(screen.getByTestId("vocab-create-deck-submit"));

		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-row-deck-lesson-2")).toBeDefined();
		});
		const createLessonCall = server.writes.find(
			(r) => r.method === "POST" && r.path === "/api/kernel/vocab/decks",
		);
		expect(createLessonCall?.body).toEqual({
			classId: null,
			title: "Lesson 02 – Daily Routines",
			lessonNumber: 2,
			topic: "Daily Routines",
		});
	});

	it("appends CSV words inside VocabDeckEditorDialog and edits entryType, pos, example in VocabWordRow", async () => {
		const initialSnapshot = snapshotFixture({
			vocabDecks: [
				{
					id: "deck-1",
					classId: null,
					title: "Lesson 01 – Friends & Introductions",
					lessonNumber: 1,
					topic: "Friends & Introductions",
					lang: "en",
					wordCount: 1,
					createdAt: "2026-10-19T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		let deckWords: VocabTeacherWord[] = [
			{
				id: "w-1",
				deckId: "deck-1",
				word: "introduce",
				entryType: "word",
				ipa: "/ˌɪntrəˈdjuːs/",
				pos: "v.",
				translation: "giới thiệu",
				example: "Can I introduce my friend Nam?",
				audioKey: null,
				audioUrl: null,
				sortOrder: 0,
			},
		];

		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (
				req.method === "GET" &&
				req.path === "/api/kernel/vocab/decks/deck-1/words"
			) {
				return { status: 200, body: { words: deckWords } };
			}
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/deck-1/words/import"
			) {
				const body = req.body as {
					words: Array<{
						word: string;
						entryType: "word" | "chunk";
						ipa: string | null;
						pos: string | null;
						translation: string;
						example: string | null;
					}>;
				};
				body.words.forEach((item, index) => {
					deckWords = [
						...deckWords,
						{
							id: `w-imp-${index + 1}`,
							deckId: "deck-1",
							word: item.word,
							entryType: item.entryType,
							ipa: item.ipa,
							pos: item.pos,
							translation: item.translation,
							example: item.example,
							audioKey: null,
							audioUrl: null,
							sortOrder: deckWords.length,
						},
					];
				});
				const deck = srv.snapshot.vocabDecks.find((d) => d.id === "deck-1");
				if (deck) deck.wordCount = deckWords.length;
				return {
					status: 201,
					body: {
						id: "deck-1",
						deckIds: ["deck-1"],
						importedDecks: 0,
						importedWords: body.words.length,
					},
				};
			}
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/words/upsert"
			) {
				const body = req.body as {
					id?: string;
					deckId: string;
					word: string;
					entryType?: "word" | "chunk";
					ipa?: string | null;
					pos?: string | null;
					translation?: string;
					example?: string | null;
					sortOrder?: number;
				};
				if (body.id) {
					deckWords = deckWords.map((w) =>
						w.id === body.id
							? {
									...w,
									word: body.word,
									entryType: body.entryType ?? "word",
									ipa: body.ipa ?? null,
									pos: body.pos ?? null,
									translation: body.translation ?? "",
									example: body.example ?? null,
								}
							: w,
					);
					return { status: 200, body: { id: body.id } };
				}
				const newId = "w-draft-saved";
				deckWords = [
					...deckWords,
					{
						id: newId,
						deckId: body.deckId,
						word: body.word,
						entryType: body.entryType ?? "word",
						ipa: body.ipa ?? null,
						pos: body.pos ?? null,
						translation: body.translation ?? "",
						example: body.example ?? null,
						audioKey: null,
						audioUrl: null,
						sortOrder: body.sortOrder ?? deckWords.length,
					},
				];
				return { status: 201, body: { id: newId } };
			}
			return undefined;
		});

		renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-edit-deck-deck-1")).toBeDefined();
		});

		// 1) Open VocabDeckEditorDialog
		fireEvent.click(screen.getByTestId("vocab-edit-deck-deck-1"));
		await waitFor(() => {
			expect(screen.getByTestId("vocab-word-row-w-1")).toBeDefined();
		});

		// 2) Edit entryType, pos, example in existing VocabWordRow and save
		fireEvent.change(screen.getByTestId("vocab-type-w-1"), {
			target: { value: "chunk" },
		});
		fireEvent.change(screen.getByTestId("vocab-pos-w-1"), {
			target: { value: "phr. v." },
		});
		fireEvent.change(screen.getByTestId("vocab-example-w-1"), {
			target: { value: "Let me introduce my best friend." },
		});
		fireEvent.click(screen.getByTestId("vocab-save-word-w-1"));

		await waitFor(() => {
			const upsertCall = server.writes.find(
				(r) =>
					r.method === "POST" && r.path === "/api/kernel/vocab/words/upsert",
			);
			expect(upsertCall?.body).toEqual({
				id: "w-1",
				deckId: "deck-1",
				word: "introduce",
				entryType: "chunk",
				ipa: "/ˌɪntrəˈdjuːs/",
				pos: "phr. v.",
				translation: "giới thiệu",
				example: "Let me introduce my best friend.",
				synonyms: [],
				paraphrasePairs: [],
				sortOrder: 0,
			});
		});

		// 3) Import CSV inside editor (append-words mode, including Paraphrase Pairs preview)
		fireEvent.click(screen.getByTestId("vocab-editor-import-csv-btn"));
		const appendCsv = [
			"Type,Word / Chunk,IPA,Part of speech,Vietnamese,Example,Paraphrase Pairs",
			'Word,hometown,/ˈhəʊmtaʊn/,n.,quê nhà,My hometown is Da Nang.,"birthplace ⇄ hometown [Speaking]"',
			"Chunk,make friends with sb,,,kết bạn với ai,I make friends easily.,",
		].join("\n");
		const appendFile = new File([appendCsv], "append.csv", {
			type: "text/csv",
		});
		fireEvent.change(screen.getByTestId("vocab-csv-file-input"), {
			target: { files: [appendFile] },
		});

		await waitFor(() => {
			expect(screen.getByTestId("vocab-csv-preview")).toBeDefined();
		});
		expect(screen.getByTestId("vocab-csv-preview").textContent).toContain(
			"1 Word · 1 Chunk",
		);
		expect(
			screen.getByTestId("vocab-csv-preview-paraphrase-0").textContent,
		).toContain("birthplace ⇄ hometown [Speaking]");
		fireEvent.click(screen.getByTestId("vocab-csv-submit-btn"));

		await waitFor(() => {
			expect(screen.getByTestId("vocab-word-row-w-imp-1")).toBeDefined();
		});
		expect(screen.getByTestId("vocab-word-row-w-imp-2")).toBeDefined();
		const appendCall = server.writes.find(
			(r) =>
				r.method === "POST" &&
				r.path === "/api/kernel/vocab/decks/deck-1/words/import",
		);
		expect(appendCall?.body).toEqual({
			words: [
				{
					word: "hometown",
					entryType: "word",
					ipa: "/ˈhəʊmtaʊn/",
					pos: "n.",
					translation: "quê nhà",
					example: "My hometown is Da Nang.",
					synonyms: [],
					paraphrasePairs: [
						{ source: "birthplace", target: "hometown", note: "Speaking" },
					],
				},
				{
					word: "make friends with sb",
					entryType: "chunk",
					ipa: null,
					pos: null,
					translation: "kết bạn với ai",
					example: "I make friends easily.",
					synonyms: [],
					paraphrasePairs: [],
				},
			],
		});
	});

	it("allows editing title, lessonNumber, and topic on an existing deck via rename-vocab-deck", async () => {
		const initialSnapshot = snapshotFixture({
			vocabDecks: [
				{
					id: "deck-edit-1",
					classId: null,
					title: "Old Title",
					lessonNumber: null,
					topic: null,
					lang: "en",
					wordCount: 5,
					createdAt: "2026-10-20T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/rename"
			) {
				const body = req.body as {
					deckId: string;
					title: string;
					lessonNumber?: number | null;
					topic?: string | null;
				};
				const target = srv.snapshot.vocabDecks.find(
					(d) => d.id === body.deckId,
				);
				if (!target) return { status: 404, body: { error: "not found" } };
				target.title = body.title;
				target.lessonNumber = body.lessonNumber ?? null;
				target.topic = body.topic ?? null;
				return { status: 200, body: { id: target.id } };
			}
			return undefined;
		});

		renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-rename-deck-deck-edit-1")).toBeDefined();
		});

		fireEvent.click(screen.getByTestId("vocab-rename-deck-deck-edit-1"));
		fireEvent.change(screen.getByLabelText("Số buổi học"), {
			target: { value: "2" },
		});
		fireEvent.change(screen.getByLabelText("Chủ đề"), {
			target: { value: "Daily Life" },
		});
		fireEvent.change(screen.getByLabelText("Tiêu đề bộ từ"), {
			target: { value: "Lesson 02 – Daily Life" },
		});
		fireEvent.click(screen.getByTestId("vocab-rename-deck-submit"));

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-deck-lesson-meta-deck-edit-1").textContent,
			).toBe("Buổi 02 · Daily Life");
		});
		expect(
			screen.getByTestId("vocab-deck-row-deck-edit-1").textContent,
		).toContain("Lesson 02 – Daily Life");

		const renameCall = server.writes.find(
			(r) => r.method === "POST" && r.path === "/api/kernel/vocab/decks/rename",
		);
		expect(renameCall?.body).toEqual({
			deckId: "deck-edit-1",
			title: "Lesson 02 – Daily Life",
			lessonNumber: 2,
			topic: "Daily Life",
		});
	});

	it("manages vocab groups (create, duplicate error, rename, delete preserving decks) via VocabGroupManagerModal", async () => {
		const initialSnapshot = snapshotFixture({
			vocabGroups: [],
			vocabDecks: [
				{
					id: "deck-g-1",
					classId: null,
					groupId: null,
					title: "Foundation Lesson 1",
					lang: "en",
					wordCount: 10,
					createdAt: "2026-10-20T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		let groupSeq = 0;
		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (req.method === "POST" && req.path === "/api/kernel/vocab/groups") {
				const body = req.body as { name: string };
				const norm = normalizeVocabGroupName(body.name);
				const groups = srv.snapshot.vocabGroups ?? [];
				if (groups.some((g) => normalizeVocabGroupName(g.name) === norm)) {
					return {
						status: 409,
						body: {
							error: "group name already exists",
							code: VOCAB_ERROR_CODES.GROUP_NAME_EXISTS,
						},
					};
				}
				groupSeq += 1;
				const id = `grp-${groupSeq}`;
				groups.push({
					id,
					name: body.name.trim(),
					createdAt: "2026-10-20T00:00:00.000Z",
					updatedAt: "2026-10-20T00:00:00.000Z",
				});
				srv.snapshot.vocabGroups = groups;
				// Attach existing deck to the first created group to verify delete clears groupId
				if (groupSeq === 1 && srv.snapshot.vocabDecks[0]) {
					srv.snapshot.vocabDecks[0].groupId = id;
				}
				return { status: 201, body: { id } };
			}
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/groups/rename"
			) {
				const body = req.body as { groupId: string; name: string };
				const norm = normalizeVocabGroupName(body.name);
				const groups = srv.snapshot.vocabGroups ?? [];
				if (
					groups.some(
						(g) =>
							g.id !== body.groupId && normalizeVocabGroupName(g.name) === norm,
					)
				) {
					return {
						status: 409,
						body: {
							error: "group name already exists",
							code: VOCAB_ERROR_CODES.GROUP_NAME_EXISTS,
						},
					};
				}
				const target = groups.find((g) => g.id === body.groupId);
				if (!target) return { status: 404, body: { error: "not found" } };
				target.name = body.name.trim();
				return { status: 200, body: { id: target.id } };
			}
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/groups/delete"
			) {
				const body = req.body as { groupId: string };
				srv.snapshot.vocabGroups = (srv.snapshot.vocabGroups ?? []).filter(
					(g) => g.id !== body.groupId,
				);
				for (const deck of srv.snapshot.vocabDecks) {
					if (deck.groupId === body.groupId) {
						deck.groupId = null;
					}
				}
				return { status: 200, body: { id: body.groupId } };
			}
			return undefined;
		});

		renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-manage-groups-btn")).toBeDefined();
		});

		// 1) Open manager modal -> empty state
		fireEvent.click(screen.getByTestId("vocab-manage-groups-btn"));
		expect(screen.getByTestId("vocab-group-list").textContent).toContain(
			"Chưa có nhóm nào",
		);

		// 2) Create first group
		fireEvent.change(screen.getByTestId("vocab-group-create-input"), {
			target: { value: "IELTS Foundation" },
		});
		fireEvent.click(screen.getByTestId("vocab-group-create-submit"));

		await waitFor(() => {
			expect(screen.getByTestId("vocab-group-row-grp-1")).toBeDefined();
		});
		expect(screen.getByTestId("vocab-group-row-grp-1").textContent).toContain(
			"1 bộ từ",
		);

		// 3) Duplicate group name -> inline 409 error
		fireEvent.change(screen.getByTestId("vocab-group-create-input"), {
			target: { value: "ielts foundation" },
		});
		fireEvent.click(screen.getByTestId("vocab-group-create-submit"));

		await waitFor(() => {
			expect(screen.getByTestId("vocab-group-create-error").textContent).toBe(
				"Tên nhóm đã tồn tại.",
			);
		});

		// 4) Create second group, test duplicate rename error, then valid rename
		fireEvent.change(screen.getByTestId("vocab-group-create-input"), {
			target: { value: "Giao tiếp" },
		});
		fireEvent.click(screen.getByTestId("vocab-group-create-submit"));
		await waitFor(() => {
			expect(screen.getByTestId("vocab-group-row-grp-2")).toBeDefined();
		});

		fireEvent.click(screen.getByTestId("vocab-group-rename-btn-grp-2"));
		fireEvent.change(screen.getByTestId("vocab-group-rename-input-grp-2"), {
			target: { value: "IELTS Foundation" },
		});
		fireEvent.click(screen.getByTestId("vocab-group-rename-submit-grp-2"));
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-group-rename-error-grp-2").textContent,
			).toBe("Tên nhóm đã tồn tại.");
		});

		fireEvent.change(screen.getByTestId("vocab-group-rename-input-grp-2"), {
			target: { value: "Giao tiếp cơ bản" },
		});
		fireEvent.click(screen.getByTestId("vocab-group-rename-submit-grp-2"));
		await waitFor(() => {
			expect(screen.getByTestId("vocab-group-row-grp-2").textContent).toContain(
				"Giao tiếp cơ bản",
			);
		});

		// 5) Delete grp-1 -> shows affected deck warning, removes group, preserves deck without badge
		fireEvent.click(screen.getByTestId("vocab-group-delete-btn-grp-1"));
		expect(
			screen.getByTestId("vocab-group-delete-panel-grp-1").textContent,
		).toContain(
			"1 bộ từ trong nhóm sẽ được giữ nguyên và chuyển về Chưa phân nhóm.",
		);
		fireEvent.click(screen.getByTestId("vocab-group-delete-confirm-grp-1"));

		await waitFor(() => {
			expect(screen.queryByTestId("vocab-group-row-grp-1")).toBeNull();
		});
		// Deck still exists without group badge
		expect(screen.getByTestId("vocab-deck-row-deck-g-1")).toBeDefined();
		expect(screen.queryByTestId("vocab-deck-group-badge-deck-g-1")).toBeNull();

		const deleteCall = server.writes.find(
			(r) =>
				r.method === "POST" && r.path === "/api/kernel/vocab/groups/delete",
		);
		expect(deleteCall?.body).toEqual({ groupId: "grp-1" });
	});

	it("quick-creates a group inline inside Create Deck modal, auto-selects it, and sends groupId on deck creation", async () => {
		const initialSnapshot = snapshotFixture({
			vocabGroups: [
				{
					id: "grp-existing",
					name: "IELTS 6.5",
					createdAt: "2026-10-19T00:00:00.000Z",
					updatedAt: "2026-10-19T00:00:00.000Z",
				},
			],
			vocabDecks: [],
		});

		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (req.method === "POST" && req.path === "/api/kernel/vocab/groups") {
				const body = req.body as { name: string };
				const groups = srv.snapshot.vocabGroups ?? [];
				if (
					groups.some(
						(g) =>
							normalizeVocabGroupName(g.name) ===
							normalizeVocabGroupName(body.name),
					)
				) {
					return {
						status: 409,
						body: {
							error: "group name already exists",
							code: VOCAB_ERROR_CODES.GROUP_NAME_EXISTS,
						},
					};
				}
				const created = {
					id: "grp-quick-1",
					name: body.name.trim(),
					createdAt: "2026-10-20T00:00:00.000Z",
					updatedAt: "2026-10-20T00:00:00.000Z",
				};
				groups.push(created);
				srv.snapshot.vocabGroups = groups;
				return { status: 201, body: { id: created.id } };
			}
			if (req.method === "POST" && req.path === "/api/kernel/vocab/decks") {
				const body = req.body as {
					classId: string | null;
					title: string;
					groupId?: string | null;
				};
				srv.snapshot.vocabDecks.push({
					id: "deck-grouped-new",
					classId: body.classId,
					groupId: body.groupId ?? null,
					title: body.title,
					lang: "en",
					wordCount: 0,
					createdAt: "2026-10-20T01:00:00.000Z",
					sourceLibraryDeckId: null,
				});
				return { status: 201, body: { id: "deck-grouped-new" } };
			}
			return undefined;
		});

		renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(screen.getByRole("button", { name: "Tạo bộ từ" })).toBeDefined();
		});

		fireEvent.click(screen.getByRole("button", { name: "Tạo bộ từ" }));

		// Open inline quick-create and test duplicate error
		fireEvent.click(
			screen.getByTestId("vocab-create-deck-group-quick-create-toggle"),
		);
		fireEvent.change(
			screen.getByTestId("vocab-create-deck-group-quick-create-input"),
			{ target: { value: "ielts 6.5" } },
		);
		fireEvent.click(
			screen.getByTestId("vocab-create-deck-group-quick-create-submit"),
		);
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-create-deck-group-quick-create-error")
					.textContent,
			).toBe("Tên nhóm đã tồn tại.");
		});

		// Escape cancels inline quick-create without closing parent Create Deck modal
		fireEvent.keyDown(
			screen.getByTestId("vocab-create-deck-group-quick-create-input"),
			{ key: "Escape" },
		);
		expect(
			screen.queryByTestId("vocab-create-deck-group-quick-create-input"),
		).toBeNull();
		expect(screen.getByTestId("vocab-create-deck-submit")).toBeDefined();

		// Re-open inline quick-create, create new group -> auto-selected
		fireEvent.click(
			screen.getByTestId("vocab-create-deck-group-quick-create-toggle"),
		);
		fireEvent.change(
			screen.getByTestId("vocab-create-deck-group-quick-create-input"),
			{ target: { value: "TOEIC 750" } },
		);
		fireEvent.keyDown(
			screen.getByTestId("vocab-create-deck-group-quick-create-input"),
			{ key: "Enter" },
		);

		await waitFor(() => {
			expect(
				(screen.getByTestId("vocab-create-deck-group") as HTMLSelectElement)
					.value,
			).toBe("grp-quick-1");
		});

		// Create deck with the newly selected group
		fireEvent.change(screen.getByLabelText("Tiêu đề bộ từ"), {
			target: { value: "Lesson 01 – Office" },
		});
		fireEvent.click(screen.getByTestId("vocab-create-deck-submit"));

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-deck-group-badge-deck-grouped-new")
					.textContent,
			).toBe("TOEIC 750");
		});

		const createDeckCall = server.writes.find(
			(r) => r.method === "POST" && r.path === "/api/kernel/vocab/decks",
		);
		expect(createDeckCall?.body).toEqual({
			classId: null,
			title: "Lesson 01 – Office",
			groupId: "grp-quick-1",
		});
	});

	it("assigns, changes, and clears a deck's group via Edit Deck modal", async () => {
		const initialSnapshot = snapshotFixture({
			vocabGroups: [
				{
					id: "grp-1",
					name: "IELTS 6.5",
					createdAt: "2026-10-19T00:00:00.000Z",
					updatedAt: "2026-10-19T00:00:00.000Z",
				},
				{
					id: "grp-2",
					name: "Giao tiếp",
					createdAt: "2026-10-19T00:00:00.000Z",
					updatedAt: "2026-10-19T00:00:00.000Z",
				},
			],
			vocabDecks: [
				{
					id: "deck-edit-grp",
					classId: null,
					groupId: null,
					title: "Core Verbs",
					lessonNumber: null,
					topic: null,
					lang: "en",
					wordCount: 12,
					createdAt: "2026-10-20T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/rename"
			) {
				const body = req.body as {
					deckId: string;
					title: string;
					groupId?: string | null;
					lessonNumber?: number | null;
					topic?: string | null;
				};
				const target = srv.snapshot.vocabDecks.find(
					(d) => d.id === body.deckId,
				);
				if (!target) return { status: 404, body: { error: "not found" } };
				target.title = body.title;
				target.lessonNumber = body.lessonNumber ?? null;
				target.topic = body.topic ?? null;
				if (body.groupId !== undefined) {
					target.groupId = body.groupId;
				}
				return { status: 200, body: { id: target.id } };
			}
			return undefined;
		});

		renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-rename-deck-deck-edit-grp"),
			).toBeDefined();
		});
		expect(
			screen.queryByTestId("vocab-deck-group-badge-deck-edit-grp"),
		).toBeNull();

		// 1) Assign grp-1
		fireEvent.click(screen.getByTestId("vocab-rename-deck-deck-edit-grp"));
		fireEvent.change(screen.getByTestId("vocab-edit-deck-group"), {
			target: { value: "grp-1" },
		});
		fireEvent.click(screen.getByTestId("vocab-rename-deck-submit"));

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-deck-group-badge-deck-edit-grp").textContent,
			).toBe("IELTS 6.5");
		});

		// 2) Change grp-1 -> grp-2
		fireEvent.click(screen.getByTestId("vocab-rename-deck-deck-edit-grp"));
		expect(
			(screen.getByTestId("vocab-edit-deck-group") as HTMLSelectElement).value,
		).toBe("grp-1");
		fireEvent.change(screen.getByTestId("vocab-edit-deck-group"), {
			target: { value: "grp-2" },
		});
		fireEvent.click(screen.getByTestId("vocab-rename-deck-submit"));

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-deck-group-badge-deck-edit-grp").textContent,
			).toBe("Giao tiếp");
		});

		// 3) Clear group -> null
		fireEvent.click(screen.getByTestId("vocab-rename-deck-deck-edit-grp"));
		fireEvent.change(screen.getByTestId("vocab-edit-deck-group"), {
			target: { value: "" },
		});
		fireEvent.click(screen.getByTestId("vocab-rename-deck-submit"));

		await waitFor(() => {
			expect(
				screen.queryByTestId("vocab-deck-group-badge-deck-edit-grp"),
			).toBeNull();
		});

		const renameCalls = server.writes.filter(
			(r) => r.method === "POST" && r.path === "/api/kernel/vocab/decks/rename",
		);
		expect(
			renameCalls.map((c) => (c.body as { groupId?: string | null }).groupId),
		).toEqual(["grp-1", "grp-2", null]);
	});

	it("renders group badges and filters decks by group, ungrouped, and empty group in both hub and class mode", async () => {
		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabGroups: [
				{
					id: "grp-ielts",
					name: "IELTS Foundation",
					createdAt: "2026-10-19T00:00:00.000Z",
					updatedAt: "2026-10-19T00:00:00.000Z",
				},
				{
					id: "grp-empty",
					name: "TOEIC 800",
					createdAt: "2026-10-19T00:00:00.000Z",
					updatedAt: "2026-10-19T00:00:00.000Z",
				},
			],
			vocabDecks: [
				{
					id: "deck-hub-grouped",
					classId: null,
					groupId: "grp-ielts",
					title: "Hub Grouped Deck",
					lang: "en",
					wordCount: 10,
					createdAt: "2026-10-20T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "deck-hub-ungrouped",
					classId: null,
					groupId: null,
					title: "Hub Ungrouped Deck",
					lang: "en",
					wordCount: 8,
					createdAt: "2026-10-20T01:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "deck-class-grouped",
					classId: "cl-1",
					groupId: "grp-ielts",
					title: "Class Grouped Deck",
					lang: "en",
					wordCount: 15,
					createdAt: "2026-10-20T02:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		startKernelServer(initialSnapshot);

		// 1) Hub mode defaults to independent bank decks ("Ngân hàng riêng")
		const hubRender = renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-deck-row-deck-hub-grouped"),
			).toBeDefined();
		});

		expect(
			screen.getByTestId("vocab-deck-group-badge-deck-hub-grouped").textContent,
		).toBe("IELTS Foundation");
		expect(
			screen.queryByTestId("vocab-deck-row-deck-class-grouped"),
		).toBeNull();
		expect(
			screen.queryByTestId("vocab-deck-group-badge-deck-hub-ungrouped"),
		).toBeNull();
		// Group dropdown count reflects the selected source ("Ngân hàng riêng" -> 1, not 2)
		expect(screen.getByTestId("vocab-deck-group-filter").textContent).toContain(
			"IELTS Foundation (1)",
		);

		// Filter by grp-ielts in default "independent" source -> shows only hub grouped deck (1 / 2)
		fireEvent.change(screen.getByTestId("vocab-deck-group-filter"), {
			target: { value: "grp-ielts" },
		});
		expect(screen.getByTestId("vocab-deck-row-deck-hub-grouped")).toBeDefined();
		expect(
			screen.queryByTestId("vocab-deck-row-deck-class-grouped"),
		).toBeNull();
		expect(
			screen.queryByTestId("vocab-deck-row-deck-hub-ungrouped"),
		).toBeNull();
		expect(
			screen.getByTestId("vocab-deck-group-filter-count").textContent,
		).toContain("1 / 2");

		// Switch source to "all" while keeping grp-ielts -> shows both hub and class deck (2 / 3)
		fireEvent.change(screen.getByTestId("vocab-deck-source-filter"), {
			target: { value: "all" },
		});
		expect(screen.getByTestId("vocab-deck-group-filter").textContent).toContain(
			"IELTS Foundation (2)",
		);
		expect(screen.getByTestId("vocab-deck-row-deck-hub-grouped")).toBeDefined();
		expect(
			screen.getByTestId("vocab-deck-row-deck-class-grouped"),
		).toBeDefined();
		expect(
			screen.getByTestId("vocab-deck-group-badge-deck-class-grouped")
				.textContent,
		).toBe("IELTS Foundation");
		expect(
			screen.getByTestId("vocab-deck-group-filter-count").textContent,
		).toContain("2 / 3");

		// Switch source to "all-classes" -> shows only class grouped deck (1 / 1)
		fireEvent.change(screen.getByTestId("vocab-deck-source-filter"), {
			target: { value: "all-classes" },
		});
		expect(
			screen.getByTestId("vocab-deck-row-deck-class-grouped"),
		).toBeDefined();
		expect(screen.queryByTestId("vocab-deck-row-deck-hub-grouped")).toBeNull();
		expect(
			screen.getByTestId("vocab-deck-group-filter-count").textContent,
		).toContain("1 / 1");

		// Switch back to "independent" and filter by ungrouped
		fireEvent.change(screen.getByTestId("vocab-deck-source-filter"), {
			target: { value: "independent" },
		});
		fireEvent.change(screen.getByTestId("vocab-deck-group-filter"), {
			target: { value: "ungrouped" },
		});
		expect(
			screen.getByTestId("vocab-deck-row-deck-hub-ungrouped"),
		).toBeDefined();
		expect(screen.queryByTestId("vocab-deck-row-deck-hub-grouped")).toBeNull();

		// Filter by empty group -> empty state + clear button restores default independent view
		fireEvent.change(screen.getByTestId("vocab-deck-group-filter"), {
			target: { value: "grp-empty" },
		});
		expect(
			screen.getByTestId("vocab-deck-group-filter-empty").textContent,
		).toContain("Không có bộ từ nào trong nhóm đã chọn.");
		fireEvent.click(screen.getByTestId("vocab-deck-group-filter-clear"));
		expect(screen.getByTestId("vocab-deck-row-deck-hub-grouped")).toBeDefined();
		expect(
			screen.getByTestId("vocab-deck-row-deck-hub-ungrouped"),
		).toBeDefined();
		expect(
			screen.queryByTestId("vocab-deck-row-deck-class-grouped"),
		).toBeNull();

		hubRender.unmount();
		cleanup();

		// 2) Class mode shows class decks only without source filter
		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-deck-row-deck-class-grouped"),
			).toBeDefined();
		});
		expect(screen.queryByTestId("vocab-deck-source-filter")).toBeNull();
		expect(screen.queryByTestId("vocab-deck-row-deck-hub-grouped")).toBeNull();
		expect(
			screen.getByTestId("vocab-deck-group-badge-deck-class-grouped")
				.textContent,
		).toBe("IELTS Foundation");
		fireEvent.change(screen.getByTestId("vocab-deck-group-filter"), {
			target: { value: "grp-empty" },
		});
		expect(screen.getByTestId("vocab-deck-group-filter-empty")).toBeDefined();
		fireEvent.click(screen.getByTestId("vocab-deck-group-filter-clear"));
		expect(
			screen.getByTestId("vocab-deck-row-deck-class-grouped"),
		).toBeDefined();
	});

	it("shows helpful shortcut to class decks when hub has 0 independent decks but has class decks", async () => {
		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "Comm 2A" })],
			vocabDecks: [
				{
					id: "deck-only-class",
					classId: "cl-1",
					title: "Lesson 01 – Home & Accommodation",
					lang: "en",
					wordCount: 27,
					createdAt: "2026-10-20T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		startKernelServer(initialSnapshot);

		renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-source-empty")).toBeDefined();
		});
		expect(screen.getByTestId("vocab-deck-source-empty").textContent).toContain(
			"Hiện có 1 bộ từ đang gắn trong các lớp học.",
		);
		fireEvent.click(screen.getByTestId("vocab-deck-show-class-decks"));
		expect(screen.getByTestId("vocab-deck-row-deck-only-class")).toBeDefined();
		expect(
			(screen.getByTestId("vocab-deck-source-filter") as HTMLSelectElement)
				.value,
		).toBe("all-classes");
	});

	it("imports CSV decks with a selected or quick-created groupId in create-decks mode", async () => {
		const initialSnapshot = snapshotFixture({
			vocabGroups: [],
			vocabDecks: [],
		});

		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (req.method === "POST" && req.path === "/api/kernel/vocab/groups") {
				const body = req.body as { name: string };
				const created = {
					id: "grp-csv-1",
					name: body.name.trim(),
					createdAt: "2026-10-20T00:00:00.000Z",
					updatedAt: "2026-10-20T00:00:00.000Z",
				};
				srv.snapshot.vocabGroups = [
					...(srv.snapshot.vocabGroups ?? []),
					created,
				];
				return { status: 201, body: { id: created.id } };
			}
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/import-csv"
			) {
				const body = req.body as {
					classId: string | null;
					groupId?: string | null;
					decks: Array<{
						title: string;
						lessonNumber?: number | null;
						topic?: string | null;
						lang?: string;
						words: unknown[];
					}>;
				};
				body.decks.forEach((deck, index) => {
					srv.snapshot.vocabDecks.push({
						id: `deck-csv-grp-${index + 1}`,
						classId: body.classId,
						groupId: body.groupId ?? null,
						title: deck.title,
						lessonNumber: deck.lessonNumber ?? null,
						topic: deck.topic ?? null,
						lang: deck.lang ?? "en",
						wordCount: deck.words.length,
						createdAt: "2026-10-20T00:00:00.000Z",
						sourceLibraryDeckId: null,
					});
				});
				return {
					status: 201,
					body: {
						id: "deck-csv-grp-1",
						deckIds: ["deck-csv-grp-1"],
						importedDecks: body.decks.length,
						importedWords: body.decks.reduce((s, d) => s + d.words.length, 0),
					},
				};
			}
			return undefined;
		});

		renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-import-csv-btn")).toBeDefined();
		});

		fireEvent.click(screen.getByTestId("vocab-import-csv-btn"));

		// Quick-create group inside CSV import dialog
		fireEvent.click(
			screen.getByTestId("vocab-csv-group-select-quick-create-toggle"),
		);
		fireEvent.change(
			screen.getByTestId("vocab-csv-group-select-quick-create-input"),
			{ target: { value: "IELTS Foundation" } },
		);
		fireEvent.click(
			screen.getByTestId("vocab-csv-group-select-quick-create-submit"),
		);

		await waitFor(() => {
			expect(
				(screen.getByTestId("vocab-csv-group-select") as HTMLSelectElement)
					.value,
			).toBe("grp-csv-1");
		});

		const sampleFile = new File([VOCAB_SAMPLE_CSV_CONTENT], "sample.csv", {
			type: "text/csv",
		});
		fireEvent.change(screen.getByTestId("vocab-csv-file-input"), {
			target: { files: [sampleFile] },
		});

		await waitFor(() => {
			expect(screen.getByTestId("vocab-csv-preview")).toBeDefined();
		});

		fireEvent.click(screen.getByTestId("vocab-csv-submit-btn"));

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-deck-group-badge-deck-csv-grp-1").textContent,
			).toBe("IELTS Foundation");
		});

		const importCall = server.writes.find(
			(r) =>
				r.method === "POST" && r.path === "/api/kernel/vocab/decks/import-csv",
		);
		expect(importCall?.body).toMatchObject({
			classId: null,
			groupId: "grp-csv-1",
		});
	});

	it("copies student vocab link in class mode (including empty decks), syncs aria-label, resets across rows and after 2000ms", async () => {
		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabDecks: [
				{
					id: "172644d3-ec3f-55b4-9a33-f28fea90334d",
					classId: "cl-1",
					title: "Academic Verbs",
					lang: "en",
					wordCount: 15,
					createdAt: "2026-10-18T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "deck-empty-2",
					classId: "cl-1",
					title: "Starter Empty Deck",
					lang: "en",
					wordCount: 0,
					createdAt: "2026-10-19T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		startKernelServer(initialSnapshot);

		const copiedValues: string[] = [];
		const clipboardObj = {
			writeText: vi.fn(async function (this: unknown, text: string) {
				expect(this).toBe(clipboardObj);
				copiedValues.push(text);
			}),
		};
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: clipboardObj,
		});
		const toastSuccessSpy = vi.spyOn(toast, "success");

		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(
				screen.getByTestId(
					"vocab-copy-link-deck-172644d3-ec3f-55b4-9a33-f28fea90334d",
				),
			).toBeDefined();
		});

		const deck1Btn = screen.getByTestId(
			"vocab-copy-link-deck-172644d3-ec3f-55b4-9a33-f28fea90334d",
		) as HTMLButtonElement;
		const deck2Btn = screen.getByTestId(
			"vocab-copy-link-deck-deck-empty-2",
		) as HTMLButtonElement;

		expect(deck1Btn.textContent).toContain("Sao chép link");
		expect(deck1Btn.getAttribute("aria-label")).toBe(
			"Sao chép link bộ từ Academic Verbs",
		);
		expect(deck2Btn.disabled).toBe(false);

		vi.useFakeTimers();
		try {
			await act(async () => {
				fireEvent.click(deck1Btn);
				await Promise.resolve();
			});

			expect(copiedValues).toEqual([
				`${window.location.origin}/student/practice/vocabulary/172644d3-ec3f-55b4-9a33-f28fea90334d`,
			]);
			expect(deck1Btn.textContent).toContain("Đã sao chép");
			expect(deck1Btn.getAttribute("aria-label")).toBe(
				"Đã sao chép link bộ từ Academic Verbs",
			);
			expect(screen.getByTestId("vocab-copy-live-status").textContent).toBe(
				"Đã sao chép link bộ từ Academic Verbs.",
			);
			expect(toastSuccessSpy).toHaveBeenCalledWith(
				'Đã sao chép link bộ từ "Academic Verbs".',
			);

			// Clicking deck 2 immediately resets deck 1 back to idle
			await act(async () => {
				fireEvent.click(deck2Btn);
				await Promise.resolve();
			});

			expect(copiedValues).toEqual([
				`${window.location.origin}/student/practice/vocabulary/172644d3-ec3f-55b4-9a33-f28fea90334d`,
				`${window.location.origin}/student/practice/vocabulary/deck-empty-2`,
			]);
			expect(deck1Btn.textContent).toContain("Sao chép link");
			expect(deck1Btn.getAttribute("aria-label")).toBe(
				"Sao chép link bộ từ Academic Verbs",
			);
			expect(deck2Btn.textContent).toContain("Đã sao chép");
			expect(deck2Btn.getAttribute("aria-label")).toBe(
				"Đã sao chép link bộ từ Starter Empty Deck",
			);

			// After 2000ms, deck 2 resets and live region clears
			act(() => {
				vi.advanceTimersByTime(2000);
			});

			expect(deck2Btn.textContent).toContain("Sao chép link");
			expect(deck2Btn.getAttribute("aria-label")).toBe(
				"Sao chép link bộ từ Starter Empty Deck",
			);
			expect(screen.getByTestId("vocab-copy-live-status").textContent).toBe("");
		} finally {
			vi.useRealTimers();
		}
	});

	it("hides copy link button on independent bank decks and shows it only on class decks in hub mode", async () => {
		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabDecks: [
				{
					id: "deck-indep-hide",
					classId: null,
					title: "Bank Deck",
					lang: "en",
					wordCount: 10,
					createdAt: "2026-10-18T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "deck-class-show",
					classId: "cl-1",
					title: "Class Deck",
					lang: "en",
					wordCount: 10,
					createdAt: "2026-10-19T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		startKernelServer(initialSnapshot);

		renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-deck-row-deck-indep-hide"),
			).toBeDefined();
		});
		expect(
			screen.queryByTestId("vocab-copy-link-deck-deck-indep-hide"),
		).toBeNull();

		fireEvent.change(screen.getByTestId("vocab-deck-source-filter"), {
			target: { value: "all" },
		});
		expect(
			screen.queryByTestId("vocab-copy-link-deck-deck-indep-hide"),
		).toBeNull();
		expect(
			screen.getByTestId("vocab-copy-link-deck-deck-class-show"),
		).toBeDefined();
	});

	it("shows error toast and clears copied state when clipboard is unavailable or rejects", async () => {
		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabDecks: [
				{
					id: "deck-ok",
					classId: "cl-1",
					title: "Deck OK",
					lang: "en",
					wordCount: 5,
					createdAt: "2026-10-18T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "deck-fail",
					classId: "cl-1",
					title: "Deck Fail",
					lang: "en",
					wordCount: 5,
					createdAt: "2026-10-19T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		startKernelServer(initialSnapshot);
		const toastErrorSpy = vi.spyOn(toast, "error");

		let shouldReject = false;
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: {
				writeText: vi.fn(async () => {
					if (shouldReject) {
						throw new Error("Permission denied");
					}
				}),
			},
		});

		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-copy-link-deck-deck-ok")).toBeDefined();
		});

		const okBtn = screen.getByTestId("vocab-copy-link-deck-deck-ok");
		const failBtn = screen.getByTestId("vocab-copy-link-deck-deck-fail");

		// First copy succeeds
		await act(async () => {
			fireEvent.click(okBtn);
			await Promise.resolve();
		});
		expect(okBtn.textContent).toContain("Đã sao chép");

		// Rejection clears previous copied state and reports error
		shouldReject = true;
		await act(async () => {
			fireEvent.click(failBtn);
			await Promise.resolve();
		});
		expect(okBtn.textContent).toContain("Sao chép link");
		expect(failBtn.textContent).toContain("Sao chép link");
		expect(toastErrorSpy).toHaveBeenCalledWith(
			"Trình duyệt không cho phép sao chép tự động.",
		);

		// Missing clipboard API also shows error without marking copied
		toastErrorSpy.mockClear();
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: undefined,
		});
		await act(async () => {
			fireEvent.click(failBtn);
			await Promise.resolve();
		});
		expect(failBtn.textContent).toContain("Sao chép link");
		expect(toastErrorSpy).toHaveBeenCalledWith(
			"Trình duyệt không cho phép sao chép tự động.",
		);
	});

	it("cleans up copy timer on unmount and clears copied feedback when deleting the copied deck", async () => {
		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabDecks: [
				{
					id: "deck-del-1",
					classId: "cl-1",
					title: "Deck To Delete",
					lang: "en",
					wordCount: 3,
					createdAt: "2026-10-18T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		startKernelServer(initialSnapshot, (req, srv) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/delete"
			) {
				const body = req.body as { deckId: string };
				srv.snapshot.vocabDecks = srv.snapshot.vocabDecks.filter(
					(d) => d.id !== body.deckId,
				);
				return { status: 200, body: { ok: true } };
			}
			return undefined;
		});

		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: vi.fn(async () => {}) },
		});

		const firstMount = renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-copy-link-deck-deck-del-1"),
			).toBeDefined();
		});

		await act(async () => {
			fireEvent.click(screen.getByTestId("vocab-copy-link-deck-deck-del-1"));
			await Promise.resolve();
		});
		expect(
			screen.getByTestId("vocab-copy-link-deck-deck-del-1").textContent,
		).toContain("Đã sao chép");

		// Delete the copied deck -> clears live status cleanly
		fireEvent.click(screen.getByTestId("vocab-delete-deck-deck-del-1"));
		fireEvent.click(screen.getByTestId("vocab-delete-deck-confirm"));
		await waitFor(() => {
			expect(screen.queryByTestId("vocab-deck-row-deck-del-1")).toBeNull();
		});
		expect(screen.getByTestId("vocab-copy-live-status").textContent).toBe("");

		firstMount.unmount();

		// Unmount while the 2000ms timer is still active cleans up cleanly
		const secondSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabDecks: [
				{
					id: "deck-unmount-1",
					classId: "cl-1",
					title: "Deck Unmount",
					lang: "en",
					wordCount: 2,
					createdAt: "2026-10-18T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});
		startKernelServer(secondSnapshot);
		const secondMount = renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-copy-link-deck-deck-unmount-1"),
			).toBeDefined();
		});

		vi.useFakeTimers();
		try {
			await act(async () => {
				fireEvent.click(
					screen.getByTestId("vocab-copy-link-deck-deck-unmount-1"),
				);
				await Promise.resolve();
			});
			expect(
				screen.getByTestId("vocab-copy-link-deck-deck-unmount-1").textContent,
			).toContain("Đã sao chép");

			secondMount.unmount();
			act(() => {
				vi.advanceTimersByTime(2000);
			});
		} finally {
			vi.useRealTimers();
		}
	});

	it("renders collapsible folder sections, folder quick add/rename/delete (focus after rAF), pre-fills CSV import without clearing file on refetch, and bulk-moves decks (>50 chunks + partial failure recovery)", async () => {
		const sixtyOneDecks = Array.from({ length: 61 }, (_, i) => ({
			id: `deck-f-${i + 1}`,
			classId: null,
			groupId: i === 0 ? "grp-b" : null,
			title: `Folder Deck ${String(i + 1).padStart(2, "0")}`,
			lang: "en",
			wordCount: 5,
			createdAt: "2026-12-01T00:00:00.000Z",
			sourceLibraryDeckId: null,
		}));

		const initialSnapshot = snapshotFixture({
			vocabGroups: [
				{
					id: "grp-a",
					name: "Academic IELTS",
					createdAt: "2026-12-01T00:00:00.000Z",
					updatedAt: "2026-12-01T00:00:00.000Z",
				},
				{
					id: "grp-b",
					name: "Business English",
					createdAt: "2026-12-01T01:00:00.000Z",
					updatedAt: "2026-12-01T01:00:00.000Z",
				},
				{
					id: "grp-empty-hidden",
					name: "Empty Hidden Group",
					createdAt: "2026-12-01T02:00:00.000Z",
					updatedAt: "2026-12-01T02:00:00.000Z",
				},
			],
			vocabDecks: sixtyOneDecks,
		});

		let moveCalls = 0;
		let failOnMoveCall: number | null = 2;
		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (req.method === "POST" && req.path === "/api/kernel/vocab/decks") {
				const body = req.body as {
					classId: string | null;
					groupId?: string | null;
					title: string;
				};
				const id = `deck-created-${srv.snapshot.vocabDecks.length + 1}`;
				srv.snapshot.vocabDecks.push({
					id,
					classId: body.classId,
					groupId: body.groupId ?? null,
					title: body.title,
					lang: "en",
					wordCount: 0,
					createdAt: "2026-12-02T00:00:00.000Z",
					sourceLibraryDeckId: null,
				});
				return { status: 201, body: { id } };
			}
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/move-group"
			) {
				moveCalls += 1;
				if (failOnMoveCall === moveCalls) {
					failOnMoveCall = null;
					return { status: 404, body: { error: "group not found" } };
				}
				const body = req.body as { deckIds: string[]; groupId: string | null };
				const idSet = new Set(body.deckIds);
				let updated = 0;
				srv.snapshot.vocabDecks = srv.snapshot.vocabDecks.map((d) => {
					if (!idSet.has(d.id)) return d;
					updated += 1;
					return { ...d, groupId: body.groupId };
				});
				return {
					status: 200,
					body: { updated, groupId: body.groupId },
				};
			}
			return undefined;
		});

		renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-folder-section-grp-b")).toBeDefined();
		});

		// Empty group has no folder section in list; ungrouped and grp-b are expanded by default
		expect(
			screen.queryByTestId("vocab-folder-section-grp-empty-hidden"),
		).toBeNull();
		expect(screen.getByTestId("vocab-folder-section-ungrouped")).toBeDefined();
		expect(screen.getByTestId("vocab-deck-row-deck-f-1")).toBeDefined();

		// Top toolbar button "Tạo bộ từ" remains unique (no collision with folder header "Thêm bộ từ")
		expect(screen.getAllByRole("button", { name: "Tạo bộ từ" })).toHaveLength(
			1,
		);

		// Toggle collapse/expand single folder and toggle-all
		fireEvent.click(screen.getByTestId("vocab-folder-toggle-grp-b"));
		expect(screen.queryByTestId("vocab-deck-row-deck-f-1")).toBeNull();
		expect(screen.getByTestId("vocab-deck-row-deck-f-2")).toBeDefined();
		// While ungrouped is still expanded, toggle-all triggers "Thu gọn tất cả" first
		fireEvent.click(screen.getByTestId("vocab-folders-toggle-all"));
		expect(screen.queryByTestId("vocab-deck-row-deck-f-1")).toBeNull();
		expect(screen.queryByTestId("vocab-deck-row-deck-f-2")).toBeNull();
		// Clicking toggle-all again triggers "Mở rộng tất cả"
		fireEvent.click(screen.getByTestId("vocab-folders-toggle-all"));
		expect(screen.getByTestId("vocab-deck-row-deck-f-1")).toBeDefined();
		expect(screen.getByTestId("vocab-deck-row-deck-f-2")).toBeDefined();

		// Folder header "Thêm bộ từ" pre-fills groupId
		fireEvent.click(screen.getByTestId("vocab-folder-add-deck-grp-b"));
		expect(
			(screen.getByTestId("vocab-create-deck-group") as HTMLSelectElement)
				.value,
		).toBe("grp-b");
		fireEvent.change(screen.getByLabelText("Tiêu đề bộ từ"), {
			target: { value: "Added In Business" },
		});
		fireEvent.click(screen.getByTestId("vocab-create-deck-submit"));
		await waitFor(() => {
			expect(
				server.writes.some(
					(w) =>
						w.path === "/api/kernel/vocab/decks" &&
						(w.body as { groupId?: string }).groupId === "grp-b",
				),
			).toBe(true);
		});

		// Opening toolbar "Tạo bộ từ" while filter is "all" resets groupId to ""
		fireEvent.click(screen.getByRole("button", { name: "Tạo bộ từ" }));
		expect(
			(screen.getByTestId("vocab-create-deck-group") as HTMLSelectElement)
				.value,
		).toBe("");
		fireEvent.click(screen.getByRole("button", { name: "Hủy" }));

		// Folder header "Đổi tên" opens VocabGroupManagerModal focused on rename input after rAF
		fireEvent.click(screen.getByTestId("vocab-folder-rename-grp-b"));
		await waitFor(() => {
			const input = screen.getByTestId(
				"vocab-group-rename-input-grp-b",
			) as HTMLInputElement;
			expect(document.activeElement).toBe(input);
		});
		fireEvent.keyDown(document, { key: "Escape" });

		// Folder header "Xoá" opens delete panel for that group
		fireEvent.click(screen.getByTestId("vocab-folder-delete-grp-b"));
		expect(screen.getByTestId("vocab-group-delete-panel-grp-b")).toBeDefined();
		fireEvent.keyDown(document, { key: "Escape" });

		// Tri-state checkbox on ungrouped folder (60 decks)
		fireEvent.click(screen.getByTestId("vocab-deck-select-deck-f-2"));
		const ungroupedFolderCheckbox = screen.getByTestId(
			"vocab-folder-select-ungrouped",
		) as HTMLInputElement;
		expect(ungroupedFolderCheckbox.indeterminate).toBe(true);
		expect(ungroupedFolderCheckbox.checked).toBe(false);

		// Click folder checkbox -> selects all 60 ungrouped decks
		fireEvent.click(ungroupedFolderCheckbox);
		expect(ungroupedFolderCheckbox.indeterminate).toBe(false);
		expect(ungroupedFolderCheckbox.checked).toBe(true);
		expect(screen.getByTestId("vocab-bulk-action-bar").textContent).toContain(
			"Đã chọn 60 bộ từ",
		);

		// Open Bulk Move modal: default "" ("Chưa phân nhóm") is no-op because all 60 are already ungrouped -> disabled
		fireEvent.click(screen.getByTestId("vocab-bulk-move-btn"));
		expect(
			(screen.getByTestId("vocab-bulk-move-submit") as HTMLButtonElement)
				.disabled,
		).toBe(true);

		// Choose Academic IELTS (grp-a) -> enabled; simulate batch 2 failure -> batch 1 (50) commits, refreshes, keeps 10 selected
		fireEvent.change(screen.getByTestId("vocab-bulk-move-group"), {
			target: { value: "grp-a" },
		});
		expect(
			(screen.getByTestId("vocab-bulk-move-submit") as HTMLButtonElement)
				.disabled,
		).toBe(false);

		// Let batch 1 (call 1) succeed, fail batch 2 (call 2)
		const origWritesCount = server.writes.length;
		const snapsBeforeBulk = server.snapshotLoads;

		fireEvent.click(screen.getByTestId("vocab-bulk-move-submit"));

		await waitFor(() => {
			expect(screen.getByTestId("vocab-bulk-move-error").textContent).toContain(
				"Đã chuyển 50/60 bộ",
			);
		});
		expect(server.snapshotLoads).toBeGreaterThan(snapsBeforeBulk);
		// Modal remains open with remaining 10 decks selected
		expect(screen.getByTestId("vocab-bulk-move-submit").textContent).toContain(
			"Chuyển 10 bộ từ",
		);
		expect(server.writes.length).toBeGreaterThan(origWritesCount);

		// Retry remaining 10 decks -> succeeds, refreshes, closes modal & clears selection
		fireEvent.click(screen.getByTestId("vocab-bulk-move-submit"));
		await waitFor(() => {
			expect(screen.queryByTestId("vocab-bulk-move-modal")).toBeNull();
		});
		expect(screen.getByTestId("vocab-folder-section-grp-a")).toBeDefined();
		expect(screen.queryByTestId("vocab-bulk-action-bar")).toBeNull();
	}, 15_000);

	it("renders H1 'Xem chi tiết' and conditional folder 'Sao chép link' (class decks only, shared 2000ms timer & single aria-live)", async () => {
		const toastSuccessSpy = vi.spyOn(toast, "success");
		const toastErrorSpy = vi.spyOn(toast, "error");
		const writeTextMock = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: writeTextMock },
		});

		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabGroups: [
				{
					id: "grp-bank",
					name: "Bank Only Group",
					createdAt: "2026-12-01T00:00:00.000Z",
					updatedAt: "2026-12-01T00:00:00.000Z",
				},
				{
					id: "grp-class",
					name: "Class Active Group",
					createdAt: "2026-12-01T00:01:00.000Z",
					updatedAt: "2026-12-01T00:01:00.000Z",
				},
			],
			vocabDecks: [
				{
					id: "deck-bank-1",
					classId: null,
					groupId: "grp-bank",
					title: "Bank Deck 1",
					lang: "en",
					wordCount: 8,
					createdAt: "2026-12-01T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "deck-class-1",
					classId: "cl-1",
					groupId: "grp-class",
					title: "Class Deck 1",
					lang: "en",
					wordCount: 12,
					createdAt: "2026-12-01T00:01:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "deck-ungrouped-class",
					classId: "cl-1",
					groupId: null,
					title: "Ungrouped Class Deck",
					lang: "en",
					wordCount: 5,
					createdAt: "2026-12-01T00:02:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		startKernelServer(initialSnapshot);

		// 1) Hub mode default ("independent"): shows detail link for grp-bank, hides folder copy link (no class deck)
		const hubView = renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-folder-detail-grp-bank")).toBeDefined();
		});
		expect(
			screen.getByTestId("vocab-folder-detail-grp-bank").getAttribute("href"),
		).toBe("/vocab/groups/grp-bank");
		expect(screen.queryByTestId("vocab-folder-copy-link-grp-bank")).toBeNull();
		expect(
			hubView.container.querySelectorAll('[aria-live="polite"]'),
		).toHaveLength(1);

		// Switch source to "all-classes" -> grp-class appears with ?source=all-classes & copy button; ungrouped has neither
		fireEvent.change(screen.getByTestId("vocab-deck-source-filter"), {
			target: { value: "all-classes" },
		});
		const hubDetailLink = screen.getByTestId("vocab-folder-detail-grp-class");
		expect(hubDetailLink.getAttribute("href")).toBe(
			"/vocab/groups/grp-class?source=all-classes",
		);
		expect(screen.queryByTestId("vocab-folder-detail-ungrouped")).toBeNull();
		expect(screen.queryByTestId("vocab-folder-copy-link-ungrouped")).toBeNull();

		const folderCopyBtn = screen.getByTestId(
			"vocab-folder-copy-link-grp-class",
		);
		await act(async () => {
			fireEvent.click(folderCopyBtn);
		});
		expect(writeTextMock).toHaveBeenLastCalledWith(
			`${window.location.origin}/student/practice/vocabulary/groups/grp-class`,
		);
		expect(folderCopyBtn.textContent).toContain("Đã sao chép");
		expect(toastSuccessSpy).toHaveBeenCalledWith(
			'Đã sao chép link nhóm "Class Active Group".',
		);
		expect(screen.getByTestId("vocab-copy-live-status").textContent).toBe(
			"Đã sao chép link nhóm Class Active Group.",
		);

		// Clicking deck copy immediately resets folder copy button (mutual exclusion)
		const deckCopyBtn = screen.getByTestId("vocab-copy-link-deck-deck-class-1");
		await act(async () => {
			fireEvent.click(deckCopyBtn);
		});
		expect(folderCopyBtn.textContent).toContain("Sao chép link");
		expect(deckCopyBtn.textContent).toContain("Đã sao chép");

		// Clipboard error clears copied state and reports toast.error
		writeTextMock.mockRejectedValueOnce(new Error("denied"));
		await act(async () => {
			fireEvent.click(folderCopyBtn);
		});
		expect(folderCopyBtn.textContent).toContain("Sao chép link");
		expect(toastErrorSpy).toHaveBeenCalledWith(
			"Trình duyệt không cho phép sao chép tự động.",
		);

		hubView.unmount();

		// 2) Class mode -> detail link carries ?classId=cl-1 and folder copy link works
		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-folder-detail-grp-class")).toBeDefined();
		});
		expect(
			screen.getByTestId("vocab-folder-detail-grp-class").getAttribute("href"),
		).toBe("/vocab/groups/grp-class?classId=cl-1");
		expect(
			screen.getByTestId("vocab-folder-copy-link-grp-class"),
		).toBeDefined();
	});

	it("generates single and bulk AI illustrations in VocabDeckEditorDialog while preserving draft rows and supporting stop/503 halt (#1171)", async () => {
		let deckWords: VocabTeacherWord[] = [
			{
				id: "w-a",
				deckId: "deck-ai-1",
				word: "resilient",
				entryType: "word",
				ipa: null,
				pos: "adj.",
				translation: "kiên cường",
				example: null,
				audioKey: null,
				audioUrl: null,
				imageKey: null,
				imageUrl: null,
				synonyms: [],
				sortOrder: 0,
			},
			{
				id: "w-b",
				deckId: "deck-ai-1",
				word: "sustain",
				entryType: "word",
				ipa: null,
				pos: "v.",
				translation: "duy trì",
				example: null,
				audioKey: null,
				audioUrl: null,
				imageKey: null,
				imageUrl: null,
				synonyms: [],
				sortOrder: 1,
			},
			{
				id: "w-c",
				deckId: "deck-ai-1",
				word: "habitat",
				entryType: "word",
				ipa: null,
				pos: "n.",
				translation: "môi trường sống",
				example: null,
				audioKey: null,
				audioUrl: null,
				imageKey: "vocab-img/org-1/w-c/existing.png",
				imageUrl: null,
				synonyms: [],
				sortOrder: 2,
			},
		];

		const generateCalls: Array<{ wordId: string; force: boolean }> = [];
		let pendingSecondResolve:
			| ((val: { status: number; body: Record<string, unknown> }) => void)
			| undefined;
		let mode: "normal" | "hold-second" | "disabled" = "normal";

		startKernelServer(
			snapshotFixture({
				vocabDecks: [
					{
						id: "deck-ai-1",
						classId: null,
						title: "Custom AI Deck",
						lang: "en",
						wordCount: 3,
						createdAt: "2026-12-06T00:00:00.000Z",
						sourceLibraryDeckId: null,
					},
				],
			}),
			async (req) => {
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab/decks/deck-ai-1/words"
				) {
					return { status: 200, body: { words: deckWords } };
				}
				if (
					req.method === "GET" &&
					/^\/api\/kernel\/vocab\/words\/[^/]+\/image$/.test(req.path)
				) {
					return { status: 200, body: { ok: true } };
				}
				const delMatch = /^\/api\/kernel\/vocab\/words\/([^/]+)\/image$/.exec(
					req.path,
				);
				if (req.method === "DELETE" && delMatch?.[1]) {
					const wordId = delMatch[1];
					deckWords = deckWords.map((w) =>
						w.id === wordId ? { ...w, imageKey: null, imageUrl: null } : w,
					);
					return {
						status: 200,
						body: { id: wordId, imageKey: null, imageUrl: null },
					};
				}
				const genMatch =
					/^\/api\/kernel\/vocab\/words\/([^/]+)\/image\/generate$/.exec(
						req.path,
					);
				if (req.method === "POST" && genMatch?.[1]) {
					const wordId = genMatch[1];
					const body = (req.body ?? {}) as { force?: boolean };
					generateCalls.push({ wordId, force: Boolean(body.force) });
					if (mode === "disabled") {
						return {
							status: 503,
							body: {
								error: "disabled",
								code: VOCAB_ERROR_CODES.IMAGE_GEN_DISABLED,
							},
						};
					}
					if (mode === "hold-second" && wordId === "w-b") {
						return await new Promise((resolve) => {
							pendingSecondResolve = resolve;
						});
					}
					const imageKey = `vocab-img/org-1/${wordId}/gen-${generateCalls.length}.png`;
					deckWords = deckWords.map((w) =>
						w.id === wordId ? { ...w, imageKey, imageUrl: null } : w,
					);
					return { status: 200, body: { id: wordId, imageKey } };
				}
				return undefined;
			},
		);

		renderWithKernel(<VocabHubRoute />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-edit-deck-deck-ai-1")).toBeDefined();
		});
		fireEvent.click(screen.getByTestId("vocab-edit-deck-deck-ai-1"));
		await waitFor(() => {
			expect(screen.getByTestId("vocab-word-row-w-a")).toBeDefined();
		});

		// Only 2 saved words miss images (w-c already has one)
		const bulkBtn = screen.getByTestId("vocab-editor-generate-all-images-btn");
		expect(bulkBtn.textContent).toContain("Tạo ảnh AI (2 từ thiếu)");

		// Add an unsaved draft row to confirm in-place updates preserve drafts
		fireEvent.click(screen.getByTestId("vocab-add-word-btn"));
		expect(screen.getByTestId("vocab-word-row-draft-1")).toBeDefined();

		// 1) Single-word generate on w-a -> updates in-place & draft-1 survives
		fireEvent.click(screen.getByTestId("vocab-generate-image-w-a"));
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-generate-image-w-a").textContent,
			).toContain("Tạo lại AI");
		});
		expect(generateCalls).toEqual([{ wordId: "w-a", force: false }]);
		expect(screen.getByTestId("vocab-word-row-draft-1")).toBeDefined();
		expect(
			screen.getByTestId("vocab-editor-generate-all-images-btn").textContent,
		).toContain("Tạo ảnh AI (1 từ thiếu)");

		// 2) Bulk generate remaining missing word (w-b), verify progress + Stop button
		mode = "hold-second";
		fireEvent.click(screen.getByTestId("vocab-editor-generate-all-images-btn"));
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-bulk-image-progress").textContent,
			).toContain("Đang tạo ảnh AI (1/1): sustain");
		});
		fireEvent.click(screen.getByTestId("vocab-bulk-image-stop-btn"));
		pendingSecondResolve?.({
			status: 200,
			body: { id: "w-b", imageKey: "vocab-img/org-1/w-b/late.png" },
		});
		await waitFor(() => {
			expect(screen.queryByTestId("vocab-bulk-image-progress")).toBeNull();
		});

		// 3) Reset w-a & w-b to missing, add a fresh draft row, and test normal bulk completion (skips w-c, preserves draft-2)
		mode = "normal";
		fireEvent.click(screen.getByTestId("vocab-delete-image-w-a"));
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-generate-image-w-a").textContent,
			).toContain("Tạo ảnh AI");
		});
		fireEvent.click(screen.getByTestId("vocab-add-word-btn"));
		expect(screen.getByTestId("vocab-word-row-draft-2")).toBeDefined();
		const callsBeforeBulk = generateCalls.length;
		fireEvent.click(screen.getByTestId("vocab-editor-generate-all-images-btn"));
		await waitFor(() => {
			expect(
				screen.queryByTestId("vocab-editor-generate-all-images-btn"),
			).toBeNull();
		});
		const newCalls = generateCalls.slice(callsBeforeBulk);
		expect(newCalls.map((c) => c.wordId)).toEqual(["w-a", "w-b"]);
		expect(screen.getByTestId("vocab-word-row-draft-2")).toBeDefined();

		// 4) Single generate 503 disabled surfaces toast error
		mode = "disabled";
		const toastErrorSpy = vi.spyOn(toast, "error");
		fireEvent.click(screen.getByTestId("vocab-generate-image-w-c"));
		await waitFor(() => {
			expect(toastErrorSpy).toHaveBeenCalledWith(
				"Tính năng tạo ảnh AI chưa được cấu hình trên máy chủ.",
			);
		});
	});

	it("renders 'Gán vào lớp' on named folders only in Hub mode, omits on ungrouped & class mode, and opens assign-group modal with active source filter", async () => {
		const initialSnapshot = snapshotFixture({
			classes: [
				classRow({ id: "cl-1", name: "IELTS 6.5" }),
				classRow({ id: "cl-2", name: "TOEIC 700" }),
			],
			vocabGroups: [
				{
					id: "grp-1",
					name: "Core IELTS",
					createdAt: "2026-10-01T00:00:00.000Z",
					updatedAt: "2026-10-01T00:00:00.000Z",
				},
			],
			vocabDecks: [
				{
					id: "d-grp-bank",
					classId: null,
					groupId: "grp-1",
					title: "Bank Grouped Deck",
					lang: "en",
					wordCount: 10,
					createdAt: "2026-10-01T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "d-grp-cl1",
					classId: "cl-1",
					groupId: "grp-1",
					title: "Class 1 Grouped Deck",
					lang: "en",
					wordCount: 8,
					createdAt: "2026-10-01T01:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "d-ungrouped",
					classId: null,
					groupId: null,
					title: "Loose Deck",
					lang: "en",
					wordCount: 5,
					createdAt: "2026-10-02T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});
		startKernelServer(initialSnapshot);

		// Hub mode: named folder gets assign button, ungrouped does NOT
		const hubView = renderWithKernel(<VocabDeckList classId={null} />);
		await waitFor(() =>
			expect(
				screen.getByTestId("vocab-folder-assign-class-grp-1"),
			).toBeDefined(),
		);
		expect(
			screen.queryByTestId("vocab-folder-assign-class-ungrouped"),
		).toBeNull();

		// Switch source filter to class:cl-1 then click assign -> modal receives initialSource="class:cl-1"
		fireEvent.change(screen.getByTestId("vocab-deck-source-filter"), {
			target: { value: "class:cl-1" },
		});
		await waitFor(() =>
			expect(
				screen.getByTestId("vocab-folder-assign-class-grp-1"),
			).toBeDefined(),
		);
		fireEvent.click(screen.getByTestId("vocab-folder-assign-class-grp-1"));
		const modal = await screen.findByTestId("vocab-assign-group-modal");
		expect(modal).toBeDefined();
		const sourceSelect = (await screen.findByTestId(
			"vocab-assign-group-source",
		)) as HTMLSelectElement;
		expect(sourceSelect.value).toBe("class:cl-1");
		hubView.unmount();

		// Class mode: folder header does NOT show 'Gán vào lớp'
		renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() =>
			expect(screen.getByTestId("vocab-deck-row-d-grp-cl1")).toBeDefined(),
		);
		expect(screen.queryByTestId("vocab-folder-assign-class-grp-1")).toBeNull();
	});

	it("bulk deletes decks from class with contextual 'Xoá khỏi lớp' UI, preview cap, multi-batch recovery, 404 reconciliation, copy-feedback clear, and single aria-live", async () => {
		const toastSuccessSpy = vi.spyOn(toast, "success");
		const toastErrorSpy = vi.spyOn(toast, "error");
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: vi.fn().mockResolvedValue(undefined) },
		});

		const sixtyDecks = Array.from({ length: 60 }, (_, idx) => ({
			id: `d-cls-${String(idx + 1).padStart(2, "0")}`,
			classId: "cl-1",
			groupId: null,
			title: `Class Deck ${idx + 1}`,
			lang: "en",
			wordCount: 5,
			createdAt: `2026-12-01T00:${String(idx).padStart(2, "0")}:00.000Z`,
			sourceLibraryDeckId: null,
		}));

		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabDecks: [
				{
					id: "d-bank-master",
					classId: null,
					groupId: null,
					title: "Bank Master Deck",
					lang: "en",
					wordCount: 20,
					createdAt: "2026-11-30T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				...sixtyDecks,
			],
		});

		let deleteCalls = 0;
		let failOnCall: number | null = 2;
		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/delete-bulk"
			) {
				deleteCalls += 1;
				if (failOnCall === deleteCalls) {
					failOnCall = null;
					return { status: 404, body: { error: "deck not found" } };
				}
				const body = req.body as { deckIds: string[] };
				const idSet = new Set(body.deckIds);
				const before = srv.snapshot.vocabDecks.length;
				srv.snapshot.vocabDecks = srv.snapshot.vocabDecks.filter(
					(d) => !idSet.has(d.id),
				);
				return {
					status: 200,
					body: { deleted: before - srv.snapshot.vocabDecks.length },
				};
			}
			return undefined;
		});

		const view = renderWithKernel(<VocabDeckList classId="cl-1" />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-folder-select-ungrouped")).toBeDefined();
		});
		expect(
			view.container.querySelectorAll('[aria-live="polite"]'),
		).toHaveLength(1);

		// Copy student link on first deck before bulk deleting it
		await act(async () => {
			fireEvent.click(screen.getByTestId("vocab-copy-link-deck-d-cls-01"));
			await Promise.resolve();
		});
		expect(
			screen.getByTestId("vocab-copy-link-deck-d-cls-01").textContent,
		).toContain("Đã sao chép");

		// Select all 60 decks in ungrouped folder
		fireEvent.click(screen.getByTestId("vocab-folder-select-ungrouped"));
		const bulkBtn = screen.getByTestId("vocab-bulk-delete-btn");
		expect(bulkBtn.textContent).toContain("Xoá khỏi lớp");

		// Open modal: contextual title, preview capped at 5 + "và 55 bộ từ khác"
		fireEvent.click(bulkBtn);
		const modal = screen.getByTestId("vocab-bulk-delete-modal");
		expect(modal).toBeDefined();
		expect(
			screen.getByRole("dialog", { name: "Xoá bộ từ khỏi lớp?" }),
		).toBeDefined();
		const preview = screen.getByTestId("vocab-bulk-delete-preview");
		expect(preview.textContent).toContain("Class Deck 1");
		expect(preview.textContent).toContain("và 55 bộ từ khác");
		expect(
			view.container.querySelectorAll('[aria-live="polite"]'),
		).toHaveLength(1);

		// Confirm 60 decks -> batch 1 (50) commits, batch 2 fails with 404 -> refreshes, keeps remaining 10 selected & hides/retries cleanly
		const snapsBefore = server.snapshotLoads;
		fireEvent.click(screen.getByTestId("vocab-bulk-delete-submit"));
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-bulk-delete-error").textContent,
			).toContain("Đã xoá 50/60 bộ");
		});
		expect(server.snapshotLoads).toBeGreaterThan(snapsBefore);
		expect(screen.getByTestId("vocab-copy-live-status").textContent).toBe("");
		expect(
			screen.getByTestId("vocab-bulk-delete-submit").textContent,
		).toContain("Xoá 10 bộ từ khỏi lớp");
		expect(toastErrorSpy).toHaveBeenCalled();

		// Retry remaining 10 decks -> succeeds, closes modal, clears selection, bank deck preserved in snapshot
		fireEvent.click(screen.getByTestId("vocab-bulk-delete-submit"));
		await waitFor(() => {
			expect(screen.queryByTestId("vocab-bulk-delete-modal")).toBeNull();
		});
		expect(screen.queryByTestId("vocab-bulk-action-bar")).toBeNull();
		expect(server.snapshot.vocabDecks.map((d) => d.id)).toEqual([
			"d-bank-master",
		]);
		expect(toastSuccessSpy).toHaveBeenCalledWith("Đã xoá 10 bộ từ khỏi lớp.");
		expect(
			view.container.querySelectorAll('[aria-live="polite"]'),
		).toHaveLength(1);
	}, 15_000);

	it("adapts bulk delete button & modal copy in Hub mode (independent vs class source) and reconciles single-batch 404 leaving 0 selected", async () => {
		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabDecks: [
				{
					id: "d-hub-1",
					classId: null,
					groupId: null,
					title: "Hub Deck 1",
					lang: "en",
					wordCount: 6,
					createdAt: "2026-12-01T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "d-cl-1",
					classId: "cl-1",
					groupId: null,
					title: "Class 1 Deck",
					lang: "en",
					wordCount: 9,
					createdAt: "2026-12-01T01:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		let return404AndClear = false;
		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/delete-bulk"
			) {
				if (return404AndClear) {
					return404AndClear = false;
					srv.snapshot.vocabDecks = srv.snapshot.vocabDecks.filter(
						(d) => d.id !== "d-hub-1",
					);
					return { status: 404, body: { error: "deck not found" } };
				}
				const body = req.body as { deckIds: string[] };
				const idSet = new Set(body.deckIds);
				const before = srv.snapshot.vocabDecks.length;
				srv.snapshot.vocabDecks = srv.snapshot.vocabDecks.filter(
					(d) => !idSet.has(d.id),
				);
				return {
					status: 200,
					body: { deleted: before - srv.snapshot.vocabDecks.length },
				};
			}
			return undefined;
		});

		renderWithKernel(<VocabDeckList classId={null} />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-select-d-hub-1")).toBeDefined();
		});

		// Independent deck selected -> "Xoá bộ từ" + modal "Xoá bộ từ vựng?"
		fireEvent.click(screen.getByTestId("vocab-deck-select-d-hub-1"));
		expect(screen.getByTestId("vocab-bulk-delete-btn").textContent).toContain(
			"Xoá bộ từ",
		);
		fireEvent.click(screen.getByTestId("vocab-bulk-delete-btn"));
		expect(
			screen.getByRole("dialog", { name: "Xoá bộ từ vựng?" }),
		).toBeDefined();

		// Simulate concurrent delete in another tab -> 404 refreshes snapshot -> 0 selected -> submit button hidden (never "Xoá 0 bộ từ")
		return404AndClear = true;
		const snapsBefore = server.snapshotLoads;
		fireEvent.click(screen.getByTestId("vocab-bulk-delete-submit"));
		await waitFor(() => {
			expect(screen.getByTestId("vocab-bulk-delete-error")).toBeDefined();
		});
		expect(server.snapshotLoads).toBeGreaterThan(snapsBefore);
		expect(screen.queryByTestId("vocab-bulk-delete-submit")).toBeNull();

		// Close modal cleanly and switch source filter to class:cl-1 -> button switches to "Xoá khỏi lớp"
		fireEvent.click(screen.getByRole("button", { name: "Hủy" }));
		fireEvent.change(screen.getByTestId("vocab-deck-source-filter"), {
			target: { value: "class:cl-1" },
		});
		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-select-d-cl-1")).toBeDefined();
		});
		fireEvent.click(screen.getByTestId("vocab-deck-select-d-cl-1"));
		expect(screen.getByTestId("vocab-bulk-delete-btn").textContent).toContain(
			"Xoá khỏi lớp",
		);
		fireEvent.click(screen.getByTestId("vocab-bulk-delete-btn"));
		expect(
			screen.getByRole("dialog", { name: "Xoá bộ từ khỏi lớp?" }),
		).toBeDefined();
		fireEvent.click(screen.getByTestId("vocab-bulk-delete-submit"));
		await waitFor(() => {
			expect(screen.queryByTestId("vocab-bulk-delete-modal")).toBeNull();
		});
		expect(server.snapshot.vocabDecks).toHaveLength(0);
	});

	it("generates single, regenerated, and bulk VieNeu audio with progress, stop, 409 reconciliation, cross-lock, non-English guard, and silent background polling", async () => {
		const toastSuccessSpy = vi.spyOn(toast, "success");
		const toastInfoSpy = vi.spyOn(toast, "info");
		const toastWarningSpy = vi.spyOn(toast, "warning");
		const toastErrorSpy = vi.spyOn(toast, "error");

		// Verify all 7 R2 error messages + 404 + fallback
		expect(
			generateAudioErrorMessage(503, VOCAB_ERROR_CODES.AUDIO_GEN_DISABLED),
		).toBe("Tính năng tạo audio AI chưa được cấu hình trên máy chủ.");
		expect(
			generateAudioErrorMessage(
				429,
				VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED,
			),
		).toBe(
			"Tài khoản VieNeu đã hết hạn mức token tạo audio AI. Vui lòng nạp thêm hoặc tải file tay.",
		);
		expect(
			generateAudioErrorMessage(429, VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED),
		).toBe("Dịch vụ tạo audio AI đang bận, vui lòng thử lại sau ít giây.");
		expect(
			generateAudioErrorMessage(422, VOCAB_ERROR_CODES.AUDIO_GEN_INVALID_INPUT),
		).toBe("Từ vựng này không có nội dung đọc hợp lệ để tạo audio AI.");
		expect(
			generateAudioErrorMessage(504, VOCAB_ERROR_CODES.AUDIO_GEN_TIMEOUT),
		).toBe("Quá thời gian chờ tạo audio AI, vui lòng thử lại.");
		expect(
			generateAudioErrorMessage(404, VOCAB_ERROR_CODES.WORD_NOT_FOUND),
		).toBe("Không tìm thấy từ vựng. Vui lòng tải lại danh sách.");
		expect(
			generateAudioErrorMessage(502, VOCAB_ERROR_CODES.AUDIO_GEN_FAILED),
		).toBe(
			"Không tạo được audio phát âm AI. Bạn có thể thử lại hoặc tải file tay.",
		);
		expect(generateAudioErrorMessage(500)).toBe(
			"Không tạo được audio phát âm AI.",
		);

		let deckWords: VocabTeacherWord[] = [
			{
				id: "w-1",
				deckId: "deck-audio-1",
				word: "resilient",
				entryType: "word",
				ipa: null,
				pos: "adj.",
				translation: "kiên cường",
				example: null,
				audioKey: null,
				audioUrl: null,
				imageKey: null,
				imageUrl: null,
				synonyms: [],
				sortOrder: 0,
			},
			{
				id: "w-2",
				deckId: "deck-audio-1",
				word: "sustain",
				entryType: "word",
				ipa: null,
				pos: "v.",
				translation: "duy trì",
				example: null,
				audioKey: null,
				audioUrl: null,
				imageKey: null,
				imageUrl: null,
				synonyms: [],
				sortOrder: 1,
			},
			{
				id: "w-3",
				deckId: "deck-audio-1",
				word: "habitat",
				entryType: "word",
				ipa: null,
				pos: "n.",
				translation: "môi trường sống",
				example: null,
				audioKey: null,
				audioUrl: null,
				imageKey: null,
				imageUrl: null,
				synonyms: [],
				sortOrder: 2,
			},
			{
				id: "w-4",
				deckId: "deck-audio-1",
				word: "preserve",
				entryType: "word",
				ipa: null,
				pos: "v.",
				translation: "bảo tồn",
				example: null,
				audioKey: "vocab/org-1/w-4/vieneu-michael-old.mp3",
				audioUrl: null,
				imageKey: null,
				imageUrl: null,
				synonyms: [],
				sortOrder: 3,
			},
		];

		let scenario:
			| "normal"
			| "single-409-with-key"
			| "hold-w2"
			| "bulk-409-mixed"
			| "bulk-503"
			| "bulk-quota"
			| "bulk-rate-limit-twice"
			| "bulk-rate-limit-reset-by-409"
			| "bulk-soft-errors" = "normal";
		let audioCalls: Array<{ wordId: string; force: boolean }> = [];
		let pendingHoldResolve:
			| ((val: { status: number; body: Record<string, unknown> }) => void)
			| undefined;
		let rateLimitSeq = 0;

		startKernelServer(
			snapshotFixture({
				vocabDecks: [
					{
						id: "deck-audio-1",
						classId: null,
						title: "English Audio Deck",
						lang: "en",
						wordCount: 4,
						createdAt: "2026-12-22T00:00:00.000Z",
						sourceLibraryDeckId: null,
					},
					{
						id: "deck-ja-1",
						classId: null,
						title: "Japanese Deck",
						lang: "ja",
						wordCount: 1,
						createdAt: "2026-12-22T00:00:00.000Z",
						sourceLibraryDeckId: null,
					},
				],
			}),
			async (req) => {
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab/decks/deck-audio-1/words"
				) {
					return { status: 200, body: { words: deckWords } };
				}
				if (
					req.method === "GET" &&
					req.path === "/api/kernel/vocab/decks/deck-ja-1/words"
				) {
					return {
						status: 200,
						body: {
							words: [
								{
									id: "w-ja-1",
									deckId: "deck-ja-1",
									word: "こんにちは",
									entryType: "word",
									ipa: null,
									pos: null,
									translation: "xin chào",
									example: null,
									audioKey: null,
									audioUrl: null,
									imageKey: null,
									imageUrl: null,
									synonyms: [],
									sortOrder: 0,
								},
							],
						},
					};
				}
				const genMatch =
					/^\/api\/kernel\/vocab\/words\/([^/]+)\/audio\/generate$/.exec(
						req.path,
					);
				if (req.method === "POST" && genMatch?.[1]) {
					const wordId = genMatch[1];
					const body = (req.body ?? {}) as { force?: boolean };
					audioCalls.push({ wordId, force: Boolean(body.force) });
					if (scenario === "single-409-with-key") {
						return {
							status: 409,
							body: {
								error: "audio already exists",
								code: VOCAB_ERROR_CODES.AUDIO_ALREADY_EXISTS,
								audioKey: `vocab/org-1/${wordId}/vieneu-michael-existing.mp3`,
								audioUrl: null,
							},
						};
					}
					if (scenario === "hold-w2" && wordId === "w-2") {
						return await new Promise((resolve) => {
							pendingHoldResolve = resolve;
						});
					}
					if (scenario === "bulk-409-mixed" && wordId === "w-1") {
						return {
							status: 409,
							body: {
								error: "audio already exists",
								code: VOCAB_ERROR_CODES.AUDIO_ALREADY_EXISTS,
								audioKey: "vocab/org-1/w-1/vieneu-michael-existing.mp3",
								audioUrl: null,
							},
						};
					}
					if (scenario === "bulk-503") {
						return {
							status: 503,
							body: {
								error: "disabled",
								code: VOCAB_ERROR_CODES.AUDIO_GEN_DISABLED,
							},
						};
					}
					if (scenario === "bulk-quota") {
						return {
							status: 429,
							body: {
								error: "quota exceeded",
								code: VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED,
							},
						};
					}
					if (scenario === "bulk-rate-limit-twice") {
						return {
							status: 429,
							body: {
								error: "rate limited",
								code: VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED,
							},
						};
					}
					if (scenario === "bulk-rate-limit-reset-by-409") {
						rateLimitSeq += 1;
						if (rateLimitSeq === 2) {
							return {
								status: 409,
								body: {
									error: "exists",
									code: VOCAB_ERROR_CODES.AUDIO_ALREADY_EXISTS,
									audioKey: `vocab/org-1/${wordId}/vieneu-michael-r.mp3`,
									audioUrl: null,
								},
							};
						}
						return {
							status: 429,
							body: {
								error: "rate limited",
								code: VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED,
							},
						};
					}
					if (scenario === "bulk-soft-errors") {
						if (wordId === "w-1") {
							return {
								status: 422,
								body: {
									error: "invalid",
									code: VOCAB_ERROR_CODES.AUDIO_GEN_INVALID_INPUT,
								},
							};
						}
						if (wordId === "w-2") {
							return {
								status: 504,
								body: {
									error: "timeout",
									code: VOCAB_ERROR_CODES.AUDIO_GEN_TIMEOUT,
								},
							};
						}
						return {
							status: 502,
							body: {
								error: "failed",
								code: VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
							},
						};
					}
					const audioKey = `vocab/org-1/${wordId}/vieneu-michael-gen-${audioCalls.length}.mp3`;
					deckWords = deckWords.map((w) =>
						w.id === wordId ? { ...w, audioKey, audioUrl: null } : w,
					);
					return { status: 200, body: { id: wordId, audioKey } };
				}
				const delMatch = /^\/api\/kernel\/vocab\/words\/([^/]+)\/audio$/.exec(
					req.path,
				);
				if (req.method === "DELETE" && delMatch?.[1]) {
					const wordId = delMatch[1];
					deckWords = deckWords.map((w) =>
						w.id === wordId ? { ...w, audioKey: null, audioUrl: null } : w,
					);
					return { status: 200, body: { id: wordId } };
				}
				if (
					req.method === "POST" &&
					req.path === "/api/kernel/vocab/words/upsert"
				) {
					const body = req.body as {
						id?: string;
						deckId: string;
						word: string;
						translation: string;
					};
					const newId = body.id ?? "w-new-saved";
					if (!body.id) {
						deckWords = [
							...deckWords,
							{
								id: newId,
								deckId: body.deckId,
								word: body.word,
								entryType: "word",
								ipa: null,
								pos: null,
								translation: body.translation,
								example: null,
								audioKey: null,
								audioUrl: null,
								imageKey: null,
								imageUrl: null,
								synonyms: [],
								sortOrder: deckWords.length,
							},
						];
					}
					return { status: 200, body: { id: newId } };
				}
				return undefined;
			},
		);

		const enView = renderWithKernel(
			<VocabDeckEditorDialog
				deckId="deck-audio-1"
				deckLang="en"
				autoAudioPollDelaysMs={[20, 60, 1_000]}
				onClose={() => undefined}
			/>,
		);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-word-row-w-1")).toBeDefined();
		});

		// Add unsaved draft row with typed text to ensure in-place audio updates never erase drafts
		fireEvent.click(screen.getByTestId("vocab-add-word-btn"));
		const draftWordInput = screen
			.getByTestId("vocab-word-row-draft-1")
			.querySelector("#vocab-word-draft-1") as HTMLInputElement;
		fireEvent.change(draftWordInput, { target: { value: "keep-me-draft" } });

		expect(
			screen.getByTestId("vocab-editor-generate-all-audio-btn").textContent,
		).toContain("Tạo audio (3 từ thiếu)");

		// 1) Single 409 AUDIO_ALREADY_EXISTS with audioKey -> updates in-place + toast.info
		scenario = "single-409-with-key";
		fireEvent.click(screen.getByTestId("vocab-generate-audio-w-1"));
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-generate-audio-w-1").textContent,
			).toContain("Tạo lại audio");
		});
		expect(toastInfoSpy).toHaveBeenCalledWith(
			"Từ này đã có sẵn audio — đã cập nhật.",
		);
		expect(toastErrorSpy).not.toHaveBeenCalled();
		expect(
			screen.getByTestId("vocab-editor-generate-all-audio-btn").textContent,
		).toContain("Tạo audio (2 từ thiếu)");
		expect(draftWordInput.value).toBe("keep-me-draft");

		// 2) Bulk hold + Stop + cross-locking with bulk image & Import CSV
		scenario = "hold-w2";
		fireEvent.click(screen.getByTestId("vocab-editor-generate-all-audio-btn"));
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-bulk-audio-progress").textContent,
			).toContain("Đang tạo audio giọng Michael (1/2): sustain");
		});
		const progressBar = screen.getByRole("progressbar", {
			name: "Tiến độ tạo audio hàng loạt",
		});
		expect(progressBar.getAttribute("aria-valuenow")).toBe("1");
		expect(progressBar.getAttribute("aria-valuemax")).toBe("2");
		expect(
			(
				screen.getByTestId(
					"vocab-editor-generate-all-images-btn",
				) as HTMLButtonElement
			).disabled,
		).toBe(true);
		expect(
			(screen.getByTestId("vocab-editor-import-csv-btn") as HTMLButtonElement)
				.disabled,
		).toBe(true);
		fireEvent.click(screen.getByTestId("vocab-bulk-audio-stop-btn"));
		pendingHoldResolve?.({
			status: 200,
			body: { id: "w-2", audioKey: "vocab/org-1/w-2/late.mp3" },
		});
		await waitFor(() => {
			expect(screen.queryByTestId("vocab-bulk-audio-progress")).toBeNull();
		});
		expect(draftWordInput.value).toBe("keep-me-draft");

		// 3) Bulk 503 halts immediately on 1st call
		scenario = "bulk-503";
		audioCalls = [];
		fireEvent.click(screen.getByTestId("vocab-editor-generate-all-audio-btn"));
		await waitFor(() => {
			expect(toastErrorSpy).toHaveBeenCalledWith(
				"Tính năng tạo audio AI chưa được cấu hình trên máy chủ.",
			);
		});
		expect(audioCalls).toHaveLength(1);

		// 4) Bulk 429 QUOTA_EXCEEDED halts immediately on 1st call
		scenario = "bulk-quota";
		audioCalls = [];
		fireEvent.click(screen.getByTestId("vocab-editor-generate-all-audio-btn"));
		await waitFor(() => {
			expect(toastErrorSpy).toHaveBeenCalledWith(
				"Tài khoản VieNeu đã hết hạn mức token tạo audio AI. Vui lòng nạp thêm hoặc tải file tay. (đã xong 0 thành công, 0 bỏ qua, 1 thất bại).",
			);
		});
		expect(audioCalls).toHaveLength(1);

		// 5) Bulk 429 RATE_LIMITED halts after 2 consecutive hits
		scenario = "bulk-rate-limit-twice";
		audioCalls = [];
		fireEvent.click(screen.getByTestId("vocab-editor-generate-all-audio-btn"));
		await waitFor(() => {
			expect(toastErrorSpy).toHaveBeenCalledWith(
				"Dịch vụ tạo audio AI đang bận, vui lòng thử lại sau ít giây. (đã xong 0 thành công, 0 bỏ qua, 2 thất bại).",
			);
		});
		expect(audioCalls).toHaveLength(2);

		// 6) Bulk soft errors (422, 504, 502) continue across all 3 missing words
		fireEvent.click(screen.getByTestId("vocab-delete-audio-w-1"));
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-editor-generate-all-audio-btn").textContent,
			).toContain("Tạo audio (3 từ thiếu)");
		});
		// Re-add unsaved draft to verify survival
		fireEvent.click(screen.getByTestId("vocab-add-word-btn"));
		scenario = "bulk-soft-errors";
		audioCalls = [];
		fireEvent.click(screen.getByTestId("vocab-editor-generate-all-audio-btn"));
		await waitFor(() => {
			expect(toastWarningSpy).toHaveBeenCalledWith(
				"Hoàn tất tạo audio: 0 thành công, 0 bỏ qua, 3 thất bại (trên 3 từ).",
			);
		});
		expect(audioCalls).toHaveLength(3);

		// 7) 409 resets consecutive 429 streak so 429 -> 409 -> 429 finishes all 3 words
		scenario = "bulk-rate-limit-reset-by-409";
		rateLimitSeq = 0;
		audioCalls = [];
		fireEvent.click(screen.getByTestId("vocab-editor-generate-all-audio-btn"));
		await waitFor(() => {
			expect(toastWarningSpy).toHaveBeenCalledWith(
				"Hoàn tất tạo audio: 0 thành công, 1 bỏ qua, 2 thất bại (trên 3 từ).",
			);
		});
		expect(audioCalls).toHaveLength(3);

		// 8) Normal bulk finishes remaining missing words cleanly
		scenario = "normal";
		fireEvent.click(screen.getByTestId("vocab-editor-generate-all-audio-btn"));
		await waitFor(() => {
			expect(
				screen.queryByTestId("vocab-editor-generate-all-audio-btn"),
			).toBeNull();
		});
		expect(toastSuccessSpy).toHaveBeenCalledWith(
			"Đã tạo xong 2/2 audio giọng Michael.",
		);

		// 9) Silent background polling merges audioKey in-place after saving a new word without wiping unsaved edits
		fireEvent.click(screen.getByTestId("vocab-add-word-btn"));
		const newDraftRow = document.querySelector(
			'[data-testid^="vocab-word-row-draft-"]',
		);
		expect(newDraftRow).not.toBeNull();
		const newDraftId =
			newDraftRow
				?.getAttribute("data-testid")
				?.replace("vocab-word-row-", "") ?? "";
		const newDraftWordInput = newDraftRow?.querySelector(
			"input[maxlength='200']",
		);
		const newDraftTranslationInput = newDraftRow?.querySelector(
			"input[maxlength='500']",
		);
		expect(newDraftWordInput).not.toBeNull();
		expect(newDraftTranslationInput).not.toBeNull();
		if (newDraftWordInput) {
			fireEvent.change(newDraftWordInput, { target: { value: "freshword" } });
		}
		if (newDraftTranslationInput) {
			fireEvent.change(newDraftTranslationInput, {
				target: { value: "từ mới" },
			});
		}
		const w1Input = screen
			.getByTestId("vocab-word-row-w-1")
			.querySelector("#vocab-word-w-1") as HTMLInputElement;
		toastErrorSpy.mockClear();
		fireEvent.click(screen.getByTestId(`vocab-save-word-${newDraftId}`));
		await waitFor(() => {
			expect(screen.getByTestId("vocab-word-row-w-new-saved")).toBeDefined();
		});
		// Edit w-1 text while poll runs & simulate server auto-audio completing for w-new-saved
		fireEvent.change(w1Input, { target: { value: "resilient-unsaved-edit" } });
		deckWords = deckWords.map((w) =>
			w.id === "w-new-saved"
				? { ...w, audioKey: "vocab/org-1/w-new-saved/vieneu-michael-auto.mp3" }
				: w,
		);
		await waitFor(
			() => {
				expect(
					screen.getByTestId("vocab-generate-audio-w-new-saved").textContent,
				).toContain("Tạo lại audio");
			},
			{ timeout: 2_000 },
		);
		expect(w1Input.value).toBe("resilient-unsaved-edit");
		expect(toastErrorSpy).not.toHaveBeenCalled();

		enView.unmount();

		// 10) Non-English deck hides bulk audio button and disables row button with tooltip
		renderWithKernel(
			<VocabDeckEditorDialog
				deckId="deck-ja-1"
				deckLang="ja"
				onClose={() => undefined}
			/>,
		);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-word-row-w-ja-1")).toBeDefined();
		});
		expect(
			screen.queryByTestId("vocab-editor-generate-all-audio-btn"),
		).toBeNull();
		const jaGenBtn = screen.getByTestId(
			"vocab-generate-audio-w-ja-1",
		) as HTMLButtonElement;
		expect(jaGenBtn.disabled).toBe(true);
		expect(jaGenBtn.title).toBe(
			"Giọng đọc Michael hiện chỉ hỗ trợ bộ từ tiếng Anh",
		);
	});

	it("orders /vocab and class vocab tab rows by class name then lesson order inside folders and ungrouped, and reorders immediately on lessonNumber edit (#1178)", async () => {
		const rowIdsIn = (container: Element) =>
			Array.from(container.querySelectorAll('[data-testid^="vocab-deck-row-"]'))
				.map((el) => el.getAttribute("data-testid") ?? "")
				.map((id) => id.replace("vocab-deck-row-", ""));

		const initialSnapshot = snapshotFixture({
			classes: [
				classRow({ id: "cl-a", name: "IELTS 10" }),
				classRow({ id: "cl-z", name: "IELTS 2" }),
			],
			vocabGroups: [
				{
					id: "grp-1",
					name: "Core Vocab",
					createdAt: "2026-10-01T00:00:00.000Z",
					updatedAt: "2026-10-01T00:00:00.000Z",
				},
			],
			vocabDecks: [
				// Named folder decks created in reverse order across reversed class IDs
				{
					id: "g-c10-10",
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
					id: "g-c10-none",
					classId: "cl-a",
					groupId: "grp-1",
					title: "Tổng hợp",
					lessonNumber: null,
					lang: "en",
					wordCount: 5,
					createdAt: "2026-10-01T01:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "g-c10-2",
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
					id: "g-c2-10",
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
					id: "g-c2-2",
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
					id: "g-ind-10",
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
					id: "g-ind-2",
					classId: null,
					groupId: "grp-1",
					title: "Buổi 2",
					lessonNumber: 2,
					lang: "en",
					wordCount: 5,
					createdAt: "2026-10-01T06:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				// Ungrouped decks created in reverse order
				{
					id: "u-c10-10",
					classId: "cl-a",
					groupId: null,
					title: "Buổi 10",
					lessonNumber: 10,
					lang: "en",
					wordCount: 5,
					createdAt: "2026-10-01T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "u-c10-2",
					classId: "cl-a",
					groupId: null,
					title: "Buổi 2",
					lessonNumber: 2,
					lang: "en",
					wordCount: 5,
					createdAt: "2026-10-01T01:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "u-ind-none",
					classId: null,
					groupId: null,
					title: "Misc",
					lessonNumber: null,
					lang: "en",
					wordCount: 5,
					createdAt: "2026-10-01T02:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "u-c2-2",
					classId: "cl-z",
					groupId: null,
					title: "Buổi 2",
					lessonNumber: 2,
					lang: "en",
					wordCount: 5,
					createdAt: "2026-10-01T03:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		startKernelServer(initialSnapshot, (req, srv) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/rename"
			) {
				const body = req.body as {
					deckId: string;
					title: string;
					lessonNumber?: number | null;
					topic?: string | null;
				};
				const target = srv.snapshot.vocabDecks.find(
					(d) => d.id === body.deckId,
				);
				if (!target) return { status: 404, body: { error: "not found" } };
				target.title = body.title;
				target.lessonNumber = body.lessonNumber ?? null;
				target.topic = body.topic ?? null;
				return { status: 200, body: { id: target.id } };
			}
			return undefined;
		});

		// 1) Hub mode (/vocab) with source filter = "all"
		const hubView = renderWithKernel(<VocabDeckList classId={null} />);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-source-filter")).toBeDefined();
		});
		fireEvent.change(screen.getByTestId("vocab-deck-source-filter"), {
			target: { value: "all" },
		});

		const hubNamedFolder = await screen.findByTestId(
			"vocab-folder-section-grp-1",
		);
		const hubUngrouped = await screen.findByTestId(
			"vocab-folder-section-ungrouped",
		);
		expect(rowIdsIn(hubNamedFolder)).toEqual([
			"g-ind-2",
			"g-ind-10",
			"g-c2-2",
			"g-c2-10",
			"g-c10-2",
			"g-c10-10",
			"g-c10-none",
		]);
		expect(rowIdsIn(hubUngrouped)).toEqual([
			"u-ind-none",
			"u-c2-2",
			"u-c10-2",
			"u-c10-10",
		]);
		hubView.unmount();

		// 2) Class vocab tab (cl-a = IELTS 10) + live reorder when editing lessonNumber
		renderWithKernel(<VocabDeckList classId="cl-a" />);
		const classNamedFolder = await screen.findByTestId(
			"vocab-folder-section-grp-1",
		);
		const classUngrouped = await screen.findByTestId(
			"vocab-folder-section-ungrouped",
		);
		expect(rowIdsIn(classNamedFolder)).toEqual([
			"g-c10-2",
			"g-c10-10",
			"g-c10-none",
		]);
		expect(rowIdsIn(classUngrouped)).toEqual(["u-c10-2", "u-c10-10"]);

		fireEvent.click(screen.getByTestId("vocab-rename-deck-g-c10-10"));
		fireEvent.change(screen.getByLabelText("Số buổi học"), {
			target: { value: "1" },
		});
		fireEvent.click(screen.getByTestId("vocab-rename-deck-submit"));

		await waitFor(() => {
			expect(
				rowIdsIn(screen.getByTestId("vocab-folder-section-grp-1")),
			).toEqual(["g-c10-10", "g-c10-2", "g-c10-none"]);
		});
	});
});
