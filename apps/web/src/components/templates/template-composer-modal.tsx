import { useQuery } from "@tanstack/react-query";
import type { PaymentInstructions } from "@teacher-os/api/contracts";
import {
	MESSAGE_TEMPLATE_CATEGORIES,
	MESSAGE_TEMPLATE_CATEGORY_LABELS,
	MESSAGE_TEMPLATE_VARIABLE_MAP,
	type MessageTemplateCategory,
	type MessageTemplateDto,
	renderMessageTemplate,
} from "@teacher-os/api/message-template-contracts";
import {
	AlertTriangle,
	Check,
	Copy,
	ExternalLink,
	RotateCcw,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ChipFilter } from "@/components/ui/chip-filter";
import { Field, Select, Textarea } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { resolveClassSessions, sessionLessonInfo } from "@/lib/class-sessions";
import { cn } from "@/lib/cn";
import { useData } from "@/lib/data-store";
import { invoiceCode } from "@/lib/format-invoice";
import { fmtVND } from "@/lib/mock-data";
import { messageTemplatesQueryOptions } from "@/lib/repos/message-templates";
import { invoicePaymentQueryOptions } from "@/lib/repos/payments";
import {
	buildStudentZaloHref,
	buildTemplateContextVariables,
	copyTextToClipboard,
	type TemplateContextAssignmentItem,
} from "@/lib/template-context";
import { effectiveInvoiceStatus } from "@/lib/tuition-from-kernel";
import { useTemplatePermissions } from "@/lib/use-template-permissions";
import { formatDayMonth, todayISOVietnam } from "@/lib/week-grid";

const COPY_FEEDBACK_DURATION_MS = 2000;

export interface TemplateSessionContext {
	classId: string;
	dateISO: string;
	timeRange: string;
	topic: string | null;
	objectives: string | null;
	assignments: readonly TemplateContextAssignmentItem[];
	joinUrl: string | null;
	students: Array<{ id: string; name: string; phone: string; zalo: string }>;
}

export interface TemplateComposerModalProps {
	open: boolean;
	onClose: () => void;
	initialTemplateId?: string;
	initialCategory?: MessageTemplateCategory;
	lockedCategory?: MessageTemplateCategory;
	lockedInvoice?: boolean;
	initialStudentId?: string;
	initialClassId?: string;
	initialInvoiceId?: string;
	prefetchedPayment?: PaymentInstructions & { payToken?: string };
	prefetchedPayLink?: string;
	sessionContext?: TemplateSessionContext;
}

