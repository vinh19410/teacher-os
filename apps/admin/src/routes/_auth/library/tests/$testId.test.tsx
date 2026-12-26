// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	LibraryPartDto,
	LibraryTestDetail,
} from "@teacher-os/api/library-contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const libraryMocks = vi.hoisted(() => ({
	getLibraryTest: vi.fn(),
	updateLibraryTest: vi.fn(),
	setLibraryTestStatus: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: unknown) => options,
	useParams: () => ({ testId: "test-1" }),
	useBlocker: () => ({
		status: "idle",
		proceed: vi.fn(),
		reset: vi.fn(),
	}),
	Link: ({
		children,
		className,
		to,
	}: {
		children?: ReactNode;
		className?: string;
		to?: string;
	}) => (
		<a href={to ?? "#"} className={className}>
			{children}
		</a>
	),
}));

vi.mock("sonner", () => ({
	toast: {
		success: vi.fn(),
		error: vi.fn(),
	},
}));

vi.mock("@/lib/repos/library", () => ({
	libraryTestQueryOptions: (testId: string) => ({
		queryKey: ["admin", "library", "test", testId] as const,
		queryFn: () => libraryMocks.getLibraryTest(testId),
	}),
	updateLibraryTest: (...args: unknown[]) =>
		libraryMocks.updateLibraryTest(...args),
	setLibraryTestStatus: (...args: unknown[]) =>
		libraryMocks.setLibraryTestStatus(...args),
	upsertLibraryPart: vi.fn(),
	deleteLibraryPart: vi.fn(),
}));

vi.mock("@/components/library/test-header-form", async () => {
	const actual = await vi.importActual<
		typeof import("@/components/library/test-header-form")
	>("@/components/library/test-header-form");
	return {
		...actual,
		TestHeaderForm: ({
			onChange,
		}: {
			onChange: (patch: { title: string }) => void;
		}) => (
			<button
				type="button"
				data-testid="change-title"
				onClick={() => onChange({ title: "Đề IELTS đã sửa" })}
			>
				Change Title
			</button>
		),
	};
});

vi.mock("@/components/library/publish-bar", () => ({
	PublishBar: ({
		status,
		onPublish,
		onUnpublish,
	}: {
		status: "draft" | "ready";
		onPublish: () => void;
		onUnpublish: () => void;
	}) => (
		<div data-testid="publish-bar" data-status={status}>
			<button type="button" data-testid="publish-btn" onClick={onPublish}>
				Publish
			</button>
			<button type="button" data-testid="unpublish-btn" onClick={onUnpublish}>
				Unpublish
			</button>
		</div>
	),
}));

vi.mock("@/components/library/part-form", async () => {
	const actual = await vi.importActual<
		typeof import("@/components/library/part-form")
	>("@/components/library/part-form");
	return {
		...actual,
		PartForm: () => null,
	};
});

vi.mock("@/components/library/test-outline", () => ({
	TestOutline: () => null,
}));

vi.mock("@/components/library/answers-checking-panel", () => ({
	AnswersCheckingPanel: () => null,
}));

vi.mock("@/components/library/test-preview-overlay", () => ({
	TestPreviewOverlay: () => null,
}));

import { Route } from "./$testId";

const EditTestRoute = (Route as unknown as { component: React.ComponentType })
	.component;

function makePart(id: string): LibraryPartDto {
	return {
		id,
		testId: "test-1",
		part: "passage1",
		type: "mcq",
		title: "Passage 1",
		band: "6.5",
		source: "",
		intro: "",
		passage: "Reading passage",
		transcript: "",
		imageUrl: "",
		questions: [],
		groups: [],
		groupsCorrupt: false,
		optionBank: [],
		note: "",
		audio: null,
		updatedAt: "2026-12-08T01:00:00.000Z",
	};
}

function makeDetail(
	overrides: Partial<LibraryTestDetail> = {},
): LibraryTestDetail {
	return {
		id: "test-1",
		title: "Đề IELTS gốc",
		description: "Mô tả gốc",
		skill: "reading",
		timeLimitSeconds: 3600,
		collection: "Cambridge 18",
		testGroup: "TEST 1",
		status: "draft",
		createdAt: "2026-12-08T00:00:00.000Z",
		updatedAt: "2026-12-08T00:00:00.000Z",
		parts: [],
		...overrides,
	};
}

async function waitUntil(assertion: () => void) {
	const deadline = Date.now() + 2000;
	let lastError: unknown;
	while (Date.now() < deadline) {
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 10));
		});
		try {
			assertion();
			return;
		} catch (error) {
			lastError = error;
		}
	}
	throw lastError;
}

