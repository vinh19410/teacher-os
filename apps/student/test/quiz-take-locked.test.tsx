// @vitest-environment jsdom

import {
	MILESTONE_LOCKED_CODE,
	MILESTONE_LOCKED_MESSAGE,
} from "@teacher-os/api/tuition-milestone";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { QuizTakeError } from "@/components/quiz/quiz-take-view";
import { HttpError } from "@/lib/query-client";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
	...(await importOriginal<typeof import("@tanstack/react-router")>()),
	Link: ({ children, to }: { children: ReactNode; to: string }) => (
		<a href={to}>{children}</a>
	),
}));

afterEach(cleanup);

it("explains the tuition lock instead of showing a generic load error", () => {
	render(
		<QuizTakeError
			error={new HttpError(403, "Forbidden", { code: MILESTONE_LOCKED_CODE })}
		/>,
	);
	expect(screen.getByText(MILESTONE_LOCKED_MESSAGE)).toBeTruthy();
	expect(
		screen.getByRole("link", { name: "Xem học phí" }).getAttribute("href"),
	).toBe("/tuition");
	expect(screen.queryByText(MILESTONE_LOCKED_CODE)).toBeNull();
	expect(screen.queryByText("Không tải được bài tập")).toBeNull();
});
