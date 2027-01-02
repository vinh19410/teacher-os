import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Eye } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { BillingTimelineDrawer } from "@/components/debts/billing-timeline-drawer";
import { AddInvoiceModal } from "@/components/modals/add-invoice-modal";
import { RecordPaymentModal } from "@/components/modals/record-payment-modal";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, StatCard } from "@/components/ui/card";
import { ChipFilter } from "@/components/ui/chip-filter";
import { DataTable } from "@/components/ui/data-table";
import { Input, Select } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { PageHead } from "@/components/ui/page-head";
import { cn } from "@/lib/cn";
import { useData } from "@/lib/data-store";
import { initialsFromName } from "@/lib/initials";
import { fmtVND } from "@/lib/mock-data";
import { sendDebtReminders } from "@/lib/repos/payments";
import {
	type DebtFilterStatus,
	type DebtLedgerRow,
	type DebtStatus,
	type DebtsSearch,
	debtLedger,
	formatDue,
	validateDebtsSearch,
} from "@/lib/tuition-from-kernel";
import { useFinanceRouteGuard } from "@/lib/use-finance-route-guard";
import { todayISOVietnam } from "@/lib/week-grid";

export const Route = createFileRoute("/_auth/debts/")({
	validateSearch: validateDebtsSearch,
	component: DebtsRoute,
});

const DEBT_STATUS_FILTERS: ReadonlyArray<{
	label: string;
	id: DebtFilterStatus | undefined;
}> = [
	{ label: "Tất cả", id: undefined },
	{ label: "Quá hạn", id: "overdue" },
	{ label: "Còn nợ / Sắp đến hạn ≤ 7 ngày", id: "due" },
	{ label: "Đã thu đủ", id: "clear" },
];

const CHIP_OPTIONS = DEBT_STATUS_FILTERS.map((f) => f.label);

function buildSearchObj(
	status: DebtFilterStatus | undefined,
	q: string,
	lop: string | undefined,
): DebtsSearch {
	const trimmedQ = q.trim();
	const trimmedLop = lop?.trim() ?? "";
	return {
		...(status ? { status } : {}),
		...(trimmedQ.length > 0 ? { q } : {}),
		...(trimmedLop.length > 0 ? { lop: trimmedLop } : {}),
	};
}

function DebtStatusBadge({ status }: { status: DebtStatus }) {
	if (status === "overdue") {
		return <Badge variant="destructive">Quá hạn</Badge>;
	}
	if (status === "due_soon") {
		return (
			<Badge variant="warn" dot>
				Sắp đến hạn
			</Badge>
		);
	}
	if (status === "due") {
		return (
			<Badge variant="outline" dot>
				Còn nợ
			</Badge>
		);
	}
	return (
		<Badge variant="success" dot>
			Đã thu đủ
		</Badge>
	);
}

/** Người đã sang nơi khác được nói riêng, vì họ không còn là học viên ở đây. */
function headcount(students: number, movedAway: number): string {
	return movedAway > 0
		? `${students} học viên và ${movedAway} người không còn học ở đây`
		: `${students} học viên`;
}

