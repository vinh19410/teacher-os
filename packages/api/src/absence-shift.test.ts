import { describe, expect, test } from "vitest";
import { planAbsenceMakeupSlot } from "./absence-shift";

describe("planAbsenceMakeupSlot", () => {
	test("lịch chuẩn (T2 & T4): chọn ngày học hợp lệ kế tiếp sau buổi cuối của học viên", () => {
		const slot = planAbsenceMakeupSlot({
			classSchedule: '{"days":[0,2],"start":"19:00","end":"20:30"}',
			schedulingMode: "auto",
			sourceLesson: {
				date: "2026-12-07", // Monday
				day: 1,
				time: "19:00",
				dur: 90,
			},
			enrollmentLessonDates: ["2026-12-07", "2026-12-09", "2026-12-14"],
			holidayDates: [],
			todayISO: "2026-12-07",
		});

		expect(slot).toEqual({
			date: "2026-12-16", // Wednesday after 2026-12-14
			day: 3,
			time: "19:00",
			dur: 90,
		});
	});

	test("nhảy qua ngày nghỉ lễ trùng lịch chuẩn", () => {
		const slot = planAbsenceMakeupSlot({
			classSchedule: '{"days":[0,2],"start":"18:30","end":"20:00"}',
			schedulingMode: "auto",
			sourceLesson: {
				date: "2026-12-07",
				day: 1,
				time: "18:30",
				dur: 90,
			},
			enrollmentLessonDates: ["2026-12-07", "2026-12-14"],
			holidayDates: new Set(["2026-12-16"]), // Wed holiday -> skip to Mon 2026-12-21
			todayISO: "2026-12-07",
		});

		expect(slot).toEqual({
			date: "2026-12-21",
			day: 1,
			time: "18:30",
			dur: 90,
		});
	});

	test("lớp manual: bỏ qua classSchedule mặc định khi tạo lớp, fallback về thứ/giờ/dur của sourceLesson", () => {
		const slot = planAbsenceMakeupSlot({
			// Lưu sẵn Thứ Hai 19:00-20:30 khi tạo lớp, nhưng buổi manual thực tế học Thứ Sáu 14:00-15:00 (60p)
			classSchedule: '{"days":[0],"start":"19:00","end":"20:30"}',
			schedulingMode: "manual",
			sourceLesson: {
				date: "2026-12-04", // Friday (day = 5)
				day: 5,
				time: "14:00",
				dur: 60,
			},
			enrollmentLessonDates: ["2026-12-04"],
			holidayDates: [],
			todayISO: "2026-12-04",
		});

		expect(slot).toEqual({
			date: "2026-12-11", // Next Friday
			day: 5,
			time: "14:00",
			dur: 60,
		});
	});

	test("lịch text tự do (legacy): fallback theo sourceLesson và cursor bắt đầu sau todayISO khi mọi buổi đều trong quá khứ", () => {
		const slot = planAbsenceMakeupSlot({
			classSchedule: "Tối T3 hàng tuần",
			schedulingMode: null,
			sourceLesson: {
				date: "2026-11-10", // Tuesday
				day: 2,
				time: "20:00",
				dur: 75,
			},
			enrollmentLessonDates: ["2026-11-10"],
			holidayDates: [],
			todayISO: "2026-12-01", // Tuesday -> cursor starts 2026-12-02 -> next Tuesday is 2026-12-08
		});

		expect(slot).toEqual({
			date: "2026-12-08",
			day: 2,
			time: "20:00",
			dur: 75,
		});
	});

	test("trả về null nếu mọi ngày trong 364 ngày đều là ngày nghỉ lễ", () => {
		const holidays = new Set<string>();
		let d = new Date("2026-12-02T00:00:00Z");
		for (let i = 0; i < 370; i += 1) {
			holidays.add(d.toISOString().slice(0, 10));
			d = new Date(d.getTime() + 86_400_000);
		}
		const slot = planAbsenceMakeupSlot({
			classSchedule: '{"days":[0],"start":"19:00","end":"20:30"}',
			schedulingMode: "auto",
			sourceLesson: {
				date: "2026-12-01",
				day: 2,
				time: "19:00",
				dur: 90,
			},
			enrollmentLessonDates: ["2026-12-01"],
			holidayDates: holidays,
			todayISO: "2026-12-01",
		});

		expect(slot).toBeNull();
	});
});
