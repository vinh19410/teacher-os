// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ZOOM_ERROR_CODES } from "@teacher-os/api/contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/kernel-load-state";
import { kernelQueryKey } from "@/lib/repos/kernel";

const zoomRepo = vi.hoisted(() => ({
	forceCreateManualZoom: vi.fn(),
}));
vi.mock("@/lib/repos/zoom-meeting", () => zoomRepo);

const clipboardMod = vi.hoisted(() => ({
	copyTextToClipboard: vi.fn(),
}));
vi.mock("@/lib/clipboard", () => clipboardMod);

const reauthMock = vi.fn();
vi.mock("@/lib/reauth", () => ({
	reauth: () => reauthMock(),
}));

import { QuickManualZoomModal } from "./quick-manual-zoom-modal";

beforeEach(() => {
	zoomRepo.forceCreateManualZoom.mockReset();
	clipboardMod.copyTextToClipboard.mockReset();
	reauthMock.mockReset();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("QuickManualZoomModal", () => {
	it("renders idle state with impact warning, empty topic input (maxLength 120) and VN time placeholder", () => {
		render(<QuickManualZoomModal open={true} onClose={vi.fn()} />);

		expect(
			screen.getByRole("dialog", { name: "Tạo phòng Zoom nhanh" }),
		).toBeTruthy();
		expect(
			screen.getByText(/kết thúc ngay toàn bộ phòng Zoom đang diễn ra/i),
		).toBeTruthy();

		const input = screen.getByTestId(
			"quick-zoom-topic-input",
		) as HTMLInputElement;
		expect(input.value).toBe("");
		expect(input.maxLength).toBe(120);
		expect(input.placeholder).toMatch(
			/^Phòng học Zoom thủ công — \d{2}\/\d{2} \d{2}:\d{2}$/,
		);
	});

	it("tells an owner that only the center's rooms end, and how many others stay", async () => {
		zoomRepo.forceCreateManualZoom.mockResolvedValue({
			joinUrl: "https://zoom.us/j/1",
			zoomMeetingId: "1",
			endedMeetingsCount: 1,
			outOfScopeLiveCount: 2,
			warning: null,
		});
		clipboardMod.copyTextToClipboard.mockResolvedValue("copied");
		const client = new QueryClient();
		client.setQueryData(kernelQueryKey, { viewer: { role: "owner" } });
		render(
			<QueryClientProvider client={client}>
				<QuickManualZoomModal open={true} onClose={vi.fn()} />
			</QueryClientProvider>,
		);
		const text = screen.getByRole("dialog").textContent ?? "";
		expect(text).toContain("mọi buổi học trong trung tâm");
		expect(text).not.toMatch(/toàn bộ phòng Zoom/i);

		fireEvent.click(screen.getByTestId("quick-zoom-submit-btn"));
		expect(
			(await screen.findByTestId("quick-zoom-out-of-scope-hint")).textContent,
		).toBe(
			"Còn 2 phòng Zoom khác đang chạy ngoài phạm vi của bạn nên không bị đóng.",
		);
	});

	it("submits empty payload, locks controls and blocks Escape/overlay/X/Cancel while loading", async () => {
		let resolveRequest: ((value: unknown) => void) | undefined;
		zoomRepo.forceCreateManualZoom.mockImplementation(
			() =>
				new Promise((resolve) => {
					resolveRequest = resolve;
				}),
		);
		clipboardMod.copyTextToClipboard.mockResolvedValue("copied");

		const onClose = vi.fn();
		render(<QuickManualZoomModal open={true} onClose={onClose} />);

		fireEvent.click(screen.getByTestId("quick-zoom-submit-btn"));

		await waitFor(() =>
			expect(zoomRepo.forceCreateManualZoom).toHaveBeenCalledWith({}),
		);
		const submitBtn = screen.getByTestId(
			"quick-zoom-submit-btn",
		) as HTMLButtonElement;
		expect(submitBtn.disabled).toBe(true);
		expect(submitBtn.getAttribute("aria-busy")).toBe("true");
		expect(submitBtn.textContent).toContain(
			"Đang đóng phòng cũ & tạo Zoom mới…",
		);
		expect(
			(screen.getByTestId("quick-zoom-topic-input") as HTMLInputElement)
				.disabled,
		).toBe(true);
		expect(
			(screen.getByTestId("quick-zoom-cancel-btn") as HTMLButtonElement)
				.disabled,
		).toBe(true);

		fireEvent.keyDown(document, { key: "Escape" });
		fireEvent.click(screen.getByLabelText("Đóng"));
		const overlay = screen.getByRole("dialog").parentElement as HTMLElement;
		fireEvent.pointerDown(overlay);
		fireEvent.click(overlay);
		fireEvent.click(screen.getByTestId("quick-zoom-cancel-btn"));
		expect(onClose).not.toHaveBeenCalled();

		resolveRequest?.({
			joinUrl: "https://zoom.us/j/98765432101",
			zoomMeetingId: "98765432101",
			topic: "Phòng học Zoom thủ công — 22/12 20:40",
			endedMeetingsCount: 0,
			warning: null,
		});

		await screen.findByTestId("quick-zoom-result-summary");
	});

	it("trims topic before submitting", async () => {
		zoomRepo.forceCreateManualZoom.mockResolvedValue({
			joinUrl: "https://zoom.us/j/111222333",
			zoomMeetingId: "111222333",
			topic: "IELTS 6.5 — Buổi 12",
			endedMeetingsCount: 1,
			warning: null,
		});
		clipboardMod.copyTextToClipboard.mockResolvedValue("copied");

		render(<QuickManualZoomModal open={true} onClose={vi.fn()} />);
		fireEvent.change(screen.getByTestId("quick-zoom-topic-input"), {
			target: { value: "  IELTS 6.5 — Buổi 12  " },
		});
		fireEvent.click(screen.getByTestId("quick-zoom-submit-btn"));

		await waitFor(() =>
			expect(zoomRepo.forceCreateManualZoom).toHaveBeenCalledWith({
				topic: "IELTS 6.5 — Buổi 12",
			}),
		);
	});

	it("shows endedMeetingsCount, safe open link, and 2s copy feedback on success", async () => {
		zoomRepo.forceCreateManualZoom.mockResolvedValue({
			joinUrl: "https://zoom.us/j/98765432101",
			zoomMeetingId: "98765432101",
			topic: "IELTS 6.5 — Buổi 12",
			endedMeetingsCount: 2,
			warning: null,
		});
		clipboardMod.copyTextToClipboard.mockResolvedValue("copied");

		render(<QuickManualZoomModal open={true} onClose={vi.fn()} />);
		fireEvent.click(screen.getByTestId("quick-zoom-submit-btn"));

		const summary = await screen.findByTestId("quick-zoom-result-summary");
		expect(summary.getAttribute("role")).toBe("status");
		expect(summary.textContent).toContain(
			"Đã đóng 2 phòng đang chạy · Đã sao chép link",
		);
		expect(summary.textContent).toContain(
			"IELTS 6.5 — Buổi 12 · ID phòng: 98765432101",
		);

		const openLink = screen.getByTestId("quick-zoom-open-link");
		expect(openLink.getAttribute("href")).toBe("https://zoom.us/j/98765432101");
		expect(openLink.getAttribute("target")).toBe("_blank");
		expect(openLink.getAttribute("rel")).toBe("noopener noreferrer");
		expect(openLink.className).toContain("bg-primary");

		const copyBtn = screen.getByTestId("quick-zoom-copy-btn");
		expect(copyBtn.textContent).toContain("Sao chép lại");
		expect(copyBtn.className).toContain("bg-secondary");

		vi.useFakeTimers();
		await act(async () => {
			fireEvent.click(copyBtn);
		});
		expect(screen.getByTestId("quick-zoom-copy-btn").textContent).toContain(
			"Đã sao chép",
		);

		await act(async () => {
			vi.advanceTimersByTime(2000);
		});
		expect(screen.getByTestId("quick-zoom-copy-btn").textContent).toContain(
			"Sao chép lại",
		);
	});

	it("handles clipboard blocked without red error, focuses primary copy button, and recovers after manual copy", async () => {
		zoomRepo.forceCreateManualZoom.mockResolvedValue({
			joinUrl: "https://zoom.us/j/555666777",
			zoomMeetingId: "555666777",
			topic: null,
			endedMeetingsCount: 0,
			warning: null,
		});
		clipboardMod.copyTextToClipboard
			.mockResolvedValueOnce("blocked")
			.mockResolvedValueOnce("copied");

		render(<QuickManualZoomModal open={true} onClose={vi.fn()} />);
		fireEvent.click(screen.getByTestId("quick-zoom-submit-btn"));

		const summary = await screen.findByTestId("quick-zoom-result-summary");
		expect(summary.textContent).toContain("Đã tạo phòng mới");
		expect(summary.textContent).not.toContain("Đã sao chép link");
		expect(screen.queryByTestId("quick-zoom-error-banner")).toBeNull();

		const fallback = screen.getByTestId("quick-zoom-clipboard-fallback");
		expect(fallback.getAttribute("role")).toBe("status");
		expect(fallback.textContent).toContain("Trình duyệt chặn tự động sao chép");

		const copyBtn = screen.getByTestId("quick-zoom-copy-btn");
		expect(copyBtn.textContent).toContain("Sao chép link");
		expect(copyBtn.className).toContain("bg-primary");
		expect(screen.getByTestId("quick-zoom-open-link").className).toContain(
			"bg-secondary",
		);
		await waitFor(() => expect(document.activeElement).toBe(copyBtn));

		fireEvent.click(copyBtn);
		await waitFor(() =>
			expect(screen.queryByTestId("quick-zoom-clipboard-fallback")).toBeNull(),
		);
		expect(
			screen.getByTestId("quick-zoom-result-summary").textContent,
		).toContain("Đã tạo phòng mới · Đã sao chép link");
		expect(screen.getByTestId("quick-zoom-open-link").className).toContain(
			"bg-primary",
		);
	});

	it("handles clipboard unsupported by selecting join URL and focusing copy button", async () => {
		const selectSpy = vi.spyOn(HTMLInputElement.prototype, "select");
		zoomRepo.forceCreateManualZoom.mockResolvedValue({
			joinUrl: "https://zoom.us/j/222333444",
			zoomMeetingId: "222333444",
			endedMeetingsCount: 1,
			warning: null,
		});
		clipboardMod.copyTextToClipboard.mockResolvedValue("unsupported");

		render(<QuickManualZoomModal open={true} onClose={vi.fn()} />);
		fireEvent.click(screen.getByTestId("quick-zoom-submit-btn"));

		const fallback = await screen.findByTestId("quick-zoom-clipboard-fallback");
		expect(fallback.textContent).toContain(
			"Trình duyệt không hỗ trợ sao chép tự động",
		);

		const urlInput = screen.getByTestId(
			"quick-zoom-join-url",
		) as HTMLInputElement;
		await waitFor(() =>
			expect(document.activeElement).toBe(
				screen.getByTestId("quick-zoom-copy-btn"),
			),
		);
		expect(selectSpy.mock.instances).toContain(urlInput);
	});

	it("shows server warning banner below link buttons while keeping copy/open usable", async () => {
		zoomRepo.forceCreateManualZoom.mockResolvedValue({
			joinUrl: "https://zoom.us/j/999000111",
			zoomMeetingId: "999000111",
			endedMeetingsCount: 0,
			warning: "Thiếu scope 4711 để liệt kê toàn bộ phòng cũ.",
		});
		clipboardMod.copyTextToClipboard.mockResolvedValue("copied");

		render(<QuickManualZoomModal open={true} onClose={vi.fn()} />);
		fireEvent.click(screen.getByTestId("quick-zoom-submit-btn"));

		const warningBanner = await screen.findByTestId(
			"quick-zoom-warning-banner",
		);
		expect(warningBanner.getAttribute("role")).toBe("status");
		expect(warningBanner.textContent).toContain("Lưu ý từ Zoom:");
		expect(warningBanner.textContent).toContain("Thiếu scope 4711");

		const openLink = screen.getByTestId("quick-zoom-open-link");
		expect(
			Boolean(
				openLink.compareDocumentPosition(warningBanner) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			),
		).toBe(true);
	});

	it("omits quick-zoom-open-link when joinUrl is not https://", async () => {
		zoomRepo.forceCreateManualZoom.mockResolvedValue({
			joinUrl: "javascript:alert(1)",
			zoomMeetingId: "123",
			endedMeetingsCount: 0,
			warning: null,
		});
		clipboardMod.copyTextToClipboard.mockResolvedValue("copied");

		render(<QuickManualZoomModal open={true} onClose={vi.fn()} />);
		fireEvent.click(screen.getByTestId("quick-zoom-submit-btn"));

		await screen.findByTestId("quick-zoom-result-summary");
		expect(screen.queryByTestId("quick-zoom-open-link")).toBeNull();
		expect(screen.getByText(/không đúng định dạng https:\/\//i)).toBeTruthy();
	});

	it("resets back to idle and focuses topic input when clicking Tạo phòng mới khác", async () => {
		zoomRepo.forceCreateManualZoom.mockResolvedValue({
			joinUrl: "https://zoom.us/j/101010101",
			zoomMeetingId: "101010101",
			endedMeetingsCount: 0,
			warning: null,
		});
		clipboardMod.copyTextToClipboard.mockResolvedValue("copied");

		render(<QuickManualZoomModal open={true} onClose={vi.fn()} />);
		fireEvent.click(screen.getByTestId("quick-zoom-submit-btn"));
		await screen.findByTestId("quick-zoom-result-summary");

		fireEvent.click(screen.getByTestId("quick-zoom-create-another-btn"));
		const topicInput = (await screen.findByTestId(
			"quick-zoom-topic-input",
		)) as HTMLInputElement;
		expect(topicInput.value).toBe("");
		expect(screen.queryByTestId("quick-zoom-result-summary")).toBeNull();
		await waitFor(() => expect(document.activeElement).toBe(topicInput));
	});

	it("maps API errors, triggers reauth on 401, and preserves typed topic", async () => {
		render(<QuickManualZoomModal open={true} onClose={vi.fn()} />);
		fireEvent.change(screen.getByTestId("quick-zoom-topic-input"), {
			target: { value: "Lớp speaking tối" },
		});

		zoomRepo.forceCreateManualZoom.mockRejectedValueOnce(
			new HttpError(503, "not configured", {
				code: ZOOM_ERROR_CODES.NOT_CONFIGURED,
			}),
		);
		fireEvent.click(screen.getByTestId("quick-zoom-submit-btn"));
		let banner = await screen.findByTestId("quick-zoom-error-banner");
		expect(banner.getAttribute("role")).toBe("alert");
		expect(banner.textContent).toContain("Chưa cấu hình Zoom");
		expect(
			(screen.getByTestId("quick-zoom-topic-input") as HTMLInputElement).value,
		).toBe("Lớp speaking tối");

		zoomRepo.forceCreateManualZoom.mockRejectedValueOnce(
			new HttpError(429, "Chạm giới hạn 100 phòng/ngày", {
				code: ZOOM_ERROR_CODES.RATE_LIMITED,
			}),
		);
		fireEvent.click(screen.getByTestId("quick-zoom-submit-btn"));
		banner = await screen.findByTestId("quick-zoom-error-banner");
		expect(banner.textContent).toContain("Chạm giới hạn 100 phòng/ngày");

		zoomRepo.forceCreateManualZoom.mockRejectedValueOnce(
			new HttpError(401, "unauthorized"),
		);
		fireEvent.click(screen.getByTestId("quick-zoom-submit-btn"));
		banner = await screen.findByTestId("quick-zoom-error-banner");
		expect(reauthMock).toHaveBeenCalledTimes(1);
		expect(banner.textContent).toContain("Phiên đăng nhập đã hết hạn");

		zoomRepo.forceCreateManualZoom.mockRejectedValueOnce(
			new TypeError("Failed to fetch"),
		);
		fireEvent.click(screen.getByTestId("quick-zoom-submit-btn"));
		banner = await screen.findByTestId("quick-zoom-error-banner");
		expect(banner.textContent).toContain("Không kết nối được máy chủ");
		expect(
			(screen.getByTestId("quick-zoom-topic-input") as HTMLInputElement).value,
		).toBe("Lớp speaking tối");
	});

	it("resets all state when closed and reopened", async () => {
		zoomRepo.forceCreateManualZoom.mockResolvedValue({
			joinUrl: "https://zoom.us/j/303030303",
			zoomMeetingId: "303030303",
			endedMeetingsCount: 1,
			warning: "cảnh báo cũ",
		});
		clipboardMod.copyTextToClipboard.mockResolvedValue("copied");

		const onClose = vi.fn();
		const { rerender } = render(
			<QuickManualZoomModal open={true} onClose={onClose} />,
		);
		fireEvent.click(screen.getByTestId("quick-zoom-submit-btn"));
		await screen.findByTestId("quick-zoom-result-summary");

		rerender(<QuickManualZoomModal open={false} onClose={onClose} />);
		rerender(<QuickManualZoomModal open={true} onClose={onClose} />);

		expect(screen.queryByTestId("quick-zoom-result-summary")).toBeNull();
		expect(screen.queryByTestId("quick-zoom-warning-banner")).toBeNull();
		expect(
			(screen.getByTestId("quick-zoom-topic-input") as HTMLInputElement).value,
		).toBe("");
	});
});
