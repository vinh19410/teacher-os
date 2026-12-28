import { afterEach, describe, expect, test, vi } from "vitest";
import {
	fetchTeacherNotifications,
	markAllTeacherNotificationsRead,
	markTeacherNotificationRead,
	parseTeacherNotificationTarget,
	TEACHER_NOTIF_POLL_MS,
	TEACHER_NOTIF_STALE_MS,
	teacherNotificationsQueryKey,
} from "./teacher-notifications";

describe("parseTeacherNotificationTarget", () => {
	test("parses valid internal paths and strips /teacher prefix cleanly", () => {
		expect(parseTeacherNotificationTarget("/grading/att-1")).toEqual({
			to: "/grading/att-1",
		});
		expect(
			parseTeacherNotificationTarget("/students/st-1?tab=profile"),
		).toEqual({
			to: "/students/st-1",
			search: { tab: "profile" },
		});
		expect(parseTeacherNotificationTarget("/leads?status=new")).toEqual({
			to: "/leads",
			search: { status: "new" },
		});
		expect(parseTeacherNotificationTarget("/teacher/grading/att-2")).toEqual({
			to: "/grading/att-2",
		});
		expect(parseTeacherNotificationTarget("/admin/grading/att-2")).toEqual(
			parseTeacherNotificationTarget("/teacher/grading/att-2"),
		);
		expect(parseTeacherNotificationTarget("/teacher")).toEqual({
			to: "/",
		});
	});

	test("blocks open redirects, protocol-relative URLs, backslashes, and schemes", () => {
		expect(parseTeacherNotificationTarget("")).toBeNull();
		expect(
			parseTeacherNotificationTarget("https://evil.test/steal"),
		).toBeNull();
		expect(parseTeacherNotificationTarget("http://evil.test/steal")).toBeNull();
		expect(parseTeacherNotificationTarget("//evil.test/steal")).toBeNull();
		expect(parseTeacherNotificationTarget("/\\evil.test")).toBeNull();
		expect(parseTeacherNotificationTarget("javascript:alert(1)")).toBeNull();
		expect(parseTeacherNotificationTarget("grading/att-1")).toBeNull();
	});
});

describe("teacher-notifications repo HTTP helpers", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	test("fetchTeacherNotifications fetches with credentials and parses response", async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(
				JSON.stringify({
					items: [
						{
							id: "tn-1",
							eventType: "assignment_submitted",
							title: "Minh Anh đã nộp bài tập",
							body: "Essay · Chờ chấm",
							linkPath: "/grading/att-1",
							refType: "quiz_attempt",
							refId: "att-1",
							studentId: "stu-1",
							dot: "warn",
							readAt: null,
							createdAt: "2026-12-07T04:00:00.000Z",
						},
					],
					unread: 1,
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			),
		);
		vi.stubGlobal("fetch", fetchMock);

		const data = await fetchTeacherNotifications("http://localhost:8000");
		expect(data.unread).toBe(1);
		expect(data.items).toHaveLength(1);
		expect(fetchMock).toHaveBeenCalledWith(
			"http://localhost:8000/api/teacher-notifications",
			expect.objectContaining({ credentials: "include" }),
		);
	});

	test("markTeacherNotificationRead and markAllTeacherNotificationsRead send POST with JSON header and body {}", async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						ok: true,
						id: "tn-1",
						readAt: "2026-12-07T04:05:00.000Z",
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				),
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ ok: true, updated: 3 }), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			);
		vi.stubGlobal("fetch", fetchMock);

		const single = await markTeacherNotificationRead(
			"tn-1",
			"http://localhost:8000",
		);
		expect(single.ok).toBe(true);
		expect(fetchMock).toHaveBeenNthCalledWith(
			1,
			"http://localhost:8000/api/teacher-notifications/tn-1/read",
			expect.objectContaining({
				method: "POST",
				credentials: "include",
				headers: { "content-type": "application/json" },
				body: "{}",
			}),
		);

		const all = await markAllTeacherNotificationsRead("http://localhost:8000");
		expect(all).toEqual({ ok: true, updated: 3 });
		expect(fetchMock).toHaveBeenNthCalledWith(
			2,
			"http://localhost:8000/api/teacher-notifications/read-all",
			expect.objectContaining({
				method: "POST",
				credentials: "include",
				headers: { "content-type": "application/json" },
				body: "{}",
			}),
		);
	});

	test("uses standalone queryKey decoupled from kernel and expected stale/poll intervals", () => {
		expect(teacherNotificationsQueryKey).toEqual(["teacher-notifications"]);
		expect(teacherNotificationsQueryKey[0]).not.toBe("kernel");
		expect(TEACHER_NOTIF_STALE_MS).toBe(30_000);
		expect(TEACHER_NOTIF_POLL_MS).toBe(60_000);
	});
});
