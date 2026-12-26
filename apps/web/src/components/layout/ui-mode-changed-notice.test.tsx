// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ uiModeChanged: false }));
vi.mock("@/lib/data-store", () => ({ useData: () => store }));

import { UiModeChangedNotice } from "./ui-mode-changed-notice";

afterEach(cleanup);

it("asks for a reload only after the server changed the mode mid-session", () => {
	const view = render(<UiModeChangedNotice />);
	expect(screen.queryByRole("status")).toBeNull();

	store.uiModeChanged = true;
	view.rerender(<UiModeChangedNotice />);
	expect(
		screen.getByRole("button", { name: "Tải lại để đổi giao diện" }),
	).toBeTruthy();
});
