import test from "node:test";
import assert from "node:assert/strict";
import { createLocalClient } from "../src/lib/supabase/localClient";

function installMockBrowserStorage(seedRawDb?: Record<string, any>) {
  const store = new Map<string, string>();
  if (seedRawDb) {
    store.set("docytrack_local_db_v1", JSON.stringify(seedRawDb));
  }
  (globalThis as any).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  };
  return store;
}

test("getLocalDB backfills document_attachments and new document_types fields without losing existing documents", async () => {
  installMockBrowserStorage({
    document_types: [{ id: "doctype-001", type_name: "Adding of Subjects", is_active: true }],
    documents: [{ id: "custom-doc-1", tracking_no: "DT-2026-CUSTOM01", current_status: "submitted" }],
  });
  const supabase = createLocalClient();
  const { data: types } = await supabase.from("document_types").select("*").eq("id", "doctype-001").single();
  assert.ok(Array.isArray(types.requirements));
  assert.ok(types.requirements.length > 0);
  assert.equal(typeof types.requires_attachment, "boolean");
  assert.ok(types.template_file_path?.startsWith("/templates/"));

  const { data: customDoc } = await supabase.from("documents").select("*").eq("id", "custom-doc-1").single();
  assert.equal(customDoc.tracking_no, "DT-2026-CUSTOM01");

  const { data: attachments } = await supabase.from("document_attachments" as any).select("*");
  assert.ok(Array.isArray(attachments));

  delete (globalThis as any).window;
});

test("return and request_additional_info preserve current_step_id and resubmit_document restores active review", async () => {
  installMockBrowserStorage();
  const supabase = createLocalClient();
  await supabase.auth.signInWithPassword({ email: "dean@demo.edu" });

  // doc-004 is at step-4-4 (College Dean, step_order 4) in mockData
  const { data: before } = await supabase.from("documents").select("*").eq("id", "doc-004").single();
  const originalStepId = before.current_step_id;

  // Missing remarks on return must error
  const missingRemarks = await supabase.rpc("transition_document", {
    p_document_id: "doc-004",
    p_action: "return",
    p_user_id: "usr-dean-003",
    p_internal_remarks: "",
    p_public_remarks: "",
    p_destination_department_id: null,
  });
  assert.ok(missingRemarks.error);

  const returned = await supabase.rpc("transition_document", {
    p_document_id: "doc-004",
    p_action: "return",
    p_user_id: "usr-dean-003",
    p_internal_remarks: "Missing adviser signature",
    p_public_remarks: "Please attach signed completion slip",
    p_destination_department_id: null,
  });
  assert.equal(returned.error, null);

  const { data: afterReturn } = await supabase.from("documents").select("*").eq("id", "doc-004").single();
  assert.equal(afterReturn.current_status, "returned");
  assert.equal(afterReturn.current_step_id, originalStepId);

  // Student signs in, uploads attachment, and resubmits
  await supabase.auth.signInWithPassword({ email: "student@demo.edu" });
  const uploadRes = await supabase.storage
    .from("document-files")
    .upload("requests/doc-004/signed.pdf", new Blob(["pdf-bytes"], { type: "application/pdf" }));
  assert.equal(uploadRes.error, null);

  const signedRes = await supabase.storage.from("document-files").createSignedUrl("requests/doc-004/signed.pdf", 3600);
  assert.equal(signedRes.error, null);
  assert.ok(signedRes.data?.signedUrl);

  const resubmitRes = await supabase.rpc("resubmit_document", {
    p_document_id: "doc-004",
    p_remarks: "Uploaded signed completion slip.",
    p_user_id: "usr-student-001",
  });
  assert.equal(resubmitRes.error, null);

  const { data: afterResubmit } = await supabase.from("documents").select("*").eq("id", "doc-004").single();
  assert.equal(afterResubmit.current_status, "under_review");
  assert.equal(afterResubmit.current_step_id, originalStepId);

  // Second resubmit call while already under_review must fail
  const duplicateResubmit = await supabase.rpc("resubmit_document", {
    p_document_id: "doc-004",
    p_remarks: "Duplicate click",
    p_user_id: "usr-student-001",
  });
  assert.ok(duplicateResubmit.error);

  // Dean requests additional info with only internal remarks -> public_remarks falls back and step stays originalStepId
  await supabase.auth.signInWithPassword({ email: "dean@demo.edu" });
  const reqInfo = await supabase.rpc("transition_document", {
    p_document_id: "doc-004",
    p_action: "request_additional_info",
    p_user_id: "usr-dean-003",
    p_internal_remarks: "Please also attach updated class card",
    p_public_remarks: "",
    p_destination_department_id: null,
  });
  assert.equal(reqInfo.error, null);

  const { data: afterReqInfo } = await supabase.from("documents").select("*").eq("id", "doc-004").single();
  assert.equal(afterReqInfo.current_status, "additional_info_requested");
  assert.equal(afterReqInfo.current_step_id, originalStepId);

  const { data: logs } = await supabase
    .from("document_logs")
    .select("*")
    .eq("document_id", "doc-004")
    .order("created_at", { ascending: false });
  assert.equal(logs[0].public_remarks, "Please also attach updated class card");

  // Also verify document_attachments uploaded_by_profile expansion and static path signed URLs
  await supabase.from("document_attachments" as any).insert({
    document_id: "doc-004",
    uploaded_by: "usr-student-001",
    uploader_role: "student",
    category: "resubmission",
    file_name: "signed.pdf",
    file_path: "requests/doc-004/signed.pdf",
    file_size: 9,
    mime_type: "application/pdf",
  });
  const { data: docAtts } = await supabase
    .from("document_attachments" as any)
    .select("*")
    .eq("document_id", "doc-004");
  assert.equal(docAtts.length, 1);
  assert.equal(docAtts[0].uploaded_by_profile?.full_name, "Juan Dela Cruz");

  const staticSigned = await supabase.storage.from("document-files").createSignedUrl("/templates/inc-completion-form.html", 3600);
  assert.equal(staticSigned.error, null);
  assert.equal(staticSigned.data?.signedUrl, "/templates/inc-completion-form.html");

  const removeRes = await supabase.storage.from("document-files").remove(["requests/doc-004/signed.pdf"]);
  assert.equal(removeRes.error, null);

  delete (globalThis as any).window;
});
