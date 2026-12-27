import { invoice } from "@teacher-os/db/schema/invoice";
import { sql } from "drizzle-orm";
import type { Db } from "../../app";
import { recomputedPayment } from "../payments/recompute-invoice";
import type { MergeStatement } from "./ledger-statements";
import { constant } from "./sql-constant";
import { paymentIsWrong } from "./watched-cells";

/** Giao dịch có thể đã ghi trước khi lô bắt đầu mà hóa đơn tính lại sau khi lô xong. */
const EARLIER_MS = 600_000;

/**
 * Tính lại hóa đơn của những giao dịch được ghi quanh lúc chuyển. Webhook đọc hóa
 * đơn ở nơi cũ, lô chuyển hóa đơn đi, rồi webhook mới ghi tiền: hóa đơn sẽ vẫn là
 * chưa đóng, và webhook gửi lại thì bị bỏ qua vì giao dịch đã có.
 *
 * `transactionsIn`: nơi còn giữ giao dịch ghi muộn. `invoicesIn`: nơi hóa đơn đã tới.
 */
export function recomputeSweptInvoices(
	db: Db,
	batchId: string,
	{
		transactionsIn,
		invoicesIn,
	}: { transactionsIn: string; invoicesIn: string },
): MergeStatement {
	return {
		purpose: "write",
		table: "invoice",
		query: db
			.update(invoice)
			.set(recomputedPayment())
			.where(
				sql`${invoice.orgId} = ${invoicesIn} AND ${invoice.id} IN (
					SELECT p.invoice_id FROM payment_transaction p
					WHERE p.match_status = 'matched' AND p.invoice_id <> '' AND (
						p.org_id = ${constant(transactionsIn)}
						OR (p.org_id = ${constant(invoicesIn)} AND p.created_at >= (SELECT coalesce(b.rolled_back_at, b.applied_at) - ${EARLIER_MS} FROM org_merge_batch b WHERE b.id = ${batchId}))
					)
				) AND ${paymentIsWrong}`,
			),
	};
}
