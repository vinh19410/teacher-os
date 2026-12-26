import { useForm } from "@tanstack/react-form";
import { Link } from "@tanstack/react-router";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import z from "zod";
import { AuthField, fieldErrors } from "@/components/auth/auth-field";
import { NoticeInfo } from "@/components/auth/notices";
import { resetFieldErrors } from "@/components/auth/reset-field-errors";
import { SubmitButton } from "@/components/auth/submit-button";
import { authClient } from "@/lib/auth-client";
import { EMAIL_INVALID, EMAIL_REQUIRED } from "@/lib/auth-schemas";
import { withStaffInvitationReturn } from "@/lib/staff-invitation";

const RESEND_COOLDOWN_SECONDS = 60;
const SENT_MESSAGE =
	"Nếu email này có tài khoản, chúng tôi đã gửi liên kết đặt lại. Liên kết hết hạn sau 1 giờ.";
const RATE_LIMITED_MESSAGE =
	"Bạn thử quá nhiều lần. Vui lòng đợi một phút rồi thử lại.";
const SEND_FAILED_MESSAGE = "Không gửi được email đặt lại. Vui lòng thử lại.";

const forgotPasswordSchema = z.object({
	email: z.string().trim().min(1, EMAIL_REQUIRED).pipe(z.email(EMAIL_INVALID)),
});

export function ForgotPasswordForm({ returnUrl }: { returnUrl?: string }) {
	const [sent, setSent] = useState(false);
	const [cooldown, setCooldown] = useState(0);

	useEffect(() => {
		if (cooldown <= 0) return;
		const timer = setTimeout(() => setCooldown((n) => n - 1), 1000);
		return () => clearTimeout(timer);
	}, [cooldown]);

	const form = useForm({
		defaultValues: { email: "" },
		onSubmit: async ({ value }) => {
			if (cooldown > 0) return;
			try {
				const { error } = await authClient.requestPasswordReset({
					email: value.email.trim(),
					redirectTo: withStaffInvitationReturn("/reset-password", returnUrl),
				});
				if (error) {
					toast.error(
						error.status === 429 ? RATE_LIMITED_MESSAGE : SEND_FAILED_MESSAGE,
					);
					return;
				}
				setSent(true);
				setCooldown(RESEND_COOLDOWN_SECONDS);
			} catch {
				toast.error(SEND_FAILED_MESSAGE);
			}
		},
		validators: {
			onSubmit: forgotPasswordSchema,
		},
	});

	return (
		<form
			noValidate
			id="forgot-password-form"
			onSubmit={(event) => {
				event.preventDefault();
				event.stopPropagation();
				void form.handleSubmit();
			}}
			className="grid gap-4"
		>
			{sent && <NoticeInfo>{SENT_MESSAGE}</NoticeInfo>}

			<form.Field name="email">
				{(field) => {
					const errors = fieldErrors(field.state.meta.errors);
					return (
						<AuthField
							id="forgot-email"
							label="Email"
							type="email"
							autoComplete="email"
							placeholder="ban@example.com"
							value={field.state.value}
							onChange={(next) => {
								resetFieldErrors(form, "email");
								field.handleChange(next);
							}}
							onBlur={field.handleBlur}
							errors={errors}
							required
						/>
					);
				}}
			</form.Field>

			<form.Subscribe
				selector={(state) => [state.canSubmit, state.isSubmitting] as const}
			>
				{([canSubmit, isSubmitting]) => (
					<SubmitButton
						disabled={!canSubmit || isSubmitting || cooldown > 0}
						spinning={isSubmitting}
						spinningLabel="Đang gửi…"
						label={
							cooldown > 0
								? `Gửi lại sau ${cooldown} giây`
								: "Gửi liên kết đặt lại"
						}
					/>
				)}
			</form.Subscribe>

			<Link
				to="/login"
				search={{ returnUrl }}
				className={backButtonVariants({ className: "w-full" })}
			>
				<BackButtonIcon />
				Quay lại đăng nhập
			</Link>
		</form>
	);
}
