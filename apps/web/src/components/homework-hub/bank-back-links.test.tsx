// @vitest-environment jsdom

import { cleanup, fireEvent, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
} from "@/test/kernel-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

import { CreateSuccessCard } from "@/components/assignments/create-success-card";
import { ExamImportScreen } from "@/components/exam-import/exam-import-screen";
import { Route as DetailRoute } from "@/routes/_auth/assignments/$assignmentId";
import { Route as NewRoute } from "@/routes/_auth/assignments/new";
import { Route as PacksRoute } from "@/routes/_auth/assignments/packs/index";
import { Route as PreviewRoute } from "@/routes/_auth/assignments/preview";
import { Route as TestRoute } from "@/routes/_auth/assignments/tests/$id";
import { Route as NewTestRoute } from "@/routes/_auth/assignments/tests/new";

type View = () => ReactNode;
const page = (route: unknown) => (route as { component: View }).component;
const notFoundPage = (route: unknown) =>
	(route as { notFoundComponent: View }).notFoundComponent;

beforeEach(() => {
	resetRouterState();
	startKernelServer(snapshotFixture(), (req) =>
		req.method === "GET"
			? { status: 200, body: { packs: [], jobs: [], items: [] } }
			: undefined,
	);
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("pages below the exercise bank", () => {
	it.each<[string, View]>([
		["new exercise", page(NewRoute)],
		["exercise not found", notFoundPage(DetailRoute)],
		["test not found", notFoundPage(TestRoute)],
		["new test", page(NewTestRoute)],
		["study packs", page(PacksRoute)],
		["exam import", ExamImportScreen as View],
		[
			"created exercise",
			() => (
				<CreateSuccessCard
					title="Đề mới"
					status="ready"
					band="7.0"
					source=""
					onCreateAnother={() => {}}
				/>
			),
		],
	])("link back to the bank itself from %s", async (_name, Page) => {
		renderWithKernel(<Page />);
		const links = await screen.findAllByRole("link", {
			name: /^(Bài tập|Về danh sách bài tập|Về trang Bài tập|Xem danh sách bài tập)$/,
		});
		expect(links.map((link) => link.getAttribute("href"))).toEqual(
			links.map(() => "/assignments?view=bank"),
		);
	});

	it("returns to the bank from the preview of an exercise that is gone", async () => {
		routerState.search = { id: "gone" };
		const Page = page(PreviewRoute);
		renderWithKernel(<Page />);
		fireEvent.click(
			await screen.findByRole("button", { name: "Quay lại danh sách" }),
		);
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/assignments",
			search: { view: "bank" },
		});
	});
});
