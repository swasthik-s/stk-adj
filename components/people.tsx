"use client";

import { useMemo, useState } from "react";
import { CalendarDays, Check, Loader2, RefreshCw, Save, UserPlus, X } from "lucide-react";
import { toast } from "sonner";

import { ErpGate, useOpsStatus } from "@/components/erp-shared";
import { DataTable, useIntel } from "@/components/intel-shared";
import { Field, Notice, SectionCard, StatCard } from "@/components/ui-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage, formatCurrency, formatNumber } from "@/lib/api";
import { erpSend } from "@/lib/erp";
import { LEAVE_KINDS, OPS_TABLES } from "@/lib/ops";
import type { Employee, LeaveRow } from "@/lib/ops";
import type { Row } from "@/lib/intel";

export default function PeopleWorkspace() {
  const { status, error, busy, migrating, migrate } = useOpsStatus();
  const ready = Boolean(status?.schema_ready);

  const employees = useIntel<{ rows: Employee[]; total: number }>(
    ready ? "/api/ops/employees" : null,
  );
  const leave = useIntel<{ rows: LeaveRow[]; total: number }>(ready ? "/api/ops/leave" : null);

  const [saving, setSaving] = useState(false);
  const [number, setNumber] = useState("");
  const [fullName, setFullName] = useState("");
  const [branch, setBranch] = useState("OUT-001");
  const [jobTitle, setJobTitle] = useState("");
  const [salary, setSalary] = useState("");
  const [hireDate, setHireDate] = useState("");

  const [employeeId, setEmployeeId] = useState("");
  const [leaveKind, setLeaveKind] = useState("annual");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [note, setNote] = useState("");

  const payroll = useMemo(
    () => (employees.data?.rows ?? []).reduce((total, row) => total + Number(row.salary ?? 0), 0),
    [employees.data],
  );
  const pending = useMemo(
    () => (leave.data?.rows ?? []).filter((row) => row.status === "pending").length,
    [leave.data],
  );

  async function run(action: () => Promise<unknown>, done: string) {
    setSaving(true);
    try {
      await action();
      toast.success(done);
      await Promise.all([employees.reload(), leave.reload()]);
      return true;
    } catch (failure) {
      toast.error(errorMessage(failure, "The record was not saved."));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveEmployee() {
    if (!fullName.trim()) {
      toast.error("Enter the full name.");
      return;
    }
    const ok = await run(
      () =>
        erpSend("/api/ops/employees", {
          employee_number: number.trim() || undefined,
          full_name: fullName.trim(),
          branch_code: branch.trim().toUpperCase(),
          job_title: jobTitle.trim() || undefined,
          salary: Number(salary) || 0,
          hire_date: hireDate || undefined,
        }),
      "Employee saved.",
    );
    if (ok) {
      setNumber("");
      setFullName("");
      setJobTitle("");
      setSalary("");
      setHireDate("");
    }
  }

  async function saveLeave() {
    if (!employeeId || !start || !end) {
      toast.error("Choose an employee and both dates.");
      return;
    }
    const ok = await run(
      () =>
        erpSend("/api/ops/leave", {
          employee_id: employeeId,
          kind: leaveKind,
          start_date: start,
          end_date: end,
          note: note.trim() || undefined,
        }),
      "Leave request saved.",
    );
    if (ok) {
      setStart("");
      setEnd("");
      setNote("");
    }
  }

  async function setLeaveStatus(id: string, next: string) {
    await run(
      () => erpSend(`/api/ops/leave/${id}`, { status: next }, "PATCH"),
      `Leave ${next}.`,
    );
  }

  return (
    <SectionCard
      title="People"
      description="The staff record and the leave register for this outlet. Salary is the monthly figure used for the payroll total; no payment is made from this screen."
      actions={
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            void employees.reload();
            void leave.reload();
          }}
        >
          {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          Refresh
        </Button>
      }
    >
      <ErpGate
        status={status}
        error={error}
        busy={busy}
        needs={OPS_TABLES}
        onMigrate={migrate}
        migrating={migrating}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard
            label="Active employees"
            value={formatNumber(
              (employees.data?.rows ?? []).filter((row) => row.status === "active").length,
            )}
          />
          <StatCard label="Monthly salary" value={formatCurrency(payroll)} />
          <StatCard label="Leave to decide" value={formatNumber(pending)} />
        </div>

        <Tabs defaultValue="employees">
          <TabsList>
            <TabsTrigger value="employees">Employees</TabsTrigger>
            <TabsTrigger value="leave">Leave</TabsTrigger>
          </TabsList>

          <TabsContent value="employees" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <Field label="Number">
                <Input
                  value={number}
                  onChange={(event) => setNumber(event.target.value)}
                  placeholder="EMP-014"
                  className="h-8 w-28 text-xs"
                />
              </Field>
              <Field label="Full name" className="min-w-48">
                <Input
                  value={fullName}
                  onChange={(event) => setFullName(event.target.value)}
                  className="h-8 w-full text-xs"
                />
              </Field>
              <Field label="Branch">
                <Input
                  value={branch}
                  onChange={(event) => setBranch(event.target.value.toUpperCase())}
                  className="h-8 w-28 text-xs"
                />
              </Field>
              <Field label="Job title">
                <Input
                  value={jobTitle}
                  onChange={(event) => setJobTitle(event.target.value)}
                  className="h-8 w-36 text-xs"
                />
              </Field>
              <Field label="Salary">
                <Input
                  value={salary}
                  inputMode="decimal"
                  onChange={(event) => setSalary(event.target.value)}
                  className="h-8 w-24 text-xs"
                />
              </Field>
              <Field label="Hired on">
                <Input
                  type="date"
                  value={hireDate}
                  onChange={(event) => setHireDate(event.target.value)}
                  className="h-8 w-40 text-xs"
                />
              </Field>
              <Button size="sm" onClick={saveEmployee} disabled={saving}>
                {saving ? <Loader2 className="animate-spin" /> : <UserPlus />}
                Save employee
              </Button>
            </div>
            <DataTable
              rows={(employees.data?.rows ?? []) as unknown as Row[]}
              empty="No employee record yet."
              columns={[
                { key: "employee_number", label: "Number" },
                { key: "full_name", label: "Name" },
                { key: "branch_code", label: "Branch" },
                { key: "job_title", label: "Job" },
                { key: "hire_date", label: "Hired" },
                { key: "salary", label: "Salary", numeric: true, render: (row) => formatCurrency(row.salary) },
                { key: "status", label: "Status" },
              ]}
            />
          </TabsContent>

          <TabsContent value="leave" className="space-y-4 pt-3">
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <Field label="Employee" className="min-w-52">
                <select
                  aria-label="Employee"
                  value={employeeId}
                  onChange={(event) => setEmployeeId(event.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs"
                >
                  <option value="">Choose an employee</option>
                  {(employees.data?.rows ?? []).map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.employee_number} · {row.full_name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Kind">
                <select
                  aria-label="Leave kind"
                  value={leaveKind}
                  onChange={(event) => setLeaveKind(event.target.value)}
                  className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
                >
                  {LEAVE_KINDS.map((entry) => (
                    <option key={entry} value={entry}>
                      {entry}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="From">
                <Input
                  type="date"
                  value={start}
                  onChange={(event) => setStart(event.target.value)}
                  className="h-8 w-40 text-xs"
                />
              </Field>
              <Field label="To">
                <Input
                  type="date"
                  value={end}
                  onChange={(event) => setEnd(event.target.value)}
                  className="h-8 w-40 text-xs"
                />
              </Field>
              <Field label="Note" className="min-w-40">
                <Input
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  className="h-8 w-40 text-xs"
                />
              </Field>
              <Button size="sm" onClick={saveLeave} disabled={saving}>
                {saving ? <Loader2 className="animate-spin" /> : <Save />}
                Request leave
              </Button>
            </div>
            <DataTable
              rows={(leave.data?.rows ?? []) as unknown as Row[]}
              empty="No leave request yet."
              columns={[
                { key: "full_name", label: "Employee" },
                { key: "kind", label: "Kind" },
                { key: "start_date", label: "From" },
                { key: "end_date", label: "To" },
                { key: "days", label: "Days", numeric: true },
                {
                  key: "status",
                  label: "Status",
                  render: (row) => (
                    <Badge
                      variant="outline"
                      className={
                        String(row.status) === "approved"
                          ? "border-success/40 bg-success/10 text-success"
                          : String(row.status) === "refused"
                            ? "border-destructive/40 bg-destructive/10 text-destructive"
                            : "border-warning/40 bg-warning/10 text-warning"
                      }
                    >
                      {String(row.status ?? "")}
                    </Badge>
                  ),
                },
                {
                  key: "id",
                  label: "Decide",
                  render: (row) => (
                    <span className="flex gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2"
                        onClick={() => void setLeaveStatus(String(row.id), "approved")}
                      >
                        <Check className="size-3" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2"
                        onClick={() => void setLeaveStatus(String(row.id), "refused")}
                      >
                        <X className="size-3" />
                      </Button>
                    </span>
                  ),
                },
              ]}
            />
            <Notice tone="info" title="Leave rule">
              A new request that touches a date of an existing request for the same employee is
              refused, so one person is never counted twice.
            </Notice>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <CalendarDays className="size-4" />
              The day count includes the first and the last day.
            </div>
          </TabsContent>
        </Tabs>
      </ErpGate>
    </SectionCard>
  );
}
