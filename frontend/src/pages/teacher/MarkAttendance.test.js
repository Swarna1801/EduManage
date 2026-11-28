import React, { act } from "react";
import { createRoot } from "react-dom/client";
import API from "../../utils/api";
import MarkAttendance from "./MarkAttendance";

global.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../utils/api", () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
  },
}));

jest.mock("../../context/AuthContext", () => ({
  useAuth: () => ({ user: { role: "teacher", plan: "basic" } }),
}));

const today = new Date().toISOString().split("T")[0];
const previousDate = new Date(Date.parse(`${today}T00:00:00`) - 86400000).toISOString().split("T")[0];
const students = [
  { id: 101, name: "Synthetic Student One", roll_no: 1 },
  { id: 102, name: "Synthetic Student Two", roll_no: 2 },
];

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const isDailyHistoryRequest = (path) => /^\/teacher\/attendance\/\d+$/.test(path);

const monthlyResponse = ({ student_id, month, year }) => {
  const isZeroWorkingDays = String(year) === "2024";
  const monthPrefix = `${String(year)}-${String(month).padStart(2, "0")}`;
  return {
    data: {
      student_id: Number(student_id),
      month: Number(month),
      year: Number(year),
      records: isZeroWorkingDays ? [] : [
        { date: `${monthPrefix}-01`, status: "present", attendance_state: "recorded" },
        { date: `${monthPrefix}-02`, status: null, attendance_state: "not_marked" },
        { date: `${monthPrefix}-03`, status: null, attendance_state: "no_attendance_data" },
      ],
      summary: isZeroWorkingDays
        ? { present: 0, absent: 0, late: 0, working_days: 0, pct: 0 }
        : { present: 1, absent: 0, late: 0, working_days: 2, pct: 50 },
    },
  };
};

const changeValue = async (element, value) => {
  await act(async () => {
    const valueSetter = Object.getOwnPropertyDescriptor(element.constructor.prototype, "value").set;
    valueSetter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
  });
};

const click = async (element) => {
  await act(async () => {
    element.click();
    await flush();
  });
};

