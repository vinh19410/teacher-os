import { cn } from "@teacher-os/ui/lib/utils";
import { useCallback, useState } from "react";

export interface PaymentQrData {
	amount: number;
	amountDue: number;
	paidAmount: number;
	status: string;
	payable: boolean;
	reason?: "NO_BANK_LINK" | "PAID";
	bank?: { brandName: string; accountNumber: string; holderName: string };
	memo?: string;
	qrUrl?: string;
}

export type PaymentQrStrings = {
	readonly title: string;
	readonly paidFull: string;
	readonly partial: (paid: string, total: string) => string;
	readonly noBankLink: string;
	readonly copyHint: string;
	readonly copied: string;
	readonly copy: string;
	readonly fields: {
		readonly bank: string;
		readonly account: string;
		readonly holder: string;
		readonly amount: string;
		readonly memo: string;
	};
};

/** Vietnamese defaults; apps may override (portal keeps the same copy). */
export const PAYMENT_QR_VI: PaymentQrStrings = {
	title: "Chuyển khoản theo QR dưới đây",
	paidFull: "Đã thanh toán đủ",
	partial: (paid, total) => `Đã nhận ${paid} / ${total}`,
	noBankLink: "Giáo viên chưa thiết lập nhận chuyển khoản",
	copyHint: "Giữ nguyên nội dung chuyển khoản để hệ thống tự xác nhận",
	copied: "Đã sao chép",
	copy: "Sao chép",
	fields: {
		bank: "Ngân hàng",
		account: "Số tài khoản",
		holder: "Chủ tài khoản",
		amount: "Số tiền",
		memo: "Nội dung",
	},
};

function useCopy() {
	const [copied, setCopied] = useState<string | null>(null);
	const copy = useCallback((label: string, value: string) => {
		void navigator.clipboard
			?.writeText(value)
			.then(() => setCopied(label))
			.catch(() => setCopied(null));
	}, []);
	return { copied, copy };
}

/**
 * Shared transfer-instructions panel (#320): QR image plus every field as
 * copyable text — the QR is only a guide, the text is what parents actually
 * re-type into their banking app. Used by the teacher modal, the public
 * /pay page and the student portal.
 */
export function PaymentQrPanel({
	data,
	strings = PAYMENT_QR_VI,
	formatAmount,
	className,
}: {
	data: PaymentQrData;
	strings?: PaymentQrStrings;
	/** Locale-aware VND formatting; defaults to vi-VN grouping. */
	formatAmount?: (n: number) => string;
	className?: string;
}) {
	const fmt = formatAmount ?? ((n: number) => `${n.toLocaleString("vi-VN")}đ`);
	const { copied, copy } = useCopy();

	const state = !data.payable
		? data.reason === "PAID"
			? "paid"
			: "nolink"
		: !data.bank
			? "nolink"
			: data.paidAmount > 0
				? "partial"
				: "open";
	const showQrInstructions = state === "open" || state === "partial";

	const rows: Array<{
		label: string;
		value: string;
		mono?: boolean;
		nowrap?: boolean;
	}> =
		showQrInstructions && data.bank
			? [
					{ label: strings.fields.bank, value: data.bank.brandName },
					{
						label: strings.fields.account,
						value: data.bank.accountNumber,
						mono: true,
					},
					{ label: strings.fields.holder, value: data.bank.holderName },
					{
						label: strings.fields.amount,
						value: fmt(data.amountDue),
						mono: true,
						nowrap: true,
					},
					{ label: strings.fields.memo, value: data.memo ?? "", mono: true },
				]
			: [];

	return (
		<div className={cn("flex flex-col gap-4 text-left", className)}>
			{showQrInstructions && (
				<p className="font-medium text-sm">{strings.title}</p>
			)}
			{state === "paid" && (
				<p className="rounded-md bg-success-soft p-3 text-center font-medium text-sm text-success">
					{strings.paidFull}
				</p>
			)}
			{state === "nolink" && (
				<p className="rounded-md bg-warn-soft p-3 text-center text-sm">
					{strings.noBankLink}
				</p>
			)}
			{state === "partial" && (
				<p className="rounded-md bg-warn-soft p-3 text-center font-medium text-sm">
					{strings.partial(fmt(data.paidAmount), fmt(data.amount))}
				</p>
			)}
			{showQrInstructions && data.bank && (
				<div className="flex flex-col items-center gap-4">
					{data.qrUrl ? (
						// White backing plate: bank scanners need the dark-module
						// contrast regardless of theme (intentional non-token color).
						<img
							src={data.qrUrl}
							alt={`Mã QR chuyển khoản ${fmt(data.amountDue)} cho ${data.bank.holderName}`}
							className="aspect-square w-64 max-w-full rounded-md border bg-white p-2"
						/>
					) : (
						<div className="flex aspect-square w-64 max-w-full items-center justify-center rounded-md border text-muted-foreground text-xs">
							Không tạo được ảnh QR
						</div>
					)}
					<dl className="w-full border-t pt-3 text-left">
						{rows.map((row) => (
							<div
								key={row.label}
								className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5"
							>
								<dt className="shrink-0 text-muted-foreground text-sm">
									{row.label}
								</dt>
								<dd className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-x-2 gap-y-1 text-right">
									<span
										className={cn(
											row.mono
												? "select-all font-medium font-mono text-foreground text-sm tabular-nums"
												: "select-all text-sm",
											row.nowrap ? "whitespace-nowrap" : "min-w-0 break-words",
										)}
									>
										{row.value}
									</span>
									<button
										type="button"
										className="shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-primary text-xs outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
										onClick={() => copy(row.label, row.value)}
									>
										{copied === row.label ? strings.copied : strings.copy}
									</button>
								</dd>
							</div>
						))}
					</dl>
					<p
						className="text-center text-muted-foreground text-xs"
						aria-live="polite"
					>
						{copied ?? strings.copyHint}
					</p>
				</div>
			)}
		</div>
	);
}
