"use client";
import type { FirestoreDoc } from "@/types";
import { useState, useEffect } from "react";
import {
  Users, Clock, CalendarDays, DollarSign,
  FolderOpen, Cake, Megaphone,
  Check, X, Loader2, CheckCircle2,
} from "lucide-react";
import {
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, LabelList,
} from "recharts";
import {
  collection, onSnapshot, query, orderBy, updateDoc, doc, serverTimestamp, where,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuthStore } from "@/store/auth.store";
import { toast } from "sonner";
import { reconcileAttendanceForDate, sanitizeAttendanceRecord, type EmployeeInfo, type AttendanceItem, type LeaveItem } from "@/lib/attendanceService";

/* ─── Chart palette (validated for CVD + contrast on the #0a0a0a card surface) ─── */
// Categorical slots, assigned in fixed order — never cycled.
const SERIES = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
// Each leave type keeps the same colour no matter which types are present.
const LEAVE_TYPE_ORDER = ["Casual", "Sick", "Annual", "Unpaid", "Maternity", "Paternity", "Compensatory", "Bereavement"];
const leaveTypeColor = (name: string) => {
  const i = LEAVE_TYPE_ORDER.indexOf(name);
  return i >= 0 ? SERIES[i] : "#8a8a8a"; // unknown / "Other" → neutral gray
};
// Attendance trio — validated all-pairs (colour-blind safe); legend names each one.
const ATT_COLORS = { present: "#00a888", late: "#338ced", absent: "#e76624" };
const CHART_GRID = "rgba(255,255,255,0.07)";
const AXIS_TICK = { fontSize: 11, fill: "var(--text-secondary)" };
const CHART_SURFACE = "#0a0a0a";

const tooltipStyle = {
  backgroundColor: "var(--bg-tertiary)",
  border: "1px solid var(--border-strong)",
  borderRadius: 8,
  fontSize: 12,
  color: "var(--text-primary)",
  padding: "8px 12px",
  boxShadow: "0 8px 24px rgba(0,0,0,0.5)",
};
const tooltipLabelStyle = { color: "var(--text-primary)", fontWeight: 600, marginBottom: 4 };
const tooltipItemStyle = { color: "var(--text-primary)", padding: 0 };
const tooltipWrapper = { zIndex: 10, outline: "none" };
const chartSubtitle = { fontSize: 11, color: "var(--text-muted)", marginTop: 2, marginBottom: 14 };

type LeaveRequest = {
  id: string;
  name: string;
  type: string;
  days: string;
  date: string;
  status: string;
};

