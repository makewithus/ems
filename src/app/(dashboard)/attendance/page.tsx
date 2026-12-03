"use client";
import type { FirestoreDoc } from "@/types";
import { useState, useMemo, useEffect } from "react";
import {
  Clock, Play, Square, Coffee, ChevronDown, Loader2,
  CalendarDays, Eye, LayoutDashboard, PenLine,
} from "lucide-react";
import { toast } from "sonner";
import { useAuthStore } from "@/store/auth.store";
import { useAttendanceStore } from "@/store/attendance.store";
import { formatDate, fmt24to12, computeHoursWorked } from "@/lib/utils";
import { db } from "@/lib/firebase";
import { collection, onSnapshot, query, where, QuerySnapshot, DocumentData } from "firebase/firestore";
import { useDepartments } from "@/hooks/useDepartments";
import { reconcileAttendanceForDate, type EmployeeInfo, type LeaveItem } from "@/lib/attendanceService";
import {
  useAttendanceByDate,
  useEmployeeAttendance,
  recordClockIn,
  recordClockOut,
  recordBreakStart,
  recordBreakEnd,
} from "@/hooks/useAttendance";
import AttendanceCalendarModal from "@/components/attendance/AttendanceCalendarModal";
import ManualAttendancePanel from "@/components/attendance/ManualAttendancePanel";

const statusBadge: Record<string, { bg: string; color: string }> = {
  Present:      { bg: "var(--accent-green-dim)",  color: "var(--accent-green)" },
  Absent:       { bg: "var(--accent-red-dim)",    color: "var(--accent-red)" },
  Late:         { bg: "var(--accent-amber-dim)",  color: "var(--accent-amber)" },
  "Half Day":   { bg: "var(--accent-purple-dim)", color: "var(--accent-purple)" },
  Holiday:      { bg: "var(--accent-blue-dim)",   color: "var(--accent-blue)" },
  Weekend:      { bg: "rgba(255,255,255,0.06)",   color: "var(--text-muted)" },
  "Weekly Off": { bg: "rgba(255,255,255,0.06)",   color: "var(--text-muted)" },
};


type AdminTab = "overview" | "manual";

