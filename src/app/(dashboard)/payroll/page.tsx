"use client";
import type { TimestampLike } from "@/types";
import { useState, useEffect } from "react";
import { Download, Plus, FileText, CheckCircle2, X, Loader2, DollarSign } from "lucide-react";
import { useAuthStore } from "@/store/auth.store";
import { formatCurrency, formatPayrollMonth } from "@/lib/utils";
import { generatePayslipPdf, downloadPayslipPdf } from "@/lib/pdfService";
import { toast } from "sonner";
import { db } from "@/lib/firebase";
import {
  collection, onSnapshot, query, orderBy, where,
  addDoc, serverTimestamp, getDocs, doc, setDoc,
} from "firebase/firestore";

/* ─── Types ─── */
type Payslip = {
  id: string;
  month: string;
  basic: number;
  allowances: number;
  bonus: number;
  pf: number;
  tax: number;
  deductions: number;
  net: number;
  status: string;
  employeeId?: string;
  employeeName?: string;
  department?: string;
};

type EmpPayroll = {
  id: string;
  name: string;
  dept: string;
  salary: number;
  status: string;
  month: string;
  basic: number;
  allowances: number;
  bonus: number;
  pf: number;
  tax: number;
  deductions: number;
  net: number;
  employeeId: string;
};

/* ─── Payslip View Modal ─── */
function PayslipModal({ entry, onClose }: { entry: EmpPayroll; onClose: () => void }) {
  return (
    <div style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)",
      display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000,
    }} onClick={onClose}>
      <div className="card" style={{ padding: 32, width: 560, boxShadow: "var(--shadow-lg)", maxHeight: "90vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700 }}>Payslip — {entry.month}</div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>{entry.name} · {entry.dept}</div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-secondary" style={{ gap: 6 }} onClick={() => {
              downloadPayslipPdf({
                employeeId: entry.employeeId,
                employeeName: entry.name,
                department: entry.dept,
                month: entry.month,
                basic: entry.basic,
                allowances: entry.allowances,
                bonus: entry.bonus,
                pf: entry.pf,
                tax: entry.tax,
                deductions: entry.deductions,
                net: entry.net,
                status: entry.status,
              });
              toast.success(`Payslip PDF downloaded for ${entry.name}!`);
            }}>
              <Download size={14} /> Download PDF
            </button>
            <button className="btn btn-ghost" style={{ padding: "6px 8px" }} onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-muted)", marginBottom: 12, letterSpacing: "0.05em", textTransform: "uppercase" }}>Earnings</div>
            {[
              { label: "Basic Salary",  value: formatCurrency(entry.basic) },
              { label: "Allowances",    value: formatCurrency(entry.allowances) },
              { label: "Bonus",         value: formatCurrency(entry.bonus) },
            ].map((item) => (
              <div key={item.label} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
                <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>{item.label}</span>
                <span style={{ fontSize: 13, fontWeight: 500 }}>{item.value}</span>
              </div>
            ))}
            <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 0", marginTop: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Gross Salary</span>
              <span style={{ fontSize: 13, fontWeight: 700, color: "var(--accent-green)" }}>{formatCurrency(entry.basic + entry.allowances + entry.bonus)}</span>
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-muted)", marginBottom: 12, letterSpacing: "0.05em", textTransform: "uppercase" }}>Deductions</div>
            {[
              { label: "Provident Fund", value: formatCurrency(entry.pf) },
              { label: "Income Tax",     value: formatCurrency(entry.tax) },
            ].map((item) => (
              <div key={item.label} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
                <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>{item.label}</span>
                <span style={{ fontSize: 13, fontWeight: 500, color: "var(--accent-red)" }}>- {item.value}</span>
              </div>
            ))}
            <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 0", marginTop: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Total Deductions</span>
              <span style={{ fontSize: 13, fontWeight: 700, color: "var(--accent-red)" }}>- {formatCurrency(entry.deductions)}</span>
            </div>
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 20, padding: "16px 20px", background: "var(--accent-green-dim)", borderRadius: "var(--radius-sm)", border: "1px solid rgba(34,197,94,0.2)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <CheckCircle2 size={18} color="var(--accent-green)" />
            <span style={{ fontSize: 15, fontWeight: 700 }}>Net Salary</span>
          </div>
          <span style={{ fontSize: 22, fontWeight: 800, color: "var(--accent-green)" }}>{formatCurrency(entry.net)}</span>
        </div>
      </div>
    </div>
  );
}

