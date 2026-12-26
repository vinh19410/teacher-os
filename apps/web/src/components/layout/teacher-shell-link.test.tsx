// @vitest-environment jsdom

import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { validateClassesSearch } from "@/routes/_auth/classes/index";
import { TeacherShellLink } from "./sidebar";

window.scrollTo = vi.fn();
afterEach(cleanup);

describe("TeacherShellLink với router thật", () => {
	it("navigates to a nav href that carries a query and marks only the matching link current", async () => {
		const rootRoute = createRootRoute({
			component: () => (
				<>
					<TeacherShellLink href="/classes">Lớp học</TeacherShellLink>
					<TeacherShellLink href="/classes?action=create">
						Lập lớp mới
					</TeacherShellLink>
					<Outlet />
				</>
			),
		});
		const router = createRouter({
			routeTree: rootRoute.addChildren([
				createRoute({
					getParentRoute: () => rootRoute,
					path: "/classes",
					validateSearch: validateClassesSearch,
				}),
			]),
			basepath: "/teacher",
			history: createMemoryHistory({ initialEntries: ["/teacher/classes"] }),
		});
		render(<RouterProvider router={router as never} />);

		const create = await screen.findByRole("link", { name: "Lập lớp mới" });
		expect(create.getAttribute("href")).toBe("/teacher/classes?action=create");
		expect(create.getAttribute("aria-current")).toBeNull();
		expect(
			screen
				.getByRole("link", { name: "Lớp học" })
				.getAttribute("aria-current"),
		).toBe("page");

		fireEvent.click(create);
		await waitFor(() =>
			expect(router.state.location.search).toEqual({ action: "create" }),
		);
		expect(router.state.location.pathname).toBe("/classes");
	});
});
