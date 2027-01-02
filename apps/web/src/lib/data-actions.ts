import type {
	AssignmentPromptCreate,
	AssignmentPromptReplace,
	AssignmentPromptUpdate,
	AssignmentTestCreate,
	AssignmentTestPartsSet,
	AssignmentTestUpdate,
	AttendanceStatus,
	ClassAssignmentTargetScope,
	ClassStatus,
	ClassType,
	DuplicateSyllabusInput,
	InvoicePaymentCreate,
	StudentCreateInput,
	SyllabusModuleContent,
	VocabDeckCsvImportItem,
	VocabEntryType,
	VocabParaphrasePair,
	VocabWordImportItem,
} from "@teacher-os/api/contracts";
import type { TuitionInstallment } from "@teacher-os/api/tuition-milestone";
import type { Scores, SyllabusLesson } from "./mock-data";

/**
 * Phạm vi của một thao tác nội dung giáo trình (design D7, issue #394):
 * template dùng chung hoặc giáo trình riêng của một lớp. `repos/kernel.ts`
 * suy ra path từ target — caller không tự ghép path theo `classId`.
 */
export type CurriculumTarget =
	| { kind: "template"; syllabusId: string }
	| { kind: "class"; classId: string };

export type KernelAction =
	| { type: "check-in"; lessonId: string }
	| {
			/** #948: điểm danh chi tiết từng buổi trên Tab Buổi học lớp & popup Lịch. */
			type: "set-lesson-attendance";
			lessonId: string;
			attendance: AttendanceStatus;
			note: string;
	  }
	| { type: "cancel-lesson"; lessonId: string }
	| {
			/** Scheduled-lesson edit (issue #56) — full-replace 5 fields, so the
			 * payload always carries all five (omitted optionals reset to "").
			 * Named "lesson-edit" because "edit-lesson" is the syllabus lesson. */
			type: "lesson-edit";
			lessonId: string;
			payload: {
				day: number;
				time: string;
				dur: number;
				topic: string;
				zoom: string;
			};
	  }
	| {
			/** Whole-occurrence edit (#98): moveDate/time/dur/topic/zoom, >=1 field. */
			type: "session-edit";
			classId: string;
			date: string;
			payload: {
				moveDate?: string;
				time?: string;
				dur?: number;
				topic?: string;
				zoom?: string;
			};
	  }
	| { type: "session-check-in"; classId: string; date: string }
	| { type: "session-cancel"; classId: string; date: string }
	| {
			type: "add-manual-session";
			classId: string;
			payload: {
				date: string;
				time: string;
				dur: number;
				topic: string;
				zoom?: string;
				/** #655 — tài liệu ngân hàng gắn ngay khi tạo buổi; chỉ gửi khi
				 * khác rỗng (server default [] khi thiếu key). */
				materialIds?: string[];
			};
	  }
	| {
			type: "delete-session-occurrence";
			classId: string;
			date: string;
	  }
	| { type: "mark-invoice-paid"; invoiceId: string; method: string }
	| { type: "grade-assignment"; assignmentId: string; scores: Scores }
	| { type: "add-comment-bank"; text: string; operationId: string }
	| {
			/** Assignment-prompt bank (#202): 8 fields — exactly the strict
			 * contract; the command bus posts them verbatim. */
			type: "create-assignment-prompt";
			payload: AssignmentPromptCreate;
	  }
	| {
			/** Giao đề ngân hàng cho lớp (#208) */
			type: "assign-class-prompt";
			payload: {
				classId: string;
				promptId: string;
				due: string;
				dueTime?: string;
				sessionDate?: string | null;
				note?: string;
				studentIds: string[];
				targetScope?: ClassAssignmentTargetScope;
			};
	  }
	| {
			/** Giao nhiều đề ngân hàng cho lớp trong một lần */
			type: "assign-class-prompts-bulk";
			payload: {
				classId: string;
				promptIds: string[];
				due: string;
				dueTime?: string;
				sessionDate?: string | null;
				note?: string;
				studentIds: string[];
				targetScope?: ClassAssignmentTargetScope;
			};
	  }
	| {
			/** Giao cả bộ đề cho một lớp; gửi lại cùng `deliveryKey` không giao thêm. */
			type: "assign-class-test";
			payload: {
				classId: string;
				testId: string;
				deliveryKey: string;
				due: string;
				dueTime?: string;
				sessionDate?: string | null;
				note?: string;
				studentIds: string[];
				targetScope?: ClassAssignmentTargetScope;
			};
	  }
	| {
			/** Giao bổ sung học viên đang học vào lượt giao đề thường đã có */
			type: "add-class-assignment-targets";
			classId: string;
			assignmentId: string;
			studentIds: string[];
	  }
	| {
			/** Thu hồi lượt giao bài tập chưa có học viên nộp bài. */
			type: "recall-class-assignment";
			classId: string;
			assignmentId: string;
			/** Bắt buộc với bài của bộ đề: máy chủ thu hồi trọn bộ. */
			deliveryKey?: string;
	  }
	| {
			/** Mở sớm bài của buổi thi cho cả lớp. */
			type: "release-class-assignments";
			classId: string;
			assignmentIds: string[];
	  }
	| {
			/** Điều chỉnh hạn nộp (ngày/giờ VN) cho lượt giao bài tập thường. */
			type: "update-class-assignment-deadline";
			classId: string;
			assignmentId: string;
			due: string;
			dueTime?: string;
			notifyStudents?: boolean;
	  }
	| {
			/** Weekly parent report (#173): "sent" requires content server-side;
			 * drafts persist as-is with an empty `sent` stamp. */
			type: "create-report";
			payload: {
				studentId: string;
				period: string;
				content: string;
				channel: string;
				status: "draft" | "sent";
			};
	  }
	| {
			type: "add-student";
			payload: StudentCreateInput;
	  }
	| {
			/** Issue #122 / #251 / #508 — enroll an EXISTING student into a viewed class.
			 * Package is derived by server from class attributes (D1 pattern). */
			type: "enroll-student";
			classId: string;
			studentId: string;
			activateNow?: boolean;
	  }
	| {
			/** Issue #61 — create an invoice for an existing enrollment.
			 * `note` is optional: the wire body always carries it ("" default). */
			type: "add-invoice";
			payload: {
				enrollmentId: string;
				amount: number;
				due: string;
				note?: string;
				/** Học phí lần 1/2 (#1442): máy chủ đối chiếu `amount` với học phí lớp. */
				installment?: TuitionInstallment;
			};
	  }
	| {
			/** #450 — manual tuition receipt on the debts ledger. The payload is
			 * the strict `InvoicePaymentCreate` contract posted verbatim; the
			 * server is idempotent on `payload.clientRequestId`. */
			type: "record-invoice-payment";
			invoiceId: string;
			payload: InvoicePaymentCreate;
	  }
	| {
			type: "add-class";
			payload: {
				name: string;
				type: ClassType;
				level: string;
				skills: string[];
				mode: string;
				templateId: string;
				schedule: { days: number[]; start: string; end: string };
				sessionsTotal: number;
				startDate: string;
				tuitionFee?: number | null;
				schedulingMode?: "auto" | "manual";
			};
	  }
	| {
			/** Cập nhật thông tin lớp học (#693); schedule/startDate/sessionsTotal omit khi lịch bị khóa hoặc giữ nguyên legacy. */
			type: "update-class";
			classId: string;
			payload: {
				name: string;
				type: ClassType;
				level: string;
				skills: string[];
				mode: string;
				tuitionFee?: number | null;
				schedule?: { days: number[]; start: string; end: string };
				startDate?: string;
				sessionsTotal?: number;
			};
	  }
	| {
			type: "add-syllabus";
			payload: {
				id: string;
				name: string;
				type: ClassType;
				level: string;
				skills: string[];
				description: string;
				totalLessons: number;
				/** Bulk content from Excel/CSV import (issue #144); omitted = old flow. */
				modules?: SyllabusModuleContent[];
			};
	  }
	| {
			/** Ghi đè toàn bộ cây module/buổi học từ import Excel/CSV ở màn hình detail (issue #152). */
			type: "replace-syllabus-content";
			syllabusId: string;
			modules: SyllabusModuleContent[];
	  }
	| {
			/** Deep-copy a syllabus template into the class's own curriculum (issue #79). */
			type: "import-curriculum";
			classId: string;
			templateId: string;
			overwriteManualSessions?: boolean;
			overwriteHash?: string;
	  }
	| {
			/** Sync the class's curriculum copy from its linked source template or a replacement template (issue #700), with optional atomic session sync. */
			type: "sync-curriculum";
			classId: string;
			templateId?: string;
			syncSessions?: boolean;
			markPastCompleted?: boolean;
			syncHash?: string;
	  }
	| {
			/** Sync actual class sessions, package totals, and syllabus progress to the class's current curriculum copy (Flow 1). */
			type: "sync-class-sessions";
			classId: string;
			markPastCompleted: boolean;
			syncHash: string;
	  }
	| {
			/** Delete the class's imported curriculum copy and null the pointer. */
			type: "remove-curriculum";
			classId: string;
	  }
	| {
			/** Xóa một syllabus template (hard delete cây module/lesson). Các lớp
			 * đã import KHÔNG bị ảnh hưởng (giữ nguyên bản copy của mình); lớp mới
			 * không thể chọn template này nữa. */
			type: "delete-syllabus";
			syllabusId: string;
	  }
	| {
			/** Nhân bản một syllabus template thành template độc lập mới (Gap-3). */
			type: "duplicate-syllabus";
			syllabusId: string;
			payload: DuplicateSyllabusInput;
	  }
	| {
			type: "add-module";
			target: CurriculumTarget;
			payload: { title: string; description: string };
	  }
	| {
			type: "edit-module";
			target: CurriculumTarget;
			moduleId: string;
			payload: { title: string; description: string };
	  }
	| {
			type: "add-lesson";
			target: CurriculumTarget;
			moduleId: string;
			payload: {
				title: string;
				objectives: string;
				materials: string;
				// Form mở từ màn hình lớp không gửi kind/status — server/reducer
				// tự default (add) và preserve (edit).
				kind?: SyllabusLesson["kind"];
				status?: SyllabusLesson["status"];
				/** #655 — tài liệu ngân hàng của bài; chỉ gửi khi khác rỗng
				 * (thiếu key = không gắn gì trên bài mới). */
				materialIds?: string[];
			};
	  }
	| {
			type: "edit-lesson";
			target: CurriculumTarget;
			moduleId: string;
			lessonId: string;
			payload: {
				title: string;
				objectives: string;
				materials: string;
				kind?: SyllabusLesson["kind"];
				status?: SyllabusLesson["status"];
				/** #655 — chỉ gửi khi người dùng TỤCH VÀO lựa chọn tài liệu;
				 * thiếu key = server giữ nguyên links hiện có của bài. */
				materialIds?: string[];
			};
	  }
	| {
			type: "delete-module";
			target: CurriculumTarget;
			moduleId: string;
	  }
	| {
			type: "delete-lesson";
			target: CurriculumTarget;
			moduleId: string;
			lessonId: string;
	  }
	| {
			type: "reorder-modules";
			target: CurriculumTarget;
			moduleIds: string[];
	  }
	| {
			type: "reorder-lessons";
			target: CurriculumTarget;
			moduleId: string;
			lessonIds: string[];
	  }
	| { type: "update-class-notes"; classId: string; notes: string }
	| {
			type: "update-class-tuition-fee";
			payload: { classId: string; tuitionFee: number | null };
	  }
	| {
			type: "update-class-status";
			classId: string;
			status: ClassStatus;
	  }
	| { type: "activate-enrollment"; enrollmentId: string }
	| { type: "delete-enrollment"; enrollmentId: string }
	| {
			/** Mở hoặc khóa lại chặng 2 cho một học viên (#1442). */
			type: "set-milestone-two";
			classId: string;
			studentId: string;
			unlocked: boolean;
	  }
	| {
			/** Full-test builder (phase-2): tạo full test mới (luôn draft) —
			 * parts ghép sau qua set-assignment-test-parts (replace-all). */
			type: "create-assignment-test";
			payload: AssignmentTestCreate;
	  }
	| {
			/** Meta/status update của test; skill immutable phía server. */
			type: "update-assignment-test";
			testId: string;
			payload: AssignmentTestUpdate;
	  }
	| { type: "delete-assignment-test"; testId: string }
	| {
			/** Replace TOÀN BỘ parts của test (PUT) — server chạy db.batch. */
			type: "set-assignment-test-parts";
			testId: string;
			parts: AssignmentTestPartsSet;
	  }
	| {
			/** Nút Apply (phase-5): sửa questions/title/note/status của prompt
			 * đã có — skill/part không patch được (legacy task/genre). */
			type: "update-assignment-prompt";
			promptId: string;
			payload: AssignmentPromptUpdate;
	  }
	| { type: "delete-assignment-prompt"; promptId: string }
	| {
			/** Thay bản nháp đang được dùng bằng bài khác rồi xóa bản nháp. */
			type: "replace-assignment-prompt";
			promptId: string;
			payload: AssignmentPromptReplace;
	  }
	| {
			/** Tạo nhóm bộ từ vựng ở cấp org. */
			type: "create-vocab-group";
			payload: {
				name: string;
			};
	  }
	| {
			/** Đổi tên nhóm bộ từ vựng. */
			type: "rename-vocab-group";
			payload: {
				groupId: string;
				name: string;
			};
	  }
	| {
			/** Xoá nhóm bộ từ vựng (bộ từ thuộc nhóm được giữ lại với groupId = null). */
			type: "delete-vocab-group";
			groupId: string;
	  }
	| {
			/** Student Vocab SRS (#359, #363): tạo bộ từ vựng cho lớp hoặc độc lập (classId = null). */
			type: "create-vocab-deck";
			payload: {
				classId: string | null;
				title: string;
				groupId?: string | null;
				lessonNumber?: number | null;
				topic?: string | null;
				lang?: string;
			};
	  }
	| {
			/** Đổi tên (và metadata) bộ từ vựng. */
			type: "rename-vocab-deck";
			payload: {
				deckId: string;
				title: string;
				groupId?: string | null;
				lessonNumber?: number | null;
				topic?: string | null;
				lang?: string;
			};
	  }
	| {
			/** Chuyển một hoặc nhiều bộ từ vựng sang thư mục/nhóm khác (hoặc bỏ phân nhóm). */
			type: "move-vocab-decks-group";
			payload: {
				deckIds: string[];
				groupId: string | null;
			};
	  }
	| {
			/** Xoá bộ từ vựng (deck + words + cards trong 1 db.batch server-side). */
			type: "delete-vocab-deck";
			deckId: string;
	  }
	| {
			/** Xoá hàng loạt tối đa 50 bộ từ vựng (deck + words + cards + suggestions trong 1 db.batch server-side). */
			type: "delete-vocab-decks-bulk";
			payload: {
				deckIds: string[];
			};
	  }
	| {
			/** Tạo mới hoặc cập nhật một từ vựng trong deck (id optional). */
			type: "upsert-vocab-word";
			payload: {
				deckId: string;
				id?: string;
				word: string;
				entryType?: VocabEntryType;
				ipa?: string | null;
				pos?: string | null;
				translation?: string;
				example?: string | null;
				synonyms?: string[];
				paraphrasePairs?: VocabParaphrasePair[];
				sortOrder?: number;
			};
	  }
	| {
			/** Import bộ từ vựng từ file CSV (tạo một hoặc nhiều bộ từ kèm từ/cụm từ). */
			type: "import-vocab-csv-decks";
			payload: {
				classId: string | null;
				groupId?: string | null;
				decks: VocabDeckCsvImportItem[];
			};
	  }
	| {
			/** Import thêm từ/cụm từ vào một bộ từ đã có. */
			type: "import-vocab-deck-words";
			deckId: string;
			words: VocabWordImportItem[];
	  }
	| {
			/** Xoá một từ vựng (cards của từ cũng bị xoá server-side). */
			type: "remove-vocab-word";
			wordId: string;
	  }
	| {
			/** Built-in Vocab Library (#361, #363): clone các bài từ thư viện về lớp hoặc hub (classId = null). */
			type: "clone-vocab-library-decks";
			payload: {
				classId: string | null;
				deckIds: string[];
				groupByCourse?: boolean;
				skipDuplicates?: boolean;
			};
	  }
	| {
			/** Clone các bộ từ đã tạo bởi giáo viên về lớp đích hoặc hub (classId = null). */
			type: "clone-vocab-teacher-decks";
			payload: {
				classId: string | null;
				deckIds: string[];
				skipDuplicates?: boolean;
			};
	  }
	| {
			/** Gợi ý bộ từ vựng cho học viên (#363, idempotent). */
			type: "suggest-vocab-deck";
			payload: {
				deckId: string;
				studentId: string;
				note?: string | null;
			};
	  }
	| {
			/** Thu hồi gợi ý bộ từ vựng (#363, soft flip dismissed). */
			type: "revoke-vocab-suggestion";
			suggestionId: string;
	  };

/** Backwards-compatible name for data-store consumers. */
export type Action = KernelAction;