/* ─── Main Page ─── */
export default function PayrollPage() {
  const { role, profile } = useAuthStore();
  const isAdmin = role === "super_admin" || role === "hr_admin";

  /* ── State ── */
  const [viewEntry, setViewEntry] = useState<EmpPayroll | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

  /* Admin: employee payroll from Firestore */
  const [adminPayroll, setAdminPayroll] = useState<EmpPayroll[]>([]);
  const [adminLoading, setAdminLoading] = useState(true);

  /* Employee: own payslips from Firestore */
  const [myPayslips, setMyPayslips] = useState<Payslip[]>([]);
  const [empLoading, setEmpLoading] = useState(true);

  /* ── Admin: load payroll records ── */
  useEffect(() => {
    if (!isAdmin) return;

    // Cache employee info to populate missing names/depts
    const empMap = new Map<string, { name: string; dept: string }>();
    const unsubEmp = onSnapshot(collection(db, "employees"), (empSnap) => {
      empSnap.docs.forEach((d) => {
        const emp = d.data();
        const empId = emp.employeeId || d.id;
        const name = `${emp.firstName || ""} ${emp.lastName || ""}`.trim() || emp.name || emp.displayName;
        const dept = emp.department || "";
        if (empId) empMap.set(empId, { name, dept });
      });
    });

    const q = query(collection(db, "payroll"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(q, (snap) => {
      const rows: EmpPayroll[] = snap.docs.map((d) => {
        const data = d.data();
        const empId = data.employeeId ?? "";
        const empFallback = empMap.get(empId);

        const basic = Number(data.basic ?? 0);
        const allowances = Number(data.allowances ?? 0);
        const bonus = Number(data.bonus ?? 0);
        const gross = basic + allowances + bonus;

        const pf = Number(data.pf ?? 0);
        const tax = Number(data.tax ?? 0);
        const rawDeductions = data.deductions ?? data.totalDeductions;
        const deductions = rawDeductions !== undefined && rawDeductions !== null ? Number(rawDeductions) : (pf + tax);
        const net = data.net !== undefined && data.net !== null ? Number(data.net) : (gross - deductions);

        const resolvedName = (data.employeeName && data.employeeName !== "Unknown")
          ? data.employeeName
          : (empFallback?.name || "Employee");

        const resolvedDept = (data.department && data.department !== "—")
          ? data.department
          : (empFallback?.dept || "General");

        return {
          id:          d.id,
          name:        resolvedName,
          dept:        resolvedDept,
          salary:      basic,
          status:      data.status        ?? "Draft",
          month:       formatPayrollMonth(data.month, data.year),
          basic,
          allowances,
          bonus,
          pf,
          tax,
          deductions,
          net,
          employeeId:  empId,
        };
      });
      setAdminPayroll(rows);
      setAdminLoading(false);
    }, () => setAdminLoading(false));

    return () => {
      unsub();
      unsubEmp();
    };
  }, [isAdmin]);

  /* ── Employee: load own payslips from payroll collection ── */
  useEffect(() => {
    if (isAdmin || !profile?.employeeId) return;
    const q = query(
      collection(db, "payroll"),
      where("employeeId", "==", profile.employeeId)
    );
    const unsub = onSnapshot(q, (snap) => {
      const rows: (Payslip & { rawCreatedAt?: TimestampLike | null })[] = snap.docs.map((d) => {
        const data = d.data();
        const basic = Number(data.basic ?? 0);
        const allowances = Number(data.allowances ?? 0);
        const bonus = Number(data.bonus ?? 0);
        const gross = basic + allowances + bonus;

        const pf = Number(data.pf ?? 0);
        const tax = Number(data.tax ?? 0);
        const rawDeductions = data.deductions ?? data.totalDeductions;
        const deductions = rawDeductions !== undefined && rawDeductions !== null ? Number(rawDeductions) : (pf + tax);
        const net = data.net !== undefined && data.net !== null ? Number(data.net) : (gross - deductions);

        return {
          id:           d.id,
          month:        formatPayrollMonth(data.month, data.year),
          basic,
          allowances,
          bonus,
          pf,
          tax,
          deductions,
          net,
          status:       data.status      ?? "Generated",
          employeeId:   data.employeeId  ?? "",
          employeeName: data.employeeName || profile?.displayName || "Employee",
          department:   data.department || profile?.department || "General",
          rawCreatedAt: data.createdAt,
        };
      });
      rows.sort((a, b) => {
        const aTime = a.rawCreatedAt?.toMillis?.() || (a.rawCreatedAt?.seconds ? a.rawCreatedAt.seconds * 1000 : 0);
        const bTime = b.rawCreatedAt?.toMillis?.() || (b.rawCreatedAt?.seconds ? b.rawCreatedAt.seconds * 1000 : 0);
        return bTime - aTime;
      });
      setMyPayslips(rows);
      setEmpLoading(false);
    }, () => setEmpLoading(false));
    return () => unsub();
  }, [isAdmin, profile?.employeeId, profile?.displayName, profile?.department]);

  /* ── Generate payroll for ALL active employees (admin) ── */
  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const now = new Date();
      const monthLabel = now.toLocaleString("default", { month: "long", year: "numeric" });

      // Fetch all active employees
      const empSnap = await getDocs(query(collection(db, "employees"), where("status", "==", "Active")));
      if (empSnap.empty) {
        toast.error("No active employees found. Add employees first.");
        setGenerating(false);
        return;
      }

      // Check if payroll already generated for this month
      const existingSnap = await getDocs(query(
        collection(db, "payroll"),
        where("month", "==", monthLabel)
      ));
      const existingMap: Record<string, string> = {};
      existingSnap.docs.forEach((d) => {
        existingMap[d.data().employeeId] = d.id;
      });

      let generated = 0;
      for (const empDoc of empSnap.docs) {
        const emp = empDoc.data();
        const empId = emp.employeeId ?? empDoc.id;
        const existingDocId = existingMap[empId];

        const basic       = Number(emp.salary ?? 0);
        const allowances  = 0;
        const bonus       = 0;
        const pf          = 0;
        const tax         = 0;
        const deductions  = 0;
        const net         = basic;
        const empName     = `${emp.firstName ?? ""} ${emp.lastName ?? ""}`.trim() || emp.name || "Employee";
        const empDept     = emp.department ?? "General";

        const payload = {
          employeeId:   empId,
          employeeName: empName,
          department:   empDept,
          month:        monthLabel,
          basic, allowances, bonus, pf, tax, deductions, net,
          status:       "Generated",
          companyId:    profile?.companyId ?? "default",
          createdBy:    profile?.displayName ?? "Admin",
          createdAt:    serverTimestamp(),
        };

        if (existingDocId) {
          await setDoc(doc(db, "payroll", existingDocId), payload);
        } else {
          await addDoc(collection(db, "payroll"), payload);
        }

        // Auto-create document in Documents collection under Payslips (folderId: "3") with real PDF binary
        const pdfResult = generatePayslipPdf({
          employeeId: empId,
          employeeName: empName,
          department: empDept,
          designation: emp.designation || "Employee",
          month: monthLabel,
          basic, allowances, bonus, pf, tax, deductions, net,
          status: "Generated",
        });

        const docDocId = `payslip_${empId}_${now.getFullYear()}_${now.getMonth() + 1}`;
        await setDoc(doc(db, "documents", docDocId), {
          name: `Payslip - ${empName} - ${monthLabel}.pdf`,
          type: "pdf",
          size: pdfResult.size,
          dataUrl: pdfResult.dataUrl,
          fileData: pdfResult.dataUrl,
          url: pdfResult.dataUrl,
          uploader: profile?.displayName || "Admin",
          date: new Date().toISOString().split("T")[0],
          dept: empDept,
          tags: ["payroll", "payslip", monthLabel.toLowerCase().replace(" ", "-")],
          folderId: "3",
          pinned: false,
          favorite: false,
          companyId: profile?.companyId ?? "default",
          employeeId: empId,
          createdAt: serverTimestamp(),
        }).catch(() => {});

        generated++;
      }

      if (generated === 0) {
        toast.info(`Payroll for ${monthLabel} already generated for all employees.`);
      } else {
        toast.success(`Payroll generated/updated for ${generated} employee${generated > 1 ? "s" : ""} — ${monthLabel}`);
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to generate payroll. Please try again.");
    } finally {
      setGenerating(false);
    }
  };

  /* ── Stats ── */
  const totalPayroll   = adminPayroll.reduce((s, e) => s + e.net, 0);
  const generatedCount = adminPayroll.length;
  const paidCount      = adminPayroll.filter((e) => e.status === "Paid").length;
  const pendingCount   = adminPayroll.filter((e) => e.status !== "Paid").length;

  const selectedSlip = myPayslips.find((p) => p.id === selectedId) ?? myPayslips[0];

  return (
    <div className="page-container">
      {viewEntry && <PayslipModal entry={viewEntry} onClose={() => setViewEntry(null)} />}

      <div className="page-header">
        <div>
          <h1 className="page-title">Payroll</h1>
          <p className="page-subtitle">{isAdmin ? "Generate and manage employee payslips" : "View your salary details and payslip history"}</p>
        </div>
        {isAdmin && (
          <button id="payroll-generate" className="btn btn-primary" style={{ gap: 6 }} onClick={handleGenerate} disabled={generating}>
            {generating ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
            {generating ? "Generating…" : "Generate Payroll"}
          </button>
        )}
      </div>

      {/* ── Admin View ── */}
      {isAdmin && (
        <>
          {/* Stats */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginBottom: 24 }}>
            {[
              { label: "Total Payroll", value: formatCurrency(totalPayroll), sub: "this cycle",      color: "var(--accent-purple)" },
              { label: "Generated",     value: String(generatedCount),       sub: "payslips",        color: "var(--accent-blue)"   },
              { label: "Paid",          value: String(paidCount),            sub: `of ${generatedCount} payslips`, color: "var(--accent-green)"  },
              { label: "Pending",       value: String(pendingCount),         sub: "to disburse",     color: "var(--accent-amber)"  },
            ].map((s) => (
              <div key={s.label} className="card" style={{ padding: "14px 18px" }}>
                <div style={{ fontSize: 22, fontWeight: 700, color: s.color, marginBottom: 4 }}>{s.value}</div>
                <div style={{ fontSize: 12, fontWeight: 500, color: "var(--text-secondary)", marginBottom: 2 }}>{s.label}</div>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{s.sub}</div>
              </div>
            ))}
          </div>

          {adminLoading ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: "48px 0", gap: 10, color: "var(--text-muted)" }}>
              <Loader2 size={18} className="animate-spin" />
              <span style={{ fontSize: 13 }}>Loading payroll…</span>
            </div>
          ) : adminPayroll.length === 0 ? (
            <div style={{ textAlign: "center", padding: "64px 0", color: "var(--text-muted)" }}>
              <DollarSign size={40} style={{ margin: "0 auto 12px", opacity: 0.3 }} />
              <p style={{ fontSize: 14 }}>No payroll records yet. Click &quot;Generate Payroll&quot; to create one.</p>
            </div>
          ) : (
            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>Employee</th><th>Department</th><th>Month</th><th>Net Salary</th><th>Status</th><th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {adminPayroll.map((e) => (
                    <tr key={e.id}>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <div style={{ width: 30, height: 30, borderRadius: "50%", background: "var(--accent-blue-dim)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 600, color: "var(--accent-blue)" }}>
                            {e.name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()}
                          </div>
                          <span style={{ fontWeight: 500, fontSize: 13 }}>{e.name}</span>
                        </div>
                      </td>
                      <td style={{ fontSize: 13, color: "var(--text-secondary)" }}>{e.dept}</td>
                      <td style={{ fontSize: 13, color: "var(--text-secondary)" }}>{e.month}</td>
                      <td style={{ fontWeight: 600 }}>{formatCurrency(e.net)}</td>
                      <td>
                        <span className="badge" style={{
                          background: e.status === "Paid" ? "var(--accent-green-dim)" : e.status === "Generated" ? "var(--accent-blue-dim)" : "rgba(255,255,255,0.06)",
                          color: e.status === "Paid" ? "var(--accent-green)" : e.status === "Generated" ? "var(--accent-blue)" : "var(--text-muted)",
                        }}>{e.status}</span>
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button className="btn btn-ghost" style={{ padding: "4px 8px", fontSize: 12, gap: 4 }} onClick={() => setViewEntry(e)}>
                            <FileText size={12} /> View
                          </button>
                          <button className="btn btn-ghost" style={{ padding: "4px 8px", fontSize: 12, gap: 4 }} onClick={() => {
                            downloadPayslipPdf({
                              employeeId: e.employeeId,
                              employeeName: e.name,
                              department: e.dept,
                              month: e.month,
                              basic: e.basic,
                              allowances: e.allowances,
                              bonus: e.bonus,
                              pf: e.pf,
                              tax: e.tax,
                              deductions: e.deductions,
                              net: e.net,
                              status: e.status,
                            });
                            toast.success(`Payslip PDF for ${e.name} downloaded!`);
                          }}>
                            <Download size={12} /> PDF
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* ── Employee View ── */}
      {!isAdmin && (
        <>
          {empLoading ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: "48px 0", gap: 10, color: "var(--text-muted)" }}>
              <Loader2 size={18} className="animate-spin" />
              <span style={{ fontSize: 13 }}>Loading payslips…</span>
            </div>
          ) : myPayslips.length === 0 ? (
            <div style={{ textAlign: "center", padding: "64px 0", color: "var(--text-muted)" }}>
              <DollarSign size={40} style={{ margin: "0 auto 12px", opacity: 0.3 }} />
              <p style={{ fontSize: 14 }}>No payslips available yet. Your HR will generate them each month.</p>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              {/* History list */}
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 10 }}>Payslip History</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {myPayslips.map((p) => (
                    <button key={p.id} onClick={() => setSelectedId(p.id)} style={{
                      display: "flex", justifyContent: "space-between", alignItems: "center",
                      padding: "12px 14px", borderRadius: "var(--radius-sm)", cursor: "pointer",
                      background: (selectedId ?? myPayslips[0]?.id) === p.id ? "var(--accent-blue-dim)" : "var(--bg-secondary)",
                      border: `1px solid ${(selectedId ?? myPayslips[0]?.id) === p.id ? "rgba(59,130,246,0.3)" : "var(--border)"}`,
                      transition: "all 0.15s", textAlign: "left",
                    }}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 500, color: "var(--text-primary)" }}>{p.month}</div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{formatCurrency(p.net)} net</div>
                      </div>
                      <span className="badge badge-green" style={{ fontSize: 10 }}>{p.status}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Payslip detail */}
              {selectedSlip && (
                <div className="card" style={{ padding: 28 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
                    <div>
                      <div style={{ fontSize: 16, fontWeight: 700 }}>Payslip — {selectedSlip.month}</div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>Generated by HR · Credited on 1st</div>
                    </div>
                    <button id="payslip-download" className="btn btn-secondary" style={{ gap: 6 }} onClick={() => {
                      downloadPayslipPdf({
                        employeeId: selectedSlip.employeeId || profile?.employeeId || "EMP",
                        employeeName: selectedSlip.employeeName || profile?.displayName || "Employee",
                        department: selectedSlip.department || profile?.department || "General",
                        month: selectedSlip.month,
                        basic: selectedSlip.basic,
                        allowances: selectedSlip.allowances,
                        bonus: selectedSlip.bonus,
                        pf: selectedSlip.pf,
                        tax: selectedSlip.tax,
                        deductions: selectedSlip.deductions,
                        net: selectedSlip.net,
                        status: selectedSlip.status,
                      });
                      toast.success(`Payslip PDF for ${selectedSlip.month} downloaded!`);
                    }}>
                      <Download size={14} /> Download PDF
                    </button>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-muted)", marginBottom: 12, letterSpacing: "0.05em", textTransform: "uppercase" }}>Earnings</div>
                      {[
                        { label: "Basic Salary",  value: formatCurrency(selectedSlip.basic) },
                        { label: "Allowances",    value: formatCurrency(selectedSlip.allowances) },
                        { label: "Bonus",         value: formatCurrency(selectedSlip.bonus) },
                      ].map((item) => (
                        <div key={item.label} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
                          <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>{item.label}</span>
                          <span style={{ fontSize: 13, fontWeight: 500 }}>{item.value}</span>
                        </div>
                      ))}
                      <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 0", marginTop: 4 }}>
                        <span style={{ fontSize: 13, fontWeight: 600 }}>Gross Salary</span>
                        <span style={{ fontSize: 13, fontWeight: 700, color: "var(--accent-green)" }}>{formatCurrency(selectedSlip.basic + selectedSlip.allowances + selectedSlip.bonus)}</span>
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-muted)", marginBottom: 12, letterSpacing: "0.05em", textTransform: "uppercase" }}>Deductions</div>
                      {[
                        { label: "Provident Fund", value: formatCurrency(selectedSlip.pf) },
                        { label: "Income Tax",     value: formatCurrency(selectedSlip.tax) },
                      ].map((item) => (
                        <div key={item.label} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
                          <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>{item.label}</span>
                          <span style={{ fontSize: 13, fontWeight: 500, color: "var(--accent-red)" }}>- {item.value}</span>
                        </div>
                      ))}
                      <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 0", marginTop: 4 }}>
                        <span style={{ fontSize: 13, fontWeight: 600 }}>Total Deductions</span>
                        <span style={{ fontSize: 13, fontWeight: 700, color: "var(--accent-red)" }}>- {formatCurrency(selectedSlip.deductions)}</span>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 20, padding: "16px 20px", background: "var(--accent-green-dim)", borderRadius: "var(--radius-sm)", border: "1px solid rgba(34,197,94,0.2)" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <CheckCircle2 size={18} color="var(--accent-green)" />
                      <span style={{ fontSize: 15, fontWeight: 700 }}>Net Salary</span>
                    </div>
                    <span style={{ fontSize: 22, fontWeight: 800, color: "var(--accent-green)" }}>{formatCurrency(selectedSlip.net)}</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
