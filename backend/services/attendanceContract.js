const VALID_ATTENDANCE_STATUSES = ["present", "absent", "late"];

class AttendanceContractError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = "AttendanceContractError";
    this.statusCode = statusCode;
  }
}

const isValidDate = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
};

const validateInitialMarking = ({ date, records }) => {
  if (!isValidDate(date)) {
    throw new AttendanceContractError("date must be a valid YYYY-MM-DD value");
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new AttendanceContractError("records must contain at least one attendance entry");
  }

  records.forEach((record) => {
    if (!record || !Number.isInteger(record.student_id) || record.student_id <= 0) {
      throw new AttendanceContractError("student_id must be a positive integer");
    }
    if (!VALID_ATTENDANCE_STATUSES.includes(record.status)) {
      throw new AttendanceContractError("status must be present, absent or late");
    }
  });

  return { date, records };
};

const validateEditMarking = ({ date, status }) => {
  if (!isValidDate(date)) {
    throw new AttendanceContractError("date must be a valid YYYY-MM-DD value");
  }
  if (!VALID_ATTENDANCE_STATUSES.includes(status)) {
    throw new AttendanceContractError("status must be present, absent or late");
  }
  return { date, status };
};

const validateMonthlyQuery = ({ student_id, month, year }) => {
  const studentId = Number(student_id);
  const monthNumber = Number(month);
  const yearNumber = Number(year);

  if (!Number.isInteger(studentId) || studentId <= 0) {
    throw new AttendanceContractError("student_id must be a positive integer");
  }
  if (!Number.isInteger(monthNumber) || monthNumber < 1 || monthNumber > 12) {
    throw new AttendanceContractError("month must be between 1 and 12");
  }
  if (!Number.isInteger(yearNumber) || yearNumber < 1) {
    throw new AttendanceContractError("year must be a positive integer");
  }

  return { student_id: studentId, month: monthNumber, year: yearNumber };
};

const toDateKey = (value) => {
  if (typeof value === "string") {
    const match = value.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[0];
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  return "";
};

const canTeacherManageStudent = ({ teacherSchoolId, student, classTeacherAssignment }) => {
  if (!student || student.school_id !== teacherSchoolId) return false;
  if (!classTeacherAssignment) return false;
  if (student.class !== classTeacherAssignment.class) return false;
  if (classTeacherAssignment.section && student.section !== classTeacherAssignment.section) return false;
  return true;
};

const buildMonthlyAttendance = ({
  studentId,
  month,
  year,
  studentRecords = [],
  classRecords = [],
}) => {
  const normalizedMonth = String(month).padStart(2, "0");
  const prefix = `${year}-${normalizedMonth}-`;
  const studentByDate = new Map();

  studentRecords.forEach((record) => {
    const key = toDateKey(record.date);
    if (key.startsWith(prefix) && record.student_id === studentId) {
      studentByDate.set(key, record);
    }
  });

  const classWorkingDates = new Set();
  classRecords.forEach((record) => {
    const key = toDateKey(record.date);
    if (key.startsWith(prefix)) classWorkingDates.add(key);
  });

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const totals = { present: 0, absent: 0, late: 0 };
  const records = [];

  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${prefix}${String(day).padStart(2, "0")}`;
    const studentRecord = studentByDate.get(date);

    if (studentRecord) {
      totals[studentRecord.status] = (totals[studentRecord.status] || 0) + 1;
      records.push({ date, status: studentRecord.status, attendance_state: "recorded" });
    } else if (classWorkingDates.has(date)) {
      records.push({ date, status: null, attendance_state: "not_marked" });
    } else {
      records.push({ date, status: null, attendance_state: "no_attendance_data" });
    }
  }

  const workingDays = classWorkingDates.size;
  return {
    student_id: studentId,
    month,
    year,
    records,
    summary: {
      present: totals.present,
      absent: totals.absent,
      late: totals.late,
      working_days: workingDays,
      pct: workingDays ? Math.round((totals.present / workingDays) * 100) : 0,
    },
  };

  /*
   * Application-level duplicate checks reduce accidental duplicate writes but do not
   * guarantee protection against concurrent POST requests. A database unique
   * constraint on (student_id, school_id, date) must be added in Stage 2.2.
   */
};

module.exports = {
  AttendanceContractError,
  VALID_ATTENDANCE_STATUSES,
  validateInitialMarking,
  validateEditMarking,
  validateMonthlyQuery,
  canTeacherManageStudent,
  buildMonthlyAttendance,
};