describe("MarkAttendance", () => {
  let container;
  let root;
  let recordsByStudent;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    recordsByStudent = {};

    API.get.mockImplementation((path, config = {}) => {
      if (path === "/teacher/class-students") return Promise.resolve({ data: students });
      if (path === "/teacher/dashboard") {
        return Promise.resolve({ data: { class_teacher_of: "10-A" } });
      }
      if (path === "/teacher/attendance/monthly") {
        return Promise.resolve(monthlyResponse(config.params));
      }
      const studentId = Number(path.split("/").pop());
      return Promise.resolve({ data: { records: recordsByStudent[studentId] || [] } });
    });
    API.post.mockImplementation(async (path, payload) => {
      payload.records.forEach((record) => {
        recordsByStudent[record.student_id] = [
          ...(recordsByStudent[record.student_id] || []),
          { ...record, id: record.student_id + 1000, school_id: 7, date: payload.date },
        ];
      });
      return { data: { date: payload.date, records: payload.records } };
    });
    API.patch.mockImplementation(async (path, payload) => {
      const studentId = Number(path.split("/").pop());
      const record = recordsByStudent[studentId].find((item) => item.date === payload.date);
      Object.assign(record, payload);
      return { data: { record: { ...record } } };
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    jest.clearAllMocks();
  });

  const renderPage = async () => {
    await act(async () => {
      root.render(<MarkAttendance />);
      await flush();
    });
  };

  it("posts only unrecorded students and disables controls after saving", async () => {
    recordsByStudent[101] = [{
      id: 44,
      student_id: 101,
      school_id: 7,
      date: today,
      status: "present",
    }];
    await renderPage();

    expect(container.querySelector('button[aria-label="present for Synthetic Student One"]').disabled).toBe(true);
    expect(container.querySelector('button[aria-label="Edit attendance for Synthetic Student One"]')).not.toBeNull();

    await click(container.querySelector('button[aria-label="absent for Synthetic Student Two"]'));
    await click(Array.from(container.querySelectorAll("button")).find((button) => button.textContent.includes("Done - Mark Attendance")));

    expect(API.post).toHaveBeenCalledWith("/teacher/attendance", {
      date: today,
      records: [{ student_id: 102, status: "absent" }],
    });
    expect(container.querySelector('button[aria-label="absent for Synthetic Student Two"]').disabled).toBe(true);
    expect(container.textContent).toContain("Saved: absent");
  });

  it("keeps controls and POST disabled until initial date history has loaded", async () => {
    const defaultGet = API.get.getMockImplementation();
    const pendingHistory = [];
    API.get.mockImplementation((path, config = {}) => {
      if (isDailyHistoryRequest(path)) {
        return new Promise((resolve) => pendingHistory.push({ path, resolve }));
      }
      return defaultGet(path, config);
    });

    await renderPage();
    expect(pendingHistory).toHaveLength(students.length);
    expect(container.querySelector('button[aria-label="present for Synthetic Student One"]').disabled).toBe(true);

    const submitButton = Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent.includes("Done - Mark Attendance"));
    expect(submitButton.disabled).toBe(true);
    await click(submitButton);
    expect(API.post).not.toHaveBeenCalled();

    await act(async () => {
      pendingHistory.forEach(({ resolve }) => resolve({ data: { records: [] } }));
      await flush();
    });
    expect(container.querySelector('button[aria-label="present for Synthetic Student One"]').disabled).toBe(false);
    expect(submitButton.disabled).toBe(false);
  });

  it("immediately clears the previous date and disables controls during a date switch", async () => {
    recordsByStudent[101] = [{
      id: 44,
      student_id: 101,
      school_id: 7,
      date: today,
      status: "absent",
    }];
    const defaultGet = API.get.getMockImplementation();
    let delayHistory = false;
    const pendingHistory = [];
    API.get.mockImplementation((path, config = {}) => {
      if (delayHistory && isDailyHistoryRequest(path)) {
        return new Promise((resolve) => pendingHistory.push({ path, resolve }));
      }
      return defaultGet(path, config);
    });
    await renderPage();
    expect(container.textContent).toContain("Saved: absent");

    delayHistory = true;
    await changeValue(container.querySelector('input[aria-label="Attendance date"]'), previousDate);
    expect(container.textContent).not.toContain("Saved: absent");
    expect(container.querySelector('button[aria-label="present for Synthetic Student One"]').disabled).toBe(true);
    expect(Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent.includes("Done - Mark Attendance")).disabled).toBe(true);

    recordsByStudent[101] = [{
      id: 45,
      student_id: 101,
      school_id: 7,
      date: previousDate,
      status: "late",
    }];
    await act(async () => {
      pendingHistory.forEach(({ path, resolve }) => {
        const studentId = Number(path.split("/").pop());
        resolve({ data: { records: recordsByStudent[studentId] || [] } });
      });
      await flush();
    });
    expect(container.textContent).toContain("Saved: late");
  });

  it("ignores delayed history responses from an older selected date", async () => {
    const pendingHistory = [];
    API.get.mockImplementation((path, config = {}) => {
      if (isDailyHistoryRequest(path)) {
        return new Promise((resolve) => pendingHistory.push({ path, resolve }));
      }
      if (path === "/teacher/class-students") return Promise.resolve({ data: students });
      if (path === "/teacher/dashboard") return Promise.resolve({ data: { class_teacher_of: "10-A" } });
      if (path === "/teacher/attendance/monthly") return Promise.resolve(monthlyResponse(config.params));
      return Promise.resolve({ data: { records: [] } });
    });

    await renderPage();
    const oldRequests = pendingHistory.slice();
    await changeValue(container.querySelector('input[aria-label="Attendance date"]'), previousDate);
    const newRequests = pendingHistory.slice(oldRequests.length);
    expect(oldRequests).toHaveLength(students.length);
    expect(newRequests).toHaveLength(students.length);

    await act(async () => {
      newRequests.forEach(({ path, resolve }) => {
        const studentId = Number(path.split("/").pop());
        resolve({
          data: {
            records: studentId === 101
              ? [{ id: 45, student_id: 101, school_id: 7, date: previousDate, status: "late" }]
              : [],
          },
        });
      });
      await flush();
    });
    expect(container.textContent).toContain("Saved: late");

    await act(async () => {
      oldRequests.forEach(({ path, resolve }) => {
        const studentId = Number(path.split("/").pop());
        resolve({
          data: {
            records: studentId === 101
              ? [{ id: 44, student_id: 101, school_id: 7, date: today, status: "absent" }]
              : [],
          },
        });
      });
      await flush();
    });
    expect(container.textContent).toContain("Saved: late");
    expect(container.textContent).not.toContain("Saved: absent");
    expect(container.querySelector('input[aria-label="Attendance date"]').value).toBe(previousDate);
  });

  it("disables correction actions while the selected date history is refreshing", async () => {
    recordsByStudent[101] = [{
      id: 44,
      student_id: 101,
      school_id: 7,
      date: today,
      status: "present",
    }];
    const defaultGet = API.get.getMockImplementation();
    let delayHistory = false;
    const pendingHistory = [];
    API.get.mockImplementation((path, config = {}) => {
      if (delayHistory && isDailyHistoryRequest(path)) {
        return new Promise((resolve) => pendingHistory.push({ path, resolve }));
      }
      return defaultGet(path, config);
    });
    API.post.mockRejectedValueOnce({ response: { status: 409 } });
    await renderPage();

    await click(container.querySelector('button[aria-label="Edit attendance for Synthetic Student One"]'));
    await click(container.querySelector('button[aria-label="late for Synthetic Student One"]'));
    expect(container.querySelector('button[aria-label="Save attendance correction for Synthetic Student One"]').disabled).toBe(false);

    delayHistory = true;
    const submitButton = Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent.includes("Done - Mark Attendance"));
    await click(submitButton);

    const saveCorrection = container.querySelector('button[aria-label="Save attendance correction for Synthetic Student One"]');
    expect(pendingHistory).toHaveLength(students.length);
    expect(saveCorrection.disabled).toBe(true);
    expect(Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent === "Cancel").disabled).toBe(true);
    expect(API.patch).not.toHaveBeenCalled();

    await act(async () => {
      pendingHistory.forEach(({ path, resolve }) => {
        const studentId = Number(path.split("/").pop());
        resolve({ data: { records: recordsByStudent[studentId] || [] } });
      });
      await flush();
    });
    expect(container.querySelector('button[aria-label="Edit attendance for Synthetic Student One"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="present for Synthetic Student One"]').disabled).toBe(true);
  });

  it("keeps controls disabled after history failure and enables them after retry succeeds", async () => {
    const defaultGet = API.get.getMockImplementation();
    let historyFails = true;
    API.get.mockImplementation((path, config = {}) => {
      if (historyFails && isDailyHistoryRequest(path)) {
        return Promise.reject(new Error("synthetic history error"));
      }
      return defaultGet(path, config);
    });

    await renderPage();
    expect(container.textContent).toContain("Unable to load attendance for this date.");
    expect(container.querySelector('button[aria-label="present for Synthetic Student One"]').disabled).toBe(true);
    expect(Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent.includes("Done - Mark Attendance")).disabled).toBe(true);

    historyFails = false;
    await click(container.querySelector(".alert-error button"));
    expect(container.querySelector('button[aria-label="present for Synthetic Student One"]').disabled).toBe(false);
    expect(container.textContent).not.toContain("Unable to load attendance for this date.");
  });

  it("edits an existing record with PATCH and retains its record ID", async () => {
    recordsByStudent[101] = [{
      id: 44,
      student_id: 101,
      school_id: 7,
      date: today,
      status: "present",
    }];
    await renderPage();

    await click(container.querySelector('button[aria-label="Edit attendance for Synthetic Student One"]'));
    await click(container.querySelector('button[aria-label="late for Synthetic Student One"]'));
    await click(container.querySelector('button[aria-label="Save attendance correction for Synthetic Student One"]'));

    expect(API.patch).toHaveBeenCalledWith("/teacher/attendance/101", {
      date: today,
      status: "late",
    });
    expect(recordsByStudent[101][0].id).toBe(44);
    expect(recordsByStudent[101][0].status).toBe("late");
    expect(container.querySelector('button[aria-label="late for Synthetic Student One"]').disabled).toBe(true);
    expect(container.textContent).toContain("Saved: late");
  });

  it("handles POST conflicts without treating a failed request as saved", async () => {
    API.post.mockRejectedValueOnce({ response: { status: 409 } });
    await renderPage();

    await click(container.querySelector('button[aria-label="absent for Synthetic Student One"]'));
    await click(Array.from(container.querySelectorAll("button")).find((button) => button.textContent.includes("Done - Mark Attendance")));

    expect(container.textContent).toContain("Attendance already exists for one or more students on this date.");
    expect(container.querySelector('button[aria-label="absent for Synthetic Student One"]').disabled).toBe(false);
    expect(container.textContent).not.toContain("Saved: absent");
  });

  it("uses monthly selection parameters and displays the three backend attendance states", async () => {
    await renderPage();

    await changeValue(container.querySelector("#monthly-attendance-student"), "102");
    await changeValue(container.querySelector("#monthly-attendance-month"), "5");
    await changeValue(container.querySelector("#monthly-attendance-year"), "2025");

    expect(API.get).toHaveBeenLastCalledWith("/teacher/attendance/monthly", {
      params: { student_id: "102", month: "5", year: "2025" },
    });
    expect(container.textContent).toContain("present · Recorded");
    expect(container.textContent).toContain("Not marked");
    expect(container.textContent).toContain("No attendance data");
    expect(container.textContent).toContain("Recorded class working days");
    expect(container.textContent).toContain("50%");
    expect(container.textContent).toContain("Absent0");
  });

  it("displays the backend zero-percent result when there are no recorded working days", async () => {
    await renderPage();
    await changeValue(container.querySelector("#monthly-attendance-year"), "2024");

    expect(container.textContent).toContain("Recorded class working days0");
    expect(container.textContent).toContain("0%");
  });
});
