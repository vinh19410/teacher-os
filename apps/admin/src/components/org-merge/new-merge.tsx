import { useQuery } from "@tanstack/react-query";
import type { AdminCenterRow } from "@teacher-os/api/center-contracts";
import {
	ORG_MERGE_STUDENT_PAIRS_MAX,
	type OrgMergeDryRunResponse,
	type OrgMergeSource,
	type OrgMergeState,
	type OrgMergeStudentPairCandidate,
} from "@teacher-os/api/org-merge-contracts";
import { formatFeedbackTime } from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import { Field, Input, Select } from "@teacher-os/ui/components/web-kit/field";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { QuerySection, StatusChip } from "@/components/centers/center-ui";
import { centersQueryOptions } from "@/lib/repos/centers";
import {
	dryRunMerge,
	mergeSourcesQueryOptions,
	runMergeStep,
} from "@/lib/repos/org-merge";
import { ApplyDialog } from "./apply-dialog";
import { BlockerList, MergeSummary, ReferenceTable } from "./merge-details";
import { isReleased } from "./merge-phase";
import { ProblemPanel } from "./merge-problem";
import { PairPicker, pairKey } from "./student-pairs";
import { type MergeControl, useNow } from "./use-merge-control";

export interface MergeChoice {
	sourceOrgId: string;
	targetOrgId: string;
}

/** Bỏ dấu và hoa thường, để gõ "thu ha" vẫn ra "Thu Hà". */
function searchKey(text: string): string {
	return text
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.replace(/đ/gi, "d")
		.toLocaleLowerCase("vi")
		.trim();
}

function StepHeading({
	step,
	children,
}: {
	step: number;
	children: ReactNode;
}) {
	return (
		<h2 className="flex items-center gap-2.5 font-semibold text-base">
			<span
				aria-hidden="true"
				className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted font-medium text-xs tabular-nums"
			>
				{step}
			</span>
			{children}
		</h2>
	);
}

const radioClass =
	"mt-0.5 size-4 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

function SourcePicker({
	sources,
	value,
	disabled,
	onChange,
}: {
	sources: OrgMergeSource[];
	value: string;
	disabled: boolean;
	onChange: (orgId: string) => void;
}) {
	const [search, setSearch] = useState("");
	const key = searchKey(search);
	const matches = sources.filter(
		(source) =>
			source.orgId === value ||
			searchKey(
				`${source.teacherName} ${source.teacherEmail} ${source.name}`,
			).includes(key),
	);
	if (sources.length === 0) {
		return (
			<p className="text-muted-foreground text-sm">
				Không còn giáo viên nào có không gian riêng để gộp.
			</p>
		);
	}
	return (
		<fieldset className="flex min-w-0 flex-col gap-2" disabled={disabled}>
			<legend className="mb-2 font-medium text-sm leading-none">
				Giáo viên
			</legend>
			{sources.length > 6 && (
				<Input
					type="search"
					aria-label="Tìm giáo viên theo tên hoặc email"
					placeholder="Tìm theo tên hoặc email"
					value={search}
					onChange={(event) => setSearch(event.target.value)}
				/>
			)}
			<div className="flex max-h-80 flex-col divide-y overflow-y-auto rounded-lg border">
				{matches.map((source) => (
					<label
						key={source.orgId}
						className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm hover:bg-muted/40 has-[:checked]:bg-muted"
					>
						<input
							type="radio"
							name="merge-source"
							className={radioClass}
							checked={source.orgId === value}
							onChange={() => onChange(source.orgId)}
						/>
						<span className="min-w-0 flex-1">
							<span className="block break-words font-medium">
								{source.teacherName}
							</span>
							<span className="block break-all text-muted-foreground text-xs">
								{source.teacherEmail}
							</span>
							<span className="block text-muted-foreground text-xs tabular-nums">
								{source.classCount} lớp · {source.studentCount} học viên
							</span>
						</span>
					</label>
				))}
				{matches.length === 0 && (
					<p className="px-3 py-4 text-muted-foreground text-sm">
						Không có giáo viên nào khớp.
					</p>
				)}
			</div>
		</fieldset>
	);
}

