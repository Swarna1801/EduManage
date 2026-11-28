const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { UniqueConstraintError } = require("sequelize");

const controller = require("../controllers/teacherController");
const User = require("../models/User");
const Student = require("../models/Student");
const Attendance = require("../models/Attendance");
const Notification = require("../models/Notification");
const sequelize = require("../config/db");
const router = require("../routes");
const { protect, authorize } = require("../middleware/auth");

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
  headers: {},
  ...overrides,
});

const withTransactionMock = async (callback) => {
  const original = sequelize.transaction;
  let committed = false;
  let rolledBack = false;
  sequelize.transaction = async () => ({
    commit: async () => { committed = true; },
    rollback: async () => { rolledBack = true; },
  });
  try {
    await callback({
      committed: () => committed,
      rolledBack: () => rolledBack,
    });
  } finally {
    sequelize.transaction = original;
  }
};

const createAttendanceWithError = async (error) => {
  const originals = {
    UserFindOne: User.findOne,
    StudentFindAll: Student.findAll,
    AttendanceFindOne: Attendance.findOne,
    AttendanceCreate: Attendance.create,
  };
  let result;

  try {
    User.findOne = async () => ({ id: 9, name: "Teacher A", section: JSON.stringify({ class_teacher_of: "10-A" }) });
    Student.findAll = async () => [
      { id: 101, name: "Synthetic Student", class: "10", section: "A", school_id: 7, parent_id: null },
    ];
    Attendance.findOne = async () => null;
    Attendance.create = async () => { throw error; };

    await withTransactionMock(async (state) => {
      const res = makeResponse();
      await controller.markAttendance(
        teacherRequest({ body: { date: "2026-11-28", records: [{ student_id: 101, status: "present" }] } }),
        res
      );
      result = {
        statusCode: res.statusCode,
        message: res.body?.message,
        committed: state.committed(),
        rolledBack: state.rolledBack(),
      };
    });

    return result;
  } finally {
    User.findOne = originals.UserFindOne;
    Student.findAll = originals.StudentFindAll;
    Attendance.findOne = originals.AttendanceFindOne;
    Attendance.create = originals.AttendanceCreate;
  }
};

test("attendance create failure rolls back and never commits", async () => {
  const originals = {
    UserFindOne: User.findOne,
    StudentFindAll: Student.findAll,
    AttendanceFindOne: Attendance.findOne,
    AttendanceCreate: Attendance.create,
  };
  const databaseErrorMessage = "synthetic database failure with SQL details";

  try {
    User.findOne = async () => ({ id: 9, name: "Teacher A", section: JSON.stringify({ class_teacher_of: "10-A" }) });
    Student.findAll = async () => [
      { id: 101, name: "Student One", class: "10", section: "A", school_id: 7, parent_id: null },
    ];
    Attendance.findOne = async () => null;
    Attendance.create = async () => { throw new Error(databaseErrorMessage); };

    await withTransactionMock(async (state) => {
      const res = makeResponse();
      await controller.markAttendance(
        teacherRequest({ body: { date: "2026-11-28", records: [{ student_id: 101, status: "present" }] } }),
        res
      );
      assert.equal(res.statusCode, 500);
      assert.equal(res.body.message === "Unable to save attendance right now.", true);
      assert.equal(res.body.message.includes(databaseErrorMessage), false);
      assert.equal(state.committed(), false);
      assert.equal(state.rolledBack(), true);
    });
  } finally {
    User.findOne = originals.UserFindOne;
    Student.findAll = originals.StudentFindAll;
    Attendance.findOne = originals.AttendanceFindOne;
    Attendance.create = originals.AttendanceCreate;
  }
});

