import { useNavigate } from "@tanstack/react-router";
import {
	ASSIGNMENT_TEST_OTHER_MAX_PARTS,
	ASSIGNMENT_TEST_OTHER_SKILL,
	ASSIGNMENT_TEST_PRESETS,
	type AssignmentBand,
	type AssignmentSkill,
	type AssignmentWritingSection,
	assignmentTestPartLabel,
	isExternalAssignmentImageUrl,
	type KernelAssignmentTestRow,
} from "@teacher-os/api/contracts";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import {
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { AnswersCheckingPanel } from "@/components/assignment-tests/answers-checking-panel";
import { PromptPickerDialog } from "@/components/assignment-tests/prompt-picker-dialog";
import {
	buildTestPayload,
	emptyTestHeader,
	formatTimeLimit,
	TestHeaderForm,
	type TestHeaderFormValue,
	testUpdatePayload,
} from "@/components/assignment-tests/test-header-form";
import { TestPartSlot } from "@/components/assignment-tests/test-part-slot";
import {
	TestTakePreview,
	type TestTakePreviewPart,
} from "@/components/assignment-tests/test-take-preview";
import {
	emptyComposer,
	isAutoSkill,
	isImageBased,
	kindOf,
	partOf,
	type QuestionItem,
} from "@/components/assignments/assignment-presets";
import {
	applyComposerFieldChange,
	clozeStemIssue,
	imagePinIssue,
	invalidMcqChoiceIssue,
	optionBankIssue,
	structuralChangeKind,
	structuralChangeLosesContent,
	wordBankIssue,
} from "@/components/assignments/composer-transitions";
import {
	hasComposerListeningAudio,
	previewDraftFrom,
} from "@/components/assignments/new-assignment-helpers";
import {
	type ComposerValue,
	PromptComposer,
} from "@/components/assignments/prompt-composer";
import {
	AuthoringClassField,
	useAuthoringClass,
} from "@/components/content/authoring-class-field";
import { KernelSubmitNotice } from "@/components/modals/kernel-submit-notice";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChipFilter } from "@/components/ui/chip-filter";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SectionLabel } from "@/components/ui/section-label";
import {
	ASSIGNMENT_TEST_DRAFT_SCHEMA_VERSION,
	clearAssignmentTestDraft,
	readAssignmentTestDraft,
	saveAssignmentTestDraft,
	testDraftHasContent,
} from "@/lib/assignment-test-draft-store";
import { canonicalJson } from "@/lib/canonical-json";
import {
	isPrivateContent,
	isSomeoneElsesPrivate,
	useCanEditContent,
} from "@/lib/content-ownership";
import { useData } from "@/lib/data-store";
import type { AssignmentPrompt } from "@/lib/mock-data";
import {
	type AnswerKeyPartChange,
	collectionOptions,
	composerFromPrompt,
	groupOptions,
	mergeOtherSlots,
	nextOtherSlot,
	otherSlotsOf,
	partsSetPayload,
	type SavedTestParts,
	savedTestParts,
} from "@/lib/repos/assignment-tests";
import {
	normalizeDraftItems,
	normalizeLegacyRichText,
} from "@/lib/rich-text-legacy";
import {
	previewDraftFromPrompt,
	sanitizeComposerDraftImageUrl,
} from "@/lib/student-preview";
import { computeTestRanges } from "@/lib/test-ranges";
import {
	kernelFailureMessage,
	useKernelFormSubmit,
} from "@/lib/use-kernel-form-submit";

/**
 * Test builder shell (phase-03 Task 3.3): outline trái + editor phải theo
 * bố cục Selfomy. Mọi slot render từ ASSIGNMENT_TEST_PRESETS[skill], riêng
 * preset Other từ danh sách phần do giáo viên tự thêm —
 * KHÔNG hard-code p1/p2/p3; đánh số CHỈ từ computeTestRanges. Composer nhúng
 * luôn lockPart (skill/part của slot không đổi được mid-test).
 */
interface OpenComposer {
	part: string;
	/** null = soạn mới; id = chỉnh prompt đã gán (PATCH). */
	promptId: string | null;
	value: ComposerValue;
	/** #630: giá trị composer NGAY LÚC MỞ cho prompt đã có — chuẩn so sánh
	 * field-diff khi Cập nhật đề (field không đổi thì không gửi). null =
	 * soạn mới (create gửi đầy đủ như cũ). */
	baseline: ComposerValue | null;
	status: "draft" | "ready";
}

const headerOf = (test: KernelAssignmentTestRow): TestHeaderFormValue => ({
	title: test.title,
	description: test.description ?? "",
	skill: test.skill,
	timeLimit:
		test.timeLimitSeconds != null ? formatTimeLimit(test.timeLimitSeconds) : "",
	collection: test.collection ?? "",
	testGroup: test.testGroup ?? "",
});

const promptIdsOf = (test: KernelAssignmentTestRow): Record<string, string> =>
	Object.fromEntries(test.parts.map((part) => [part.part, part.promptId]));

const overridesOf = (test: KernelAssignmentTestRow): Record<string, number> =>
	Object.fromEntries(
		test.parts.flatMap(({ part, qStartOverride }) =>
			qStartOverride == null ? [] : [[part, qStartOverride]],
		),
	);

const COPIED_ON_CREATE =
	"Đề riêng của giáo viên khác. Tạo bộ đề xong, bạn có bản sao của mình và sửa được trên bản đó.";