function CenterPicker({
	centers,
	value,
	disabled,
	onChange,
}: {
	centers: AdminCenterRow[];
	value: string;
	disabled: boolean;
	onChange: (orgId: string) => void;
}) {
	const active = centers.filter((center) => center.status === "active");
	const chosen = active.find((center) => center.orgId === value);
	if (active.length === 0) {
		return (
			<p className="text-muted-foreground text-sm">
				Chưa có trung tâm nào đang hoạt động. Hãy tạo trung tâm ở mục Trung tâm
				trước.
			</p>
		);
	}
	const hasData =
		chosen !== undefined && chosen.classCount + chosen.studentCount > 0;
	return (
		<div className="flex flex-col gap-2">
			<Field
				label="Trung tâm nhận"
				help="Nên là trung tâm mới tạo. Chủ trung tâm cần đăng nhập một lần và liên kết tài khoản ngân hàng trước."
			>
				<Select
					value={value}
					disabled={disabled}
					onChange={(event) => onChange(event.target.value)}
				>
					<option value="">Chọn trung tâm</option>
					{active.map((center) => (
						<option key={center.orgId} value={center.orgId}>
							{center.displayName}
						</option>
					))}
				</Select>
			</Field>
			{hasData && (
				<p className="text-sm">
					Trung tâm này đã có {chosen.classCount} lớp và {chosen.studentCount}{" "}
					học viên. Vẫn gộp được, nhưng hãy xem kỹ phần học viên trùng ở bước
					sau.
				</p>
			)}
		</div>
	);
}

interface CheckedPlan extends OrgMergeDryRunResponse {
	choice: MergeChoice;
	/** Các cặp đã gửi đi trong lần xem trước này. */
	approved: ReadonlySet<string>;
	/** Cặp đã duyệt nhưng máy chủ không còn thấy trùng. */
	dropped: OrgMergeStudentPairCandidate[];
}

const sameKeys = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
	a.size === b.size && [...a].every((key) => b.has(key));

const REPLACED =
	"Lần xem trước này đã bị hủy hoặc đã có lần xem trước mới hơn, có thể ở tab hoặc máy khác. Chưa có dữ liệu nào thay đổi. Hãy xem trước lại.";

/** Đang nói về ai. Hai giáo viên có thể trùng tên, nên luôn kèm email. */
function MergeParties({
	teacherName,
	teacherEmail,
	targetName,
}: {
	teacherName: string;
	teacherEmail: string | null;
	targetName: string;
}) {
	return (
		<dl
			className="grid gap-x-6 gap-y-3 rounded-lg bg-muted/50 px-4 py-3 text-sm sm:grid-cols-2"
			data-testid="merge-parties"
		>
			<div className="min-w-0">
				<dt className="text-muted-foreground text-xs">Giáo viên</dt>
				<dd className="break-words font-medium">{teacherName}</dd>
				{teacherEmail && <dd className="break-all text-xs">{teacherEmail}</dd>}
			</div>
			<div className="min-w-0">
				<dt className="text-muted-foreground text-xs">Gộp vào trung tâm</dt>
				<dd className="break-words font-medium">{targetName}</dd>
			</div>
		</dl>
	);
}

/**
 * Một lần gộp mới, từ chọn giáo viên tới lúc xác nhận. Nút xác nhận chỉ hiện cho
 * đúng kết quả đang nằm trên màn hình và còn hạn.
 */
