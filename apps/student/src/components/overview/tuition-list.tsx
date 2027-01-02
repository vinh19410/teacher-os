import { Link } from "@tanstack/react-router";
import type { StudentInvoiceItem } from "@teacher-os/api/contracts";
import { Tag } from "@/components/overview/class-card";
import { normalizeInvoiceTypeLabel } from "@/lib/student-overview-selectors";

function fmtVnd(n: number): string {
	return `${n.toLocaleString("vi-VN")}đ`;
}

/** Rule "đã thanh toán" trùng server (payment-instructions.ts): status paid
 * hoặc amountDue đã về 0 (API clamp Math.max(amount - paidAmount, 0)). Bắt
 * cả hóa đơn thu tay status=paid nhưng paidAmount để 0. */
function isSettled(inv: StudentInvoiceItem): boolean {
	return inv.status === "paid" || inv.amountDue <= 0;
}

function paidOf(inv: StudentInvoiceItem): number {
	return isSettled(inv) ? inv.amount : inv.paidAmount;
}

function dueOf(inv: StudentInvoiceItem): number {
	return isSettled(inv) ? 0 : inv.amountDue;
}

/** Ô số liệu nhỏ theo design v2: thẻ sáng chuẩn `bg-card` + `border`,
 * `hot` tô số tiền màu `--destructive` (chỉ khi còn nợ > 0). */
function MiniStat({
	label,
	value,
	hot = false,
}: {
	label: string;
	value: string;
	hot?: boolean;
}) {
	return (
		<div className="min-w-max grow basis-[calc(50%-0.5rem)] rounded-xl border bg-card p-3 text-card-foreground shadow-sm sm:min-w-0 sm:basis-auto sm:p-4">
			<div className="font-mono text-[10px] text-muted-foreground uppercase tracking-[0.18em]">
				{label}
			</div>
			<div
				className={`mt-2 whitespace-nowrap font-medium font-mono text-base tabular-nums leading-none sm:text-lg ${
					hot ? "text-destructive" : "text-foreground"
				}`}
			>
				{value}
			</div>
		</div>
	);
}

/**
 * Khối "Học phí" (#320): 2 stat Đã đóng / Còn lại (tô đỏ khi còn nợ) +
 * danh sách mọi hóa đơn dẫn sang trang chi tiết có QR.
 * Khoản đã thanh toán hiện gọn: tên + số tiền + badge "Đã thanh toán".
 * Ẩn toàn section khi không có hóa đơn nào.
 */
export function TuitionList({ invoices }: { invoices: StudentInvoiceItem[] }) {
	if (invoices.length === 0) return null;
	const totalPaid = invoices.reduce((sum, inv) => sum + paidOf(inv), 0);
	const totalDue = invoices.reduce((sum, inv) => sum + dueOf(inv), 0);
	return (
		<section className="self-start rounded-xl border bg-card p-4 shadow-sm sm:p-6">
			{/* Heading role pinned by e2e (tuition-bank-transfer) — styled as the
			design's mono kicker, still a real h2 for the outline. */}
			<h2 className="font-mono text-[11px] text-primary uppercase tracking-[0.2em]">
				Học phí
			</h2>

			<div
				className="mt-4 flex flex-wrap gap-3 sm:grid sm:grid-cols-2 sm:gap-4"
				data-testid="student-tuition-stats"
			>
				<MiniStat label="Đã đóng" value={fmtVnd(totalPaid)} />
				<MiniStat label="Còn lại" value={fmtVnd(totalDue)} hot={totalDue > 0} />
			</div>

			<ul className="mt-4">
				{invoices.map((inv) => (
					<li key={inv.id} className="border-border border-t">
						<Link
							to="/tuition/$invoiceId"
							params={{ invoiceId: inv.id }}
							className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-3 transition-colors hover:text-primary focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none sm:flex-nowrap"
						>
							{isSettled(inv) ? (
								<>
									<div className="flex min-w-0 flex-col">
										<span className="font-medium text-foreground text-sm">
											{normalizeInvoiceTypeLabel(inv.type)}
										</span>
									</div>
									<div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 sm:ml-0 sm:flex-none sm:flex-nowrap">
										<span className="whitespace-nowrap font-medium font-mono text-sm tabular-nums">
											{fmtVnd(inv.amount)}
										</span>
										<span className="shrink-0 whitespace-nowrap">
											<Tag success>Đã thanh toán</Tag>
										</span>
									</div>
								</>
							) : (
								<>
									<div className="flex min-w-0 flex-col gap-0.5">
										<span className="font-medium text-foreground text-sm">
											{normalizeInvoiceTypeLabel(inv.type)}
										</span>
										<span className="font-mono text-[11px] text-muted-foreground">
											{inv.due ? `Hạn ${inv.due}` : "Chưa có hạn đóng"}
										</span>
									</div>
									<div className="ml-auto flex min-w-0 max-w-full flex-col items-end gap-0.5 text-right sm:ml-0 sm:flex-none">
										<span className="whitespace-nowrap font-medium font-mono text-sm tabular-nums">
											{fmtVnd(inv.amountDue)}
										</span>
										<span className="font-mono text-[11px] text-muted-foreground tabular-nums">
											{inv.paidAmount > 0
												? `Đã nhận ${fmtVnd(inv.paidAmount)} / ${fmtVnd(inv.amount)}`
												: `Tổng ${fmtVnd(inv.amount)}`}
										</span>
									</div>
								</>
							)}
						</Link>
					</li>
				))}
			</ul>
		</section>
	);
}
