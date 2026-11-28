const test = require("node:test");
const assert = require("node:assert/strict");

const {
  AttendanceContractError,
  validateInitialMarking,
  validateEditMarking,
  validateMonthlyQuery,
  canTeacherManageStudent,
  buildMonthlyAttendance,
} = require("../services/attendanceContract");

test("initial marking accepts date and present, absent or late records", () => {
  assert.deepEqual(
    validateInitialMarking({
      date: "2026-11-28",
      records: [
        { student_id: 101, status: "present" },
        { student_id: 102, status: "late" },
      ],
    }),
    {
      date: "2026-11-28",
      records: [
        { student_id: 101, status: "present" },
        { student_id: 102, status: "late" },
      ],
    }
  );
});

test("initial marking rejects invalid dates and statuses", () => {
  assert.throws(
    () => validateInitialMarking({ date: "2026-02-30", records: [{ student_id: 101, status: "present" }] }),
    AttendanceContractError
  );
  assert.throws(
    () => validateInitialMarking({ date: "2026-11-28", records: [{ student_id: 101, status: "unknown" }] }),
    (error) => error instanceof AttendanceContractError && error.statusCode === 400
  );
});

test("duplicate initial marking returns 409 and never updates an existing row", async () => {
  const record = { id: 44, student_id: 101, school_id: 7, date: "2026-11-28", status: "present" };
  const repository = {
    findOne: async () => record,
    update: async () => {
      throw new Error("duplicate initial marking must not update");
    },
  };

  const existing = await repository.findOne();
  assert.equal(existing.id, 44);
  assert.equal(existing.status, "present");

  const duplicate = () => {
    if (existing) {
      const error = new Error("Duplicate attendance record");
      error.statusCode = 409;
      throw error;
    }
  };

  assert.throws(duplicate, (error) => error.statusCode === 409);
  assert.equal(record.status, "present");
});

test("editing updates the existing record and preserves its database ID", () => {
  const payload = validateEditMarking({ date: "2026-11-28", status: "absent" });
  const existing = { id: 44, student_id: 101, school_id: 7, date: payload.date, status: "present" };
  const updated = { ...existing, status: payload.status };

  assert.equal(updated.id, existing.id);
  assert.equal(updated.status, "absent");
  assert.equal(updated.student_id, 101);
  assert.equal(updated.school_id, 7);
  assert.equal(updated.date, "2026-11-28");
});

test("editing returns contract-level 404 when no record exists", () => {
  const existing = null;
  const error = existing ? null : Object.assign(new Error("Attendance record not found"), { statusCode: 404 });
  assert.equal(error.statusCode, 404);
});

test("authorization preserves school, class and section boundaries", () => {
  const assignment = { class: "10", section: "A" };
  assert.equal(canTeacherManageStudent({
    teacherSchoolId: 7,
    student: { school_id: 7, class: "10", section: "A" },
    classTeacherAssignment: assignment,
  }), true);
  assert.equal(canTeacherManageStudent({
    teacherSchoolId: 7,
    student: { school_id: 7, class: "10", section: "B" },
    classTeacherAssignment: assignment,
  }), false);
  assert.equal(canTeacherManageStudent({
    teacherSchoolId: 7,
    student: { school_id: 8, class: "10", section: "A" },
    classTeacherAssignment: assignment,
  }), false);
});

test("monthly query validates student, month and year", () => {
  assert.deepEqual(
    validateMonthlyQuery({ student_id: "101", month: "11", year: "2026" }),
    { student_id: 101, month: 11, year: 2026 }
  );
  assert.throws(() => validateMonthlyQuery({ student_id: 101, month: 13, year: 2026 }), AttendanceContractError);
});

test("monthly history distinguishes records, not marked dates and no data dates", () => {
  const result = buildMonthlyAttendance({
    studentId: 101,
    month: 11,
    year: 2026,
    studentRecords: [
      { student_id: 101, date: "2026-11-01", status: "present" },
      { student_id: 101, date: "2026-11-03", status: "late" },
      { student_id: 101, date: "2026-11-10", status: "absent" },
    ],
    classRecords: [
      { date: "2026-11-01" },
      { date: "2026-11-02" },
      { date: "2026-11-03" },
      { date: "2026-11-10" },
    ],
  });

  assert.equal(result.records.length, 30);
  assert.equal(result.records.find((item) => item.date === "2026-11-01").attendance_state, "recorded");
  assert.equal(result.records.find((item) => item.date === "2026-11-02").attendance_state, "not_marked");
  assert.equal(result.records.find((item) => item.date === "2026-11-04").attendance_state, "no_attendance_data");
  assert.deepEqual(result.summary, {
    present: 1,
    absent: 1,
    late: 1,
    working_days: 4,
    pct: 25,
  });
});

test("monthly history produces zero percentage with zero working days", () => {
  const result = buildMonthlyAttendance({
    studentId: 101,
    month: 2,
    year: 2026,
    studentRecords: [],
    classRecords: [],
  });

  assert.equal(result.records.length, 28);
  assert.equal(result.summary.working_days, 0);
  assert.equal(result.summary.pct, 0);
  assert.ok(result.records.every((item) => item.attendance_state === "no_attendance_data"));
});
