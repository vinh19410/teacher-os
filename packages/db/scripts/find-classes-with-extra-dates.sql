-- Chỉ đọc. Liệt kê các ngày mà một phần học viên đang học không có buổi, ở các lớp
-- xếp lịch tự động: học viên vào lớp sau khi một buổi bị dời từng nhận buổi đó ở
-- ngày cũ. Ngày chỉ còn ở người đã rời lớp cũng được tính vì nó vẫn chiếm một số
-- thứ tự buổi. Buổi bù riêng và buổi nghỉ lễ không tính.
WITH class_day AS (
  SELECT l.class_id, l.date, COUNT(DISTINCT CASE WHEN e.status = 'active' THEN e.id END) AS students_on_date
  FROM lesson l
  JOIN enrollment e ON e.id = l.enrollment_id
  LEFT JOIN attendance_absence_shift a ON a.makeup_lesson_id = l.id
  WHERE l.date IS NOT NULL AND l.status <> 'holiday' AND a.id IS NULL
  GROUP BY l.class_id, l.date
)
SELECT d.class_id, c.sessions_total, d.date, d.students_on_date,
       COUNT(*) AS students_without_it
FROM class_day d
JOIN class c ON c.id = d.class_id
JOIN enrollment e ON e.class_id = d.class_id AND e.status = 'active'
WHERE (EXISTS (SELECT 1 FROM syllabus s WHERE s.class_id = c.id)
       OR (c.scheduling_mode <> 'manual'
           AND NOT EXISTS (SELECT 1 FROM class_session cs WHERE cs.class_id = c.id)))
  AND EXISTS (SELECT 1 FROM lesson own WHERE own.enrollment_id = e.id AND own.date IS NOT NULL)
  AND NOT EXISTS (
    SELECT 1 FROM enrollment mine
    JOIN lesson l ON l.enrollment_id = mine.id AND l.date = d.date
    WHERE mine.class_id = d.class_id AND mine.student_id = e.student_id)
GROUP BY d.class_id, d.date
ORDER BY d.class_id, d.date;