test("unique attendance errors return a generic 409 and roll back", async (t) => {
  const databaseErrorMessage = "synthetic database error with SQL details";
  const duplicateMessage = "Attendance has already been marked for this student on this date.";
  const makeMysqlError = (property, value) => {
    const error = new Error(databaseErrorMessage);
    error[property] = value;
    return error;
  };
  const nestedMysqlError = (property, value) => {
    const error = new Error("synthetic Sequelize wrapper");
    error[property] = makeMysqlError("errno", value);
    return error;
  };
  const cases = [
    {
      name: "SequelizeUniqueConstraintError",
      makeError: () => {
        const error = new UniqueConstraintError({ message: databaseErrorMessage, errors: [] });
        error.message = databaseErrorMessage;
        return error;
      },
    },
    {
      name: "MySQL ER_DUP_ENTRY code",
      makeError: () => makeMysqlError("code", "ER_DUP_ENTRY"),
    },
    {
      name: "MySQL errno 1062",
      makeError: () => makeMysqlError("errno", 1062),
    },
    {
      name: "nested original MySQL duplicate",
      makeError: () => nestedMysqlError("original", 1062),
    },
    {
      name: "nested parent MySQL duplicate",
      makeError: () => nestedMysqlError("parent", 1062),
    },
  ];

  for (const testCase of cases) {
    await t.test(testCase.name, async () => {
      const result = await createAttendanceWithError(testCase.makeError());
      assert.equal(result.statusCode, 409);
      assert.equal(result.message === duplicateMessage, true);
      assert.equal(result.message.includes(databaseErrorMessage), false);
      assert.equal(result.committed, false);
      assert.equal(result.rolledBack, true);
    });
  }
});

test("duplicate within a batch is detected before any attendance insertion", async () => {
  const originals = {
    UserFindOne: User.findOne,
    StudentFindAll: Student.findAll,
    AttendanceFindOne: Attendance.findOne,
    AttendanceCreate: Attendance.create,
  };
  let insertionCount = 0;
  const existing = { id: 77, student_id: 102, school_id: 7, date: "2026-11-28", status: "late" };

  try {
    User.findOne = async () => ({ id: 9, name: "Teacher A", section: JSON.stringify({ class_teacher_of: "10-A" }) });
    Student.findAll = async () => [
      { id: 101, name: "Student One", class: "10", section: "A", school_id: 7, parent_id: null },
      { id: 102, name: "Student Two", class: "10", section: "A", school_id: 7, parent_id: null },
    ];
    Attendance.findOne = async (options) =>
      options.where.student_id === 102 ? existing : null;
    Attendance.create = async () => { insertionCount += 1; };

    await withTransactionMock(async (state) => {
      const res = makeResponse();
      await controller.markAttendance(
        teacherRequest({
          body: {
            date: "2026-11-28",
            records: [
              { student_id: 101, status: "present" },
              { student_id: 102, status: "absent" },
            ],
          },
        }),
        res
      );
      assert.equal(res.statusCode, 409);
      assert.equal(res.body.message, "Attendance has already been marked for this student on this date.");
      assert.equal(insertionCount, 0);
      assert.equal(existing.status, "late");
      assert.equal(existing.id, 77);
      assert.equal(state.committed(), false);
      assert.equal(state.rolledBack(), true);
    });
  } finally {
    User.findOne = originals.UserFindOne;
    Student.findAll = originals.StudentFindAll;
    Attendance.findOne = originals.AttendanceFindOne;
    Attendance.create = originals.AttendanceCreate;
  }
});

