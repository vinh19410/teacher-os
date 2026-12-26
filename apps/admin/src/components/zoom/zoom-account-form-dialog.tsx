import {
	type AdminZoomAccountCreateInput,
	type AdminZoomAccountUpdateInput,
	type AdminZoomAccountView,
	isValidZoomHostUser,
} from "@teacher-os/api/contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Field, Input } from "@teacher-os/ui/components/web-kit/field";
import { type FormEvent, useEffect, useRef, useState } from "react";

export interface ZoomAccountFormDialogProps {
	open: boolean;
	editing: AdminZoomAccountView | null;
	busy: boolean;
	serverError: string | null;
	onClose: () => void;
	onSubmit: (
		payload: AdminZoomAccountCreateInput | AdminZoomAccountUpdateInput,
	) => Promise<void>;
}

export function ZoomAccountFormDialog({
	open,
	editing,
	busy,
	serverError,
	onClose,
	onSubmit,
}: ZoomAccountFormDialogProps) {
	const labelRef = useRef<HTMLInputElement>(null);
	const [label, setLabel] = useState("");
	const [accountId, setAccountId] = useState("");
	const [clientId, setClientId] = useState("");
	const [clientSecret, setClientSecret] = useState("");
	const [hostUser, setHostUser] = useState("me");
	const [enabled, setEnabled] = useState(true);
	const [fieldError, setFieldError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		if (editing) {
			setLabel(editing.label);
			setAccountId(editing.accountId);
			setClientId(editing.clientId);
			setClientSecret("");
			setHostUser(editing.hostUser || "me");
			setEnabled(editing.enabled);
		} else {
			setLabel("");
			setAccountId("");
			setClientId("");
			setClientSecret("");
			setHostUser("me");
			setEnabled(true);
		}
		setFieldError(null);
		queueMicrotask(() => labelRef.current?.focus());
	}, [open, editing]);

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (event: globalThis.KeyboardEvent) => {
			if (event.key === "Escape" && !busy) {
				onClose();
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [open, busy, onClose]);

	if (!open) return null;

	async function handleSubmit(event: FormEvent) {
		event.preventDefault();
		if (busy) return;
		const trimmedLabel = label.trim();
		const trimmedAccountId = accountId.trim();
		const trimmedClientId = clientId.trim();
		const trimmedSecret = clientSecret.trim();
		const trimmedHost = hostUser.trim() || "me";

		if (!trimmedLabel) {
			setFieldError("Vui lòng nhập tên gợi nhớ tài khoản.");
			return;
		}
		if (!trimmedAccountId || /\s/.test(trimmedAccountId)) {
			setFieldError(
				"Account ID không hợp lệ (không được để trống hoặc có khoảng trắng).",
			);
			return;
		}
		if (!trimmedClientId || /\s/.test(trimmedClientId)) {
			setFieldError(
				"Client ID không hợp lệ (không được để trống hoặc có khoảng trắng).",
			);
			return;
		}
		if (!editing && !trimmedSecret) {
			setFieldError("Vui lòng nhập Client Secret.");
			return;
		}
		if (!isValidZoomHostUser(trimmedHost)) {
			setFieldError(
				'Host User phải là "me", email tài khoản Zoom hoặc Zoom User ID (không dùng tên hiển thị).',
			);
			return;
		}

		setFieldError(null);
		if (editing) {
			const payload: AdminZoomAccountUpdateInput = {
				label: trimmedLabel,
				accountId: trimmedAccountId,
				clientId: trimmedClientId,
				hostUser: trimmedHost,
				enabled,
				...(trimmedSecret ? { clientSecret: trimmedSecret } : {}),
			};
			await onSubmit(payload);
		} else {
			const payload: AdminZoomAccountCreateInput = {
				label: trimmedLabel,
				accountId: trimmedAccountId,
				clientId: trimmedClientId,
				clientSecret: trimmedSecret,
				hostUser: trimmedHost,
				enabled,
			};
			await onSubmit(payload);
		}
	}

	const displayError = fieldError ?? serverError;

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center p-4">
			<button
				type="button"
				aria-label="Đóng hộp thoại"
				tabIndex={-1}
				className="absolute inset-0 cursor-default bg-black/50"
				onClick={() => {
					if (!busy) onClose();
				}}
			/>
			<div
				role="dialog"
				aria-modal="true"
				aria-labelledby="zoom-form-title"
				className="relative max-h-[90svh] w-full max-w-lg overflow-y-auto rounded-xl border bg-card p-6 text-card-foreground shadow-lg"
			>
				<h2 id="zoom-form-title" className="font-semibold text-base">
					{editing ? "Chỉnh sửa tài khoản Zoom" : "Thêm tài khoản Zoom Pro"}
				</h2>
				<p className="mt-1 text-muted-foreground text-sm">
					Thông tin từ Server-to-Server OAuth App trên Zoom Marketplace. Client
					Secret được mã hóa AES-256-GCM trước khi lưu.
				</p>

				<form
					noValidate
					onSubmit={(e) => void handleSubmit(e)}
					className="mt-4 flex flex-col gap-4"
				>
					<Field label="Tên gợi nhớ" required>
						<Input
							ref={labelRef}
							value={label}
							onChange={(e) => setLabel(e.target.value)}
							placeholder="Ví dụ: Zoom Pro #1 — Cô Mỹ"
							data-testid="zoom-form-label"
						/>
					</Field>

					<Field label="Zoom Account ID" required>
						<Input
							value={accountId}
							onChange={(e) => setAccountId(e.target.value)}
							placeholder="AbCdEf123..."
							className="font-mono text-xs md:text-sm"
							autoComplete="off"
							data-testid="zoom-form-account-id"
						/>
					</Field>

					<Field label="Zoom Client ID" required>
						<Input
							value={clientId}
							onChange={(e) => setClientId(e.target.value)}
							placeholder="XyZ987..."
							className="font-mono text-xs md:text-sm"
							autoComplete="off"
							data-testid="zoom-form-client-id"
						/>
					</Field>

					<Field
						label={
							editing
								? `Zoom Client Secret (để trống nếu giữ ${editing.clientSecretHint})`
								: "Zoom Client Secret"
						}
						required={!editing}
						help={
							editing
								? "Chỉ nhập khi bạn muốn thay Client Secret mới."
								: "Không bao giờ hiển thị lại sau khi lưu."
						}
					>
						<Input
							type="password"
							value={clientSecret}
							onChange={(e) => setClientSecret(e.target.value)}
							placeholder={editing ? "••••••••••••" : "Nhập Client Secret"}
							className="font-mono text-xs md:text-sm"
							autoComplete="new-password"
							data-testid="zoom-form-client-secret"
						/>
					</Field>

					<Field
						label="Host User"
						help='Mặc định "me" (chủ tài khoản), hoặc nhập email / Zoom User ID.'
					>
						<Input
							value={hostUser}
							onChange={(e) => setHostUser(e.target.value)}
							placeholder="me"
							className="font-mono text-xs md:text-sm"
							autoComplete="off"
							data-testid="zoom-form-host-user"
						/>
					</Field>

					<label className="flex cursor-pointer items-center gap-2.5 text-sm">
						<input
							type="checkbox"
							checked={enabled}
							onChange={(e) => setEnabled(e.target.checked)}
							className="size-4 rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
							data-testid="zoom-form-enabled"
						/>
						<span>Bật xoay vòng tự động cho các buổi học mới</span>
					</label>

					{displayError && (
						<div
							role="alert"
							className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive text-sm"
						>
							{displayError}
						</div>
					)}

					<div className="flex flex-wrap justify-end gap-2 pt-2">
						<Button
							type="button"
							variant="outline"
							disabled={busy}
							onClick={onClose}
						>
							Hủy
						</Button>
						<Button
							type="submit"
							disabled={busy}
							data-testid="zoom-form-submit"
						>
							{busy ? "Đang lưu…" : editing ? "Lưu thay đổi" : "Thêm tài khoản"}
						</Button>
					</div>
				</form>
			</div>
		</div>
	);
}
