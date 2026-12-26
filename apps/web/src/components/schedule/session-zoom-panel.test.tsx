// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ZOOM_ERROR_CODES } from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/kernel-load-state";
import { kernelQueryKey } from "@/lib/repos/kernel";

const toast = vi.hoisted(() => ({
	success: vi.fn(),
	error: vi.fn(),
	info: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

const reauthMock = vi.fn();
vi.mock("@/lib/reauth", () => ({
	reauth: () => reauthMock(),
}));

const zoomRepo = vi.hoisted(() => ({
	createSessionZoom: vi.fn(),
	forceResetSessionZoom: vi.fn(),
	syncSessionRecording: vi.fn(),
	updateSessionRecording: vi.fn(),
	sessionRecordingVideoUrl: vi.fn(
		(classId: string, dateISO: string) =>
			`http://localhost:8000/api/classes/${encodeURIComponent(classId)}/sessions/${encodeURIComponent(dateISO)}/recording/video`,
	),
}));
vi.mock("@/lib/repos/zoom-meeting", () => zoomRepo);

import { SessionZoomPanel } from "./session-zoom-panel";

beforeEach(() => {
	toast.success.mockReset();
	toast.error.mockReset();
	toast.info.mockReset();
	reauthMock.mockReset();
	zoomRepo.createSessionZoom.mockReset();
	zoomRepo.forceResetSessionZoom.mockReset();
	zoomRepo.syncSessionRecording.mockReset();
	zoomRepo.updateSessionRecording.mockReset();
	zoomRepo.sessionRecordingVideoUrl.mockClear();
});

afterEach(cleanup);

describe("SessionZoomPanel", () => {
	it("creates Zoom link when missing and refreshes", async () => {
		const onRefreshed = vi.fn().mockResolvedValue(true);
		zoomRepo.createSessionZoom.mockResolvedValue({
			joinUrl: "https://zoom.us/j/123456789",
			zoomMeetingId: "123456789",
			warning: null,
		});

		render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom=""
				status="upcoming"
				onRefreshed={onRefreshed}
			/>,
		);

		fireEvent.click(screen.getByRole("button", { name: /Tạo link Zoom/i }));

		await waitFor(() =>
			expect(zoomRepo.createSessionZoom).toHaveBeenCalledWith(
				"cls-1",
				"2026-11-20",
			),
		);
		await waitFor(() => expect(onRefreshed).toHaveBeenCalledTimes(1));
		expect(toast.success).toHaveBeenCalled();
	});

	it("shows Zoom link, recording link, and allows manual sync & manual edit", async () => {
		const onRefreshed = vi.fn().mockResolvedValue(true);
		zoomRepo.syncSessionRecording.mockResolvedValue({
			status: "ready",
			recordingUrl: "https://zoom.us/rec/share/rec-1",
			syncedAt: "2026-11-20T14:00:00Z",
			message: null,
		});

		render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="completed"
				meeting={{
					id: "m-1",
					classId: "cls-1",
					date: "2026-11-20",
					joinUrl: "https://zoom.us/j/123456789",
					zoomMeetingId: "123456789",
					recordingPassword: null,
					recordingUrl: "",
					recordingStatus: "pending",
					recordingError: null,
					recordingSyncedAt: null,
				}}
				onRefreshed={onRefreshed}
			/>,
		);

		const zoomLink = screen.getByRole("link", { name: /Mở Zoom/i });
		expect(zoomLink.getAttribute("href")).toBe("https://zoom.us/j/123456789");
		expect(screen.getByText("Đang chờ recording")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: /Đồng bộ recording/i }));
		await waitFor(() =>
			expect(zoomRepo.syncSessionRecording).toHaveBeenCalledWith(
				"cls-1",
				"2026-11-20",
			),
		);
		expect(onRefreshed).toHaveBeenCalledTimes(1);
	});

	it("shows the recording passcode with a copy button when ready", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});
		render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="completed"
				meeting={{
					id: "m-1",
					classId: "cls-1",
					date: "2026-11-20",
					joinUrl: "https://zoom.us/j/123456789",
					zoomMeetingId: "123456789",
					recordingPassword: "Ab3dEf",
					recordingUrl: "https://zoom.us/rec/share/rec-1",
					recordingStatus: "ready",
					recordingError: null,
					recordingSyncedAt: "2026-11-20T14:00:00Z",
				}}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);

		expect(screen.getByText("Ab3dEf")).toBeTruthy();
		fireEvent.click(
			screen.getByRole("button", { name: "Sao chép mật khẩu recording" }),
		);
		await waitFor(() => expect(writeText).toHaveBeenCalledWith("Ab3dEf"));
	});

	it("shows the failure badge and recordingError when recording failed", () => {
		render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="completed"
				meeting={{
					id: "m-1",
					classId: "cls-1",
					date: "2026-11-20",
					joinUrl: "https://zoom.us/j/123456789",
					zoomMeetingId: "123456789",
					recordingPassword: null,
					recordingUrl: "",
					recordingStatus: "failed",
					recordingError: "Dung lượng cloud đã đầy",
					recordingSyncedAt: null,
				}}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);

		expect(screen.getByText("Recording lỗi")).toBeTruthy();
		expect(screen.getByText("Dung lượng cloud đã đầy").className).toContain(
			"text-destructive",
		);
	});

	it("opens in-app RecordingPlayerModal for R2 videos, hides passcode, and shows VN expiry date", () => {
		render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="completed"
				meeting={{
					id: "m-1",
					classId: "cls-1",
					date: "2026-11-20",
					joinUrl: "https://zoom.us/j/123456789",
					zoomMeetingId: "123456789",
					recordingPassword: "ShouldNotShow",
					recordingUrl: "",
					recordingStatus: "ready",
					recordingSource: "r2",
					hasRecordingVideo: true,
					recordingExpiresAt: "2027-02-18T18:30:00Z",
					recordingError: null,
					recordingSyncedAt: "2026-11-20T14:00:00Z",
				}}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);

		expect(screen.getByText("Đã có recording")).toBeTruthy();
		expect(screen.getByText("Lưu đến 19/02/2027")).toBeTruthy();
		expect(screen.queryByText(/Mật khẩu recording/i)).toBeNull();
		expect(screen.queryByText("ShouldNotShow")).toBeNull();
		expect(screen.queryByRole("link", { name: /Xem recording/i })).toBeNull();
		expect(
			screen.queryByRole("button", { name: /Gán link tay|Sửa link/i }),
		).toBeNull();

		const playBtn = screen.getByRole("button", { name: /Xem recording/i });
		fireEvent.click(playBtn);

		const dialog = screen.getByRole("dialog");
		const video = dialog.querySelector("video") as HTMLVideoElement | null;
		expect(video).not.toBeNull();
		expect(video?.getAttribute("controlslist")).toBe("nodownload");
		expect(video?.getAttribute("src")).toBe(
			"http://localhost:8000/api/classes/cls-1/sessions/2026-11-20/recording/video",
		);
		expect(
			within(dialog).getByText(
				"Lưu trữ đến 19/02/2027 (tự động xóa sau 90 ngày)",
			),
		).toBeTruthy();

		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("shows expired retention badge when recordingStatus is expired", () => {
		render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-08-01"
				zoom="https://zoom.us/j/123456789"
				status="completed"
				meeting={{
					id: "m-1",
					classId: "cls-1",
					date: "2026-08-01",
					joinUrl: "https://zoom.us/j/123456789",
					zoomMeetingId: "123456789",
					recordingPassword: null,
					recordingUrl: "",
					recordingStatus: "expired",
					hasRecordingVideo: false,
					recordingExpiresAt: "2026-10-30T14:00:00Z",
					recordingError: null,
					recordingSyncedAt: "2026-08-01T14:00:00Z",
				}}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);

		expect(screen.getByText("Đã hết hạn lưu trữ (90 ngày)")).toBeTruthy();
		expect(screen.queryByRole("button", { name: /Xem recording/i })).toBeNull();
		expect(screen.queryByRole("link", { name: /Xem recording/i })).toBeNull();
	});

	it("shows fallback Zoom badge, error text, external recording link, and passcode when R2 sync failed with Zoom link", () => {
		render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="completed"
				meeting={{
					id: "m-1",
					classId: "cls-1",
					date: "2026-11-20",
					joinUrl: "https://zoom.us/j/123456789",
					zoomMeetingId: "123456789",
					recordingPassword: "FallBack99",
					recordingUrl: "https://zoom.us/rec/share/fallback-1",
					recordingStatus: "failed",
					hasRecordingVideo: false,
					recordingError: "Tải lên R2 thất bại — tạm giữ link Zoom",
					recordingSyncedAt: "2026-11-20T14:00:00Z",
				}}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);

		expect(screen.getByText("Tạm dùng link Zoom")).toBeTruthy();
		expect(
			screen.getByText("Tải lên R2 thất bại — tạm giữ link Zoom"),
		).toBeTruthy();
		const link = screen.getByRole("link", { name: /Xem recording/i });
		expect(link.getAttribute("href")).toBe(
			"https://zoom.us/rec/share/fallback-1",
		);
		expect(screen.getByText("FallBack99")).toBeTruthy();
	});

	it("toasts R2 success and fallback info messages on sync", async () => {
		const onRefreshed = vi.fn().mockResolvedValue(true);
		zoomRepo.syncSessionRecording
			.mockResolvedValueOnce({
				status: "ready",
				recordingUrl: "",
				recordingSource: "r2",
				hasRecordingVideo: true,
				recordingExpiresAt: "2027-02-18T14:00:00Z",
				syncedAt: "2026-11-20T14:00:00Z",
				message: null,
			})
			.mockResolvedValueOnce({
				status: "failed",
				recordingUrl: "https://zoom.us/rec/share/fallback-2",
				hasRecordingVideo: false,
				syncedAt: "2026-11-20T14:05:00Z",
				message: "File vượt giới hạn, tạm dùng link Zoom.",
			});

		render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="completed"
				meeting={{
					id: "m-1",
					classId: "cls-1",
					date: "2026-11-20",
					joinUrl: "https://zoom.us/j/123456789",
					zoomMeetingId: "123456789",
					recordingPassword: null,
					recordingUrl: "",
					recordingStatus: "pending",
					recordingError: null,
					recordingSyncedAt: null,
				}}
				onRefreshed={onRefreshed}
			/>,
		);

		const syncBtn = screen.getByRole("button", { name: /Đồng bộ recording/i });
		fireEvent.click(syncBtn);
		await waitFor(() =>
			expect(toast.success).toHaveBeenCalledWith(
				"Đã lưu recording lên R2 cho buổi học.",
			),
		);

		fireEvent.click(syncBtn);
		await waitFor(() =>
			expect(toast.info).toHaveBeenCalledWith(
				"File vượt giới hạn, tạm dùng link Zoom.",
			),
		);
	});

	it("surfaces partial multi-segment R2 recording for teachers with warning, https-validated Zoom original link, and passcode", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});
		const { rerender } = render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="completed"
				meeting={{
					id: "m-1",
					classId: "cls-1",
					date: "2026-11-20",
					joinUrl: "https://zoom.us/j/123456789",
					zoomMeetingId: "123456789",
					recordingPassword: "Multi99",
					recordingUrl: "https://zoom.us/rec/share/multi",
					recordingStatus: "ready",
					recordingSource: "r2",
					hasRecordingVideo: true,
					recordingPartial: true,
					recordingExpiresAt: "2027-02-18T18:30:00Z",
					recordingError: null,
					recordingSyncedAt: "2026-11-20T14:00:00Z",
				}}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);

		expect(screen.getByText("Chỉ lưu đoạn chính")).toBeTruthy();
		expect(screen.getByRole("note").textContent).toContain("nhiều đoạn");
		expect(screen.getByRole("button", { name: /Xem recording/i })).toBeTruthy();
		const originalLink = screen.getByRole("link", {
			name: /Mở bản gốc trên Zoom/i,
		});
		expect(originalLink.getAttribute("href")).toBe(
			"https://zoom.us/rec/share/multi",
		);
		expect(originalLink.getAttribute("rel")).toContain("noopener");
		expect(screen.getByText("Multi99")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: /Sao chép mật khẩu/i }));
		await waitFor(() => expect(writeText).toHaveBeenCalledWith("Multi99"));

		// Từ chối URL không an toàn (javascript: / http:).
		rerender(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="completed"
				meeting={{
					id: "m-1",
					classId: "cls-1",
					date: "2026-11-20",
					joinUrl: "https://zoom.us/j/123456789",
					zoomMeetingId: "123456789",
					recordingPassword: "Multi99",
					recordingUrl: "javascript:alert(1)",
					recordingStatus: "ready",
					recordingSource: "r2",
					hasRecordingVideo: true,
					recordingPartial: true,
					recordingExpiresAt: "2027-02-18T18:30:00Z",
					recordingError: null,
					recordingSyncedAt: "2026-11-20T14:00:00Z",
				}}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);
		expect(screen.getByText("Chỉ lưu đoạn chính")).toBeTruthy();
		expect(
			screen.queryByRole("link", { name: /Mở bản gốc trên Zoom/i }),
		).toBeNull();
	});

	it("hides reset button when canResetZoom is missing/false or session is inactive/undated", () => {
		const { rerender } = render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="upcoming"
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);
		expect(screen.queryByTestId("session-zoom-reset-btn")).toBeNull();

		rerender(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="upcoming"
				canResetZoom={false}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);
		expect(screen.queryByTestId("session-zoom-reset-btn")).toBeNull();

		rerender(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="cancelled"
				canResetZoom={true}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);
		expect(screen.queryByTestId("session-zoom-reset-btn")).toBeNull();

		rerender(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="holiday"
				canResetZoom={true}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);
		expect(screen.queryByTestId("session-zoom-reset-btn")).toBeNull();

		rerender(
			<SessionZoomPanel
				classId="cls-1"
				dateISO={null}
				zoom="https://zoom.us/j/123456789"
				status="upcoming"
				canResetZoom={true}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);
		expect(screen.queryByTestId("session-zoom-reset-btn")).toBeNull();
	});

	it("shows appropriate reset labels for sessions with and without joinUrl", () => {
		const { rerender } = render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom=""
				status="upcoming"
				canResetZoom={true}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);

		expect(screen.getByTestId("session-zoom-reset-btn").textContent).toContain(
			"Đóng phòng cũ & tạo mới",
		);
		// Existing regex still matches only the original create button.
		expect(screen.getByRole("button", { name: /Tạo link Zoom/i })).toBeTruthy();

		rerender(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="upcoming"
				canResetZoom={true}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);
		expect(screen.getByTestId("session-zoom-reset-btn").textContent).toContain(
			"Tạo lại Zoom",
		);
	});

	it("opens inline section confirmation without dialog roles, focuses Cancel, and intercepts Escape", async () => {
		const parentKeyDown = vi.fn();
		document.addEventListener("keydown", parentKeyDown);
		try {
			render(
				<SessionZoomPanel
					classId="cls-1"
					dateISO="2026-11-20"
					zoom="https://zoom.us/j/123456789"
					status="upcoming"
					canResetZoom={true}
					onRefreshed={vi.fn().mockResolvedValue(true)}
				/>,
			);

			const trigger = screen.getByTestId("session-zoom-reset-btn");
			fireEvent.click(trigger);

			const confirmBar = screen.getByTestId("session-zoom-reset-confirm");
			expect(confirmBar.tagName).toBe("SECTION");
			expect(screen.queryByRole("dialog")).toBeNull();
			expect(screen.queryByRole("alertdialog")).toBeNull();

			const cancelBtn = screen.getByTestId("session-zoom-reset-cancel-btn");
			await waitFor(() => expect(document.activeElement).toBe(cancelBtn));

			fireEvent.keyDown(document, { key: "Escape" });
			expect(screen.queryByTestId("session-zoom-reset-confirm")).toBeNull();
			expect(parentKeyDown).not.toHaveBeenCalled();
			expect(document.activeElement).toBe(trigger);
		} finally {
			document.removeEventListener("keydown", parentKeyDown);
		}
	});

	it("updates joinUrl immediately, copies link, toasts endedMeetingsCount, and refreshes", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});
		const onRefreshed = vi.fn().mockResolvedValue(true);
		zoomRepo.forceResetSessionZoom
			.mockResolvedValueOnce({
				joinUrl: "https://zoom.us/j/999111222",
				zoomMeetingId: "999111222",
				endedMeetingsCount: 2,
				warning: null,
			})
			.mockResolvedValueOnce({
				joinUrl: "https://zoom.us/j/999111333",
				zoomMeetingId: "999111333",
				endedMeetingsCount: 0,
				warning: null,
			});

		render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="upcoming"
				canResetZoom={true}
				onRefreshed={onRefreshed}
			/>,
		);

		fireEvent.click(screen.getByTestId("session-zoom-reset-btn"));
		fireEvent.click(screen.getByTestId("session-zoom-reset-confirm-btn"));

		await waitFor(() =>
			expect(zoomRepo.forceResetSessionZoom).toHaveBeenCalledWith(
				"cls-1",
				"2026-11-20",
			),
		);
		await waitFor(() =>
			expect(
				screen.getByRole("link", { name: /Mở Zoom/i }).getAttribute("href"),
			).toBe("https://zoom.us/j/999111222"),
		);
		expect(writeText).toHaveBeenCalledWith("https://zoom.us/j/999111222");
		expect(toast.success).toHaveBeenCalledWith(
			"Đã đóng 2 phòng đang chạy, tạo lại Zoom và sao chép link mới.",
		);
		expect(onRefreshed).toHaveBeenCalledTimes(1);

		fireEvent.click(screen.getByTestId("session-zoom-reset-btn"));
		fireEvent.click(screen.getByTestId("session-zoom-reset-confirm-btn"));
		await waitFor(() =>
			expect(toast.success).toHaveBeenCalledWith(
				"Đã tạo lại phòng Zoom và sao chép link mới.",
			),
		);
	});

	it("shows inline clipboard fallback without toast.error when clipboard is blocked or unsupported", async () => {
		const writeText = vi
			.fn()
			.mockRejectedValueOnce(new Error("blocked"))
			.mockResolvedValueOnce(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});
		const onRefreshed = vi.fn().mockResolvedValue(true);
		zoomRepo.forceResetSessionZoom.mockResolvedValue({
			joinUrl: "https://zoom.us/j/444555666",
			zoomMeetingId: "444555666",
			endedMeetingsCount: 1,
			warning: null,
		});

		const { rerender } = render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="upcoming"
				canResetZoom={true}
				onRefreshed={onRefreshed}
			/>,
		);

		fireEvent.click(screen.getByTestId("session-zoom-reset-btn"));
		fireEvent.click(screen.getByTestId("session-zoom-reset-confirm-btn"));

		const fallback = await screen.findByTestId(
			"session-zoom-clipboard-fallback",
		);
		expect(fallback.getAttribute("role")).toBe("status");
		expect(toast.error).not.toHaveBeenCalled();
		expect(toast.success).toHaveBeenCalledWith(
			"Đã đóng 1 phòng đang chạy và tạo lại link Zoom mới.",
		);

		const copyBtn = screen.getByTestId("session-zoom-fallback-copy-btn");
		await waitFor(() => expect(document.activeElement).toBe(copyBtn));

		fireEvent.click(copyBtn);
		await waitFor(() =>
			expect(
				screen.queryByTestId("session-zoom-clipboard-fallback"),
			).toBeNull(),
		);
		expect(toast.success).toHaveBeenCalledWith("Đã sao chép link Zoom.");

		// Unsupported clipboard branch
		Object.defineProperty(navigator, "clipboard", {
			value: undefined,
			configurable: true,
		});
		rerender(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-21"
				zoom="https://zoom.us/j/123456789"
				status="upcoming"
				canResetZoom={true}
				onRefreshed={onRefreshed}
			/>,
		);
		fireEvent.click(screen.getByTestId("session-zoom-reset-btn"));
		fireEvent.click(screen.getByTestId("session-zoom-reset-confirm-btn"));
		const unsupportedFallback = await screen.findByTestId(
			"session-zoom-clipboard-fallback",
		);
		expect(unsupportedFallback.textContent).toContain(
			"Trình duyệt không hỗ trợ sao chép tự động",
		);
		expect(toast.error).not.toHaveBeenCalled();
	});

	it("shows server warning banner without calling toast.warning", async () => {
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText: vi.fn().mockResolvedValue(undefined) },
			configurable: true,
		});
		zoomRepo.forceResetSessionZoom.mockResolvedValue({
			joinUrl: "https://zoom.us/j/777888999",
			zoomMeetingId: "777888999",
			endedMeetingsCount: 0,
			warning: "Thiếu scope 4711 khi dọn phòng cũ.",
		});

		render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="upcoming"
				canResetZoom={true}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);

		fireEvent.click(screen.getByTestId("session-zoom-reset-btn"));
		fireEvent.click(screen.getByTestId("session-zoom-reset-confirm-btn"));

		const banner = await screen.findByTestId("session-zoom-warning-banner");
		expect(banner.getAttribute("role")).toBe("status");
		expect(banner.textContent).toContain("Lưu ý từ Zoom:");
		expect(banner.textContent).toContain("Thiếu scope 4711");
		expect(toast.success).toHaveBeenCalled();
	});

	it("keeps inline confirm open on API errors and calls reauth on 401", async () => {
		const onRefreshed = vi.fn().mockResolvedValue(true);
		render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/123456789"
				status="upcoming"
				canResetZoom={true}
				onRefreshed={onRefreshed}
			/>,
		);

		fireEvent.click(screen.getByTestId("session-zoom-reset-btn"));

		zoomRepo.forceResetSessionZoom.mockRejectedValueOnce(
			new HttpError(503, "not configured", {
				code: ZOOM_ERROR_CODES.NOT_CONFIGURED,
			}),
		);
		fireEvent.click(screen.getByTestId("session-zoom-reset-confirm-btn"));
		let errEl = await screen.findByTestId("session-zoom-reset-error");
		expect(errEl.getAttribute("role")).toBe("alert");
		expect(errEl.textContent).toContain("Chưa cấu hình Zoom");
		expect(screen.getByTestId("session-zoom-reset-confirm")).toBeTruthy();
		expect(toast.error).toHaveBeenCalled();
		expect(onRefreshed).not.toHaveBeenCalled();

		zoomRepo.forceResetSessionZoom.mockRejectedValueOnce(
			new HttpError(404, "not found"),
		);
		fireEvent.click(screen.getByTestId("session-zoom-reset-confirm-btn"));
		errEl = await screen.findByTestId("session-zoom-reset-error");
		expect(errEl.textContent).toContain("Không tìm thấy buổi học này");

		zoomRepo.forceResetSessionZoom.mockRejectedValueOnce(
			new HttpError(401, "unauthorized"),
		);
		fireEvent.click(screen.getByTestId("session-zoom-reset-confirm-btn"));
		await waitFor(() => expect(reauthMock).toHaveBeenCalledTimes(1));
		expect(screen.getByTestId("session-zoom-reset-confirm")).toBeTruthy();
	});

	it("resets state and ignores stale responses when classId/dateISO changes", async () => {
		let resolveOld: ((value: unknown) => void) | undefined;
		zoomRepo.forceResetSessionZoom.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					resolveOld = resolve;
				}),
		);
		const onRefreshed = vi.fn().mockResolvedValue(true);

		const { rerender } = render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="https://zoom.us/j/111"
				status="upcoming"
				canResetZoom={true}
				onRefreshed={onRefreshed}
			/>,
		);

		fireEvent.click(screen.getByTestId("session-zoom-reset-btn"));
		fireEvent.click(screen.getByTestId("session-zoom-reset-confirm-btn"));

		rerender(
			<SessionZoomPanel
				classId="cls-2"
				dateISO="2026-11-21"
				zoom="https://zoom.us/j/222"
				status="upcoming"
				canResetZoom={true}
				onRefreshed={onRefreshed}
			/>,
		);
		expect(screen.queryByTestId("session-zoom-reset-confirm")).toBeNull();

		resolveOld?.({
			joinUrl: "https://zoom.us/j/stale",
			zoomMeetingId: "stale",
			endedMeetingsCount: 1,
			warning: "stale warning",
		});
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(
			screen.getByRole("link", { name: /Mở Zoom/i }).getAttribute("href"),
		).toBe("https://zoom.us/j/222");
		expect(screen.queryByTestId("session-zoom-warning-banner")).toBeNull();
		expect(onRefreshed).not.toHaveBeenCalled();
	});

	it("omits Mở Zoom anchor when effective joinUrl is not https://", () => {
		const { rerender } = render(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="javascript:alert(1)"
				status="upcoming"
				canResetZoom={true}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);
		expect(screen.queryByRole("link", { name: /Mở Zoom/i })).toBeNull();

		rerender(
			<SessionZoomPanel
				classId="cls-1"
				dateISO="2026-11-20"
				zoom="http://zoom.us/j/1"
				status="upcoming"
				canResetZoom={true}
				onRefreshed={vi.fn().mockResolvedValue(true)}
			/>,
		);
		expect(screen.queryByRole("link", { name: /Mở Zoom/i })).toBeNull();
	});

	it.each([
		["class_teacher", /phòng Zoom của buổi học này/],
		["owner", /mọi buổi học trong trung tâm/],
		["teacher", /toàn bộ phòng Zoom đang hoạt động/],
		["admin", /toàn bộ phòng Zoom đang hoạt động/],
	])("says which rooms a reset ends for %s", async (role, effect) => {
		const outOfScope = role === "class_teacher" || role === "owner";
		zoomRepo.forceResetSessionZoom.mockResolvedValue({
			joinUrl: "https://zoom.us/j/2",
			zoomMeetingId: "2",
			endedMeetingsCount: 1,
			warning: null,
			...(outOfScope ? { outOfScopeLiveCount: 3 } : {}),
		});
		const client = new QueryClient();
		client.setQueryData(kernelQueryKey, { viewer: { role } });
		render(
			<QueryClientProvider client={client}>
				<SessionZoomPanel
					classId="cls-1"
					dateISO="2026-11-20"
					zoom="https://zoom.us/j/123456789"
					status="upcoming"
					canResetZoom={true}
					onRefreshed={vi.fn().mockResolvedValue(true)}
				/>
			</QueryClientProvider>,
		);
		const trigger = screen.getByTestId("session-zoom-reset-btn");
		fireEvent.click(trigger);
		const confirm = screen.getByTestId("session-zoom-reset-confirm");
		expect(confirm.textContent).toMatch(effect);
		expect(confirm.textContent).toContain("Link cũ của buổi sẽ bị thay thế.");
		for (const text of [trigger.title, confirm.textContent ?? ""]) {
			expect(/(mọi|toàn bộ) phòng Zoom/i.test(text)).toBe(!outOfScope);
		}

		fireEvent.click(
			within(confirm).getByTestId("session-zoom-reset-confirm-btn"),
		);
		await waitFor(() => expect(toast.success).toHaveBeenCalled());
		expect(
			screen.queryByTestId("session-zoom-out-of-scope-hint")?.textContent,
		).toBe(
			outOfScope
				? "Còn 3 phòng Zoom khác đang chạy ngoài phạm vi của bạn nên không bị đóng."
				: undefined,
		);
	});
});
