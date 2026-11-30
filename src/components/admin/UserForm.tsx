"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import { formatStudentId, getRoleLabel, splitFullName, STUDENT_ID_PATTERN } from "@/lib/utils";

const ROLES = ["student", "department_chair", "college_dean", "university_registrar", "system_admin"];
const OFFICES = ["Office of the University Registrar", "Information Technology Services"];
const selectCls = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";
const empty = { first: "", middle: "", last: "", email: "", role: "student", student_id: "", college: "", department_id: "", course_id: "", is_active: true };

function Field({ label, hint, children, className }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`space-y-1.5 ${className || ""}`}>
      <Label>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

// shortcut: inserts a profile row only (no auth user), wire to an auth admin API when using real Supabase
export function UserForm({ userId }: { userId?: string }) {
  const router = useRouter();
  const [form, setForm] = useState<any>(empty);
  const [depts, setDepts] = useState<any[]>([]);
  const [courses, setCourses] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const sb = createClient();
    Promise.all([
      sb.from("departments").select("*").eq("is_active", true),
      sb.from("courses").select("*").eq("is_active", true),
      userId ? sb.from("profiles").select("*").eq("id", userId).single() : Promise.resolve({ data: null }),
    ]).then(([d, c, p]: any[]) => {
      setDepts(d.data || []);
      setCourses(c.data || []);
      const u = p.data;
      if (!u) return;
      const n = splitFullName(u.full_name);
      setForm({
        ...empty, ...n,
        email: u.email, role: u.role, student_id: u.student_id ?? "", college: u.college ?? "", department_id: u.department_id ?? "",
        course_id: (c.data || []).find((x: any) => x.course_name === u.program)?.id ?? "", is_active: u.is_active,
      });
    });
  }, [userId]);

  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));
  const colleges = Array.from(new Set(depts.map((d) => d.college))).sort();
  const isOffice = form.role === "university_registrar" || form.role === "system_admin";
  const collegeDepts = depts.filter((d) => d.college === form.college);
  const collegeCourses = courses.filter((c) => collegeDepts.some((d) => d.id === c.department_id));

  const changeRole = (role: string) => setForm((f: any) => ({ ...f, role, college: "", department_id: "", course_id: "", student_id: "" }));
  const changeCollege = (college: string) => setForm((f: any) => ({ ...f, college, department_id: "", course_id: "" }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const isStudent = form.role === "student";
    const sid = form.student_id.trim();
    if (isStudent && !STUDENT_ID_PATTERN.test(sid)) return setError("Student ID must look like 00-0000.");
    if (isStudent && !form.course_id) return setError("Choose a course.");
    if (form.role === "department_chair" && !form.department_id) return setError("Choose a department.");
    setSaving(true);
    const sb = createClient();
    if (isStudent) {
      const { data: dup } = await sb.from("profiles").select("id").eq("student_id", sid);
      if ((dup || []).some((p: any) => p.id !== userId)) { setSaving(false); return setError(`Student ID ${sid} is already in use.`); }
    }
    const course = courses.find((c) => c.id === form.course_id);
    const row = {
      full_name: [form.first, form.middle, form.last].map((s: string) => s.trim()).filter(Boolean).join(" "),
      email: form.email.trim(), role: form.role, college: form.college || null, is_active: form.is_active,
      student_id: isStudent ? sid : null, program: isStudent ? course?.course_name : null,
      department_id: isStudent ? course?.department_id : form.department_id || null,
    };
    const { error } = userId
      ? await sb.from("profiles").update(row).eq("id", userId)
      : await sb.from("profiles").insert({ ...row, id: crypto.randomUUID(), created_at: new Date().toISOString() });
    setSaving(false);
    if (error) return setError((error as any).code === "23505" ? `Student ID ${sid} is already in use.` : error.message);
    router.push("/admin/users");
  };

  return (
    <DashboardLayout>
      <Card className="max-w-2xl mx-auto">
        <CardHeader>
          <CardTitle>{userId ? "Edit User" : "Add User"}</CardTitle>
          <CardDescription>Fields change with the role you pick.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-6">
            <fieldset className="space-y-4">
              <legend className="text-sm font-semibold mb-3">Identity</legend>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="First name"><Input required value={form.first} onChange={(e) => set("first", e.target.value)} /></Field>
                <Field label="Middle name" hint="Optional"><Input value={form.middle} onChange={(e) => set("middle", e.target.value)} /></Field>
                <Field label="Last name"><Input required value={form.last} onChange={(e) => set("last", e.target.value)} /></Field>
              </div>
              <Field label="Email"><Input required type="email" value={form.email} onChange={(e) => set("email", e.target.value)} /></Field>
            </fieldset>

            <fieldset className="space-y-4">
              <legend className="text-sm font-semibold mb-3">Role and affiliation</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Role">
                  <select className={selectCls} value={form.role} onChange={(e) => changeRole(e.target.value)}>
                    {ROLES.map((r) => <option key={r} value={r}>{getRoleLabel(r)}</option>)}
                  </select>
                </Field>
                {form.role === "student" && (
                  <Field label="Student ID" hint="Format 00-0000 (year + number). Must be unique.">
                    <Input required inputMode="numeric" pattern="\d{2}-\d{4}" title="Format: 00-0000" maxLength={7} value={form.student_id} onChange={(e) => set("student_id", formatStudentId(e.target.value))} placeholder="24-0001" />
                  </Field>
                )}
                <Field label={isOffice ? "Office" : "College"}>
                  <select className={selectCls} required value={form.college} onChange={(e) => changeCollege(e.target.value)}>
                    <option value="">Select {isOffice ? "office" : "college"}</option>
                    {(isOffice ? OFFICES : colleges).map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </Field>
                {form.role === "department_chair" && (
                  <Field label="Department">
                    <select className={selectCls} required disabled={!form.college} value={form.department_id} onChange={(e) => set("department_id", e.target.value)}>
                      <option value="">{form.college ? "Select department" : "Pick a college first"}</option>
                      {collegeDepts.map((d) => <option key={d.id} value={d.id}>{d.department_name}</option>)}
                    </select>
                  </Field>
                )}
                {form.role === "student" && (
                  <Field label="Course">
                    <select className={selectCls} required disabled={!form.college} value={form.course_id} onChange={(e) => set("course_id", e.target.value)}>
                      <option value="">{form.college ? "Select course" : "Pick a college first"}</option>
                      {collegeCourses.map((c) => <option key={c.id} value={c.id}>{c.course_code} — {c.course_name}</option>)}
                    </select>
                  </Field>
                )}
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={(e) => set("is_active", e.target.checked)} /> Account is active</label>
            </fieldset>

            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save"}</Button>
              <Button type="button" variant="outline" onClick={() => router.push("/admin/users")}>Cancel</Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </DashboardLayout>
  );
}