export function TestBuilderShell({
	mode,
	test,
	onAssign,
}: {
	mode: "create" | "edit";
	test?: KernelAssignmentTestRow;
	/** Mở hộp thoại giao bộ đề đã lưu; vắng mặt khi người xem không được giao. */
	onAssign?: () => void;
}) {
	const navigate = useNavigate();
	const submit = useKernelFormSubmit();
	const { data, dataOutdated } = useData();
	const canEditContent = useCanEditContent();
	// Mỗi lần lưu thay cả bộ part: chưa có dữ liệu mới nhất mà lưu thì mất part.
	const needsReload = mode === "edit" && dataOutdated;
	const blocked = submit.submitBlocked || needsReload;
	/** Bộ đề chưa có thì chưa có bản sao: sửa lúc này là sửa đề của người khác. */
	const isCopiedOnCreate = useCallback(
		(prompt: AssignmentPrompt) =>
			mode === "create" && isSomeoneElsesPrivate(prompt),
		[mode],
	);
	// Part soạn mới trong bộ đề dùng cùng lớp với bộ đề, để ai thấy bộ đề cũng
	// thấy đủ part.
	const authoringClass = useAuthoringClass(test?.ownership?.classId);
	// Bộ đề mới của giáo viên đứng lớp là bộ đề riêng; vai trò khác soạn thẳng vào
	// kho chung.
	const inSharedBank = test ? !isPrivateContent(test) : !authoringClass.enabled;

	// Draft restore (create only): phiên soạn dở được đưa thẳng vào state,
	// banner chỉ quyết giữ hay bỏ — mirror `/assignments/new` (FR6).
	const [bannerDraft] = useState(() =>
		mode === "create" ? readAssignmentTestDraft() : null,
	);
	const [bannerOpen, setBannerOpen] = useState(() => bannerDraft !== null);
	const [header, setHeader] = useState<TestHeaderFormValue>(() => {
		if (bannerDraft)
			return {
				...emptyTestHeader(),
				title: bannerDraft.test.title,
				description: bannerDraft.test.description,
				skill: bannerDraft.test.skill,
				timeLimit:
					bannerDraft.test.timeLimitSeconds != null
						? formatTimeLimit(bannerDraft.test.timeLimitSeconds)
						: "",
				collection: bannerDraft.test.collection,
				testGroup: bannerDraft.test.testGroup,
			};
		if (mode === "edit" && test) return headerOf(test);
		return emptyTestHeader();
	});
	const isOther = header.skill === ASSIGNMENT_TEST_OTHER_SKILL;
	const [assigned, setAssigned] = useState<Record<string, string | null>>(() =>
		mode === "edit" && test
			? promptIdsOf(test)
			: // Đề đã bị xóa khỏi ngân hàng thì không khôi phục được.
				Object.fromEntries(
					Object.entries(bannerDraft?.assigned ?? {}).filter(([, promptId]) =>
						data.assignmentPrompts.some(({ id }) => id === promptId),
					),
				),
	);
	/** Các phần của preset Other, theo thứ tự trên màn hình. */
	const [otherSlots, setOtherSlots] = useState<string[]>(
		() => bannerDraft?.otherSlots ?? otherSlotsOf(test?.parts ?? []),
	);
	/** Bộ đề đã tạo nhưng chưa gắn được phần: lưu tiếp vào nó, không tạo bộ mới. */
	const [createdTestId, setCreatedTestId] = useState<string | undefined>(() =>
		data.assignmentTests.some(
			({ id, parts }) =>
				id === bannerDraft?.createdTestId && parts.length === 0,
		)
			? bannerDraft?.createdTestId
			: undefined,
	);
	/** Lần tạo bị mất phản hồi: có thể bộ đề đã nằm trên máy chủ. */
	const [lostCreate, setLostCreate] = useState<{
		title: string;
		knownIds: ReadonlySet<string>;
	} | null>(() =>
		bannerDraft?.unconfirmedTitle
			? { title: bannerDraft.unconfirmedTitle, knownIds: new Set() }
			: null,
	);
	useEffect(() => {
		if (!lostCreate) return;
		const landed = data.assignmentTests.find(
			({ id, title, skill, parts }) =>
				!lostCreate.knownIds.has(id) &&
				title === lostCreate.title &&
				skill === ASSIGNMENT_TEST_OTHER_SKILL &&
				parts.length === 0,
		);
		if (!landed) return;
		setCreatedTestId(landed.id);
		setLostCreate(null);
	}, [lostCreate, data.assignmentTests]);
	const [overrides, setOverrides] = useState<Record<string, number | null>>(
		() => (mode === "edit" && test ? overridesOf(test) : {}),
	);
	const [slotDrafts, setSlotDrafts] = useState<
		Record<string, ComposerValue | null>
	>(() => {
		if (!bannerDraft) return {};
		const normalized: Record<string, ComposerValue | null> = {};
		for (const [partKey, slot] of Object.entries(bannerDraft.slotDrafts)) {
			normalized[partKey] = slot
				? {
						...slot,
						prompt: normalizeLegacyRichText(slot.prompt),
						passage: normalizeLegacyRichText(slot.passage),
						intro: normalizeLegacyRichText(slot.intro),
						transcript: normalizeLegacyRichText(slot.transcript),
						note: normalizeLegacyRichText(slot.note),
						wordBank: Array.isArray(slot.wordBank) ? slot.wordBank : [],
						items: normalizeDraftItems(slot.items),
					}
				: null;
		}
		return normalized;
	});
	const [composer, setComposer] = useState<OpenComposer | null>(null);
	const [pickerPart, setPickerPart] = useState<string | null>(null);
	const [showHeaderErrors, setShowHeaderErrors] = useState(false);
	const [answersOpen, setAnswersOpen] = useState(false);
	/** Key đã dán, theo nhóm soát (bộ theo kỹ năng chỉ có một nhóm). */
	const [answersKeyText, setAnswersKeyText] = useState<Record<string, string>>(
		{},
	);
	const [showComposerErrors, setShowComposerErrors] = useState(false);
	const [composerAudioUploading, setComposerAudioUploading] = useState(false);
	const [savedNotice, setSavedNotice] = useState<string | null>(null);
	const [previewOpen, setPreviewOpen] = useState(false);

	const slots = useMemo(() => {
		if (isOther)
			return otherSlots.map((part, index) => ({
				part,
				label: assignmentTestPartLabel(header.skill, part, index),
			}));
		// Slot catalog duy nhất — mọi skill render từ đây (risk: hard-code
		// reading slots trong component).
		return (
			ASSIGNMENT_TEST_PRESETS[header.skill as AssignmentSkill]?.slots ?? []
		);
	}, [header.skill, isOther, otherSlots]);

	const promptById = useMemo(() => {
		const map = new Map<string, AssignmentPrompt>();
		for (const prompt of data.assignmentPrompts) map.set(prompt.id, prompt);
		return map;
	}, [data.assignmentPrompts]);

	const slotViews = useMemo(() => {
		// computeTestRanges là NGUỒN SỐ DUY NHẤT — không dùng qStart tĩnh của
		// preset part (contract test cấm chuỗi đó trong thư mục này).
		const ranges = computeTestRanges({
			restartEachPart: isOther,
			parts: slots.map((slot) => {
				const promptId = assigned[slot.part];
				const prompt = promptId ? (promptById.get(promptId) ?? null) : null;
				return {
					part: slot.part,
					qStartOverride: overrides[slot.part] ?? null,
					promptQuestions: prompt?.questions ?? [],
				};
			}),
		});
		const rangeByPart = new Map(ranges.map((range) => [range.part, range]));
		return slots.map((slot) => {
			const promptId = assigned[slot.part];
			const prompt = promptId ? (promptById.get(promptId) ?? null) : null;
			const range = rangeByPart.get(slot.part);
			return {
				...slot,
				prompt,
				qStart: range?.qStart ?? 1,
				count: range?.count ?? 0,
			};
		});
	}, [slots, assigned, overrides, promptById, isOther]);

	const assignedCount = slotViews.filter((slot) => slot.prompt).length;
	const totalQuestions = slotViews.reduce(
		(sum, slot) => sum + (slot.prompt ? slot.count : 0),
		0,
	);

	// Panel Soát đáp án (phase-05): chỉ part có prompt — questions đọc từ
	// snapshot (promptById), panel không fetch riêng.
	const answerSlots = useMemo(
		() =>
			slotViews
				.filter((slot) => slot.prompt !== null && assigned[slot.part])
				.map((slot) => ({
					part: slot.part,
					label: slot.label,
					promptId: assigned[slot.part] as string,
					qStart: slot.qStart,
					kind: kindOf(slot.prompt?.type ?? slot.prompt?.genre ?? ""),
					type: slot.prompt?.type ?? slot.prompt?.genre ?? "",
					optionBank: slot.prompt?.optionBank ?? [],
					questions: slot.prompt?.questions ?? [],
					readOnly: slot.prompt
						? !canEditContent(slot.prompt) || isCopiedOnCreate(slot.prompt)
						: false,
				})),
		[slotViews, assigned, canEditContent, isCopiedOnCreate],
	);

	const collections = useMemo(
		() => collectionOptions(data.assignmentTests),
		[data.assignmentTests],
	);
	const groups = useMemo(
		() => groupOptions(data.assignmentTests),
		[data.assignmentTests],
	);

	const built = buildTestPayload(header);
	/** Giao là giao bản đã lưu, nên còn thay đổi chưa lưu thì phải lưu trước. */
	const hasUnsavedChanges =
		composer !== null ||
		(test !== undefined &&
			canonicalJson(built) !== canonicalJson(buildTestPayload(headerOf(test))));

	const saveDraft = useCallback(() => {
		if (mode !== "create") return;
		const testMeta = {
			title: header.title,
			description: header.description,
			skill: header.skill,
			timeLimitSeconds: built.ok ? built.payload.timeLimitSeconds : null,
			collection: header.collection,
			testGroup: header.testGroup,
		};
		const picked = Object.fromEntries(
			Object.entries(assigned).flatMap(([part, promptId]) =>
				promptId ? [[part, promptId]] : [],
			),
		);
		if (!testDraftHasContent(testMeta, slotDrafts, picked)) return;
		saveAssignmentTestDraft({
			schemaVersion: ASSIGNMENT_TEST_DRAFT_SCHEMA_VERSION,
			savedAt: Date.now(),
			test: testMeta,
			slotDrafts,
			assigned: picked,
			...(isOther ? { otherSlots } : {}),
			...(createdTestId ? { createdTestId } : {}),
			...(lostCreate ? { unconfirmedTitle: lostCreate.title } : {}),
		});
	}, [
		mode,
		header,
		slotDrafts,
		built,
		assigned,
		isOther,
		otherSlots,
		createdTestId,
		lostCreate,
	]);

	// Debounced autosave (create only): form + slot drafts, skip untouched.
	useEffect(() => {
		const timer = setTimeout(saveDraft, 1000);
		return () => clearTimeout(timer);
	}, [saveDraft]);

	const slotIdPrefix = useId();
	const assignNoteId = useId();
	const slotDomId = (part: string) => `${slotIdPrefix}-${part}`;
	/** Phần cần nhận focus sau khi thêm hoặc bỏ phần. */
	const [focusSlot, setFocusSlot] = useState<string | null>(null);
	useEffect(() => {
		if (!focusSlot) return;
		document
			.getElementById(`${slotIdPrefix}-${focusSlot}`)
			?.querySelector<HTMLButtonElement>("button:not(:disabled)")
			?.focus();
		setFocusSlot(null);
	}, [focusSlot, slotIdPrefix]);

	function addOtherSlot() {
		const part = nextOtherSlot(otherSlots);
		if (!part) return;
		setSavedNotice(null);
		setOtherSlots((current) => [...current, part]);
		setFocusSlot(part);
	}

	/** Phần trống chưa từng gửi lên máy chủ nên bỏ đi không cần lưu. */
	function removeOtherSlot(part: string) {
		const index = otherSlots.indexOf(part);
		const next = otherSlots.filter((slot) => slot !== part);
		setOtherSlots(next);
		setFocusSlot(next[Math.max(0, index - 1)] ?? null);
	}

	function handleHeaderChange(patch: Partial<TestHeaderFormValue>) {
		setSavedNotice(null);
		setHeader((current) => ({ ...current, ...patch }));
	}

	const [pendingConfirm, setPendingConfirm] = useState<
		| { kind: "skill"; skill: string; message: string }
		| { kind: "type"; message: string; patch: Partial<ComposerValue> }
		| null
	>(null);

	function applySkillChange(skill: string) {
		const defaultTime = emptyTestHeader().timeLimit;
		setHeader((current) => ({
			...current,
			skill,
			// 60 phút là của đề IELTS; bộ tự do để giáo viên tự đặt.
			timeLimit:
				skill === ASSIGNMENT_TEST_OTHER_SKILL
					? current.timeLimit === defaultTime
						? ""
						: current.timeLimit
					: isOther && current.timeLimit.trim() === ""
						? defaultTime
						: current.timeLimit,
		}));
		setOtherSlots(otherSlotsOf([]));
		setLostCreate(null);
		setAssigned({});
		setOverrides({});
		setSlotDrafts({});
		setComposer(null);
	}

	function handleSkillChange(skill: string) {
		const hasWork =
			Object.values(assigned).some(Boolean) ||
			Object.values(slotDrafts).some(Boolean);
		if (hasWork) {
			setPendingConfirm({
				kind: "skill",
				skill,
				message:
					"Đổi kỹ năng sẽ xóa các part đã gán và bản nháp slot của kỹ năng cũ. Tiếp tục?",
			});
			return;
		}
		applySkillChange(skill);
	}

	/** Lần lưu part gần nhất mà máy chủ đã trả mã đề thật sự được gắn. */
	const lastSaved = useRef<SavedTestParts | null>(null);
	const lastSent = useRef<Record<string, string>>({});
	const pendingSaves = useRef(0);
	/** Vừa tải lại sau một lần lưu không rõ kết quả: chỉ dữ liệu máy chủ là đúng. */
	const [followServer, setFollowServer] = useState(false);
	const [wasOutdated, setWasOutdated] = useState(needsReload);
	if (wasOutdated !== needsReload) {
		setWasOutdated(needsReload);
		// Kể cả khi nơi khác tải lại: part trên màn hình vẫn là của dữ liệu cũ.
		if (!needsReload) setFollowServer(true);
	}

	/**
	 * Đổi sang đúng mã đang nằm trong bộ đề, kể cả ở đề đang mở để sửa: giữ mã cũ
	 * thì lần sửa sau ghi vào đề gốc của đồng nghiệp.
	 */
	const showSavedParts = useCallback(({ sent, attached }: SavedTestParts) => {
		setAssigned(attached);
		setComposer((current) => {
			const promptId = current ? attached[current.part] : undefined;
			return current?.promptId &&
				promptId &&
				sent[current.part] === current.promptId
				? { ...current, promptId }
				: current;
		});
	}, []);

	useEffect(() => {
		if (!followServer || !test) return;
		showSavedParts({ sent: lastSent.current, attached: promptIdsOf(test) });
		if (test.skill === ASSIGNMENT_TEST_OTHER_SKILL) {
			const saved = otherSlotsOf(test.parts);
			setOtherSlots((current) =>
				test.parts.length > 0 ? mergeOtherSlots(current, saved) : current,
			);
		}
		setOverrides(overridesOf(test));
	}, [followServer, test, showSavedParts]);

	async function persistParts(
		nextAssigned: Record<string, string | null>,
		rollback: {
			part: string;
			promptId: string | null;
			override?: number | null;
		},
	) {
		if (mode !== "edit" || !test) return;
		const parts = partsSetPayload(
			header.skill,
			nextAssigned,
			overrides,
			otherSlots,
		);
		setFollowServer(false);
		pendingSaves.current += 1;
		const result = await submit.run({
			type: "set-assignment-test-parts",
			testId: test.id,
			parts,
		});
		pendingSaves.current -= 1;
		const failed = result === null || result.kind === "definite-failure";
		if (!failed) {
			lastSent.current = Object.fromEntries(
				parts.map((item) => [item.part, item.promptId]),
			);
			lastSaved.current =
				result.kind === "outcome-unknown"
					? null
					: savedTestParts(parts, result.promptIds);
		}
		// Mỗi lần lưu thay cả bộ part, và các lần lưu chạy lần lượt: chỉ dùng câu trả
		// lời cuối, không ghép mã của hai lần.
		if (lastSaved.current && pendingSaves.current === 0) {
			showSavedParts(lastSaved.current);
		} else if (failed) {
			setAssigned((current) => ({
				...current,
				[rollback.part]: rollback.promptId,
			}));
		}
		if (failed) {
			if (rollback.override !== undefined) {
				setOverrides((current) => ({
					...current,
					[rollback.part]: rollback.override ?? null,
				}));
			}
		}
	}

	/** Phase-05 Apply: PATCH questions của 1 part (giữ stem/opts/pin, chỉ
	 * thay answer/alts). false = lỗi/chưa refresh → Apply dừng ở part đó. */
	async function patchAnswerKeyPart(change: AnswerKeyPartChange) {
		const result = await submit.run({
			type: "update-assignment-prompt",
			promptId: change.promptId,
			payload: { questions: change.questions },
		});
		return result?.kind === "refreshed";
	}

	function handleAssign(part: string, promptId: string) {
		setPickerPart(null);
		setSavedNotice(null);
		const prevPromptId = assigned[part] ?? null;
		const next = { ...assigned, [part]: promptId };
		setAssigned(next);
		// Part đã vào test từ ngân hàng — bản nháp slot (nếu có) hết tác dụng.
		setSlotDrafts((current) => ({ ...current, [part]: null }));
		if (mode === "edit") {
			void persistParts(next, { part, promptId: prevPromptId });
		}
	}

	function handleRemoveSlot(part: string) {
		setSavedNotice(null);
		// Chỉ gỡ khỏi test — prompt vẫn nằm nguyên trong ngân hàng.
		const prevPromptId = assigned[part] ?? null;
		const prevOverride = overrides[part] ?? null;
		const next = { ...assigned, [part]: null };
		setAssigned(next);
		setOverrides((current) => ({ ...current, [part]: null }));
		if (mode === "edit") {
			void persistParts(next, {
				part,
				promptId: prevPromptId,
				override: prevOverride,
			});
		}
	}

	function openComposeNew(part: string) {
		const draft = slotDrafts[part];
		const preset = partOf(header.skill, part);
		setComposer({
			part,
			promptId: null,
			baseline: null,
			value: draft
				? {
						...draft,
						skill: header.skill,
						part,
						// Slot drafts may be legacy plain text — same adapter rule as
						// /assignments/new: never load plain \n into the editor raw.
						prompt: normalizeLegacyRichText(draft.prompt),
						passage: normalizeLegacyRichText(draft.passage),
						intro: normalizeLegacyRichText(draft.intro),
						transcript: normalizeLegacyRichText(draft.transcript),
						note: normalizeLegacyRichText(draft.note),
						items: normalizeDraftItems(draft.items),
					}
				: {
						skill: header.skill,
						part,
						type: preset.types[0].id,
						band: "7.0",
						...emptyComposer(header.skill, preset.types[0].id),
					},
			status: "draft",
		});
	}

	function openEditAssigned(part: string) {
		const promptId = assigned[part];
		const prompt = promptId ? promptById.get(promptId) : undefined;
		if (!prompt) return;
		// Baseline = composer value lúc mở — field-diff so với đây khi
		// Cập nhật đề (#630), không phải so với từng cú nhập.
		const restored = composerFromPrompt(prompt);
		setComposer({
			part,
			promptId,
			value: restored,
			baseline: restored,
			status: prompt.status,
		});
	}

	function closeComposer() {
		setComposer(null);
		setShowComposerErrors(false);
		setComposerAudioUploading(false);
	}

	function handleComposerFieldChange(patch: Partial<ComposerValue>) {
		if (!composer) return;
		const change = structuralChangeKind(composer.value, patch);
		// lockPart: skill/part không bao giờ đến từ UI; patch lạ bị bỏ.
		if (change === "skill" || change === "part") return;
		if (
			change === "type" &&
			structuralChangeLosesContent(composer.value, patch)
		) {
			setPendingConfirm({
				kind: "type",
				message:
					"Đổi dạng đề sẽ xóa câu hỏi, đáp án và câu lệnh đã soạn của dạng hiện tại. Tiếp tục?",
				patch,
			});
			return;
		}
		const value = applyComposerFieldChange(composer.value, patch);
		setComposer({ ...composer, value });
		// Live autosave draft của slot (create flow) — refresh giữa chừng không
		// mất nội dung đang soạn dở.
		if (composer.promptId === null)
			setSlotDrafts((current) => ({ ...current, [composer.part]: value }));
	}

	const composerErrors = useMemo(() => {
		if (!composer) return {};
		return composerFieldErrors(composer.value, composer.status);
	}, [composer]);

	const composerCanSave = composer
		? composerSaveAllowed(composer.value, composer.status, composerErrors)
		: false;

	async function handleComposerSave() {
		if (!composer || !composerCanSave || composerAudioUploading) {
			setShowComposerErrors(true);
			return;
		}
		setShowComposerErrors(true);
		if (composer.promptId) {
			// assignmentPromptUpdateSchema omits skill/part and is .strict();
			// field-diff (#630) đã bỏ field khóa nội dung không đổi.
			const result = await submit.run({
				type: "update-assignment-prompt",
				promptId: composer.promptId,
				payload: composerUpdatePromptPayload(
					composer.value,
					composer.status,
					composer.baseline,
				),
			});
			if (result?.kind === "refreshed") closeComposer();
			return;
		}
		const payload = composerToPromptPayload(composer.value, composer.status);
		const result = await submit.run({
			type: "create-assignment-prompt",
			payload: { ...payload, ...authoringClass.payload },
		});
		if (result?.kind === "refreshed") {
			const promptId = result.id;
			closeComposer();
			if (promptId) handleAssign(composer.part, promptId);
			else
				submit.setError(
					"Đã lưu đề vào ngân hàng nhưng chưa xác nhận được id — gán lại part từ ngân hàng.",
				);
		}
	}

	async function handleHeaderSubmit() {
		setShowHeaderErrors(true);
		setSavedNotice(null);
		if (!built.ok) return;
		if (createdTestId) {
			const saved = await submit.run({
				type: "update-assignment-test",
				testId: createdTestId,
				payload: testUpdatePayload(built.payload),
			});
			if (saved?.kind === "refreshed" || saved?.kind === "committed")
				await attachParts(createdTestId);
			return;
		}
		const knownIds = new Set(data.assignmentTests.map(({ id }) => id));
		const result = await submit.run(
			mode === "edit" && test
				? {
						type: "update-assignment-test",
						testId: test.id,
						payload: testUpdatePayload(built.payload),
					}
				: {
						type: "create-assignment-test",
						payload: { ...built.payload, ...authoringClass.payload },
					},
		);
		// Write có thể đã lưu (refreshed/committed/outcome-unknown) — draft
		// không được hồi sinh; definite-failure chắc CHƯA lưu → giữ draft.
		if (
			mode === "create" &&
			!isOther &&
			(result?.kind === "refreshed" ||
				result?.kind === "committed" ||
				result?.kind === "outcome-unknown")
		)
			clearAssignmentTestDraft();
		if (result?.kind === "committed" && isOther) setCreatedTestId(result.id);
		if (result?.kind === "outcome-unknown" && isOther)
			setLostCreate({ title: built.payload.title, knownIds });
		if (result?.kind !== "refreshed") return;
		if (mode === "edit") {
			setSavedNotice("Đã lưu thông tin bộ đề.");
			return;
		}
		const testId = result.id;
		if (!testId) {
			submit.setError(
				"Đã tạo bộ đề nhưng chưa xác nhận được id — tìm bộ đề trong danh sách để tiếp tục.",
			);
			return;
		}
		await attachParts(testId);
	}

	/** Gắn các phần vào bộ đề vừa tạo rồi mở trang sửa. */
	async function attachParts(testId: string) {
		const parts = partsSetPayload(
			header.skill,
			assigned,
			overrides,
			otherSlots,
		);
		if (parts.length > 0) {
			const saved = await submit.run({
				type: "set-assignment-test-parts",
				testId,
				parts,
			});
			// Bộ tự do chỉ có các đề đã chọn: rời trang là mất hết, nên ở lại để lưu
			// tiếp vào đúng bộ vừa tạo.
			if (
				isOther &&
				saved?.kind !== "refreshed" &&
				saved?.kind !== "committed"
			) {
				setCreatedTestId(testId);
				return;
			}
			// Trang này đóng lại ngay sau đây, nên lý do phải hiện ở thông báo nổi.
			if (saved?.kind === "definite-failure") {
				toast.error("Đã tạo bộ đề nhưng chưa gán được các part.", {
					description: kernelFailureMessage(saved.error),
				});
			}
		}
		if (isOther) clearAssignmentTestDraft();
		navigate({ to: "/assignments/tests/$id", params: { id: testId } });
	}

	async function handleReconcile() {
		const applied = await submit.reconcile();
		if (!applied) return;
		if (mode === "create" && built.ok && !isOther) {
			// Snapshot mới nhất đã vào store — đối chiếu bằng title+skill.
			const row = data.assignmentTests.find(
				(candidate) =>
					candidate.title === built.payload.title &&
					candidate.skill === built.payload.skill,
			);
			if (row) {
				clearAssignmentTestDraft();
				navigate({ to: "/assignments/tests/$id", params: { id: row.id } });
				return;
			}
		}
		if (mode === "edit") setFollowServer(true);
		setSavedNotice("Đã tải lại dữ liệu mới nhất từ máy chủ.");
	}

	/** Nội dung xem trước của từng phần, gồm cả phần đang soạn chưa lưu. */
	function previewParts(): TestTakePreviewPart[] {
		return slotViews.map(({ part, label, prompt }) => {
			const slotDraft = slotDrafts[part];
			if (!prompt) {
				return {
					part,
					label,
					draft: slotDraft
						? sanitizeComposerDraftImageUrl(
								previewDraftFrom(slotDraft, "draft"),
							)
						: null,
				};
			}
			const saved = previewDraftFromPrompt(prompt);
			const editing =
				composer?.promptId === prompt.id && composer.value !== composer.baseline
					? composer
					: null;
			return {
				part,
				label,
				draft: editing
					? sanitizeComposerDraftImageUrl({
							// Khung soạn không giữ cấp độ, video, phần Writing, bản dịch và mốc
							// thời gian từng câu; chưa sửa câu hỏi thì lấy câu đã lưu.
							...saved,
							...previewDraftFrom(editing.value, editing.status),
							...(canonicalJson(editing.value.items) ===
							canonicalJson(editing.baseline?.items)
								? { items: saved.items }
								: {}),
							writing: editing.value.writing ?? saved.writing,
						})
					: saved,
			};
		});
	}

	function handlePreview() {
		if (previewParts().every(({ draft }) => draft === null)) {
			toast.error(
				isOther
					? "Chưa có part nào để xem trước. Hãy chọn ít nhất một đề từ ngân hàng."
					: "Chưa có part nào để xem trước. Hãy chọn hoặc soạn ít nhất một part.",
			);
			return;
		}
		setPreviewOpen(true);
	}

	function acceptDraftBanner() {
		clearAssignmentTestDraft();
		setBannerOpen(false);
	}

	function discardDraftBanner() {
		clearAssignmentTestDraft();
		setBannerOpen(false);
		setHeader(emptyTestHeader());
		setOtherSlots(otherSlotsOf([]));
		setCreatedTestId(undefined);
		setLostCreate(null);
		setAssigned({});
		setOverrides({});
		setSlotDrafts({});
	}

	const pickerPrompts = useMemo(() => {
		if (!pickerPart) return [];
		return data.assignmentPrompts
			.filter(
				(prompt) =>
					isOther ||
					((prompt.skill ?? "writing") === header.skill &&
						(prompt.part ?? prompt.task) === pickerPart &&
						prompt.writing == null),
			)
			.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
	}, [pickerPart, data.assignmentPrompts, header.skill, isOther]);

	const usedIn = useMemo(
		() =>
			isOther
				? new Map(
						slots.flatMap(({ part, label }) => {
							const promptId = assigned[part];
							return promptId ? [[promptId, label] as const] : [];
						}),
					)
				: undefined,
		[isOther, slots, assigned],
	);
	// Bộ tự do đánh số lại ở mỗi phần, mà bảng soát tra theo số câu: soát từng phần.
	const answerGroups = isOther
		? answerSlots
				.filter((slot) => slot.questions.length > 0)
				.map((slot) => ({
					key: slot.part,
					title: `Soát đáp án · ${slot.label}`,
					slots: [slot],
				}))
		: [{ key: "", title: "Soát đáp án", slots: answerSlots }];

	const pickerSlot = slots.find((slot) => slot.part === pickerPart);

	return (
		<div className="grid grid-cols-[1fr_1.3fr] gap-6 max-app:grid-cols-1">
			{/* Cột trái — outline theo mẫu Selfomy ("3 groups, 13 questions"). */}
			<Card
				variant="white"
				className="app:sticky app:top-6 flex h-fit flex-col gap-3 py-4"
			>
				<SectionLabel>Bộ đề</SectionLabel>
				<strong className="text-sm">
					{header.title.trim() || "Bộ đề chưa đặt tên"}
				</strong>
				<span className="text-muted-foreground text-xs">
					{assignedCount}/{slots.length} parts · {totalQuestions} questions
				</span>
				<ol className="flex flex-col">
					{slotViews.map((slot) => (
						<li
							key={slot.part}
							className="flex flex-col border-border border-t py-2 transition-colors duration-150 first:border-t-0 hover:text-primary"
						>
							<span className="text-muted-foreground text-xs">
								{slot.label}
							</span>
							<span className="text-xs">
								{slot.prompt ? (
									<>
										{slot.prompt.title}
										{slot.count > 0
											? ` · Câu ${slot.qStart}–${slot.qStart + slot.count - 1}`
											: ""}
									</>
								) : (
									"Trống"
								)}
							</span>
						</li>
					))}
				</ol>
			</Card>

			{/* Cột phải — header form + slots + composer nhúng. */}
			<form
				onSubmit={(event) => {
					event.preventDefault();
					void handleHeaderSubmit();
				}}
				noValidate
				className="flex min-w-0 flex-col gap-5"
			>
				{bannerOpen && (
					<div
						role="status"
						className="flex flex-wrap items-center justify-between gap-2 rounded-md rounded-md bg-muted px-3 py-2"
					>
						<span className="text-xs">
							Đã phục hồi bản nháp bộ đề — kiểm tra rồi tiếp tục, hoặc Hủy để
							soạn mới.
						</span>
						<span className="flex gap-2">
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={discardDraftBanner}
							>
								Hủy
							</Button>
							<Button type="button" size="sm" onClick={acceptDraftBanner}>
								Tiếp tục
							</Button>
						</span>
					</div>
				)}
				<Card variant="white" className="flex flex-col gap-4 py-4">
					<SectionLabel>Thông tin bộ đề</SectionLabel>
					<TestHeaderForm
						value={header}
						errors={built.ok ? undefined : built.errors}
						showErrors={showHeaderErrors}
						skillLocked={mode === "edit" || createdTestId !== undefined}
						collections={collections}
						groups={groups}
						onSkillChange={handleSkillChange}
						onChange={handleHeaderChange}
					/>
					{mode === "create" && (
						<AuthoringClassField
							value={authoringClass}
							disabled={submit.saving || createdTestId !== undefined}
						/>
					)}
				</Card>
				<Card variant="white" className="flex flex-col gap-3 py-4">
					<SectionLabel>
						{isOther
							? `Parts (${slots.length}/${ASSIGNMENT_TEST_OTHER_MAX_PARTS})`
							: `Parts (${slots.length} slot)`}
					</SectionLabel>
					{slotViews.map((slot) => (
						<TestPartSlot
							key={slot.part}
							id={slotDomId(slot.part)}
							free={isOther}
							skill={header.skill}
							part={slot.part}
							label={slot.label}
							prompt={slot.prompt}
							qStart={slot.qStart}
							count={slot.count}
							// Chưa rõ lần lưu trước ra sao thì chưa biết đang sửa đề nào.
							busy={submit.saving || blocked}
							onPick={() => setPickerPart(slot.part)}
							onCompose={() => openComposeNew(slot.part)}
							onEdit={
								slot.prompt && !canEditContent(slot.prompt)
									? undefined
									: () => openEditAssigned(slot.part)
							}
							editLockedReason={
								slot.prompt && isCopiedOnCreate(slot.prompt)
									? COPIED_ON_CREATE
									: undefined
							}
							onRemove={() => handleRemoveSlot(slot.part)}
							onRemoveSlot={
								isOther && slots.length > 1
									? () => removeOtherSlot(slot.part)
									: undefined
							}
						/>
					))}
					{isOther && (
						<div className="flex flex-wrap items-center gap-3">
							<Button
								type="button"
								variant="secondary"
								disabled={
									blocked || slots.length >= ASSIGNMENT_TEST_OTHER_MAX_PARTS
								}
								onClick={addOtherSlot}
							>
								Thêm part
							</Button>
							{slots.length >= ASSIGNMENT_TEST_OTHER_MAX_PARTS && (
								<p className="text-muted-foreground text-xs">
									Tối đa {ASSIGNMENT_TEST_OTHER_MAX_PARTS} part.
								</p>
							)}
						</div>
					)}
				</Card>
				{answersOpen && answerGroups.length === 0 && (
					<Card variant="white" className="py-4">
						<p className="text-muted-foreground text-sm">
							Chưa có part nào có câu hỏi để soát đáp án.
						</p>
					</Card>
				)}
				{answersOpen &&
					answerGroups.map((group) => (
						<Card
							key={group.key}
							variant="white"
							className="flex flex-col gap-4 py-4"
						>
							<SectionLabel>{group.title}</SectionLabel>
							<AnswersCheckingPanel
								slots={group.slots}
								keyText={answersKeyText[group.key] ?? ""}
								onKeyTextChange={(text) =>
									setAnswersKeyText((current) => ({
										...current,
										[group.key]: text,
									}))
								}
								busy={submit.saving || needsReload}
								onPatchPart={patchAnswerKeyPart}
							/>
						</Card>
					))}
				{composer && (
					<Card variant="white" className="flex flex-col gap-4 py-4">
						<SectionLabel>{`${
							composer.promptId ? "Chỉnh sửa part" : "Soạn mới part"
						} — ${slots.find(({ part }) => part === composer.part)?.label ?? ""}`}</SectionLabel>
						<PromptComposer
							value={composer.value}
							errors={composerErrors}
							showErrors={showComposerErrors}
							status={composer.status}
							lockPart
							onAudioUploadingChange={setComposerAudioUploading}
							onFieldChange={handleComposerFieldChange}
						/>
						<div className="flex flex-wrap items-center justify-between gap-3 border-border border-t pt-3">
							<div className="flex flex-col gap-1.5">
								<span className="text-muted-foreground text-xs">
									Trạng thái
								</span>
								<ChipFilter
									options={["Bản nháp", "Sẵn sàng giao"]}
									value={
										composer.status === "draft" ? "Bản nháp" : "Sẵn sàng giao"
									}
									onChange={(label) =>
										setComposer({
											...composer,
											status: label === "Bản nháp" ? "draft" : "ready",
										})
									}
								/>
							</div>
							<div className="flex gap-2">
								<Button
									variant="secondary"
									disabled={submit.saving}
									onClick={closeComposer}
								>
									Đóng
								</Button>
								<Button
									type="button"
									disabled={
										!composerCanSave ||
										submit.saving ||
										needsReload ||
										composerAudioUploading
									}
									onClick={() => void handleComposerSave()}
								>
									{composerAudioUploading
										? "Đang tải file nghe…"
										: submit.saving
											? "Đang lưu…"
											: composer.promptId
												? "Cập nhật đề"
												: "Lưu vào ngân hàng"}
								</Button>
							</div>
						</div>
					</Card>
				)}
				<div className="sticky bottom-0 border-border border-t bg-background/90 py-3 backdrop-blur">
					{submit.notice && (
						<KernelSubmitNotice
							notice={submit.notice}
							onReconcile={() => void handleReconcile()}
							disabled={submit.saving}
							className="mb-3"
						/>
					)}
					{needsReload && !submit.notice && (
						<div role="alert" className="mb-3 flex items-center gap-3">
							<p className="flex-1 text-danger text-xs">
								Chưa tải được dữ liệu mới nhất nên bộ đề có thể đang hiện thiếu
								part. Hãy tải lại rồi mới sửa tiếp.
							</p>
							<Button
								type="button"
								variant="ghost"
								size="sm"
								disabled={submit.saving}
								onClick={() => void handleReconcile()}
							>
								Tải lại
							</Button>
						</div>
					)}
					{createdTestId && (
						<p role="status" className="mb-2 text-warn text-xs">
							Đã tạo bộ đề nhưng chưa gắn được các part. Xem lại các part rồi
							bấm «Gắn lại các part».
						</p>
					)}
					{submit.error && (
						<p role="alert" className="mb-2 text-destructive text-xs">
							{submit.error}
						</p>
					)}
					{savedNotice && !submit.error && (
						<p role="status" className="mb-2 text-success text-xs">
							{savedNotice}
						</p>
					)}
					<div className="flex flex-wrap items-center justify-between gap-3">
						<span className="text-muted-foreground text-xs">
							{mode === "create"
								? isOther
									? "Các part đã chọn được lưu cùng bộ đề."
									: "Tạo bộ đề rồi gán part ở bước sau."
								: "Thay đổi part lưu ngay vào bộ đề."}
							{onAssign && hasUnsavedChanges && (
								<span id={assignNoteId} className="block">
									Lưu thay đổi trước khi giao cho lớp.
								</span>
							)}
						</span>
						<div className="flex flex-wrap gap-2">
							<Button
								type="button"
								variant="secondary"
								onClick={() => setAnswersOpen((open) => !open)}
							>
								{answersOpen ? "Đóng soát đáp án" : "Soát đáp án"}
							</Button>
							<Button type="button" variant="secondary" onClick={handlePreview}>
								Xem trước
							</Button>
							{onAssign && (
								<Button
									type="button"
									variant="secondary"
									disabled={
										hasUnsavedChanges ||
										submit.saving ||
										blocked ||
										assignedCount === 0
									}
									aria-describedby={
										hasUnsavedChanges ? assignNoteId : undefined
									}
									onClick={onAssign}
								>
									Giao cho lớp
								</Button>
							)}
							<Button
								type="submit"
								disabled={!built.ok || submit.saving || blocked}
							>
								{submit.saving
									? "Đang lưu…"
									: createdTestId
										? "Gắn lại các part"
										: mode === "create"
											? "Tạo bộ đề"
											: "Lưu thông tin"}
							</Button>
						</div>
					</div>
				</div>
			</form>
			{pickerSlot && (
				<PromptPickerDialog
					open={pickerPart !== null}
					onClose={() => setPickerPart(null)}
					skill={header.skill}
					part={pickerSlot.part}
					slotLabel={pickerSlot.label}
					prompts={pickerPrompts}
					sharedBankOnly={inSharedBank}
					usedIn={usedIn}
					onPick={(promptId) => handleAssign(pickerSlot.part, promptId)}
				/>
			)}
			{previewOpen && (
				<TestTakePreview
					parts={previewParts()}
					initialPart={composer?.part}
					classType={
						data.classes.find(
							({ id }) =>
								id === (authoringClass.classId || test?.ownership?.classId),
						)?.type ?? null
					}
					onClose={() => setPreviewOpen(false)}
				/>
			)}
			<ConfirmDialog
				open={pendingConfirm !== null}
				title="Đổi nội dung đã soạn?"
				description={pendingConfirm?.message ?? ""}
				confirmLabel="Tiếp tục"
				onClose={() => setPendingConfirm(null)}
				onConfirm={() => {
					const pending = pendingConfirm;
					setPendingConfirm(null);
					if (!pending) return;
					if (pending.kind === "skill") {
						applySkillChange(pending.skill);
						return;
					}
					if (!composer) return;
					const value = applyComposerFieldChange(composer.value, pending.patch);
					setComposer({ ...composer, value });
					if (composer.promptId === null) {
						setSlotDrafts((current) => ({
							...current,
							[composer.part]: value,
						}));
					}
				}}
			/>
		</div>
	);
}

