const { Op, col, fn } = require('sequelize');

const School = require('../models/School');
const User = require('../models/User');
const Student = require('../models/Student');
const Attendance = require('../models/Attendance');
const Mark = require('../models/Mark');
const Exam = require('../models/Exam');
const ExamMark = require('../models/ExamMark');

class AIContextError extends Error {
  constructor(message, code = 'AI_CONTEXT_DENIED', status = 403) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const parseTeacherData = (teacher) => {
  if (!teacher || typeof teacher.section !== 'string' || !teacher.section.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(teacher.section);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const getTeacherAssignments = (teacher) => {
  const parsed = parseTeacherData(teacher);
  if (!parsed) return [];

  const assignments = [];

  if (parsed.class_teacher_of !== undefined && parsed.class_teacher_of !== null) {
    if (typeof parsed.class_teacher_of !== 'string') {
      throw new AIContextError('Teacher assignments are malformed', 'AI_ASSIGNMENT_UNAVAILABLE', 403);
    }
    if (parsed.class_teacher_of.trim()) {
      const parts = parsed.class_teacher_of.split('-').map((part) => part.trim());
      if (parts.length > 2 || !parts[0] || (parts.length === 2 && !parts[1])) {
        throw new AIContextError('Teacher assignments are malformed', 'AI_ASSIGNMENT_UNAVAILABLE', 403);
      }
      assignments.push({
        class: parts[0],
        section: parts[1] || null,
        subject: null,
        isClassTeacher: true,
      });
    }
  }

  if (parsed.subjects !== undefined && !Array.isArray(parsed.subjects)) {
    throw new AIContextError('Teacher assignments are malformed', 'AI_ASSIGNMENT_UNAVAILABLE', 403);
  }
  (parsed.subjects || []).forEach((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        typeof row.class !== 'string' || !row.class.trim() ||
        typeof row.subject !== 'string' || !row.subject.trim() ||
        (row.section !== undefined && row.section !== null &&
          typeof row.section !== 'string')) {
      throw new AIContextError('Teacher assignments are malformed', 'AI_ASSIGNMENT_UNAVAILABLE', 403);
    }
    assignments.push({
      class: row.class.trim(),
      section: typeof row.section === 'string' && row.section.trim() ? row.section.trim() : null,
      subject: row.subject.trim(),
      isClassTeacher: false,
    });
  });

  if (parsed.class_teacher_of === undefined &&
      parsed.subjects === undefined &&
      Object.keys(parsed).length) {
    throw new AIContextError('Teacher assignments are malformed', 'AI_ASSIGNMENT_UNAVAILABLE', 403);
  }

  return assignments.filter((assignment, index, all) =>
    all.findIndex((item) =>
      item.class === assignment.class &&
      item.section === assignment.section &&
      item.subject === assignment.subject &&
      item.isClassTeacher === assignment.isClassTeacher
    ) === index
  );
};

const buildAssignmentWhere = (assignments, schoolId) => {
  if (!assignments.length) return null;

  const conditions = assignments.map((assignment) => {
    const condition = { class: assignment.class, school_id: schoolId };
    if (assignment.section || !assignment.isClassTeacher) {
      condition.section = assignment.section;
    }
    return condition;
  });

  return conditions.length === 1 ? conditions[0] : { [Op.or]: conditions };
};

const getTeacherStudentPermission = (student, assignments) => {
  const studentSection = student.section || null;
  const classTeacher = assignments.some((assignment) =>
    assignment.isClassTeacher &&
    assignment.class === student.class &&
    (assignment.section === null || assignment.section === studentSection)
  );
  const subjects = new Set(
    assignments
      .filter((assignment) =>
        !assignment.isClassTeacher &&
        assignment.class === student.class &&
        assignment.section === studentSection
      )
      .map((assignment) => assignment.subject)
  );

  if (!classTeacher && !subjects.size) return null;
  return { allSubjects: classTeacher, subjects };
};

const filterTeacherAcademicRecords = ({
  students,
  assignments,
  legacyMarks,
  examMarks,
  exams,
}) => {
  const studentById = new Map(students.map((student) => [student.id, student]));
  const examById = new Map(exams.map((exam) => [exam.id, exam]));
  const allowedLegacyMarks = [];
  const allowedExamMarks = [];

  legacyMarks.forEach((mark) => {
    const student = studentById.get(mark.student_id);
    const permission = student && getTeacherStudentPermission(student, assignments);
    if (!permission ||
        (!permission.allSubjects && !permission.subjects.has(mark.subject))) {
      return;
    }
    allowedLegacyMarks.push({ mark, student });
  });

  examMarks.forEach((mark) => {
    const student = studentById.get(mark.student_id);
    const exam = examById.get(mark.exam_id);
    if (!student || !exam) return;

    const permission = getTeacherStudentPermission(student, assignments);
    if (!permission ||
        exam.class !== student.class ||
        (exam.section || null) !== (student.section || null) ||
        (!permission.allSubjects && !permission.subjects.has(exam.subject))) {
      return;
    }
    allowedExamMarks.push({ mark, exam, student });
  });

  return { legacyMarks: allowedLegacyMarks, examMarks: allowedExamMarks };
};

const getTeacherAcademicRecords = async (students, assignments, schoolId, limit) => {
  const studentIds = students.map((student) => student.id);
  if (!studentIds.length) return { legacyMarks: [], examMarks: [] };

  const [legacyMarks, candidateExamMarks] = await Promise.all([
    Mark.findAll({
      where: { student_id: studentIds, school_id: schoolId },
      attributes: ['student_id', 'subject', 'exam_type', 'marks', 'max_marks'],
      ...(limit ? { limit } : {}),
    }),
    ExamMark.findAll({
      where: { student_id: studentIds, school_id: schoolId },
      attributes: ['student_id', 'exam_id', 'total', 'percentage', 'grade'],
      ...(limit ? { limit } : {}),
    }),
  ]);
  const examIds = [...new Set(candidateExamMarks.map((mark) => mark.exam_id).filter(Boolean))];
  const exams = examIds.length
    ? await Exam.findAll({
        where: { id: examIds, school_id: schoolId },
        attributes: ['id', 'exam_name', 'subject', 'class', 'section', 'total_max_marks'],
      })
    : [];

  const filtered = filterTeacherAcademicRecords({
    students,
    assignments,
    legacyMarks,
    examMarks: candidateExamMarks,
    exams,
  });
  return filtered;
};

const normalizeLegacyPercentage = (mark) => {
  const obtained = Number(mark.marks);
  const maximum = Number(mark.max_marks) > 0 ? Number(mark.max_marks) : 100;
  if (!Number.isFinite(obtained)) return null;
  return Math.round((obtained / maximum) * 100);
};

const validateIntegerId = (value) => {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (!/^\d+$/.test(String(value))) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
};

const getStudentAttendanceSummary = async (student, schoolId) => {
  const where = { student_id: student.id, school_id: schoolId };
  const [statusCounts, classmates] = await Promise.all([
    Attendance.findAll({
      where,
      attributes: ['status', [fn('COUNT', col('id')), 'count']],
      group: ['status'],
      raw: true,
    }),
    Student.findAll({
      where: {
        school_id: schoolId,
        class: student.class,
        section: student.section || null,
      },
      attributes: ['id'],
      raw: true,
    }),
  ]);
  const classmateIds = classmates.map((item) => item.id);
  const workingDays = classmateIds.length
    ? await Attendance.count({
        where: { school_id: schoolId, student_id: classmateIds },
        distinct: true,
        col: 'date',
      })
    : 0;
  const counts = { present: 0, absent: 0, late: 0 };
  statusCounts.forEach((item) => {
    if (Object.prototype.hasOwnProperty.call(counts, item.status)) {
      counts[item.status] = Number(item.count) || 0;
    }
  });

  return {
    ...counts,
    recorded_working_days: workingDays,
    percentage: workingDays ? Math.round((counts.present / workingDays) * 100) : 0,
    denominator_definition: 'Distinct dates with attendance records among students in the same school, class, and section; this is not an authoritative school calendar.',
  };
};

const buildRoleStudentOptions = async (user) => {
  if (!user) {
    throw new AIContextError('Authentication context is unavailable', 'AI_AUTH_CONTEXT_MISSING', 401);
  }

  let students;
  if (user.role === 'principal') {
    students = await Student.findAll({
      where: { school_id: user.school_id },
      attributes: ['id', 'name', 'class', 'section'],
      order: [['class', 'ASC'], ['section', 'ASC'], ['name', 'ASC']],
      limit: 500,
    });
  } else if (user.role === 'teacher') {
    const teacher = await User.findOne({
      where: { id: user.id, school_id: user.school_id, role: 'teacher' },
      attributes: ['id', 'section'],
    });
    const assignments = getTeacherAssignments(teacher);
    if (!assignments.length) {
      throw new AIContextError(
        'No verified teacher assignment could be resolved',
        'AI_ASSIGNMENT_UNAVAILABLE',
        403
      );
    }
    const candidates = await Student.findAll({
      where: buildAssignmentWhere(assignments, user.school_id),
      attributes: ['id', 'name', 'class', 'section'],
      order: [['class', 'ASC'], ['section', 'ASC'], ['name', 'ASC']],
      limit: 500,
    });
    students = candidates.filter((student) => getTeacherStudentPermission(student, assignments));
  } else if (user.role === 'parent') {
    students = await Student.findAll({
      where: { parent_id: user.id, school_id: user.school_id },
      attributes: ['id', 'name', 'class', 'section'],
      order: [['name', 'ASC']],
      limit: 500,
    });
  } else if (user.role === 'super_user') {
    return [];
  } else {
    throw new AIContextError('Role is not supported', 'AI_ROLE_NOT_SUPPORTED', 403);
  }

  return students.map((student) => ({
    id: student.id,
    name: student.name,
    class: student.class,
    section: student.section,
  }));
};

const buildSuperAdminContext = async () => {
  const [
    schoolCount,
    schools,
    principalCount,
    teacherCount,
    parentCount,
    studentCount,
    markCount,
    attendanceCount,
  ] = await Promise.all([
    School.count(),
    School.findAll({
      attributes: [
        'id',
        'name',
        'plan',
        'payment_status',
        'is_active',
        'subscription_status',
        'plan_expires_at',
      ],
      order: [['name', 'ASC']],
      limit: 500,
    }),
    User.count({ where: { role: 'principal' } }),
    User.count({ where: { role: 'teacher' } }),
    User.count({ where: { role: 'parent' } }),
    Student.count(),
    Mark.count(),
    Attendance.count(),
  ]);

  const schoolSummaries = schools.map((school) => ({
    name: school.name,
    plan: school.plan,
    payment_status: school.payment_status,
    is_active: school.is_active,
    subscription_status: school.subscription_status,
    plan_expires_at: school.plan_expires_at,
  }));

  return {
    roleScope: 'platform',
    totals: {
      schools: schoolCount,
      principals: principalCount,
      teachers: teacherCount,
      parents: parentCount,
      students: studentCount,
      legacy_marks: markCount,
      attendance_records: attendanceCount,
    },
    schools: schoolSummaries,
  };
};

const buildPrincipalContext = async (user, context) => {
  const school = await School.findByPk(user.school_id, {
    attributes: ['id', 'name', 'plan', 'is_active', 'payment_status', 'subscription_status', 'plan_expires_at'],
  });
  if (!school) {
    throw new AIContextError('School context is unavailable', 'AI_SCHOOL_NOT_FOUND', 403);
  }

  if (context.scope === 'student') {
    const studentId = validateIntegerId(context.student_id);
    if (!studentId) {
      throw new AIContextError('Invalid student scope', 'AI_INVALID_STUDENT_SCOPE', 400);
    }

    const student = await Student.findOne({
      where: { id: studentId, school_id: user.school_id },
    });
    if (!student) {
      throw new AIContextError('Student is outside this school scope', 'AI_STUDENT_NOT_PERMITTED', 403);
    }

    const [legacyMarks, examMarks, attendance] = await Promise.all([
      Mark.findAll({
        where: { student_id: student.id, school_id: user.school_id },
        order: [['createdAt', 'DESC']],
        limit: 100,
      }),
      ExamMark.findAll({
        where: { student_id: student.id, school_id: user.school_id },
        order: [['createdAt', 'DESC']],
        limit: 100,
      }),
      getStudentAttendanceSummary(student, user.school_id),
    ]);

    const examIds = [...new Set(examMarks.map((item) => item.exam_id).filter(Boolean))];
    const exams = examIds.length
      ? await Exam.findAll({
          where: { id: examIds, school_id: user.school_id },
          attributes: ['id', 'exam_name', 'subject', 'total_max_marks'],
        })
      : [];
    const examMap = new Map(exams.map((exam) => [exam.id, exam]));

    return {
      roleScope: 'student',
      school: { name: school.name },
      student: {
        id: student.id,
        name: student.name,
        class: student.class,
        section: student.section,
        roll_no: student.roll_no,
      },
      attendance,
      legacy_marks: legacyMarks.map((mark) => ({
        subject: mark.subject,
        exam_type: mark.exam_type,
        obtained: Number(mark.marks),
        maximum: Number(mark.max_marks) || 100,
        percentage: normalizeLegacyPercentage(mark),
      })),
      exam_marks: examMarks.map((mark) => {
        const exam = examMap.get(mark.exam_id);
        return {
          exam_name: exam?.exam_name || 'Exam',
          subject: exam?.subject || '',
          obtained: Number(mark.total),
          maximum: Number(exam?.total_max_marks) || 100,
          percentage: Number(mark.percentage),
          grade: mark.grade,
        };
      }),
    };
  }

  if (context.scope === 'class') {
    if (!context.class) {
      throw new AIContextError('Invalid class scope', 'AI_INVALID_CLASS_SCOPE', 400);
    }

    const studentWhere = {
      school_id: user.school_id,
      class: context.class,
    };
    if (context.section) studentWhere.section = context.section;

    const students = await Student.findAll({
      where: studentWhere,
      attributes: ['id'],
      limit: 500,
    });
    const studentIds = students.map((student) => student.id);

    const [attendance, legacyMarks, examMarks] = await Promise.all([
      studentIds.length
        ? Attendance.findAll({ where: { student_id: studentIds, school_id: user.school_id }, attributes: ['status'], limit: 5000 })
        : [],
      studentIds.length
        ? Mark.findAll({ where: { student_id: studentIds, school_id: user.school_id }, attributes: ['marks', 'max_marks'], limit: 5000 })
        : [],
      studentIds.length
        ? ExamMark.findAll({ where: { student_id: studentIds, school_id: user.school_id }, attributes: ['percentage'], limit: 5000 })
        : [],
    ]);

    const percentages = [
      ...legacyMarks.map(normalizeLegacyPercentage).filter((value) => value !== null),
      ...examMarks.map((mark) => Number(mark.percentage)).filter(Number.isFinite),
    ];
    const average = percentages.length
      ? Math.round(percentages.reduce((sum, value) => sum + value, 0) / percentages.length)
      : null;

    return {
      roleScope: 'class',
      school: { name: school.name },
      class: context.class,
      section: context.section || null,
      students: studentIds.length,
      attendance: {
        present: attendance.filter((item) => item.status === 'present').length,
        absent: attendance.filter((item) => item.status === 'absent').length,
        late: attendance.filter((item) => item.status === 'late').length,
        records_considered: attendance.length,
      },
      average_percentage: average,
      records_considered: percentages.length,
    };
  }

  const [studentCount, teacherCount, parentCount, attendance, legacyMarks, examMarks] = await Promise.all([
    Student.count({ where: { school_id: user.school_id } }),
    User.count({ where: { school_id: user.school_id, role: 'teacher' } }),
    User.count({ where: { school_id: user.school_id, role: 'parent' } }),
    Attendance.findAll({ where: { school_id: user.school_id }, attributes: ['status'], limit: 5000 }),
    Mark.findAll({ where: { school_id: user.school_id }, attributes: ['marks', 'max_marks'], limit: 5000 }),
    ExamMark.findAll({ where: { school_id: user.school_id }, attributes: ['percentage'], limit: 5000 }),
  ]);

  const percentages = [
    ...legacyMarks.map(normalizeLegacyPercentage).filter((value) => value !== null),
    ...examMarks.map((mark) => Number(mark.percentage)).filter(Number.isFinite),
  ];

  return {
    roleScope: 'school',
    school: { name: school.name, plan: school.plan },
    totals: { students: studentCount, teachers: teacherCount, parents: parentCount },
    attendance: {
      present: attendance.filter((item) => item.status === 'present').length,
      absent: attendance.filter((item) => item.status === 'absent').length,
      late: attendance.filter((item) => item.status === 'late').length,
      records_considered: attendance.length,
    },
    average_percentage: percentages.length
      ? Math.round(percentages.reduce((sum, value) => sum + value, 0) / percentages.length)
      : null,
  };
};

const buildTeacherContext = async (user, context) => {
  const teacher = await User.findOne({
    where: { id: user.id, school_id: user.school_id, role: 'teacher' },
  });
  if (!teacher) {
    throw new AIContextError('Teacher context is unavailable', 'AI_TEACHER_NOT_FOUND', 403);
  }

  const assignments = getTeacherAssignments(teacher);
  if (!assignments.length) {
    throw new AIContextError(
      'No verified teacher assignment could be resolved',
      'AI_ASSIGNMENT_UNAVAILABLE',
      403
    );
  }

  const assignmentWhere = buildAssignmentWhere(assignments, user.school_id);
  const candidateStudents = await Student.findAll({
    where: assignmentWhere,
    attributes: ['id', 'name', 'class', 'section', 'roll_no'],
    limit: 500,
  });
  const assignedStudents = candidateStudents.filter((student) =>
    getTeacherStudentPermission(student, assignments)
  );

  if (context.scope === 'student') {
    const studentId = validateIntegerId(context.student_id);
    if (!studentId) {
      throw new AIContextError('Invalid student scope', 'AI_INVALID_STUDENT_SCOPE', 400);
    }
    const student = assignedStudents.find((item) => item.id === studentId);
    if (!student) {
      throw new AIContextError('Student is outside assigned scope', 'AI_STUDENT_NOT_PERMITTED', 403);
    }

    const [academicRecords, attendance] = await Promise.all([
      getTeacherAcademicRecords([student], assignments, user.school_id, 100),
      getStudentAttendanceSummary(student, user.school_id),
    ]);

    return {
      roleScope: 'student',
      student: {
        id: student.id,
        name: student.name,
        class: student.class,
        section: student.section,
        roll_no: student.roll_no,
      },
      attendance,
      legacy_marks: academicRecords.legacyMarks.map(({ mark }) => ({
        subject: mark.subject,
        exam_type: mark.exam_type,
        obtained: Number(mark.marks),
        maximum: Number(mark.max_marks) || 100,
        percentage: normalizeLegacyPercentage(mark),
      })),
      exam_marks: academicRecords.examMarks.map(({ mark, exam }) => ({
        exam_name: exam.exam_name,
        subject: exam.subject,
        obtained: Number(mark.total),
        maximum: Number(exam.total_max_marks) || 100,
        percentage: Number(mark.percentage),
        grade: mark.grade,
      })),
    };
  }

  let scopedStudents = assignedStudents;
  if (context.scope === 'class') {
    if (!context.class) {
      throw new AIContextError('Invalid class scope', 'AI_INVALID_CLASS_SCOPE', 400);
    }
    const permittedClass = assignments.some((assignment) =>
      assignment.class === context.class &&
      (!assignment.section || !context.section || assignment.section === context.section)
    );
    if (!permittedClass) {
      throw new AIContextError('Class is outside assigned scope', 'AI_CLASS_NOT_PERMITTED', 403);
    }
    scopedStudents = assignedStudents.filter((student) =>
      student.class === context.class &&
      (!context.section || student.section === context.section)
    );
  }

  const studentIds = scopedStudents.map((student) => student.id);
  const [attendance, academicRecords] = await Promise.all([
    studentIds.length
      ? Attendance.findAll({ where: { student_id: studentIds, school_id: user.school_id }, attributes: ['status'], limit: 5000 })
      : [],
    getTeacherAcademicRecords(scopedStudents, assignments, user.school_id, 5000),
  ]);
  const percentages = [
    ...academicRecords.legacyMarks
      .map(({ mark }) => normalizeLegacyPercentage(mark))
      .filter((value) => value !== null),
    ...academicRecords.examMarks
      .map(({ mark }) => Number(mark.percentage))
      .filter(Number.isFinite),
  ];

  return {
    roleScope: context.scope,
    assigned_classes: assignments.map((assignment) => ({
      class: assignment.class,
      section: assignment.section,
      subject: assignment.subject,
      is_class_teacher: assignment.isClassTeacher,
    })),
    class: context.scope === 'class' ? context.class : null,
    section: context.scope === 'class' ? (context.section || null) : null,
    students: studentIds.length,
    attendance: {
      present: attendance.filter((item) => item.status === 'present').length,
      absent: attendance.filter((item) => item.status === 'absent').length,
      late: attendance.filter((item) => item.status === 'late').length,
      records_considered: attendance.length,
    },
    average_percentage: percentages.length
      ? Math.round(percentages.reduce((sum, value) => sum + value, 0) / percentages.length)
      : null,
  };
};

const buildParentContext = async (user, context) => {
  const children = await Student.findAll({
    where: { parent_id: user.id, school_id: user.school_id },
    attributes: ['id', 'name', 'class', 'section', 'roll_no'],
  });
  if (!children.length) {
    return { roleScope: context.scope, children: [], information: 'No linked children were found.' };
  }

  if (context.scope === 'student') {
    const studentId = validateIntegerId(context.student_id);
    if (!studentId) {
      throw new AIContextError('Invalid student scope', 'AI_INVALID_STUDENT_SCOPE', 400);
    }
    const child = children.find((item) => item.id === studentId);
    if (!child) {
      throw new AIContextError('Student is outside linked children scope', 'AI_STUDENT_NOT_PERMITTED', 403);
    }

    const [legacyMarks, examMarks, attendance] = await Promise.all([
      Mark.findAll({
        where: { student_id: child.id, school_id: user.school_id },
        order: [['createdAt', 'DESC']],
        limit: 100,
      }),
      ExamMark.findAll({
        where: { student_id: child.id, school_id: user.school_id },
        order: [['createdAt', 'DESC']],
        limit: 100,
      }),
      getStudentAttendanceSummary(child, user.school_id),
    ]);

    const examIds = [...new Set(examMarks.map((item) => item.exam_id).filter(Boolean))];
    const exams = examIds.length
      ? await Exam.findAll({
          where: { id: examIds, school_id: user.school_id },
          attributes: ['id', 'exam_name', 'subject', 'total_max_marks'],
        })
      : [];
    const examMap = new Map(exams.map((exam) => [exam.id, exam]));

    return {
      roleScope: 'student',
      child: {
        id: child.id,
        name: child.name,
        class: child.class,
        section: child.section,
      },
      attendance,
      legacy_marks: legacyMarks.map((mark) => ({
        subject: mark.subject,
        exam_type: mark.exam_type,
        obtained: Number(mark.marks),
        maximum: Number(mark.max_marks) || 100,
        percentage: normalizeLegacyPercentage(mark),
      })),
      exam_marks: examMarks.map((mark) => {
        const exam = examMap.get(mark.exam_id);
        return {
          exam_name: exam?.exam_name || 'Exam',
          subject: exam?.subject || '',
          obtained: Number(mark.total),
          maximum: Number(exam?.total_max_marks) || 100,
          percentage: Number(mark.percentage),
          grade: mark.grade,
        };
      }),
    };
  }

  let scopedChildren = children;
  if (context.scope === 'class') {
    if (!context.class) {
      throw new AIContextError('Invalid class scope', 'AI_INVALID_CLASS_SCOPE', 400);
    }
    scopedChildren = children.filter((child) =>
      child.class === context.class &&
      (!context.section || child.section === context.section)
    );
  }

  return {
    roleScope: context.scope,
    children: scopedChildren.map((child) => ({
      id: child.id,
      name: child.name,
      class: child.class,
      section: child.section,
    })),
  };
};

const buildRoleContext = async (user, context) => {
  if (!user) {
    throw new AIContextError('Authentication context is unavailable', 'AI_AUTH_CONTEXT_MISSING', 401);
  }

  switch (user.role) {
    case 'super_user':
      return buildSuperAdminContext();
    case 'principal':
      return buildPrincipalContext(user, context);
    case 'teacher':
      return buildTeacherContext(user, context);
    case 'parent':
      return buildParentContext(user, context);
    default:
      throw new AIContextError('Role is not supported', 'AI_ROLE_NOT_SUPPORTED', 403);
  }
};

module.exports = {
  AIContextError,
  buildRoleContext,
  buildRoleStudentOptions,
  getStudentAttendanceSummary,
  parseTeacherData,
  getTeacherAssignments,
  getTeacherStudentPermission,
  filterTeacherAcademicRecords,
};
