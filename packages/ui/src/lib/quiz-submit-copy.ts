/** Lý do khóa nút Nộp bài của đề Speaking khi chưa có file nào. */
export const SPEAKING_MEDIA_REQUIRED_REASON =
	"Bạn cần tải file bài nói lên trước khi nộp bài.";

export interface SubmitDialogCopy {
	title: string;
	description: string;
	tone: "default" | "danger";
}

/**
 * Quyết định tiêu đề, mô tả và mức cảnh báo của hộp thoại xác nhận nộp bài:
 * giữ nguyên 4 nhánh cảnh báo (`tone: "danger"`) khi còn thiếu câu/thiếu từ,
 * và trả về 4 nhánh xác nhận bình thường (`tone: "default"`) khi đã làm đủ (#981).
 */
export function resolveSubmitDialogCopy({
	unansweredCount,
	totalQuestions,
	isWriting,
	isSpeaking,
	isShadowing = false,
	hasHybridWriting,
	essayGuardOpen,
	essayEmpty,
	wordCount,
	minWords,
	mediaCount = 1,
	failedUploadCount = 0,
}: {
	unansweredCount: number;
	totalQuestions: number;
	isWriting: boolean;
	isSpeaking: boolean;
	isShadowing?: boolean;
	hasHybridWriting: boolean;
	essayGuardOpen: boolean;
	essayEmpty: boolean;
	wordCount: number;
	minWords: number | null;
	mediaCount?: number;
	failedUploadCount?: number;
}): SubmitDialogCopy {
	if (isShadowing) {
		if (unansweredCount > 0) {
			return {
				title: "Bạn còn câu chưa luyện",
				description: `Bạn còn ${unansweredCount} câu chưa luyện shadowing. Bạn có muốn nộp bài để lưu kết quả không? Sau khi nộp, bạn vẫn có thể nghe và luyện lại ở màn chi tiết.`,
				tone: "danger",
			};
		}
		return {
			title: "Xác nhận nộp bài",
			description: `Bạn đã luyện tất cả ${totalQuestions} câu shadowing. Sau khi nộp, bạn có thể xem tổng kết và luyện lại câu yếu.`,
			tone: "default",
		};
	}
	if (unansweredCount > 0 && essayGuardOpen) {
		return {
			title: "Còn câu chưa trả lời và bài viết chưa hoàn chỉnh",
			description: `Bạn còn ${unansweredCount} câu trắc nghiệm chưa trả lời và ${
				essayEmpty
					? "phần Writing đang để trống"
					: `bài viết có ${wordCount}/${minWords ?? 0} từ`
			}. Bạn có muốn nộp bài ngay không?`,
			tone: "danger",
		};
	}
	if (essayGuardOpen) {
		return {
			title: essayEmpty ? "Bạn chưa viết bài" : "Bài viết chưa đủ số từ",
			description: essayEmpty
				? "Bài viết đang trống. Bạn có muốn nộp bài không? Sau khi nộp, bạn không thể sửa bài viết."
				: `Bài viết có ${wordCount}/${minWords ?? 0} từ. Bài thi IELTS thiếu từ sẽ bị trừ điểm. Bạn có muốn nộp bài không? Sau khi nộp, bạn không thể sửa bài viết.`,
			tone: "danger",
		};
	}
	if (unansweredCount > 0) {
		return {
			title: "Bạn còn câu hỏi chưa làm",
			description: `Bạn còn ${unansweredCount} câu hỏi chưa làm. Bạn có muốn nộp bài không? Sau khi nộp, bạn không thể thay đổi đáp án.`,
			tone: "danger",
		};
	}
	if (isSpeaking) {
		if (failedUploadCount > 0) {
			return {
				title: "Một số file chưa được tải lên",
				description: `Hiện có ${mediaCount} file bài nói đã tải lên thành công và ${failedUploadCount} file bị lỗi sẽ không được gửi đi. Sau khi nộp, bạn không thể thay đổi bài nói. Bạn có muốn nộp bài ngay không?`,
				tone: "danger",
			};
		}
		if (mediaCount > 1) {
			return {
				title: "Xác nhận nộp bài",
				description: `${mediaCount} file bài nói đã tải lên sẽ được gửi đi. Sau khi nộp, bạn không thể thay đổi bài nói. Bạn có muốn nộp bài không?`,
				tone: "default",
			};
		}
		return {
			title: "Xác nhận nộp bài",
			description:
				"File bài nói đã tải lên sẽ được gửi đi. Sau khi nộp, bạn không thể thay đổi bài nói. Bạn có muốn nộp bài không?",
			tone: "default",
		};
	}
	if (isWriting) {
		return {
			title: "Xác nhận nộp bài",
			description: `Bài viết của bạn có ${wordCount} từ. Sau khi nộp, bạn không thể sửa bài viết. Bạn có muốn nộp bài không?`,
			tone: "default",
		};
	}
	if (hasHybridWriting) {
		return {
			title: "Xác nhận nộp bài",
			description:
				totalQuestions > 0
					? `Bạn đã hoàn thành ${totalQuestions} câu hỏi và bài viết (${wordCount} từ). Sau khi nộp, bạn không thể thay đổi bài làm. Bạn có muốn nộp bài không?`
					: `Bài viết của bạn có ${wordCount} từ. Sau khi nộp, bạn không thể sửa bài viết. Bạn có muốn nộp bài không?`,
			tone: "default",
		};
	}
	return {
		title: "Xác nhận nộp bài",
		description:
			totalQuestions > 0
				? `Bạn đã trả lời tất cả ${totalQuestions} câu hỏi. Sau khi nộp, bạn không thể thay đổi đáp án. Bạn có muốn nộp bài không?`
				: "Sau khi nộp, bạn không thể thay đổi bài làm. Bạn có muốn nộp bài không?",
		tone: "default",
	};
}
