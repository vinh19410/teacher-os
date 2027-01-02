// @vitest-environment jsdom

import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Modal } from "./modal";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("Modal", () => {
	it("không render khi open={false}", () => {
		render(
			<Modal open={false} onClose={() => {}} title="Test Modal">
				<p>Nội dung</p>
			</Modal>,
		);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("render dialog và thân modal có layout [&>form]:flex [&>form]:flex-col [&>form]:gap-4", () => {
		render(
			<Modal open onClose={() => {}} title="Test Modal">
				<form data-testid="form-child">
					<input placeholder="Test input" />
				</form>
			</Modal>,
		);

		const dialog = screen.getByRole("dialog", { name: "Test Modal" });
		expect(dialog).not.toBeNull();
		const form = screen.getByTestId("form-child");
		const body = form.parentElement;
		expect(body).not.toBeNull();

		const classList = Array.from(body?.classList ?? []);
		expect(classList).toContain("flex");
		expect(classList).toContain("flex-col");
		expect(classList).toContain("gap-4");
		expect(classList).toContain("p-6");
		expect(classList).toContain("[&>form]:flex");
		expect(classList).toContain("[&>form]:flex-col");
		expect(classList).toContain("[&>form]:gap-4");
	});

	it("render footer khi được truyền", () => {
		render(
			<Modal
				open
				onClose={() => {}}
				title="Modal with footer"
				footer={<button type="button">Lưu</button>}
			>
				<div>Nội dung</div>
			</Modal>,
		);
		expect(screen.getByRole("button", { name: "Lưu" })).not.toBeNull();
	});

	it("khi hai Modal cùng mở, Escape chỉ đóng modal trên cùng", () => {
		const onCloseParent = vi.fn();
		const onCloseChild = vi.fn();
		const { rerender } = render(
			<>
				<Modal open onClose={onCloseParent} title="Modal cha">
					<p>Cha</p>
				</Modal>
				<Modal open onClose={onCloseChild} title="Modal con">
					<p>Con</p>
				</Modal>
			</>,
		);

		fireEvent.keyDown(document, { key: "Escape" });
		expect(onCloseChild).toHaveBeenCalledTimes(1);
		expect(onCloseParent).not.toHaveBeenCalled();

		// Khi modal con vẫn mở với close guard no-op (đang saving), Escape không đóng modal cha.
		const onCloseLocked = vi.fn();
		rerender(
			<>
				<Modal open onClose={onCloseParent} title="Modal cha">
					<p>Cha</p>
				</Modal>
				<Modal open onClose={onCloseLocked} title="Modal con">
					<p>Đang lưu</p>
				</Modal>
			</>,
		);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(onCloseLocked).toHaveBeenCalledTimes(1);
		expect(onCloseParent).not.toHaveBeenCalled();
	});

	it("hỗ trợ size='xl', description và scrollableBody mà không làm gãy layout", () => {
		render(
			<Modal
				open
				onClose={() => {}}
				title="Giao bài tập"
				description="Chọn một đề sẵn sàng và đặt hạn nộp."
				size="xl"
				scrollableBody
				footer={<button type="button">Huỷ</button>}
			>
				<div data-testid="scroll-content">Nội dung dài</div>
			</Modal>,
		);

		const dialog = screen.getByRole("dialog", { name: "Giao bài tập" });
		expect(dialog.className).toContain("max-w-4xl");
		expect(dialog.className).toContain("overflow-hidden");
		expect(
			screen.getByText("Chọn một đề sẵn sàng và đặt hạn nộp."),
		).not.toBeNull();
		const body = screen.getByTestId("scroll-content").parentElement;
		expect(body?.className).toContain("overflow-y-auto");
		expect(body?.className).toContain("flex-1");
	});

	it("hỗ trợ size='lg' với max-w-2xl", () => {
		render(
			<Modal open onClose={() => {}} title="Modal rộng vừa" size="lg">
				<div>Nội dung</div>
			</Modal>,
		);
		const dialog = screen.getByRole("dialog", { name: "Modal rộng vừa" });
		expect(dialog.className).toContain("max-w-2xl");
	});

	it("Escape không đóng Modal khi có popup con đang mở bên trong hoặc qua portal, nhưng đóng sau khi popup con đã đóng", () => {
		const onClose = vi.fn();
		const { rerender } = render(
			<Modal open onClose={onClose} title="Modal có DatePicker">
				<button type="button" aria-haspopup="dialog" aria-expanded="true">
					Chọn ngày
				</button>
			</Modal>,
		);

		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).not.toHaveBeenCalled();

		// Đóng trigger bên trong nhưng còn portal dialog đang mở
		rerender(
			<>
				<Modal open onClose={onClose} title="Modal có DatePicker">
					<button type="button" aria-haspopup="dialog" aria-expanded="false">
						Chọn ngày
					</button>
				</Modal>
				<div data-base-ui-portal="">
					<div role="dialog" data-open="">
						Lịch tháng
					</div>
				</div>
			</>,
		);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).not.toHaveBeenCalled();

		// Sau khi popup con đóng hoàn toàn -> Escape đóng Modal bình thường
		rerender(
			<Modal open onClose={onClose} title="Modal có DatePicker">
				<button type="button" aria-haspopup="dialog" aria-expanded="false">
					Chọn ngày
				</button>
			</Modal>,
		);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("click backdrop không đóng Modal khi bắt đầu kéo từ bên trong hoặc khi có popup portal đang mở lúc pointerdown", () => {
		const onClose = vi.fn();
		const { rerender } = render(
			<>
				<Modal open onClose={onClose} title="Modal có DatePicker">
					<input aria-label="Ngày" />
				</Modal>
				<div data-base-ui-portal="">
					<div role="dialog" data-open="">
						Lịch tháng
					</div>
				</div>
			</>,
		);

		const modalDialog = screen.getByRole("dialog", {
			name: "Modal có DatePicker",
		});
		const overlay = modalDialog.parentElement as HTMLElement;

		// 1. Kéo chuột từ bên trong dialog rồi thả trên overlay -> không đóng
		fireEvent.pointerDown(screen.getByLabelText("Ngày"));
		fireEvent.click(overlay);
		expect(onClose).not.toHaveBeenCalled();

		// 2. Click backdrop khi portal đang mở tại pointerdown (portal đóng trước click) -> không đóng Modal
		fireEvent.pointerDown(overlay);
		rerender(
			<Modal open onClose={onClose} title="Modal có DatePicker">
				<input aria-label="Ngày" />
			</Modal>,
		);
		fireEvent.click(overlay);
		expect(onClose).not.toHaveBeenCalled();

		// 3. Click backdrop khi không còn portal -> đóng Modal
		fireEvent.pointerDown(overlay);
		fireEvent.click(overlay);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("gỡ modal con khỏi openModalStack đồng bộ ngay khi đóng bất đồng bộ ngoài act() để Escape đóng được modal cha", async () => {
		const onCloseParent = vi.fn();
		const closeRef: { current: (() => void) | undefined } = {
			current: undefined,
		};
		const resetClose = () => {
			closeRef.current = undefined;
		};

		function Harness() {
			const [childOpen, setChildOpen] = useState(false);
			const [saving, setSaving] = useState(false);

			return (
				<>
					<Modal open onClose={onCloseParent} title="Modal cha">
						<button type="button" onClick={() => setChildOpen(true)}>
							Mở modal con
						</button>
					</Modal>
					<Modal
						open={childOpen}
						onClose={saving ? () => {} : () => setChildOpen(false)}
						title="Modal con"
					>
						<button
							type="button"
							onClick={() => {
								setSaving(true);
								void new Promise<void>((resolve) => {
									closeRef.current = resolve;
								}).then(() => {
									setSaving(false);
									setChildOpen(false);
								});
							}}
						>
							Lưu và đóng
						</button>
					</Modal>
				</>
			);
		}

		render(<Harness />);

		for (let cycle = 0; cycle < 10; cycle += 1) {
			onCloseParent.mockClear();
			resetClose();
			fireEvent.click(screen.getByRole("button", { name: "Mở modal con" }));
			expect(screen.getByRole("dialog", { name: "Modal con" })).not.toBeNull();

			fireEvent.click(screen.getByRole("button", { name: "Lưu và đóng" }));
			fireEvent.keyDown(document, { key: "Escape" });
			expect(screen.getByRole("dialog", { name: "Modal con" })).not.toBeNull();
			expect(onCloseParent).toHaveBeenCalledTimes(0);

			expect(closeRef.current).toBeTypeOf("function");
			closeRef.current?.();
			let escapeFired = false;
			await waitFor(() => {
				expect(screen.queryByRole("dialog", { name: "Modal con" })).toBeNull();
				if (!escapeFired) {
					escapeFired = true;
					fireEvent.keyDown(document, { key: "Escape" });
				}
			});

			expect(onCloseParent).toHaveBeenCalledTimes(1);
		}
	});

	it("gỡ modal con khỏi openModalStack đồng bộ khi unmount trực tiếp bất đồng bộ ngoài act() để Escape đóng được modal cha", async () => {
		const onCloseParent = vi.fn();
		const closeRef: { current: (() => void) | undefined } = {
			current: undefined,
		};
		const resetClose = () => {
			closeRef.current = undefined;
		};

		function Harness() {
			const [childOpen, setChildOpen] = useState(false);

			return (
				<>
					<Modal open onClose={onCloseParent} title="Modal cha">
						<button type="button" onClick={() => setChildOpen(true)}>
							Mở modal con
						</button>
					</Modal>
					{childOpen ? (
						<Modal open onClose={() => setChildOpen(false)} title="Modal con">
							<button
								type="button"
								onClick={() => {
									void new Promise<void>((resolve) => {
										closeRef.current = resolve;
									}).then(() => {
										setChildOpen(false);
									});
								}}
							>
								Đóng và unmount
							</button>
						</Modal>
					) : null}
				</>
			);
		}

		render(<Harness />);

		for (let cycle = 0; cycle < 10; cycle += 1) {
			onCloseParent.mockClear();
			resetClose();
			fireEvent.click(screen.getByRole("button", { name: "Mở modal con" }));
			expect(screen.getByRole("dialog", { name: "Modal con" })).not.toBeNull();

			fireEvent.click(screen.getByRole("button", { name: "Đóng và unmount" }));
			expect(closeRef.current).toBeTypeOf("function");
			closeRef.current?.();
			let escapeFired = false;
			await waitFor(() => {
				expect(screen.queryByRole("dialog", { name: "Modal con" })).toBeNull();
				if (!escapeFired) {
					escapeFired = true;
					fireEvent.keyDown(document, { key: "Escape" });
				}
			});

			expect(onCloseParent).toHaveBeenCalledTimes(1);
		}
	});

	it("huỷ requestAnimationFrame chờ focus khi modal đóng trước lúc rAF chạy", () => {
		let nextFrameId = 0;
		const queuedFrames = new Map<number, FrameRequestCallback>();
		const rafSpy = vi
			.spyOn(globalThis, "requestAnimationFrame")
			.mockImplementation((cb) => {
				nextFrameId += 1;
				queuedFrames.set(nextFrameId, cb);
				return nextFrameId;
			});
		const cancelRafSpy = vi
			.spyOn(globalThis, "cancelAnimationFrame")
			.mockImplementation((id) => {
				queuedFrames.delete(id);
			});

		const { rerender } = render(
			<>
				<button type="button">Ngoài modal</button>
				<Modal open={false} onClose={() => {}} title="Modal rAF">
					<input aria-label="Ô nhập" />
				</Modal>
			</>,
		);

		const outsideBtn = screen.getByRole("button", { name: "Ngoài modal" });
		outsideBtn.focus();
		expect(document.activeElement).toBe(outsideBtn);

		rerender(
			<>
				<button type="button">Ngoài modal</button>
				<Modal open onClose={() => {}} title="Modal rAF">
					<input aria-label="Ô nhập" />
				</Modal>
			</>,
		);

		expect(rafSpy).toHaveBeenCalledTimes(1);
		const scheduledId = rafSpy.mock.results[0]?.value as number;
		expect(queuedFrames.has(scheduledId)).toBe(true);

		rerender(
			<>
				<button type="button">Ngoài modal</button>
				<Modal open={false} onClose={() => {}} title="Modal rAF">
					<input aria-label="Ô nhập" />
				</Modal>
			</>,
		);

		expect(cancelRafSpy).toHaveBeenCalledWith(scheduledId);
		expect(queuedFrames.size).toBe(0);
		expect(document.activeElement).toBe(outsideBtn);
	});

	it("không cướp focus về nút đóng khi rAF chạy sau lúc người dùng đã focus vào bên trong modal", () => {
		let nextFrameId = 0;
		const queuedFrames = new Map<number, FrameRequestCallback>();
		vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => {
			nextFrameId += 1;
			queuedFrames.set(nextFrameId, cb);
			return nextFrameId;
		});
		vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation((id) => {
			queuedFrames.delete(id);
		});

		render(
			<Modal open onClose={() => {}} title="Modal focus guard">
				<input aria-label="Ô nhập bên trong" />
			</Modal>,
		);

		const input = screen.getByLabelText("Ô nhập bên trong");
		input.focus();
		expect(document.activeElement).toBe(input);

		for (const cb of queuedFrames.values()) {
			cb(0);
		}
		expect(document.activeElement).toBe(input);
	});

	it("mở rộng vùng chạm nút đóng lên 32×32px mà giữ nguyên cỡ icon 16px (#1454)", () => {
		render(
			<Modal open onClose={() => {}} title="Modal vùng chạm">
				<p>Nội dung</p>
			</Modal>,
		);
		const closeBtn = screen.getByRole("button", { name: "Đóng" });
		expect(closeBtn.className).toContain("size-8");
		expect(closeBtn.className).toContain("inline-flex");
		expect(closeBtn.className).toContain("items-center");
		expect(closeBtn.className).toContain("justify-center");
		expect(closeBtn.className).toContain("top-3");
		expect(closeBtn.className).toContain("right-3");
		expect(closeBtn.className).toContain("[&_svg]:size-4");
	});
});
