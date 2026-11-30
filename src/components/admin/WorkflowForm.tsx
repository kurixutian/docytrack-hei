"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import { getRoleLabel } from "@/lib/utils";
import { Plus, Trash2 } from "lucide-react";

const ROLES = ["department_chair", "college_dean", "university_registrar"];
const selectCls = "h-10 w-full rounded-md border bg-background px-3 text-sm";
const blankStep = () => ({ step_name: "", assigned_role: "department_chair", expected_duration_days: 2, actions: "receive, return" });

// shortcut: no department per step, add when workflows need it
export function WorkflowForm({ workflowId }: { workflowId?: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [typeId, setTypeId] = useState("");
  const [active, setActive] = useState(true);
  const [steps, setSteps] = useState<any[]>([blankStep()]);
  const [types, setTypes] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    supabase.from("document_types").select("*").then(({ data }: any) => setTypes(data || []));
    if (!workflowId) return;
    supabase.from("workflow_templates").select("*, workflow_steps(*)").eq("id", workflowId).single()
      .then(({ data }: any) => {
        if (!data) return;
        setName(data.name);
        setTypeId(data.document_type_id || "");
        setActive(data.is_active);
        setSteps([...(data.workflow_steps || [])].sort((a: any, b: any) => a.step_order - b.step_order).map((s: any) => ({
          step_name: s.step_name, assigned_role: s.assigned_role, expected_duration_days: s.expected_duration_days ?? 0,
          actions: (Array.isArray(s.allowed_actions) ? s.allowed_actions : Object.keys(s.allowed_actions || {})).join(", "),
        })));
      });
  }, [workflowId]);

  const setStep = (i: number, k: string, v: any) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    const supabase = createClient();
    const id = workflowId || crypto.randomUUID();
    const template = { name, document_type_id: typeId || null, is_active: active };
    const res = workflowId
      ? await supabase.from("workflow_templates").update(template).eq("id", id)
      : await supabase.from("workflow_templates").insert({ ...template, id, version: 1 });
    if (res.error) { setSaving(false); return setError(res.error.message); }
    const { data: oldSteps } = workflowId ? await supabase.from("workflow_steps").select("id").eq("workflow_id", id) : { data: [] };
    const rows = steps.map((s, i) => ({
      id: crypto.randomUUID(), workflow_id: id, step_order: i + 1, step_name: s.step_name, assigned_role: s.assigned_role,
      assigned_department_id: null, expected_duration_days: Number(s.expected_duration_days) || null,
      allowed_actions: s.actions.split(",").map((a: string) => a.trim()).filter(Boolean),
    }));
    const { error } = await supabase.from("workflow_steps").insert(rows);
    // Old steps go only after the new ones are saved, so a failed save never leaves a workflow empty
    if (!error && oldSteps?.length) await supabase.from("workflow_steps").delete().in("id", oldSteps.map((s: any) => s.id));
    setSaving(false);
    if (error) return setError(error.message);
    router.push("/admin/workflows");
  };

  return (
    <DashboardLayout>
      <Card className="max-w-3xl mx-auto">
        <CardHeader><CardTitle>{workflowId ? "Edit Workflow" : "Create Workflow"}</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-2"><Label>Name</Label><Input required value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="space-y-2">
              <Label>Document type</Label>
              <select className={selectCls} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                <option value="">— None —</option>
                {types.map((t) => <option key={t.id} value={t.id}>{t.type_name}</option>)}
              </select>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active</label>
            <div className="space-y-3">
              <Label>Steps</Label>
              {steps.map((s, i) => (
                <div key={i} className="grid gap-2 rounded-md border p-3 sm:grid-cols-2">
                  <Input required placeholder={`Step ${i + 1} name`} value={s.step_name} onChange={(e) => setStep(i, "step_name", e.target.value)} />
                  <select className={selectCls} value={s.assigned_role} onChange={(e) => setStep(i, "assigned_role", e.target.value)}>
                    {ROLES.map((r) => <option key={r} value={r}>{getRoleLabel(r)}</option>)}
                  </select>
                  <Input type="number" min={0} placeholder="Days" value={s.expected_duration_days} onChange={(e) => setStep(i, "expected_duration_days", e.target.value)} />
                  <Input placeholder="Actions, comma separated" value={s.actions} onChange={(e) => setStep(i, "actions", e.target.value)} />
                  {steps.length > 1 && (
                    <Button type="button" variant="ghost" size="sm" className="text-destructive sm:col-span-2 justify-self-end" onClick={() => setSteps(steps.filter((_, j) => j !== i))}>
                      <Trash2 className="h-4 w-4 mr-1" /> Remove step
                    </Button>
                  )}
                </div>
              ))}
              <Button type="button" variant="outline" onClick={() => setSteps([...steps, blankStep()])}><Plus className="h-4 w-4 mr-1" /> Add step</Button>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save"}</Button>
              <Button type="button" variant="outline" onClick={() => router.push("/admin/workflows")}>Cancel</Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </DashboardLayout>
  );
}