/** Mirror lỗi field của `/assignments/new` cho composer nhúng (same rules). */
function composerFieldErrors(
	value: ComposerValue,
	status: "draft" | "ready",
): Record<string, string | undefined> {
	const errors: Record<string, string | undefined> = {};
	if (!value.title.trim()) errors.title = "Nhập tiêu đề bài tập.";
	if (value.skill === "writing" && isEmptyRichText(value.prompt))
		errors.prompt = "Dán hoặc soạn đề trước khi lưu.";
	if (value.skill === "reading" && isEmptyRichText(value.passage))
		errors.passage = "Nhập đoạn đọc.";
	if (
		value.skill === "listening" &&
		status === "ready" &&
		!hasComposerListeningAudio(value)
	)
		errors.audioName = "Đính file nghe (MP3, WAV, M4A…).";
	const trimmedImageUrl = value.imageUrl.trim();
	if (isImageBased(value.skill, value.type)) {
		if (trimmedImageUrl && !isExternalAssignmentImageUrl(trimmedImageUrl))
			errors.imageUrl = "Chỉ nhận link ảnh https (tối đa 500 ký tự).";
		else if (status === "ready" && !trimmedImageUrl)
			errors.imageUrl = "Dán link ảnh (https) trước khi lưu.";
	}
	if (
		value.skill === "speaking" &&
		value.part === "part2" &&
		!value.cueTopic.trim()
	)
		errors.cueTopic = "Nhập chủ đề cue card.";
	const bankIssue = optionBankIssue(value, status);
	if (bankIssue) errors.optionBank = bankIssue;
	const wbIssue = wordBankIssue(value);
	if (wbIssue) errors.wordBank = wbIssue;
	const stemIssue = clozeStemIssue(value, status);
	if (stemIssue) errors.questions = stemIssue;
	const pinIssue = imagePinIssue(value, status);
	if (pinIssue && !stemIssue) errors.questions = pinIssue;
	const choiceIssue = invalidMcqChoiceIssue(value);
	if (choiceIssue && !stemIssue && !pinIssue) errors.questions = choiceIssue;
	return errors;
}