export default function AttendancePage() {
  const { role, profile, user } = useAuthStore();
  const isAdmin = role === "super_admin" || role === "hr_admin";
  const { clockIn, clockOut, continueWork } = useAttendanceStore();

  const [adminTab, setAdminTab] = useState<AdminTab>("overview");
  const [dept, setDept] = useState("All");
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split("T")[0]);
  const [showCalendar, setShowCalendar] = useState(false);
  const [clocking, setClocking] = useState(false);
  const [breaking, setBreaking] = useState(false);
  const [quickGlance, setQuickGlance] = useState<{ employeeId: string; employeeName: string } | null>(null);
  const [, setTotalHeadcount] = useState(0);
  const [, setOnLeaveCount] = useState(0);
  const [employeesList, setEmployeesList] = useState<EmployeeInfo[]>([]);
  const [leavesList, setLeavesList] = useState<LeaveItem[]>([]);
  const { departments } = useDepartments();
  const today = formatDate(new Date().toISOString());
  const todayStr = new Date().toISOString().split("T")[0];

  useEffect(() => {
    if (!isAdmin) return;
    const unsub = onSnapshot(collection(db, "employees"), (snap) => {
      const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setEmployeesList(all as EmployeeInfo[]);
      const active = all.filter((d: FirestoreDoc) => d.status === "Active");
      setTotalHeadcount(active.length);
    });
    return () => unsub();
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    const qLeaves = query(
      collection(db, "leaveRequests"),
      where("status", "==", "Approved")
    );
    const unsub = onSnapshot(qLeaves, (snap: QuerySnapshot<DocumentData>) => {
      const leaves = snap.docs.map((d) => ({ id: d.id, ...d.data() } as FirestoreDoc));
      setLeavesList(leaves as LeaveItem[]);
      const activeLeaves = new Set<string>();
      leaves.forEach((data: FirestoreDoc) => {
        const start = data.startDate;
        const end = data.endDate;
        if (start && end && selectedDate >= start && selectedDate <= end) {
          activeLeaves.add(data.employeeId);
        }
      });
      setOnLeaveCount(activeLeaves.size);
    });
    return () => unsub();
  }, [isAdmin, selectedDate]);

  const { records: adminRecords, loading: adminLoading } = useAttendanceByDate(
    isAdmin ? selectedDate : ""
  );

  const employeeId = profile?.employeeId ?? "";
  const { records: empRecords, loading: empLoading } = useEmployeeAttendance(
    !isAdmin ? employeeId : ""
  );

  const todayRecord = useMemo(
    () => empRecords.find((r) => r.date === todayStr) ?? null,
    [empRecords, todayStr]
  );

  const hasClockedIn  = !!todayRecord?.clockIn;
  const hasClockedOut = !!todayRecord?.clockOut;
  const hasBreakStart = !!todayRecord?.breakStart;
  const hasBreakEnd   = !!todayRecord?.breakEnd;
  const isOnBreak     = hasBreakStart && !hasBreakEnd;

  const filteredAdmin = adminRecords.filter(
    (r) => dept === "All" || r.department === dept
  );

  const reconciliation = useMemo(() => {
    const filteredEmps = dept === "All" ? employeesList : employeesList.filter((e) => e.department === dept);
    return reconcileAttendanceForDate({
      employees: filteredEmps,
      attendanceRecords: filteredAdmin,
      approvedLeaves: leavesList,
      dateStr: selectedDate,
    });
  }, [employeesList, filteredAdmin, leavesList, selectedDate, dept]);

  const stats = {
    Present:      reconciliation.present,
    Late:         reconciliation.late,
    "Half Day":   reconciliation.halfDay,
    "On Leave":   reconciliation.onLeave,
    Absent:       reconciliation.absent,
    "Weekly Off": reconciliation.weeklyOff,
  };

  const handleClockIn = async () => {
    setClocking(true);
    try {
      if (employeeId) {
        await recordClockIn(
          employeeId,
          profile?.displayName ?? "Employee",
          profile?.department ?? "",
          user?.uid
        );
      }
      clockIn();
      toast.success("Clocked in successfully!");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (e: any) {
      toast.error(e.message || "Clock-in failed. Try again.");
    } finally {
      setClocking(false);
    }
  };

  const handleClockOut = async () => {
    setClocking(true);
    try {
      if (employeeId) {
        await recordClockOut(employeeId, todayRecord?.clockIn ?? "");
      }
      clockOut();
      toast.success("Clocked out successfully!");
    } catch {
      toast.error("Clock-out failed. Try again.");
    } finally {
      setClocking(false);
    }
  };

  const handleBreakStart = async () => {
    if (!hasClockedIn || hasClockedOut) {
      toast.error("You must be clocked in to start a break.");
      return;
    }
    setBreaking(true);
    try {
      if (employeeId) await recordBreakStart(employeeId);
      toast.success("Break started!");
    } catch {
      toast.error("Failed to start break.");
    } finally {
      setBreaking(false);
    }
  };

  const handleBreakEnd = async () => {
    setBreaking(true);
    try {
      if (employeeId) await recordBreakEnd(employeeId);
      toast.success("Break ended — back to work!");
    } catch {
      toast.error("Failed to end break.");
    } finally {
      setBreaking(false);
    }
  };

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">Attendance</h1>
          <p className="page-subtitle">
            {isAdmin ? `Daily attendance — ${today}` : "Track your daily attendance"}
          </p>
        </div>
        {!isAdmin && (
          <button id="att-calendar-view" className="btn btn-secondary" style={{ gap: 6 }} onClick={() => setShowCalendar(true)}>
            <CalendarDays size={14} /> Quick View
          </button>
        )}
      </div>

      {showCalendar && !isAdmin && (
        <AttendanceCalendarModal
          employeeId={employeeId}
          employeeName={profile?.displayName ?? "Employee"}
          records={empRecords}
          onClose={() => setShowCalendar(false)}
        />
      )}

      {quickGlance && isAdmin && (
        <AttendanceCalendarModal
          employeeId={quickGlance.employeeId}
          employeeName={quickGlance.employeeName}
          fetchEmployeeId={quickGlance.employeeId}
          onClose={() => setQuickGlance(null)}
        />
      )}

      {/* ── Employee View ── */}
      {!isAdmin && (
        <>
          <div className="card" style={{ padding: 24, maxWidth: 520, marginBottom: 24 }}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 20 }}>Today&apos;s Attendance</div>

            {empLoading ? (
              <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--text-muted)", fontSize: 13, marginBottom: 20 }}>
                <Loader2 size={15} className="animate-spin" /> Loading…
              </div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 20 }}>
                {[
                  { label: "Clock In",    value: todayRecord?.clockIn    ? fmt24to12(todayRecord.clockIn)    : "—", color: hasClockedIn  ? "var(--accent-green)" : "var(--text-muted)" },
                  { label: "Clock Out",   value: todayRecord?.clockOut   ? fmt24to12(todayRecord.clockOut)   : "—", color: hasClockedOut ? "var(--accent-blue)"  : "var(--text-muted)" },
                  { label: "Break Start", value: todayRecord?.breakStart ? fmt24to12(todayRecord.breakStart) : "—", color: hasBreakStart ? "var(--accent-amber)" : "var(--text-muted)" },
                  { label: "Break End",   value: todayRecord?.breakEnd   ? fmt24to12(todayRecord.breakEnd)   : "—", color: hasBreakEnd   ? "var(--accent-amber)" : "var(--text-muted)" },
                ].map((i) => (
                  <div key={i.label} style={{ padding: "14px 16px", background: "var(--bg-elevated)", borderRadius: "var(--radius-sm)", border: "1px solid var(--border)" }}>
                    <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6 }}>{i.label}</div>
                    <div style={{ fontSize: 20, fontWeight: 700, color: i.color }}>{i.value}</div>
                  </div>
                ))}
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {!hasClockedIn ? (
                <button id="att-clockin" onClick={handleClockIn} disabled={clocking || empLoading} className="btn btn-primary" style={{ gap: 6 }}>
                  {clocking ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} Clock In
                </button>
              ) : !hasClockedOut ? (
                <button id="att-clockout" onClick={handleClockOut} disabled={clocking} className="btn btn-secondary" style={{ gap: 6 }}>
                  {clocking ? <Loader2 size={14} className="animate-spin" /> : <Square size={14} />} Clock Out
                </button>
              ) : (
                <button id="att-continue" onClick={() => { continueWork(); toast.success("Resumed working"); }} className="btn btn-primary" style={{ gap: 6 }}>
                  <Play size={14} /> Continue Work
                </button>
              )}

              {hasClockedIn && !hasClockedOut && (
                isOnBreak ? (
                  <button id="att-break-end" className="btn btn-secondary" style={{ gap: 6 }} disabled={breaking} onClick={handleBreakEnd}>
                    {breaking ? <Loader2 size={14} className="animate-spin" /> : <Coffee size={14} />} End Break
                  </button>
                ) : (
                  <button id="att-break-start" className="btn btn-secondary" style={{ gap: 6 }} disabled={breaking} onClick={handleBreakStart}>
                    {breaking ? <Loader2 size={14} className="animate-spin" /> : <Coffee size={14} />} Start Break
                  </button>
                )
              )}
            </div>
          </div>

          <div>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>Recent Attendance</div>
            {empLoading ? (
              <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--text-muted)", fontSize: 13 }}>
                <Loader2 size={15} className="animate-spin" /> Loading…
              </div>
            ) : empRecords.length === 0 ? (
              <div style={{ color: "var(--text-muted)", fontSize: 13, padding: "20px 0" }}>No attendance records yet.</div>
            ) : (
              <div className="table-container">
                <table>
                  <thead>
                    <tr>
                      <th style={{ whiteSpace: "nowrap" }}>Date</th>
                      <th style={{ whiteSpace: "nowrap" }}>Clock In</th>
                      <th style={{ whiteSpace: "nowrap" }}>Clock Out</th>
                      <th style={{ whiteSpace: "nowrap" }}>Break</th>
                      <th style={{ whiteSpace: "nowrap" }}>Hours</th>
                      <th style={{ whiteSpace: "nowrap" }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {empRecords.slice(0, 30).map((r) => (
                      <tr key={r.id}>
                        <td style={{ fontSize: 13, whiteSpace: "nowrap" }}>{r.date ? formatDate(r.date) : "—"}</td>
                        <td style={{ fontSize: 13, color: "var(--accent-green)", fontWeight: 500, whiteSpace: "nowrap" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                            <Clock size={12} />{r.clockIn ? fmt24to12(r.clockIn) : "—"}
                          </div>
                        </td>
                        <td style={{ fontSize: 13, color: "var(--text-muted)", whiteSpace: "nowrap" }}>{r.clockOut ? fmt24to12(r.clockOut) : "—"}</td>
                        <td style={{ fontSize: 13, color: "var(--accent-amber)", whiteSpace: "nowrap" }}>
                          {r.breakStart ? fmt24to12(r.breakStart) : "—"}
                          {r.breakEnd ? ` – ${fmt24to12(r.breakEnd)}` : ""}
                        </td>
                        <td style={{ fontSize: 13, fontWeight: 500 }}>
                          {(r.hoursWorked && r.hoursWorked !== "—")
                            ? r.hoursWorked
                            : computeHoursWorked(r.clockIn, r.clockOut, r.breakStart, r.breakEnd)}
                        </td>
                        <td>
                          <span className="badge" style={{ background: statusBadge[r.status]?.bg, color: statusBadge[r.status]?.color }}>
                            {r.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* ── Admin View ── */}
      {isAdmin && (
        <>
          {/* Tab bar */}
          <div style={{ display: "flex", gap: 0, borderBottom: "1px solid var(--border)", marginBottom: 22 }}>
            {([
              { id: "overview", label: "Daily Overview", icon: LayoutDashboard },
              { id: "manual",   label: "Manual Marking",  icon: PenLine },
            ] as { id: AdminTab; label: string; icon: React.ElementType }[]).map((t) => (
              <button
                key={t.id}
                id={`att-tab-${t.id}`}
                onClick={() => setAdminTab(t.id)}
                style={{
                  padding: "10px 18px", background: "none", border: "none", cursor: "pointer",
                  fontSize: 13, fontWeight: adminTab === t.id ? 600 : 400,
                  color: adminTab === t.id ? "var(--brand-red)" : "var(--text-secondary)",
                  borderBottom: `2px solid ${adminTab === t.id ? "var(--brand-red)" : "transparent"}`,
                  marginBottom: -1, whiteSpace: "nowrap",
                  display: "flex", alignItems: "center", gap: 6,
                  transition: "color 0.15s",
                }}
              >
                <t.icon size={14} /> {t.label}
              </button>
            ))}
          </div>

          {/* ── Daily Overview Tab ── */}
          {adminTab === "overview" && (
            <>
              <div className="att-stats-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 14, marginBottom: 20 }}>
                {[
                  { label: "Present",    value: stats.Present,       color: "var(--accent-green)" },
                  { label: "Late",       value: stats.Late,          color: "var(--accent-amber)" },
                  { label: "Half Day",   value: stats["Half Day"],   color: "var(--accent-purple)" },
                  { label: "On Leave",   value: stats["On Leave"],   color: "#3B82F6" },
                  { label: "Absent",     value: stats.Absent,        color: "var(--accent-red)" },
                  ...(stats["Weekly Off"] > 0 ? [{ label: "Weekly Off", value: stats["Weekly Off"], color: "var(--text-muted)" }] : []),
                ].map((s) => (
                  <div key={s.label} className="card" style={{ padding: "14px 18px" }}>
                    <div style={{ fontSize: 24, fontWeight: 700, color: s.color, marginBottom: 4 }}>{s.value}</div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{s.label}</div>
                  </div>
                ))}
              </div>

              <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
                <div style={{ position: "relative" }}>
                  <select id="att-filter-dept" className="input-base" style={{ paddingRight: 32, appearance: "none", minWidth: 160 }} value={dept} onChange={(e) => setDept(e.target.value)}>
                    <option value="All">All Departments</option>
                    {departments.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                  <ChevronDown size={13} style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)", pointerEvents: "none" }} />
                </div>
                <input id="att-filter-date" type="date" className="input-base" value={selectedDate} onChange={(e) => setSelectedDate(e.target.value)} style={{ width: "auto" }} />
              </div>

              {adminLoading ? (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: "40px 0", color: "var(--text-muted)", gap: 10 }}>
                  <Loader2 size={18} className="animate-spin" />
                  <span style={{ fontSize: 13 }}>Loading attendance…</span>
                </div>
              ) : filteredAdmin.length === 0 ? (
                <div style={{ textAlign: "center", padding: "48px 0", color: "var(--text-muted)" }}>
                  <Clock size={36} style={{ margin: "0 auto 12px", opacity: 0.3 }} />
                  <p style={{ fontSize: 14 }}>No attendance records for {formatDate(selectedDate)}</p>
                  <p style={{ fontSize: 12, marginTop: 6 }}>Records appear here once employees clock in.</p>
                </div>
              ) : (
                <div className="table-container">
                  <table>
                    <thead>
                      <tr>
                        <th>Employee</th><th>Department</th><th>Clock In</th><th>Clock Out</th><th>Break</th><th>Hours</th><th>Status</th><th>Quick Glance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredAdmin.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                              <div style={{ width: 30, height: 30, borderRadius: "50%", background: "var(--accent-blue-dim)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 600, color: "var(--accent-blue)" }}>
                                {r.employeeName.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()}
                              </div>
                              <div>
                                <div style={{ fontWeight: 500, fontSize: 13 }}>{r.employeeName}</div>
                                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{r.employeeId}</div>
                              </div>
                            </div>
                          </td>
                          <td style={{ fontSize: 13, color: "var(--text-secondary)" }}>{r.department || "—"}</td>
                          <td style={{ fontSize: 13, color: "var(--accent-green)", fontWeight: 500 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <Clock size={12} />{r.clockIn ? fmt24to12(r.clockIn) : "—"}
                            </div>
                          </td>
                          <td style={{ fontSize: 13, color: "var(--text-muted)" }}>{r.clockOut ? fmt24to12(r.clockOut) : "—"}</td>
                          <td style={{ fontSize: 13, color: "var(--accent-amber)" }}>
                            {r.breakStart ? fmt24to12(r.breakStart) : "—"}
                            {r.breakEnd ? ` – ${fmt24to12(r.breakEnd)}` : ""}
                          </td>
                          <td style={{ fontSize: 13, fontWeight: 500 }}>
                          {(r.hoursWorked && r.hoursWorked !== "—")
                            ? r.hoursWorked
                            : computeHoursWorked(r.clockIn, r.clockOut, r.breakStart, r.breakEnd)}
                        </td>
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <span className="badge" style={{ background: statusBadge[r.status]?.bg, color: statusBadge[r.status]?.color }}>
                                {r.status}
                              </span>
                              {r.manuallyMarked && (
                                <span title="Manually marked" style={{ fontSize: 9, background: "var(--accent-blue-dim)", color: "var(--accent-blue)", padding: "2px 6px", borderRadius: 99, fontWeight: 700, letterSpacing: "0.04em" }}>MANUAL</span>
                              )}
                            </div>
                          </td>
                          <td>
                            <button className="btn btn-secondary" style={{ padding: "5px 10px", fontSize: 11, gap: 4 }} onClick={() => setQuickGlance({ employeeId: r.employeeId, employeeName: r.employeeName })}>
                              <Eye size={12} /> Glance
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {/* ── Manual Marking Tab ── */}
          {adminTab === "manual" && <ManualAttendancePanel />}
        </>
      )}
    </div>
  );
}
