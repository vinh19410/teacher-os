// @vitest-environment jsdom

import type { TeacherNotificationItem } from "@teacher-os/api/contracts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Notif } from "@/lib/mock-data";
import { NotifPanel } from "./notif-panel";

afterEach(() => {
	cleanup();
});

const SAMPLE_ITEMS: TeacherNotificationItem[] = [
	{
		id: "tn-1",
		eventType: "assignment_submitted",
		title: "Minh Anh đã nộp bài tập",
		body: "Writing Task 2 · IELTS 6.5 · Chờ chấm",
		linkPath: "/grading/att-1",
		refType: "quiz_attempt",
		refId: "att-1",
		studentId: "stu-1",
		dot: "warn",
		readAt: null,
		createdAt: new Date(Date.now() - 2 * 60_000).toISOString(),
	},
	{
		id: "tn-2",
		eventType: "public_placement_submitted",
		title: "Bài kiểm tra đầu vào mới",
		body: "Khách vừa hoàn thành bài kiểm tra đầu vào công khai.",
		linkPath: "/leads?status=new",
		refType: "placement_submission",
		refId: "sub-2",
		studentId: null,
		dot: "accent",
		readAt: "2026-12-07T02:00:00.000Z",
		createdAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
	},
];

describe("NotifPanel component", () => {
	it("renders empty state when both items and legacyNotifs are empty", () => {
		const html = renderToStaticMarkup(
			<NotifPanel
				items={[]}
				unread={0}
				legacyNotifs={[]}
				onSelectItem={vi.fn()}
				onMarkAllRead={vi.fn()}
			/>,
		);
		expect(html).toContain('data-testid="notif-empty"');
		expect(html).toContain("Chưa có thông báo nào");
		expect(html).toContain("Thông báo");
		expect(html).toContain('role="dialog"');
		expect(html).not.toContain('aria-modal="true"');
		expect(html).not.toContain("data-open");
	});

	it("renders interactive teacher notifications and legacy read-only section", () => {
		const legacy: Notif[] = [
			{
				id: "n-1",
				text: "Nguyễn Văn A vừa nộp học phí 500.000đ",
				time: "10:30",
				channel: "Học phí",
				dot: "accent",
			},
			{
				id: "n-2",
				text: "Buổi học IELTS Writing sắp diễn ra",
				time: "18:00",
				channel: "Lịch dạy",
				dot: "warn",
			},
		];
		const onSelectItem = vi.fn();
		const onMarkAllRead = vi.fn();

		render(
			<NotifPanel
				items={SAMPLE_ITEMS}
				unread={1}
				legacyNotifs={legacy}
				onSelectItem={onSelectItem}
				onMarkAllRead={onMarkAllRead}
			/>,
		);

		expect(screen.queryByTestId("notif-empty")).toBeNull();
		const buttons = screen.getAllByTestId("teacher-notif-item");
		expect(buttons).toHaveLength(2);
		expect(buttons[0]?.getAttribute("data-read")).toBe("false");
		expect(buttons[1]?.getAttribute("data-read")).toBe("true");

		expect(screen.getByText("Minh Anh đã nộp bài tập")).toBeTruthy();
		expect(screen.getByText("Lịch nghỉ & hệ thống")).toBeTruthy();
		expect(screen.getByText("10:30 · Học phí")).toBeTruthy();

		const firstButton = buttons[0];
		if (!firstButton) throw new Error("expected first notification button");
		fireEvent.click(firstButton);
		expect(onSelectItem).toHaveBeenCalledWith(SAMPLE_ITEMS[0]);

		fireEvent.click(screen.getByText("Đánh dấu tất cả đã đọc"));
		expect(onMarkAllRead).toHaveBeenCalledTimes(1);
	});

	it("includes responsive fixed positioning classes for mobile bounds", () => {
		const html = renderToStaticMarkup(
			<NotifPanel
				items={[]}
				unread={0}
				legacyNotifs={[]}
				onSelectItem={vi.fn()}
				onMarkAllRead={vi.fn()}
			/>,
		);
		expect(html).toContain("max-md:fixed");
		expect(html).toContain("max-md:top-14");
		expect(html).toContain("max-md:right-4");
		expect(html).toContain("max-md:left-4");
		expect(html).toContain("max-md:w-auto");
	});
});