function composerSaveAllowed(
	value: ComposerValue,
	status: "draft" | "ready",
	errors: Record<string, string | undefined>,
): boolean {
	const hasCore =
		value.title.trim() &&
		(value.skill === "writing"
			? !isEmptyRichText(value.prompt)
			: value.skill === "reading"
				? !isEmptyRichText(value.passage) &&
					value.items.some((item) => item.stem.trim())
				: isAutoSkill(value.skill)
					? value.items.some((item) => item.stem.trim())
					: value.part === "part2"
						? !!value.cueTopic.trim()
						: !isEmptyRichText(value.prompt));
	if (!hasCore) return false;
	if (Object.values(errors).some(Boolean)) return false;
	if (isAutoSkill(value.skill) && status === "ready")
		return value.items.every((item) => item.answer.trim());
	return true;
}

/** Full composer→prompt wire shape; UPDATE gửi `Partial<>` qua field-diff
 * (#630). skill/part chỉ tồn tại trên create — update schema không nhận. */
interface ComposerPromptPayload {
	skill: AssignmentSkill;
	part: string;
	type: string;
	title: string;
	band: AssignmentBand;
	source: string;
	prompt: string;
	passage: string;
	intro: string;
	transcript: string;
	cueTopic: string;
	cuePoints: string;
	audioName: string;
	audioFileId?: string | null;
	imageUrl: string;
	questions: QuestionItem[];
	optionBank: string[];
	wordBank?: string[];
	note: string;
	status: "draft" | "ready";
	writing: AssignmentWritingSection | null;
}