test("notification failure after commit does not change attendance save success", async () => {
  const originals = {
    UserFindOne: User.findOne,
    StudentFindAll: Student.findAll,
    AttendanceFindOne: Attendance.findOne,
    AttendanceCreate: Attendance.create,
    NotificationCreate: Notification.create,
    ConsoleError: console.error,
  };

  try {
    User.findOne = async () => ({ id: 9, name: "Teacher A", section: JSON.stringify({ class_teacher_of: "10-A" }) });
    Student.findAll = async () => [
      { id: 101, name: "Student One", class: "10", section: "A", school_id: 7, parent_id: 55 },
    ];
    Attendance.findOne = async () => null;
    Attendance.create = async (payload) => ({ id: 44, ...payload });
    Notification.create = async () => { throw new Error("synthetic notification failure"); };
    console.error = () => {};

    await withTransactionMock(async (state) => {
      const res = makeResponse();
      await controller.markAttendance(
        teacherRequest({ body: { date: "2026-11-28", records: [{ student_id: 101, status: "present" }] } }),
        res
      );
      assert.equal(res.statusCode, 201);
      assert.equal(state.committed(), true);
      assert.equal(state.rolledBack(), false);
    });
  } finally {
    User.findOne = originals.UserFindOne;
    Student.findAll = originals.StudentFindAll;
    Attendance.findOne = originals.AttendanceFindOne;
    Attendance.create = originals.AttendanceCreate;
    Notification.create = originals.NotificationCreate;
    console.error = originals.ConsoleError;
  }
});

test("daily history denies cross-school and unauthorized class or section", async () => {
  const originals = {
    UserFindOne: User.findOne,
    StudentFindOne: Student.findOne,
  };

  try {
    User.findOne = async () => ({ id: 9, name: "Teacher A", section: JSON.stringify({ class_teacher_of: "10-A" }) });

    Student.findOne = async () => ({ id: 102, school_id: 8, class: "10", section: "A" });
    let res = makeResponse();
    await controller.getStudentAttendance(
      teacherRequest({ params: { student_id: "102" } }),
      res
    );
    assert.equal(res.statusCode, 403);

    Student.findOne = async () => ({ id: 103, school_id: 7, class: "10", section: "B" });
    res = makeResponse();
    await controller.getStudentAttendance(
      teacherRequest({ params: { student_id: "103" } }),
      res
    );
    assert.equal(res.statusCode, 403);
  } finally {
    User.findOne = originals.UserFindOne;
    Student.findOne = originals.StudentFindOne;
  }
});

test("attendance routes are ordered and protected for teacher role", () => {
  const paths = ["POST /teacher/attendance", "PATCH /teacher/attendance/:student_id", "GET /teacher/attendance/monthly", "GET /teacher/attendance/:student_id"];
  for (const entry of paths) {
    const [method, path] = entry.split(" ");
    const layer = router.stack.find((item) =>
      item.route &&
      item.route.path === path &&
      item.route.methods[method.toLowerCase()]
    );
    assert.ok(layer, `${method} ${path} should be registered`);
    assert.ok(layer.route.stack.length >= 3, `${method} ${path} should include protect and authorize`);
  }

  const monthlyIndex = router.stack.findIndex((item) =>
    item.route?.path === "/teacher/attendance/monthly" &&
    item.route.methods.get
  );
  const studentIndex = router.stack.findIndex((item) =>
    item.route?.path === "/teacher/attendance/:student_id" &&
    item.route.methods.get
  );
  assert.ok(monthlyIndex < studentIndex, "monthly route must be registered before student parameter route");
});

test("authentication middleware rejects missing or invalid credentials", () => {
  const missing = makeResponse();
  protect({ headers: {} }, missing, () => {});
  assert.equal(missing.statusCode, 401);

  const invalid = makeResponse();
  protect({ headers: { authorization: "Bearer not-a-token" } }, invalid, () => {});
  assert.equal(invalid.statusCode, 401);
});

test("authentication middleware accepts teacher token and role middleware denies non-teachers", () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "stage21-synthetic-secret";
  const token = jwt.sign({ id: 9, school_id: 7, role: "teacher" }, process.env.JWT_SECRET);
  const req = { headers: { authorization: `Bearer ${token}` } };
  let nextCalled = false;
  protect(req, makeResponse(), () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(req.user.role, "teacher");

  const denied = makeResponse();
  authorize("teacher")(teacherRequest({ user: { role: "principal" } }), denied, () => {});
  assert.equal(denied.statusCode, 403);
});
