import { useQuery } from "@tanstack/react-query";
import { GMAIL_CLIP_TARGET_HTML_BYTES } from "@teacher-os/api/weekly-student-report-contracts";
import { AlertCircle, AlertTriangle, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/cn";
import { isHttpError } from "@/lib/kernel-load-state";
import { reauth } from "@/lib/reauth";
import {
	formatWeeklyReportApiError,
	weeklyReportPreviewQueryOptions,
} from "@/lib/repos/weekly-reports";

export interface WeeklyReportEmailPreviewModalProps {
	open: boolean;
	onClose: () => void;
	canManage: boolean;
	effectiveRecipientEmail: string | null;
	totalStudents: number;
	onOpenSendNow: () => void;
}

export function WeeklyReportEmailPreviewModal({
	open,
	onClose,
	canManage,
	effectiveRecipientEmail,
	totalStudents,
	onOpenSendNow,
}: WeeklyReportEmailPreviewModalProps) {
	const [activePartIndex, setActivePartIndex] = useState(1);
	const [format, setFormat] = useState<"html" | "text">("html");
	const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");

	const { data, isPending, error, refetch } = useQuery(
		weeklyReportPreviewQueryOptions({ includeHtml: true }, { enabled: open }),
	);

	useEffect(() => {
		if (open) {
			setActivePartIndex(1);
			setFormat("html");
			setViewport("desktop");
		}
	}, [open]);

	useEffect(() => {
		if (isHttpError(error) && error.status === 401) {
			reauth();
		}
	}, [error]);

	const parts = data?.emailParts ?? [];
	const activePart =
		parts.find((part) => part.partIndex === activePartIndex) ?? parts[0];
	const exceedsClipBudget =
		parts.length > 1 ||
		parts.some((part) => part.htmlBytes > GMAIL_CLIP_TARGET_HTML_BYTES);

	const canSendFromModal =
		canManage && totalStudents > 0 && Boolean(effectiveRecipientEmail);

	return (
		<Modal
			open={open}
			onClose={onClose}
			title="Xem trước email báo cáo tuần"
			size="xl"
			scrollableBody
			footer={
				<>
					<Button type="button" variant="secondary" size="sm" onClick={onClose}>
						Đóng
					</Button>
					{canSendFromModal && (
						<Button
							type="button"
							variant="primary"
							size="sm"
							onClick={() => {
								onClose();
								onOpenSendNow();
							}}
						>
							Gửi báo cáo ngay
						</Button>
					)}
				</>
			}
		>
			<div
				data-testid="weekly-report-email-preview-modal"
				className="flex flex-col gap-4"
			>
				{isPending && (
					<div className="flex min-h-[260px] flex-col items-center justify-center gap-2 text-muted-foreground text-sm">
						<Loader2
							aria-hidden="true"
							className="size-5 animate-spin motion-reduce:animate-none"
						/>
						<span>Đang dựng khung email xem trước…</span>
					</div>
				)}

				{error && !data && (
					<div
						role="alert"
						className="flex flex-col items-start gap-3 rounded-xl border border-destructive/40 bg-destructive-soft/50 p-4 text-foreground"
					>
						<div className="flex items-start gap-2">
							<AlertCircle
								aria-hidden="true"
								className="mt-0.5 size-4 shrink-0 text-destructive"
							/>
							<p className="text-sm">
								{formatWeeklyReportApiError(
									error,
									"Không thể tải khung email xem trước.",
								)}
							</p>
						</div>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => {
								void refetch();
							}}
						>
							Thử lại
						</Button>
					</div>
				)}

				{activePart && (
					<>
						<dl className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-muted/40 p-3 text-xs sm:grid-cols-2">
							{canManage && (
								<div className="min-w-0">
									<dt className="font-medium text-muted-foreground">
										Người nhận
									</dt>
									<dd className="break-all font-medium text-foreground">
										{data?.effectiveRecipientEmail ??
											effectiveRecipientEmail ??
											"Chưa cấu hình"}
									</dd>
								</div>
							)}
							<div className="min-w-0">
								<dt className="font-medium text-muted-foreground">
									Kích thước ước tính
								</dt>
								<dd className="font-medium text-foreground tabular-nums">
									{(activePart.htmlBytes / 1024).toFixed(1)} KB
									{parts.length > 1
										? ` · Phần ${activePart.partIndex}/${parts.length}`
										: ""}
								</dd>
							</div>
							<div className="min-w-0 sm:col-span-2">
								<dt className="font-medium text-muted-foreground">Tiêu đề</dt>
								<dd className="break-words font-medium text-foreground">
									{activePart.subject}
								</dd>
							</div>
						</dl>

						{exceedsClipBudget && (
							<div
								data-testid="weekly-report-email-size-warning"
								className="flex items-start gap-2 rounded-lg border border-warn/50 bg-warn-soft px-3.5 py-2.5 text-foreground text-xs"
							>
								<AlertTriangle
									aria-hidden="true"
									className="mt-0.5 size-4 shrink-0 text-warn"
								/>
								<p>
									Nội dung vượt ngưỡng an toàn 80 KB của Gmail. Hệ thống tự chia
									thành{" "}
									<span className="font-semibold tabular-nums">
										{parts.length}
									</span>{" "}
									email nối tiếp để tránh bị cắt nội dung.
								</p>
							</div>
						)}

						{parts.length > 1 && (
							<fieldset
								aria-label="Chọn phần email"
								className="m-0 flex flex-wrap gap-2 border-0 p-0"
							>
								{parts.map((part) => {
									const selected = part.partIndex === activePart.partIndex;
									return (
										<button
											key={part.partIndex}
											type="button"
											aria-pressed={selected}
											data-testid={`weekly-report-email-part-tab-${part.partIndex}`}
											onClick={() => setActivePartIndex(part.partIndex)}
											className={cn(
												"inline-flex items-center rounded-md border px-3 py-1.5 font-medium text-xs tabular-nums outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
												selected
													? "border-primary bg-primary text-primary-foreground"
													: "border-input bg-background text-foreground hover:bg-accent",
											)}
										>
											Phần {part.partIndex}/{part.partTotal}
										</button>
									);
								})}
							</fieldset>
						)}

						<div className="flex flex-wrap items-center justify-between gap-2">
							<fieldset
								aria-label="Định dạng email"
								className="m-0 inline-flex rounded-lg border-0 bg-muted p-[3px]"
							>
								<button
									type="button"
									aria-pressed={format === "html"}
									data-testid="weekly-report-email-format-html"
									onClick={() => setFormat("html")}
									className={cn(
										"rounded-md px-3 py-1 font-medium text-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
										format === "html"
											? "bg-background text-foreground shadow-sm"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									HTML
								</button>
								<button
									type="button"
									aria-pressed={format === "text"}
									data-testid="weekly-report-email-format-text"
									onClick={() => setFormat("text")}
									className={cn(
										"rounded-md px-3 py-1 font-medium text-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
										format === "text"
											? "bg-background text-foreground shadow-sm"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									Văn bản thuần
								</button>
							</fieldset>

							{format === "html" && (
								<fieldset
									aria-label="Khung thiết bị"
									className="m-0 inline-flex rounded-lg border-0 bg-muted p-[3px]"
								>
									<button
										type="button"
										aria-pressed={viewport === "desktop"}
										data-testid="weekly-report-email-viewport-desktop"
										onClick={() => setViewport("desktop")}
										className={cn(
											"rounded-md px-3 py-1 font-medium text-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
											viewport === "desktop"
												? "bg-background text-foreground shadow-sm"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										Desktop (600px)
									</button>
									<button
										type="button"
										aria-pressed={viewport === "mobile"}
										data-testid="weekly-report-email-viewport-mobile"
										onClick={() => setViewport("mobile")}
										className={cn(
											"rounded-md px-3 py-1 font-medium text-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
											viewport === "mobile"
												? "bg-background text-foreground shadow-sm"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										Mobile (375px)
									</button>
								</fieldset>
							)}
						</div>

						{format === "html" ? (
							<div className="flex justify-center rounded-lg bg-muted p-3 sm:p-5">
								<iframe
									sandbox=""
									srcDoc={activePart.html}
									title="Xem trước nội dung email báo cáo tuần"
									data-testid="weekly-report-email-preview-iframe"
									className={cn(
										"min-h-[480px] w-full rounded-md border border-border bg-card shadow-sm transition-[max-width] duration-150",
										viewport === "desktop" ? "max-w-[600px]" : "max-w-[375px]",
									)}
								/>
							</div>
						) : (
							<pre
								data-testid="weekly-report-email-preview-text"
								className="max-h-[520px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-muted p-4 font-mono text-foreground text-xs leading-relaxed"
							>
								{activePart.text}
							</pre>
						)}
					</>
				)}
			</div>
		</Modal>
	);
}