export function NewMerge({
	initial,
	control,
	onClose,
	onOpenMerge,
}: {
	/** Lần gộp đã xem trước cần mở lại; xem trước ngay khi vào. */
	initial: OrgMergeState | null;
	control: MergeControl;
	onClose: () => void;
	/** Về danh sách, tới đúng một lần gộp. */
	onOpenMerge: (batchId: string) => void;
}) {
	const sources = useQuery(mergeSourcesQueryOptions());
	const centers = useQuery(centersQueryOptions());
	const [choice, setChoice] = useState<MergeChoice>({
		sourceOrgId: initial?.sourceOrgId ?? "",
		targetOrgId: initial?.targetOrgId ?? "",
	});
	const known = initial
		? control.approvedPairs.current.get(initial.batchId)
		: [];
	const [approved, setApproved] = useState<ReadonlySet<string>>(
		() => new Set(known?.map(pairKey)),
	);
	// Chỉ hỏi lúc mở: duyệt lại trên màn hình này rồi thì không còn gì chưa biết.
	const [unknownBefore] = useState(known === undefined);
	const [plan, setPlan] = useState<CheckedPlan | null>(null);
	const [confirming, setConfirming] = useState(false);
	const now = useNow(plan?.state != null);
	const resultRef = useRef<HTMLDivElement>(null);
	const unverified = control.merges.find(
		(merge) =>
			isReleased(merge) &&
			(merge.sourceOrgId === choice.sourceOrgId ||
				merge.targetOrgId === choice.targetOrgId),
	);
	const checking = control.running === "dry-run";
	const applying = control.running?.startsWith("apply:") ?? false;

	const check = async () => {
		const pairs = (plan?.studentPairs ?? known ?? []).filter((pair) =>
			approved.has(pairKey(pair)),
		);
		const sent = new Set(pairs.map(pairKey));
		const result = await control.run("dry-run", null, () =>
			dryRunMerge({
				...choice,
				studentPairs: pairs.map(({ sourceStudentId, targetStudentId }) => ({
					sourceStudentId,
					targetStudentId,
				})),
			}),
		);
		if (!result) return;
		if (!result.answer) {
			control.land(null);
			return;
		}
		// Cặp không còn trong danh sách mới thì cũng không còn được duyệt.
		const { studentPairs, state } = result.answer;
		const listed = new Set(studentPairs.map(pairKey));
		if (state) control.approvedPairs.current.set(state.batchId, pairs);
		setApproved(new Set([...sent].filter((key) => listed.has(key))));
		setPlan({
			...result.answer,
			choice,
			approved: sent,
			dropped: pairs.filter((pair) => !listed.has(pairKey(pair))),
		});
	};

	const opened = useRef(false);
	useEffect(() => {
		if (!initial || opened.current) return;
		opened.current = true;
		void check();
	});
	// Kết quả nằm dưới phần chọn, nên đưa người bấm tới đó.
	useEffect(() => {
		if (plan) resultRef.current?.focus();
	}, [plan]);

	const choose = (patch: Partial<MergeChoice>) => {
		setChoice((current) => ({ ...current, ...patch }));
		setPlan(null);
		setApproved(new Set());
		control.clearProblem();
	};

	const toggle = (pair: OrgMergeStudentPairCandidate) => {
		setApproved((current) => {
			const key = pairKey(pair);
			const next = new Set(current);
			if (next.delete(key)) return next;
			// Mỗi hồ sơ chỉ ghép được với một hồ sơ.
			for (const other of plan?.studentPairs ?? []) {
				if (
					other.sourceStudentId === pair.sourceStudentId ||
					other.targetStudentId === pair.targetStudentId
				) {
					next.delete(pairKey(other));
				}
			}
			return next.add(key);
		});
	};

	const apply = async (state: OrgMergeState) => {
		const result = await control.run(
			`apply:${state.batchId}`,
			state.batchId,
			() => runMergeStep("apply", state.batchId),
		);
		if (!result) return;
		setConfirming(false);
		if (result.answer) {
			toast.success("Dữ liệu đã chuyển. Còn bước Hoàn tất sau vài phút.");
			onOpenMerge(state.batchId);
			return;
		}
		control.land(null);
		const { code, mergeReport, phase } = result.problem;
		// Chưa có gì đổi và chỉ cần xem trước lại thì ở nguyên đây; còn lại thì
		// danh sách mới cho biết phải làm gì.
		if (code === "BLOCKED" && mergeReport) {
			setPlan(
				(current) =>
					current && { ...current, report: mergeReport, state: null },
			);
		} else if (code === "DATA_CHANGED" || code === "CHECK_EXPIRED") {
			setPlan((current) => current && { ...current, state: null });
		} else if (code === "WRONG_PHASE" && phase === "cancelled") {
			control.showProblem({ ...result.problem, message: REPLACED });
			setPlan((current) => current && { ...current, state: null });
		} else {
			onClose();
		}
	};

	const pairsChanged = plan !== null && !sameKeys(plan.approved, approved);
	const missingPairs =
		plan?.studentPairs.filter(
			(pair) => pair.required && !approved.has(pairKey(pair)),
		).length ?? 0;
	const tooManyPairs = approved.size > ORG_MERGE_STUDENT_PAIRS_MAX;
	const expiresAt = plan?.state?.check?.expiresAt;
	const expired = expiresAt !== undefined && Date.parse(expiresAt) <= now;
	const replaced = control.merges.some(
		({ batchId, phase }) =>
			batchId === plan?.state?.batchId && phase === "cancelled",
	);
	const ready =
		plan?.state?.actions.includes("apply") === true &&
		!expired &&
		!replaced &&
		!pairsChanged;
	const source = sources.data?.sources.find(
		({ orgId }) => orgId === choice.sourceOrgId,
	);
	const center = centers.data?.centers.find(
		({ orgId }) => orgId === choice.targetOrgId,
	);
	const chosenPairs = (plan?.studentPairs ?? []).filter((pair) =>
		plan?.approved.has(pairKey(pair)),
	);
	const canCheck =
		choice.sourceOrgId !== "" &&
		choice.targetOrgId !== "" &&
		!tooManyPairs &&
		!control.blocked;
	const blockerCount = plan?.report.blockers.length ?? 0;

	return (
		<div className="flex flex-col gap-5">
			<Card className="flex flex-col gap-5 p-5">
				<StepHeading step={1}>Chọn giáo viên và trung tâm</StepHeading>
				<QuerySection
					query={sources}
					loadingText="Đang tải danh sách giáo viên…"
					errorText="Không tải được danh sách giáo viên."
				>
					{(data) => (
						<SourcePicker
							sources={data.sources}
							value={choice.sourceOrgId}
							disabled={control.blocked}
							onChange={(sourceOrgId) => choose({ sourceOrgId })}
						/>
					)}
				</QuerySection>
				<QuerySection
					query={centers}
					loadingText="Đang tải danh sách trung tâm…"
					errorText="Không tải được danh sách trung tâm."
				>
					{(data) => (
						<CenterPicker
							centers={data.centers}
							value={choice.targetOrgId}
							disabled={control.blocked}
							onChange={(targetOrgId) => choose({ targetOrgId })}
						/>
					)}
				</QuerySection>
				<div className="flex flex-wrap items-center gap-3">
					<Button
						disabled={!canCheck}
						variant={plan ? "outline" : "default"}
						className="min-h-11 sm:min-h-9"
						onClick={() => void check()}
					>
						{checking ? "Đang kiểm tra…" : plan ? "Xem trước lại" : "Xem trước"}
					</Button>
					<p className="text-muted-foreground text-sm">
						Xem trước chỉ đếm, chưa chuyển dữ liệu nào.
					</p>
				</div>
			</Card>

			{control.problem && (
				<ProblemPanel
					// Danh sách việc cần làm đã hiện đầy đủ ở phần kết quả ngay dưới.
					problem={
						plan
							? { ...control.problem, mergeReport: undefined }
							: control.problem
					}
					control={control}
				/>
			)}

			{plan && (
				<Card className="flex flex-col gap-5 p-5" data-testid="merge-plan">
					<div
						ref={resultRef}
						tabIndex={-1}
						className="flex flex-wrap items-center justify-between gap-2 outline-none"
					>
						<StepHeading step={2}>Kết quả xem trước</StepHeading>
						{blockerCount > 0 ? (
							<StatusChip tone="danger">
								Chưa gộp được, còn {blockerCount} việc
							</StatusChip>
						) : ready ? (
							<StatusChip tone="ok">Gộp được</StatusChip>
						) : (
							<StatusChip tone="warn">Cần xem trước lại</StatusChip>
						)}
					</div>
					<MergeParties
						teacherName={
							source?.teacherName ??
							plan.state?.teacherName ??
							initial?.teacherName ??
							""
						}
						teacherEmail={source?.teacherEmail ?? null}
						targetName={
							center?.displayName ??
							plan.state?.targetName ??
							initial?.targetName ??
							""
						}
					/>
					{blockerCount > 0 && (
						<section className="flex flex-col gap-3">
							<h3 className="font-semibold text-sm">Việc cần xử lý trước</h3>
							<BlockerList
								blockers={plan.report.blockers}
								actions={{
									RELEASED_MERGE_UNVERIFIED: unverified && (
										<Button
											variant="outline"
											size="sm"
											disabled={control.running !== null}
											className="min-h-11 sm:min-h-8"
											onClick={() => onOpenMerge(unverified.batchId)}
										>
											Mở lần gộp cần đối chiếu
										</Button>
									),
								}}
							/>
							<ReferenceTable report={plan.report} />
						</section>
					)}
					{plan.studentPairs.length > 0 && (
						<PairPicker
							pairs={plan.studentPairs}
							approved={approved}
							disabled={control.blocked}
							unknownBefore={
								unknownBefore &&
								plan.approved.size === 0 &&
								choice.sourceOrgId === initial?.sourceOrgId &&
								choice.targetOrgId === initial.targetOrgId
							}
							onToggle={toggle}
						/>
					)}
					<MergeSummary report={plan.report} />

					<div className="flex flex-col gap-3 border-t pt-4">
						<StepHeading step={3}>Xác nhận</StepHeading>
						{tooManyPairs ? (
							<p role="alert" className="text-sm">
								Mỗi lần chỉ ghép được tối đa {ORG_MERGE_STUDENT_PAIRS_MAX} cặp.
								Hãy bỏ bớt các cặp không bắt buộc.
							</p>
						) : pairsChanged ? (
							<p className="text-sm">
								{plan.dropped.length > 0 &&
									`Không còn trùng nên không ghép nữa: ${plan.dropped.map(({ sourceName, targetName }) => `${sourceName} với ${targetName}`).join(", ")}. `}
								{missingPairs > 0
									? `Còn ${missingPairs} cặp trùng email chưa duyệt. Duyệt, hoặc sửa email của một hồ sơ, rồi xem trước lại.`
									: "Danh sách cặp đã duyệt vừa đổi. Xem trước lại để có số liệu đúng."}
							</p>
						) : ready ? (
							<p className="text-sm">
								Kết quả này dùng được tới {formatFeedbackTime(expiresAt)}. Quá
								giờ thì xem trước lại.
							</p>
						) : blockerCount > 0 ? (
							<p className="text-sm">
								Xử lý xong các việc ở trên rồi xem trước lại.
							</p>
						) : (
							<p className="text-sm">
								{replaced
									? REPLACED
									: "Kết quả này không còn dùng được. Hãy xem trước lại."}
							</p>
						)}
						<div className="flex flex-wrap gap-2">
							{ready && (
								<Button
									disabled={control.blocked}
									className="min-h-11 sm:min-h-9"
									onClick={() => setConfirming(true)}
								>
									Gộp vào trung tâm…
								</Button>
							)}
							{!ready && (
								<Button
									disabled={!canCheck}
									className="min-h-11 sm:min-h-9"
									onClick={() => void check()}
								>
									{checking ? "Đang kiểm tra…" : "Xem trước lại"}
								</Button>
							)}
							<Button
								variant="outline"
								disabled={control.running !== null}
								className="min-h-11 sm:min-h-9"
								onClick={onClose}
							>
								Đóng
							</Button>
						</div>
					</div>
				</Card>
			)}

			{confirming && plan?.state && (
				<ApplyDialog
					teacherName={plan.state.teacherName}
					teacherEmail={source?.teacherEmail ?? null}
					targetName={plan.state.targetName}
					pairs={{
						approved: chosenPairs,
						leftApart: plan.studentPairs.length - chosenPairs.length,
					}}
					outdated={
						ready || applying
							? null
							: replaced
								? REPLACED
								: "Kết quả xem trước đã quá hạn. Đóng lại rồi xem trước lại."
					}
					busy={applying}
					onClose={() => {
						setConfirming(false);
						// Nút đã mở hộp thoại không còn nữa.
						if (!ready) resultRef.current?.focus();
					}}
					onConfirm={() => plan.state && void apply(plan.state)}
				/>
			)}
		</div>
	);
}
