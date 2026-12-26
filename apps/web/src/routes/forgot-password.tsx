import { createFileRoute, Link } from "@tanstack/react-router";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";

import { WebAuthShell } from "@/components/auth/auth-shell";
import ForgotPasswordForm from "@/components/auth/forgot-password-form";

export const Route = createFileRoute("/forgot-password")({
	component: RouteComponent,
});

function RouteComponent() {
	return (
		<WebAuthShell formLabel="Reset your password">
			<div className="grid gap-2 text-center">
				<h1 className="font-bold text-2xl">Forgot your password?</h1>
				<p className="text-balance text-muted-foreground text-sm">
					Enter your email and we'll send you a link to choose a new one.
				</p>
			</div>

			<ForgotPasswordForm />

			<Link to="/login" className={backButtonVariants({ className: "w-full" })}>
				<BackButtonIcon />
				Back to sign in
			</Link>
		</WebAuthShell>
	);
}