function DebtsRoute() {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { data } = useData();
	const canAccessFinance = useFinanceRouteGuard();
	const rawSearch = Route.useSearch();
	const search = useMemo(
		() => validateDebtsSearch(rawSearch as Record<string, unknown>),
		[rawSearch],
	);

	const [modalOpen, setModalOpen] = useState(false);
	const [payRow, setPayRow] = useState<DebtLedgerRow | null>(null);
	const [timelineStudentId, setTimelineStudentId] = useState<string | null>(
		null,
	);
	const [selectedIds, setSelectedIds] = useState<string[]>([]);
	const [confirmRemindOpen, setConfirmRemindOpen] = useState(false);
	const [sendingReminders, setSendingReminders] = useState(false);
	const [query, setQuery] = useState(() => search.q ?? "");
	const lastEmittedQuery = useRef(query);
	const latestSearchRef = useRef(search);

	useLayoutEffect(() => {
		latestSearchRef.current = search;
	}, [search]);

	// Đồng bộ khi URL đổi từ bên ngoài (Back/Forward, Xóa bộ lọc).
	useEffect(() => {
		const urlQ = search.q ?? "";
		if (urlQ !== lastEmittedQuery.current) {
			lastEmittedQuery.current = urlQ;
			setQuery(urlQ);
		}
	}, [search.q]);

	// Debounce 300ms đẩy từ khóa tìm kiếm lên URL (không chạy lại khi chỉ đổi chip/lớp).
	useEffect(() => {
		const timer = setTimeout(() => {
			if (query === lastEmittedQuery.current) return;
			lastEmittedQuery.current = query;
			const cur = latestSearchRef.current;
			void navigate({
				to: "/debts",
				search: buildSearchObj(cur.status, query, cur.lop),
				replace: true,
			});
		}, 300);
		return () => clearTimeout(timer);
	}, [query, navigate]);

	const today = todayISOVietnam();

	const ledger = useMemo(
		() =>
			debtLedger({
				invoices: data.invoices,
				students: data.students,
				historyStudents: data.historyStudents,
				enrollments: data.enrollments ?? [],
				classes: data.classes,
				todayISO: today,
				classId: search.lop,
				q: query,
				status: search.status,
			}),
		[
			data.invoices,
			data.students,
			data.historyStudents,
			data.enrollments,
			data.classes,
			today,
			search.lop,
			query,
			search.status,
		],
	);

	const chipCounts = useMemo(
		() => ({
			"Tất cả": ledger.counts.all,
			"Quá hạn": ledger.counts.overdue,
			"Còn nợ / Sắp đến hạn ≤ 7 ngày": ledger.counts.due,
			"Đã thu đủ": ledger.counts.clear,
		}),
		[ledger.counts],
	);

	const selectedChipLabel =
		DEBT_STATUS_FILTERS.find((f) => f.id === search.status)?.label ?? "Tất cả";

	const hasActiveFilter =
		search.status !== undefined ||
		Boolean(search.lop) ||
		query.trim().length > 0;

	function handleChipChange(label: string) {
		const found = DEBT_STATUS_FILTERS.find((f) => f.label === label);
		const nextStatus = found?.id;
		lastEmittedQuery.current = query;
		void navigate({
			to: "/debts",
			search: buildSearchObj(nextStatus, query, search.lop),
			replace: true,
		});
	}

	function handleClassChange(nextClassId: string) {
		lastEmittedQuery.current = query;
		void navigate({
			to: "/debts",
			search: buildSearchObj(search.status, query, nextClassId || undefined),
			replace: true,
		});
	}

	function clearFilters() {
		setQuery("");
		lastEmittedQuery.current = "";
		void navigate({
			to: "/debts",
			search: {},
			replace: true,
		});
	}

	const { kpis, rows } = ledger;
	const timelineRow = useMemo(
		() =>
			timelineStudentId
				? (rows.find((r) => r.studentId === timelineStudentId) ?? null)
				: null,
		[rows, timelineStudentId],
	);
	// Người đã sang nơi khác không nhận nhắc học phí nên không chọn được.
	const debtorRows = useMemo(
		() => rows.filter((r) => r.remaining > 0 && !r.movedAway),
		[rows],
	);
	const effectiveSelectedRows = useMemo(
		() => debtorRows.filter((r) => selectedIds.includes(r.studentId)),
		[debtorRows, selectedIds],
	);
	const effectiveSelectedIds = useMemo(
		() => effectiveSelectedRows.map((r) => r.studentId),
		[effectiveSelectedRows],
	);
	const selectedOpenInvoiceCount = useMemo(
		() =>
			effectiveSelectedRows.reduce(
				(acc, r) => acc + r.openInvoiceIds.length,
				0,
			),
		[effectiveSelectedRows],
	);

	function toggleSelectRow(studentId: string) {
		setSelectedIds((prev) =>
			prev.includes(studentId)
				? prev.filter((id) => id !== studentId)
				: [...prev, studentId],
		);
	}

	function toggleSelectAll() {
		if (
			debtorRows.length > 0 &&
			effectiveSelectedIds.length === debtorRows.length
		) {
			setSelectedIds([]);
		} else {
			setSelectedIds(debtorRows.map((r) => r.studentId));
		}
	}

	async function handleConfirmRemind() {
		if (effectiveSelectedIds.length === 0 || sendingReminders) return;
		setSendingReminders(true);
		try {
			const result = await sendDebtReminders({
				studentIds: effectiveSelectedIds,
				classId: search.lop,
			});
			await queryClient.invalidateQueries({
				queryKey: ["kernel", "notification-logs"],
			});
			setSelectedIds([]);
			setConfirmRemindOpen(false);
			const viewAction = {
				label: "Xem nhật ký thông báo",
				onClick: () => {
					void navigate({ to: "/notifications" });
				},
			};
			if (result.queued > 0) {
				const skippedNote =
					result.skipped > 0 ? ` (${result.skipped} đã nhắc hôm nay)` : "";
				toast.success(
					`Đã gửi nhắc học phí cho ${result.queued} hóa đơn${skippedNote}.`,
					{ action: viewAction },
				);
			} else {
				toast.info("Các hóa đơn này đã được gửi nhắc học phí trong hôm nay.", {
					action: viewAction,
				});
			}
		} catch {
			toast.error("Không gửi được nhắc học phí. Vui lòng thử lại.");
		} finally {
			setSendingReminders(false);
		}
	}

	if (!canAccessFinance) return null;

	return (
		<div>
			<div role="status" aria-live="polite" className="sr-only">
				{`Đang hiển thị ${headcount(
					rows.filter((r) => !r.movedAway).length,
					rows.filter((r) => r.movedAway).length,
				)}`}
			</div>

			<PageHead
				kicker="Học phí"
				title="Sổ công nợ học viên"
				action={
					<div className="flex flex-wrap items-center gap-2">
						<Button
							type="button"
							variant="default"
							data-testid="send-debt-reminders"
							disabled={effectiveSelectedIds.length === 0 || sendingReminders}
							onClick={() => setConfirmRemindOpen(true)}
						>
							{`Gửi nhắc học phí (${effectiveSelectedIds.length})`}
						</Button>
						<Button
							variant="outline"
							data-testid="create-invoice"
							onClick={() => setModalOpen(true)}
						>
							+ Tạo khoản thu
						</Button>
					</div>
				}
			/>

			<div
				className="grid grid-cols-1 gap-4 md:grid-cols-3"
				data-testid="debt-kpis"
			>
				<StatCard
					num={fmtVND(kpis.receivable.amount)}
					label="Tổng phải thu kỳ này"
					sub={headcount(kpis.receivable.students, ledger.movedAway.all)}
				/>
				<StatCard
					num={fmtVND(kpis.collected.amount)}
					label="Tổng đã thu"
					sub={`${kpis.collected.students} học viên`}
				/>
				<StatCard
					num={fmtVND(kpis.overdue.amount)}
					label="Tổng còn nợ quá hạn"
					sub={headcount(kpis.overdue.students, ledger.movedAway.overdue)}
					hot={kpis.overdue.amount > 0}
				/>
			</div>

			<Card className="mt-6 flex flex-col gap-4 p-4">
				<div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
					<div className="w-full lg:max-w-xs">
						<Input
							type="text"
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							placeholder="Tìm học viên / SĐT"
							aria-label="Tìm học viên hoặc số điện thoại"
						/>
					</div>

					<div className="flex flex-wrap items-center gap-3">
						<ChipFilter
							ariaLabel="Lọc trạng thái công nợ"
							options={CHIP_OPTIONS}
							value={selectedChipLabel}
							counts={chipCounts}
							onChange={handleChipChange}
						/>

						<div className="w-full sm:w-48">
							<Select
								aria-label="Lọc theo lớp"
								value={search.lop ?? ""}
								onChange={(e) => handleClassChange(e.target.value)}
							>
								<option value="">Tất cả lớp</option>
								{data.classes.map((cls) => (
									<option key={cls.id} value={cls.id}>
										{cls.name}
									</option>
								))}
							</Select>
						</div>

						{hasActiveFilter && (
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={clearFilters}
							>
								Xóa bộ lọc
							</Button>
						)}
					</div>
				</div>
			</Card>

			<div className="mt-6" data-testid="debt-ledger-table">
				{data.invoices.length === 0 && !hasActiveFilter ? (
					<Card
						variant="white"
						className="p-8 text-center"
						data-testid="debts-empty"
					>
						<h2 className="font-semibold text-base">Chưa có khoản thu nào</h2>
						<p className="mx-auto mt-2 max-w-md text-muted-foreground text-sm">
							Bấm "+ Tạo khoản thu" để ghi nhận học phí và theo dõi công nợ lũy
							kế của từng học viên.
						</p>
						<div className="mt-4 flex justify-center">
							<Button variant="outline" onClick={() => setModalOpen(true)}>
								+ Tạo khoản thu
							</Button>
						</div>
					</Card>
				) : rows.length === 0 ? (
					<Card
						variant="white"
						className="p-8 text-center"
						data-testid="debts-filtered-empty"
					>
						<h2 className="font-semibold text-base">
							Không có học viên khớp bộ lọc
						</h2>
						<p className="mx-auto mt-2 max-w-md text-muted-foreground text-sm">
							Thử đổi trạng thái công nợ, chọn lớp khác hoặc xóa từ khóa tìm
							kiếm.
						</p>
						{hasActiveFilter && (
							<div className="mt-4 flex justify-center">
								<Button type="button" variant="outline" onClick={clearFilters}>
									Xóa bộ lọc
								</Button>
							</div>
						)}
					</Card>
				) : (
					<DataTable
						headers={[
							<label
								key="select-all"
								className="-m-2 inline-flex size-8 cursor-pointer items-center justify-center rounded-md align-middle has-[:disabled]:cursor-not-allowed"
							>
								<input
									type="checkbox"
									aria-label="Chọn tất cả học viên đang nợ hiển thị"
									disabled={debtorRows.length === 0}
									checked={
										debtorRows.length > 0 &&
										effectiveSelectedIds.length === debtorRows.length
									}
									onChange={toggleSelectAll}
									className="size-4 cursor-pointer rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-40"
								/>
							</label>,
							"Học viên",
							"Lớp",
							"Phải đóng",
							"Đã thu",
							"Còn nợ",
							"Hạn đóng",
							"Thao tác",
						]}
						emptyMessage="Không có học viên khớp bộ lọc."
						rows={rows.map((row) => ({
							onClick: () =>
								void navigate(
									row.movedAway
										? {
												to: "/tuition/$invoiceId",
												params: { invoiceId: row.openInvoiceIds[0] ?? "" },
											}
										: {
												to: "/students/$studentId",
												params: { studentId: row.studentId },
											},
								),
							cells: [
								row.movedAway ? null : (
									// biome-ignore lint/a11y/noStaticElementInteractions: wrapper chặn click + Enter/Space từ ô checkbox nổi bọt lên <tr>
									<div
										key="sel"
										className="flex items-center"
										onClick={(e) => e.stopPropagation()}
										onKeyDown={(e) => {
											if (e.key === " " || e.key === "Enter") {
												e.stopPropagation();
											}
										}}
									>
										<label className="-m-2 inline-flex size-8 cursor-pointer items-center justify-center rounded-md has-[:disabled]:cursor-not-allowed">
											<input
												type="checkbox"
												aria-label={`Chọn học viên ${row.name}`}
												data-testid={`select-debtor-${row.studentId}`}
												disabled={row.remaining <= 0}
												checked={
													row.remaining > 0 &&
													effectiveSelectedIds.includes(row.studentId)
												}
												onChange={() => toggleSelectRow(row.studentId)}
												className="size-4 cursor-pointer rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-40"
											/>
										</label>
									</div>
								),
								<div key="stu" className="flex items-center gap-2 font-medium">
									<Avatar text={initialsFromName(row.name)} size="sm" />
									<span className={cn(row.movedAway && "whitespace-nowrap")}>
										{row.name}
										{row.movedAway && (
											<span className="block font-normal text-muted-foreground text-xs">
												Không còn học ở đây
											</span>
										)}
									</span>
								</div>,
								<span key="cls" className="text-muted-foreground text-sm">
									{row.classNames.length > 0 ? row.classNames.join(", ") : "—"}
								</span>,
								<span key="due-amt" className="font-mono tabular-nums">
									{fmtVND(row.totalDue)}
								</span>,
								<span key="paid-amt" className="font-mono tabular-nums">
									{fmtVND(row.totalPaid)}
								</span>,
								<span
									key="rem-amt"
									className={cn(
										"font-mono font-semibold tabular-nums",
										row.remaining > 0 && "text-destructive",
									)}
								>
									{fmtVND(row.remaining)}
								</span>,
								<div
									key="due-date"
									className="flex flex-wrap items-center gap-2"
								>
									<span className="font-mono text-muted-foreground text-xs tabular-nums">
										{row.nextDue ? formatDue(row.nextDue) : "—"}
									</span>
									<DebtStatusBadge status={row.status} />
								</div>,
								// biome-ignore lint/a11y/noStaticElementInteractions: wrapper chặn sự kiện click + Enter/Space nổi bọt lên <tr> khi TOS-16/18 gắn nút Thu / (eye)
								<div
									key="act"
									className="flex justify-end gap-1"
									onClick={(e) => e.stopPropagation()}
									onKeyDown={(e) => {
										if (e.key === " " || e.key === "Enter") {
											e.stopPropagation();
										}
									}}
								>
									{row.movedAway && (
										<Link
											to="/tuition/$invoiceId"
											params={{ invoiceId: row.openInvoiceIds[0] ?? "" }}
											aria-label={`Mở hóa đơn của ${row.name}`}
											className={buttonVariants({
												size: "sm",
												variant: "ghost",
											})}
										>
											Mở hóa đơn
										</Link>
									)}
									{row.remaining > 0 && (
										<Button
											size="sm"
											variant="outline"
											data-testid={`record-payment-${row.studentId}`}
											aria-label={`Thu tiền cho ${row.name}`}
											onClick={() => setPayRow(row)}
										>
											Thu
										</Button>
									)}
									<Button
										type="button"
										size="icon-sm"
										variant="ghost"
										data-testid={`billing-timeline-${row.studentId}`}
										aria-label={`Xem dòng thời gian lịch sử hóa đơn & giao dịch của ${row.name}`}
										onClick={() => setTimelineStudentId(row.studentId)}
									>
										<Eye className="size-4" />
									</Button>
								</div>,
							],
						}))}
					/>
				)}
			</div>

			<AddInvoiceModal open={modalOpen} onClose={() => setModalOpen(false)} />
			<RecordPaymentModal
				open={payRow !== null}
				row={payRow}
				onClose={() => setPayRow(null)}
			/>
			<BillingTimelineDrawer
				open={timelineRow !== null}
				row={timelineRow}
				onClose={() => setTimelineStudentId(null)}
			/>
			<Modal
				open={confirmRemindOpen}
				onClose={() => {
					if (!sendingReminders) setConfirmRemindOpen(false);
				}}
				title="Xác nhận gửi nhắc học phí"
				footer={
					<>
						<Button
							type="button"
							variant="outline"
							disabled={sendingReminders}
							onClick={() => setConfirmRemindOpen(false)}
						>
							Hủy
						</Button>
						<Button
							type="button"
							data-testid="confirm-send-debt-reminders"
							disabled={sendingReminders || effectiveSelectedIds.length === 0}
							onClick={() => void handleConfirmRemind()}
						>
							{sendingReminders ? "Đang gửi…" : "Xác nhận gửi"}
						</Button>
					</>
				}
			>
				<p className="text-muted-foreground text-sm">
					{`Gửi nhắc học phí cho ${effectiveSelectedIds.length} học viên (${selectedOpenInvoiceCount} hóa đơn còn nợ)? Hệ thống sẽ phát thông báo qua Email & In-app và ghi vào Nhật ký thông báo.`}
				</p>
			</Modal>
		</div>
	);
}
