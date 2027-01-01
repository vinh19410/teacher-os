import {
	createFileRoute,
	Link,
	notFound,
	useNavigate,
} from "@tanstack/react-router";
import { classTypeUsesBand } from "@teacher-os/api/contracts";
import {
	formatOverallGrade,
	formatOverallGradeBadge,
} from "@teacher-os/api/lib/ielts-band";
import {
	formatObjectiveScore,
	hasValidGradedBand,
	normalizeObjectiveScore,
} from "@teacher-os/api/lib/objective-score";
import { vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { isClassScopedRole } from "@teacher-os/auth/role";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { MessageSquareText } from "lucide-react";
import { useEffect, useState } from "react";
import { QuestionTypeStatsPanel } from "@/components/analytics/question-type-stats-panel";
import {
	parseStatsFilterSearch,
	type QuestionTypeStatsFilterState,
	type QuestionTypeStatsSearchParams,
	resolveStatsFilterState,
	serializeStatsFilterSearch,
} from "@/components/analytics/question-type-stats-search";
import {
	fmtDue,
	fmtDueDisplay,
	studentSubmissionStatus,
} from "@/components/assignments/assignment-status";
import { StatusTag } from "@/components/assignments/status-tag";
import { PlacementSubmissionPanel } from "@/components/leads/placement-submission-panel";
import { CreateReportModal } from "@/components/modals/create-report-modal";
import { PaymentStatusBadge } from "@/components/students/payment-status-badge";
import { TemplateComposerModal } from "@/components/templates/template-composer-modal";
import { InvoiceStatusCell } from "@/components/tuition/invoice-status-cell";
import { StudentTuitionSummary } from "@/components/tuition/student-tuition-summary";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { PageHead } from "@/components/ui/page-head";
import { Tabs } from "@/components/ui/tabs";
import { Tag } from "@/components/ui/tag";
import { useData } from "@/lib/data-store";
import { PARENT_REPORTS_ENABLED } from "@/lib/features";
import { invoiceCode, invoiceType } from "@/lib/format-invoice";
import { formatStudentTarget } from "@/lib/format-student-target";
import { averageBand, classMeta, fmtVND } from "@/lib/mock-data";
import { classesByStudent } from "@/lib/repos/enrollments";
import {
	type StudentAssignmentRow,
	studentAssignmentRows,
} from "@/lib/repos/student-assignments";
import { useStudents } from "@/lib/repos/use-students";
import {
	effectiveInvoiceStatus,
	studentTuitionSummary,
} from "@/lib/tuition-from-kernel";

export type StudentDetailTab =
	| "profile"
	| "history"
	| "tuition"
	| "assign"
	| "stats";

export type StudentDetailSearch = {
	tab?: StudentDetailTab;
} & QuestionTypeStatsSearchParams;

export function validateStudentDetailSearch(
	input: Record<string, unknown>,
): StudentDetailSearch {
	const tab =
		input.tab === "profile" ||
		input.tab === "history" ||
		input.tab === "tuition" ||
		input.tab === "assign" ||
		input.tab === "stats"
			? input.tab
			: undefined;
	if (tab === "stats") {
		return {
			tab,
			...parseStatsFilterSearch(input),
		};
	}
	return { tab };
}

export const Route = createFileRoute("/_auth/students/$studentId")({
	validateSearch: validateStudentDetailSearch,
	component: StudentDetailRoute,
	notFoundComponent: () => (
		<Card variant="white" className="mx-auto mt-16 max-w-md text-center">
			<h1 className="font-semibold text-xl tracking-[-0.02em]">
				Không tìm thấy học viên
			</h1>
			<p className="mt-2 text-muted-foreground text-sm">
				Học viên này không tồn tại hoặc dữ liệu demo đã được reset.
			</p>
			<Link
				to="/students"
				className={backButtonVariants({ className: "mt-4" })}
			>
				<BackButtonIcon />
				Về danh sách học viên
			</Link>
		</Card>
	),
});

const STATUS_LABEL: Record<string, string> = {
	completed: "Đã học",
	upcoming: "Sắp tới",
	cancelled: "Đã hủy",
	absent: "Vắng",
};
const STATUS_VARIANT: Record<
	string,
	"success" | "accent" | "muted" | "danger"
> = {
	completed: "success",
	upcoming: "accent",
	cancelled: "muted",
	absent: "danger",
};

/** Cells tab Bài tập theo nhánh kind: class row hiển thị plain text, điểm tự
 * chấm X/Y hoặc Band đã chấm (khớp /teacher/grading) và StatusTag; grading row
 * giữ hành vi legacy cũ. */
function assignmentRowCells(
	row: StudentAssignmentRow,
	todayVN: string,
	nowMs: number,
) {
	if (row.kind === "class") {
		const graded = hasValidGradedBand(row);
		const isComm100 = graded && row.gradeScale === "communication_100";
		const showBand =
			!isComm100 && (row.classType == null || classTypeUsesBand(row.classType));
		const showScore = isComm100 || (graded && showBand);
		const gradeBadgeText = graded
			? isComm100
				? formatOverallGradeBadge(row.band, "communication_100")
				: formatOverallGradeBadge(row.band, "ielts")
			: "";
		const gradeSingleText = graded
			? isComm100
				? formatOverallGrade(row.band, "communication_100")
				: formatOverallGrade(row.band, "ielts")
			: "";
		const objective = normalizeObjectiveScore(
			row.correctCount,
			row.totalQuestions,
		);
		const status = studentSubmissionStatus(
			{ submittedAt: row.submittedAt },
			row.due,
			todayVN,
			{ dueAt: row.dueAt, nowMs },
		);
		const effectiveStatus =
			row.submitted && row.submittedAt === null
				? { label: "Đã nộp" as const, tone: "ok" as const }
				: row.examLocked
					? { label: "Chưa mở" as const, tone: "neutral" as const }
					: status;
		const scoreCell =
			showScore && objective !== null ? (
				<span className="font-semibold text-primary tabular-nums">
					{`${gradeBadgeText} · ${formatObjectiveScore(objective)}`}
				</span>
			) : showScore ? (
				<span className="font-semibold text-primary tabular-nums">
					{gradeSingleText}
				</span>
			) : objective !== null ? (
				<span className="font-semibold text-primary tabular-nums">
					{formatObjectiveScore(objective)}
				</span>
			) : (
				"—"
			);
		const statusCell = graded ? (
			<StatusTag tone="ok">Đã chấm</StatusTag>
		) : objective !== null && !row.hasGradableTask ? (
			effectiveStatus.label === "Đã nộp · trễ hạn" ? (
				<StatusTag tone="warn">Tự chấm · trễ hạn</StatusTag>
			) : (
				<StatusTag tone="ok">Tự chấm</StatusTag>
			)
		) : (
			<StatusTag tone={effectiveStatus.tone}>{effectiveStatus.label}</StatusTag>
		);
		return [
			<div className="flex flex-col gap-0.5">
				<span className="font-medium text-foreground">{row.title}</span>
				{row.className !== "" && (
					<span className="text-muted-foreground text-xs">{row.className}</span>
				)}
			</div>,
			row.typeLabel ?? "—",
			fmtDueDisplay(row.due, row.dueAt),
			scoreCell,
			statusCell,
			row.attemptId ? (
				<span className="whitespace-nowrap font-medium text-primary text-xs">
					{row.gradable || graded
						? graded
							? "Xem / sửa điểm"
							: "Chấm bài"
						: "Xem bài làm"}
				</span>
			) : (
				""
			),
		];
	}
	return [
		<Link
			to="/assignments/$assignmentId"
			params={{ assignmentId: row.id }}
			className="font-medium text-primary hover:text-primary"
		>
			{row.title}
		</Link>,
		row.typeLabel ?? "—",
		row.due === "" ? "—" : fmtDue(row.due),
		row.scores ? (
			<span className="font-semibold text-primary tabular-nums">
				{averageBand(row.scores).toFixed(1)}
			</span>
		) : (
			"—"
		),
		row.gradingStatus === "graded"
			? "Đã chấm"
			: row.gradingStatus === "late"
				? "Trễ"
				: "Chưa nộp",
		"",
	];
}

function StudentDetailRoute() {
	const { studentId } = Route.useParams();
	const search = Route.useSearch();
	const navigate = useNavigate();
	const { studentById } = useStudents();
	const { data, refresh } = useData();
	const student = studentById(studentId);
	const [tab, setTab] = useState<string>(() => search.tab ?? "profile");
	const [statsFilters, setStatsFilters] =
		useState<QuestionTypeStatsFilterState>(() =>
			resolveStatsFilterState(search, { mode: "all" }),
		);
	const [reportOpen, setReportOpen] = useState(false);
	const [templateModalOpen, setTemplateModalOpen] = useState(false);

	useEffect(() => {
		if (search.tab) {
			setTab(search.tab);
		}
		if (search.tab === "stats") {
			setStatsFilters(resolveStatsFilterState(search, { mode: "all" }));
		}
	}, [search]);

	const handleTabChange = (nextTab: string) => {
		setTab(nextTab);
		if (nextTab === "stats") {
			void navigate({
				to: "/students/$studentId",
				params: { studentId },
				search: {
					tab: "stats",
					...serializeStatsFilterSearch(statsFilters, { defaultMode: "all" }),
				},
				replace: true,
				resetScroll: false,
			});
			return;
		}
		void navigate({
			to: "/students/$studentId",
			params: { studentId },
			search: nextTab === "profile" ? {} : { tab: nextTab as StudentDetailTab },
			replace: true,
			resetScroll: false,
		});
	};

	const handleStatsFiltersChange = (next: QuestionTypeStatsFilterState) => {
		setStatsFilters(next);
		void navigate({
			to: "/students/$studentId",
			params: { studentId },
			search: {
				tab: "stats",
				...serializeStatsFilterSearch(next, { defaultMode: "all" }),
			},
			replace: true,
			resetScroll: false,
		});
	};

	if (!student) {
		throw notFound();
	}

	const zaloDigits = (student.zalo ?? "").replace(/\D+/g, "");
	const phoneDigits = (student.phone ?? "").replace(/\D+/g, "");
	const zaloTarget = zaloDigits.length >= 9 ? zaloDigits : phoneDigits;
	const canMessageZalo = zaloTarget.length >= 9;
	const lessons = data.lessons.filter((l) => l.sid === studentId);
	const invoices = data.invoices.filter((i) => i.sid === studentId);
	const assignments = studentAssignmentRows(data, studentId);
	const nowMs = Date.now();
	const todayVN = vietnamTodayISO(new Date(nowMs));
	const studentClasses = classesByStudent(data, studentId);
	const canAccessFinance = data.viewer?.canAccessFinance ?? true;
	const isClassScoped = isClassScopedRole(data.viewer?.role);
	// Giáo viên đứng lớp chỉ biết đã đóng hay chưa; nhãn đó nằm cạnh tên lớp.
	const activeTab = isClassScoped && tab === "tuition" ? "profile" : tab;
	const paymentStatusByClass = new Map(
		data.enrollments
			.filter((e) => e.studentId === studentId && e.status !== "removed")
			.map((e) => [e.classId, e.paymentStatus]),
	);
	const defaultClassId =
		studentClasses.find(
			(c) => c.status === "active" && c.enrollmentStatus === "active",
		)?.id ??
		studentClasses.find((c) => c.status === "active")?.id ??
		studentClasses[0]?.id;
	const openStudentInvoices = canAccessFinance
		? [...invoices]
				.filter((inv) => effectiveInvoiceStatus(inv, todayVN) !== "paid")
				.sort((a, b) => {
					const sa = effectiveInvoiceStatus(a, todayVN);
					const sb = effectiveInvoiceStatus(b, todayVN);
					const weight = (st: string) =>
						st === "overdue" ? 0 : st === "unpaid" ? 1 : 2;
					const diff = weight(sa) - weight(sb);
					return diff !== 0 ? diff : b.createdAt - a.createdAt;
				})
		: [];
	const defaultInvoiceId = canAccessFinance
		? (openStudentInvoices[0]?.id ?? invoices[0]?.id)
		: undefined;

	return (
		<div>
			<Link
				to="/students"
				className={backButtonVariants({ className: "mb-4" })}
			>
				<BackButtonIcon />
				Học viên
			</Link>
			<PageHead
				kicker={
					<span className="flex flex-wrap items-center gap-x-3 gap-y-1">
						<span>
							{student.phone
								? `${student.phone} · Zalo: ${student.zalo || student.phone}`
								: "Chưa có SĐT"}
						</span>
						<span>
							{student.email
								? `Email: ${student.email}`
								: "Chưa có email (chưa liên kết Portal)"}
						</span>
						<span>{formatStudentTarget(student)}</span>
						{student.examDate && <span>Thi: {student.examDate}</span>}
					</span>
				}
				title={
					<span className="flex items-center gap-4">
						<span aria-hidden="true">
							<Avatar text={student.avatar} size="lg" />
						</span>
						{student.name}
					</span>
				}
				lead={
					student.tags.length > 0 ? (
						<span className="flex flex-wrap gap-1">
							{student.tags.map((t) => (
								<Tag key={t}>{t}</Tag>
							))}
						</span>
					) : undefined
				}
				action={
					<>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => setTemplateModalOpen(true)}
							data-testid="student-open-template-btn"
						>
							<MessageSquareText aria-hidden="true" className="h-4 w-4" />
							Soạn tin mẫu
						</Button>
						<Button
							variant="outline"
							size="sm"
							disabled={!canMessageZalo}
							aria-label={
								canMessageZalo
									? "Nhắn Zalo"
									: "Nhắn Zalo — chưa có số điện thoại"
							}
							title={
								canMessageZalo
									? "Nhắn Zalo"
									: "Chưa có số điện thoại để nhắn Zalo"
							}
							onClick={() => {
								if (!canMessageZalo) return;
								window.open(
									`https://zalo.me/${zaloTarget}`,
									"_blank",
									"noopener,noreferrer",
								);
							}}
						>
							Nhắn Zalo
						</Button>
						{PARENT_REPORTS_ENABLED && (
							<Button size="sm" onClick={() => setReportOpen(true)}>
								Tạo báo cáo
							</Button>
						)}
					</>
				}
			/>

			<Tabs
				tabs={[
					{ id: "profile", label: "Hồ sơ" },
					{ id: "history", label: "Lịch sử buổi" },
					...(isClassScoped ? [] : [{ id: "tuition", label: "Học phí" }]),
					{ id: "assign", label: "Bài tập" },
					{
						id: "stats",
						label: "Thống kê dạng bài",
						testId: "student-tab-stats",
					},
				]}
				active={activeTab}
				onChange={handleTabChange}
			/>

			{activeTab === "profile" && (
				<div className="flex flex-col gap-5">
					<div className="grid grid-cols-2 gap-5 max-app:grid-cols-1">
						<Card variant="white">
							<div className="mb-3 text-muted-foreground text-sm">Lớp học</div>
							{studentClasses.length > 0 ? (
								<div className="flex flex-col gap-4">
									{studentClasses.map((c) => (
										<div key={c.id}>
											<div className="flex items-center gap-2">
												<Link
													to="/classes/$classId"
													params={{ classId: c.id }}
													className="font-medium text-primary hover:text-primary"
												>
													{c.name}
												</Link>
												{c.enrollmentStatus === "invited" && (
													<Badge
														variant="warn"
														className="px-1.5 py-0 text-[10px]"
													>
														Đã mời
													</Badge>
												)}
												{c.status === "paused" && (
													<Badge
														variant="muted"
														className="px-1.5 py-0 text-[10px]"
													>
														Tạm dừng
													</Badge>
												)}
											</div>
											<div className="mt-1 text-muted-foreground text-xs">
												{classMeta(c)}
											</div>
											{paymentStatusByClass.get(c.id) && (
												<div className="mt-1.5">
													<PaymentStatusBadge
														status={paymentStatusByClass.get(c.id)}
													/>
												</div>
											)}
										</div>
									))}
								</div>
							) : (
								<p className="text-muted-foreground text-sm">
									Chưa tham gia lớp học nào.
								</p>
							)}
						</Card>
						<Card variant="white">
							<div className="mb-3 text-muted-foreground text-sm">
								Điểm đầu vào
							</div>
							<p
								data-testid="student-entry-score"
								className="mb-5 font-medium text-sm"
							>
								{student.entryScore || "Chưa có"}
							</p>
							<div className="mb-3 text-muted-foreground text-sm">
								Phụ huynh
							</div>
							<div className="flex flex-col gap-4">
								<div className="flex items-center justify-between">
									<span className="text-muted-foreground text-xs">Tên</span>
									<span className="font-medium text-sm">
										{student.parent.name}
									</span>
								</div>
								<div className="flex items-center justify-between">
									<span className="text-muted-foreground text-xs">SĐT</span>
									<span className="text-muted-foreground">
										{student.parent.phone}
									</span>
								</div>
							</div>
							<div className="mt-5 mb-3 text-muted-foreground text-sm">
								Ghi chú nội bộ
							</div>
							<p className="rounded-sm bg-muted/40 p-3 text-foreground text-sm leading-[1.5]">
								{student.notes}
							</p>
						</Card>
					</div>
					<Card
						variant="white"
						data-testid="student-placement-section"
						role="region"
						aria-label="Bài kiểm tra đầu vào"
					>
						<PlacementSubmissionPanel
							studentId={student.id}
							onGraded={() => {
								void refresh();
							}}
							emptyFallback={
								<div className="space-y-3">
									<h3 className="font-semibold text-base text-foreground tracking-tight">
										Bài kiểm tra đầu vào
									</h3>
									<div
										data-testid="student-placement-empty"
										className="space-y-1 rounded-lg border border-border border-dashed px-4 py-6 text-center"
									>
										<p className="font-medium text-foreground text-sm">
											Học viên chưa nộp bài kiểm tra đầu vào.
										</p>
										<p className="text-muted-foreground text-sm">
											Kết quả và form chấm Writing, Speaking sẽ hiện ở đây sau
											khi học viên nộp bài.
										</p>
									</div>
								</div>
							}
						/>
					</Card>
				</div>
			)}

			{activeTab === "history" && (
				<Card variant="white" className="p-0">
					<DataTable
						headers={["Thứ", "Giờ", "Loại", "Chủ đề", "Trạng thái"]}
						rows={lessons.map((l) => ({
							cells: [
								`Thứ ${l.day + 1}`,
								l.time,
								l.type,
								l.topic,
								<Badge key={l.id} variant={STATUS_VARIANT[l.status]}>
									{STATUS_LABEL[l.status]}
								</Badge>,
							],
						}))}
					/>
				</Card>
			)}

			{activeTab === "tuition" && (
				<>
					<StudentTuitionSummary
						summary={studentTuitionSummary(
							studentId,
							data.classes,
							data.enrollments,
							data.invoices,
						)}
					/>
					<Card variant="white" className="p-0">
						<DataTable
							headers={["Mã", "Loại", "Số tiền", "Ngày", "Trạng thái"]}
							rows={invoices.map((inv) => {
								// #322 — "Quá hạn" suy ra từ `due`, cùng helper với roster.
								const status = effectiveInvoiceStatus(inv, todayVN);
								return {
									// #345 — click/Enter trên dòng mở trang chi tiết hóa đơn.
									onClick: () =>
										navigate({
											to: "/tuition/$invoiceId",
											params: { invoiceId: inv.id },
											search: {},
										}),
									cells: [
										invoiceCode(inv.id),
										invoiceType(inv.type),
										<span key={inv.id} className="text-muted-foreground">
											{fmtVND(inv.amount)}
										</span>,
										inv.date,
										<InvoiceStatusCell
											key={`${inv.id}-b`}
											invoice={inv}
											status={status}
										/>,
									],
								};
							})}
						/>
					</Card>
				</>
			)}

			{activeTab === "assign" && (
				<Card variant="white" className="p-0">
					<DataTable
						headers={["Bài tập", "Loại", "Hạn", "Điểm", "Trạng thái", ""]}
						rows={assignments.map((row) => ({
							onClick:
								row.kind === "class" && row.attemptId
									? () => {
											void navigate({
												to: "/grading/$attemptId",
												params: { attemptId: row.attemptId as string },
												search: { from: "student" },
											});
										}
									: undefined,
							cells: assignmentRowCells(row, todayVN, nowMs),
						}))}
					/>
				</Card>
			)}

			{activeTab === "stats" && (
				<QuestionTypeStatsPanel
					scope={{ kind: "student", studentId: student.id }}
					filters={statsFilters}
					onFiltersChange={handleStatsFiltersChange}
					returnSource="student-stats"
				/>
			)}

			{PARENT_REPORTS_ENABLED && (
				<CreateReportModal
					key={student.id}
					open={reportOpen}
					onClose={() => setReportOpen(false)}
					defaultStudentId={student.id}
				/>
			)}
			{templateModalOpen && (
				<TemplateComposerModal
					key={student.id}
					open
					onClose={() => setTemplateModalOpen(false)}
					initialCategory="feedback"
					initialStudentId={student.id}
					initialClassId={defaultClassId}
					initialInvoiceId={defaultInvoiceId}
				/>
			)}
		</div>
	);
}
