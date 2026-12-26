import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import type { PublicPayView } from "@teacher-os/api/contracts";
import { env } from "@teacher-os/env/web";
import { PaymentQrPanel } from "@teacher-os/ui/components/payments/payment-qr-panel";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { getServerUrl } from "@/lib/auth-client";
import {
	POLL_CAP_MS,
	POLL_INTERVAL_MS,
	shouldPollPayment,
} from "@/lib/repos/payments";

/**
 * Public pay page (#320) — reachable signed-out, the 128-bit token in the
 * URL is the capability. Data comes from /public/pay/:token which omits the
 * teacher's note and due date on purpose. Polling follows the shared rule:
 * 5 s, tab-visible only, hard 15-minute cap, then a manual refresh button —
 * widely-shared Zalo links must not poll D1 forever.
 */
export const Route = createFileRoute("/pay/$token")({
	component: PayTokenRoute,
});

function PayTokenRoute() {
	const { token } = Route.useParams();
	const [isHidden, setIsHidden] = useState(() =>
		typeof document !== "undefined" ? document.hidden : false,
	);
	const [pollSession, setPollSession] = useState(() => ({
		token,
		refreshedAt: Date.now(),
		exhausted: false,
	}));
	const activeWindow =
		pollSession.token === token
			? pollSession
			: { token, refreshedAt: Date.now(), exhausted: false };
	const { refreshedAt, exhausted: pollExhausted } = activeWindow;

	useEffect(() => {
		if (pollSession.token !== token) {
			setPollSession({ token, refreshedAt: Date.now(), exhausted: false });
		}
	}, [pollSession.token, token]);

	const payQuery = useQuery<PublicPayView>({
		queryKey: ["public-pay", token],
		queryFn: async ({ signal }) => {
			const baseUrl = getServerUrl(env.VITE_SERVER_URL);
			const res = await fetch(
				`${baseUrl}/public/pay/${encodeURIComponent(token)}`,
				{ signal },
			);
			// Ném Error thường (không dùng HttpError) để route public không kích hoạt reauth().
			if (!res.ok) throw new Error(String(res.status));
			return (await res.json()) as PublicPayView;
		},
		staleTime: 0,
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
		refetchInterval: (query) => {
			// Kiểm tra error trước query.state.data vì TanStack Query giữ data cũ khi refetch lỗi.
			if (
				isHidden ||
				pollExhausted ||
				query.state.status === "error" ||
				query.state.error
			) {
				return false;
			}
			const data = query.state.data;
			if (!data?.payable) return false;
			return shouldPollPayment({
				panelOpen: true,
				payable: data.payable,
				openedAt: refreshedAt,
				now: Date.now(),
			})
				? POLL_INTERVAL_MS
				: false;
		},
	});

	const view = payQuery.data;
	const payable = Boolean(view?.payable);
	const refetchPay = payQuery.refetch;

	useEffect(() => {
		if (!payable || pollExhausted || payQuery.isError) return;
		const remaining = Math.max(0, POLL_CAP_MS - (Date.now() - refreshedAt));
		const timer = window.setTimeout(() => {
			setPollSession((prev) =>
				prev.token === token ? { ...prev, exhausted: true } : prev,
			);
		}, remaining);
		return () => window.clearTimeout(timer);
	}, [payable, pollExhausted, payQuery.isError, refreshedAt, token]);

	useEffect(() => {
		const handleVisibilityChange = () => {
			const hidden = typeof document !== "undefined" ? document.hidden : false;
			setIsHidden(hidden);
			if (
				!hidden &&
				payable &&
				!pollExhausted &&
				!payQuery.isError &&
				shouldPollPayment({
					panelOpen: true,
					payable: true,
					openedAt: refreshedAt,
					now: Date.now(),
				})
			) {
				void refetchPay();
			}
		};
		document.addEventListener("visibilitychange", handleVisibilityChange);
		return () => {
			document.removeEventListener("visibilitychange", handleVisibilityChange);
		};
	}, [payable, pollExhausted, payQuery.isError, refetchPay, refreshedAt]);

	if (payQuery.isError) {
		return (
			<main className="grid min-h-screen place-items-center p-6">
				<p className="text-muted-foreground text-sm">
					Link thanh toán không tồn tại hoặc đã bị thu hồi.
				</p>
			</main>
		);
	}
	if (!view) {
		return (
			<main className="grid min-h-screen place-items-center p-6">
				<p className="text-muted-foreground text-sm">Đang tải…</p>
			</main>
		);
	}
	return (
		// PayPage v2: một card duy nhất căn giữa khung màn hình.
		<main className="grid min-h-screen place-items-center p-6">
			<div className="w-full max-w-sm rounded-xl border bg-card p-8 text-center text-card-foreground shadow-sm">
				<div className="text-muted-foreground text-sm">{view.orgName}</div>
				<h1 className="mt-1 font-semibold text-2xl tracking-tight">
					{view.studentName}
				</h1>
				<PaymentQrPanel data={view} className="mt-6 items-center" />
				{view.payable && pollExhausted && (
					<Button
						variant="secondary"
						size="sm"
						className="mx-auto mt-4"
						onClick={() => {
							setPollSession({
								token,
								refreshedAt: Date.now(),
								exhausted: false,
							});
							void refetchPay();
						}}
					>
						Làm mới
					</Button>
				)}
			</div>
		</main>
	);
}