/** Composer → create prompt payload (same mapping as new.tsx). */
function composerToPromptPayload(
	value: ComposerValue,
	status: "draft" | "ready",
): ComposerPromptPayload {
	return {
		skill: value.skill as AssignmentSkill,
		part: value.part,
		type: value.type,
		title: value.title.trim(),
		band: value.band as AssignmentBand,
		source: value.source.trim(),
		prompt: value.prompt.trim(),
		passage: value.passage.trim(),
		intro: value.intro,
		transcript: value.transcript,
		cueTopic: value.cueTopic.trim(),
		cuePoints: value.cuePoints,
		audioName: value.audioName.trim(),
		...(value.skill === "listening" &&
		typeof value.audioFileId === "string" &&
		value.audioFileId.length > 0
			? { audioFileId: value.audioFileId }
			: {}),
		imageUrl: value.imageUrl.trim(),
		questions: value.items,
		optionBank: value.optionBank,
		...(value.skill === "speaking" && value.wordBank.length > 0
			? { wordBank: value.wordBank }
			: {}),
		note: value.note.trim(),
		status,
		writing: null as AssignmentWritingSection | null,
	};
}

/** Composer → PATCH payload cho Cập nhật đề (#630). `baseline` là giá trị
 * composer NGAY LÚC MỞ cho prompt đã có: field khóa nội dung chỉ nằm trên
 * wire nếu giá trị submit THẬT SỰ khác baseline (text so trim,
 * questions/optionBank so JSON) — resave đề cũ không gửi lại nội dung, tránh
 * 409 PROMPT_CONTENT_LOCKED. skill/part không bao giờ nằm trên PATCH.
 * Writing mirror new.tsx (#614): chỉ gửi khi đổi so với phần writing trong
 * baseline — composer của builder không soạn writing nên thường omitted. */
