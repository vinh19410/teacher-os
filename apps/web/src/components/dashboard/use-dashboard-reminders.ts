import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { getApiBaseUrl } from "@/lib/repos/api-base-url";
import { dashboardRemindersQueryOptions } from "@/lib/repos/dashboard-reminders";
import { kernelQueryOptions } from "@/lib/repos/kernel";
import { todayISOVietnam } from "@/lib/week-grid";

/** Đồng hồ theo phút và bộ đếm nhắc việc, dùng chung cho hai giao diện trang đầu. */
export function useDashboardReminders() {
	const [now, setNow] = useState(() => new Date());

	useEffect(() => {
		const tick = () => setNow(new Date());
		const intervalId = window.setInterval(tick, 60_000);
		const onVisibilityChange = () => {
			if (!document.hidden) tick();
		};
		document.addEventListener("visibilitychange", onVisibilityChange);
		return () => {
			window.clearInterval(intervalId);
			document.removeEventListener("visibilitychange", onVisibilityChange);
		};
	}, []);

	// Bộ đếm thẻ nhắc việc đếm ở server với key ổn định `remindersBaseQueryKey`
	// để route loader có thể prefetch song song (#960). Refetch lại khi snapshot
	// `['kernel']` được làm mới (chỉ sau khi đã có snapshot đầu > 0 để tránh
	// double-fetch ở lần mount đầu).
	const baseUrl = getApiBaseUrl();
	const { dataUpdatedAt: kernelUpdatedAt } = useQuery({
		...kernelQueryOptions(baseUrl),
		staleTime: Number.POSITIVE_INFINITY,
		notifyOnChangeProps: ["dataUpdatedAt"],
	});
	const reminders = useQuery(dashboardRemindersQueryOptions(baseUrl));

	// Qua nửa đêm giờ Việt Nam khi giữ tab mở → tự refetch bộ đếm ngày mới.
	const todayIso = todayISOVietnam(now);
	const prevTodayIsoRef = useRef(todayIso);
	const prevKernelUpdatedAtRef = useRef(kernelUpdatedAt);
	const refetchRemindersRef = useRef(reminders.refetch);
	refetchRemindersRef.current = reminders.refetch;
	useEffect(() => {
		if (prevTodayIsoRef.current !== todayIso) {
			prevTodayIsoRef.current = todayIso;
			if (kernelUpdatedAt > 0) {
				void refetchRemindersRef.current();
			}
		}
	}, [todayIso, kernelUpdatedAt]);
	useEffect(() => {
		const prev = prevKernelUpdatedAtRef.current;
		if (kernelUpdatedAt === prev) return;
		prevKernelUpdatedAtRef.current = kernelUpdatedAt;
		if (prev > 0) {
			void refetchRemindersRef.current();
		}
	}, [kernelUpdatedAt]);

	return { now, todayIso, reminders };
}
