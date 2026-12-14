// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	onboardingChecklistStorageKey,
	readOnboardingChecklistState,
} from "@/lib/onboarding-checklist-store";
import { resolveOnboardingVideos } from "@/lib/onboarding-videos-config";
import { OnboardingChecklistCard } from "./onboarding-checklist-card";

vi.mock("@tanstack/react-router", () => ({
	Link: ({
		children,
		to,
		...props
	}: {
		children: ReactNode;
		to: string;
	} & Record<string, unknown>) => (
		<a href={to} {...props}>
			{children}
		</a>
	),
}));

beforeEach(() => {
	window.localStorage.clear();
});

afterEach(() => {
	cleanup();
	window.localStorage.clear();
});

describe("OnboardingChecklistCard", () => {
	it("renders placeholder state with 'Video sắp ra mắt', durations, and 'Khám phá ngay' links when no URLs are configured", () => {
		const placeholderVideos = resolveOnboardingVideos({});
		const { container } = render(
			<OnboardingChecklistCard userId="student-1" videos={placeholderVideos} />,
		);

		expect(
			screen.getByRole("heading", { level: 2, name: "Hướng dẫn nhanh" }),
		).toBeTruthy();
		expect(screen.getByTestId("onboarding-checklist-status").textContent).toBe(
			"Video sắp ra mắt",
		);
		expect(screen.queryByText(/0\/4 đã xem/)).toBeNull();
		expect(screen.queryByRole("progressbar")).toBeNull();
		expect(container.querySelector("iframe")).toBeNull();

		expect(screen.getAllByText("Sắp ra mắt")).toHaveLength(4);
		expect(screen.getByText("60 giây")).toBeTruthy();
		expect(screen.getByText("90 giây")).toBeTruthy();
		expect(screen.getByText("75 giây")).toBeTruthy();
		expect(screen.getByText("45 giây")).toBeTruthy();

		expect(
			screen
				.getByTestId("onboarding-video-explore-schedule-zoom")
				.getAttribute("href"),
		).toBe("/schedule");
		expect(
			screen
				.getByTestId("onboarding-video-explore-assignments-practice")
				.getAttribute("href"),
		).toBe("/practice");
		expect(
			screen
				.getByTestId("onboarding-video-explore-vocab-srs")
				.getAttribute("href"),
		).toBe("/practice/vocabulary");
		expect(
			screen
				.getByTestId("onboarding-video-explore-history-progress")
				.getAttribute("href"),
		).toBe("/history");
	});

	it("opens valid https video in a new tab with noopener noreferrer, auto-marks watched, and supports manual checkbox toggle", () => {
		const videos = resolveOnboardingVideos({
			VITE_ONBOARDING_VIDEO_1_URL: "https://youtu.be/demo-schedule",
			VITE_ONBOARDING_VIDEO_2_URL: "https://youtu.be/demo-practice",
			VITE_ONBOARDING_VIDEO_3_URL: "javascript:alert(1)",
			VITE_ONBOARDING_VIDEO_4_URL: "",
		});

		const { container } = render(
			<OnboardingChecklistCard userId="student-1" videos={videos} />,
		);

		expect(container.querySelector("iframe")).toBeNull();
		expect(screen.getByTestId("onboarding-checklist-status").textContent).toBe(
			"0/2 đã xem",
		);

		const watchLink = screen.getByTestId(
			"onboarding-video-watch-schedule-zoom",
		);
		expect(watchLink.getAttribute("href")).toBe(
			"https://youtu.be/demo-schedule",
		);
		expect(watchLink.getAttribute("target")).toBe("_blank");
		expect(watchLink.getAttribute("rel")).toBe("noopener noreferrer");

		// Invalid URL video still falls back cleanly to placeholder
		expect(
			screen
				.getByTestId("onboarding-video-explore-vocab-srs")
				.getAttribute("href"),
		).toBe("/practice/vocabulary");

		// Clicking "Xem video" marks watched automatically and persists to localStorage
		fireEvent.click(watchLink);
		expect(screen.getByTestId("onboarding-checklist-status").textContent).toBe(
			"1/2 đã xem",
		);
		expect(readOnboardingChecklistState("student-1").watchedIds).toEqual([
			"schedule-zoom",
		]);

		// Manual checkbox toggle on 2nd video updates progress to 2/2
		const secondCheckbox = screen.getByTestId(
			"onboarding-video-checkbox-assignments-practice",
		);
		fireEvent.click(secondCheckbox);
		expect(screen.getByTestId("onboarding-checklist-status").textContent).toBe(
			"2/2 đã xem",
		);

		// Uncheck 1st video manually updates progress back to 1/2
		const firstCheckbox = screen.getByTestId(
			"onboarding-video-checkbox-schedule-zoom",
		);
		fireEvent.click(firstCheckbox);
		expect(screen.getByTestId("onboarding-checklist-status").textContent).toBe(
			"1/2 đã xem",
		);
		expect(readOnboardingChecklistState("student-1").watchedIds).toEqual([
			"assignments-practice",
		]);
	});

	it("supports collapsing/expanding and dismissing/restoring with localStorage persistence", () => {
		const videos = resolveOnboardingVideos({});
		render(<OnboardingChecklistCard userId="student-2" videos={videos} />);

		const toggleBtn = screen.getByTestId(
			"onboarding-checklist-toggle-collapse",
		);
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
		expect(
			screen.getByTestId("onboarding-video-item-schedule-zoom"),
		).toBeTruthy();

		// Collapse
		fireEvent.click(toggleBtn);
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
		expect(
			screen.queryByTestId("onboarding-video-item-schedule-zoom"),
		).toBeNull();
		expect(readOnboardingChecklistState("student-2").collapsed).toBe(true);

		// Expand
		fireEvent.click(toggleBtn);
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
		expect(
			screen.getByTestId("onboarding-video-item-schedule-zoom"),
		).toBeTruthy();
		expect(readOnboardingChecklistState("student-2").collapsed).toBe(false);

		// Dismiss
		fireEvent.click(screen.getByTestId("onboarding-checklist-dismiss"));
		expect(screen.queryByTestId("onboarding-checklist-card")).toBeNull();
		const restoreBtn = screen.getByRole("button", {
			name: "Xem lại hướng dẫn nhanh",
		});
		expect(restoreBtn).toBeTruthy();
		expect(readOnboardingChecklistState("student-2").dismissed).toBe(true);

		// Restore
		fireEvent.click(restoreBtn);
		expect(screen.getByTestId("onboarding-checklist-card")).toBeTruthy();
		expect(readOnboardingChecklistState("student-2").dismissed).toBe(false);
	});

	it("re-hydrates isolated state when userId switches", () => {
		const videos = resolveOnboardingVideos({
			VITE_ONBOARDING_VIDEO_1_URL: "https://youtu.be/v1",
		});
		window.localStorage.setItem(
			onboardingChecklistStorageKey("user-alpha"),
			JSON.stringify({
				watchedIds: ["schedule-zoom"],
				collapsed: false,
				dismissed: false,
			}),
		);

		const { rerender } = render(
			<OnboardingChecklistCard userId="user-alpha" videos={videos} />,
		);
		expect(screen.getByTestId("onboarding-checklist-status").textContent).toBe(
			"1/1 đã xem",
		);

		rerender(<OnboardingChecklistCard userId="user-beta" videos={videos} />);
		expect(screen.getByTestId("onboarding-checklist-status").textContent).toBe(
			"0/1 đã xem",
		);
	});
});