export function TemplateComposerModal({
	open,
	onClose,
	initialTemplateId,
	initialCategory = "feedback",
	lockedCategory,
	lockedInvoice = false,
	initialStudentId,
	initialClassId,
	initialInvoiceId,
	prefetchedPayment,
	prefetchedPayLink,
	sessionContext,
}: TemplateComposerModalProps) {
	const { data } = useData();
	const { canAccessFinance } = useTemplatePermissions();

	const allowedCategories = useMemo(() => {
		if (lockedCategory) {
			if (lockedCategory === "tuition" && !canAccessFinance) {
				return ["feedback"] as MessageTemplateCategory[];
			}
			return [lockedCategory];
		}
		return MESSAGE_TEMPLATE_CATEGORIES.filter(
			(cat) => canAccessFinance || cat !== "tuition",
		);
	}, [lockedCategory, canAccessFinance]);

	const resolvedInitialCategory: MessageTemplateCategory =
		allowedCategories.includes(initialCategory)
			? initialCategory
			: (allowedCategories[0] ?? "feedback");

	const [activeCategory, setActiveCategory] = useState<MessageTemplateCategory>(
		resolvedInitialCategory,
	);
	const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
		initialTemplateId ?? "",
	);
	const [selectedStudentId, setSelectedStudentId] = useState<string>(
		initialStudentId ?? "",
	);
	const [selectedClassId, setSelectedClassId] = useState<string>(
		sessionContext?.classId ?? initialClassId ?? "",
	);
	const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>(
		initialInvoiceId ?? "",
	);
	const [selectedSessionDateISO, setSelectedSessionDateISO] = useState<string>(
		sessionContext?.dateISO ?? "",
	);
	const [draftText, setDraftText] = useState("");
	const [isManualEdit, setIsManualEdit] = useState(false);
	const [copied, setCopied] = useState(false);
	const [copyLiveMessage, setCopyLiveMessage] = useState("");

	const mountedRef = useRef(true);
	const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			if (copyTimerRef.current !== null) {
				clearTimeout(copyTimerRef.current);
				copyTimerRef.current = null;
			}
		};
	}, []);

	// Sync initial state when modal opens
	const wasOpenRef = useRef(false);
	useEffect(() => {
		const justOpened = open && !wasOpenRef.current;
		wasOpenRef.current = open;
		if (!justOpened) return;
		setActiveCategory(resolvedInitialCategory);
		setSelectedTemplateId(initialTemplateId ?? "");
		setSelectedStudentId(initialStudentId ?? "");
		setSelectedClassId(sessionContext?.classId ?? initialClassId ?? "");
		setSelectedInvoiceId(initialInvoiceId ?? "");
		setSelectedSessionDateISO(sessionContext?.dateISO ?? "");
		setIsManualEdit(false);
		setCopied(false);
		setCopyLiveMessage("");
	}, [
		open,
		resolvedInitialCategory,
		initialTemplateId,
		initialStudentId,
		initialClassId,
		initialInvoiceId,
		sessionContext,
	]);

	// Lazy fetch templates ONLY when modal is open
	const templatesQuery = useQuery({
		...messageTemplatesQueryOptions(),
		enabled: open,
	});

	const allTemplates = templatesQuery.data?.items ?? [];
	const categoryTemplates = useMemo(
		() =>
			allTemplates.filter(
				(t) =>
					t.category === activeCategory &&
					(canAccessFinance || t.category !== "tuition"),
			),
		[allTemplates, activeCategory, canAccessFinance],
	);

	const selectedTemplate: MessageTemplateDto | null = useMemo(() => {
		if (categoryTemplates.length === 0) return null;
		const exact = categoryTemplates.find((t) => t.id === selectedTemplateId);
		return exact ?? categoryTemplates[0] ?? null;
	}, [categoryTemplates, selectedTemplateId]);

	const students = data.students ?? [];
	const classes = data.classes ?? [];
	const invoices = canAccessFinance ? (data.invoices ?? []) : [];
	const syllabi = data.syllabi ?? [];
	const lessons = data.lessons ?? [];
	const classSessions = data.classSessions ?? [];
	const classAssignments = data.classAssignments ?? [];
	const sessionMeetings = data.sessionMeetings ?? [];

	const selectedStudent = useMemo(
		() => students.find((s) => s.id === selectedStudentId) ?? null,
		[students, selectedStudentId],
	);
	const selectedClass = useMemo(
		() => classes.find((c) => c.id === selectedClassId) ?? null,
		[classes, selectedClassId],
	);

	// Filter invoices by student (when student picked) and sort open/overdue first
	const candidateInvoices = useMemo(() => {
		if (!canAccessFinance) return [];
		const todayVN = todayISOVietnam();
		const filtered = selectedStudentId
			? invoices.filter((inv) => inv.sid === selectedStudentId)
			: invoices;
		return [...filtered].sort((a, b) => {
			const sa = effectiveInvoiceStatus(a, todayVN);
			const sb = effectiveInvoiceStatus(b, todayVN);
			const weight = (st: string) =>
				st === "overdue" ? 0 : st === "unpaid" ? 1 : 2;
			const diff = weight(sa) - weight(sb);
			if (diff !== 0) return diff;
			return b.createdAt - a.createdAt;
		});
	}, [canAccessFinance, invoices, selectedStudentId]);

	const effectiveInvoiceId = useMemo(() => {
		if (!canAccessFinance || activeCategory !== "tuition") return "";
		if (
			selectedInvoiceId &&
			candidateInvoices.some((inv) => inv.id === selectedInvoiceId)
		) {
			return selectedInvoiceId;
		}
		return candidateInvoices[0]?.id ?? "";
	}, [canAccessFinance, activeCategory, selectedInvoiceId, candidateInvoices]);

	const selectedInvoice = useMemo(
		() => invoices.find((inv) => inv.id === effectiveInvoiceId) ?? null,
		[invoices, effectiveInvoiceId],
	);

	// Auto-resolve student from selected invoice if student wasn't explicitly picked
	const resolvedStudent = useMemo(() => {
		if (selectedStudent) return selectedStudent;
		if (selectedInvoice) {
			return students.find((s) => s.id === selectedInvoice.sid) ?? null;
		}
		return null;
	}, [selectedStudent, selectedInvoice, students]);

	// Only reuse prefetchedPayment when selected invoice matches initialInvoiceId
	const isPrefetchedInvoiceActive =
		Boolean(prefetchedPayment) &&
		Boolean(effectiveInvoiceId) &&
		effectiveInvoiceId === initialInvoiceId;

	// Lazy payment instructions query (NO refetchInterval to avoid duplicate polling)
	const paymentQuery = useQuery({
		...invoicePaymentQueryOptions(effectiveInvoiceId || "none"),
		enabled:
			open &&
			canAccessFinance &&
			activeCategory === "tuition" &&
			Boolean(effectiveInvoiceId) &&
			!isPrefetchedInvoiceActive,
		staleTime: 30_000,
	});

	const effectivePayment = isPrefetchedInvoiceActive
		? prefetchedPayment
		: paymentQuery.data;
	const effectivePayLink = isPrefetchedInvoiceActive
		? (prefetchedPayLink ?? "")
		: paymentQuery.data?.payToken && typeof window !== "undefined"
			? `${window.location.origin}/pay/${paymentQuery.data.payToken}`
			: "";

	// Session picker options when opened outside ClassSessionsSection (e.g. from /templates)
	const resolvedClassSessionList = useMemo(() => {
		if (sessionContext || !selectedClass || activeCategory !== "daily_lesson") {
			return [];
		}
		const sy =
			syllabi.find((item) => item.id === selectedClass.syllabusId) ?? null;
		const classLessons = lessons.filter((l) => l.classId === selectedClass.id);
		const classItems = classSessions.filter(
			(cs) => cs.classId === selectedClass.id,
		);
		const { sessions } = resolveClassSessions({
			cls: selectedClass,
			lessons: classLessons,
			syllabus: sy,
			classSessions: classItems,
		});
		return (sessions ?? []).filter((s) => {
			const hasHoliday = s.rows.some((r) => r.status === "holiday");
			const allCancelled =
				s.rows.length > 0 && s.rows.every((r) => r.status === "cancelled");
			return !hasHoliday && !allCancelled;
		});
	}, [
		sessionContext,
		selectedClass,
		activeCategory,
		syllabi,
		lessons,
		classSessions,
	]);

	const activeDerivedSession = useMemo(() => {
		if (resolvedClassSessionList.length === 0) return null;
		return (
			resolvedClassSessionList.find(
				(s) => s.dateISO === selectedSessionDateISO,
			) ??
			resolvedClassSessionList[0] ??
			null
		);
	}, [resolvedClassSessionList, selectedSessionDateISO]);

	const derivedSessionDetails = useMemo(() => {
		if (sessionContext) {
			return {
				dateISO: sessionContext.dateISO,
				timeRange: sessionContext.timeRange,
				topic: sessionContext.topic,
				objectives: sessionContext.objectives,
				assignments: sessionContext.assignments,
				joinUrl: sessionContext.joinUrl,
			};
		}
		if (!activeDerivedSession || !selectedClass) {
			return null;
		}
		const sy =
			syllabi.find((item) => item.id === selectedClass.syllabusId) ?? null;
		const info = sessionLessonInfo(activeDerivedSession, sy);
		const matchedAssignments = classAssignments
			.filter(
				(ca) =>
					ca.classId === selectedClass.id &&
					ca.sessionDate === activeDerivedSession.dateISO,
			)
			.map((ca) => ({ title: ca.title, due: ca.due }));
		const meeting = sessionMeetings.find(
			(m) =>
				m.classId === selectedClass.id &&
				m.date === activeDerivedSession.dateISO,
		);
		const joinUrl =
			activeDerivedSession.zoom?.trim() ||
			activeDerivedSession.rows.find((r) => r.zoom?.trim())?.zoom?.trim() ||
			meeting?.joinUrl?.trim() ||
			"";
		return {
			dateISO: activeDerivedSession.dateISO,
			timeRange: activeDerivedSession.time,
			topic: info.title ?? "",
			objectives: info.objectives ?? "",
			assignments: matchedAssignments,
			joinUrl,
		};
	}, [
		sessionContext,
		activeDerivedSession,
		selectedClass,
		syllabi,
		classAssignments,
		sessionMeetings,
	]);

	const contextValues = useMemo(
		() =>
			buildTemplateContextVariables({
				student: resolvedStudent,
				cls: selectedClass,
				invoice: selectedInvoice,
				payment: effectivePayment,
				payLink: effectivePayLink,
				sessionDateISO: derivedSessionDetails?.dateISO ?? null,
				sessionTimeRange: derivedSessionDetails?.timeRange ?? null,
				sessionTopic: derivedSessionDetails?.topic ?? null,
				sessionObjectives: derivedSessionDetails?.objectives ?? null,
				sessionAssignments: derivedSessionDetails?.assignments,
				sessionJoinUrl: derivedSessionDetails?.joinUrl ?? null,
				origin:
					typeof window !== "undefined" ? window.location.origin : undefined,
				defaultClassWideGreeting:
					activeCategory === "daily_lesson" && !resolvedStudent
						? "các bạn"
						: "",
			}),
		[
			resolvedStudent,
			selectedClass,
			selectedInvoice,
			effectivePayment,
			effectivePayLink,
			derivedSessionDetails,
			activeCategory,
		],
	);

	const rendered = useMemo(() => {
		if (!selectedTemplate) {
			return { text: "", missingKeys: [] as string[] };
		}
		return renderMessageTemplate(selectedTemplate.body, contextValues);
	}, [selectedTemplate, contextValues]);

	// Keep editable preview synced unless teacher manually edited the draft
	useEffect(() => {
		if (!isManualEdit) {
			setDraftText(rendered.text);
		}
	}, [rendered.text, isManualEdit]);

	const handleSelectCategory = (label: string) => {
		const entry = allowedCategories.find(
			(cat) => MESSAGE_TEMPLATE_CATEGORY_LABELS[cat] === label,
		);
		if (!entry) return;
		setActiveCategory(entry);
		setSelectedTemplateId("");
		setIsManualEdit(false);
	};

	const handleSelectTemplate = (id: string) => {
		setSelectedTemplateId(id);
		setIsManualEdit(false);
	};

	const handleCopy = async () => {
		const textToCopy = draftText.trim();
		if (!textToCopy) {
			toast.error("Chưa có nội dung tin nhắn để sao chép.");
			return;
		}
		const ok = await copyTextToClipboard(textToCopy);
		if (!mountedRef.current) return;
		if (!ok) {
			setCopied(false);
			setCopyLiveMessage("");
			toast.error("Trình duyệt không cho phép sao chép tự động.");
			return;
		}
		setCopied(true);
		setCopyLiveMessage("Đã sao chép tin nhắn vào bộ nhớ tạm.");
		toast.success("Đã sao chép tin nhắn.");
		if (copyTimerRef.current !== null) {
			clearTimeout(copyTimerRef.current);
		}
		copyTimerRef.current = setTimeout(() => {
			if (!mountedRef.current) return;
			setCopied(false);
			setCopyLiveMessage("");
		}, COPY_FEEDBACK_DURATION_MS);
	};

	const zaloHref = buildStudentZaloHref(resolvedStudent);
	const categoryOptions = allowedCategories.map(
		(cat) => MESSAGE_TEMPLATE_CATEGORY_LABELS[cat],
	);
	const studentOptions = sessionContext ? sessionContext.students : students;

	return (
		<Modal
			open={open}
			onClose={onClose}
			size="xl"
			scrollableBody
			title="Soạn tin từ mẫu"
			description="Chọn mẫu phù hợp, kiểm tra dữ liệu đã tự điền rồi sao chép gửi qua Zalo hoặc Messenger."
		>
			<div className="grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
				<div className="flex min-w-0 flex-col gap-3">
					{allowedCategories.length > 1 && (
						<ChipFilter
							ariaLabel="Nhóm mẫu tin nhắn"
							options={categoryOptions}
							value={MESSAGE_TEMPLATE_CATEGORY_LABELS[activeCategory]}
							onChange={handleSelectCategory}
						/>
					)}

					<div className="flex flex-col gap-2">
						<span className="font-medium text-muted-foreground text-xs">
							Mẫu thuộc nhóm {MESSAGE_TEMPLATE_CATEGORY_LABELS[activeCategory]}
						</span>
						{templatesQuery.isPending ? (
							<p className="rounded-lg border border-border p-3 text-muted-foreground text-xs">
								Đang tải danh sách mẫu…
							</p>
						) : templatesQuery.isError ? (
							<div
								role="alert"
								className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-destructive text-xs"
							>
								Không tải được mẫu tin nhắn.{" "}
								<button
									type="button"
									onClick={() => void templatesQuery.refetch()}
									className="font-medium underline"
								>
									Thử lại
								</button>
							</div>
						) : categoryTemplates.length === 0 ? (
							<p className="rounded-lg border border-border border-dashed p-3 text-muted-foreground text-xs">
								Chưa có mẫu nào trong nhóm này.
							</p>
						) : (
							<ul className="flex max-h-64 flex-col gap-1.5 overflow-y-auto pr-0.5 lg:max-h-[420px]">
								{categoryTemplates.map((tpl) => {
									const isSelected = selectedTemplate?.id === tpl.id;
									return (
										<li key={tpl.id}>
											<button
												type="button"
												data-testid={`composer-template-item-${tpl.id}`}
												aria-pressed={isSelected}
												onClick={() => handleSelectTemplate(tpl.id)}
												className={cn(
													"flex w-full items-start justify-between gap-2 rounded-lg border p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
													isSelected
														? "border-primary bg-muted text-foreground ring-1 ring-primary"
														: "border-border bg-background hover:bg-muted/50",
												)}
											>
												<span className="min-w-0 flex-1">
													<span className="block truncate font-medium text-sm">
														{tpl.title}
													</span>
													{tpl.description && (
														<span className="mt-0.5 line-clamp-2 block text-muted-foreground text-xs">
															{tpl.description}
														</span>
													)}
												</span>
												{isSelected && (
													<Check
														aria-hidden="true"
														className="mt-0.5 size-4 shrink-0 text-primary"
													/>
												)}
											</button>
										</li>
									);
								})}
							</ul>
						)}
					</div>
				</div>

				<div className="flex min-w-0 flex-col gap-3">
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<Field label="Học viên" htmlFor="composer-student-select">
							<Select
								id="composer-student-select"
								data-testid="composer-student-select"
								disabled={lockedInvoice}
								value={selectedStudentId}
								onChange={(e) => {
									setSelectedStudentId(e.target.value);
									if (!lockedInvoice) {
										setSelectedInvoiceId("");
									}
									setIsManualEdit(false);
								}}
							>
								<option value="">
									{activeCategory === "daily_lesson"
										? "Cả lớp (các bạn)"
										: "— Chọn học viên —"}
								</option>
								{studentOptions.map((s) => (
									<option key={s.id} value={s.id}>
										{s.name}
									</option>
								))}
							</Select>
						</Field>

						<Field label="Lớp học" htmlFor="composer-class-select">
							<Select
								id="composer-class-select"
								data-testid="composer-class-select"
								value={selectedClassId}
								disabled={Boolean(sessionContext)}
								onChange={(e) => {
									setSelectedClassId(e.target.value);
									setSelectedSessionDateISO("");
									setIsManualEdit(false);
								}}
							>
								<option value="">— Chọn lớp học —</option>
								{classes.map((c) => (
									<option key={c.id} value={c.id}>
										{c.name}
									</option>
								))}
							</Select>
						</Field>

						{canAccessFinance && activeCategory === "tuition" && (
							<div className="sm:col-span-2">
								<Field
									label="Hóa đơn học phí"
									htmlFor="composer-invoice-select"
								>
									<Select
										id="composer-invoice-select"
										data-testid="composer-invoice-select"
										value={effectiveInvoiceId}
										disabled={lockedInvoice}
										onChange={(e) => {
											setSelectedInvoiceId(e.target.value);
											setIsManualEdit(false);
										}}
									>
										<option value="">— Chọn hóa đơn —</option>
										{candidateInvoices.map((inv) => {
											const invStudent = students.find((s) => s.id === inv.sid);
											return (
												<option key={inv.id} value={inv.id}>
													{invoiceCode(inv.id)} ·{" "}
													{invStudent?.name ?? "Học viên"} ·{" "}
													{fmtVND(inv.amount)}
												</option>
											);
										})}
									</Select>
								</Field>
							</div>
						)}

						{!sessionContext &&
							activeCategory === "daily_lesson" &&
							resolvedClassSessionList.length > 0 && (
								<div className="sm:col-span-2">
									<Field label="Buổi học" htmlFor="composer-session-select">
										<Select
											id="composer-session-select"
											data-testid="composer-session-select"
											value={activeDerivedSession?.dateISO ?? ""}
											onChange={(e) => {
												setSelectedSessionDateISO(e.target.value);
												setIsManualEdit(false);
											}}
										>
											{resolvedClassSessionList.map((s) => (
												<option key={s.dateISO} value={s.dateISO}>
													Buổi {s.index > 0 ? s.index : "—"} ·{" "}
													{formatDayMonth(s.dateISO)} ({s.time})
												</option>
											))}
										</Select>
									</Field>
								</div>
							)}
					</div>

					{sessionContext && (
						<div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-muted-foreground text-xs">
							Buổi học:{" "}
							<span className="font-medium text-foreground">
								{formatDayMonth(sessionContext.dateISO)} ·{" "}
								{sessionContext.timeRange}
							</span>
							{sessionContext.topic ? ` — ${sessionContext.topic}` : ""}
						</div>
					)}

					{rendered.missingKeys.length > 0 && !isManualEdit && (
						<div
							role="status"
							data-testid="template-composer-missing-vars"
							className="flex items-start gap-2 rounded-lg border border-warn/60 bg-warn-soft px-3 py-2 text-foreground text-xs"
						>
							<AlertTriangle
								aria-hidden="true"
								className="mt-0.5 size-4 shrink-0 text-warn"
							/>
							<div>
								<span className="font-medium">
									Một số biến chưa có dữ liệu và đang giữ nguyên:
								</span>{" "}
								{rendered.missingKeys
									.map(
										(key) =>
											MESSAGE_TEMPLATE_VARIABLE_MAP[key]?.label ?? `{{${key}}}`,
									)
									.join(", ")}
								. Bạn có thể chỉnh trực tiếp trước khi sao chép.
							</div>
						</div>
					)}

					<div className="flex flex-col gap-1.5">
						<div className="flex items-center justify-between gap-2">
							<label
								htmlFor="template-composer-preview"
								className="font-medium text-sm"
							>
								Nội dung sẽ gửi
							</label>
							{isManualEdit && (
								<button
									type="button"
									onClick={() => {
										setIsManualEdit(false);
										setDraftText(rendered.text);
									}}
									className="inline-flex items-center gap-1 text-muted-foreground text-xs underline-offset-4 hover:text-foreground hover:underline"
								>
									<RotateCcw aria-hidden="true" className="size-3" />
									Đặt lại theo mẫu
								</button>
							)}
						</div>
						<Textarea
							id="template-composer-preview"
							data-testid="template-composer-preview"
							value={draftText}
							rows={9}
							className="min-h-48 font-sans text-sm leading-relaxed"
							onChange={(e) => {
								setDraftText(e.target.value);
								setIsManualEdit(true);
							}}
						/>
					</div>

					<div className="flex flex-wrap items-center justify-between gap-2 pt-1">
						<div>
							{zaloHref && (
								<a
									href={zaloHref}
									target="_blank"
									rel="noopener noreferrer"
									className="inline-flex h-9 items-center gap-1.5 rounded-md border border-input bg-background px-3 font-medium text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
								>
									Mở Zalo
									<ExternalLink aria-hidden="true" className="size-3.5" />
								</a>
							)}
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={onClose}
							>
								Đóng
							</Button>
							<Button
								type="button"
								variant="primary"
								size="sm"
								disabled={!draftText.trim()}
								data-testid="template-composer-copy-btn"
								onClick={() => void handleCopy()}
							>
								{copied ? (
									<Check aria-hidden="true" className="size-4" />
								) : (
									<Copy aria-hidden="true" className="size-4" />
								)}
								{copied ? "Đã sao chép" : "Sao chép tin nhắn"}
							</Button>
						</div>
					</div>
					<span
						aria-live="polite"
						data-testid="template-composer-copy-live"
						className="sr-only"
					>
						{copyLiveMessage}
					</span>
				</div>
			</div>
		</Modal>
	);
}
