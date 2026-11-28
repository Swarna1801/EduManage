const test = require("node:test");
const assert = require("node:assert/strict");

const controller = require("../controllers/teacherController");
const User = require("../models/User");
const Student = require("../models/Student");
const Attendance = require("../models/Attendance");
const Notification = require("../models/Notification");
const sequelize = require("../config/db");

const makeResponse = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const teacherRequest = (overrides = {}) => ({
  user: { id: 9, school_id: 7, name: "Teacher A", role: "teacher" },
  body: {},
  params: {},
  query: {},
  ...overrides,
});

const withMockedTransaction = async (callback) => {
  const original = sequelize.transaction;
  let committed = false;
  let rolledBack = false;
  sequelize.transaction = async () => ({
    commit: async () => { committed = true; },
    rollback: async () => { rolledBack = true; },
  });
  try {
    return await callback({ getCommitted: () => committed, getRolledBack: () => rolledBack });
  } finally {
    sequelize.transaction = original;
  }
};

test("initial marking succeeds with synthetic data", async () => {
  const originals = {
    UserFindOne: User.findOne,
    StudentFindAll: Student.findAll,
    AttendanceFindOne: Attendance.findOne,
    AttendanceCreate: Attendance.create,
    NotificationCreate: Notification.create,
  };

  try {
    User.findOne = async () => ({ id: 9, name: "Teacher A", section: JSON.stringify({ class_teacher_of: "10-A" }) });
    Student.findAll = async () => [
      { id: 101, name: "Student One", class: "10", section: "A", school_id: 7, parent_id: null },
    ];
    Attendance.findOne = async () => null;
    const created = [];
    Attendance.create = async (payload) => {
      created.push({ id: 44, ...payload });
      return created[created.length - 1];
    };
    Notification.create = async () => ({ id: 1 });

    await withMockedTransaction(async (transactionState) => {
      const req = teacherRequest({
        body: {
          date: "2026-11-28",
          records: [{ student_id: 101, status: "present" }],
        },
      });
      const res = makeResponse();
      await controller.markAttendance(req, res);

      assert.equal(res.statusCode, 201);
      assert.equal(created.length, 1);
      assert.equal(created[0].student_id, 101);
      assert.equal(created[0].school_id, 7);
      assert.equal(transactionState.getCommitted(), true);
      assert.equal(transactionState.getRolledBack(), false);
    });
  } finally {
    User.findOne = originals.UserFindOne;
    Student.findAll = originals.StudentFindAll;
    Attendance.findOne = originals.AttendanceFindOne;
    Attendance.create = originals.AttendanceCreate;
    Notification.create = originals.NotificationCreate;
  }
});

test("duplicate marking returns 409 and leaves existing record unchanged", async () => {
  const originals = {
    UserFindOne: User.findOne,
    StudentFindAll: Student.findAll,
    AttendanceFindOne: Attendance.findOne,
  };
  const existing = { id: 44, student_id: 101, school_id: 7, date: "2026-11-28", status: "present" };

  try {
    User.findOne = async () => ({ id: 9, name: "Teacher A", section: JSON.stringify({ class_teacher_of: "10-A" }) });
    Student.findAll = async () => [
      { id: 101, name: "Student One", class: "10", section: "A", school_id: 7, parent_id: null },
    ];
    Attendance.findOne = async () => existing;

    await withMockedTransaction(async () => {
      const req = teacherRequest({
        body: {
          date: "2026-11-28",
          records: [{ student_id: 101, status: "absent" }],
        },
      });
      const res = makeResponse();
      await controller.markAttendance(req, res);

      assert.equal(res.statusCode, 409);
      assert.equal(existing.status, "present");
      assert.equal(existing.id, 44);
    });
  } finally {
    User.findOne = originals.UserFindOne;
    Student.findAll = originals.StudentFindAll;
    Attendance.findOne = originals.AttendanceFindOne;
  }
});