describe("EditTestRoute React Query cache sync", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		libraryMocks.getLibraryTest.mockReset();
		libraryMocks.updateLibraryTest.mockReset();
		libraryMocks.setLibraryTestStatus.mockReset();
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
	});

	it("patches header fields via setQueryData without overwriting concurrent parts and marks tests list invalidated with refetchType: none", async () => {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const inactiveListFetch = vi.fn().mockResolvedValue({
			items: [],
			total: 0,
			page: 1,
			pageSize: 20,
		});
		await client.fetchQuery({
			queryKey: ["admin", "library", "tests", "page", 1],
			queryFn: inactiveListFetch,
		});
		expect(inactiveListFetch).toHaveBeenCalledTimes(1);

		libraryMocks.getLibraryTest.mockResolvedValue(makeDetail());
		let resolveUpdate!: (detail: LibraryTestDetail) => void;
		libraryMocks.updateLibraryTest.mockImplementation(
			() =>
				new Promise<LibraryTestDetail>((resolve) => {
					resolveUpdate = resolve;
				}),
		);

		await act(async () => {
			root.render(
				<QueryClientProvider client={client}>
					<EditTestRoute />
				</QueryClientProvider>,
			);
		});

		await waitUntil(() => {
			expect(
				container.querySelector('[data-testid="change-title"]'),
			).not.toBeNull();
		});

		await act(async () => {
			container
				.querySelector<HTMLButtonElement>('[data-testid="change-title"]')
				?.click();
		});
		await act(async () => {
			const saveBtn = Array.from(container.querySelectorAll("button")).find(
				(b) => b.textContent?.includes("Lưu thông tin"),
			);
			saveBtn?.click();
		});

		await waitUntil(() => {
			expect(libraryMocks.updateLibraryTest).toHaveBeenCalledTimes(1);
		});

		// Simulate concurrent savePartMutation updating `parts` while header PATCH is in flight.
		const concurrentPart = makePart("part-concurrent");
		client.setQueryData<LibraryTestDetail>(
			["admin", "library", "test", "test-1"],
			(prev) => (prev ? { ...prev, parts: [concurrentPart] } : prev),
		);

		await act(async () => {
			resolveUpdate(
				makeDetail({
					title: "Đề IELTS đã sửa",
					updatedAt: "2026-12-08T02:00:00.000Z",
					parts: [],
				}),
			);
			await Promise.resolve();
		});

		const detailState = client.getQueryData<LibraryTestDetail>([
			"admin",
			"library",
			"test",
			"test-1",
		]);
		expect(detailState?.title).toBe("Đề IELTS đã sửa");
		expect(detailState?.updatedAt).toBe("2026-12-08T02:00:00.000Z");
		expect(detailState?.parts).toEqual([concurrentPart]);

		const listState = client.getQueryState([
			"admin",
			"library",
			"tests",
			"page",
			1,
		]);
		expect(listState?.isInvalidated).toBe(true);
		expect(inactiveListFetch).toHaveBeenCalledTimes(1);
	});

	it("patches status fields via setQueryData while preserving parts and marks tests list invalidated with refetchType: none", async () => {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const inactiveListFetch = vi.fn().mockResolvedValue({
			items: [],
			total: 0,
			page: 1,
			pageSize: 20,
		});
		await client.fetchQuery({
			queryKey: ["admin", "library", "tests", "page", 1],
			queryFn: inactiveListFetch,
		});

		const initialPart = makePart("part-existing");
		libraryMocks.getLibraryTest.mockResolvedValue(
			makeDetail({ parts: [initialPart] }),
		);
		libraryMocks.setLibraryTestStatus.mockResolvedValue(
			makeDetail({
				status: "ready",
				updatedAt: "2026-12-08T03:00:00.000Z",
				parts: [],
			}),
		);

		await act(async () => {
			root.render(
				<QueryClientProvider client={client}>
					<EditTestRoute />
				</QueryClientProvider>,
			);
		});

		await waitUntil(() => {
			expect(
				container.querySelector('[data-testid="publish-btn"]'),
			).not.toBeNull();
		});

		await act(async () => {
			container
				.querySelector<HTMLButtonElement>('[data-testid="publish-btn"]')
				?.click();
		});

		await waitUntil(() => {
			expect(libraryMocks.setLibraryTestStatus).toHaveBeenCalledWith(
				"test-1",
				"ready",
			);
			const cached = client.getQueryData<LibraryTestDetail>([
				"admin",
				"library",
				"test",
				"test-1",
			]);
			expect(cached?.status).toBe("ready");
		});

		const cached = client.getQueryData<LibraryTestDetail>([
			"admin",
			"library",
			"test",
			"test-1",
		]);
		expect(cached?.updatedAt).toBe("2026-12-08T03:00:00.000Z");
		expect(cached?.parts).toEqual([initialPart]);

		const listState = client.getQueryState([
			"admin",
			"library",
			"tests",
			"page",
			1,
		]);
		expect(listState?.isInvalidated).toBe(true);
		expect(inactiveListFetch).toHaveBeenCalledTimes(1);
	});
});
