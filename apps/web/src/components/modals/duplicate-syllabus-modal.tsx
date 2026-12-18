import {
	buildDuplicateSyllabusName,
	type ClassType,
	CURRICULUM_IMPORT_ERROR_CODES,
	classTypeUsesBand,
	IELTS_SKILLS,
	normalizeClassLevel,
	SYLLABUS_DESCRIPTION_MAX_LENGTH,
	SYLLABUS_NAME_MAX_LENGTH,
} from "@teacher-os/api/contracts";
import {
	type FormEvent,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ChipMulti, type ChipMultiOption } from "@/components/ui/chip-multi";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { useData } from "@/lib/data-store";
import type { SyllabusTemplate } from "@/lib/mock-data";
import { useKernelFormSubmit } from "@/lib/use-kernel-form-submit";
import { CLASS_TYPE_OPTIONS, LEVEL_OPTIONS } from "./class-form-helpers";
import { KernelSubmitNotice } from "./kernel-submit-notice";

export interface DuplicateSyllabusModalProps {
	open: boolean;
	source: SyllabusTemplate | null;
	inUse?: number;
	onClose: () => void;
	onDuplicated?: (newId: string) => void;
}

type IeltsSkill = (typeof IELTS_SKILLS)[number];

const IELTS_SKILL_OPTIONS: ChipMultiOption<IeltsSkill>[] = IELTS_SKILLS.map(
	(value) => ({
		value,
		label: value,
	}),
);

function toIeltsSkills(raw: readonly string[]): IeltsSkill[] {
	return IELTS_SKILLS.filter((skill) => raw.includes(skill));
}

function resolveInitialClassType(source: SyllabusTemplate | null): ClassType {
	return source?.type === "communication" ? "communication" : "ielts";
}

function resolveInitialLevel(source: SyllabusTemplate | null): string {
	if (!source || source.type === "communication") return "Band 7.0";
	return source.level.trim();
}