function composerUpdatePromptPayload(
	value: ComposerValue,
	status: "draft" | "ready",
	baseline: ComposerValue | null,
): Partial<ComposerPromptPayload> {
	const full = composerToPromptPayload(value, status);
	if (!baseline) {
		const { skill: _skill, part: _part, ...fallback } = full;
		return fallback;
	}
	const sameText = (next: string, base: string) => next.trim() === base.trim();
	// Canonical JSON (S-2 review #631): so câu/bank không phụ thuộc thứ tự key
	// — một chiều bị normalize trong tương lai không tái gửi nội dung không
	// đổi lên đề bị khóa.
	const sameJson = (next: unknown, base: unknown) =>
		canonicalJson(next) === canonicalJson(base);
	const payload: Partial<typeof full> = {
		title: full.title,
		band: full.band,
		source: full.source,
		status: full.status,
	};
	if (!sameText(value.type, baseline.type)) payload.type = full.type;
	if (!sameText(value.prompt, baseline.prompt)) payload.prompt = full.prompt;
	if (!sameText(value.passage, baseline.passage))
		payload.passage = full.passage;
	if (!sameText(value.intro, baseline.intro)) payload.intro = full.intro;
	if (!sameText(value.transcript, baseline.transcript))
		payload.transcript = full.transcript;
	if (!sameText(value.cueTopic, baseline.cueTopic))
		payload.cueTopic = full.cueTopic;
	if (!sameText(value.cuePoints, baseline.cuePoints))
		payload.cuePoints = full.cuePoints;
	if (value.skill === "listening") {
		if (typeof value.audioFileId === "string" && value.audioFileId.length > 0) {
			payload.audioFileId = value.audioFileId;
			payload.audioName = full.audioName;
		} else if (
			value.audioFileId === null &&
			(baseline.hasSavedAudio || baseline.audioName.trim().length > 0)
		) {
			payload.audioFileId = null;
			payload.audioName = "";
		} else if (!sameText(value.audioName, baseline.audioName)) {
			payload.audioName = full.audioName;
		}
	} else if (!sameText(value.audioName, baseline.audioName)) {
		payload.audioName = full.audioName;
	}
	if (!sameText(value.imageUrl, baseline.imageUrl))
		payload.imageUrl = full.imageUrl;
	if (!sameText(value.note, baseline.note)) payload.note = full.note;
	if (!sameJson(value.items, baseline.items))
		payload.questions = full.questions;
	if (!sameJson(value.optionBank, baseline.optionBank))
		payload.optionBank = full.optionBank;
	if (
		value.skill === "speaking" &&
		!sameJson(value.wordBank, baseline.wordBank)
	)
		payload.wordBank = value.wordBank;

	const curW = baseline.writing
		? {
				part: baseline.writing.part,
				type: baseline.writing.type ?? "",
				prompt: baseline.writing.prompt.trim(),
			}
		: null;
	const nextW = value.writing
		? {
				part: value.writing.part,
				type: value.writing.type,
				prompt: value.writing.prompt.trim(),
			}
		: null;
	const writingChanged =
		curW === null || nextW === null
			? curW !== nextW
			: curW.part !== nextW.part ||
				curW.type !== nextW.type ||
				curW.prompt !== nextW.prompt;
	if (writingChanged) payload.writing = nextW;
	return payload;
}
