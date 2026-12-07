// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { CommunicationScoreInput } from "./communication-score-input";

afterEach(() => {
	cleanup();
});

describe("CommunicationScoreInput", () => {
	test("trạng thái chưa chấm hiển thị placeholder và nhắc Rubric", () => {
		render(
			<CommunicationScoreInput
				id="grade-fluency"
				skill="speaking"
				criterionKey="fluency"
				criterionLabel="Fluency"
				value={null}
				onChange={() => {}}
			/>,
		);
		expect(screen.getByLabelText("Nhập điểm Fluency (0–100)")).toBeTruthy();
		expect(
			screen.getByRole("group", {
				name: "Chọn nhanh mốc điểm Rubric cho Fluency",
			}),
		).toBeTruthy();
		const slider = document.getElementById("grade-fluency") as HTMLInputElement;
		expect(slider.min).toBe("0");
		expect(slider.max).toBe("100");
		expect(slider.step).toBe("5");
		expect(slider.getAttribute("aria-valuetext")).toBe("Chưa chấm");
		expect(slider.getAttribute("data-unset")).toBe("true");
		expect(
			screen.getByText(/Chọn hoặc nhập điểm 0–100 để xem mô tả Rubric/),
		).toBeTruthy();
	});

	test("bấm nút chọn nhanh mốc Rubric và nhập số nguyên lẻ cập nhật đúng mô tả Rubric", () => {
		const onChange = vi.fn();
		const { rerender } = render(
			<CommunicationScoreInput
				id="grade-fluency"
				skill="speaking"
				criterionKey="fluency"
				value={null}
				onChange={onChange}
			/>,
		);

		fireEvent.click(screen.getByTestId("grade-fluency-preset-80"));
		expect(onChange).toHaveBeenCalledWith(80);

		rerender(
			<CommunicationScoreInput
				id="grade-fluency"
				skill="speaking"
				criterionKey="fluency"
				value={80}
				onChange={onChange}
			/>,
		);
		expect(
			screen
				.getByTestId("grade-fluency-preset-80")
				.getAttribute("aria-pressed"),
		).toBe("true");
		expect(
			screen.getByTestId("grade-fluency-rubric-desc").textContent,
		).toContain("80 (Band 4):");

		const numInput = screen.getByLabelText("Nhập điểm (0–100)");
		fireEvent.change(numInput, { target: { value: "83" } });
		expect(onChange).toHaveBeenCalledWith(83);

		rerender(
			<CommunicationScoreInput
				id="grade-fluency"
				skill="speaking"
				criterionKey="fluency"
				value={83}
				onChange={onChange}
			/>,
		);
		const slider = document.getElementById("grade-fluency") as HTMLInputElement;
		expect(slider.step).toBe("1");
		expect(slider.getAttribute("aria-valuetext")).toBe("83/100");
	});
});