export function DuplicateSyllabusModal({
	open,
	source,
	inUse = 0,
	onClose,
	onDuplicated,
}: DuplicateSyllabusModalProps) {
	const formId = useId();
	const skillsFieldId = useId();
	const nameInputRef = useRef<HTMLInputElement>(null);
	const wasOpenRef = useRef(false);
	const prevSourceIdRef = useRef<string | null>(null);
	const committedRef = useRef<{
		id: string | null;
		submittedName: string;
	} | null>(null);

	const { refresh } = useData();
	const {
		saving,
		error,
		setError,
		notice,
		submitBlocked,
		run,
		reconcile,
		reset,
	} = useKernelFormSubmit();

	const [name, setName] = useState(() =>
		source ? buildDuplicateSyllabusName(source.name) : "",
	);
	const [classType, setClassType] = useState<ClassType>(() =>
		resolveInitialClassType(source),
	);
	const [level, setLevel] = useState(() => resolveInitialLevel(source));
	const [skills, setSkills] = useState<IeltsSkill[]>(() =>
		source ? toIeltsSkills(source.skills) : [],
	);
	const [description, setDescription] = useState(
		() => source?.description ?? "",
	);
	const [nameError, setNameError] = useState<string | undefined>();
	const [skillsError, setSkillsError] = useState<string | undefined>();

	useEffect(() => {
		const isOpenWithSource = open && source !== null;
		const justOpened = isOpenWithSource && !wasOpenRef.current;
		const sourceChanged =
			isOpenWithSource && source.id !== prevSourceIdRef.current;

		if (justOpened || sourceChanged) {
			setName(buildDuplicateSyllabusName(source.name));
			setClassType(resolveInitialClassType(source));
			setLevel(resolveInitialLevel(source));
			setSkills(toIeltsSkills(source.skills));
			setDescription(source.description);
			setNameError(undefined);
			setSkillsError(undefined);
			committedRef.current = null;
			reset();
		}

		wasOpenRef.current = isOpenWithSource;
		prevSourceIdRef.current = isOpenWithSource ? source.id : null;
	}, [open, source, reset]);

	// Modal focuses the close button via useIsomorphicLayoutEffect + rAF;
	// scheduling in useEffect ensures the name input wins focus and selects text.
	const activeSourceId = open ? (source?.id ?? null) : null;
	useEffect(() => {
		if (!activeSourceId) return;
		const rafId = requestAnimationFrame(() => {
			nameInputRef.current?.focus();
			nameInputRef.current?.select();
		});
		return () => cancelAnimationFrame(rafId);
	}, [activeSourceId]);

	const levelOptions = useMemo(() => {
		const opts: { value: string; label: string }[] = LEVEL_OPTIONS.map(
			(value) => ({ value, label: value }),
		);
		if (source && resolveInitialClassType(source) !== "communication") {
			const sourceLevel = source.level.trim();
			if (sourceLevel === "") {
				opts.unshift({ value: "", label: "Chưa chọn trình độ" });
			} else if (
				!LEVEL_OPTIONS.includes(sourceLevel as (typeof LEVEL_OPTIONS)[number])
			) {
				opts.unshift({ value: sourceLevel, label: sourceLevel });
			}
		}
		return opts;
	}, [source]);

	const moduleCount = source?.modules.length ?? 0;
	const lessonCount = useMemo(
		() =>
			source
				? source.modules.reduce((sum, mod) => sum + mod.lessons.length, 0)
				: 0,
		[source],
	);
	const bankMaterialCount = useMemo(
		() =>
			source
				? source.modules.reduce(
						(sum, mod) =>
							sum +
							mod.lessons.reduce(
								(lessonSum, lesson) =>
									lessonSum + (lesson.bankMaterials?.length ?? 0),
								0,
							),
						0,
					)
				: 0,
		[source],
	);

	async function submit(e: FormEvent) {
		e.preventDefault();
		if (saving || submitBlocked || !source) return;

		const trimmedName = name.trim();
		if (trimmedName.length === 0) {
			setNameError("Vui lòng nhập tên syllabus mới.");
			nameInputRef.current?.focus();
			return;
		}
		if (trimmedName.length > SYLLABUS_NAME_MAX_LENGTH) {
			setNameError("Tên syllabus tối đa 500 ký tự.");
			nameInputRef.current?.focus();
			return;
		}
		if (classType === "ielts" && skills.length === 0) {
			setSkillsError("Chọn ít nhất một kỹ năng.");
			const firstSkillButton = document
				.getElementById(skillsFieldId)
				?.querySelector<HTMLButtonElement>("button");
			firstSkillButton?.focus();
			return;
		}

		setNameError(undefined);
		setSkillsError(undefined);
		committedRef.current = null;

		const result = await run({
			type: "duplicate-syllabus",
			syllabusId: source.id,
			payload: {
				name: trimmedName,
				type: classType,
				level: normalizeClassLevel(classType, level),
				skills: classType === "ielts" ? skills : [],
				description: description.trim(),
			},
		});

		if (result?.kind === "refreshed") {
			toast.success(`Đã nhân bản giáo trình "${trimmedName}".`);
			onClose();
			if (result.id && onDuplicated) {
				onDuplicated(result.id);
			}
			return;
		}

		if (result?.kind === "committed") {
			committedRef.current = {
				id: result.id ?? null,
				submittedName: trimmedName,
			};
			return;
		}

		if (result?.kind === "outcome-unknown") {
			committedRef.current = null;
			return;
		}

		if (result?.kind === "definite-failure") {
			if (result.status === 404) {
				setError(
					"Giáo trình gốc không còn tồn tại hoặc đã bị xóa. Dữ liệu đã được tải lại.",
				);
				void refresh();
				return;
			}
			if (
				result.status === 422 &&
				result.code ===
					CURRICULUM_IMPORT_ERROR_CODES.CURRICULUM_TEMPLATE_TOO_LARGE
			) {
				setError(
					"Giáo trình quá lớn (vượt giới hạn 500 mục gồm module, buổi học và tài liệu liên kết) nên không thể nhân bản.",
				);
				return;
			}
			if (
				result.status === 422 &&
				result.code ===
					CURRICULUM_IMPORT_ERROR_CODES.CURRICULUM_MATERIAL_NOT_FOUND
			) {
				setError(
					"Một tài liệu ngân hàng gắn trong giáo trình gốc vừa bị xóa hoặc không còn tồn tại. Dữ liệu đã được tải lại, vui lòng kiểm tra lại giáo trình gốc.",
				);
				void refresh();
			}
		}
	}

	async function reconcileAndFinish() {
		const pendingCommitted = committedRef.current;
		if (await reconcile()) {
			committedRef.current = null;
			if (pendingCommitted) {
				toast.success(
					`Đã nhân bản giáo trình "${pendingCommitted.submittedName}".`,
				);
				onClose();
				if (pendingCommitted.id && onDuplicated) {
					onDuplicated(pendingCommitted.id);
				}
			} else {
				onClose();
			}
		}
	}

	return (
		<Modal
			open={open && source !== null}
			onClose={saving ? () => undefined : onClose}
			title="Nhân bản syllabus"
			description="Tạo một template độc lập mới từ giáo trình có sẵn."
			size="md"
			scrollableBody
			footer={
				<>
					<Button
						type="button"
						variant="secondary"
						size="sm"
						data-testid="duplicate-syllabus-cancel-btn"
						onClick={onClose}
						disabled={saving}
					>
						Hủy
					</Button>
					<Button
						type="submit"
						form={formId}
						variant="primary"
						size="sm"
						data-testid="duplicate-syllabus-submit-btn"
						disabled={saving || submitBlocked}
						aria-busy={saving}
					>
						{saving ? "Đang nhân bản…" : "Nhân bản"}
					</Button>
				</>
			}
		>
			<form
				id={formId}
				data-testid="duplicate-syllabus-form"
				noValidate
				onSubmit={submit}
			>
				{source && (
					<div
						data-testid="duplicate-syllabus-source-summary"
						className="space-y-1.5 rounded-lg border border-border bg-muted/50 p-3.5"
					>
						<p className="text-muted-foreground text-xs">Sao chép từ:</p>
						<p className="break-words font-medium text-foreground text-sm">
							{source.name}
						</p>
						<p className="text-muted-foreground text-xs tabular-nums">
							{moduleCount} module · {lessonCount} buổi học ·{" "}
							{bankMaterialCount} tài liệu ngân hàng
						</p>
						{moduleCount === 0 && (
							<p className="text-muted-foreground text-xs">
								Template gốc chưa có module hay buổi học nào — bản sao sẽ chỉ
								giữ thông tin cơ bản.
							</p>
						)}
						<p className="text-muted-foreground text-xs leading-relaxed">
							{inUse > 0
								? `Bản sao mới hoàn toàn độc lập (0 lớp đang dùng) và không ảnh hưởng ${inUse} lớp đang dùng giáo trình gốc. Mọi buổi học được đặt lại trạng thái sắp tới.`
								: "Bản sao mới hoàn toàn độc lập và không ảnh hưởng giáo trình gốc. Mọi buổi học được đặt lại trạng thái sắp tới."}
						</p>
					</div>
				)}
				<Field
					label="Tên syllabus mới *"
					error={nameError}
					help={name.length >= 450 ? `${name.length}/500 ký tự` : undefined}
				>
					<Input
						ref={nameInputRef}
						data-testid="duplicate-syllabus-name-input"
						value={name}
						onChange={(e) => {
							setName(e.target.value);
							if (nameError) setNameError(undefined);
						}}
						placeholder="VD: IELTS Writing 7.0 (Bản sao)"
						maxLength={SYLLABUS_NAME_MAX_LENGTH}
						disabled={saving}
					/>
				</Field>
				<Field label="Loại lớp">
					<ChipMulti
						data-testid="duplicate-syllabus-type-group"
						options={CLASS_TYPE_OPTIONS}
						value={[classType]}
						disabled={saving}
						onChange={(next) => {
							const other = next.find((v) => v !== classType);
							if (!other) return;
							setClassType(other);
							if (other === "communication") {
								setSkillsError(undefined);
							}
						}}
					/>
				</Field>
				{classTypeUsesBand(classType) && (
					<div className="grid grid-cols-2 gap-5 max-app:grid-cols-1">
						<Field label="Trình độ">
							<Select
								data-testid="duplicate-syllabus-level-select"
								value={level}
								disabled={saving}
								onChange={(e) => setLevel(e.target.value)}
							>
								{levelOptions.map((opt) => (
									<option key={opt.value} value={opt.value}>
										{opt.label}
									</option>
								))}
							</Select>
						</Field>
					</div>
				)}
				{classType === "ielts" && (
					<Field label="Kỹ năng *" error={skillsError}>
						<ChipMulti
							id={skillsFieldId}
							data-testid="duplicate-syllabus-skills-group"
							options={IELTS_SKILL_OPTIONS}
							value={skills}
							disabled={saving}
							onChange={(next) => {
								setSkills(next);
								if (skillsError && next.length > 0) {
									setSkillsError(undefined);
								}
							}}
						/>
					</Field>
				)}
				<Field label="Mô tả">
					<Textarea
						data-testid="duplicate-syllabus-description-input"
						value={description}
						onChange={(e) => setDescription(e.target.value)}
						placeholder="Mô tả lộ trình và mục tiêu…"
						rows={3}
						maxLength={SYLLABUS_DESCRIPTION_MAX_LENGTH}
						disabled={saving}
					/>
				</Field>
				<div className="flex flex-col gap-2 empty:hidden">
					{error && (
						<p
							role="alert"
							data-testid="duplicate-syllabus-error"
							className="text-destructive text-xs"
						>
							{error}
						</p>
					)}
					{notice && (
						<KernelSubmitNotice
							notice={notice}
							onReconcile={reconcileAndFinish}
							disabled={saving}
						/>
					)}
				</div>
			</form>
		</Modal>
	);
}
