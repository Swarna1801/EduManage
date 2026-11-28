import React, { useEffect, useMemo, useRef, useState } from "react";
import API from "../../utils/api";
import PremiumPageHero from "../../components/layout/PremiumPageHero";
import { CalendarCheck2, CalendarDays, History, School } from "lucide-react";

export default function MarkAttendance() {
  const [students, setStudents] = useState([]);
  const [attendance, setAttendance] = useState({});
  const [savedAttendance, setSavedAttendance] = useState({});
  const [editingAttendance, setEditingAttendance] = useState({});
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");
  const [msgType, setMsgType] = useState("error");
  const [classInfo, setClassInfo] = useState(null);
  const [fetching, setFetching] = useState(true);
  const [studentError, setStudentError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyLoadedDate, setHistoryLoadedDate] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const historyRequestId = useRef(0);
  const submissionInFlight = useRef(false);
  const [pastRecords, setPastRecords] = useState([]);
  const [view, setView] = useState("mark");
  const [selectedHistoryDate, setSelectedHistoryDate] = useState("");
  const [historyStatusFilter, setHistoryStatusFilter] = useState("all");
  const [monthlyStudentId, setMonthlyStudentId] = useState("");
  const [monthlyMonth, setMonthlyMonth] = useState(String(new Date().getMonth() + 1));
  const [monthlyYear, setMonthlyYear] = useState(String(new Date().getFullYear()));
  const [monthlyAttendance, setMonthlyAttendance] = useState(null);
  const [monthlyLoading, setMonthlyLoading] = useState(false);
  const [monthlyError, setMonthlyError] = useState("");
  const [monthlyRefresh, setMonthlyRefresh] = useState(0);
  const historyReady = historyLoadedDate === date && !historyLoading && !historyError;

  useEffect(() => {
    API.get("/teacher/class-students")
      .then((response) => {
        setStudents(response.data);
        const initial = {};
        response.data.forEach((student) => { initial[student.id] = "present"; });
        setAttendance(initial);
        setFetching(false);
      })
      .catch(() => {
        setStudentError("Unable to load your class students. Please try again.");
        setFetching(false);
      });

    API.get("/teacher/dashboard")
      .then((response) => { if (response.data.class_teacher_of) setClassInfo(`Class ${response.data.class_teacher_of.replace("-", " Section ")}`); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!students.length) {
      setSavedAttendance({});
      setHistoryLoadedDate("");
      setHistoryLoading(false);
      return undefined;
    }

    let active = true;
    const requestId = ++historyRequestId.current;
    const requestedDate = date;
    setHistoryLoading(true);
    setHistoryLoadedDate("");
    setHistoryError("");

    const loadAttendanceRecords = async () => {
      try {
        const recordsByStudent = await Promise.all(students.map(async (student) => {
          const response = await API.get(`/teacher/attendance/${student.id}`);
          return response.data.records.map((record) => ({
            ...record,
            student_name: student.name,
            roll_no: student.roll_no || null,
          }));
        }));
        if (!active || requestId !== historyRequestId.current) return;

        const records = recordsByStudent.flat();
        const byDate = {};
        records.forEach((record) => {
          if (!byDate[record.date]) byDate[record.date] = [];
          byDate[record.date].push(record);
        });
        setPastRecords(Object.entries(byDate).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 7));

        const selectedDateRecords = records.filter((record) => record.date === date);
        const selectedDateAttendance = Object.fromEntries(
          selectedDateRecords.map((record) => [record.student_id, record])
        );
        setSavedAttendance(selectedDateAttendance);
        setAttendance(Object.fromEntries(students.map((student) => [
          student.id,
          selectedDateAttendance[student.id]?.status || "present",
        ])));
        setEditingAttendance({});
        setHistoryLoadedDate(requestedDate);
      } catch {
        if (!active || requestId !== historyRequestId.current) return;
        setPastRecords([]);
        setSavedAttendance({});
        setEditingAttendance({});
        setHistoryError("Unable to load attendance for this date. Retry before saving.");
      } finally {
        if (active && requestId === historyRequestId.current) setHistoryLoading(false);
      }
    };

    loadAttendanceRecords();
    return () => {
      active = false;
      if (requestId === historyRequestId.current) historyRequestId.current += 1;
    };
  }, [students, date, historyRefresh]);

  const setStatus = (id, status) => setAttendance((current) => ({ ...current, [id]: status }));

  const refreshHistory = () => {
    historyRequestId.current += 1;
    setHistoryLoadedDate("");
    setHistoryLoading(true);
    setHistoryError("");
    setHistoryRefresh((current) => current + 1);
  };

  const handleDateChange = (nextDate) => {
    if (loading) return;
    historyRequestId.current += 1;
    setHistoryLoadedDate("");
    setHistoryLoading(true);
    setHistoryError("");
    setSavedAttendance({});
    setAttendance(Object.fromEntries(students.map((student) => [student.id, "present"])));
    setEditingAttendance({});
    setDate(nextDate);
    setMsg("");
  };

  const handleSubmit = async () => {
    if (loading || submissionInFlight.current || !historyReady) return;
    const unrecordedStudents = students.filter((student) => !savedAttendance[student.id]);
    if (!unrecordedStudents.length) {
      setMsg("Attendance is already recorded for all students on this date.");
      setMsgType("error");
      return;
    }

    submissionInFlight.current = true;
    setLoading(true);
    setMsg("");
    const records = unrecordedStudents.map((student) => ({
      student_id: student.id,
      status: attendance[student.id] || "present",
    }));
    try {
      const response = await API.post("/teacher/attendance", { records, date });
      if (!Array.isArray(response.data.records)) throw new Error("Invalid attendance response");
      const savedRecords = response.data.records;
      setSavedAttendance((current) => ({
        ...current,
        ...Object.fromEntries(savedRecords.map((record) => [record.student_id, record])),
      }));
      setAttendance((current) => ({
        ...current,
        ...Object.fromEntries(savedRecords.map((record) => [record.student_id, record.status])),
      }));
      setEditingAttendance({});
      setMsg("Attendance marked successfully and principal has been notified.");
      setMsgType("success");
      refreshHistory();
    } catch (error) {
      setMsg(error.response?.status === 409
        ? "Attendance already exists for one or more students on this date. The selected date is being refreshed."
        : "Failed to save attendance. Please try again.");
      setMsgType("error");
      if (error.response?.status === 409) {
        refreshHistory();
      }
    } finally {
      submissionInFlight.current = false;
      setLoading(false);
    }
  };

  const handleSaveCorrection = async (student) => {
    if (loading || !historyReady) return;
    setLoading(true);
    setMsg("");
    const status = attendance[student.id];
    try {
      const response = await API.patch(`/teacher/attendance/${student.id}`, { date, status });
      const updatedRecord = response.data.record;
      if (!updatedRecord) throw new Error("Invalid attendance update response");
      setSavedAttendance((current) => ({ ...current, [student.id]: updatedRecord }));
      setAttendance((current) => ({ ...current, [student.id]: updatedRecord.status }));
      setEditingAttendance((current) => ({ ...current, [student.id]: false }));
      setMsg("Attendance correction saved.");
      setMsgType("success");
      refreshHistory();
    } catch (error) {
      const statusCode = error.response?.status;
      setMsg(statusCode === 404
        ? "This attendance record was not found. Refresh the selected date and try again."
        : statusCode === 403
          ? "You are not authorized to edit this attendance record."
          : statusCode === 409
            ? "This attendance correction conflicts with an existing record."
            : "Unable to update attendance. Please try again.");
      setMsgType("error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!students.some((student) => String(student.id) === monthlyStudentId)) {
      setMonthlyStudentId(students.length ? String(students[0].id) : "");
    }
  }, [students, monthlyStudentId]);

  useEffect(() => {
    if (!monthlyStudentId) {
      setMonthlyAttendance(null);
      return undefined;
    }

    let active = true;
    setMonthlyLoading(true);
    setMonthlyError("");
    setMonthlyAttendance(null);

    API.get("/teacher/attendance/monthly", {
      params: {
        student_id: monthlyStudentId,
        month: monthlyMonth,
        year: monthlyYear,
      },
    })
      .then((response) => {
        if (active) setMonthlyAttendance(response.data);
      })
      .catch((error) => {
        if (!active) return;
        const statusCode = error.response?.status;
        setMonthlyError(statusCode === 403
          ? "You are not authorized to view this student's attendance."
          : "Unable to load monthly attendance. Please retry.");
      })
      .finally(() => {
        if (active) setMonthlyLoading(false);
      });

    return () => { active = false; };
  }, [monthlyStudentId, monthlyMonth, monthlyYear, monthlyRefresh]);

  const counts = { present: 0, absent: 0, late: 0 };
  Object.values(attendance).forEach((status) => {
    if (counts[status] !== undefined) counts[status] += 1;
  });

  const statusColor = { present: "#EAF3DE", absent: "#FCEBEB", late: "#FAEEDA" };
  const statusText = { present: "#27500A", absent: "#791F1F", late: "#633806" };
  const historyDates = useMemo(() => pastRecords.map(([recordDate]) => recordDate), [pastRecords]);

  useEffect(() => {
    if (!historyDates.length) {
      setSelectedHistoryDate("");
      return;
    }

    const nextDate = selectedHistoryDate && historyDates.includes(selectedHistoryDate)
      ? selectedHistoryDate
      : historyDates[0];

    if (nextDate !== selectedHistoryDate) {
      setSelectedHistoryDate(nextDate);
    }
  }, [historyDates, selectedHistoryDate]);

  const filteredPastRecords = useMemo(() => {
    if (!selectedHistoryDate) return pastRecords;
    return pastRecords.filter(([recordDate]) => recordDate === selectedHistoryDate);
  }, [pastRecords, selectedHistoryDate]);

  const filteredPastRecordsByStatus = useMemo(() => {
    return filteredPastRecords.map(([recordDate, records]) => [
      recordDate,
      historyStatusFilter === "all"
        ? records
        : records.filter((record) => record.status === historyStatusFilter),
    ]);
  }, [filteredPastRecords, historyStatusFilter]);

  const historySummary = useMemo(() => {
    return filteredPastRecords.reduce((summary, [, records]) => {
      records.forEach((record) => {
        summary.total += 1;
        summary[record.status] = (summary[record.status] || 0) + 1;
      });
      return summary;
    }, { total: 0, present: 0, absent: 0, late: 0 });
  }, [filteredPastRecords]);
  const monthlyRecords = monthlyAttendance?.records || [];
  const monthlySummary = monthlyAttendance?.summary;
  const monthlyStateLabels = {
    recorded: "Recorded",
    not_marked: "Not marked",
    no_attendance_data: "No attendance data",
  };
  const monthlyStateStyles = {
    recorded: { background: "#E6F1FB", color: "#0C447C" },
    not_marked: { background: "#FAEEDA", color: "#633806" },
    no_attendance_data: { background: "#F1F3F5", color: "#5E6C84" },
  };
  const monthlyYears = Array.from(
    { length: 7 },
    (_, index) => new Date().getFullYear() - 5 + index
  );

  if (fetching) return <div className="loading">Loading...</div>;

  if (!classInfo && students.length === 0) {
    return (
      <div>
        <PremiumPageHero
          icon={<CalendarCheck2 size={22} />}
          title="Mark Attendance"
          subtitle="Daily attendance command center for your assigned class."
          meta={[{ label: "Class", value: classInfo || "Not Assigned", icon: <School size={16} />, color: "#0F6E56" }]}
        />
        <div className="card" style={{ textAlign: "center", padding: 40 }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>!</div>
          <h3>You are not assigned as a Class Teacher</h3>
          <p style={{ color: "#888", marginTop: 8 }}>Contact the principal to assign you as class teacher.</p>
          {studentError && <p role="alert" style={{ color: "#A32D2D" }}>{studentError}</p>}
        </div>
      </div>
    );
  }

  return (
    <div>
      <PremiumPageHero
        icon={<CalendarCheck2 size={22} />}
        title="Mark Attendance"
        subtitle={`Attendance for ${classInfo || "your class"} with quick switching between daily entry and history.`}
        meta={[
          { label: "Class", value: classInfo || "Assigned Class", icon: <School size={16} />, color: "#0F6E56" },
          { label: "View", value: view === "mark" ? "Mark Today" : "History", icon: <History size={16} />, color: "#185FA5" },
        ]}
      />

      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <button onClick={() => setView("mark")} style={{ padding: "7px 20px", borderRadius: 8, border: "none", cursor: "pointer", fontWeight: 500, fontSize: 13, background: view === "mark" ? "#185FA5" : "#f5f6fa", color: view === "mark" ? "#fff" : "#555" }}>Mark Today</button>
        <button onClick={() => setView("history")} style={{ padding: "7px 20px", borderRadius: 8, border: "none", cursor: "pointer", fontWeight: 500, fontSize: 13, background: view === "history" ? "#185FA5" : "#f5f6fa", color: view === "history" ? "#fff" : "#555" }}>View History</button>
      </div>

      {view === "mark" && (
        <>
          <div className="grid-3" style={{ marginBottom: 16 }}>
            <div className="metric-card"><div className="label">Present</div><div className="value" style={{ color: "#0F6E56" }}>{counts.present}</div></div>
            <div className="metric-card"><div className="label">Absent</div><div className="value" style={{ color: "#A32D2D" }}>{counts.absent}</div></div>
            <div className="metric-card"><div className="label">Late</div><div className="value" style={{ color: "#854F0B" }}>{counts.late}</div></div>
          </div>

          {msg && <div className={`alert ${msgType === "success" ? "alert-success" : "alert-error"}`} role="status" style={{ marginBottom: 12 }}>{msg}</div>}

          <div className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h3 style={{ fontWeight: 600 }}>{classInfo} - {students.length} students</h3>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <label style={{ fontSize: 13, color: "#888" }}>Date:</label>
                <input
                  type="date"
                  aria-label="Attendance date"
                  value={date}
                  onChange={(e) => handleDateChange(e.target.value)}
                  disabled={loading}
                  style={{ padding: "7px 10px", borderRadius: 8, border: "1.5px solid #dde1ea", fontSize: 13 }}
                />
              </div>
            </div>

            {historyLoading && <p role="status" style={{ color: "#66758C" }}>Loading attendance for this date...</p>}
            {historyError && (
              <div className="alert alert-error" role="alert">
                {historyError}{" "}
                <button type="button" className="btn-outline" onClick={refreshHistory}>
                  Retry
                </button>
              </div>
            )}
            {studentError && <div className="alert alert-error" role="alert">{studentError}</div>}
            {students.length === 0 ? <p style={{ color: "#888" }}>No students in your class yet.</p> : students.map((student) => {
              const savedRecord = savedAttendance[student.id];
              const isEditing = Boolean(editingAttendance[student.id]);
              const controlsDisabled = loading || !historyReady || Boolean(savedRecord && !isEditing);
              return (
                <div key={student.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "12px 0", borderBottom: "1px solid #f0f2f7", flexWrap: "wrap" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ width: 36, height: 36, borderRadius: "50%", background: "#E6F1FB", color: "#0C447C", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600 }}>
                      {student.name.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 500 }}>{student.name}</div>
                      <div style={{ fontSize: 12, color: "#888" }}>Roll {student.roll_no || "-"}</div>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    {["present", "absent", "late"].map((status) => (
                      <button
                        key={status}
                        type="button"
                        aria-label={`${status} for ${student.name}`}
                        aria-pressed={attendance[student.id] === status}
                        disabled={controlsDisabled}
                        onClick={() => setStatus(student.id, status)}
                        style={{
                          padding: "6px 14px",
                          borderRadius: 8,
                          border: "none",
                          fontSize: 12,
                          fontWeight: 500,
                          cursor: controlsDisabled ? "not-allowed" : "pointer",
                          opacity: savedRecord && !isEditing ? 0.65 : 1,
                          background: attendance[student.id] === status ? statusColor[status] : "#f5f6fa",
                          color: attendance[student.id] === status ? statusText[status] : "#888",
                          outline: attendance[student.id] === status ? `2px solid ${status === "present" ? "#1D9E75" : status === "absent" ? "#E24B4A" : "#EF9F27"}` : "none",
                        }}
                      >
                        {status.charAt(0).toUpperCase() + status.slice(1)}
                      </button>
                    ))}
                    {savedRecord && !isEditing && (
                      <button
                        type="button"
                        aria-label={`Edit attendance for ${student.name}`}
                        className="btn-outline"
                        disabled={loading || !historyReady}
                        onClick={() => {
                          setAttendance((current) => ({ ...current, [student.id]: savedRecord.status }));
                          setEditingAttendance((current) => ({ ...current, [student.id]: true }));
                        }}
                      >
                        Edit
                      </button>
                    )}
                    {savedRecord && isEditing && (
                      <>
                        <button
                          type="button"
                          aria-label={`Save attendance correction for ${student.name}`}
                          className="btn-primary"
                          disabled={loading || !historyReady || attendance[student.id] === savedRecord.status}
                          onClick={() => handleSaveCorrection(student)}
                        >
                          Save correction
                        </button>
                        <button
                          type="button"
                          className="btn-outline"
                          disabled={loading || !historyReady}
                          onClick={() => {
                            setAttendance((current) => ({ ...current, [student.id]: savedRecord.status }));
                            setEditingAttendance((current) => ({ ...current, [student.id]: false }));
                          }}
                        >
                          Cancel
                        </button>
                      </>
                    )}
                    {savedRecord && !isEditing && (
                      <span className="badge badge-green" style={{ textTransform: "capitalize" }}>
                        Saved: {savedRecord.status}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}

            {students.length > 0 && (
              <button
                className="btn-primary"
                style={{ marginTop: 16, padding: "10px 32px" }}
                onClick={handleSubmit}
                disabled={loading || submissionInFlight.current || !historyReady || students.every((student) => savedAttendance[student.id])}
              >
                {loading ? "Saving..." : "Done - Mark Attendance"}
              </button>
            )}
          </div>
        </>
      )}

      {view === "history" && (
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
            <div>
              <h3 style={{ fontWeight: 700, margin: 0 }}>Past Attendance Records</h3>
              <div style={{ fontSize: 13, color: "#66758C", marginTop: 4 }}>
                Filter attendance history by date and review the class snapshot.
              </div>
            </div>
            <span className="badge badge-blue">{filteredPastRecords.length} day view</span>
          </div>

          <div style={{ marginBottom: 18, border: "1px solid #e7edf7", borderRadius: 20, padding: 16, background: "linear-gradient(180deg, #FCFDFF 0%, #F4F8FF 100%)" }}>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
              <div className="form-group" style={{ margin: 0, minWidth: 220 }}>
                <label style={{ color: "#5E6C84", fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" }}>Calendar Filter</label>
                <div style={{ position: "relative" }}>
                  <input
                    type="date"
                    value={selectedHistoryDate}
                    onChange={(e) => setSelectedHistoryDate(e.target.value)}
                    min={historyDates[historyDates.length - 1] || undefined}
                    max={historyDates[0] || undefined}
                    style={{ padding: "11px 42px 11px 14px", borderRadius: 12, border: "1.5px solid #d7e2f0", fontSize: 14, width: "100%" }}
                  />
                  <CalendarDays size={18} style={{ position: "absolute", right: 14, top: "50%", transform: "translateY(-50%)", color: "#5D7495", pointerEvents: "none" }} />
                </div>
              </div>
              <div className="form-group" style={{ margin: 0, minWidth: 180 }}>
                <label style={{ color: "#5E6C84", fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" }}>Status Filter</label>
                <select
                  value={historyStatusFilter}
                  onChange={(e) => setHistoryStatusFilter(e.target.value)}
                  style={{ padding: "11px 14px", borderRadius: 12, border: "1.5px solid #d7e2f0", fontSize: 14, width: "100%" }}
                >
                  <option value="all">All Status</option>
                  <option value="present">Present</option>
                  <option value="absent">Absent</option>
                  <option value="late">Late</option>
                </select>
              </div>
              {historyDates.length > 0 && selectedHistoryDate !== historyDates[0] && (
                <button
                  type="button"
                  className="btn-outline"
                  onClick={() => setSelectedHistoryDate(historyDates[0])}
                >
                  Latest
                </button>
              )}
            </div>

            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 14 }}>
              <span className="badge badge-blue">
                {selectedHistoryDate
                  ? new Date(`${selectedHistoryDate}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
                  : "All dates"}
              </span>
              <span className="badge badge-blue" style={{ textTransform: "capitalize" }}>
                {historyStatusFilter === "all" ? "All status" : historyStatusFilter}
              </span>
              <span className="badge badge-green">{historySummary.present} present</span>
              <span className="badge badge-red">{historySummary.absent} absent</span>
              <span className="badge badge-amber">{historySummary.late} late</span>
            </div>
          </div>

          {historyLoading ? (
            <p role="status" style={{ color: "#66758C" }}>Loading daily attendance history...</p>
          ) : historyError ? (
            <div className="alert alert-error" role="alert">
              {historyError}{" "}
              <button type="button" className="btn-outline" onClick={refreshHistory}>Retry</button>
            </div>
          ) : pastRecords.length === 0 ? <p style={{ color: "#888" }}>No past records found.</p> : !filteredPastRecords.length ? (
            <p style={{ color: "#888" }}>No attendance history found for the selected date.</p>
          ) : filteredPastRecordsByStatus.map(([recordDate, records]) => (
            <div key={recordDate} style={{ marginBottom: 16, border: "1px solid #eef2f7", borderRadius: 18, padding: 16, background: "#fff", boxShadow: "0 10px 24px rgba(18, 43, 74, 0.04)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 16, color: "#185FA5" }}>
                    {new Date(`${recordDate}T00:00:00`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
                  </div>
                  <div style={{ fontSize: 12, color: "#66758C", marginTop: 4 }}>
                    {records.length} students recorded
                  </div>
                </div>
                <button
                  onClick={() => { handleDateChange(recordDate); setView("mark"); }}
                  style={{ padding: "8px 14px", fontSize: 12, borderRadius: 10, border: "1px solid #B8D0EE", background: "#F3F8FF", color: "#0C447C", cursor: "pointer", fontWeight: 600 }}
                >
                  Edit This Day
                </button>
              </div>

              <div style={{ border: "1px solid #edf2f7", borderRadius: 16, overflow: "hidden", background: "#FBFDFF" }}>
                <div style={{ display: "grid", gridTemplateColumns: "72px 110px minmax(180px, 1fr) 140px", gap: 12, padding: "12px 16px", background: "#F4F8FD", borderBottom: "1px solid #e8eef6", fontSize: 12, fontWeight: 700, color: "#5E6C84", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                  <div>#</div>
                  <div>Roll No</div>
                  <div>Student</div>
                  <div>Status</div>
                </div>
                {!records.length ? (
                  <div style={{ padding: "18px 16px", fontSize: 13, color: "#66758C" }}>
                    No students match the selected status filter for this date.
                  </div>
                ) : (
                  <div style={{ maxHeight: 420, overflowY: "auto" }}>
                    {records
                    .slice()
                    .sort((a, b) => {
                      const aRoll = Number.parseInt(a.roll_no, 10);
                      const bRoll = Number.parseInt(b.roll_no, 10);
                      if (!Number.isNaN(aRoll) && !Number.isNaN(bRoll) && aRoll !== bRoll) return aRoll - bRoll;
                      return String(a.roll_no || "").localeCompare(String(b.roll_no || "")) || a.student_name.localeCompare(b.student_name);
                    })
                    .map((record, index) => (
                      <div key={`${record.student_name}-${index}`} style={{ display: "grid", gridTemplateColumns: "72px 110px minmax(180px, 1fr) 140px", gap: 12, padding: "13px 16px", borderBottom: index === records.length - 1 ? "none" : "1px solid #eef2f7", alignItems: "center" }}>
                        <div style={{ fontSize: 13, color: "#5E6C84", fontWeight: 600 }}>{index + 1}</div>
                        <div style={{ fontSize: 13, color: "#122B4A", fontWeight: 600 }}>{record.roll_no || "-"}</div>
                        <div style={{ fontSize: 14, color: "#122B4A", fontWeight: 600 }}>{record.student_name}</div>
                        <div>
                          <span style={{ display: "inline-flex", alignItems: "center", padding: "5px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, textTransform: "capitalize", background: statusColor[record.status], color: statusText[record.status] }}>
                            {record.status}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <section className="card" aria-labelledby="monthly-attendance-heading" style={{ marginTop: 24 }}>
        <div style={{ marginBottom: 16 }}>
          <h3 id="monthly-attendance-heading" style={{ fontWeight: 700, margin: 0 }}>Monthly Student Attendance</h3>
          <p style={{ color: "#66758C", margin: "6px 0 0", fontSize: 13 }}>
            Review recorded attendance and class attendance coverage by month.
          </p>
        </div>

        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 18 }}>
          <div className="form-group" style={{ margin: 0, minWidth: 220, flex: "1 1 220px" }}>
            <label htmlFor="monthly-attendance-student">Student</label>
            <select
              id="monthly-attendance-student"
              aria-label="Monthly attendance student"
              value={monthlyStudentId}
              onChange={(event) => setMonthlyStudentId(event.target.value)}
              disabled={!students.length}
            >
              {!students.length && <option value="">No students available</option>}
              {students.map((student) => (
                <option key={student.id} value={student.id}>
                  {student.name}{student.roll_no ? ` · Roll ${student.roll_no}` : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group" style={{ margin: 0, minWidth: 150 }}>
            <label htmlFor="monthly-attendance-month">Month</label>
            <select
              id="monthly-attendance-month"
              aria-label="Monthly attendance month"
              value={monthlyMonth}
              onChange={(event) => setMonthlyMonth(event.target.value)}
            >
              {Array.from({ length: 12 }, (_, index) => (
                <option key={index + 1} value={index + 1}>
                  {new Date(2000, index, 1).toLocaleString("en", { month: "long" })}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group" style={{ margin: 0, minWidth: 120 }}>
            <label htmlFor="monthly-attendance-year">Year</label>
            <select
              id="monthly-attendance-year"
              aria-label="Monthly attendance year"
              value={monthlyYear}
              onChange={(event) => setMonthlyYear(event.target.value)}
            >
              {monthlyYears.map((year) => (
                <option key={year} value={year}>{year}</option>
              ))}
            </select>
          </div>
        </div>

        {monthlyLoading && <p role="status" style={{ color: "#66758C" }}>Loading monthly attendance...</p>}
        {monthlyError && (
          <div className="alert alert-error" role="alert">
            {monthlyError}{" "}
            <button type="button" className="btn-outline" onClick={() => setMonthlyRefresh((current) => current + 1)}>
              Retry
            </button>
          </div>
        )}
        {!monthlyLoading && !monthlyError && !students.length && (
          <p style={{ color: "#66758C" }}>Add students to your class to view monthly attendance.</p>
        )}
        {!monthlyLoading && !monthlyError && students.length > 0 && monthlyAttendance && !monthlyRecords.length && (
          <p style={{ color: "#66758C" }}>No monthly attendance records are available.</p>
        )}
        {!monthlyLoading && !monthlyError && monthlySummary && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: 12, marginBottom: 18 }}>
              <div className="metric-card"><div className="label">Present</div><div className="value" style={{ color: "#0F6E56" }}>{monthlySummary.present}</div></div>
              <div className="metric-card"><div className="label">Absent</div><div className="value" style={{ color: "#A32D2D" }}>{monthlySummary.absent}</div></div>
              <div className="metric-card"><div className="label">Late</div><div className="value" style={{ color: "#854F0B" }}>{monthlySummary.late}</div></div>
              <div className="metric-card"><div className="label">Recorded class working days</div><div className="value">{monthlySummary.working_days}</div></div>
              <div className="metric-card"><div className="label">Attendance percentage</div><div className="value">{monthlySummary.pct}%</div></div>
            </div>
            <p style={{ color: "#66758C", fontSize: 12, marginTop: -8 }}>
              Percentage and totals use the recorded class working days returned by the attendance service.
            </p>
            <div style={{ maxHeight: 420, overflowY: "auto", border: "1px solid #e7edf7", borderRadius: 12 }}>
              {monthlyRecords.map((record) => (
                <div
                  key={record.date}
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "11px 14px", borderBottom: "1px solid #eef2f7", flexWrap: "wrap" }}
                >
                  <span style={{ color: "#122B4A", fontWeight: 500 }}>
                    {new Date(`${record.date}T00:00:00`).toLocaleDateString("en-IN", {
                      weekday: "short",
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                    })}
                  </span>
                  <span
                    className="badge"
                    style={{ textTransform: "capitalize", ...monthlyStateStyles[record.attendance_state] }}
                  >
                    {record.attendance_state === "recorded"
                      ? `${record.status} · ${monthlyStateLabels[record.attendance_state]}`
                      : monthlyStateLabels[record.attendance_state]}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
