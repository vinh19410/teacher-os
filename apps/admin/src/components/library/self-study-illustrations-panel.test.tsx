// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	LibraryExerciseView,
	StudyPackSummaryView,
} from "@teacher-os/api/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SelfStudyIllustrationsPanel } from "./self-study-illustrations-panel";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const samplePack: StudyPackSummaryView = {
	id: "sys-pack-1",
	orgId: null,
	scope: "system",
	sourcePackId: null,
	title: "IELTS Reading Pack",
	description: "Ôn Reading",
	level: "B2",
	status: "ready",
	dayCount: 1,
	itemCount: 1,
	createdAt: "2026-11-01T00:00:00.000Z",
	updatedAt: "2026-11-01T00:00:00.000Z",
};

const longPassage = `<p>${"Stepwells are ancient underground reservoirs designed to store rainwater during dry seasons. ".repeat(5)}</p>`;

const sampleReadingExercise: LibraryExerciseView = {
	id: "ex-read-1",
	skill: "reading",
	part: "p1",
	type: "tfng",
	title: "Reading Passage 1",
	band: "6.5",
	level: "B2",
	intro: "",
	passage: longPassage,
	audioUrl: "",
	hasAudio: false,
	audioName: "",
	audioSource: "none",
	youtubeId: null,
	imageUrl: "",
	transcript: "",
	questions: [{ stem: "Q1", opts: null, answer: "TRUE", alts: "" }],
	optionBank: [],
	note: "",
	status: "ready",
	createdAt: "2026-11-01T00:00:00.000Z",
	updatedAt: "2026-11-01T00:00:00.000Z",
};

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

describe("SelfStudyIllustrationsPanel touch target (#1454)", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		vi.unstubAllGlobals();
	});

	it("gives 'Xem đoạn đọc' toggle button >= 28px height and toggles aria-expanded", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue({
				ok: true,
				json: async () => ({
					pack: {
						...samplePack,
						items: [
							{
								id: "item-1",
								dayIndex: 1,
								position: 0,
								sourceKind: "library_exercise",
								sourceId: sampleReadingExercise.id,
							},
						],
					},
				}),
			}),
		);

		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});

		act(() => {
			root.render(
				<QueryClientProvider client={client}>
					<SelfStudyIllustrationsPanel
						packs={[samplePack]}
						exercises={[sampleReadingExercise]}
						exercisesLoading={false}
						exercisesError={false}
						onRetryExercises={() => {}}
						selectedPackId={samplePack.id}
						imageFilter="all"
						searchQuery=""
						onPackChange={() => {}}
						onImageFilterChange={() => {}}
						onSearchQueryChange={() => {}}
					/>
				</QueryClientProvider>,
			);
		});

		let toggleBtn: HTMLButtonElement | undefined;
		await waitUntil(() => {
			toggleBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
				btn.textContent?.includes("Xem đoạn đọc"),
			);
			expect(toggleBtn).toBeDefined();
		});

		expect(toggleBtn?.className).toContain("min-h-7");
		expect(toggleBtn?.getAttribute("aria-expanded")).toBe("false");

		act(() => {
			toggleBtn?.click();
		});
		expect(toggleBtn?.getAttribute("aria-expanded")).toBe("true");
		expect(toggleBtn?.textContent).toContain("Thu gọn đoạn đọc");
	});
});