test("edit updates the same record ID", async () => {
  const originals = {
    UserFindOne: User.findOne,
    StudentFindOne: Student.findOne,
    AttendanceFindOne: Attendance.findOne,
  };
  const record = {
    id: 44,
    student_id: 101,
    school_id: 7,
    date: "2026-11-28",
    status: "present",
    update: async function (changes) {
      Object.assign(this, changes);
      return this;
    },
  };

  try {
    User.findOne = async () => ({ id: 9, name: "Teacher A", section: JSON.stringify({ class_teacher_of: "10-A" }) });
    Student.findOne = async () => ({ id: 101, school_id: 7, class: "10", section: "A" });
    Attendance.findOne = async () => record;

    const req = teacherRequest({
      params: { student_id: "101" },
      body: { date: "2026-11-28", status: "absent" },
    });
    const res = makeResponse();
    await controller.editAttendance(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(record.id, 44);
    assert.equal(record.status, "absent");
  } finally {
    User.findOne = originals.UserFindOne;
    Student.findOne = originals.StudentFindOne;
    Attendance.findOne = originals.AttendanceFindOne;
  }
});

test("missing edit record returns 404", async () => {
  const originals = {
    UserFindOne: User.findOne,
    StudentFindOne: Student.findOne,
    AttendanceFindOne: Attendance.findOne,
  };

  try {
    User.findOne = async () => ({ id: 9, name: "Teacher A", section: JSON.stringify({ class_teacher_of: "10-A" }) });
    Student.findOne = async () => ({ id: 101, school_id: 7, class: "10", section: "A" });
    Attendance.findOne = async () => null;

    const res = makeResponse();
    await controller.editAttendance(
      teacherRequest({ params: { student_id: "101" }, body: { date: "2026-11-28", status: "late" } }),
      res
    );
    assert.equal(res.statusCode, 404);
  } finally {
    User.findOne = originals.UserFindOne;
    Student.findOne = originals.StudentFindOne;
    Attendance.findOne = originals.AttendanceFindOne;
  }
});

test("cross-school and unauthorized class or section access are denied", async () => {
  const originals = {
    UserFindOne: User.findOne,
    StudentFindOne: Student.findOne,
  };

  try {
    User.findOne = async () => ({ id: 9, name: "Teacher A", section: JSON.stringify({ class_teacher_of: "10-A" }) });

    Student.findOne = async () => ({ id: 102, school_id: 8, class: "10", section: "A" });
    let res = makeResponse();
    await controller.editAttendance(
      teacherRequest({ params: { student_id: "102" }, body: { date: "2026-11-28", status: "present" } }),
      res
    );
    assert.equal(res.statusCode, 403);

    Student.findOne = async () => ({ id: 103, school_id: 7, class: "10", section: "B" });
    res = makeResponse();
    await controller.editAttendance(
      teacherRequest({ params: { student_id: "103" }, body: { date: "2026-11-28", status: "present" } }),
      res
    );
    assert.equal(res.statusCode, 403);
  } finally {
    User.findOne = originals.UserFindOne;
    Student.findOne = originals.StudentFindOne;
  }
});

test("invalid date and status are rejected", async () => {
  const res = makeResponse();
  await controller.editAttendance(
    teacherRequest({ params: { student_id: "101" }, body: { date: "2026-02-30", status: "unknown" } }),
    res
  );
  assert.equal(res.statusCode, 400);
});

test("monthly history distinguishes not-marked and no-data and returns totals", async () => {
  const originals = {
    UserFindOne: User.findOne,
    StudentFindOne: Student.findOne,
    StudentFindAll: Student.findAll,
    AttendanceFindAll: Attendance.findAll,
  };

  try {
    User.findOne = async () => ({ id: 9, name: "Teacher A", section: JSON.stringify({ class_teacher_of: "10-A" }) });
    Student.findOne = async () => ({ id: 101, school_id: 7, class: "10", section: "A" });
    Student.findAll = async () => [{ id: 101 }, { id: 102 }];
    Attendance.findAll = async (options) => {
      if (options.attributes) {
        return [
          { date: "2026-11-01" },
          { date: "2026-11-02" },
          { date: "2026-11-03" },
        ];
      }
      return [
        { student_id: 101, date: "2026-11-01", status: "present" },
        { student_id: 101, date: "2026-11-03", status: "late" },
      ];
    };

    const res = makeResponse();
    await controller.getMonthlyStudentAttendance(
      teacherRequest({ query: { student_id: "101", month: "11", year: "2026" } }),
      res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.summary.present, 1);
    assert.equal(res.body.summary.absent, 0);
    assert.equal(res.body.summary.late, 1);
    assert.equal(res.body.summary.working_days, 3);
    assert.equal(res.body.summary.pct, 33);
    assert.equal(res.body.records.find((item) => item.date === "2026-11-02").attendance_state, "not_marked");
    assert.equal(res.body.records.find((item) => item.date === "2026-11-04").attendance_state, "no_attendance_data");
  } finally {
    User.findOne = originals.UserFindOne;
    Student.findOne = originals.StudentFindOne;
    Student.findAll = originals.StudentFindAll;
    Attendance.findAll = originals.AttendanceFindAll;
  }
});

test("invalid monthly month and year are rejected", async () => {
  const res = makeResponse();
  await controller.getMonthlyStudentAttendance(
    teacherRequest({ query: { student_id: "101", month: "13", year: "2026" } }),
    res
  );
  assert.equal(res.statusCode, 400);

  const resTwo = makeResponse();
  await controller.getMonthlyStudentAttendance(
    teacherRequest({ query: { student_id: "101", month: "11", year: "bad" } }),
    resTwo
  );
  assert.equal(resTwo.statusCode, 400);
});

test("daily history retrieval continues to work", async () => {
  const originals = {
    UserFindOne: User.findOne,
    StudentFindOne: Student.findOne,
    AttendanceFindAll: Attendance.findAll,
  };

  try {
    User.findOne = async () => ({ id: 9, name: "Teacher A", section: JSON.stringify({ class_teacher_of: "10-A" }) });
    Student.findOne = async () => ({ id: 101, school_id: 7, class: "10", section: "A" });
    Attendance.findAll = async (options) => {
      if (options.attributes) return [{ date: "2026-11-28" }];
      return [{ id: 44, student_id: 101, school_id: 7, date: "2026-11-28", status: "present" }];
    };

    const res = makeResponse();
    await controller.getStudentAttendance(
      teacherRequest({ params: { student_id: "101" } }),
      res
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.records[0].id, 44);
  } finally {
    User.findOne = originals.UserFindOne;
    Student.findOne = originals.StudentFindOne;
    Attendance.findAll = originals.AttendanceFindAll;
  }
});
