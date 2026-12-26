import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { LmsAuthShell } from "@/components/auth/auth-shell";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { staffInvitationReturnUrl } from "@/lib/staff-invitation";

export const Route = createFileRoute("/reset-password")({
	validateSearch: (
		search: Record<string, unknown>,
	): { token?: string; error?: string; returnUrl?: string } => ({
		token: typeof search.token === "string" ? search.token : undefined,
		error: typeof search.error === "string" ? search.error : undefined,
		returnUrl: staffInvitationReturnUrl(search.returnUrl),
	}),
	component: ResetPasswordRoute,
});

function ResetPasswordRoute() {
	const navigate = Route.useNavigate();
	const search = Route.useSearch();
	// Capture the one-time token and error before clearing them from the URL so
	// they stay out of the address bar and browser history.
	const [token] = useState<string | null>(() => search.token || null);
	const [linkError] = useState(() => Boolean(search.error));
	const [returnUrl] = useState(() => search.returnUrl);

	useEffect(() => {
		void navigate({ search: {}, replace: true });
	}, [navigate]);

	return (
		<LmsAuthShell formLabel="Đặt lại mật khẩu">
			<div className="grid gap-2 text-center">
				<h1 className="font-bold text-2xl">Đặt lại mật khẩu</h1>
				<p className="text-balance text-muted-foreground text-sm">
					Nhập mật khẩu mới cho tài khoản của bạn.
				</p>
			</div>

			<ResetPasswordForm
				token={token}
				linkError={linkError}
				returnUrl={returnUrl}
			/>
		</LmsAuthShell>
	);
}
