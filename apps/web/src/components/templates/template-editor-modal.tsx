import {
	buildSampleTemplateValues,
	getVariablesForCategory,
	MESSAGE_TEMPLATE_BODY_MAX,
	MESSAGE_TEMPLATE_CATEGORIES,
	MESSAGE_TEMPLATE_CATEGORY_LABELS,
	MESSAGE_TEMPLATE_DESCRIPTION_MAX,
	MESSAGE_TEMPLATE_TITLE_MAX,
	type MessageTemplateCategory,
	type MessageTemplateCreateInput,
	type MessageTemplateDto,
	renderMessageTemplate,
	WEEKLY_TEMPLATE_VARIABLE_KEYS,
} from "@teacher-os/api/message-template-contracts";
import { Sparkles } from "lucide-react";
import {
	type FormEvent,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";

const useIsomorphicLayoutEffect =
	typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface TemplateEditorModalProps {
	open: boolean;
	mode: "create" | "edit";
	initialTemplate: MessageTemplateDto | null;
	defaultCategory?: MessageTemplateCategory;
	canAccessFinance: boolean;
	pending: boolean;
	serverError: string | null;
	onClearServerError?: () => void;
	onClose: () => void;
	onSubmit: (input: MessageTemplateCreateInput) => void;
}

export function TemplateEditorModal({
	open,
	mode,
	initialTemplate,
	defaultCategory = "feedback",
	canAccessFinance,
	pending,
	serverError,
	onClearServerError,
	onClose,
	onSubmit,
}: TemplateEditorModalProps) {
	const availableCategories = useMemo(
		() =>
			MESSAGE_TEMPLATE_CATEGORIES.filter(
				(cat) => canAccessFinance || cat !== "tuition",
			),
		[canAccessFinance],
	);

	const resolvedDefaultCategory = availableCategories.includes(defaultCategory)
		? defaultCategory
		: (availableCategories[0] ?? "feedback");

	const [category, setCategory] = useState<MessageTemplateCategory>(
		resolvedDefaultCategory,
	);
	const [title, setTitle] = useState("");
	const [description, setDescription] = useState("");
	const [body, setBody] = useState("");
	const [localError, setLocalError] = useState<string | null>(null);
	const bodyRef = useRef<HTMLTextAreaElement>(null);
	const pendingCaretRef = useRef<number | null>(null);
	const wasOpenRef = useRef(false);

	useEffect(() => {
		if (!open) {
			wasOpenRef.current = false;
			pendingCaretRef.current = null;
			return;
		}
		const justOpened = !wasOpenRef.current;
		wasOpenRef.current = true;
		if (!justOpened) return;
		pendingCaretRef.current = null;
		if (mode === "edit" && initialTemplate) {
			setCategory(
				availableCategories.includes(initialTemplate.category)
					? initialTemplate.category
					: resolvedDefaultCategory,
			);
			setTitle(initialTemplate.title);
			setDescription(initialTemplate.description);
			setBody(initialTemplate.body);
		} else {
			setCategory(resolvedDefaultCategory);
			setTitle("");
			setDescription("");
			setBody("");
		}
		setLocalError(null);
	}, [
		open,
		mode,
		initialTemplate,
		availableCategories,
		resolvedDefaultCategory,
	]);

	const variables = useMemo(
		() => getVariablesForCategory(category),
		[category],
	);
	const groupedDailyVariables = useMemo(() => {
		if (category !== "daily_lesson") return null;
		const weeklySet = new Set<string>(WEEKLY_TEMPLATE_VARIABLE_KEYS);
		return {
			common: variables.filter((v) => v.categories.includes("all")),
			session: variables.filter(
				(v) => !v.categories.includes("all") && !weeklySet.has(v.key),
			),
			week: variables.filter((v) => weeklySet.has(v.key)),
		};
	}, [category, variables]);
	const samplePreview = useMemo(() => {
		if (!body.trim()) return "";
		return renderMessageTemplate(body, buildSampleTemplateValues(category))
			.text;
	}, [body, category]);

	const safeClose = () => {
		if (!pending) onClose();
	};

	useIsomorphicLayoutEffect(() => {
		void body;
		const caret = pendingCaretRef.current;
		if (caret === null) return;
		pendingCaretRef.current = null;
		const input = bodyRef.current;
		if (!input) return;
		input.focus();
		input.setSelectionRange(caret, caret);
	}, [body]);

	const insertTokenAtCursor = (token: string) => {
		const el = bodyRef.current;
		if (!el) {
			setBody((prev) => (prev ? `${prev}${token}` : token));
			return;
		}
		const start = el.selectionStart ?? body.length;
		const end = el.selectionEnd ?? body.length;
		const next = `${body.slice(0, start)}${token}${body.slice(end)}`;
		if (next.length > MESSAGE_TEMPLATE_BODY_MAX) {
			setLocalError(`Nội dung mẫu tối đa ${MESSAGE_TEMPLATE_BODY_MAX} ký tự.`);
			return;
		}
		const caret = start + token.length;
		if (localError) setLocalError(null);
		if (serverError) onClearServerError?.();
		if (next === body) {
			pendingCaretRef.current = null;
			el.focus();
			el.setSelectionRange(caret, caret);
			return;
		}
		pendingCaretRef.current = caret;
		setBody(next);
	};

	const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		const trimmedTitle = title.trim();
		const trimmedDescription = description.trim();
		const trimmedBody = body.trim();
		if (!trimmedTitle) {
			setLocalError("Tiêu đề mẫu không được để trống.");
			return;
		}
		if (trimmedTitle.length > MESSAGE_TEMPLATE_TITLE_MAX) {
			setLocalError(`Tiêu đề mẫu tối đa ${MESSAGE_TEMPLATE_TITLE_MAX} ký tự.`);
			return;
		}
		if (trimmedDescription.length > MESSAGE_TEMPLATE_DESCRIPTION_MAX) {
			setLocalError(
				`Mô tả ngắn tối đa ${MESSAGE_TEMPLATE_DESCRIPTION_MAX} ký tự.`,
			);
			return;
		}
		if (!trimmedBody) {
			setLocalError("Nội dung mẫu không được để trống.");
			return;
		}
		if (trimmedBody.length > MESSAGE_TEMPLATE_BODY_MAX) {
			setLocalError(`Nội dung mẫu tối đa ${MESSAGE_TEMPLATE_BODY_MAX} ký tự.`);
			return;
		}
		setLocalError(null);
		onSubmit({
			category,
			title: trimmedTitle,
			description: trimmedDescription,
			body: trimmedBody,
		});
	};

	const displayError = localError ?? serverError;

	return (
		<Modal
			open={open}
			onClose={safeClose}
			size="xl"
			scrollableBody
			title={mode === "create" ? "Tạo mẫu tin nhắn" : "Chỉnh sửa mẫu tin nhắn"}
			description="Chèn các biến {{...}} để hệ thống tự điền từ học viên, lớp học, hóa đơn hoặc buổi học."
		>
			<form onSubmit={handleSubmit} noValidate>
				<div className="grid grid-cols-1 gap-4 sm:grid-cols-[220px_minmax(0,1fr)]">
					<Field label="Nhóm mẫu *" htmlFor="template-category-select">
						<Select
							id="template-category-select"
							data-testid="template-editor-category"
							value={category}
							disabled={pending}
							onChange={(e) => {
								setCategory(e.target.value as MessageTemplateCategory);
								if (localError) setLocalError(null);
								if (serverError) onClearServerError?.();
							}}
						>
							{availableCategories.map((cat) => (
								<option key={cat} value={cat}>
									{MESSAGE_TEMPLATE_CATEGORY_LABELS[cat]}
								</option>
							))}
						</Select>
					</Field>

					<Field
						label="Tiêu đề mẫu *"
						htmlFor="template-title-input"
						help={`Tối đa ${MESSAGE_TEMPLATE_TITLE_MAX} ký tự.`}
					>
						<Input
							id="template-title-input"
							data-testid="template-editor-title"
							value={title}
							maxLength={MESSAGE_TEMPLATE_TITLE_MAX}
							placeholder="Ví dụ: Nhắc học phí trước 3 ngày"
							disabled={pending}
							onChange={(e) => {
								setTitle(e.target.value);
								if (localError) setLocalError(null);
								if (serverError) onClearServerError?.();
							}}
						/>
					</Field>
				</div>

				<Field
					label="Mô tả ngắn"
					htmlFor="template-description-input"
					help="Ghi chú khi nào nên dùng mẫu này (tùy chọn)."
				>
					<Input
						id="template-description-input"
						data-testid="template-editor-description"
						value={description}
						maxLength={MESSAGE_TEMPLATE_DESCRIPTION_MAX}
						placeholder="Ví dụ: Gửi qua Zalo khi hóa đơn vừa phát hành"
						disabled={pending}
						onChange={(e) => {
							setDescription(e.target.value);
							if (localError) setLocalError(null);
							if (serverError) onClearServerError?.();
						}}
					/>
				</Field>

				<div className="flex flex-col gap-2">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="font-medium text-sm">
							Biến chèn nhanh (bấm để chèn vào vị trí con trỏ)
						</span>
						<span className="text-muted-foreground text-xs tabular-nums">
							{body.length}/{MESSAGE_TEMPLATE_BODY_MAX}
						</span>
					</div>
					<fieldset
						aria-label="Biến chèn nhanh"
						className="m-0 flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-muted/40 p-2.5"
					>
						{groupedDailyVariables ? (
							<>
								<div
									data-testid="template-var-group-common"
									className="flex min-w-0 flex-col gap-1.5"
								>
									<span className="font-medium text-[11px] text-muted-foreground">
										Thông tin chung
									</span>
									<div className="flex min-w-0 flex-wrap gap-1.5">
										{groupedDailyVariables.common.map((v) => (
											<button
												key={v.key}
												type="button"
												disabled={pending}
												data-testid={`template-var-chip-${v.key}`}
												onClick={() => insertTokenAtCursor(v.token)}
												className="inline-flex max-w-full flex-wrap items-center gap-x-1 gap-y-0.5 rounded-md border border-input bg-background px-2 py-1 text-left text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
											>
												<span className="font-medium text-foreground">
													{v.label}
												</span>
												<code className="break-all font-mono text-[11px] text-muted-foreground">
													{v.token}
												</code>
											</button>
										))}
									</div>
								</div>
								<div
									data-testid="template-var-group-session"
									className="flex min-w-0 flex-col gap-1.5"
								>
									<span className="font-medium text-[11px] text-muted-foreground">
										Theo từng buổi học
									</span>
									<div className="flex min-w-0 flex-wrap gap-1.5">
										{groupedDailyVariables.session.map((v) => (
											<button
												key={v.key}
												type="button"
												disabled={pending}
												data-testid={`template-var-chip-${v.key}`}
												onClick={() => insertTokenAtCursor(v.token)}
												className="inline-flex max-w-full flex-wrap items-center gap-x-1 gap-y-0.5 rounded-md border border-input bg-background px-2 py-1 text-left text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
											>
												<span className="font-medium text-foreground">
													{v.label}
												</span>
												<code className="break-all font-mono text-[11px] text-muted-foreground">
													{v.token}
												</code>
											</button>
										))}
									</div>
								</div>
								<div
									data-testid="template-var-group-week"
									className="flex min-w-0 flex-col gap-1.5"
								>
									<span className="font-medium text-[11px] text-muted-foreground">
										Theo tuần học
									</span>
									<div className="flex min-w-0 flex-wrap gap-1.5">
										{groupedDailyVariables.week.map((v) => (
											<button
												key={v.key}
												type="button"
												disabled={pending}
												data-testid={`template-var-chip-${v.key}`}
												onClick={() => insertTokenAtCursor(v.token)}
												className="inline-flex max-w-full flex-wrap items-center gap-x-1 gap-y-0.5 rounded-md border border-input bg-background px-2 py-1 text-left text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
											>
												<span className="font-medium text-foreground">
													{v.label}
												</span>
												<code className="break-all font-mono text-[11px] text-muted-foreground">
													{v.token}
												</code>
											</button>
										))}
									</div>
								</div>
							</>
						) : (
							<div className="flex min-w-0 flex-wrap gap-1.5">
								{variables.map((v) => (
									<button
										key={v.key}
										type="button"
										disabled={pending}
										data-testid={`template-var-chip-${v.key}`}
										onClick={() => insertTokenAtCursor(v.token)}
										className="inline-flex max-w-full flex-wrap items-center gap-x-1 gap-y-0.5 rounded-md border border-input bg-background px-2 py-1 text-left text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
									>
										<span className="font-medium text-foreground">
											{v.label}
										</span>
										<code className="break-all font-mono text-[11px] text-muted-foreground">
											{v.token}
										</code>
									</button>
								))}
							</div>
						)}
					</fieldset>
				</div>

				<Field
					label="Nội dung tin nhắn *"
					htmlFor="template-body-input"
					error={displayError ?? undefined}
				>
					<Textarea
						id="template-body-input"
						ref={bodyRef}
						data-testid="template-editor-body"
						value={body}
						maxLength={MESSAGE_TEMPLATE_BODY_MAX}
						rows={8}
						className="min-h-44 font-sans text-sm"
						placeholder="Chào {{student_name}}, ..."
						disabled={pending}
						onChange={(e) => {
							setBody(e.target.value);
							if (localError) setLocalError(null);
							if (serverError) onClearServerError?.();
						}}
					/>
				</Field>

				<div
					data-testid="template-editor-sample-preview"
					className="min-w-0 rounded-lg border border-border bg-muted/40 p-3.5"
				>
					<div className="mb-1.5 flex items-center gap-1.5 font-medium text-muted-foreground text-xs">
						<Sparkles aria-hidden="true" className="size-3.5" />
						<span>Xem trước với dữ liệu ví dụ</span>
					</div>
					{samplePreview ? (
						<pre className="whitespace-pre-wrap font-sans text-foreground text-sm leading-relaxed [overflow-wrap:anywhere]">
							{samplePreview}
						</pre>
					) : (
						<p className="text-muted-foreground text-xs">
							Nhập nội dung phía trên để xem trước cách tin nhắn hiển thị khi
							gửi.
						</p>
					)}
				</div>

				<div className="flex justify-end gap-2 pt-2">
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={safeClose}
						disabled={pending}
					>
						Hủy
					</Button>
					<Button
						type="submit"
						variant="primary"
						size="sm"
						disabled={pending}
						aria-busy={pending}
						data-testid="template-editor-submit-btn"
					>
						{pending
							? "Đang lưu…"
							: mode === "create"
								? "Tạo mẫu"
								: "Lưu thay đổi"}
					</Button>
				</div>
			</form>
		</Modal>
	);
}
