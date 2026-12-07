// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { CommunicationRubricModal } from "./communication-rubric-modal";

afterEach(() => {
	cleanup();
});

describe("CommunicationRubricModal", () => {
	test("hiển thị đủ bảng Rubric Speaking FOU&FT và đóng được", () => {
		const onClose = vi.fn();
		render(
			<CommunicationRubricModal
				open={true}
				skill="speaking"
				onClose={onClose}
			/>,
		);
		expect(
			screen.getByText("Bảng Rubric Speaking — Giao tiếp (thang 100)"),
		).toBeTruthy();
		expect(screen.getByText("Fluency")).toBeTruthy();
		expect(screen.getByText("100 (Band 5)")).toBeTruthy();
		expect(screen.getByText(/Không nói được trọn vẹn 1 câu/)).toBeTruthy();

		fireEvent.click(screen.getByTestId("close-rubric-modal"));
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	test("hiển thị đủ bảng Rubric Writing FOU&FT gồm dải 90–100", () => {
		render(
			<CommunicationRubricModal
				open={true}
				skill="writing"
				onClose={() => {}}
			/>,
		);
		expect(
			screen.getByText("Bảng Rubric Writing — Giao tiếp (thang 100)"),
		).toBeTruthy();
		expect(screen.getByText("Task Response")).toBeTruthy();
		expect(screen.getByText("90–100 (Band 5)")).toBeTruthy();
		expect(
			screen.getByText(/Không viết gì hoặc hoàn toàn không liên quan\./),
		).toBeTruthy();
	});
});