export default function AdminDashboard() {
  const { profile } = useAuthStore();

  /* ─── Live state ─── */
  const [employeeCount, setEmployeeCount] = useState(0);
  const [rawEmployees, setRawEmployees]   = useState<EmployeeInfo[]>([]);
  const [todayAttendance, setTodayAttendance] = useState<AttendanceItem[]>([]);
  const [approvedLeavesList, setApprovedLeavesList] = useState<LeaveItem[]>([]);
  const [, setPresentCount]   = useState(0);

  const [documentCount, setDocumentCount] = useState(0);
  const [noticeCount, setNoticeCount]     = useState(0);
  const [payrollTotal, setPayrollTotal]   = useState(0);
  const [pendingLeaves, setPendingLeaves] = useState<LeaveRequest[]>([]);
  const [loadingLeaves, setLoadingLeaves] = useState(true);
  const [processingId, setProcessingId]  = useState<string | null>(null);
  const [departmentData, setDepartmentData] = useState<{ name: string; count: number }[]>([]);
  const [growthData, setGrowthData] = useState<{ month: string; employees: number }[]>([]);
  const [attendanceData, setAttendanceData] = useState<{ day: string; present: number; absent: number; late: number }[]>([]);
  const [leaveTypeData, setLeaveTypeData] = useState<{ name: string; value: number; color: string }[]>([]);
  const [birthdayCount, setBirthdayCount] = useState(0);

  /* ── Real-time employees count, growth, departments, birthdays ── */
  useEffect(() => {
    const q = query(collection(db, "employees"), orderBy("createdAt", "asc"));
    const unsub = onSnapshot(q, (snap) => {
      const allEmps = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setRawEmployees(allEmps as EmployeeInfo[]);
      // Exclude archived employees so count reflects real active/inactive headcount
      const activeEmps = allEmps.filter((e: FirestoreDoc) => e.status !== "Archived");
      setEmployeeCount(activeEmps.length);

      // Department breakdown (exclude archived)
      const deptMap: Record<string, number> = {};
      activeEmps.forEach((e: FirestoreDoc) => {
        const dept = e.department || "Other";
        deptMap[dept] = (deptMap[dept] || 0) + 1;
      });
      setDepartmentData(
        Object.entries(deptMap)
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      );

      // Employee growth by month (from createdAt timestamps, exclude archived)
      const monthMap: Record<string, number> = {};
      activeEmps.forEach((e: FirestoreDoc) => {
        if (!e.createdAt) return;
        const d = e.createdAt.toDate ? e.createdAt.toDate() : new Date(e.createdAt);
        const key = d.toLocaleString("default", { month: "short", year: "2-digit" });
        monthMap[key] = (monthMap[key] || 0) + 1;
      });
      const growthArr = Object.entries(monthMap).map(([month, employees]) => ({ month, employees }));
      // Show running cumulative total
      let running = 0;
      const cumulative = growthArr.map(({ month, employees }) => {
        running += employees;
        return { month, employees: running };
      });
      setGrowthData(cumulative.slice(-6));

      // Birthdays this week (exclude archived)
      const today = new Date();
      const weekEnd = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000);
      let bdays = 0;
      activeEmps.forEach((e: FirestoreDoc) => {
        if (!e.dob) return;
        const dob = new Date(e.dob);
        const thisYearBday = new Date(today.getFullYear(), dob.getMonth(), dob.getDate());
        if (thisYearBday >= today && thisYearBday <= weekEnd) bdays++;
      });
      setBirthdayCount(bdays);
    }, () => {});
    return () => unsub();
  }, []);

  /* ── Today's attendance stats ── */
  useEffect(() => {
    const todayDateStr = new Date().toISOString().split("T")[0];
    const q = query(collection(db, "attendance"), where("date", "==", todayDateStr));
    const unsub = onSnapshot(q, (snap) => {
      const records = snap.docs.map((d) => sanitizeAttendanceRecord({ id: d.id, ...d.data() }));
      setTodayAttendance(records as AttendanceItem[]);
      let present = 0;
      records.forEach((d: FirestoreDoc) => {
        const s = d.status ?? "";
        if (s === "Present" || s === "Late") present++;
      });
      setPresentCount(present);
    }, () => {});
    return () => unsub();
  }, []);

  /* ── Weekly attendance chart data (last 7 days) ── */
  useEffect(() => {
    const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const today = new Date();
    const startOfWeek = new Date(today);
    startOfWeek.setDate(today.getDate() - today.getDay() + 1);

    const weekDates: string[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(startOfWeek);
      d.setDate(startOfWeek.getDate() + i);
      weekDates.push(d.toISOString().split("T")[0]);
    }

    // Only fetch if we have a valid range
    if (weekDates.length === 0) return;

    const q = query(collection(db, "attendance"), where("date", "in", weekDates));
    const unsub = onSnapshot(q, (snap) => {
      const records = snap.docs.map((d) => sanitizeAttendanceRecord({ id: d.id, ...d.data() }));
      const result = weekDates.map((dateStr, i) => {
        const recon = reconcileAttendanceForDate({
          employees: rawEmployees,
          attendanceRecords: records as AttendanceItem[],
          approvedLeaves: approvedLeavesList,
          dateStr,
        });
        return {
          day: days[i],
          present: recon.present,
          absent: recon.absent,
          late: recon.late,
        };
      });
      setAttendanceData(result);
    }, () => {});
    return () => unsub();
  }, [rawEmployees, approvedLeavesList]);

  /* ── Leave type distribution & approved leaves ── */
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "leaveRequests"), (snap) => {
      const allLeaves = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setApprovedLeavesList(allLeaves.filter((l: FirestoreDoc) => l.status === "Approved") as LeaveItem[]);
      const typeMap: Record<string, number> = {};
      snap.docs.forEach((d) => {
        const t = d.data().leaveType ?? "Other";
        typeMap[t] = (typeMap[t] || 0) + 1;
      });
      const arr = Object.entries(typeMap)
        .map(([name, value]) => ({ name, value, color: leaveTypeColor(name) }))
        .sort((a, b) => b.value - a.value);
      setLeaveTypeData(arr);
    }, () => {});
    return () => unsub();
  }, []);

  /* ── Documents count ── */
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "documents"), (snap) => {
      setDocumentCount(snap.size);
    }, () => {});
    return () => unsub();
  }, []);

  /* ── Notices count (new/unread) ── */
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "notices"), (snap) => {
      // Count notices created in last 7 days as "new"
      const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      let newCount = 0;
      snap.docs.forEach((d) => {
        const data = d.data();
        const created = data.createdAt?.toDate?.() ?? null;
        if (created && created >= weekAgo) newCount++;
      });
      setNoticeCount(newCount);
    }, () => {});
    return () => unsub();
  }, []);

  /* ── Payroll total (current month) ── */
  useEffect(() => {
    const now = new Date();
    const monthLabel = now.toLocaleString("default", { month: "long", year: "numeric" });
    const q = query(collection(db, "payroll"), where("month", "==", monthLabel));
    const unsub = onSnapshot(q, (snap) => {
      const total = snap.docs.reduce((sum, d) => sum + (d.data().net ?? 0), 0);
      setPayrollTotal(total);
    }, () => {});
    return () => unsub();
  }, []);

  /* ── Real-time pending leave requests ── */
  useEffect(() => {
    const q = query(collection(db, "leaveRequests"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows: LeaveRequest[] = snap.docs
          .map((d) => {
            const data = d.data();
            const start = data.startDate ?? "";
            const end   = data.endDate   ?? "";
            const fmt = (s: string) =>
              s ? new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
            return {
              id:     d.id,
              name:   data.employeeName ?? "Employee",
              type:   data.leaveType   ?? "",
              days:   `${data.days ?? 1} day${(data.days ?? 1) > 1 ? "s" : ""}`,
              date:   start === end || !end ? fmt(start) : `${fmt(start)}–${fmt(end)}`,
              status: data.status      ?? "Pending",
            };
          })
          .filter((r) => r.status === "Pending");

        setPendingLeaves(rows);
        setLoadingLeaves(false);
      },
      () => {
        setPendingLeaves([]);
        setLoadingLeaves(false);
      }
    );
    return () => unsub();
  }, []);

  /* ── Approve / Reject ── */
  const handleLeaveAction = async (id: string, action: "Approved" | "Rejected") => {
    setProcessingId(id);
    try {
      await updateDoc(doc(db, "leaveRequests", id), {
        status:     action,
        reviewedBy: profile?.displayName ?? "Admin",
        reviewedAt: serverTimestamp(),
        updatedAt:  serverTimestamp(),
      });
      toast.success(`Leave request ${action.toLowerCase()} successfully!`);
    } catch {
      toast.error("Failed to update leave request.");
    } finally {
      setProcessingId(null);
    }
  };

  const pendingCount = pendingLeaves.length;
  const leaveTotal = leaveTypeData.reduce((sum, d) => sum + d.value, 0);

  /* ── Format payroll total ── */
  const formatPayroll = (n: number) => {
    if (n >= 10_00_000) return `₹${(n / 10_00_000).toFixed(1)}L`;
    if (n >= 1000) return `₹${(n / 1000).toFixed(0)}K`;
    return `₹${n}`;
  };

  const todayStr = new Date().toISOString().split("T")[0];
  const todayReconciliation = reconcileAttendanceForDate({
    employees: rawEmployees,
    attendanceRecords: todayAttendance,
    approvedLeaves: approvedLeavesList,
    dateStr: todayStr,
  });

  const STATS = [
    { label: "Total Employees",     value: String(employeeCount || 0), icon: Users,       color: "var(--accent-blue)",   delta: "Active & inactive employees" },
    {
      label: "Today's Attendance",
      value: `${todayReconciliation.totalPresent}/${todayReconciliation.totalHeadcount || employeeCount || 1}`,
      icon: Clock,
      color: "var(--accent-green)",
      delta: todayReconciliation.onLeave > 0
        ? `${todayReconciliation.absent} absent, ${todayReconciliation.onLeave} on leave`
        : `${todayReconciliation.absent} absent or pending`,
    },
    { label: "Pending Leaves",      value: String(pendingLeaves.length || 0), icon: CalendarDays, color: "var(--accent-amber)",  delta: "Requires HR approval" },
    { label: "Payroll This Month",  value: payrollTotal > 0 ? formatPayroll(payrollTotal) : "—", icon: DollarSign, color: "var(--accent-purple)", delta: new Date().toLocaleString("default", { month: "long" }) },
    { label: "Documents",           value: String(documentCount || 0),  icon: FolderOpen,  color: "var(--accent-blue)",   delta: "Total files" },
    { label: "Birthdays This Week", value: String(birthdayCount || 0),  icon: Cake,        color: "var(--accent-amber)",  delta: birthdayCount > 0 ? "Upcoming celebrations" : "No birthdays" },
    { label: "New Notices",         value: String(noticeCount || 0),    icon: Megaphone,   color: "var(--accent-red)",    delta: "This week" },
  ];

  return (
    <div className="page-container">
      {/* Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Dashboard</h1>
          <p className="page-subtitle">Welcome back — here&apos;s what&apos;s happening today.</p>
        </div>
        <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
          {new Date().toLocaleDateString("en-IN", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}
        </div>
      </div>

      {/* Stat Cards */}
      <div className="stats-grid" style={{ marginBottom: 24 }}>
        {STATS.map((s) => (
          <div key={s.label} className="card" style={{ padding: "16px 18px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
              <div style={{ width: 36, height: 36, borderRadius: 8, background: `${s.color}18`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <s.icon size={18} color={s.color} />
              </div>
              <div style={{ fontSize: 12, fontWeight: 500, color: "var(--text-secondary)" }}>{s.label}</div>
            </div>
            <div style={{ fontSize: 24, fontWeight: 700, color: "var(--text-primary)", lineHeight: 1, marginBottom: 4 }}>{s.value}</div>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{s.delta}</div>
          </div>
        ))}
      </div>

      {/* Charts Row 1 */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16, marginBottom: 16 }}>
        {/* Attendance Trend */}
        <div className="card" style={{ padding: "20px 20px 12px" }}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Weekly Attendance</div>
          <div style={chartSubtitle}>Employees present, late and absent each day this week</div>
          {attendanceData.length === 0 ? (
            <div style={{ height: 200, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-muted)", fontSize: 13 }}>
              No attendance records this week
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={attendanceData} barSize={10} barGap={2}>
                <CartesianGrid vertical={false} stroke={CHART_GRID} />
                <XAxis dataKey="day" tick={AXIS_TICK} axisLine={false} tickLine={false} />
                <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} allowDecimals={false} width={28} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelStyle={tooltipLabelStyle}
                  itemStyle={tooltipItemStyle}
                  wrapperStyle={tooltipWrapper}
                  cursor={{ fill: "rgba(255,255,255,0.04)" }}
                  formatter={(v: number, name: string) => [`${v} employee${v === 1 ? "" : "s"}`, name]}
                />
                <Bar dataKey="present" fill={ATT_COLORS.present} radius={[4, 4, 0, 0]} name="Present" />
                <Bar dataKey="late"    fill={ATT_COLORS.late}    radius={[4, 4, 0, 0]} name="Late" />
                <Bar dataKey="absent"  fill={ATT_COLORS.absent}  radius={[4, 4, 0, 0]} name="Absent" />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11, color: "var(--text-secondary)", paddingTop: 6 }} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Employee Growth */}
        <div className="card" style={{ padding: "20px 20px 12px" }}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Employee Growth</div>
          <div style={chartSubtitle}>Total headcount at the end of each month (last 6 months)</div>
          {growthData.length === 0 ? (
            <div style={{ height: 200, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-muted)", fontSize: 13 }}>
              No employee data yet
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={growthData} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="empGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%"  stopColor={SERIES[0]} stopOpacity={0.3} />
                    <stop offset="95%" stopColor={SERIES[0]} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke={CHART_GRID} />
                <XAxis dataKey="month" tick={AXIS_TICK} axisLine={false} tickLine={false} />
                <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} allowDecimals={false} width={28} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelStyle={tooltipLabelStyle}
                  itemStyle={tooltipItemStyle}
                  wrapperStyle={tooltipWrapper}
                  cursor={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
                  formatter={(v: number) => [`${v} employee${v === 1 ? "" : "s"}`, "Headcount"]}
                />
                <Area
                  type="monotone"
                  dataKey="employees"
                  stroke={SERIES[0]}
                  fill="url(#empGrad)"
                  strokeWidth={2}
                  dot={{ r: 4, fill: SERIES[0], stroke: CHART_SURFACE, strokeWidth: 2 }}
                  activeDot={{ r: 5, fill: SERIES[0], stroke: CHART_SURFACE, strokeWidth: 2 }}
                  name="Headcount"
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Charts Row 2 */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16, marginBottom: 16 }}>
        {/* Dept breakdown — live */}
        <div className="card" style={{ padding: "20px 20px 12px" }}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Employees by Department</div>
          <div style={chartSubtitle}>Number of active employees in each department</div>
          {departmentData.length === 0 ? (
            <div style={{ height: 200, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-muted)", fontSize: 13 }}>
              No department data
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={Math.max(200, departmentData.length * 34)}>
              <BarChart data={departmentData} layout="vertical" barSize={12} margin={{ right: 28 }}>
                <CartesianGrid stroke={CHART_GRID} horizontal={false} />
                <XAxis type="number" tick={AXIS_TICK} axisLine={false} tickLine={false} allowDecimals={false} />
                <YAxis type="category" dataKey="name" tick={AXIS_TICK} axisLine={false} tickLine={false} width={110} interval={0} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelStyle={tooltipLabelStyle}
                  itemStyle={tooltipItemStyle}
                  wrapperStyle={tooltipWrapper}
                  cursor={{ fill: "rgba(255,255,255,0.04)" }}
                  formatter={(v: number) => [`${v} employee${v === 1 ? "" : "s"}`, "Headcount"]}
                />
                <Bar dataKey="count" fill={SERIES[0]} radius={[0, 4, 4, 0]} name="Headcount">
                  <LabelList dataKey="count" position="right" style={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Leave Pie */}
        <div className="card" style={{ padding: "20px 20px 12px" }}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Leave Distribution</div>
          <div style={chartSubtitle}>All leave requests by type (any status)</div>
          {leaveTypeData.length === 0 ? (
            <div style={{ height: 160, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-muted)", fontSize: 13 }}>
              No leave requests yet
            </div>
          ) : (
            <>
              <div style={{ position: "relative" }}>
                <ResponsiveContainer width="100%" height={170}>
                  <PieChart>
                    <Pie
                      data={leaveTypeData}
                      cx="50%"
                      cy="50%"
                      innerRadius={50}
                      outerRadius={72}
                      dataKey="value"
                      nameKey="name"
                      paddingAngle={leaveTypeData.length > 1 ? 2 : 0}
                      stroke={leaveTypeData.length > 1 ? CHART_SURFACE : "none"}
                      strokeWidth={2}
                    >
                      {leaveTypeData.map((entry) => <Cell key={entry.name} fill={entry.color} />)}
                    </Pie>
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelStyle={tooltipLabelStyle}
                      itemStyle={tooltipItemStyle}
                      wrapperStyle={tooltipWrapper}
                      content={({ active, payload }) => {
                        const p = payload?.[0];
                        if (!active || !p) return null;
                        const v = Number(p.value) || 0;
                        const pct = leaveTotal ? Math.round((v / leaveTotal) * 100) : 0;
                        return (
                          <div style={tooltipStyle}>
                            <div style={tooltipLabelStyle}>{String((p.payload as { name?: string } | undefined)?.name ?? p.name)} leave</div>
                            <div style={tooltipItemStyle}>{v} request{v === 1 ? "" : "s"} ({pct}%)</div>
                          </div>
                        );
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                {/* Centre total */}
                <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
                  <div style={{ fontSize: 22, fontWeight: 700, color: "var(--text-primary)", lineHeight: 1 }}>{leaveTotal}</div>
                  <div style={{ fontSize: 10, color: "var(--text-muted)", marginTop: 4 }}>Total requests</div>
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
                {leaveTypeData.map((d) => (
                  <div key={d.name} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, color: "var(--text-secondary)" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ width: 10, height: 10, borderRadius: 3, background: d.color, display: "inline-block" }} />
                      {d.name}
                    </div>
                    <span style={{ color: "var(--text-primary)" }}>
                      <strong>{d.value}</strong>
                      <span style={{ color: "var(--text-muted)", marginLeft: 6 }}>
                        {leaveTotal ? Math.round((d.value / leaveTotal) * 100) : 0}%
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Pending Leave Requests — Live */}
      <div className="card" style={{ padding: "20px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>
            Pending Leave Requests
            {pendingCount > 0 && (
              <span style={{ marginLeft: 8, fontSize: 11, background: "var(--accent-amber)", color: "#fff", borderRadius: 99, padding: "2px 8px" }}>
                {pendingCount}
              </span>
            )}
          </div>
          {loadingLeaves && <Loader2 size={14} className="animate-spin" color="var(--text-muted)" />}
        </div>

        {loadingLeaves ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: "32px 0", gap: 10, color: "var(--text-muted)" }}>
            <Loader2 size={18} className="animate-spin" />
            <span style={{ fontSize: 13 }}>Loading requests…</span>
          </div>
        ) : pendingLeaves.length === 0 ? (
          <div style={{ textAlign: "center", padding: "32px 0", color: "var(--text-muted)", fontSize: 13, display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
            <CheckCircle2 size={16} color="var(--accent-green)" />
            <span>All leave requests are up to date.</span>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
            {pendingLeaves.map((r, i) => (
              <div
                key={r.id}
                style={{
                  display: "flex", alignItems: "center", justifyContent: "space-between",
                  flexWrap: "wrap", gap: 10,
                  padding: "10px 12px", borderRadius: "var(--radius-sm)",
                  background: i % 2 === 0 ? "rgba(255,255,255,0.015)" : "transparent",
                  opacity: processingId === r.id ? 0.5 : 1,
                  transition: "opacity 0.2s",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <div style={{ width: 32, height: 32, borderRadius: "50%", background: "var(--accent-blue-dim)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 600, color: "var(--accent-blue)" }}>
                    {r.name.split(" ").map((n) => n[0]).join("").slice(0, 2)}
                  </div>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 500 }}>{r.name}</div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{r.type} · {r.date} · {r.days}</div>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    className="btn btn-primary"
                    style={{ padding: "5px 12px", fontSize: 12, gap: 4 }}
                    disabled={processingId === r.id}
                    onClick={() => handleLeaveAction(r.id, "Approved")}
                  >
                    {processingId === r.id ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />}
                    Approve
                  </button>
                  <button
                    className="btn btn-danger"
                    style={{ padding: "5px 12px", fontSize: 12, gap: 4 }}
                    disabled={processingId === r.id}
                    onClick={() => handleLeaveAction(r.id, "Rejected")}
                  >
                    {processingId === r.id ? <Loader2 size={11} className="animate-spin" /> : <X size={11} />}
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
