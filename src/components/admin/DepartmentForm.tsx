"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";

const FIELDS = [
  ["department_code", "Code", true],
  ["department_name", "Name", true],
  ["college", "College", true],
  ["office_location", "Office location", false],
] as const;

export function DepartmentForm({ departmentId }: { departmentId?: string }) {
  const router = useRouter();
  const [form, setForm] = useState<any>({ department_code: "", department_name: "", college: "", office_location: "", is_active: true });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!departmentId) return;
    createClient().from("departments").select("*").eq("id", departmentId).single()
      .then(({ data }: any) => data && setForm({ ...data, office_location: data.office_location ?? "" }));
  }, [departmentId]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    const row: any = { ...Object.fromEntries(FIELDS.map(([k]) => [k, form[k] || null])), is_active: form.is_active };
    const supabase = createClient();
    const { error } = departmentId
      ? await supabase.from("departments").update(row).eq("id", departmentId)
      : await supabase.from("departments").insert({ ...row, id: crypto.randomUUID() });
    setSaving(false);
    if (error) return setError(error.message);
    router.push("/admin/departments");
  };

  return (
    <DashboardLayout>
      <Card className="max-w-xl mx-auto">
        <CardHeader><CardTitle>{departmentId ? "Edit Department" : "Add Department"}</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            {FIELDS.map(([k, label, required]) => (
              <div key={k} className="space-y-2"><Label>{label}</Label><Input required={required} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></div>
            ))}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} /> Active</label>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save"}</Button>
              <Button type="button" variant="outline" onClick={() => router.push("/admin/departments")}>Cancel</Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </DashboardLayout>
  );
}
