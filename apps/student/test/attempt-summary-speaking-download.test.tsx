// @vitest-environment jsdom

import type { QuizAttemptSummary } from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
	Link: (props: {
		to: string;
		params?: Record<string, string>;
		className?: string;
		children: React.ReactNode;
	}) => (
		<a
			href={props.to.replaceAll("$attemptId", props.params?.attemptId ?? "")}
			className={props.className}
		>
			{props.children}
		</a>
	),
	createFileRoute: () => () => ({}),
	Outlet: () => null,
	redirect: () => undefined,
	useChildMatches: () => [],
	useRouterState: ({
		select,
	}: {
		select?: (s: { location: { pathname: string } }) => unknown;
	}) =>
		select
			? select({ location: { pathname: "/" } })
			: { location: { pathname: "/" } },
}));

import {
	clearActiveStudentOrgId,
	setActiveStudentOrgId,
} from "@/lib/student-org-storage";
import { AttemptSummaryBody } from "@/routes/_auth/learn/quizzes/attempt/$attemptId";

const multiSummary: QuizAttemptSummary = {
	id: "att-dl-1",
	assignmentId: "asg-1",
	title: "Speaking Multi",
	status: "submitted",
	correctCount: 0,
	wrongCount: 0,
	skippedCount: 0,
	totalCount: 0,
	startedAt: "2026-09-30T10:00:00.000Z",
	submittedAt: "2026-09-30T10:22:32.000Z",
	items: [],
	essay: null,
	skill: "speaking",
	media: {
		name: "part1.mp3",
		type: "audio/mpeg",
		size: 500 * 1024,
		uploadedAt: "2026-09-30T10:20:00.000Z",
	},
	mediaItems: [
		{
			id: "qam-dl-1",
			position: 0,
			name: "part1.mp3",
			type: "audio/mpeg",
			size: 500 * 1024,
			uploadedAt: "2026-09-30T10:20:00.000Z",
		},
		{
			id: "qam-dl-2",
			position: 1,
			name: "part2.mp4",
			type: "video/mp4",
			size: 1_500_000,
			uploadedAt: "2026-09-30T10:21:00.000Z",
		},
	],
};

describe("AttemptSummaryBody — Speaking per-file download with x-student-org-id", () => {
	beforeEach(() => {
		clearActiveStudentOrgId();
		setActiveStudentOrgId("org_speaking_42");
	});

	afterEach(() => {
		cleanup();
		clearActiveStudentOrgId();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("clicking 'Tải về' fetches /api/student/attempts/:id/media/:mediaId with x-student-org-id and revokes blob URL", async () => {
		const createSpy = vi
			.spyOn(URL, "createObjectURL")
			.mockReturnValue("blob:http://localhost/download-media-2");
		const revokeSpy = vi
			.spyOn(URL, "revokeObjectURL")
			.mockImplementation(() => {});
		const clickSpy = vi
			.spyOn(HTMLAnchorElement.prototype, "click")
			.mockImplementation(() => {});

		let seenUrl = "";
		let seenHeaders: HeadersInit | undefined;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string | URL, init?: RequestInit) => {
				seenUrl = String(url);
				seenHeaders = init?.headers;
				return new Response(new Uint8Array([1, 2, 3]), {
					status: 200,
					headers: { "Content-Type": "video/mp4" },
				});
			}),
		);

		const { container } = render(
			<AttemptSummaryBody summary={multiSummary} attemptId={multiSummary.id} />,
		);

		const mediaRow = container.querySelector(
			'[data-testid="attempt-speaking-media-item"] > div',
		);
		expect(mediaRow?.className).toContain("flex-wrap");
		expect(mediaRow?.className).toContain("sm:flex-nowrap");
		const attachmentContent = container.querySelector(
			'[data-testid="attempt-speaking-media-item"] [data-slot="attachment-content"]',
		);
		expect(attachmentContent?.className).toContain("min-w-[140px]");
		expect(attachmentContent?.className).toContain("basis-36");

		const downloadBtns = screen.getAllByTestId("attempt-speaking-download-btn");
		expect(downloadBtns).toHaveLength(2);
		fireEvent.click(downloadBtns[1] as HTMLButtonElement);

		await waitFor(() => {
			expect(clickSpy).toHaveBeenCalledTimes(1);
		});
		expect(seenUrl).toContain("/api/student/attempts/att-dl-1/media/qam-dl-2");
		expect((seenHeaders as Record<string, string>)["x-student-org-id"]).toBe(
			"org_speaking_42",
		);
		expect(createSpy).toHaveBeenCalledTimes(1);

		await waitFor(() => {
			expect(revokeSpy).toHaveBeenCalledWith(
				"blob:http://localhost/download-media-2",
			);
		});
	});
});
