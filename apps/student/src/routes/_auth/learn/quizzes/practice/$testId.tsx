import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { PRACTICE_ROUTES_LIVE } from "@/components/layout/student-nav";
import { QuizRoutePending } from "@/components/quiz/quiz-route-pending";
import {
	attemptSummaryHref,
	QuizTakeError,
	QuizTakeView,
} from "@/components/quiz/quiz-take-view";
import { studentQueryClient } from "@/lib/query-client";
import {
	quizAttemptEssayMirrorKey,
	quizAttemptMirrorKey,
} from "@/lib/quiz-attempt-store";
import { type QuizTakeSource, quizDetailQueryOptions } from "@/lib/repos/quiz";

function PracticeQuizRoutePending() {
	return <QuizRoutePending label="Đang tải đề luyện tập…" exitTo="/practice" />;
}

export const Route = createFileRoute("/_auth/learn/quizzes/practice/$testId")({
	preloadStaleTime: 0,
	...(PRACTICE_ROUTES_LIVE
		? {
				pendingMs: 0,
				pendingMinMs: 0,
				pendingComponent: PracticeQuizRoutePending,
			}
		: {}),
	beforeLoad: () => {
		if (!PRACTICE_ROUTES_LIVE) {
			throw notFound();
		}
	},
	loader: async ({ params: { testId }, abortController }) => {
		// Cùng luồng với route giao bài — chỉ nguồn đề khác (practice #378).
		// Dùng fetchQuery staleTime: 0 để trạng thái attempt luôn mới nhất từ server
		// khi quay lại từ catalog hoặc preload, tránh cache 60s làm lệch màn giới thiệu (#883).
		const source: QuizTakeSource = { kind: "practice", testId };
		const detail = await studentQueryClient.fetchQuery({
			...quizDetailQueryOptions(source),
			staleTime: 0,
		});
		if (abortController.signal.aborted) {
			return { serverAnswers: {} };
		}
		// Lượt đang làm đã nộp ở tab khác → thẳng summary. Practice làm lại
		// được nên KHÔNG redirect khi chưa có lượt in_progress (attempt null).
		if (detail.attempt?.status === "submitted") {
			try {
				localStorage.removeItem(quizAttemptMirrorKey(detail.attempt.id));
				localStorage.removeItem(quizAttemptEssayMirrorKey(detail.attempt.id));
			} catch {
				// Storage hỏng/blocked — redirect vẫn ưu tiên.
			}
			throw redirect({
				href: attemptSummaryHref(detail.attempt.id),
				reloadDocument: true,
			});
		}
		return {
			serverAnswers:
				detail.skill === "writing"
					? detail.attempt?.essay
						? { "0": detail.attempt.essay }
						: {}
					: (detail.attempt?.answers ?? {}),
		};
	},
	component: TakePracticePage,
	errorComponent: QuizTakeError,
});

function TakePracticePage() {
	const { testId } = Route.useParams();
	const { serverAnswers } = Route.useLoaderData();
	return (
		<QuizTakeView
			key={testId}
			source={{ kind: "practice", testId }}
			serverAnswers={serverAnswers}
		/>
	);
}
