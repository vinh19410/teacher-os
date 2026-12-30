import { useForm } from "@tanstack/react-form";
import { useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { AuthField, fieldErrors } from "@/components/auth/auth-field";
import { NoticeOk } from "@/components/auth/notices";
import { resetFieldErrors } from "@/components/auth/reset-field-errors";
import { SubmitButton } from "@/components/auth/submit-button";
import { authClient, getSessionUserRole } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-error";
import { signUpSchema } from "@/lib/auth-schemas";
import { redirectAfterAuth } from "@/lib/post-auth-redirect";
import {
	staffInvitationReturnUrl,
	withStaffInvitationReturn,
} from "@/lib/staff-invitation";

export function SignUpForm({
	hidden,
	onSubmittingChange,
}: {
	hidden: boolean;
	onSubmittingChange?: (submitting: boolean) => void;
}) {
	const search = useSearch({ strict: false }) as { returnUrl?: string };
	const returnUrl = search.returnUrl;
	const [accountCreated, setAccountCreated] = useState(false);

	const form = useForm({
		defaultValues: {
			email: "",
			password: "",
			confirmPassword: "",
			name: "",
			acceptTerms: false,
		},
		onSubmit: async ({ value }) => {
			onSubmittingChange?.(true);
			const AUTH_FAILED =
				"Không thể tạo tài khoản. Vui lòng kiểm tra kết nối và thử lại.";
			try {
				const result = await authClient.signUp.email({
					email: value.email.trim(),
					password: value.password,
					name: value.name.trim(),
					callbackURL: withStaffInvitationReturn(
						"/verify-email?verified=ok",
						returnUrl,
					),
				});
				if (result.error) {
					toast.error(authErrorMessage(result.error, AUTH_FAILED));
					return;
				}

				let sessionData: unknown = null;
				try {
					sessionData = (await authClient.getSession())?.data ?? null;
				} catch {
					sessionData = null;
				}
				if (
					!sessionData ||
					typeof sessionData !== "object" ||
					!("user" in sessionData) ||
					!sessionData.user
				) {
					toast.error(
						"Tài khoản đã tạo nhưng chưa thể bắt đầu phiên đăng nhập. Vui lòng đăng nhập lại.",
					);
					return;
				}

				const role =
					getSessionUserRole(sessionData) ?? getSessionUserRole(result.data);
				setAccountCreated(true);
				redirectAfterAuth(role, returnUrl, "assign");
			} catch {
				toast.error(AUTH_FAILED);
			} finally {
				onSubmittingChange?.(false);
			}
		},
		validators: {
			onSubmit: signUpSchema,
		},
	});

	return (
		<form
			noValidate
			hidden={hidden}
			id="panel-signup"
			role="tabpanel"
			aria-labelledby="tab-signup"
			onSubmit={(event) => {
				event.preventDefault();
				event.stopPropagation();
				void form.handleSubmit();
			}}
			className="fade-in slide-in-from-bottom-1 grid animate-in gap-4 duration-[220ms] ease-[cubic-bezier(0.28,0,0.22,1)] motion-reduce:animate-none"
		>
			{accountCreated && (
				<NoticeOk title="Tài khoản đã tạo">
					Chúng tôi đã gửi liên kết xác thực đến email của bạn. Đang chuyển đến
					hệ thống…
				</NoticeOk>
			)}

			<form.Field name="name">
				{(field) => {
					const errors = fieldErrors(field.state.meta.errors);
					return (
						<AuthField
							id="signup-name"
							label="Họ và tên"
							type="text"
							autoComplete="name"
							placeholder="Nguyễn Văn A"
							value={field.state.value}
							onChange={(next) => {
								resetFieldErrors(form, "name");
								field.handleChange(next);
							}}
							onBlur={field.handleBlur}
							errors={errors}
							required
						/>
					);
				}}
			</form.Field>

			<form.Field name="email">
				{(field) => {
					const errors = fieldErrors(field.state.meta.errors);
					return (
						<AuthField
							id="signup-email"
							label="Email"
							type="email"
							autoComplete="email"
							placeholder="hocvien@example.com"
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

			<form.Field name="password">
				{(field) => {
					const errors = fieldErrors(field.state.meta.errors);
					return (
						<AuthField
							id="signup-password"
							label="Mật khẩu"
							type="password"
							autoComplete="new-password"
							placeholder="Tối thiểu 8 ký tự"
							passwordToggle
							value={field.state.value}
							onChange={(next) => {
								resetFieldErrors(form, "password");
								resetFieldErrors(form, "confirmPassword");
								field.handleChange(next);
							}}
							onBlur={field.handleBlur}
							errors={errors}
							required
						/>
					);
				}}
			</form.Field>

			<form.Field name="confirmPassword">
				{(field) => {
					const errors = fieldErrors(field.state.meta.errors);
					return (
						<AuthField
							id="signup-confirm-password"
							label="Nhập lại mật khẩu"
							type="password"
							autoComplete="new-password"
							placeholder="Nhập lại mật khẩu"
							passwordToggle
							value={field.state.value}
							onChange={(next) => {
								resetFieldErrors(form, "confirmPassword");
								field.handleChange(next);
							}}
							onBlur={field.handleBlur}
							errors={errors}
							required
						/>
					);
				}}
			</form.Field>

			<form.Field name="acceptTerms">
				{(field) => {
					const errors = fieldErrors(field.state.meta.errors);
					const invalid = errors.length > 0;
					return (
						<div className="grid gap-2">
							<label
								htmlFor="signup-accept-terms"
								className="flex items-start gap-2 text-sm leading-snug"
							>
								<input
									id="signup-accept-terms"
									name="acceptTerms"
									type="checkbox"
									checked={field.state.value}
									onChange={(event) => {
										resetFieldErrors(form, "acceptTerms");
										field.handleChange(event.target.checked);
									}}
									onBlur={field.handleBlur}
									aria-invalid={invalid}
									aria-describedby={
										invalid ? "signup-accept-terms-error" : undefined
									}
									className="mt-0.5 size-4 shrink-0 rounded border border-input accent-primary"
								/>
								<span>Tôi đồng ý với điều khoản sử dụng.</span>
							</label>
							{invalid ? (
								<p
									id="signup-accept-terms-error"
									role="alert"
									className="text-destructive text-sm"
								>
									{errors[0]}
								</p>
							) : null}
						</div>
					);
				}}
			</form.Field>

			<form.Subscribe
				selector={(state) => [state.canSubmit, state.isSubmitting] as const}
			>
				{([canSubmit, isSubmitting]) => (
					<SubmitButton
						disabled={!canSubmit || isSubmitting || accountCreated}
						spinning={isSubmitting}
						spinningLabel="Đang tạo tài khoản…"
						label={
							staffInvitationReturnUrl(returnUrl)
								? "Tạo tài khoản"
								: "Tạo tài khoản học viên"
						}
					/>
				)}
			</form.Subscribe>
		</form>
	);
}
